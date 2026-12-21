import { div } from "gpui-kit";
import { h_flex, v_flex, Input, Scrollbar, v_virtual_list } from "gpui-base";
import { theme } from "herdr";

import { canRemove } from "./forms.js";

const ROW = 52;
const line = () => h_flex().flex_none().items_center().gap(8);
const text = (s, c) => div().min_w(0).truncate().text_color(c).child(s);
const cell = (s, c, w) => text(s, c).flex_none().w(w);
const stop = (_, cx) => cx.stop_propagation();
const branch = r => r.bare ? "Bare repository" : r.detached ? "Detached HEAD" : r.branch || "Unborn HEAD";
const available = r => !r.bare && !r.prunable;
const date = r => r.time == null ? "" : new Date(r.time * 1000).toISOString().slice(0, 19).replace("T", " ");

function button(v, t, op, label, enabled = true, value) {
  const active = op === "filter" && v.filter === value;
  const can = enabled && !v.busy && (!v.loading || op === "close");
  return div().id(`trees-${op}-${value ?? ""}`).flex_none().rounded(5).px(8).py(6)
    .text_color(!can ? t.dim : active || op === "create" || op === "open" ? t.accent : op === "remove" ? t.ansi1 : t.foreground)
    .when(active, el => el.bg(t.selected).font_semibold())
    .when(op !== "filter", el => el.border_1().border_color(t.border))
    .on_mouse_down("left", stop).when(can, el => el.cursor_pointer().hover(s => s.bg(t.hover))
      .on_click((_, cx) => v.action(op, cx, value))).child(label);
}

function row(v, t, r, index) {
  const s = r.status;
  const flags = [r.current && "Current", r.main && "Main", r.locked && "Locked", r.prunable && "Prunable",
    r.occupied && "In use"].filter(Boolean).join(" · ");
  const state = r.error ? "Error" : !available(r) ? "—" : !s ? "Checking…" : s.conflicts ? `${s.conflicts} conflicts` :
    s.operation || (s.dirty ? `+${s.added}  ~${s.modified}  −${s.deleted}` : "Clean");
  return line().h(ROW).px(16).cursor_pointer().when(index === v.index, el => el.bg(t.selected)).hover(style => style.bg(t.hover))
    .child(v_flex().flex_1().min_w(0).gap(3)
      .child(text(branch(r), r.current ? t.ansi2 : t.foreground).font_semibold()).child(text(r.path, t.muted)))
    .child(cell(flags, r.prunable ? t.ansi3 : t.muted, 210))
    .child(cell(state, r.error || s?.conflicts ? t.ansi1 : s?.dirty || s?.operation ? t.ansi3 : t.muted, 130))
    .child(v_flex().w(255).flex_none().gap(3).child(text(r.subject || "—", t.foreground))
      .child(text([r.head?.slice(0, 10), date(r).slice(0, 10)].filter(Boolean).join(" · "), t.muted)));
}

function list(v, t) {
  const rows = v.visible, id = "trees-list";
  if (v.loading || !rows.length) return text(v.loading ? "Loading worktrees…" : v.rows.length ? "No matching worktrees" :
    "No worktrees available", t.muted).flex_1().p(16);
  return div().id("trees-table").relative().flex_1().min_h(0)
    .on_mouse_down("left", (e, cx) => {
      cx.stop_propagation(); v.handle.focus(); v.press = e.click_count === 2;
    })
    .child(v_virtual_list(id, rows.length, ROW, i => String(i), range =>
      rows.slice(range.start, range.end).map((r, i) => row(v, t, r, range.start + i)))
      .size_full().track_scroll(v.scroll).on_item_click((key, cx) => {
        if (v.busy || rows !== v.visible) return;
        const i = Number(key), open = v.press && available(rows[i]);
        v.press = false;
        v.action("select", cx, i);
        if (open) v.action("open", cx);
      }).on_item_secondary_click((key, _, cx) => {
        if (!v.busy && rows === v.visible) v.action("menu", cx, Number(key));
      }))
    .child(Scrollbar.vertical(id).viewport_from_layout().absolute().inset_0());
}

