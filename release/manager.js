import { InputState, VirtualListScrollHandle } from "gpui-base";
import { checking, closeOverlay, notify, openOverlay, props, setShared, shared, window } from "herdr";
import { treeWork } from "../git/worktree.js";
import { isHold } from "../refs/hold.js";
import { openWorkFiles } from "../staging/work.js";
import { openCreate } from "../trees/create.js";
import { creationRefs } from "../trees/create-git.js";
import { listTrees } from "../trees/data.js";
import { canRestore, restoreBlock, restoreMerges, suggested } from "./batch.js";
import { readLine, readPlace, tryPlan, tryRestore } from "./line-git.js";
import { groupLine, lineReport, planCut } from "./report.js";
export { renderReleaseLine } from "./view.js";

export function openReleaseLine({ root, on }, line = null) {
  openOverlay({ mod: "git-tree", kind: "window", key: "git-tree-release-line", width: 1000, height: 660,
    props: { releaseLine: true, root, on, line } });
}

export function initReleaseLine(v, cx) {
  const { root, on, line, overlay } = props();
  v.ctx = { root, on }; v.overlay = overlay;
  v.refs = { trunk: null, line, base: null };
  v.handle = cx.focus_handle(); v.handle.focus();
  v.scroll = VirtualListScrollHandle.new();
  v.search = InputState.new({ placeholder: "Search branches and tags" });
  v.search.on("change", (_, cx) => filter(v, cx));
  v.search.on("submit", (_, cx) => { if (v.picker?.visible.length === 1) choose(v, v.picker.visible[0], cx); });
  v.items = []; v.rows = []; v.folds = {}; v.index = 0; v.generation = 0; v.selected = new Set();
  v.action = (action, cx, value) => act(v, action, cx, value);
  if (checking()) return;
  load(v, cx);
  // Conflicts are resolved in an editor or a terminal, so look again while a batch is stopped.
  cx.timer.every(3000, cx => { if (window()?.active !== false) follow(v, cx); });
}

export function closeReleaseLine(v) {
  v.closed = true; v.generation++;
  v.search.release(); v.scroll.release();
}

// Refs are read again on every load, so a refresh follows moved branches.
function load(v, cx) {
  const run = ++v.generation;
  v.loading = true; v.error = null; v.data = null; v.rows = []; v.stopped = null; v.review = null; cx.notify();
  cx.spawn(async cx => {
    try {
      const [items, place] = await Promise.all([creationRefs(v.ctx, "new"), readPlace(v.ctx)]);
      if (run !== v.generation) return;
      v.items = items.filter(it => it.ref !== "HEAD" && !(it.ref.startsWith("refs/tags/") && isHold(it.ref.slice("refs/tags/".length))));
      v.key = place.key;
      const saved = shared(v.key)?.trunk, { refs } = v;
      if (!refs.trunk && v.items.some(it => it.ref === saved)) refs.trunk = saved;
      if (!refs.trunk) return pick(v, "trunk", cx);
      refs.line ??= place.head ?? refs.trunk;
      const [data, target] = await Promise.all([readLine(v.ctx, refs), readTarget(v.ctx, refs.line)]);
      if (run !== v.generation) return;
      v.data = data; v.plan = planCut(data); v.groups = groupLine(data); layout(v);
      v.block = restoreBlock(data, target.tree, target.work);
      v.target = target.tree && { path: target.tree.path, ref: data.line.ref, head: data.line.hash };
      v.selected = new Set(data.merges.filter(m => v.selected.has(m.hash) && canRestore(m)).map(m => m.hash));
      showStop(v, target.work); confirmBatch(v, target.work);
      if (!v.plan) return;
      v.loading = false; cx.notify(); // The list is ready before the estimate.
      const plan = await tryPlan(v.ctx, v.plan, data.base);
      if (run === v.generation) v.plan = plan;
    } catch (e) {
      if (run === v.generation) v.error = String(e?.message ?? e);
    } finally {
      if (run === v.generation) { v.loading = false; cx.notify(); }
    }
  });
}

// The worktree that has the line checked out, if any. Reading the line works without one.
async function readTarget(ctx, ref) {
  const trees = await listTrees(ctx).catch(() => []);
  const tree = trees.find(t => t.ref === ref && !t.bare && !t.prunable) ?? null;
  return { tree, work: tree && await treeWork(tree.path, ctx.on) };
}

// The same bar as in the Graph, for the worktree of this line.
function showStop(v, work) {
  const { path } = v.target ?? {}, { on } = v.ctx;
  v.stopped = work?.op ? { root: path, on, op: work.op, work,
    openChanges: () => openWorkFiles(path, on), opDone: cx => { if (!v.closed) { changed(v); load(v, cx); } } } : null;
}

function follow(v, cx) {
  const stop = v.stopped, run = v.generation;
  if (!stop || stop.opBusy || stop.reading || v.loading || v.busy) return;
  stop.reading = true;
  cx.spawn(async cx => {
    const work = await treeWork(stop.root, stop.on).catch(() => null);
    stop.reading = false;
    if (run !== v.generation || stop.opBusy || !work || JSON.stringify(work) === JSON.stringify(stop.work)) return;
    // Another commit changes what the line ships. Otherwise only the bar changes.
    if (work.op !== stop.op || work.sequence?.head !== stop.work.sequence?.head) return load(v, cx);
    stop.work = work; cx.notify();
  });
}

function changed(v) {
  setShared("git-tree.branchesChanged", { ...v.ctx, seq: Date.now() });
  setShared("git-tree.workChanged", { root: v.target.path, on: v.ctx.on ?? null, seq: Date.now() });
}

