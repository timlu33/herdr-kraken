// The diff window and the read-only comparison pane share file loading, previews and rows.

import { div } from "gpui-kit";
import { v_flex, h_flex, Scrollbar, v_virtual_list, VirtualListScrollHandle, ScrollHandle } from "gpui-base";
import { props, closeOverlay, openOverlay, exec, theme, settings, shared, setShared } from "herdr";
import { alignRows } from "./diff-lines.js";
import { displayFlags, pairAt, cellAt } from "./diff-display.js";
import { initTools, layoutDiff, tools } from "./diff-tools.js";
import { loadImages, removePreviews, renderImages } from "./diff-images.js";
import { fileTree } from "./diff-tree.js";
import { parsePatch, applyPartial } from "../staging/partial.js";
import { readChanges } from "../staging/work-git.js";

import { LITERAL_READ, PLAIN, DIFF } from "../git/options.js";
import { gitResult } from "../git/client.js";
// A diff longer than this is cut: a window is for reading, not for a generated lockfile.
const MAX_LINES = 5000, MAX_LINE = 2000;
const SIGN_WIDTH = 24;
const gutterWidth = (v, size) => Math.ceil(v.gutter * size * 0.62) + 8;
// Diff colors (GitHub's): fixed, so added and removed lines stand out on any theme.
export const ADD = "#3fb950", DEL = "#f85149";

const IMAGE = /\.(png|jpe?g|gif|webp|bmp|ico|tiff?|svg)$/i;

export function previewImage(v, version, cx, after) {
  const path = !after || after.deleted ? version.path : after.path;
  if (!IMAGE.test(path)) return false;
  if (after) {
    const status = version.deleted ? "A" : after.deleted ? "D" : "M";
    loadDiff(v, cx, { from: version.hash, to: after.hash }, { path: after.path, oldPath: version.path, status });
  } else loadDiff(v, cx, { to: version.hash }, version);
  return true;
}
export async function closeDiff(v) {
  ++v.loadId;
  v.diffTreeScroll?.release();
  v.diffFind.release(); v.listScroll.release(); v.diffXScroll.release();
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

// A search result can have a different file order from the graph (renames),
// and a stash's untracked files come from a separate root commit.
export function openDiff(root, on, r, file, files, index, { tree = false, syncGraph = true } = {}) {
  if (!r || !file) return;
  const list = (files?.length ? files : [file]).map(f => ({ path: f.path, oldPath: f.oldPath, status: f.status,
    sourceHash: f.sourceHash, untracked: Boolean(f.untracked), scope: f.scope ?? r.scope }));
  openOverlay({
    mod: "git-tree", kind: "window", key: "git-tree-diff", width: 820, height: 560,
    props: {
      diff: true, root, on, hash: r.hash, short: r.short, subject: r.subject,
      path: file.path, work: Boolean(r.work), untracked: Boolean(file.untracked),
      files: list, index: index ?? 0, tree, syncGraph,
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
  v.showTree = p.tree && v.files.length > 1;
  v.diffTreeScroll = VirtualListScrollHandle.new();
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
  initTools(v);
  clearDiffBody(v);
}

// Retire the preview on the next spawned load or close, even if a new snapshot has no files.
export function clearDiffBody(v) {
  ++v.loadId;
  v.imagePath = null;
  v.reloadDiff = null; v.pairs = []; v.columns = null; v.matches = []; v.hitIndex = 0;
  v.hitMap = null; v.restoreSelection = false;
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
  if (!image) v.reloadDiff = cx => loadDiff(v, cx, snapshot, file, snapshot ? args : undefined);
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
        await loadImages(v, cur.sourceHash ? { ...p, hash: cur.sourceHash } : p, cur, snapshot, id, path);
        return;
      }
      // Against the first parent, as the file list counted it; a root commit shows the file as added.
      // Uncommitted: the worktree against HEAD; an untracked file against nothing (exit 1 means "differs").
      args ??= !work ? ["show", ...PLAIN, "--root", "--no-show-signature", "--no-notes", "--diff-merges=first-parent", "--format=",
        ...(cur.oldPath ? ["--find-renames", "--find-copies-harder", "--diff-filter=RC"] : ["--no-renames"]),
        cur.sourceHash ?? p.hash, "--", ...(cur.oldPath ? [cur.oldPath] : []), cur.path]
        : cur.untracked ? [...DIFF, "--no-index", "--", "/dev/null", cur.path]
        : [...DIFF, "--no-renames",
          ...(cur.scope === "staged" ? ["--cached"] : cur.scope === "unstaged" ? [] : ["HEAD"]), "--", cur.path];
      const flags = displayFlags(v);
      const r = await gitResult(exec, p, [args[0], ...flags, ...args.slice(1)], { prefix: LITERAL_READ, timeout: 30000 });
      if (v.loadId !== id) return;
      if (r.code !== 0) {
        const noIndex = args.indexOf("--no-index"), separator = args.indexOf("--");
        if (r.code !== 1 || !cur.untracked || noIndex < 0 || (separator >= 0 && separator < noIndex)) {
          v.note = (r.stderr || r.stdout).trim() || "Cannot read this diff"; return;
        }
      }
      const cut = showPatch(v, r.stdout, cur.oldPath, cur.status);
      if (!v.rows.length) return;
      if (work && !cur.conflict && (cur.scope === "staged" || cur.scope === "unstaged" || cur.untracked)) {
        if (flags.length) v.partialReason = "Read only · Reset view to apply partial changes.";
        else if (cut) v.partialReason = "Partial actions are unavailable for truncated diffs.";
        else {
          try { v.patch = parsePatch(r.stdout); v.rawDiff = r.stdout; }
          catch (e) { v.partialReason = String(e?.message ?? e); }
        }
      }
    } catch (e) { if (v.loadId === id) v.note = String(e?.message ?? e); }
    finally { if (v.loadId === id) cx.notify(); }
  });
}

