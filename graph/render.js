import { div, PathBuilder } from "gpui-kit";
import { h_flex } from "gpui-base";
import { home } from "herdr";
import { ADD, DEL } from "../diff/diff.js";
import { LANE_W, GAP, LABEL_TEXT, labelText } from "./geometry.js";
import { matches } from "./matches.js";
import { HOLD_COLOR, isHold } from "../refs/hold.js";

const LANES = ["ansi4", "ansi2", "ansi5", "ansi3", "ansi6", "ansi1"];

// A local path under the home folder, written from ~.
export const tilde = (p) => { const h = home(); return h && p.startsWith(h + "/") ? "~" + p.slice(h.length) : p; };

// Dots and curves, one stroked path per lane colour. Rows join seamlessly at their edges.
function drawGraph(v, g, head, t, h, work, stash) {
  // The stash lane (right of every branch) is drawn dashed and muted, whatever its index.
  const sl = v.stashLane ?? -1;
  const LW = LANE_W, x = k => k * LW + LW / 2 + 2, mid = h / 2, color = k => k === sl ? t.muted : t[LANES[k % LANES.length]];
  const pens = new Map();
  // A dashed pen for the line from the uncommitted node down to HEAD, and for stashes.
  const pen = (k, dash) => {
    dash = dash || k === sl;
    const c = color(k), id = `${c}${dash ? "-" : ""}`;
    if (!pens.has(id)) pens.set(id, [c, dash ? PathBuilder.stroke(1.6).dash_array([3, 3]) : PathBuilder.stroke(1.6)]);
    return pens.get(id)[1];
  };
  const curve = (b, x1, y1, x2, y2) => {
    b.move_to(x1, y1);
    if (x1 === x2) b.line_to(x2, y2);
    else b.cubic_bezier_to(x2, y2, x1, (y1 + y2) / 2, x2, (y1 + y2) / 2);
  };
  for (const k of g.through) curve(pen(k, g.dashed?.includes(k)), x(k), 0, x(k), h);
  // A curve between two lanes belongs to the branch side (the outer lane), as in Git Graph.
  for (const k of g.into) curve(pen(Math.max(k, g.col), g.dashed?.includes(k)), x(k), 0, x(g.col), mid);
  for (const j of g.out) curve(pen(Math.max(j, g.col), work), x(g.col), mid, x(j), h);
  const w = globalThis.window, cx = x(g.col), r = head ? 4.5 : 4;
  const circle = b => b.move_to(cx - r, mid).arc_to(r, r, 0, false, true, cx + r, mid).arc_to(r, r, 0, false, true, cx - r, mid).close().build();
  const box = div().w(v.lanes * LANE_W + 4).h(h).flex_none().relative();
  const layers = [...pens.values()].map(([c, b]) => w.paint_path(b.build(), c).absolute().inset_0());
  if (stash) {
    // A stash: a hollow square.
    const s = 3.6, sq = b => b.move_to(cx - s, mid - s).line_to(cx + s, mid - s).line_to(cx + s, mid + s).line_to(cx - s, mid + s).close().build();
    layers.push(w.paint_path(sq(PathBuilder.fill()), t.background).absolute().inset_0());
    layers.push(w.paint_path(sq(PathBuilder.stroke(1.6)), t.muted).absolute().inset_0());
    return box.children(layers);
  }
  if (work) {
    // Uncommitted: a dashed, hollow ring.
    layers.push(w.paint_path(circle(PathBuilder.fill()), t.background).absolute().inset_0());
    layers.push(w.paint_path(circle(PathBuilder.stroke(1.6).dash_array([2.5, 2])), color(g.col)).absolute().inset_0());
    return box.children(layers);
  }
  // HEAD is a hollow ring, every other commit a solid dot.
  layers.push(w.paint_path(circle(PathBuilder.fill()), head ? t.background : color(g.col)).absolute().inset_0());
  if (head) layers.push(w.paint_path(circle(PathBuilder.stroke(2.2)), color(g.col)).absolute().inset_0());
  return box.children(layers);
}

