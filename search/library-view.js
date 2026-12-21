import { div } from "gpui-kit";
import { h_flex, v_flex, Input, InputState } from "gpui-base";
import { theme, shared, setShared } from "herdr";
import { libraryKey, remember, resolveSaved, saveEntry } from "./library.js";

const read = v => shared(v.libraryKey) ?? { saved: [], history: [] };

export function initLibrary(v) {
  v.libraryKey = libraryKey(v.ctx);
  v.libraryAction = (op, cx, entry) => act(v, op, cx, entry);
}

export function recordSearch(v, criteria) {
  const library = read(v), next = remember(library, criteria);
  if (next !== library) setShared(v.libraryKey, next);
}

export function closeLibrary(v) {
  if (v.editor) {
    v.editor.name.release(); v.editor.query.release(); v.editor = null;
  }
  v.library = null;
}

function act(v, op, cx, entry) {
  const library = read(v), { saved, history } = library;
  const update = patch => setShared(v.libraryKey, { ...library, ...patch });
  const editor = v.editor;
  v.libraryError = null;
  switch (op) {
    case 'saved': case 'history': v.library = op; v.handle.focus(); break;
    case 'back': {
      const previous = editor?.previous;
      closeLibrary(v);
      if (previous) { v.library = previous; v.handle.focus(); }
      else v.input.focus();
      break;
    }
    case 'new': case 'edit': {
      const name = InputState.new({ value: entry?.name ?? '', placeholder: 'Search name' });
      const query = InputState.new({ value: entry?.query ?? v.input.value(), placeholder: 'Query' });
      v.editor = { name, query, original: entry?.name, days: entry?.days ?? 0, previous: v.library };
      v.library = 'edit';
      query.on('submit', (_, cx) => act(v, 'save', cx));
      name.on('submit', (_, cx) => query.focus());
      name.focus(); break;
    }
    case 'days': editor.days = entry; break;
    case 'save':
      try {
        update({ saved: saveEntry(saved, editor.original, editor.name.value(), editor.query.value(), editor.days) });
        closeLibrary(v); v.library = 'saved'; v.handle.focus();
      } catch (e) { v.libraryError = e.message; }
      break;
    case 'run':
      closeLibrary(v); v.input.set_value(resolveSaved(entry)); v.input.focus();
      return v.action('search', cx);
    case 'pin': update({ saved: saved.map(s => s.name === entry.name ? { ...s, pinned: !s.pinned } : s) }); break;
    case 'delete': update({ saved: saved.filter(s => s.name !== entry.name) }); break;
    case 'remove': update({ history: history.filter(q => q !== entry.query) }); break;
    case 'clear': update({ history: [] }); break;
    case 'pause': update({ paused: !library.paused }); break;
  }
  cx.notify();
}

const line = () => h_flex().flex_none().items_center().gap(8);
const text = (label, color) => div().truncate().min_w(0).text_color(color).child(label);
const stop = (_, cx) => cx.stop_propagation();

export function renderLibrary(v) {
  const t = theme(), editor = v.editor, history = v.library === 'history';
  const button = (label, op, arg, id = '', active = false) => div().id(`library-${op}-${id}`).flex_none().rounded(5).px(10).py(6)
    .border_1().border_color(active ? t.accent : t.border).text_color(active ? t.accent : t.foreground)
    .cursor_pointer().hover(s => s.bg(t.hover)).on_mouse_down('left', stop).on_click((_, cx) => v.libraryAction(op, cx, arg)).child(label);
  const title = editor ? (editor.original ? 'Edit Saved Search' : 'Save Search') : history ? 'Search History' : 'Saved Searches';
  const body = v_flex().size_full().bg(t.background).text_color(t.foreground).text_size(12).track_focus(v.handle)
    .on_key_down((e, cx) => { if (e.key === 'escape') { cx.stop_propagation(); v.libraryAction('back', cx); } })
    .child(line().h(46).px(14).bg(t.chrome).child(text(title, t.foreground).font_semibold().text_size(15))
      .child(text(v.ctx.root, t.muted).flex_1()).child(button(editor ? 'Cancel' : 'Back to Search', 'back')));
  if (editor) {
    const field = state => div().rounded(6).p(8).bg(t.raised).child(Input.new(state).w_full().h(24));
    return body.child(v_flex().p(20).gap(12).on_mouse_down('left', stop)
      .child('Name').child(field(editor.name)).child('Query').child(field(editor.query))
      .child(line().children([0, 7, 30].map(days => button(days ? `Last ${days} days` : 'Use query dates', 'days', days, days, editor.days === days))))
      .when(!!editor.days, x => x.child(text('Rolling dates replace after: and before: and are recalculated on every run.', t.muted)))
      .child(text('Saved on this computer in Herdr shared state, including any code or diff terms. Do not save secrets.', t.ansi3))
      .child(line().child(text(v.libraryError || '', t.ansi1).flex_1()).child(button('Save', 'save', null, '', true))));
  }
  const data = read(v);
  const rows = history ? data.history.map(query => ({ query })) : data.saved.slice().sort((a,b) => Number(b.pinned) - Number(a.pinned));
  return body.child(line().h(52).px(14)
    .child(text(history ? 'Last 20 successful queries · code: and diff: are never recorded' : 'Pinned searches appear first', t.muted).flex_1())
    .when(history, x => x.child(button(data.paused ? 'Resume recording' : 'Pause recording', 'pause')).child(button('Clear history', 'clear')))
    .when(!history, x => x.child(button('Save current search', 'new'))))
    .child(v_flex().id(`library-${v.library}`).flex_1().min_h(0).px(14).overflow_y_scrollbar().on_mouse_down('left', stop)
      .when(!rows.length, x => x.child(text(history ? 'No recent searches' : 'No saved searches', t.dim)))
      .children(rows.map((r, i) => line().h(58).border_b(1).border_color(t.border)
        .child(v_flex().flex_1().min_w(0).gap(4).id(`entry-${i}`).tooltip(resolveSaved(r))
          .when(!history, x => x.child(text(r.name + (r.days ? ` · Last ${r.days} days` : ''), r.pinned ? t.accent : t.foreground).font_semibold()))
          .child(text(r.query || resolveSaved(r), history ? t.foreground : t.muted)))
        .child(button('Run', 'run', r, i, true))
        .when(!history, x => x.child(button(r.pinned ? 'Unpin' : 'Pin', 'pin', r, i)))
        .child(button(history ? 'Save as…' : 'Edit / Rename', 'edit', r, i))
        .child(button('Delete', history ? 'remove' : 'delete', r, i)))));
}
