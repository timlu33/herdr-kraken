import { div } from "gpui-kit";
import { h_flex, v_flex, Input, Scrollbar, v_virtual_list } from "gpui-base";
import { closeOverlay, theme } from "herdr";
import { DEL } from "../diff/diff.js";
import { menuScroll } from "../views/menu-scroll.js";
import { integrationRow } from "./integration.js";

const text = (value, color) => div().min_w(0).truncate().text_color(color).child(value);
const ROW = 30;

function upstreamList(v, t) {
  const refs = v.visible;
  if (!refs?.length) return text(v.error ?? (refs ? "No matching remote branches" : "Loading remote branches…"), v.error ? DEL : t.dim);
  const id = "branch-upstreams";
  const list = v_virtual_list(id, refs.length, ROW, i => String(i), range =>
    refs.slice(range.start, range.end).map((ref, j) => h_flex().h(ROW).items_center().px(8).rounded(6).cursor_pointer()
      .when(v.at === range.start + j, el => el.bg(t.selected)).hover(s => s.bg(t.hover))
      .child(text(ref.slice("refs/remotes/".length), ref === v.p.row.upstream ? t.accent : t.foreground))))
    .track_scroll(v.optionsScroll).on_item_click((key, cx) => {
      if (refs !== v.visible || v.busy) return;
      v.at = Number(key); cx.notify();
    });
  return div().relative().flex_1().min_h(0).child(list.size_full())
    .child(Scrollbar.vertical(id).viewport_from_layout().absolute().inset_0());
}

function nameForm(v, t) {
  const { row, taken } = v.p;
  const [title, hint, action] = {
    create: [`New branch from ${row?.name ?? "HEAD"}`, "Creates a local branch without tracking an upstream.", "Create & Switch"],
    track: [`Track ${row?.name}`, taken ? "Name already in use. Choose a different local branch name." : "Enter a new local branch name.", "Checkout"],
    rename: [`Rename ${row?.name}`, `Upstream: ${row?.upstream ?? "none"} · remote branches won't be renamed`, "Rename"],
    set: [`Set upstream for ${row?.name}`, `Current upstream: ${row?.upstream ?? "none"}`, "Set Upstream"],
  }[v.form];
  const enabled = !v.busy && (v.form === "set" ? !!v.visible?.length : !!v.input.value().trim());
  const button = (label, active, color, fn) => div().id(`branch-${label}`).rounded(6).px(10).py(6)
    .border_1().border_color(t.border).text_color(active ? color : t.dim)
    .when(active, el => el.cursor_pointer().hover(s => s.bg(t.hover)).on_click((_e, cx) => fn(cx))).child(label);
  return v_flex().size_full().p(12).gap(9)
    .child(text(title, t.foreground).font_semibold())
    .child(text(hint, t.muted).text_size(11.5))
    .child(div().flex_none().h(32).px(8).rounded(6).border_1().border_color(v.error ? DEL : t.accent)
      .child(Input.new(v.input).w_full().h_full().text_color(t.foreground)))
    .when(v.form === "set", el => el.child(upstreamList(v, t)))
    .when(Boolean(v.error && (v.form !== "set" || v.visible?.length)), el => el.child(text(v.error.split("\n")[0], DEL).text_size(11.5)))
    .child(h_flex().flex_none().gap(8).items_center()
      .child(text(v.busy ? `${v.busy}…` : "", t.dim).flex_1())
      .child(button("Cancel", !v.busy, t.muted, () => closeOverlay(v.p.overlay)))
      .child(button(action, enabled, t.accent, v.submit)));
}

function keyDown(v, list, e, cx) {
  if (v.busy) return;
  if (e.key === "escape") closeOverlay(v.p.overlay);
  else if (e.key === "enter" && !v.form) v.choose(list[v.at], cx);
  else if (e.key === "up" || e.key === "down") {
    const count = v.form ? v.visible?.length : list.length;
    if (!count) return;
    v.at = (v.at + (e.key === "up" ? -1 : 1) + count) % count;
    v.confirming = -1;
    if (v.form) v.optionsScroll.scroll_to_item(v.at, "center");
    else v.scroll.scroll_to_item(v.at);
  } else return;
  cx.stop_propagation(); cx.notify();
}

export function renderBranchActions(v, _cx) {
  const t = theme(), list = v.page?.items ?? v.list;
  const root = v_flex().id("branch-actions").track_focus(v.handle).w_full().min_h(0)
    .bg(t.popover).text_size(12.8).on_key_down((e, cx) => keyDown(v, list, e, cx));
  if (v.form) return root.h_full().child(nameForm(v, t));
  const title = v.checkingHost ? `Checking ${v.checkingHost}…` : v.page?.title ?? v.p.row?.name ?? "HEAD";
  return root.p(5)
    .child(text(v.busy ? `${v.busy}…` : title, t.muted).flex_none().px(8).pt(3).pb(5).text_size(11.5))
    .child(menuScroll("branch-action-items", v.scroll, 510, list.map((it, i) => {
        if (it.op === "integrate") return integrationRow(v, t, it, i, cx => v.choose(it, cx));
        const armed = v.confirming === i;
        const label = it.op === "back" ? "Back to branch menu" : armed ? it.confirm : it.label;
        return v_flex().flex_none().when(Boolean(it.separator), el => el.child(div().mx(7).my(4).h(1).bg(t.border)))
          .child(v_flex().id(`branch-${i}-${it.op}-${it.action ?? ""}`).h(it.detail ? 48 : 31).px(8).rounded(7).justify_center()
            .when(v.at === i, el => el.bg(armed ? DEL + "33" : t.selected)).hover(s => s.bg(t.hover))
            .on_click((_e, cx) => v.choose(it, cx))
            .child(text(label, v.busy ? t.dim : it.danger ? DEL : t.foreground).when(armed, el => el.font_semibold()))
            .when(Boolean(it.detail), el => el.child(text(it.detail, t.muted).text_size(11))));
      })));
}
