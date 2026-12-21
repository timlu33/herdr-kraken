import { div } from "gpui-kit";
import { Input, v_virtual_list, Scrollbar, h_flex, v_flex } from "gpui-base";
import { theme } from "herdr";
import { renderFilters } from "./filters.js";
import { renderDetails } from "./details.js";
import { formatQuery } from "./query.js";
import { renderLibrary } from "./library-view.js";
import { privateQuery } from "./library.js";

const line = () => h_flex().items_center().flex_none().gap(8).px(14);
const text = (s, c) => div().min_w(0).truncate().text_color(c).child(s);
const sections = { author: "Author", branch: "Branch / Range", after: "Dates", file: "File / Path", is: "Commit Type", change: "Change Type", code: "Code Search" };

export function renderAdvanced(v, cx) {
  if (v.filtering) return renderFilters(v, cx);
  if (v.library) return renderLibrary(v);
  const t = theme(), rows = v.rows, dirty = v.executed !== v.input.value();
  const button = (label, op, value) => div().id(`advanced-${op}-${value ?? ''}`).flex_none().rounded(5).border_1().border_color(t.border).px(10).py(5)
    .on_mouse_down('left', (_, cx) => cx.stop_propagation())
    .when(!v.busy || op === 'cancel' || op === 'close', x => x.cursor_pointer().hover(s => s.bg(t.hover)).on_click((_, cx) => v.action(op, cx, value)))
    .child(label);
  const keys = (e, cx) => {
    if (e.key === 'escape') v.action('close', cx);
    else if (e.key === 'down' || e.key === 'up') v.action('select', cx, v.index + (e.key === 'down' ? 1 : -1));
    else if (['cmd-f','ctrl-f'].includes(e.keystroke)) v.input.focus();
    else return;
    cx.stop_propagation();
  };
  const row = r => line().h(34).cursor_pointer().when(r === v.selected, x => x.bg(t.selected)).hover(s => s.bg(t.hover))
    .child(text(r.stash || r.short, t.accent).w(100)).child(text(r.subject || '(no subject)', t.foreground).flex_1())
    .when(!!r.matches?.length, x => x.child(text(r.matches[0].path + (r.matches.length > 1 ? ` +${r.matches.length - 1}` : ''), t.accent).max_w(200)))
    .child(text(r.author, t.muted).w(165)).child(text(new Date(r.time * 1000).toLocaleDateString(), t.muted).w(115));
  const status = v.busy ? `Searching… ${v.scanned} scanned` : dirty ? (rows.length ? 'Previous results · Enter to update' : 'Press Enter to search all available history') : `${rows.length} results${v.cursor ? ' · more available' : ''}`;
  return v_flex().size_full().min_h(0).bg(t.background).text_color(t.foreground).text_size(12).track_focus(v.handle).on_key_down(keys)
    .child(line().h(44).bg(t.chrome).child(div().font_semibold().text_size(15).child('Advanced Search')).child(text(v.ctx.root,t.muted).flex_1())
      .child(button('Save…','new')).child(button('Saved Searches','saved')).child(button('History','history')).child(button('×','close')))
    .child(line().h(52).child(div().id('advanced-input').flex_1().bg(t.raised).rounded(6).p(8).on_key_down(keys).on_mouse_down('left',(_,cx)=>cx.stop_propagation()).child(Input.new(v.input).h(22).w_full()))
      .child(button('Clear','clear')).child((v.busy ? button('Cancel','cancel') : button('Search','search')).text_color(t.accent)))
    .child(line().h(36).children(Object.entries(sections).map(([key,label]) => button(label,'filter',key))))
    .when(v.criteria.length > 0, x => x.child(line().id('advanced-chips').h(40).overflow_x_scroll().children(v.criteria.map((c,i) => button(text(formatQuery([c])+' ×',t.accent).max_w(240),'remove',i)))))
    .child(line().h(40).child(text(v.error || v.note || status,v.error ? t.ansi1 : t.muted).flex_1())
      .when(privateQuery(v.criteria), x => x.child(text('Not recorded in history', t.muted)))
      .when(v.shallow,x=>x.child(text('Shallow clone · local history only',t.ansi3)))
      .when(!!v.cursor && !dirty && !v.busy,x=>x.child(button('Load more','more'))))
    .child(div().relative().flex_1().min_h(0).when(rows.length > 0,x=>x.child(v_virtual_list('advanced-results',rows.length,34,i=>String(i),range=>rows.slice(range.start,range.end).map(row))
      .size_full().track_scroll(v.scroll).on_item_click((k,cx)=>v.action('select',cx,Number(k)))).child(Scrollbar.vertical('advanced-results').viewport_from_layout().absolute().inset_0())))
    .when(!!v.selected,x=>x.child(renderDetails(v,cx)));
}
