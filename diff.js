// One file's diff in a commit or a worktree's uncommitted changes, in a window. Git Tree opens itself as a
// window with props { diff: true, root, on, hash, short, subject, path, work?, untracked? } and hands init and render here.
// The window is dragged by its title bar; Esc or × closes it.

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
// Keep binary bytes out of exec's UTF-8 output; positional arguments preserve unusual file names.
const IMAGE_SCRIPT = `
set -e -o pipefail
path=$1
revision=$2
work=$3
scope=$4
if [ "$work" = true ] && [ "$scope" != staged ] && [ -f "$path" ]; then
  size=$(wc -c < "$path")
  [ "$size" -le 10485760 ] || { echo "Image preview is limited to 10 MiB" >&2; exit 1; }
  base64 < "$path"
else
  if [ "$work" = true ] && [ "$scope" != all ]; then revision=""; fi
  if ! git cat-file -e "$revision:$path" 2>/dev/null; then
    if [ "$work" = true ]; then revision=HEAD; else revision="$revision^1"; fi
  fi
  size=$(git cat-file -s "$revision:$path")
  [ "$size" -le 10485760 ] || { echo "Image preview is limited to 10 MiB" >&2; exit 1; }
  git cat-file blob "$revision:$path" | base64
fi
`;

export async function closeDiff(v) {
  ++v.loadId;
  const open = shared("git-tree.diffOpen");
  if (open?.overlay === v.overlay) setShared("git-tree.diffOpen", null);
  await Promise.all([...v.imagePaths].map(path => unlink(`${appHome()}/${path}`)));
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
  v.overlay = p.overlay;
  // The staging popup ignores outside clicks while its diff window is in use.
  if (p.work) setShared("git-tree.diffOpen", { root: p.root, on: p.on ?? null, overlay: p.overlay });
  v.files = p.files?.length ? p.files : [{ path: p.path, untracked: Boolean(p.untracked) }];
  v.index = Math.max(0, Math.min(v.files.length - 1, p.index ?? 0));
  v.loadId = 0;
  v.imagePaths = new Set();
  v.imageKey = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  v.partialBusy = false;
  v.listScroll = VirtualListScrollHandle.new();
  v.diffXScroll = ScrollHandle.new();
  v.handle = cx.focus_handle();
  v.handle.focus();
  loadDiff(v, cx);
}

