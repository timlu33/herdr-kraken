import { div } from "gpui-kit";
import { h_flex, v_flex, Editor, v_virtual_list, Scrollbar } from "gpui-base";
import { theme } from "herdr";
import { renderDiffBody, ADD, DEL } from "../diff/diff.js";
import { renderBlame } from "./blame.js";

const bar = () => h_flex().flex_none().h(40).px(10).gap(7).items_center();
const text = (s, color) => div().min_w(0).truncate().text_color(color).child(s);
const stop = (_, cx) => cx.stop_propagation();

function body(v, t) {
  return v_flex().flex_1().min_w(0).h_full().min_h(0)
    .child(bar().child(text(v.range, t.accent).flex_none()).child(text(v.paths, t.muted).flex_1()))
    .child(v.editor ? Editor.new(v.editor).flex_1().min_h(0).w_full() : renderDiffBody(v));
}

function timeline(v, t, selected) {
  const rows = v.entries;
  const item = row => v_flex().h(76).px(10).py(6).gap(3).cursor_pointer()
    .when(row === selected, x => x.bg(t.selected)).hover(x => x.bg(t.hover))
    .child(text(row.subject, t.foreground).font_semibold())
    .child(text(`${row.short} · ${row.author} · ${row.date}`, row === v.pinned ? t.accent : t.muted))
    .child(h_flex().gap(6).child(text(row.status, t.ansi3)).child(text(row.path, t.dim).flex_1())
      .when(row.added != null, x => x.child(text(`+${row.added}`, ADD)).child(text(`−${row.deleted}`, DEL))));
  return div().id("history-pane").relative().w(340).flex_none().h_full().border_r(1).border_color(t.border)
    .on_mouse_down("left", e => { v.modified = e.modifiers.platform || e.modifiers.control; })
    .child(v_virtual_list("history-list", rows.length, 76, i => String(i), range => rows.slice(range.start, range.end).map(item))
      .track_scroll(v.scroll).on_item_click((key, cx) => v.action(v.modified ? "modified" : "select", cx, Number(key))).size_full())
    .child(Scrollbar.vertical("history-list").viewport_from_layout().absolute().inset_0());
}

function toolbar(v, row, button) {
  return bar().child(button("diff", "Diff", v.mode === "diff"))
    .when(!row.deletedFile, x => x.child(button("full", "Full File", v.mode === "full")))
    .child(button("pin", v.pinned === row ? "Clear selection" : "Select for compare"))
    .when(Boolean(v.pinned && v.pinned !== row), x => x.child(button("compare", `Compare with ${v.pinned.short}`, v.mode === "compare")))
    .child(button("head", "vs HEAD", v.mode === "head")).child(button("work", "vs Working Tree", v.mode === "work"))
    .child(div().flex_1()).child(button("graph", "Show in graph"))
    .when(!row.deletedFile, x => x.child(button("restore", "Restore this version…")));
}

export function renderHistory(v) {
  const t = theme(), row = v.entries[v.index];
  if (v.blame) return renderBlame(v, t);
  const button = (id, label, active = false) => text(label, active ? t.accent : t.foreground)
    .id("hist-" + id).px(8).py(5).rounded(5).border_1().border_color(active ? t.accent : t.border)
    .cursor_pointer().hover(e => e.bg(t.hover)).on_mouse_down("left", stop).on_click((_, cx) => v.action(id, cx));
  return v_flex().id("history").size_full().bg(t.background).text_color(t.foreground).text_size(12).track_focus(v.handle)
    .on_key_down((e, cx) => {
      if (v.diffKey(e, cx)) return;
      if (e.key === "escape") v.action("close", cx);
      else if (row && ["up", "down", "j", "k"].includes(e.key)) {
        const i = v.index + (["up", "k"].includes(e.key) ? -1 : 1);
        if (v.entries[i]) { v.action("select", cx, i); v.scroll.scroll_to_item(i, "center"); }
      } else return;
      cx.stop_propagation();
    })
    .child(bar().bg(t.chrome).child(div().font_semibold().child(v.shortcut ? "Compare File" : "File History"))
      .child(text(v.destination, t.muted).flex_1())
      .child(button("search", "Search in History"))
      .when(Boolean(row && !row.deletedFile), el => el.child(button("blame", "Blame")))
      .child(v.shortcut ? button("history", "File History") : button("follow", `${v.follow ? "✓ " : ""}Follow renames`, v.follow))
      .child(button("close", "×")))
    .child(v_flex().flex_1().min_h(0).on_mouse_down("left", stop)
      .when(Boolean(row), el => el.child(toolbar(v, row, button)))
      .child(v.shortcut ? body(v, t) : row ? h_flex().flex_1().min_h(0).child(timeline(v, t, row)).child(body(v, t))
        : text(v.error || (v.loading ? "Loading history…" : "No history for this path"), v.error ? DEL : t.muted).p(16)));
}
