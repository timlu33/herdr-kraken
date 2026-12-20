// The diff window and the read-only comparison pane share file loading, previews and rows.

import { div, image } from "gpui-kit";
import { v_flex, h_flex, Scrollbar, v_virtual_list, VirtualListScrollHandle, ScrollHandle } from "gpui-base";
import { props, closeOverlay, openOverlay, exec, theme, settings, shared, setShared, appHome } from "herdr";
import { Buffer } from "buffer";
import { mkdir, writeFile, unlink } from "fs/promises";
import { parsePatch, applyPartial } from "./partial.js";
import { readChanges } from "./work-git.js";

const READ = ["--literal-pathspecs", "--no-optional-locks", "-c", "core.fsmonitor=false", "-c", "color.ui=never"];
// A diff longer than this is cut: a window is for reading, not for a generated lockfile.
const MAX_LINES = 5000, MAX_LINE = 2000;
const SIGN_WIDTH = 24;
const gutterWidth = (v, size) => Math.ceil(v.gutter * size * 0.62) + 8;
// Diff colors (GitHub's): fixed, so added and removed lines stand out on any theme.
export const ADD = "#3fb950", DEL = "#f85149";

const IMAGE = /\.(png|jpe?g|gif|webp|bmp|ico|tiff?|svg)$/i;

export function previewImage(v, version, cx) {
  if (!IMAGE.test(version.path)) return false;
  loadDiff(v, cx, { to: version.hash }, version);
  return true;
}
// Keep binary bytes out of exec's UTF-8 output; positional arguments preserve unusual file names.
const IMAGE_SCRIPT = `
set -e -o pipefail
path=$1
shift
if [ "$1" = worktree ]; then
  shift
  # Check each component before accessing it, including directories replaced since the diff.
  rest=$path
  prefix=
  while :; do
    prefix=$prefix\${rest%%/*}
    [ ! -L "$prefix" ] || { echo "Cannot preview a symbolic link" >&2; exit 1; }
    [[ "$rest" = */* ]] || break
    rest=\${rest#*/}
    prefix=$prefix/
  done
  if [ -f "$path" ]; then
    size=$(wc -c < "$path")
    [ "$size" -le 10485760 ] || { echo "Image preview is limited to 10 MiB" >&2; exit 1; }
    base64 < "$path"
    exit 0
  fi
  [ "$#" -gt 0 ] || { echo "Cannot read this image" >&2; exit 1; }
fi
revision=$1
if [ "$#" -gt 1 ] && ! git cat-file -e "$revision:$path" 2>/dev/null; then revision=$2; fi
size=$(git cat-file -s "$revision:$path")
[ "$size" -le 10485760 ] || { echo "Image preview is limited to 10 MiB" >&2; exit 1; }
git cat-file blob "$revision:$path" | base64
`;

// Only the standalone window needs fallback revisions to handle deleted files.
function imageSources(p, cur, snapshot) {
  if (snapshot) return [(cur.status === "D" ? snapshot.from : snapshot.to) ?? "worktree"];
  if (!p.work) return [p.hash, `${p.hash}^1`];
  if (cur.scope === "staged") return ["", "HEAD"];
  return cur.scope === "unstaged" ? ["worktree", "", "HEAD"] : ["worktree", "HEAD"];
}

function removePreviews(v) {
  const pending = [...v.imagePaths].map(path => unlink(`${appHome()}/${path}`));
  v.imagePaths.clear();
  return Promise.all(pending);
}

export async function closeDiff(v) {
  ++v.loadId;
  if (v.workOverlay != null && shared("git-tree.diffOpen")?.overlay === v.workOverlay) setShared("git-tree.diffOpen", null);
  if (v.imagePaths.size) await removePreviews(v);
}
// Text draws a tab as nothing: pad each to the next 4-column stop.
const untab = (s) => s.replace(/[^\t]*\t/g, (m) => m.slice(0, -1).padEnd((m.length - 1) - (m.length - 1) % 4 + 4));

