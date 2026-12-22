import { InputState, VirtualListScrollHandle } from "gpui-base";
import { checking, closeOverlay, notify, openOverlay, props, setShared, shared } from "herdr";
import { isHold } from "../refs/hold.js";
import { creationRefs } from "../trees/create-git.js";
import { readLine, readPlace, tryPlan } from "./line-git.js";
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
  v.items = []; v.rows = []; v.folds = {}; v.index = 0; v.generation = 0;
  v.action = (action, cx, value) => act(v, action, cx, value);
  if (!checking()) load(v, cx);
}

export function closeReleaseLine(v) {
  v.closed = true; v.generation++;
  v.search.release(); v.scroll.release();
}

// Refs are read again on every load, so a refresh follows moved branches.
function load(v, cx) {
  const run = ++v.generation;
  v.loading = true; v.error = null; v.data = null; v.rows = []; cx.notify();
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
      const data = await readLine(v.ctx, refs);
      if (run !== v.generation) return;
      v.data = data; v.plan = planCut(data); v.groups = groupLine(data); layout(v);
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
  leavePicker(v, cx); load(v, cx);
}

function act(v, action, cx, value) {
  if (action === "close") return v.picker ? leavePicker(v, cx) : closeOverlay(v.overlay);
  if (action === "refresh") return load(v, cx);
  if (action === "pick") return v.items.length ? pick(v, value, cx) : undefined;
  if (action === "choose") return choose(v, value, cx);
  if (!v.data) return;
  const row = v.rows[v.index];
  switch (action) {
    case "fold":
      if (row?.item || !row) return;
      v.folds[row.group.key] = !row.open; layout(v); cx.notify(); return;
    case "graph":
      if (row?.item) setShared("git-tree.jump", { ...v.ctx, hash: row.item.hash, seq: Date.now() });
      return;
    case "copy":
      cx.write_to_clipboard(lineReport(v.data, new Date(), v.plan));
      notify({ title: "Release report copied", body: v.data.line.name, level: "success", timeout: 2500 });
  }
}
