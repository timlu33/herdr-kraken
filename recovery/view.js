import { div } from "gpui-kit";
import { h_flex, v_flex, Input, Scrollbar, v_virtual_list } from "gpui-base";
import { theme } from "herdr";
import { filters, logName } from "./entries.js";

const stop = (_, cx) => cx.stop_propagation();
const line = () => h_flex().flex_none().items_center().gap(8);
const text = (s, color) => div().min_w(0).truncate().text_color(color).child(s);
const cell = (s, color, w) => text(s, color).flex_none().w(w);
const time = seconds => new Date(seconds * 1000).toISOString().slice(0, 19).replace("T", " ");
const input = (state, t) => div().flex_1().min_w(0).border_1().border_color(t.input).rounded(6).px(9).py(5).bg(t.raised)
  .child(Input.new(state).w_full().h(22).text_color(t.foreground));

function button(v, t, id, label, enabled = true, accent = false) {
  const can = enabled && !v.busy && (!v.loading || id === "close");
  return div().id(`recovery-${id}`).flex_none().px(9).py(6).rounded(6).border_1()
    .border_color(accent && can ? t.accent : t.border).text_color(!can ? t.dim : accent ? t.accent : t.foreground)
    .on_mouse_down("left", stop).when(can, el => el.cursor_pointer().hover(s => s.bg(t.hover)).on_click((_, cx) => v.action(id, cx)))
    .child(label);
}

function list(v, t, picker) {
  const items = picker ? v.refs : v.visible, id = picker ? "recovery-refs" : "recovery-entries";
  if (!items.length) return text(v.loading ? "Reading reflog…" : picker ? "No matching branches" : v.error ? "" :
    v.rows.length ? "No matches in loaded entries" : "No reflog entries for this ref", t.muted).p(16).flex_1();
  const colors = { Commit: t.ansi2, Amend: t.ansi3, Checkout: t.ansi6, Reset: t.ansi1, Rebase: t.ansi5, Merge: t.ansi4 };
  const row = item => line().h(35).px(16).cursor_pointer().when(item === (picker ? v.ref : v.row), el => el.bg(t.selected))
    .hover(s => s.bg(t.hover))
    .when(picker, el => el.child(text(item === "HEAD" ? "HEAD · current worktree" : logName(item), t.foreground)))
    .when(!picker, el => el.child(cell(time(item.time), t.muted, 142)).child(cell(item.type, colors[item.type] ?? t.foreground, 88))
      .child(cell(item.after?.slice(0, 10) ?? "—", t.accent, 90)).child(text(item.message || item.subject || "—", t.foreground).flex_1())
      .child(cell(item.actor, t.muted, 132)).child(cell(item.selector, t.muted, 142)));
  return div().relative().min_h(0).flex_1().id(`${id}-body`)
    .child(v_virtual_list(id, items.length, 35, i => String(i), range => items.slice(range.start, range.end).map(row))
      .size_full().track_scroll(picker ? v.refsScroll : v.scroll).on_item_click((key, cx) => {
        if (items !== (picker ? v.refs : v.visible)) return;
        v.action(picker ? "ref" : "select", cx, picker ? items[Number(key)] : Number(key));
      }))
    .child(Scrollbar.vertical(id).viewport_from_layout().absolute().inset_0());
}

function endpoint(v, t, side, label) {
  const hash = v.row[side], commit = v.details[side], selected = v.side === side && commit;
  return line().id(`recovery-${side}`).h(30).px(8).rounded(5)
    .when(Boolean(selected), e => e.bg(t.selected))
    .when(Boolean(commit), e => e.cursor_pointer().hover(s => s.bg(t.hover)).on_click((_, cx) => v.action("side", cx, side)))
    .child(cell(label, selected ? t.accent : t.muted, 56).font_semibold())
    .child(cell(hash?.slice(0, 12) ?? "—", commit ? t.accent : t.dim, 102))
    .child(text(commit ? commit.subject : hash ? "Commit unavailable" : "No recorded commit", commit ? t.foreground : t.dim).flex_1())
    .when(Boolean(commit), e => e.child(text(commit.author, t.muted).max_w(200)).child(text(time(commit.time), t.dim)));
}

function detail(v, t) {
  const d = v.details, r = v.row, active = d?.[v.side];
  const summary = d?.removed == null ? "" : `${d.removed} before only  ·  ${d.added} after only  ·  ${d.files ?? "—"} changed files`;
  return v_flex().h(238).flex_none().px(16).py(10).gap(5).border_t(1).border_color(t.border)
    .child(line().h(22).child(text(`${r.selector} · ${r.type}`, t.foreground).font_semibold().max_w(300))
      .child(text(r.actor, t.muted).flex_1()).child(text(summary, d?.removed ? t.ansi3 : t.muted)))
    .when(!d, el => el.child(text(v.detailError || "Inspecting commits…", v.detailError ? t.ansi1 : t.muted)))
    .when(Boolean(d), el => el.child(endpoint(v, t, "before", "Before")).child(endpoint(v, t, "after", "After"))
      .child(v_flex().id(`recovery-message-${r.selector}-${v.side}`).flex_1().min_h(0).overflow_y_scrollbar().py(4).gap(4)
        .child(div().flex_none().text_color(t.muted).child(r.message || "No reflog message"))
        .when(Boolean(active), box => box.child(div().flex_none().text_color(t.accent).child(active.hash))
          .child(div().flex_none().child(active.body || active.subject))))
      .child(line().h(34).child(button(v, t, "copy", "Copy SHA", !!active)).child(button(v, t, "graph", "Show in Graph", !!active))
        .child(button(v, t, "head", "Compare with HEAD", !!active)).child(button(v, t, "compare", "Compare Before / After", !!d.before && !!d.after))
        .child(div().flex_1()).child(button(v, t, "recover", `Recover ${v.side === "before" ? "Before" : "After"} as New Branch…`, !!active, true))));
}