// Numbers each diff line once, so a frame only draws the rows on screen.
function diffRows(lines) {
  let old = 0, next = 0, hunk = -1, lineIndex = -1;
  return lines.map((line) => {
    const m = /^@@ -(\d+)(?:,\d+)? \+(\d+)/.exec(line);
    if (m) { old = +m[1]; next = +m[2]; hunk++; lineIndex = -1; return { kind: "@", text: line, hunk }; }
    lineIndex++;
    const kind = line[0], text = untab(line.slice(1)) || " ";
    if (kind === "-") return { kind, old: old++, text, hunk, lineIndex };
    if (kind === "+") return { kind, next: next++, text, hunk, lineIndex };
    if (kind === " ") return { kind, old: old++, next: next++, text, hunk, lineIndex };
    return { kind: "", text: line, hunk, lineIndex };
  });
}

/** Opens the diff of `file` ({ path, untracked? }) in commit `r` (or WIP row, diffed in `root` against HEAD) as a window; one window, each file replaces the last. */
export function openDiff(root, on, r, file, files, index) {
  if (!r || !file) return;
  const list = (files?.length ? files : [file]).map(f => ({ path: f.path, untracked: Boolean(f.untracked), scope: f.scope ?? r.scope }));
  openOverlay({
    mod: "git-tree", kind: "window", key: "git-tree-diff", width: 820, height: 560,
    props: {
      diff: true, root, on, hash: r.hash, short: r.short, subject: r.subject,
      path: file.path, work: Boolean(r.work), untracked: Boolean(file.untracked),
      files: list, index: index ?? 0,
    },
  });
}

export function initDiff(v, cx) {
  const p = props();
  v.workOverlay = p.work ? p.overlay : null;
  // The staging popup ignores outside clicks while its diff window is in use.
  if (p.work) setShared("git-tree.diffOpen", { root: p.root, on: p.on ?? null, overlay: p.overlay });
  v.files = p.files?.length ? p.files : [{ path: p.path, untracked: Boolean(p.untracked) }];
  v.index = Math.max(0, Math.min(v.files.length - 1, p.index ?? 0));
  initDiffBody(v);
  v.handle = cx.focus_handle();
  v.handle.focus();
  loadDiff(v, cx);
}

export function initDiffBody(v) {
  v.loadId = 0;
  v.imagePaths = new Set();
  v.imageKey = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  v.partialBusy = false;
  v.listScroll = VirtualListScrollHandle.new();
  v.diffXScroll = ScrollHandle.new();
  clearDiffBody(v);
}

// Retire the preview on the next spawned load or close, even if a new snapshot has no files.
export function clearDiffBody(v) {
  ++v.loadId;
  v.imagePath = null;
  v.rows = []; v.longest = 0; v.note = null;
  v.patch = null; v.rawDiff = null; v.selectedRow = 0; v.confirmDiscard = null;
  v.chosen = new Set(); v.anchor = null;
  v.gutterPress = null;
  v.actionError = null; v.partialReason = null;
}

export function loadComparisonFile(v, snapshot, file, args, cx) {
  loadDiff(v, cx, snapshot, file, args);
}

