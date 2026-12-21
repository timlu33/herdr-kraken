import { div } from "gpui-kit";
import { h_flex, v_flex, Input, Textarea, Scrollbar, v_virtual_list } from "gpui-base";
import { theme } from "herdr";
import { repoAgent } from "../ai/ai-commit.js";
import { releaseFormats } from "../ai/ai-release.js";

const stop = (_, cx) => cx.stop_propagation();
const line = () => h_flex().flex_none().items_center().gap(8);
const text = (s, color) => div().min_w(0).truncate().text_color(color).child(s);
const box = t => div().flex_none().px(10).py(7).bg(t.raised).border_1().border_color(t.input).rounded(6);

function button(v, t, name, label, enabled = true, active = false, value) {
  const can = enabled && !v.stopping && (!v.busy || name === "cancel");
  return div().id(`release-${name}-${value ?? ""}`).min_w(0).px(10).py(6).rounded(6).border_1()
    .border_color(active && can ? t.accent : t.border).on_mouse_down("left", stop)
    .when(can, e => e.cursor_pointer().hover(s => s.bg(t.hover)).on_click((_, cx) => v.action(name, cx, value)))
    .child(text(label, !can ? t.dim : active ? t.accent : t.foreground));
}

function endpoint(v, t, side) {
  const tag = v[side];
  return line().flex_1().min_w(0).id(`release-${side}`).rounded(6).border_1().border_color(t.input).px(10).h(36)
    .when(!v.busy && !v.stopping && v.tags.length > 0, el => el.cursor_pointer().hover(s => s.bg(t.hover))
      .on_click((_, cx) => v.action(side, cx)))
    .child(text(side === "from" ? "From" : "To", t.muted).flex_none())
    .child(text(tag?.name ?? "Choose tag…", tag ? t.foreground : t.dim).flex_1().font_semibold())
    .when(Boolean(tag), el => el.tooltip(`${tag.name} · ${tag.hash}`).child(text(tag.hash.slice(0, 10), t.ansi2).flex_none()))
    .child(text("⌄", t.muted));
}

function picker(v, t) {
  const { items } = v.picker, id = "release-tags";
  return v_flex().flex_1().min_h(0).p(16).gap(10)
    .child(box(t).child(Input.new(v.search).w_full().h(22).text_color(t.foreground)))
    .when(!items.length, el => el.child(text("No matching local tags on a different commit.", t.muted)))
    .when(items.length > 0, el => el.child(div().relative().flex_1().min_h(0)
      .child(v_virtual_list(id, items.length, 34, i => String(i), range => items.slice(range.start, range.end).map(r =>
        line().h(34).px(9).rounded(5).cursor_pointer().hover(s => s.bg(t.hover))
          .child(text(r.name, t.foreground).flex_1()).child(text(r.hash.slice(0, 12), t.muted))))
        .size_full().track_scroll(v.scroll).on_item_click((key, cx) => {
          if (v.picker?.items === items) v.action("select", cx, items[Number(key)]);
        }))
      .child(Scrollbar.vertical(id).viewport_from_layout().absolute().inset_0())));
}

function form(v, t) {
  const busy = Boolean(v.busy || v.stopping), hasNotes = Boolean(v.notes.value().trim());
  const agent = busy ? v.agent : repoAgent(v.ctx.root, v.ctx.on, { requireRepo: true });
  const range = v.range;
  const status = range ? `${range.commits} new commit${range.commits === 1 ? "" : "s"}${range.diverged ? " · Histories diverged — review the direct diff" : ""}` :
    v.busy || v.error ? "" : v.tags.length < 2 ? "Two local tags on different commits are required." : "Choose a starting tag. No earlier reachable version was found.";
  return v_flex().flex_1().min_h(0)
    .child(v_flex().id("release-fields").flex_1().min_h(0).overflow_y_scrollbar().p(16).gap(12)
      .child(line().child(endpoint(v, t, "from")).child(text("→", t.dim)).child(endpoint(v, t, "to")))
      .child(line().child(text(status, range?.diverged ? t.ansi3 : t.muted).flex_1())
        .child(button(v, t, "compare", "View changes", Boolean(range))))
      .child(h_flex().flex_none().flex_wrap().gap(6).children(releaseFormats.map(format =>
        button(v, t, "format", format, true, v.format === format, format))))
      .child(line().child(text("Markdown draft", t.foreground).font_semibold()).child(text("Review before copying · Nothing is published", t.muted).flex_1())
        .when(v.undo != null, row => row.child(button(v, t, "undo", "Undo generation"))))
      .child(box(t).child(Textarea.new(v.notes).w_full().text_size(13).text_color(t.foreground).disabled(busy))))
    .when(Boolean(v.error), el => el.child(div().px(16).py(6).flex_none().text_color(t.ansi1).child(v.error)))
    .child(line().h(54).px(16).border_t(1).border_color(t.border)
      .child(text(v.stopping ? "Stopping AI…" : v.busy || (agent ? `Agent: ${agent.name} · ${agent.address}` : "No running agent for this repository"), t.muted).flex_1())
      .when(Boolean(v.aiRequest), row => row.child(button(v, t, "cancel", "Cancel AI")))
      .when(!v.aiRequest, row => row.child(button(v, t, "generate", hasNotes ? "Regenerate" : "Generate", Boolean(agent && range), true, agent?.address)))
      .child(button(v, t, "copy", "Copy Markdown", hasNotes, hasNotes)));
}

export function renderReleaseNotes(v) {
  const t = theme(), back = v.picker ? "back" : "close";
  return v_flex().id("release-root").size_full().min_h(0).bg(t.background).text_color(t.foreground).text_size(12)
    .track_focus(v.handle).on_key_down((e, cx) => {
      if (e.key === "escape") { cx.stop_propagation(); v.action(back, cx); }
    })
    .child(line().h(44).px(16).bg(t.chrome).child(div().font_semibold().text_size(14)
      .child(v.picker ? `Choose ${v.picker.side === "from" ? "starting" : "target"} tag` : "Generate Release Notes"))
      .child(text(v.ctx.root, t.muted).flex_1()).child(button(v, t, back, v.picker ? "Back" : "×")))
    .child(v_flex().flex_1().min_h(0).on_mouse_down("left", stop).child(v.picker ? picker(v, t) : form(v, t)));
}