// Judge a finished batch by what the line ships now, not by how Git ended.
function confirmBatch(v, work) {
  const { batch, data } = v;
  if (!batch || work?.op) return;
  v.batch = null;
  if (data.line.ref !== batch.ref || data.line.hash === batch.head) return; // Aborted.
  const missing = data.merges.filter(m => batch.hashes.includes(m.hash) && m.state !== "restored"), all = batch.hashes.length;
  notify({ title: `${all - missing.length} of ${all} merges restored`, level: missing.length ? "warning" : "success", timeout: missing.length ? 20000 : 6000,
    body: missing.length ? `Check before testing:\n${missing.slice(0, 5).map(m => m.subject).join("\n")}` : "Not pushed. Build and test before pushing." });
}

// Headers share the list with their merges, so folding only rebuilds the rows.
function layout(v) {
  v.rows = v.groups.flatMap(group => {
    const open = v.folds[group.key] ?? Boolean(group.open);
    return [{ group, open }, ...(open ? group.rows.map(item => ({ group, item })) : [])];
  });
  v.index = Math.min(v.index, Math.max(0, v.rows.length - 1));
}

function pick(v, side, cx) {
  v.picker = { side, visible: [] };
  v.search.set_value(""); v.search.focus(); filter(v, cx);
}

function filter(v, cx) {
  const p = v.picker;
  if (!p) return;
  const q = v.search.value().trim().toLowerCase();
  const items = v.items.filter(it => (p.side !== "trunk" || !it.ref.startsWith("refs/tags/")) && it.label.toLowerCase().includes(q));
  const first = { base: { ref: null, label: "No comparison" }, line: { ref: v.refs.trunk, label: "Not cut yet · Preview the trunk" } }[p.side];
  p.visible = first && !q ? [first, ...items] : items;
  v.scroll.scroll_to_item(0, "top"); cx.notify();
}

function leavePicker(v, cx) {
  v.picker = null; v.handle.focus(); cx.notify();
}

function choose(v, item, cx) {
  const { side } = v.picker;
  v.refs[side] = item.ref;
  if (side === "trunk") setShared(v.key, { trunk: item.ref });
  if (side !== "base") { v.selected.clear(); v.batch = null; }
  leavePicker(v, cx); load(v, cx);
}

// Merges are listed newest first. Later ones build on earlier ones, so pick oldest first.
function review(v, cx) {
  const rows = v.data.merges.filter(m => v.selected.has(m.hash)).reverse();
  const r = v.review = { rows, conflicts: undefined };
  v.handle.focus(); v.scroll.scroll_to_item(0, "top"); cx.notify();
  cx.spawn(async cx => {
    const found = await tryRestore(v.ctx, v.data.line, rows).catch(() => null);
    if (v.review === r) { r.conflicts = found; cx.notify(); }
  });
}

function restore(v, cx) {
  const { target, review: { rows } } = v, all = rows.length;
  v.busy = true; cx.notify();
  cx.spawn(async cx => {
    try {
      const result = await restoreMerges(v.ctx.on, target, rows);
      v.batch = { ref: target.ref, head: target.head, hashes: rows.map(m => m.hash) };
      v.selected.clear();
      if (result.unknown) notify({ title: "The result is unknown", body: `Git may still be running in ${target.path}. Check there before trying again.\n${result.output}`, level: "error", timeout: 20000 });
      else if (!result.done) notify({ title: `Stopped while restoring ${all} merges`, body: result.output, level: "warning", timeout: 15000 });
    } catch (e) {
      notify({ title: "Nothing was restored", body: String(e?.message ?? e), level: "error", timeout: 15000 });
    } finally {
      v.busy = false; changed(v);
      if (!v.closed) load(v, cx);
    }
  });
}

function toggle(v, item, cx) {
  if (v.block || !item || !canRestore(item)) return;
  if (!v.selected.delete(item.hash)) v.selected.add(item.hash);
  cx.notify();
}

function act(v, action, cx, value) {
  if (v.busy || v.stopped?.opBusy) return;
  if (action === "close") {
    if (v.picker) return leavePicker(v, cx);
    if (v.review) { v.review = null; cx.notify(); return; }
    return closeOverlay(v.overlay);
  }
  if (action === "refresh") return load(v, cx);
  if (action === "pick") return v.items.length ? pick(v, value, cx) : undefined;
  if (action === "choose") return choose(v, value, cx);
  if (!v.data) return;
  const row = v.rows[v.index], { line, base } = v.data;
  switch (action) {
    case "fold":
      if (row?.item || !row) return;
      v.folds[row.group.key] = !row.open; layout(v); cx.notify(); return;
    case "graph":
      if (row?.item) setShared("git-tree.jump", { ...v.ctx, hash: row.item.hash, seq: Date.now() });
      return;
    case "toggle": return toggle(v, row?.item, cx);
    case "suggest":
      if (v.block) return;
      v.selected = new Set(v.data.merges.filter(suggested).map(m => m.hash));
      v.folds.excluded = v.folds.absent = true; layout(v); cx.notify(); return;
    case "clear": v.selected.clear(); cx.notify(); return;
    case "review": return v.selected.size && !v.block ? review(v, cx) : undefined;
    case "restore": return v.review ? restore(v, cx) : undefined;
    // A new branch from the suggested start, or a checkout of the existing line.
    case "tree": return openCreate(v.ctx, v.plan ? { hash: v.plan.recut ? v.plan.start : base.hash } : { ref: line.ref, hash: line.hash });
    case "copy":
      cx.write_to_clipboard(lineReport(v.data, new Date(), v.plan));
      notify({ title: "Release report copied", body: v.data.line.name, level: "success", timeout: 2500 });
  }
}