function drawRef(v, ref, t, dragging) {
  const hold = ref.kind === "tag" && isHold(ref.name);
  const color = hold ? HOLD_COLOR : ref.kind === "tag" ? t.ansi3 : ref.kind === "remote" ? t.ansi6 : ref.kind === "local" ? t.ansi2 : t.muted;
  return div().flex_none().px(5).rounded(4).border_1().border_color(color).text_color(color).text_size(LABEL_TEXT)
    .when(hold, e => e.bg(color + "20"))
    .when(Boolean(ref.head), e => e.bg(color + "26").font_semibold())
    .when(dragging, e => e.opacity(0.4)).child(labelText(ref));
}

export function drawRow(v, r, i, t, size) {
  const h = Math.ceil(size * 1.8);
  if (r.work) return workRow(v, r, i, t, h);
  const on = v.selected === r.hash, d = v.drag?.moving ? v.drag : null, over = d?.over === i;
  const hidden = r.stash ? 0 : r.parents.length - r.graph.out.length;
  // While searching, commits that don't match fade; the graph stays whole.
  const faded = Boolean(v.query) && !matches(r, v.query);
  return h_flex().id(`g-${i}`).w_full().h(h).flex_none().pr(8).gap(GAP).items_center().cursor_pointer()
    .when(on && !over, e => e.bg(t.selected)).when(!d, e => e.hover(s => s.bg(t.hover)))
    .when(over, e => e.bg(t.accent + "33").border_1().border_color(t.accent))
    .child(drawGraph(v, r.graph, r.head, t, h, false, Boolean(r.stash)))
    .child(h_flex().flex_1().min_w(0).gap(GAP).items_center().when(faded, e => e.opacity(0.35))
      .child(div().flex_none().text_color(t.dim).child(r.short))
      .when(Boolean(r.stash), e => e.child(div().flex_none().px(5).rounded(4).border_1().border_color(t.muted).text_color(t.muted)
        .text_size(LABEL_TEXT).child(r.stash)))
      .children(r.refs.map(n => drawRef(v, n, t, d && i === d.from && n.kind === "local" && n.name === d.src)))
      .when(hidden > 0, e => e.child(div().flex_none().text_size(10).text_color(t.muted)
        .child(`… ${hidden} hidden parent${hidden === 1 ? "" : "s"}`)))
      .child(div().flex_1().min_w(0).truncate().when(r.head, e => e.font_semibold()).when(Boolean(r.stash), e => e.italic().text_color(t.muted)).child(r.subject))
      .child(div().flex_none().text_size(11).text_color(t.dim).child(r.stash ? r.when : `${r.author} · ${r.when}`)));
}

// "Uncommitted changes" with how many files are added, modified, deleted and in conflict;
// another worktree's row names its branch (or folder) and shows where it is.
function workRow(v, r, i, t, h) {
  const { added, modified, deleted, conflicts } = r.counts, other = r.hash !== "WORKTREE";
  const chip = (n, sign, color) => div().flex_none().px(5).rounded(4).bg(color + "22").text_color(color).text_size(LABEL_TEXT).child(`${sign}${n}`);
  return h_flex().id(`g-${i}`).w_full().h(h).flex_none().pr(8).gap(GAP).items_center().cursor_pointer()
    .when(v.selected === r.hash, e => e.bg(t.selected))
    .when(!v.drag?.moving, e => e.hover(s => s.bg(t.hover)))
    .child(drawGraph(v, r.graph, false, t, h, true))
    .when(other, e => e.child(div().flex_none().px(5).rounded(4).border_1().border_color(t.ansi5).text_color(t.ansi5).text_size(LABEL_TEXT)
      .child(`⎇ ${r.branch ?? r.dir.split("/").pop()}`)))
    .child(div().flex_none().italic().text_color(t.muted).child("Uncommitted changes"))
    .when(conflicts > 0, e => e.child(chip(conflicts, "! ", DEL)))
    .when(added > 0, e => e.child(chip(added, "+", ADD)))
    .when(modified > 0, e => e.child(chip(modified, "~", t.ansi3)))
    .when(deleted > 0, e => e.child(chip(deleted, "−", DEL)))
    .child(div().flex_1())
    .when(!r.graph.out.length, e => e.child(div().flex_none().text_size(11).text_color(t.dim).child("HEAD not loaded")))
    .when(other, e => e.child(div().flex_none().min_w(0).truncate().text_size(11).text_color(t.dim).child(tilde(r.dir))));
}
