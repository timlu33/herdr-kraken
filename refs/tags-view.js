import { div } from "gpui-kit";
import { h_flex, v_flex, Input, Scrollbar, v_virtual_list } from "gpui-base";
import { settings, theme } from "herdr";
import { statuses } from "./tag-list.js";
import { HOLD_COLOR } from "./hold.js";

const ROW = 38, MENU = 40;
const line = () => h_flex().items_center().flex_none();
const text = (s, color) => div().min_w(0).truncate().text_color(color).child(s);
const cell = (s, color, w) => text(s, color).w(w).flex_none();
const stop = (_, cx) => cx.stop_propagation();
const date = time => time == null ? "—" : new Date(time*1000).toISOString().slice(0,10);

function button(v, t, action, label, active = false, value = "") {
  return div().id(`tags-${action}-${value}`).max_w(210).truncate().rounded(5).px(8).py(5)
    .text_color(active ? t.accent : t.muted).when(active, el => el.bg(t.selected).font_semibold())
    .on_mouse_down("left", stop).cursor_pointer().hover(s => s.bg(t.hover))
    .on_click((_,cx) => v.action(action,cx,value)).child(label);
}

function description(v, r) {
  if (!v.holds) return r.subject;
  if (r.type !== "annotated") return "No annotation";
  return r.oid ? r.subject : "Fetch to read reason";
}

function row(v,t,r,i) {
  const color = { synced:t.ansi2, local:t.ansi3, remote:t.ansi6, conflict:t.ansi1, unavailable:t.ansi1 }[r.status];
  return line().h(ROW).pl(16).cursor_pointer().when(i === v.index, el => el.bg(t.selected)).hover(s => s.bg(t.hover))
    .child(text(r.name,v.holds ? HOLD_COLOR : t.ansi3).flex_1().pr(12).font_semibold())
    .child(cell(r.type === "annotated" ? "Annotated" : r.type === "lightweight" ? "Lightweight" : "—",t.muted,102))
    .child(cell(r.hash?.slice(0,9) || "—",t.ansi6,96))
    .child(cell(statuses[r.status],color ?? t.dim,114))
    .child(text(description(v,r) || "—",t.foreground).flex_1().pr(12))
    .child(cell(date(r.time ?? r.commitTime),t.muted,102))
    .child(cell("⋯",t.muted,MENU).text_size(16));
}

function list(v,t) {
  if (v.picking) return v_flex().id("tags-remotes").flex_1().min_h(0).p(12).overflow_y_scrollbar()
    .children(v.local.remotes.map(name => line().h(34).child(button(v,t,"choose",name,name === v.remote,name))));
  const rows = v.visible, id = "tags-list";
  if (v.loading || !rows.length) {
    const kind = v.holds ? "holds" : "tags";
    const empty = v.holds ? (v.remote && !v.snapshot ? "No local holds. Create one or refresh origin." : "No holds. Create one with + New Hold.") :
      "No local tags. Create one or check a remote.";
    return text(v.loading === "check" ? `Checking ${v.remote}…` : v.loading ? `Reading ${kind}…` :
      v.rows.length ? `No matching ${kind}` : empty,t.muted).flex_1().p(16);
  }
  function select(key,cx,action) {
    if (rows !== v.visible) return;
    v.index = Number(key); v.press = null;
    if (action) v.action(action,cx);
    cx.notify();
  }
  return div().id("tags-table").relative().flex_1().min_h(0)
    .on_mouse_down("left", (e,cx) => {
      cx.stop_propagation(); v.handle.focus();
      const x = e.local_position?.x / (settings().zoom ?? 1);
      v.press = x >= v.scroll.viewport_size().width - MENU ? "menu" : e.click_count === 2 ? "details" : null;
    })
    .child(v_virtual_list(id,rows.length,ROW,i => String(i),range => rows.slice(range.start,range.end).map((r,i) => row(v,t,r,range.start+i)))
      .size_full().track_scroll(v.scroll).on_item_click((key,cx) => select(key,cx,v.press))
      .on_item_secondary_click((key,_,cx) => select(key,cx,"menu")))
    .child(Scrollbar.vertical(id).viewport_from_layout().absolute().inset_0());
}