function loadDiff(v, cx, snapshot, file, args) {
  const p = props(), cur = file ?? v.files[v.index] ?? { path: p.path, untracked: Boolean(p.untracked) };
  const work = !snapshot && p.work;
  const path = snapshot && cur.status === "D" ? cur.oldPath ?? cur.path : cur.path;
  const image = IMAGE.exec(path);
  clearDiffBody(v);
  const id = v.loadId;
  v.note = image ? "Loading image…" : "Loading diff…";
  cx.spawn(async (cx) => {
    try {
      if (v.loadId !== id) return;
      if (v.imagePaths.size) {
        await removePreviews(v);
        if (v.loadId !== id) return;
      }
      if (work) {
        const state = await readChanges(p.root, p.on);
        if (v.loadId !== id) return;
        // Partial staging can turn an untracked file into an indexed file.
        cur.untracked = cur.scope !== "staged" && state.files.some(f => f.path === cur.path && f.untracked);
        cur.conflict = state.files.some(f => f.path === cur.path && f.conflict);
      }
      if (image) {
        const r = await exec("bash", ["-c", IMAGE_SCRIPT, "git-tree-image", path, ...imageSources(p, cur, snapshot)],
          { cwd: p.root, on: p.on, timeout: 30000 });
        if (v.loadId !== id) return;
        if (r.code !== 0) { v.note = (r.stderr || r.stdout).trim() || "Cannot read this image"; return; }
        // image() resolves sources against the app home, not the filesystem root.
        const dir = "data/git-tree-preview";
        await mkdir(`${appHome()}/${dir}`, { recursive: true });
        if (v.loadId !== id) return;
        const preview = `${dir}/${v.imageKey}-${id}.${image[1].toLowerCase()}`;
        await writeFile(`${appHome()}/${preview}`, Buffer.from(r.stdout.replace(/\s/g, ""), "base64"));
        if (v.loadId !== id) { await unlink(`${appHome()}/${preview}`); return; }
        v.imagePaths.add(preview);
        v.imagePath = preview;
        v.note = null;
        return;
      }
      // Against the first parent, as the file list counted it; a root commit shows the file as added.
      // Uncommitted: the worktree against HEAD; an untracked file against nothing (exit 1 means "differs").
      args ??= !work ? ["show", "--no-ext-diff", "--no-textconv", "--no-color", "--no-renames", "--diff-merges=first-parent", "--format=", p.hash, "--", cur.path]
        : cur.untracked ? ["diff", "--no-ext-diff", "--no-textconv", "--no-color", "--no-index", "--", "/dev/null", cur.path]
        : ["diff", "--no-ext-diff", "--no-textconv", "--no-color", "--no-renames",
          ...(cur.scope === "staged" ? ["--cached"] : cur.scope === "unstaged" ? [] : ["HEAD"]), "--", cur.path];
      const r = await exec("git", [...READ, ...args], { cwd: p.root, on: p.on, timeout: 30000 });
      if (v.loadId !== id) return;
      if (r.code !== 0) {
        const noIndex = args.indexOf("--no-index"), separator = args.indexOf("--");
        if (r.code !== 1 || !cur.untracked || noIndex < 0 || (separator >= 0 && separator < noIndex)) {
          v.note = (r.stderr || r.stdout).trim() || "Cannot read this diff"; return;
        }
      }
      const cut = showPatch(v, r.stdout, cur.oldPath);
      if (!v.rows.length) return;
      if (work && !cur.conflict && (cur.scope === "staged" || cur.scope === "unstaged" || cur.untracked)) {
        if (cut) v.partialReason = "Partial actions are unavailable for truncated diffs.";
        else {
          try { v.patch = parsePatch(r.stdout); v.rawDiff = r.stdout; }
          catch (e) { v.partialReason = String(e?.message ?? e); }
        }
      }
    } catch (e) { if (v.loadId === id) v.note = String(e?.message ?? e); }
    finally { if (v.loadId === id) cx.notify(); }
  });
}

export function showPatch(v, raw, oldPath) {
  const all = raw.replace(/\n$/, "").split("\n"), first = all.findIndex(l => l.startsWith("@@"));
  if (first < 0) {
    v.note = /^Binary files/m.test(raw) ? "Binary file · no text diff" : oldPath ? `Renamed from ${oldPath} · no text changes` : "No text changes";
    return;
  }
  const lines = all.slice(first, first + MAX_LINES).map(l => l.length > MAX_LINE ? l.slice(0, MAX_LINE) + "… (line cut)" : l);
  v.rows = diffRows(lines);
  v.longest = v.rows.reduce((n,r) => Math.max(n,r.text.length),0);
  v.gutter = String(v.rows.reduce((n,r) => Math.max(n,r.old ?? 0,r.next ?? 0),0)).length;
  v.note = all.length - first > MAX_LINES ? `Showing the first ${MAX_LINES} lines` : null;
  if (v.diffXScroll.offset().x) v.diffXScroll = ScrollHandle.new();
  v.listScroll.scroll_to_item(0, "top");
  return Boolean(v.note) || lines.some(l => l.endsWith("… (line cut)"));
}

function stepFile(v, delta, cx) {
  if (v.partialBusy) return;
  if (!v.files?.length) return;
  const next = Math.max(0, Math.min(v.files.length - 1, v.index + delta));
  if (next === v.index) return;
  const p = props();
  v.index = next;
  setShared("git-tree.diffFile", { root: p.root, hash: p.hash, index: next, seq: Date.now() });
  loadDiff(v, cx);
  cx.notify();
}

