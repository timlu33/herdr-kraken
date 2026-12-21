import { div } from "gpui-kit";
import { h_flex, Input } from "gpui-base";
import { shared, openOverlay } from "herdr";
import { leaveResult } from "./visit.js";
import { matches } from "./matches.js";

function advanced(v) {
  openOverlay({ mod: "git-tree", kind: "window", key: "git-tree-advanced", width: 1080, height: 720,
    props: { advancedSearch: true, root: v.root, on: v.on, sourceKey: v.key, query: v.search.value() } });
}

// The search bar: typing marks matching commits, Enter steps to the next one.
export function openSearch(v, cx) { v.searching = true; v.search.focus(); cx.notify(); }
export function closeSearch(v, cx) {
  v.searching = false; v.search.set_value(""); setQuery(v, "", cx);
  v.focus.focus();
}
export function setQuery(v, text, cx) {
  v.query = text.trim().toLowerCase();
  findHits(v);
  // The first match is shown as you type.
  if (v.hits.length && !v.hits.includes(v.rows.findIndex(r => r.hash === v.selected))) nextHit(v, 0, cx);
  cx.notify();
}
export function findHits(v) {
  const q = v.query;
  v.hits = q ? v.rows.flatMap((r, i) => matches(r, q) ? [i] : []) : [];
}
// step 1: the next match after the selection, wrapping; 0: the first match.
export function nextHit(v, step, cx) {
  if (!v.hits.length) return;
  const at = v.rows.findIndex(r => r.hash === v.selected);
  const i = step === 0 || at < 0 ? v.hits[0] : v.hits.find(h => h > at) ?? v.hits[0];
  v.pick(v.rows[i].hash, cx);
  v.listScroll.scroll_to_item(i, "center");
}

// Under the header: the search field with its match count, and the branch filter if one is set.
export function searchBar(v, t) {
  const at = v.rows.findIndex(r => r.hash === v.selected), n = v.hits.indexOf(at);
  const count = !v.query ? "" : v.hits.length ? `${n < 0 ? "–" : n + 1}/${v.hits.length}` : "no match";
  const scope = shared("git-tree.only");
  return h_flex().h(34).flex_none().px(10).gap(8).items_center().border_b(1).border_color(t.border).text_size(12)
    .when(Boolean(v.shownOnly), e => e.child(h_flex().id("git-tree-only").flex_none().h(22).px(7).gap(5).items_center().rounded(6)
      .bg(t.accent + "22").text_color(t.accent).text_size(11).cursor_pointer().hover(s => s.bg(t.accent + "33"))
      .max_w(v.searching ? 130 : 270).on_click((_, cx) => leaveResult(v, cx))
      .child(div().min_w(0).truncate().child(scope?.back ? "Back to Previous Graph" :
        `only ${scope?.recovery ? v.shownOnly.slice(0, 10) : v.shownOnly}`)).child(div().text_color(t.muted).child("×"))))
    .when(Boolean(v.searching), e => e
      .child(div().id("git-tree-query").flex_1().min_w(0).h(24).px(8).flex().items_center().rounded(6).border_1().border_color(t.accent)
        // The field keeps its own presses: a press here must not start a drag or move focus to the list.
        .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
        .on_key_down((e, cx) => {
          if (e.key === "escape") { closeSearch(v, cx); cx.stop_propagation(); }
          else if (e.keystroke === "shift-enter") { prevHit(v, cx); cx.stop_propagation(); }
          else if (e.key === "down") { nextHit(v, 1, cx); cx.stop_propagation(); }
          else if (e.key === "up") { prevHit(v, cx); cx.stop_propagation(); }
        })
        .child(Input.new(v.search).w_full().h_full().text_size(12).text_color(t.foreground)))
      .child(div().flex_none().text_size(11).text_color(v.query && !v.hits.length ? t.ansi1 : t.dim).child(count))
      .when(Boolean(v.root), x => x.child(div().id("git-tree-advanced").flex_none().rounded(5).px(7).py(4)
        .cursor_pointer().hover(s => s.bg(t.hover)).text_size(11).text_color(t.accent).tooltip("Search all available history")
        .on_click(() => advanced(v)).child(v.width >= 540 ? "Advanced Search" : "Advanced"))))
    .when(!v.searching, e => e.child(div().flex_1()));
}

export function prevHit(v, cx) {
  if (!v.hits.length) return;
  const at = v.rows.findIndex(r => r.hash === v.selected);
  const i = at < 0 ? v.hits[v.hits.length - 1] : [...v.hits].reverse().find(h => h < at) ?? v.hits[v.hits.length - 1];
  v.pick(v.rows[i].hash, cx);
  v.listScroll.scroll_to_item(i, "center");
}
