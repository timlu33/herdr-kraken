import { div } from "gpui-kit";
import { h_flex, Input } from "gpui-base";

export const stop = (_, cx) => cx.stop_propagation();
export const line = () => h_flex().flex_none().items_center().gap(8);
export const text = (s, color) => div().min_w(0).truncate().text_color(color).child(s);
export const date = seconds => new Date(seconds * 1000).toISOString().slice(0, 19).replace("T", " ");
export const displayPath = path => /[\x00-\x1f\x7f]/.test(path) ? JSON.stringify(path) : path;
export const input = (state, t) => div().flex_1().min_w(0).border_1().border_color(t.input).rounded(6).px(9).py(5).bg(t.raised)
  .child(Input.new(state).w_full().h(22).text_color(t.foreground));

export function button(v, t, op, label, enabled = true, color = null, value) {
  const can = enabled && !v.busy;
  const id = ["age", "kind", "mode", "include", "compare"].includes(op) ? `${op}-${value}` : op === "copy" ? label : op;
  return div().id(`stash-${id}`).flex_none().px(9).py(6).rounded(6).border_1()
    .border_color(can && color ? color : t.border).text_color(can ? color || t.foreground : t.dim)
    .on_mouse_down("left", stop).when(can, e => e.cursor_pointer().hover(s => s.bg(t.hover)).on_click((_, cx) => v.act(op, cx, value)))
    .child(label);
}
