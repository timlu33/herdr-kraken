import { div } from "gpui-kit";
import { h_flex, v_flex, Input, Scrollbar, v_virtual_list } from "gpui-base";
import { theme } from "herdr";
import { HOLD_COLOR } from "../refs/hold.js";
import { describe, planText } from "./report.js";

const ROW = 32;
const names = { trunk: "Trunk", line: "Line", base: "Compare with" };
const states = { included: "Included", excluded: "Excluded", restored: "Restored", absent: "Not in line", review: "Needs review" };
const line = () => h_flex().items_center().flex_none();
const text = (s, color) => div().min_w(0).truncate().text_color(color).child(s);
const cell = (s, color, w) => text(s, color).w(w).flex_none();
const stop = (_, cx) => cx.stop_propagation();
const shortRef = ref => ref.replace(/^refs\/(?:heads|remotes|tags)\//, "");

function button(v, t, action, label, { value = "", active = false, enabled = true } = {}) {
  return div().id(`release-${action}-${value}`).flex_none().max_w(300).truncate().rounded(5).px(8).py(5)
    .text_color(!enabled ? t.dim : active ? t.accent : t.muted).when(active && enabled, el => el.bg(t.selected).font_semibold())
    .on_mouse_down("left", stop)
    .when(enabled, el => el.cursor_pointer().hover(s => s.bg(t.hover)).on_click((_, cx) => v.action(action, cx, value)))
    .child(label);
}

function header(t, { group, open }, selected) {
  return line().h(ROW).px(14).gap(8).cursor_pointer().bg(selected ? t.selected : t.chrome).hover(s => s.bg(t.hover))
    .child(cell(open ? "▾" : "▸", t.muted, 12))
    .child(text(`${group.title} · ${group.rows.length}`, group.warn ? t.ansi3 : t.foreground).font_semibold());
}

function entry(v, t, { item }, selected) {
  const color = { excluded: t.ansi3, restored: t.ansi6, review: t.ansi1 }[item.state] ?? t.muted;
  return line().h(ROW).pl(34).pr(14).cursor_pointer().when(selected, el => el.bg(t.selected)).hover(s => s.bg(t.hover))
    .child(text(item.subject, t.foreground).flex_1().pr(12))
    .child(cell(item.hash.slice(0, 9), t.ansi6, 88))
    .child(cell(states[item.state] ?? "—", color, 104))
    .child(text(describe(item, v.data.base) || "—", item.holds?.length ? HOLD_COLOR : t.muted).flex_1());
}

function list(v, t, id, rows, render, click) {
  return div().id(`${id}-box`).relative().flex_1().min_h(0).on_mouse_down("left", stop)
    .child(v_virtual_list(id, rows.length, ROW, i => String(i), range => rows.slice(range.start, range.end).map((row, i) => render(row, range.start + i)))
      .size_full().track_scroll(v.scroll).on_item_click((key, cx) => click(Number(key), cx)))
    .child(Scrollbar.vertical(id).viewport_from_layout().absolute().inset_0());
}

function picker(v, t) {
  const { visible, side } = v.picker;
  if (!visible.length) return text("No matching branches or tags", t.muted).flex_1().p(16);
  return list(v, t, "release-refs", visible, item => line().h(ROW).px(14).cursor_pointer().hover(s => s.bg(t.hover))
    .child(text(item.label, item.ref === v.refs[side] ? t.accent : t.foreground).flex_1()),
  (i, cx) => { if (v.picker?.visible === visible) v.action("choose", cx, visible[i]); });
}

function merges(v, t) {
  const { rows } = v;
  if (!rows.length) return text(v.loading ? "Reading the release line…" : "", t.muted).flex_1().p(16);
  return list(v, t, "release-merges", rows, (row, i) => row.item ? entry(v, t, row, i === v.index) : header(t, row, i === v.index),
    (i, cx) => {
      if (v.rows !== rows) return;
      v.index = i; v.handle.focus();
      if (!rows[i].item) v.action("fold", cx);
      cx.notify();
    });
}

function keyDown(v, e, cx) {
  if (e.key === "escape") v.action("close", cx);
  else if (v.picker || !v.rows.length) return;
  else if (e.key === "up" || e.key === "down") {
    v.index = Math.max(0, Math.min(v.rows.length - 1, v.index + (e.key === "up" ? -1 : 1)));
    v.scroll.scroll_to_item(v.index); cx.notify();
  } else if (e.key === "enter" && v.handle.is_focused()) v.action(v.rows[v.index].item ? "graph" : "fold", cx);
  else return;
  cx.stop_propagation();
}

function footer(v, t) {
  const { data } = v, item = v.rows[v.index]?.item;
  const holds = data.holds.checkedAt ? `Origin Holds checked at ${new Date(data.holds.checkedAt).toLocaleTimeString()}` :
    data.holds.origin ? "Local Holds only · Refresh origin in Holds to include shared ones" : "Local Holds only";
  return v_flex().flex_none().px(14).py(8).gap(5).bg(t.chrome)
    .when(Boolean(item), el => el.child(line().gap(8).child(text(item.subject, t.foreground).flex_1()).child(button(v, t, "graph", "Show in Graph"))))
    .when(Boolean(item), el => el.child(text(describe(item, data.base) || item.hash, t.muted)))
    .child(text([data.cut ? `Cut at ${data.cut.slice(0, 9)}` : "Cut before the listed merges",
      data.truncated && `Latest ${data.merges.length} trunk merges only`, holds,
      data.holds.outside.length > 0 && `${data.holds.outside.length} Holds outside the listed merges`].filter(Boolean).join(" · "), t.dim).text_size(11));
}

function plan(v) {
  const { data } = v;
  if (v.plan) return planText(v.plan, data.base);
  return data.cut === data.line.hash && !data.base ? "Not cut yet · Choose the previous version under Compare with to plan the next one" : null;
}

export function renderReleaseLine(v) {
  const t = theme(), p = v.picker, next = v.data && !p ? plan(v) : null;
  return v_flex().id("release-line").size_full().min_h(0).bg(t.background).text_color(t.foreground).text_size(12)
    .track_focus(v.handle).on_key_down((e, cx) => keyDown(v, e, cx))
    .child(line().px(14).h(44).gap(8).bg(t.chrome)
      .child(div().flex_none().font_semibold().text_size(14).text_color(t.accent).child(p ? `Choose ${names[p.side].toLowerCase()}` : "Release Line"))
      .child(text(v.ctx.root, t.muted).flex_1())
      .when(!p, el => el.child(button(v, t, "refresh", "Refresh")).child(button(v, t, "copy", "Copy Report", { active: true, enabled: Boolean(v.data) })))
      .child(button(v, t, "close", p ? "Back" : "×")))
    .when(!p, el => el.child(line().px(8).h(42).gap(4).children(Object.keys(names).map(side =>
      button(v, t, "pick", `${names[side]}: ${v.refs[side] ? shortRef(v.refs[side]) : side === "base" ? "None" : "Choose…"} ⌄`, { value: side })))))
    .when(Boolean(p), el => el.child(line().px(14).h(51).child(div().flex_1().min_w(0).px(9).py(5).border_1().border_color(t.input).rounded(6).bg(t.raised)
      .child(Input.new(v.search).w_full().h(22).text_color(t.foreground)))))
    .when(Boolean(v.error) && !p, el => el.child(text(v.error, t.ansi1).px(14).py(5).flex_none()))
    .when(Boolean(next), el => el.child(text(next, t.ansi6).px(14).pb(10).flex_none()))
    .child(p ? picker(v, t) : merges(v, t))
    .when(Boolean(v.data) && !p, el => el.child(footer(v, t)));
}