function detail(v, t, r) {
  const s = r.status, linked = !r.main && !r.bare;
  const sync = r.gone ? " · Gone" : r.upstream && r.ahead != null && r.behind != null ? ` · ${r.ahead} ahead · ${r.behind} behind` : "";
  const info = (str, color = t.muted) => div().flex_none().text_color(color).child(str);
  return v_flex().h(212).flex_none().px(16).py(10).gap(6).border_t(1).border_color(t.border)
    .child(v_flex().id(`trees-detail-${r.path}`).flex_1().min_h(0).overflow_y_scrollbar().gap(4)
      .child(info(`${branch(r)}  ·  ${r.path}`, t.foreground))
      .when(Boolean(r.head), el => el.child(info(`${r.head}${date(r) ? `  ·  ${date(r)} UTC` : ""}`, t.accent)))
      .when(Boolean(r.subject), el => el.child(info(r.subject, t.foreground)))
      .child(info(`Upstream: ${r.upstream || "None"}${sync}`))
      .when(Boolean(s), el => el.child(info(`${s.added} added  ·  ${s.modified} modified  ·  ${s.deleted} deleted  ·  ${s.conflicts} conflicts  ·  ${s.staged} staged  ·  ${s.unstaged} unstaged`, s.conflicts ? t.ansi1 : t.accent)
        .id("trees-counts").cursor_pointer().on_mouse_down("left", stop).on_click((_, cx) => v.action("changes", cx))))
      .when(Boolean(s?.operation), el => el.child(info(`In progress: ${s.operation}`, t.ansi3)))
      .when(r.locked, el => el.child(info(`Locked: ${r.lockReason || "No reason given"}`, t.ansi3)))
      .when(r.prunable, el => el.child(info(`Prunable: ${r.pruneReason || "No reason given"}`, t.ansi3)))
      .when(r.occupied || !!r.agents?.length, el => el.child(info(`In use: ${r.agents?.map(a => [a.name, a.status, a.address].filter(Boolean).join(" · ")).join("; ") || "Active pane"}`, t.ansi3)))
      .when(Boolean(r.error), el => el.child(info(r.error, t.ansi1))))
    .child(line().h(34)
      .child(button(v, t, "open", "Open", available(r)))
      .child(button(v, t, "changes", "View Changes", available(r)))
      .child(button(v, t, "compare", "Compare", !!r.head))
      .child(button(v, t, "graph", "Show in Graph", !!r.head))
      .child(button(v, t, "copy", "Copy Path"))
      .child(div().flex_1())
      .child(button(v, t, r.locked ? "unlock" : "lock", r.locked ? "Unlock…" : "Lock…", linked && !r.prunable))
      .child(button(v, t, "remove", "Remove…", canRemove(r)))
      .child(button(v, t, "menu", "More…", true, v.index)));
}

function keyDown(v, e, cx) {
  if (v.busy) return;
  if (e.key === "escape") v.action("close", cx);
  else if (e.keystroke === "cmd-f" || e.keystroke === "ctrl-f") v.search.focus();
  else if (v.loading || !v.visible.length) return;
  else if (e.key === "up" || e.key === "down") {
    const i = Math.max(0, Math.min(v.visible.length - 1, v.index + (e.key === "up" ? -1 : 1)));
    v.action("select", cx, i); v.scroll.scroll_to_item(i);
  } else if (e.key === "enter" && v.handle.is_focused() && v.visible[v.index] && available(v.visible[v.index])) v.action("open", cx);
  else if (e.keystroke === "shift-f10" && v.visible[v.index]) v.action("menu", cx, v.index);
  else return;
  cx.stop_propagation();
}

export function managerView(v) {
  const t = theme(), selected = v.visible[v.index];
  return v_flex().id("trees-manager").size_full().min_h(0).bg(t.background).text_color(t.foreground).text_size(12)
    .track_focus(v.handle).on_key_down((e, cx) => keyDown(v, e, cx))
    .child(line().h(46).px(16).bg(t.chrome)
      .child(div().font_semibold().text_size(15).child("Worktree Manager"))
      .child(text(v.ctx.root, t.muted).flex_1())
      .child(button(v, t, "refresh", v.loading ? "Loading…" : "Refresh", !v.pending))
      .child(button(v, t, "prune", "Prune…"))
      .child(button(v, t, "create", "+ New Worktree"))
      .child(button(v, t, "close", "×")))
    .child(line().h(50).px(16)
      .child(div().flex_1().min_w(0).px(9).py(5).border_1().border_color(t.input).rounded(6).bg(t.raised)
        .child(Input.new(v.search).w_full().h(22).text_color(t.foreground)))
      .child(button(v, t, "sort", `Sort: ${v.sort}`).tooltip(`Cycle: ${v.sorts.join(" → ")}`)))
    .child(line().h(34).gap(2).px(8).text_size(11)
      .children(v.filters.map(f => button(v, t, "filter", `${f} ${v.counts[f] ?? 0}`, true, f))))
    .when(Boolean(v.error), el => el.child(text(v.error, t.ansi1).id("trees-error").tooltip(v.error).flex_none().px(16).py(6)))
    .child(line().h(30).px(16).text_size(11).bg(t.chrome)
      .child(text("BRANCH / PATH", t.muted).flex_1()).child(cell("WORKTREE", t.muted, 210))
      .child(cell("CHANGES", t.muted, 130)).child(cell("LATEST COMMIT", t.muted, 255)))
    .child(list(v, t))
    .child(line().h(30).px(16).text_size(11)
      .child(text(`${v.visible.length} of ${v.rows.length} worktrees${v.pending ? ` · Checking ${v.pending}…` : ""}`, t.muted))
      .child(div().flex_1()).child(text("Double-click to open  ·  Right-click for actions", t.dim)))
    .when(Boolean(selected) && !v.loading, el => el.child(detail(v, t, selected)));
}