const changedLine = row => row.kind === "+" || row.kind === "-";

function selectLines(v, index, modifiers, quick) {
  const toggle = modifiers?.platform || modifiers?.control;
  v.confirmDiscard = null;
  v.selectedRow = index;
  if (!toggle) v.chosen.clear();
  if (modifiers?.shift && v.anchor != null) {
    for (let i = Math.min(index, v.anchor); i <= Math.max(index, v.anchor); i++) {
      if (changedLine(v.rows[i])) v.chosen.add(v.rows[i]);
    }
    return;
  }
  v.anchor = index;
  const row = v.rows[index];
  if (!changedLine(row)) return;
  if (toggle && v.chosen.delete(row)) return;
  v.chosen.add(row);
  // Preserve the gutter's one-click replacement behavior. Text selection is exact.
  if (!quick) return;
  const part = r => r && (changedLine(r) || r.kind === "");
  let first = index, last = index;
  while (part(v.rows[first - 1])) first--;
  while (part(v.rows[last + 1])) last++;
  if (v.rows[first].kind !== "-" || !v.rows.slice(first, last + 1).some(r => r.kind === "+")) return;
  for (let i = first; i <= last; i++) if (changedLine(v.rows[i])) v.chosen.add(v.rows[i]);
}

function partialAction(v, op, lines, cx, confirmed = false) {
  const p = props(), selected = v.rows[v.selectedRow];
  if (v.partialBusy || !v.patch || !selected || selected.hunk < 0 || (lines && !v.chosen.size)) return;
  if (op === "discard" && !confirmed) { v.confirmDiscard = { lines }; cx.notify(); return; }
  const file = v.files[v.index], raw = v.rawDiff;
  const selection = lines ? [...v.chosen] : [{ hunk: selected.hunk }];
  v.partialBusy = true; v.confirmDiscard = null; v.actionError = null; cx.notify();
  cx.spawn(async cx => {
    try {
      await applyPartial(p.root, p.on, file, raw, selection, op);
      setShared("git-tree.workChanged", { root: p.root, on: p.on ?? null, seq: Date.now() });
      loadDiff(v, cx);
    } catch (e) {
      v.actionError = String(e?.message ?? e);
      v.patch = null;
    } finally { v.partialBusy = false; cx.notify(); }
  });
}

function partialButton(id, label, color, enabled, action, t) {
  return div().id(id).flex_none().px(8).py(4).rounded(5).border_1().border_color(t.border).text_size(11)
    .text_color(enabled ? color : t.dim)
    .when(enabled, e => e.cursor_pointer().hover(s => s.bg(t.hover)))
    .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
    .on_click((_e, cx) => { cx.stop_propagation(); if (enabled) action(cx); }).child(label);
}

function partialToolbar(v, t) {
  const selected = v.rows[v.selectedRow], ready = Boolean(v.patch && selected && selected.hunk >= 0 && !v.partialBusy);
  const staged = v.files[v.index].scope === "staged", op = staged ? "unstage" : "stage";
  const label = staged ? "Unstage" : "Stage", count = v.chosen.size;
  const target = v.confirmDiscard?.lines ? `${count} selected line${count === 1 ? "" : "s"}` : `hunk ${selected?.hunk + 1}`;
  return v_flex().flex_none().border_b(1).border_color(t.border)
    .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
    .child(h_flex().h(36).px(10).gap(6).items_center()
      .child(div().flex_1().min_w(0).truncate().text_size(11).text_color(t.dim)
        .child(v.partialBusy ? "Applying…" : ready ? `Hunk ${selected.hunk + 1} · ＋/− to ${op} · Shift range · Cmd/Ctrl toggle` : "Refresh to select changes"))
      .child(partialButton(`gt-diff-${op}-hunk`, `${label} hunk`, t.ansi2, ready, cx => partialAction(v, op, false, cx), t))
      .when(count > 0, el => el.child(partialButton(`gt-diff-${op}-lines`, `${label} selected (${count})`, t.ansi2, ready, cx => partialAction(v, op, true, cx), t)))
      .when(!staged, el => el.child(partialButton("gt-diff-discard-hunk", "Discard hunk", t.ansi1, ready, cx => partialAction(v, "discard", false, cx), t))
        .when(count > 0, x => x.child(partialButton("gt-diff-discard-lines", `Discard selected (${count})`, t.ansi1, ready, cx => partialAction(v, "discard", true, cx), t))))
      .child(partialButton("gt-diff-refresh", "↻", t.muted, !v.partialBusy, cx => { loadDiff(v, cx); cx.notify(); }, t)))
    .when(Boolean(v.actionError || v.partialReason), e => e.child(div().px(10).py(6).text_size(11).text_color(t.ansi1)
      .child(v.actionError || v.partialReason)))
    .when(Boolean(v.confirmDiscard), e => e.child(h_flex().px(10).py(6).gap(8).items_center().bg(t.raised)
      .child(div().flex_1().text_size(11).child(`Permanently discard ${target}? Staged content is preserved.`))
      .child(partialButton("gt-diff-discard-confirm", "Confirm discard", t.ansi1, !v.partialBusy, cx => {
        if (v.confirmDiscard) partialAction(v, "discard", v.confirmDiscard.lines, cx, true);
      }, t))
      .child(partialButton("gt-diff-discard-cancel", "Cancel", t.foreground, !v.partialBusy,
        cx => { v.confirmDiscard = null; cx.notify(); }, t))));
}

