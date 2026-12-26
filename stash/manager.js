import { InputState, TextareaState, VirtualListScrollHandle } from "gpui-base";
import { checking, closeOverlay, exec, notify, openOverlay, props, setShared, shared } from "herdr";
import { readStashes, readDetails, readStats } from "./stash-git.js";
import { openStashDiff, openStashCompare } from "./compare.js";
import { visibleRows, locate } from "./list.js";
import { startForm, formAction } from "./workflow.js";
import { managerView } from "./view.js";

export function openStashes(root, on, oid, slot) {
  openOverlay({ mod: "git-tree", kind: "window", width: 990, height: 682,
    props: { stashManager: true, root, on, oid, slot } });
}

export function initStashes(v, cx) {
  const { root, on, oid, slot } = props();
  v.target = { root, on };
  v.handle = cx.focus_handle(); v.handle.focus();
  v.scroll = VirtualListScrollHandle.new(); v.fileScroll = VirtualListScrollHandle.new();
  v.search = InputState.new({ placeholder: "Search message, branch or SHA" });
  v.branch = InputState.new({ placeholder: "Filter branch hint" });
  v.name = InputState.new({ placeholder: "New local branch name" });
  v.message = TextareaState.new({ rows: 3, placeholder: "Stash message" });
  v.rows = []; v.visible = []; v.order = "stack"; v.kind = "all";
  v.selected = new Set(); v.files = new Set(); v.version = 0;
  v.act = (op, cx, value) => act(v, op, cx, value);
  v.search.on("change", (_, cx) => filter(v, cx));
  v.branch.on("change", (_, cx) => filter(v, cx));
  for (const field of [v.name, v.message]) field.on("change", (_, cx) => {
    if (v.form && !v.busy) { v.form.error = null; cx.notify(); }
  });
  if (!checking()) reload(v, cx, oid ? { oid, slot } : null);
}

export function closeStashes(v) {
  v.closed = true;
  for (const resource of [v.scroll, v.fileScroll, v.search, v.branch, v.name, v.message]) resource.release();
}

function reload(v, cx, previous) {
  const old = v.ctx, version = ++v.version;
  v.loading = true; v.error = null; v.stale = false; v.comparing = false;
  v.rows = []; v.visible = []; v.row = null; v.details = null; v.form = null;
  v.selected.clear(); v.files.clear(); v.restoring = false; v.cleanup = false; v.cutoff = null;
  v.stats = new Map(); v.change = shared("git-tree.stashesChanged")?.seq;
  cx.notify();
  cx.spawn(async cx => {
    try {
      const { ctx, rows } = await readStashes(exec, v.target);
      if (v.closed || version !== v.version) return;
      v.ctx = ctx; v.rows = rows; v.loading = false;
      const keep = locate(rows, previous, old ? old.stack === ctx.stack :
        rows.some(r => r.slot === previous?.slot && r.oid === previous.oid));
      if (previous && !keep) v.error = "The selected stash moved, disappeared or has duplicate entries. Select a row to continue.";
      filter(v, cx, keep, Boolean(previous));
    } catch (e) {
      if (v.closed || version !== v.version) return;
      v.ctx = null; v.loading = false; v.error = e.message; cx.notify();
    }
  });
}

function filter(v, cx, keep = v.row, requireMatch = false) {
  if (v.loading || v.closed || v.form || v.busy) return;
  v.selected.clear();
  v.visible = visibleRows(v.rows, v.search.value(), v.branch.value(), v.order, v.cutoff);
  const index = v.visible.indexOf(keep);
  const row = index >= 0 ? keep : requireMatch ? null : v.visible[0];
  if (v.visible.length) v.scroll.scroll_to_item(Math.max(0, index), index > 0 ? "center" : "top");
  if (!v.cleanup && v.row !== row) select(v, cx, row, "all");
  scheduleStats(v, cx);
  cx.notify();
}

