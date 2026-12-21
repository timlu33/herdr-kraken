import { openAdvanced } from "../search/open.js";
import { EditorState, VirtualListScrollHandle } from "gpui-base";
import { checking, closeOverlay, openOverlay, props, setShared, shared } from "herdr";
import { clearDiffBody, closeDiff, initDiffBody, previewImage, showPatch } from "../diff/diff.js";
import { history, fileDiff, fullFile } from "./history-git.js";
import { openRestore } from "./restore.js";
import { startBlame } from "./blame.js";
export { renderHistory } from "./history-view.js";

export function openHistory(c, mode = "history") {
  openOverlay({ mod: "git-tree", kind: "window", key: "git-tree-history", width: 1040, height: 680,
    props: { ...c, history: true, mode } });
}

export function initHistory(v, cx) {
  const p = props();
  v.context = { root: p.root, on: p.on, hash: p.hash, path: p.path, historyPath: p.historyPath };
  v.destination = p.workPath ?? p.path;
  v.overlay = p.overlay;
  v.follow = true; v.entries = []; v.index = 0; v.generation = 0;
  v.handle = cx.focus_handle(); v.handle.focus();
  v.scroll = VirtualListScrollHandle.new();
  v.action = (action, cx, i) => act(v, action, cx, i);
  v.jump = hash => {
    setShared("git-tree.jump", { root: p.root, on: p.on, hash, seq: Date.now() });
    closeOverlay(v.overlay);
  };
  initDiffBody(v);
  if (checking()) return;
  setShared("git-tree.historyOpen", { root: p.root, on: p.on ?? null, overlay: p.overlay });
  if (p.mode === "blame") return startBlame(v, { hash: p.hash, path: p.historyPath ?? p.path }, cx);
  // A shortcut compares the exact clicked tree, even if its last file change was many commits earlier.
  if (p.mode === "head" || p.mode === "work") {
    const a = { hash: p.work ? "HEAD" : p.hash, path: p.historyPath ?? p.path, deleted: !p.work && p.deleted };
    const work = p.work || p.mode === "work";
    v.shortcut = true;
    display(v, cx, a, { hash: work ? null : "HEAD", path: work ? v.destination : p.path });
  } else load(v, cx);
}

export function closeHistory(v) {
  ++v.generation;
  v.blameScroll?.release();
  if (shared("git-tree.historyOpen")?.overlay === v.overlay) setShared("git-tree.historyOpen", null);
  v.editor?.release(); v.scroll.release();
  return closeDiff(v);
}

function reset(v) {
  v.editor?.release(); v.editor = null;
  clearDiffBody(v);
  return ++v.generation;
}

function load(v, cx) {
  const previous = v.entries[v.index]?.hash, id = reset(v);
  v.blame = null;
  v.shortcut = false; v.entries = []; v.pinned = null; v.index = 0;
  v.loading = true; v.error = null; cx.notify();
  cx.spawn(async cx => {
    try {
      const entries = await history(v.context, v.follow);
      if (id !== v.generation) return;
      v.loading = false; v.entries = entries;
      if (!entries.length) { cx.notify(); return; }
      v.index = previous ? Math.max(0, entries.findIndex(e => e.hash === previous)) : 0;
      v.scroll.scroll_to_item(v.index, "center");
      view(v, "diff", cx);
    } catch (e) {
      if (id !== v.generation) return;
      v.loading = false; v.error = e.message ?? String(e); cx.notify();
    }
  });
}

// Never use the numeric deletion count as the file's existence flag.
const version = row => ({ hash: row.hash, path: row.path, deleted: row.deletedFile,
  subject: row.subject, author: row.author, date: row.date });
const label = side => side.deleted ? "Absent" : side.hash?.slice(0, 7) ?? "Working Tree";

function view(v, mode, cx) {
  const row = v.entries[v.index], current = version(row);
  v.mode = mode;
  if (mode === "full") return display(v, cx, current);
  if (mode === "head" || mode === "work") return display(v, cx, current,
    mode === "head" ? { hash: "HEAD", path: v.context.historyPath ?? v.context.path } : { hash: null, path: v.destination });
  const before = mode === "compare" ? version(v.pinned) : {
    hash: row.parent, path: row.oldPath ?? row.path, deleted: !row.parent || row.status === "A",
  };
  display(v, cx, before, current);
}

function display(v, cx, a, b) {
  const id = reset(v);
  v.range = b ? `${label(a)} → ${label(b)}` : label(a);
  v.paths = b && a.path !== b.path ? `${a.path} → ${b.path}` : a.path;
  v.note = "Loading…";
  cx.notify();
  if ((b || !a.deleted) && previewImage(v, a, cx, b)) return;
  if (b) v.reloadDiff = cx => display(v, cx, a, b);
  cx.spawn(async cx => {
    try {
      const content = b ? await fileDiff(v.context, a, b, v) : await fullFile(v.context, a);
      if (id !== v.generation) return;
      if (b) showPatch(v, content, a.path !== b.path ? a.path : null);
      else {
        const ext = a.path.split(".").pop().toLowerCase();
        const language = { kt: "kotlin", kts: "kotlin", js: "javascript", ts: "typescript", py: "python", rs: "rust" }[ext] ?? ext;
        v.editor = EditorState.new({ value: content, language, readonly: true });
        v.note = null;
      }
    } catch (e) {
      if (id !== v.generation) return;
      v.note = e.message ?? String(e);
    }
    cx.notify();
  });
}

function act(v, action, cx, i) {
  if (action === "close") return closeOverlay(v.overlay);
  v.handle.focus();
  if (action === "follow") v.follow = !v.follow;
  if (action === "follow" || action === "history") return load(v, cx);
  const row = v.entries[v.index];
  if (action === "search") return openAdvanced(v.context, row?.path ?? v.context.historyPath ?? v.context.path);
  if (!row) return;
  if (action === "graph") return v.jump(row.hash);
  if (action === "blame") {
    reset(v);
    return startBlame(v, version(row), cx);
  }
  if (action === "restore") return openRestore({ ...v.context, path: v.destination }, version(row));
  if (action === "select" || action === "modified") {
    if (!v.entries[i]) return;
    v.index = i;
    if (action === "modified") action = !v.pinned || v.pinned === v.entries[i] ? "pin" : "compare";
    else action = v.mode === "full" && !v.entries[i].deletedFile ? "full" : "diff";
  }
  if (action === "pin") {
    const selected = v.entries[v.index];
    v.pinned = v.pinned === selected ? null : selected;
    if (selected === row && v.mode !== "compare") { cx.notify(); return; }
    action = "diff";
  }
  view(v, action, cx);
}