function row(v, r, t, size) {
  const h = Math.ceil(size * 1.7), gw = gutterWidth(v, size);
  const stageable = Boolean(v.patch && !v.partialBusy && (r.kind === "+" || r.kind === "-"));
  if (r.kind === "@") return div().w_full().h(h).flex_none().px(10).flex().items_center().bg(v.patch && v.rows[v.selectedRow] === r ? t.selected : t.raised).text_color(t.dim).truncate().child(r.text);
  return h_flex().w_full().h(h).flex_none().items_center()
    .when(r.kind === "+", e => e.bg(ADD + "42")).when(r.kind === "-", e => e.bg(DEL + "42"))
    .when(Boolean(v.patch && (v.chosen.has(r) || (!changedLine(r) && v.rows[v.selectedRow] === r))), e => e.bg(t.selected))
    .child(div().w(gw).flex_none().px(4).text_right().text_color(t.dim).child(r.old == null ? "" : String(r.old)))
    .child(div().w(gw).flex_none().px(4).text_right().text_color(t.dim).child(r.next == null ? "" : String(r.next)))
    .child(div().w(SIGN_WIDTH).h(h - 2).flex_none().flex().items_center().justify_center().font_weight(700)
      .text_color(r.kind === "+" ? ADD : r.kind === "-" ? DEL : t.dim)
      .when(stageable, e => e.rounded(3).bg(r.kind === "+" ? ADD : DEL).text_color(t.background)
        .cursor_pointer().hover(s => s.opacity(0.8)))
      .child(r.kind === "-" ? "−" : r.kind.trim()))
    .child(div().flex_1().whitespace_nowrap().child(r.text));
}

export function renderDiff(v, _cx) {
  const t = theme(), p = props() ?? {};
  const cur = v.files?.[v.index] ?? { path: p.path, untracked: Boolean(p.untracked) };
  const slash = cur.path?.lastIndexOf("/") ?? -1;
  return v_flex().id("git-tree-diff").track_focus(v.handle).size_full().min_h(0).bg(t.background).text_color(t.foreground).text_size(12)
    .on_key_down((e, cx) => {
      if (e.key === "escape") {
        if (v.confirmDiscard) { v.confirmDiscard = null; cx.notify(); }
        else if (v.chosen.size && !v.partialBusy) { v.chosen.clear(); v.anchor = null; cx.notify(); }
        else if (!v.partialBusy) closeOverlay(p.overlay);
        cx.stop_propagation();
      }
      else if (e.key === "down" || e.key === "j") { stepFile(v, 1, cx); cx.stop_propagation(); }
      else if (e.key === "up" || e.key === "k") { stepFile(v, -1, cx); cx.stop_propagation(); }
    })
    // The title bar: a press anywhere else in it drags the window.
    .child(h_flex().h(36).flex_none().px(12).gap(8).items_center().border_b(1).border_color(t.border).bg(t.chrome)
      .child(div().flex_none().text_color(t.dim).child(p.short))
      .child(h_flex().flex_1().min_w(0)
        .child(div().min_w(0).truncate().text_color(t.dim).child(slash < 0 ? "" : cur.path.slice(0, slash + 1)))
        .child(div().flex_none().max_w(360).truncate().font_semibold().child(slash < 0 ? cur.path : cur.path.slice(slash + 1))))
      .when((v.files?.length ?? 0) > 1, e => e.child(div().flex_none().text_size(11).text_color(t.dim).child(`${v.index + 1}/${v.files.length}`)))
      .child(div().id("git-tree-diff-close").flex_none().px(7).py(2).rounded(5).text_color(t.muted).cursor_pointer().hover(s => s.bg(t.hover))
        .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
        .on_click(() => { if (!v.partialBusy) closeOverlay(p.overlay); }).child("×")))
    .child(renderDiffBody(v));
}

