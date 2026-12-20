import { div } from "gpui-kit";
import { h_flex, v_flex, Input, Scrollbar, v_virtual_list } from "gpui-base";
import { settings, theme } from "herdr";
import { filters, sorts, isCurrent, shortRef } from "./branches.js";

const ROW = 38, STAR = 36, MENU = 38;
const line = () => h_flex().items_center().flex_none();
const text = (s, c) => div().min_w(0).truncate().text_color(c).child(s);
const fixed = (s, c, w) => text(s, c).w(w).flex_none();
const stop = (_, cx) => cx.stop_propagation();

function button(v, t, action, label, active = false, value = "") {
  return div().id(`refs-${action}-${value}`).flex_none().rounded(5).px(8).py(5)
    .text_color(active ? t.accent : t.muted).when(active, el => el.bg(t.selected).font_semibold())
    .on_mouse_down("left", stop).cursor_pointer().hover(s => s.bg(t.hover))
    .on_click((_, cx) => v.action(action, cx, value)).child(label);
}

function age(seconds) {
  const delta = Math.max(0, Date.now()/1000 - seconds);
  if (delta < 60) return "Just now";
  if (delta < 3600) return `${Math.floor(delta/60)}m ago`;
  if (delta < 86400) return `${Math.floor(delta/3600)}h ago`;
  if (delta < 86400*30) return `${Math.floor(delta/86400)}d ago`;
  return new Date(seconds*1000).toISOString().slice(0,10);
}

function status(r, state) {
  const flags = [];
  if (isCurrent(r, state)) flags.push("Current");
  else if (r.worktree) flags.push("Worktree");
  if (r.isDefault) flags.push("Default");
  if (r.ref === state.base) flags.push("Base");
  else if (r.merged) flags.push("Merged");
  return flags.join(" · ") || (r.remote ? "Remote" : "Unmerged");
}

function row(v, t, r, i) {
  const current = isCurrent(r, v.state), star = v.favorites.has(r.ref);
  const sync = r.gone ? "Gone" : !r.upstream ? (r.remote ? "—" : "Local only") :
    [r.ahead && `↑${r.ahead}`, r.behind && `↓${r.behind}`].filter(Boolean).join(" ") || "In sync";
  return line().h(ROW).cursor_pointer().when(i === v.index, el => el.bg(t.selected)).hover(s => s.bg(t.hover))
    .child(fixed(star ? "★" : "☆", star ? t.ansi3 : t.dim, STAR).pl(10).text_size(15))
    .child(text(`${current ? "* " : ""}${r.name}`, current ? t.ansi2 : r.remote ? t.ansi6 : t.foreground)
      .flex_1().pr(12).when(current, el => el.font_semibold()))
    .child(text(shortRef(r.upstream) || "—", t.muted).flex_1().pr(12))
    .child(fixed(sync, r.gone ? t.ansi1 : r.behind ? t.ansi3 : r.upstream ? t.ansi2 : t.dim, 94))
    .child(fixed(status(r, v.state), current ? t.ansi2 : t.muted, 170))
    .child(fixed(age(r.time), t.muted, 99))
    .child(fixed(v.picking ? "↵" : "⋯", t.muted, MENU).text_size(16));
}

function branchList(v, t) {
  const rows = v.visible, id = "refs-branches";
  if (v.loading || !rows.length) return text(v.loading ? "Loading branches…" : v.error ? "" : "No matching branches", t.muted).flex_1().p(18);
  return div().id("refs-table").relative().flex_1().min_h(0)
    .on_mouse_down("left", (e,cx) => {
      cx.stop_propagation(); v.handle.focus();
      const x = e.local_position?.x / (settings().zoom ?? 1);
      v.press = x < STAR ? "favorite" : x >= v.scroll.viewport_size().width - MENU ? "menu" : e.click_count === 2 ? "enter" : null;
    })
    .child(v_virtual_list(id, rows.length, ROW, i => String(i), range =>
      rows.slice(range.start, range.end).map((r,j) => row(v,t,r,range.start+j)))
      .size_full().track_scroll(v.scroll)
      .on_item_click((key,cx) => {
        if (rows !== v.visible) return;
        v.index = Number(key);
        const action = v.picking ? "enter" : v.press; v.press = null;
        if (action) v.action(action, cx);
        cx.notify();
      }).on_item_secondary_click((key,_,cx) => {
        if (rows !== v.visible || v.picking) return;
        v.index = Number(key); v.action("menu",cx); cx.notify();
      }))
    .child(Scrollbar.vertical(id).viewport_from_layout().absolute().inset_0());
}