export function showPatch(v, raw, oldPath, status) {
  const all = raw.replace(/\n$/, "").split("\n"), first = all.findIndex(l => l.startsWith("@@"));
  if (first < 0) {
    v.note = /^Binary files/m.test(raw) ? "Binary file · no text diff" : oldPath
      ? `${status === "C" ? "Copied" : "Renamed"} from ${oldPath} · no text changes` : "No text changes";
    return;
  }
  const lines = all.slice(first, first + MAX_LINES).map(l => l.length > MAX_LINE ? l.slice(0, MAX_LINE) + "… (line cut)" : l);
  v.rows = diffRows(lines);
  v.rows.forEach((r, i) => { r.index = i; });
  v.pairs = alignRows(v.rows);
  v.longest = v.rows.reduce((n,r) => Math.max(n,r.text.length),0);
  v.gutter = String(v.rows.reduce((n,r) => Math.max(n,r.old ?? 0,r.next ?? 0),0)).length;
  v.note = all.length - first > MAX_LINES ? `Showing the first ${MAX_LINES} lines` : null;
  if (v.diffXScroll.offset().x) { v.diffXScroll.release(); v.diffXScroll = ScrollHandle.new(); }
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
  if (p.syncGraph) setShared("git-tree.diffFile", { root: p.root, hash: p.hash, index: next, seq: Date.now() });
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

// Highlight runs lazily, for visible cells only. Wrapping never changes patch coordinates.
function code(v, r, start, end, t) {
  const at = v.hitMap.get(r), parts = v.words && r.parts;
  if (!parts && at == null) return div().flex_1().whitespace_nowrap().child(r.text.slice(start, end));
  const box = h_flex().flex_1().whitespace_nowrap();
  const until = at == null ? -1 : at + v.diffFind.value().length;
  const active = v.matches[v.hitIndex]?.row === r;
  function span(a, b, changed) {
    while (a < b) {
      const match = a >= at && a < until;
      const next = Math.min(b, a < at ? at : match ? until : b);
      box.child(div().flex_none().child(r.text.slice(a, next))
        .when(changed, x => x.bg((r.kind === "+" ? ADD : DEL) + "68"))
        .when(match, x => x.bg(active ? t.accent : t.selected).text_color(active ? t.accent_foreground : t.foreground)));
      a = next;
    }
  }
  if (!parts) span(start, end, false);
  else {
    let pos = 0;
    for (const part of parts) {
      const next = pos + part.text.length;
      span(Math.max(start, pos), Math.min(end, next), part.changed);
      pos = next;
      if (pos >= end) break;
    }
  }
  return box;
}

function row(v, r, t, size, side, start = 0, end = r.text.length) {
  const h = Math.ceil(size * 1.7), gw = gutterWidth(v, size);
  const stageable = Boolean(v.patch && !v.partialBusy && !start && changedLine(r));
  if (r.kind === "@") return div().w_full().h(h).flex_none().px(10).flex().items_center().bg(v.patch && v.rows[v.selectedRow] === r ? t.selected : t.raised).text_color(t.dim).truncate().child(r.text);
  return h_flex().w_full().h(h).flex_none().items_center()
    .when(r.kind === "+", e => e.bg(ADD + "42")).when(r.kind === "-", e => e.bg(DEL + "42"))
    .when(Boolean(v.patch && (v.chosen.has(r) || (!changedLine(r) && v.rows[v.selectedRow] === r))), e => e.bg(t.selected))
    .when(side !== "right", e => e.child(div().w(gw).flex_none().px(4).text_right().text_color(t.dim).child(start || r.old == null ? "" : String(r.old))))
    .when(side !== "left", e => e.child(div().w(gw).flex_none().px(4).text_right().text_color(t.dim).child(start || r.next == null ? "" : String(r.next))))
    .child(div().w(SIGN_WIDTH).h(h - 2).flex_none().flex().items_center().justify_center().font_weight(700)
      .text_color(r.kind === "+" ? ADD : r.kind === "-" ? DEL : t.dim)
      .when(stageable, e => e.rounded(3).bg(r.kind === "+" ? ADD : DEL).text_color(t.background)
        .cursor_pointer().hover(s => s.opacity(0.8)))
      .child(start ? "" : r.kind === "-" ? "−" : r.kind.trim()))
    .child(code(v, r, start, end, t));
}

export function renderDiff(v, _cx) {
  const t = theme(), p = props() ?? {};
  const cur = v.files?.[v.index] ?? { path: p.path, untracked: Boolean(p.untracked) };
  const slash = cur.path?.lastIndexOf("/") ?? -1;
  return v_flex().id("git-tree-diff").track_focus(v.handle).size_full().min_h(0).bg(t.background).text_color(t.foreground).text_size(12)
    .on_key_down((e, cx) => {
      if (v.diffKey(e, cx)) return;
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
      .when(v.files.length > 1, x => x.child(partialButton("diff-tree", "Tree", v.showTree ? t.accent : t.muted, true,
        cx => { v.showTree = !v.showTree; cx.notify(); }, t)))
      .child(div().flex_none().text_color(t.dim).child(p.short))
      .child(h_flex().flex_1().min_w(0)
        .child(div().min_w(0).truncate().text_color(t.dim).child(slash < 0 ? "" : cur.path.slice(0, slash + 1)))
        .child(div().flex_none().max_w(360).truncate().font_semibold().child(slash < 0 ? cur.path : cur.path.slice(slash + 1))))
      .when((v.files?.length ?? 0) > 1, e => e.child(div().flex_none().text_size(11).text_color(t.dim).child(`${v.index + 1}/${v.files.length}`)))
      .child(div().id("git-tree-diff-close").flex_none().px(7).py(2).rounded(5).text_color(t.muted).cursor_pointer().hover(s => s.bg(t.hover))
        .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
        .on_click(() => { if (!v.partialBusy) closeOverlay(p.overlay); }).child("×")))
    .child(h_flex().flex_1().min_h(0).when(Boolean(v.showTree), x => x.child(fileTree(v, v.files, v.index,
      (index, cx) => stepFile(v, index - v.index, cx), t))).child(renderDiffBody(v).h_full()));
}

function splitRow(v, i, t, size, half) {
  const pair = pairAt(v.pairs, i);
  if (pair.left?.kind === "@") return row(v, pair.left, t, size);
  const box = h_flex().h(Math.ceil(size * 1.7)).w_full();
  for (const side of ["left", "right"]) {
    const cell = cellAt(pair, i, side === "right");
    box.child(div().w(half).h_full().flex_none().overflow_hidden().border_r(1).border_color(t.border)
      .when(!cell, x => x.bg(t.chrome))
      .when(Boolean(cell), x => x.child(row(v, cell.row, t, size, side, cell.start, cell.end))));
  }
  return box;
}

function diffList(v, load, t, size, half) {
  const list = v_virtual_list("git-tree-diff-list", v.displayCount, Math.ceil(size * 1.7), i => `${load}:${i}`,
    range => {
      const items = [];
      for (let i = range.start; i < range.end; i++) items.push(v.split ? splitRow(v, i, t, size, half) : row(v, v.rows[i], t, size));
      return items;
    });
  if (!v.patch) return list;
  return list.on_item_click((key, cx) => {
    const [version, i] = key.split(":").map(Number), press = v.gutterPress;
    v.gutterPress = null;
    if (v.partialBusy || version !== v.loadId || !v.patch || press?.load !== version || i >= v.displayCount) return;
    const right = v.split && press.x >= half;
    const cell = v.split ? cellAt(pairAt(v.pairs, i), i, right) : null;
    if (v.split && !cell) return;
    const index = v.split ? cell.row.index : i;
    const left = (right ? half : 0) + (v.split ? 1 : 2) * gutterWidth(v, size), modifiers = press.modifiers;
    const quick = changedLine(v.rows[index]) && !cell?.start && press.x >= left && press.x < left + SIGN_WIDTH &&
      !modifiers?.shift && !modifiers?.control && !modifiers?.platform;
    selectLines(v, index, modifiers, quick);
    if (quick) partialAction(v, v.files[v.index].scope === "staged" ? "unstage" : "stage", true, cx);
    cx.notify();
  });
}

export function renderDiffBody(v) {
  const t = theme(), size = Math.max(11, (settings().font_size ?? 13) - 1), font = settings().font_family ?? "JetBrains Mono";
  const half = Math.max(150, Math.floor(((v.imageWidth ?? 576) + 24) / 2));
  const width = v.split ? half * 2 : Math.max(600, v.longest * size * 0.62 + 2 * gutterWidth(v, size) + 40);
  layoutDiff(v, v.split ? Math.max(4, Math.floor((half - gutterWidth(v, size) - SIGN_WIDTH - 14) / (size * 0.64))) : 0);
  const load = v.loadId;
  return v_flex().flex_1().min_w(0).min_h(0).overflow_hidden().text_color(t.foreground)
    .when(Boolean(v.reloadDiff), x => x.child(tools(v, t)))
    .when(Boolean(v.note), e => e.child(div().px(12).py(6).flex_none().text_size(11).text_color(t.dim).child(v.note)))
    .when(Boolean(v.patch || v.partialBusy || v.actionError), e => e.child(partialToolbar(v, t)))
    .when(Boolean(v.partialReason), e => e.child(div().px(12).py(5).flex_none().text_size(11).text_color(t.muted).child(v.partialReason)))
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
      .when(Boolean(v.imagePath && v.imageWidth > 0 && v.imageHeight > 0), e => e.child(renderImages(v, t)))
      .when(v.rows.length > 0, e => e
        .child(div().id("git-tree-diff-x").size_full().overflow_x_scrollbar().track_scroll(v.diffXScroll)
          .when(Boolean(v.patch), e => e.on_mouse_down("left", (event) => {
            v.gutterPress = { load, modifiers: event.modifiers, x: event.local_position.x / (settings().zoom ?? 1) + v.diffXScroll.offset().x };
          }))
          .child(div().w_full().min_w(width).h_full().child(diffList(v, load, t, size, half).track_scroll(v.listScroll).size_full())))
        .child(Scrollbar.vertical("git-tree-diff-list").viewport_from_layout().absolute().inset_0())));
}