function diffList(v, load, t, size) {
  const list = v_virtual_list("git-tree-diff-list", v.rows.length, Math.ceil(size * 1.7), i => `${load}:${i}`,
    range => v.rows.slice(range.start, range.end).map(r => row(v, r, t, size)));
  if (!v.patch) return list;
  return list.on_item_click((key, cx) => {
    const [version, index] = key.split(":").map(Number), press = v.gutterPress;
    v.gutterPress = null;
    if (v.partialBusy || version !== v.loadId || !v.patch || !v.rows[index]) return;
    const left = 2 * gutterWidth(v, size), modifiers = press?.modifiers;
    const quick = press?.load === version && press.x >= left && press.x < left + SIGN_WIDTH &&
      !modifiers?.shift && !modifiers?.control && !modifiers?.platform;
    selectLines(v, index, modifiers, quick);
    if (quick) partialAction(v, v.files[v.index].scope === "staged" ? "unstage" : "stage", true, cx);
    cx.notify();
  });
}

export function renderDiffBody(v) {
  const t = theme(), size = Math.max(11, (settings().font_size ?? 13) - 1), font = settings().font_family ?? "JetBrains Mono";
  const width = Math.max(600, v.longest * size * 0.62 + 2 * (Math.ceil((v.gutter ?? 3) * size * 0.62) + 8) + 40);
  const load = v.loadId;
  return v_flex().flex_1().min_w(0).min_h(0).overflow_hidden().text_color(t.foreground)
    .when(Boolean(v.note), e => e.child(div().px(12).py(6).flex_none().text_size(11).text_color(t.dim).child(v.note)))
    .when(Boolean(v.patch || v.partialBusy || v.actionError || v.partialReason), e => e.child(partialToolbar(v, t)))
    .child(div().id("git-tree-diff-body").flex_1().min_h(0).relative().font_family(font).text_size(size)
      .on_size_change((s, cx) => {
        const z = settings().zoom ?? 1;
        const width = Math.max(0, Math.floor(s.width / z) - 24), height = Math.max(0, Math.floor(s.height / z) - 24);
        if (v.imageWidth !== width || v.imageHeight !== height) {
          v.imageWidth = width; v.imageHeight = height; cx.notify();
        }
      })
      // Reading and scrolling the diff must not drag the window.
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      // Native images need a definite pixel box; percentage sizing can collapse to zero.
      .when(Boolean(v.imagePath && v.imageWidth > 0 && v.imageHeight > 0), e => e.child(div().p(12)
        .child(image(v.imagePath).w(v.imageWidth).h(v.imageHeight).flex_none())))
      .when(v.rows.length > 0, e => e
        .child(div().id("git-tree-diff-x").size_full().overflow_x_scrollbar().track_scroll(v.diffXScroll)
          .when(Boolean(v.patch), e => e.on_mouse_down("left", (event) => {
            v.gutterPress = { load, modifiers: event.modifiers, x: event.local_position.x / (settings().zoom ?? 1) + v.diffXScroll.offset().x };
          }))
          .child(div().w_full().min_w(width).h_full().child(diffList(v, load, t, size).track_scroll(v.listScroll).size_full())))
        .child(Scrollbar.vertical("git-tree-diff-list").viewport_from_layout().absolute().inset_0())));
}