function keyDown(v,e,cx) {
  if (e.key === "escape") v.action(v.picking ? "remote" : "close",cx);
  else if (v.picking || v.loading) return;
  else if (e.keystroke === "cmd-f" || e.keystroke === "ctrl-f") v.search.focus();
  else if (e.key === "up" || e.key === "down") {
    if (!v.visible.length) return;
    v.index = Math.max(0,Math.min(v.visible.length-1,v.index+(e.key === "up" ? -1 : 1)));
    const top = v.scroll.offset().y;
    if (v.index*ROW < top || (v.index+1)*ROW > top+v.scroll.viewport_size().height) v.scroll.scroll_to_item(v.index,"center");
    cx.notify();
  } else if (e.key === "enter" && v.handle.is_focused()) v.action("details",cx);
  else return;
  cx.stop_propagation();
}

export function tagsView(v,base) {
  const t = theme(), r = v.visible[v.index];
  const filters = v.snapshot ? ["all","local","remote","synced","conflict"] : ["all"];
  const checked = v.snapshot ? `Checked ${v.remote} at ${new Date(v.snapshot.checkedAt).toLocaleTimeString()} · cached for 1 hour` :
    v.error ? "Status unavailable · Refresh to retry" : v.holds ?
      (v.remote ? "Origin status unknown · Refresh origin to compare holds" : "No origin configured · Local holds only") :
      v.remote ? "Remote status unknown · Check remote to compare tags" : "No remote selected";
  return v_flex().id("tags-manager").size_full().min_h(0).bg(t.background).text_color(t.foreground).text_size(12)
    .track_focus(v.handle).on_key_down((e,cx) => keyDown(v,e,cx))
    .child(line().px(14).h(44).gap(8).bg(t.chrome)
      .child(button(v,t,"branches","Branches"))
      .child(v.holds ? button(v,t,"tags","Tags") : div().font_semibold().text_size(14).text_color(t.accent).child("Tags"))
      .child(v.holds ? div().font_semibold().text_size(14).text_color(HOLD_COLOR).child("Holds") : button(v,t,"holds","Holds"))
      .child(text(v.ctx.root,t.muted).flex_1()).when(v.holds, el => el
        .child(button(v,t,"release","Release Line…")).child(button(v,t,"cut","Create Release…")))
      .child(button(v,t,"refresh","Refresh local"))
      .child(button(v,t,"create",v.holds ? "+ New Hold" : "+ New Tag",true)).child(button(v,t,"close","×")))
    .child(line().px(14).gap(8).h(51)
      .child(div().flex_1().min_w(0).px(9).py(5).border_1().border_color(t.input).rounded(6).bg(t.raised)
        .child(Input.new(v.search).w_full().h(22).text_color(t.foreground)))
      .when(Boolean(v.remote), el => el
        .when(!v.holds, el => el.child(button(v,t,"remote",`Remote: ${v.remote} ⌄`,v.picking)))
        .child(button(v,t,"check",v.holds ? "Refresh origin" : v.snapshot ? "Refresh remote" : "Check remote",true))))
    .when(!v.picking, el => el.child(line().h(35).px(8).gap(3)
      .children(filters.map(f => button(v,t,"filter",`${statuses[f]} ${v.counts[f] ?? 0}`,v.filter === f,f)))
      .child(div().flex_1()).child(text("Sort by",t.dim))
      .children((v.holds ? ["Date","Name"] : ["Version","Name","Date"]).map(s => button(v,t,"sort",s,v.sort === s,s)))))
    .when(Boolean(v.error), el => el.child(text(v.error,t.ansi1).px(14).py(5).flex_none()))
    .child(line().h(30).text_size(11).bg(t.chrome).pl(16)
      .when(v.picking, el => el.child(text("Choose remote · this only loads cached results",t.muted)))
      .when(!v.picking, el => el.child(text(v.holds ? "HOLD" : "TAG",t.muted).flex_1()).child(cell("TYPE",t.muted,102))
        .child(cell("COMMIT",t.muted,96)).child(cell("STATUS",t.muted,114)).child(text(v.holds ? "REASON" : "MESSAGE",t.muted).flex_1())
        .child(cell("DATE · UTC",t.muted,102+MENU))))
    .child(list(v,t))
    .child(v_flex().flex_none().px(14).py(8).gap(5).bg(t.chrome)
      .when(Boolean(r), el => el.child(line().gap(8).child(text([r.name,r.tagger,description(v,r)].filter(Boolean).join(" · "),t.foreground).flex_1())
        .child(button(v,t,"details","Details")).child(button(v,t,"menu","Actions…"))))
      .child(text(checked,t.muted)).child(text(base ? `Compare from ${base.label} · right-click another tag to compare` :
        "Double-click for details · Right-click for actions · Refresh local does not contact the remote",t.dim).text_size(11)));
}