function loadDiff(v, cx) {
  const p = props(), cur = v.files[v.index] ?? { path: p.path, untracked: Boolean(p.untracked) };
  const id = ++v.loadId;
  const previous = v.imagePath;
  v.imagePath = null;
  v.rows = []; v.longest = 0; v.note = IMAGE.test(cur.path) ? "Loading image…" : "Loading diff…";
  v.patch = null; v.rawDiff = null; v.selectedRow = 0; v.confirmHunk = false;
  v.gutterPress = null;
  v.actionError = null; v.partialReason = null;
  cx.spawn(async (cx) => {
    try {
      if (p.work) {
        const state = await readChanges(p.root, p.on);
        if (v.loadId !== id) return;
        // Partial staging can turn an untracked file into an indexed file.
        cur.untracked = cur.scope !== "staged" && state.files.some(f => f.path === cur.path && f.untracked);
        cur.conflict = state.files.some(f => f.path === cur.path && f.conflict);
      }
      if (previous) { v.imagePaths.delete(previous); await unlink(`${appHome()}/${previous}`); }
      if (IMAGE.test(cur.path)) {
        const r = await exec("bash", ["-c", IMAGE_SCRIPT, "git-tree-image", cur.path, p.work ? "HEAD" : p.hash, String(Boolean(p.work)), cur.scope ?? "all"],
          { cwd: p.root, on: p.on, timeout: 30000 });
        if (v.loadId !== id) return;
        if (r.code !== 0) { v.note = (r.stderr || r.stdout).trim() || "Cannot read this image"; return; }
        // image() resolves sources against the app home, not the filesystem root.
        const dir = "data/git-tree-preview";
        await mkdir(`${appHome()}/${dir}`, { recursive: true });
        const path = `${dir}/${v.imageKey}-${id}.${cur.path.match(IMAGE)[1].toLowerCase()}`;
        await writeFile(`${appHome()}/${path}`, Buffer.from(r.stdout.replace(/\s/g, ""), "base64"));
        if (v.loadId !== id) { await unlink(`${appHome()}/${path}`); return; }
        v.imagePaths.add(path);
        v.imagePath = path;
        v.note = null;
        return;
      }
      // Against the first parent, as the file list counted it; a root commit shows the file as added.
      // Uncommitted: the worktree against HEAD; an untracked file against nothing (exit 1 means "differs").
      const args = !p.work ? ["show", "--no-ext-diff", "--no-textconv", "--no-color", "--no-renames", "--diff-merges=first-parent", "--format=", p.hash, "--", cur.path]
        : cur.untracked ? ["diff", "--no-ext-diff", "--no-textconv", "--no-color", "--no-index", "--", "/dev/null", cur.path]
        : ["diff", "--no-ext-diff", "--no-textconv", "--no-color", "--no-renames",
          ...(cur.scope === "staged" ? ["--cached"] : cur.scope === "unstaged" ? [] : ["HEAD"]), "--", cur.path];
      const r = await exec("git", [...READ, ...args], { cwd: p.root, on: p.on, timeout: 30000 });
      if (v.loadId !== id) return;
      if (r.code !== 0 && !(p.work && cur.untracked && r.code === 1)) { v.note = (r.stderr || r.stdout).trim() || "Cannot read this diff"; return; }
      const all = r.stdout.replace(/\n$/, "").split("\n"), first = all.findIndex(l => l.startsWith("@@"));
      if (first < 0) { v.note = /^Binary files/m.test(r.stdout) ? "Binary file · no text diff" : "No text changes"; return; }
      const lines = all.slice(first, first + MAX_LINES).map(l => l.length > MAX_LINE ? l.slice(0, MAX_LINE) + "… (line cut)" : l);
      v.rows = diffRows(lines);
      v.longest = v.rows.reduce((n, r) => Math.max(n, r.text.length), 0);
      v.gutter = String(v.rows.reduce((n, r) => Math.max(n, r.old ?? 0, r.next ?? 0), 0)).length;
      const cut = all.length - first > MAX_LINES || lines.some(l => l.endsWith("… (line cut)"));
      v.note = all.length - first > MAX_LINES ? `Showing the first ${MAX_LINES} lines` : null;
      if (p.work && !cur.conflict && (cur.scope === "unstaged" || cur.untracked)) {
        if (cut) v.partialReason = "Partial actions are unavailable for truncated diffs.";
        else {
          try { v.patch = parsePatch(r.stdout); v.rawDiff = r.stdout; }
          catch (e) { v.partialReason = String(e?.message ?? e); }
        }
      }
      v.listScroll.scroll_to_item(0, "top");
    } catch (e) { if (v.loadId === id) v.note = String(e?.message ?? e); }
    finally { if (v.loadId === id) cx.notify(); }
  });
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

function partialAction(v, op, line, cx) {
  const p = props(), selected = v.rows[v.selectedRow];
  if (v.partialBusy || !v.patch || !selected || selected.hunk < 0) return;
  if (line && selected.kind !== "+" && selected.kind !== "-") return;
  if (op === "discard" && !v.confirmHunk) { v.confirmHunk = true; cx.notify(); return; }
  const file = v.files[v.index], raw = v.rawDiff, hunk = selected.hunk, lineIndex = line ? selected.lineIndex : null;
  v.partialBusy = true; v.confirmHunk = false; v.actionError = null; cx.notify();
  cx.spawn(async cx => {
    try {
      await applyPartial(p.root, p.on, file, raw, hunk, lineIndex, op);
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
  return v_flex().flex_none().border_b(1).border_color(t.border)
    .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
    .child(h_flex().h(36).px(10).gap(6).items_center()
      .child(div().flex_1().min_w(0).truncate().text_size(11).text_color(t.dim)
        .child(v.partialBusy ? "Applying…" : ready ? `Hunk ${selected.hunk + 1} · click ＋/− to stage; replacements stay together` : "Refresh the diff to select changes"))
      .child(partialButton("gt-diff-stage-hunk", "Stage this hunk", t.ansi2, ready, cx => partialAction(v, "stage", false, cx), t))
      .child(partialButton("gt-diff-discard-hunk", "Discard hunk", t.ansi1, ready, cx => partialAction(v, "discard", false, cx), t))
      .child(partialButton("gt-diff-refresh", "↻", t.muted, !v.partialBusy, cx => { loadDiff(v, cx); cx.notify(); }, t)))
    .when(Boolean(v.actionError || v.partialReason), e => e.child(div().px(10).py(6).text_size(11).text_color(t.ansi1)
      .child(v.actionError || v.partialReason)))
    .when(Boolean(v.confirmHunk), e => e.child(h_flex().px(10).py(6).gap(8).items_center().bg(t.raised)
      .child(div().flex_1().text_size(11).child("Discard this hunk's unstaged changes? Staged content is preserved."))
      .child(partialButton("gt-diff-discard-confirm", "Discard hunk", t.ansi1, !v.partialBusy, cx => partialAction(v, "discard", false, cx), t))
      .child(partialButton("gt-diff-discard-cancel", "Cancel", t.foreground, !v.partialBusy,
        cx => { v.confirmHunk = false; cx.notify(); }, t))));
}

function row(v, r, t, size) {
  const h = Math.ceil(size * 1.7), gw = gutterWidth(v, size);
  const stageable = Boolean(v.patch && !v.partialBusy && (r.kind === "+" || r.kind === "-"));
  if (r.kind === "@") return div().w_full().h(h).flex_none().px(10).flex().items_center().bg(v.patch && v.rows[v.selectedRow] === r ? t.selected : t.raised).text_color(t.dim).truncate().child(r.text);
  return h_flex().w_full().h(h).flex_none().items_center()
    .when(r.kind === "+", e => e.bg(ADD + "42")).when(r.kind === "-", e => e.bg(DEL + "42"))
    .when(Boolean(v.patch && v.rows[v.selectedRow] === r), e => e.bg(t.selected))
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
  const t = theme(), p = props() ?? {}, size = Math.max(11, (settings().font_size ?? 13) - 1), font = settings().font_family ?? "JetBrains Mono";
  const cur = v.files?.[v.index] ?? { path: p.path, untracked: Boolean(p.untracked) };
  const slash = cur.path?.lastIndexOf("/") ?? -1;
  const width = Math.max(600, v.longest * size * 0.62 + 2 * (Math.ceil((v.gutter ?? 3) * size * 0.62) + 8) + 40);
  const load = v.loadId;
  return v_flex().id("git-tree-diff").track_focus(v.handle).size_full().min_h(0).bg(t.background).text_color(t.foreground).text_size(12)
    .on_key_down((e, cx) => {
      if (e.key === "escape") {
        if (v.confirmHunk) { v.confirmHunk = false; cx.notify(); }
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
          .on_mouse_down("left", (event) => {
            v.gutterPress = { load, x: event.local_position.x / (settings().zoom ?? 1) + v.diffXScroll.offset().x };
          })
          .child(div().w_full().min_w(width).h_full().child(v_virtual_list("git-tree-diff-list", v.rows.length, Math.ceil(size * 1.7), i => `${load}:${i}`,
            range => v.rows.slice(range.start, range.end).map(r => row(v, r, t, size)))
            .on_item_click((key, cx) => {
              const [version, index] = key.split(":").map(Number), press = v.gutterPress;
              v.gutterPress = null;
              if (v.partialBusy || version !== v.loadId || !v.patch || !v.rows[index]) return;
              v.selectedRow = index; v.confirmHunk = false;
              const left = 2 * gutterWidth(v, size);
              if (press?.load === version && press.x >= left && press.x < left + SIGN_WIDTH) {
                partialAction(v, "stage", true, cx);
              }
              cx.notify();
            }).track_scroll(v.listScroll).size_full())))
        .child(Scrollbar.vertical("git-tree-diff-list").viewport_from_layout().absolute().inset_0())));
}