// The native list lays out after the event. Coalesce wheel and scrollbar updates;
// do not launch Git from its deferred row renderer or poll a hidden window.
function scheduleStats(v, cx) {
  if (v.statsPending || !v.visible.length || v.cleanup) return;
  v.statsPending = true;
  cx.spawn(async cx => {
    for (;;) {
      await cx.sleep(65);
      if (v.closed || v.cleanup || v.form || !v.visible.length) break;
      const first = Math.floor(v.scroll.offset().y / 34);
      const end = Math.ceil((v.scroll.offset().y + v.scroll.viewport_size().height) / 34);
      const rows = v.visible.slice(first, end).filter(r => !v.stats.has(r.oid));
      if (!rows.length) break;
      const stats = v.stats;
      const values = await readStats(exec, v.ctx, rows).catch(() => rows.map(() => null));
      if (v.closed) return;
      if (stats !== v.stats) continue;
      rows.forEach((row, i) => stats.set(row.oid, values[i]));
      cx.notify();
    }
    v.statsPending = false;
  });
}

function select(v, cx, row, kind) {
  v.files.clear(); v.restoring = false;
  v.row = row; v.kind = kind; v.details = null; v.detailError = null;
  const version = ++v.version;
  if (!row) return;
  v.error = null;
  const ctx = v.ctx;
  cx.spawn(async cx => {
    await cx.sleep(60);
    if (v.closed || version !== v.version) return;
    try {
      const details = await readDetails(exec, ctx, row, kind);
      if (v.closed || version !== v.version) return;
      v.details = details;
      if (details.files.length) v.fileScroll.scroll_to_item(0);
    } catch (e) {
      if (v.closed || version !== v.version) return;
      v.detailError = e.message;
    }
    cx.notify();
  });
}

function toggle(set, value) {
  if (!set.delete(value)) set.add(value);
}

function act(v, op, cx, value) {
  if (v.closed || v.busy) return;
  if (op === "close") return closeOverlay(props().overlay);
  if (v.loading) return;
  if (op === "refresh") return reload(v, cx, v.row);
  if (v.form) return formAction(v, op, cx, value, reload);
  if (op === "viewport") return scheduleStats(v, cx);
  const { row, ctx } = v;
  if (!ctx) return;
  const { root, on } = ctx;
  switch (op) {
    case "select":
      if (!v.visible.includes(value)) return;
      v.handle.focus();
      if (v.cleanup) toggle(v.selected, value);
      else if (value !== row) select(v, cx, value, "all");
      break;
    case "kind": select(v, cx, row, value); break;
    case "order":
      v.order = { stack: "new", new: "old", old: "stack" }[v.order];
      return filter(v, cx);
    case "cleanupMode": case "age":
      if (op === "cleanupMode") v.cleanup = !v.cleanup;
      v.days = value ?? 0; v.cutoff = v.days ? Math.floor(Date.now() / 1000) - v.days * 86400 : null;
      v.restoring = false; v.files.clear(); v.handle.focus();
      return filter(v, cx);
    case "file":
      if (!v.details?.files.includes(value)) return;
      if (v.restoring) toggle(v.files, value);
      else openStashDiff(ctx, row, v.kind, v.details.files, v.details.files.indexOf(value));
      break;
    case "restoreMode": v.restoring = !v.restoring; v.files.clear(); break;
    case "copy":
      cx.write_to_clipboard(value);
      notify({ title: "Copied to clipboard", level: "success", timeout: 1800 });
      return;
    case "graph":
      setShared("git-tree.jump", { root, on, hash: row.base, searchTip: row.base, seq: Date.now() });
      return;
    case "compare":
      try { openStashCompare(ctx, row, v.kind, value); v.comparing = false; }
      catch (e) { v.error = e.message; }
      break;
    case "compareMode":
      v.comparing = !v.comparing;
      v.fileScroll.scroll_to_item(0);
      break;
    case "dismiss": v.result = null; break;
    default:
      if (v.stale) return;
      return startForm(v, op, cx);
  }
  cx.notify();
}

export function renderStashes(v) {
  const change = shared("git-tree.stashesChanged");
  if (change && change.seq !== v.change && v.ctx && !v.loading && !v.busy &&
      (change.on ?? null) === (v.ctx.on ?? null) && change.common === v.ctx.common) v.stale = true;
  return managerView(v);
}
