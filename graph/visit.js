import { settings, shared, setShared } from "herdr";
import { LIMIT } from "../git/log.js";

// A search result may be thousands of pages away. Start a bounded graph at
// that commit (at its base for a stash), without losing the original scope.
export function visitResult(v, tip) {
  const current = shared("git-tree.only");
  const rowHeight = Math.ceil((settings().font_size ?? 13) * 1.8);
  const index = Math.floor(v.listScroll.offset().y / rowHeight);
  const back = (v.shownOnly && current?.back) || {
    top: v.rows[index]?.hash, index,
    filter: v.shownOnly ? current : null, quick: v.quick, limit: v.limit ?? LIMIT, selected: v.selected,
  };
  v.quick = {};
  v.limit = LIMIT;
  setShared("git-tree.only", { root: v.root, on: v.on, ref: tip, back });
}

export function leaveResult(v, cx) {
  const back = shared("git-tree.only")?.back;
  if (back) {
    v.quick = back.quick;
    v.limit = back.limit;
    v.restoreGraph = back;
    v.focus.focus();
  }
  setShared("git-tree.only", back?.filter ?? null);
  cx.notify();
}

export function restoreGraph(v, cx) {
  const back = v.restoreGraph;
  if (!back || shared("git-tree.only")?.back) return;
  v.restoreGraph = null;
  if (back.selected && v.rows.some(r => r.hash === back.selected)) v.pick(back.selected, cx);
  else v.unselect(cx);
  const top = v.rows.findIndex(r => r.hash === back.top);
  if (v.rows.length) v.listScroll.scroll_to_item(top >= 0 ? top : Math.min(back.index, v.rows.length - 1), "top");
}
