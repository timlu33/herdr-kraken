import { settings } from "herdr";
import { openDropMenu } from "../menu.js";
import { LANE_W, GAP, MONO, LABEL_TEXT, LABEL_PAD, columns, labelWidth } from "./geometry.js";

// Drag auto-scroll: the band at each edge of the list, and how often it scrolls.
const EDGE = 28, EDGE_TICK = 70;

// The label at x (script px from the row's left edge), laid out as row() draws them.
export function labelAt(v, row, x, size) {
  let left = v.lanes * LANE_W + 4 + GAP + 7 * size * MONO + GAP;
  // A stash row has its stash@{n} label first.
  if (row.stash) left += LABEL_PAD + columns(row.stash) * LABEL_TEXT * MONO + GAP;
  for (const r of row.refs) {
    const w = labelWidth(r);
    if (x >= left - 3 && x <= left + w + 3) return r;
    left += w + GAP;
  }
  return null;
}

// Where a point in the list area lands: the row under it, and the branch label under it if any.
// `lx`/`ly` are script px against the list area; scroll offsets are too.
export function hit(v, lx, ly, size) {
  const h = Math.ceil(size * 1.8);
  const x = lx + (v.xScroll.offset().x ?? 0);
  const y = ly + (v.listScroll.offset().y ?? 0);
  const index = Math.floor(y / h), row = v.rows[index];
  if (!row) return { index: -1, row: null, ref: null, x: lx, y: ly };
  return { index, row, ref: labelAt(v, row, x, size), x: lx, y: ly };
}

// Event positions are window px; layout is script px.
export function localPoint(v, e) { const z = settings().zoom ?? 1; return [e.local_position.x / z, e.local_position.y / z]; }

// A press on a local branch label may become a drag; a plain click still selects.
export function press(v, e, size, cx) {
  v.comparePress = e.modifiers.platform || e.modifiers.control;
  if (v.comparePress) return;
  if (e.click_count > 1) return;
  const at = hit(v, ...localPoint(v, e), size);
  if (at.ref?.kind !== "local") return;
  v.drag = { src: at.ref.name, from: at.index, x0: at.x, y0: at.y, x: at.x, y: at.y, over: -1, moving: false };
  cx.notify();
}

// The branch or commit a drop on this row means: a local branch, else a remote one, else the commit.
export function dropTarget(v, row, src) {
  const local = row.refs.find(r => r.kind === "local" && r.name !== src);
  if (local) return { ref: local.name, label: local.name };
  const remote = row.refs.find(r => r.kind === "remote" && !r.name.endsWith("/HEAD"));
  if (remote) return { ref: remote.name, label: remote.name };
  return { ref: row.hash, label: row.short };
}

export function dragMove(v, e, size, cx) {
  const d = v.drag;
  if (!d) return;
  if (e.pressed_button !== "left") { endDrag(v); cx.notify(); return; } // Released outside the window.
  [d.x, d.y] = localPoint(v, e);
  if (!d.moving && Math.hypot(d.x - d.x0, d.y - d.y0) < 5) return;
  d.moving = true;
  retarget(v, size);
  // Near the top or bottom edge, keep scrolling while the pointer stays there.
  if (dragEdge(v) && !d.scroller) d.scroller = cx.timer.every(EDGE_TICK, cx => edgeScroll(v, size, cx));
  cx.notify();
}

function retarget(v, size) {
  const d = v.drag, at = hit(v, d.x, d.y, size);
  d.over = at.row && !at.row.work && !at.row.stash && at.index !== d.from && dropTarget(v, at.row, d.src).ref !== d.src ? at.index : -1;
}

// -1 above, +1 below, 0 inside; with how deep into the edge band the pointer is (0..1).
function dragEdge(v) {
  const d = v.drag, height = v.listScroll.viewport_size().height;
  if (!d?.moving || !height) return 0;
  if (d.y < EDGE) return -Math.min(1, (EDGE - d.y) / EDGE);
  if (d.y > height - EDGE) return Math.min(1, (d.y - (height - EDGE)) / EDGE);
  return 0;
}

// The list scrolls by whole rows: deeper into the band (or past it) moves faster.
function edgeScroll(v, size, cx) {
  const d = v.drag, dir = dragEdge(v);
  if (!d?.moving || !dir) { d?.scroller?.cancel(); if (d) d.scroller = null; return; }
  const h = Math.ceil(size * 1.8), off = v.listScroll.offset().y ?? 0;
  const first = Math.floor(off / h), shown = Math.floor(v.listScroll.viewport_size().height / h);
  const step = Math.max(1, Math.round(Math.abs(dir) * 3));
  if (dir < 0) { if (first <= 0) return; v.listScroll.scroll_to_item(Math.max(0, first - step), "top"); }
  else {
    const last = first + shown;
    if (last >= v.rows.length - 1) return;
    v.listScroll.scroll_to_item(Math.min(v.rows.length - 1, last + step - 1));
  }
  // The rows moved under a still pointer: re-aim once the scroll has landed.
  cx.timer.after(EDGE_TICK / 2, cx => { if (v.drag === d) { retarget(v, size); cx.notify(); } });
  cx.notify();
}

function endDrag(v) { v.drag?.scroller?.cancel(); v.drag = null; }

export function dragEnd(v, cx) {
  const d = v.drag;
  endDrag(v); cx.notify();
  if (!d?.moving || d.over < 0) return;
  const row = v.rows[d.over];
  if (row) openDropMenu(v.root, v.on, d.src, dropTarget(v, row, d.src));
}