function keyDown(v, e, cx) {
  if (e.key === "escape") v.action(v.picking ? "base" : "close",cx);
  else if (e.keystroke === "cmd-f" || e.keystroke === "ctrl-f") v.search.focus();
  else if (e.key === "up" || e.key === "down") {
    if (!v.visible.length) return;
    v.index = Math.max(0,Math.min(v.visible.length-1,v.index+(e.key === "up" ? -1 : 1)));
    v.scroll.scroll_to_item(v.index); cx.notify();
  } else if (e.key === "enter" && v.handle.is_focused()) v.action("enter",cx);
  else return;
  cx.stop_propagation();
}

export function managerView(v) {
  const t = theme(), r = v.visible[v.index], state = v.state;
  return v_flex().id("refs-manager").size_full().min_h(0).bg(t.background).text_color(t.foreground).text_size(12)
    .track_focus(v.handle).on_key_down((e,cx) => keyDown(v,e,cx))
    .child(line().px(14).h(44).gap(8).bg(t.chrome)
      .child(div().font_semibold().text_size(14).text_color(t.accent).child(v.picking ? "Select merge target" : "Branches"))
      .when(!v.picking, el => el.child(div().id("refs-tags").px(9).py(5).rounded(5).cursor_pointer().hover(s => s.bg(t.hover))
        .on_mouse_down("left", stop).on_click(() => v.switchSection("tags")).child("Tags")))
      .child(text(v.ctx.root,t.muted).flex_1())
      .when(!v.picking, el => el.child(button(v,t,"refresh", "Refresh"))
        .when(Boolean(state?.base && state.rows.some(r => !r.remote)), el => el.child(button(v,t,"cleanup","Clean Up…")))
        .when(Boolean(state?.rows.length), el => el.child(button(v,t,"create","+ New Branch",true))))
      .child(button(v,t,v.picking ? "base" : "close",v.picking ? "Back" : "×")))
    .child(line().px(14).gap(10).h(51)
      .child(div().flex_1().min_w(0).px(9).py(5).border_1().border_color(t.input).rounded(6).bg(t.raised)
        .child(Input.new(v.search).w_full().h(22).text_color(t.foreground)))
      .when(!v.picking && Boolean(state?.base), el => el.child(div().id("refs-base").max_w(340).truncate().rounded(6).px(9).py(6)
        .cursor_pointer().hover(s => s.bg(t.hover)).on_mouse_down("left", stop).on_click((_,cx) => v.action("base",cx))
        .tooltip(state.base).child(`Merged into: ${shortRef(state.base)} ⌄`))))
    .when(!v.picking && Boolean(state), el => el.child(line().h(34).px(8).text_size(11)
      .children(filters.map(f => button(v,t,"filter",`${f} ${v.counts[f]}`,v.filter === f,f)))))
    .child(line().h(35).px(10).gap(4).child(text("Sort by",t.dim))
      .children(sorts.map(s => button(v,t,"sort",s,v.sort === s,s)))
      .child(div().flex_1()).child(text(`${v.visible.length} shown`,t.muted)))
    .when(Boolean(v.error), el => el.child(text(v.error,t.ansi1).px(14).py(5).flex_none()))
    .child(line().h(30).text_size(11).bg(t.chrome).pl(STAR)
      .child(text("BRANCH",t.muted).flex_1()).child(text("UPSTREAM",t.muted).flex_1())
      .child(fixed("SYNC",t.muted,94)).child(fixed("STATUS",t.muted,170)).child(fixed("UPDATED",t.muted,99+MENU)))
    .child(branchList(v,t))
    .child(v_flex().flex_none().h(78).px(14).py(8).gap(4).bg(t.chrome)
      .when(Boolean(r), el => el.child(text(`${r.ref}  ·  ${r.hash.slice(0,10)}  ·  ${r.author}  ·  ${r.subject}`,t.foreground))
        .child(text([status(r,state),r.upstream,r.worktree].filter(Boolean).join("   ·   "),t.muted)))
      .child(text(v.picking ? "Choose a branch to check ancestry. This does not merge or switch branches." :
        "Double-click to check out  ·  Right-click for actions  ·  ★ Favorite  ·  Stale: last commit over 90 days ago",t.dim).text_size(11)));
}