function history(v, t) {
  return v_flex().flex_1().min_h(0)
    .child(line().px(16).h(52)
      .child(line().id("recovery-logs").max_w(300).px(10).h(34).rounded(6).border_1().border_color(t.input)
        .when(!v.loading, el => el.cursor_pointer().hover(s => s.bg(t.hover)).on_click((_, cx) => v.action("logs", cx)))
        .child(text(`${logName(v.ref)} Reflog`, t.accent)).child(text("⌄", t.muted)))
      .child(input(v.search, t)))
    .child(line().h(34).px(12).gap(4).children(filters.map(f => div().id(`recovery-filter-${f}`).px(7).py(5).rounded(5)
      .when(v.filter === f, el => el.bg(t.selected).text_color(t.accent).font_semibold())
      .when(!v.loading, el => el.cursor_pointer().hover(s => s.bg(t.hover)).on_click((_, cx) => v.action("filter", cx, f))).child(f))))
    .child(line().h(30).px(16).text_size(11).bg(t.chrome).child(cell("TIME · UTC", t.muted, 142)).child(cell("OPERATION", t.muted, 88))
      .child(cell("COMMIT", t.muted, 90)).child(text("REFLOG MESSAGE", t.muted).flex_1())
      .child(cell("ACTOR", t.muted, 132)).child(cell("REFLOG", t.muted, 142)))
    .child(list(v, t, false))
    .child(line().px(16).h(38).text_size(11).child(text(`${v.visible.length} shown · ${v.rows.length} loaded`, t.muted))
      .child(text("Select Before or After below to inspect, compare or recover that commit.", t.dim).flex_1())
      .when(v.more, el => el.child(button(v, t, "more", v.loading ? "Loading…" : `Load ${v.pageSize} more`))))
    .when(Boolean(v.row), el => el.child(detail(v, t)));
}

function form(v, t) {
  const { commit, created, side, error } = v.form;
  return v_flex().flex_1().min_h(0).p(18).gap(12)
    .child(text(`${side === "before" ? "Before" : "After"} · ${v.row.selector} · ${v.row.message}`, t.muted))
    .child(text(commit.hash, t.accent)).child(text(`${commit.author} · ${time(commit.time)} UTC`, t.muted))
    .child(div().id("recovery-preview").flex_1().min_h(0).overflow_y_scrollbar().p(12).rounded(6).bg(t.surface).child(commit.body || commit.subject))
    .when(!created, el => el.child(text("New local branch", t.muted)).child(line().child(input(v.name, t)))
      .child(text("Creates a new branch only. HEAD, the index and working files stay where they are.", t.muted)))
    .when(Boolean(created), el => el.child(text(`Created ${created}`, t.ansi2).font_semibold())
      .child(text("Your checkout has not changed. Switching branches is optional and can update working files.", t.muted)))
    .when(Boolean(error), el => el.child(div().flex_none().text_color(t.ansi1).child(error)))
    .child(line().justify_end().child(button(v, t, "back", created ? "Done" : "Cancel"))
      .child(created ? button(v, t, "checkout", v.busy ? "Checking out…" : "Checkout Branch") :
        button(v, t, "create", v.busy ? "Creating…" : "Create Recovery Branch", Boolean(v.name.value().trim()), true)));
}

export function renderRecovery(v) {
  const t = theme(), back = v.form || v.picking ? "back" : "close";
  const title = v.form ? "Recover as New Branch" : v.picking ? "Choose Reflog" : "Recovery Center";
  return v_flex().id("recovery-center").size_full().min_h(0).bg(t.background).text_color(t.foreground).text_size(12)
    .track_focus(v.handle).on_key_down((e, cx) => {
      if (e.key === "escape") v.action(back, cx);
      else if (back === "close" && (e.keystroke === "cmd-f" || e.keystroke === "ctrl-f")) v.search.focus();
      else if (back === "close" && !v.loading && (e.key === "up" || e.key === "down")) {
        const at = v.index + (e.key === "up" ? -1 : 1);
        if (v.visible[at]) { v.action("select", cx, at); v.scroll.scroll_to_item(at); }
      } else return;
      cx.stop_propagation();
    })
    .child(line().h(44).px(16).bg(t.chrome).child(div().font_semibold().text_size(15).child(title))
      .child(text(v.ctx.root, t.muted).flex_1())
      .when(back === "close", el => el.child(button(v, t, "refresh", v.loading ? "Loading…" : "Refresh")))
      .child(button(v, t, "close", "×")))
    .when(Boolean(v.error), el => el.child(div().flex_none().px(16).py(6).text_color(t.ansi1).child(v.error)))
    .child(v_flex().flex_1().min_h(0).on_mouse_down("left", stop)
      .child(v.form ? form(v, t) : v.picking ? v_flex().flex_1().min_h(0).p(14).gap(10)
        .child(line().child(input(v.findRef, t)).child(button(v, t, "back", "Back"))).child(list(v, t, true)) : history(v, t)));
}
