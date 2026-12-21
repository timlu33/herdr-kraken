import { div } from "gpui-kit";
import { h_flex, InputState, Input } from "gpui-base";
import { props } from "herdr";
import { openAdvanced } from "../search/open.js";
import { findLines, layoutPairs } from "./diff-display.js";

export function initTools(v) {
  v.words = true;
  v.split = false;
  v.diffFind = InputState.new({ placeholder: "Find in displayed lines" });
  v.diffFind.on("change", (_, cx) => cx.notify());
  v.diffFind.on("submit", (event, cx) => move(v, event.shift ? -1 : 1, cx));
  v.diffKey = (e, cx) => {
    if (!v.reloadDiff || v.picker) return false;
    if (e.keystroke === "cmd-f" || e.keystroke === "ctrl-f") find(v, true, cx);
    else if (v.finding && e.key === "escape") find(v, false, cx);
    else return false;
    cx.stop_propagation(); return true;
  };
}

function find(v, open, cx) {
  v.finding = open;
  if (open) v.diffFind.focus();
  else { v.diffFind.blur(); v.handle.focus(); }
  cx.notify();
}

function move(v, step, cx) {
  const n = v.matches.length;
  if (!n) return;
  v.hitIndex = (v.hitIndex + step + n) % n;
  v.listScroll.scroll_to_item(v.matches[v.hitIndex].index, "center");
  cx.notify();
}

function updateHits(v, query) {
  const active = query === v.diffQuery && v.matches[v.hitIndex]?.row;
  v.diffQuery = query;
  v.matches = findLines(v.rows, v.split ? v.pairs : null, query, v.pickaxe && !v.finding);
  v.hitMap = query ? new Map(v.matches.map(hit => [hit.row, hit.at])) : null;
  v.hitIndex = active ? Math.max(0, v.matches.findIndex(hit => hit.row === active)) : 0;
  const hit = v.matches[v.hitIndex];
  if (hit) v.listScroll.scroll_to_item(hit.index, "center");
}

export function layoutDiff(v, columns) {
  if (!v.rows.length) return;
  const query = v.finding ? v.diffFind.value() : null;
  if (v.columns === columns) {
    if (query !== v.diffQuery) updateHits(v, query);
    return;
  }
  v.columns = columns;
  v.displayCount = v.split ? layoutPairs(v.pairs, columns) : v.rows.length;
  if (v.restoreSelection) {
    const selected = v.rows[v.selectedRow];
    const pair = v.split && v.pairs.find(p => p.left === selected || p.right === selected);
    v.listScroll.scroll_to_item(pair ? pair.start : v.selectedRow, "center");
    v.restoreSelection = false;
  }
  updateHits(v, query);
}

const stop = (_, cx) => cx.stop_propagation();
export function tools(v, t) {
  const button = (id, label, action, active = false, enabled = true) => div().id(`diff-tool-${id}`).flex_none()
    .rounded(4).px(7).py(4).text_size(11).text_color(!enabled ? t.dim : active ? t.accent : t.foreground)
    .when(active, x => x.bg(t.selected)).when(enabled, x => x.cursor_pointer().hover(s => s.bg(t.hover))
      .on_click((_, cx) => action(cx))).child(label);
  const bar = h_flex().h(34).flex_none().items_center().gap(3).px(8).bg(t.chrome).on_mouse_down("left", stop);
  if (v.finding) return bar
    .child(div().flex_1().min_w(0).h(26).px(6).rounded(4).border_1().border_color(t.input)
      .on_key_down((e, cx) => {
        if (e.key === "escape") find(v, false, cx);
        else if (e.key === "down" || e.key === "up") move(v, e.key === "up" ? -1 : 1, cx);
        cx.stop_propagation();
      }).child(Input.new(v.diffFind).w_full().h_full().text_size(12)))
    .child(div().text_size(11).text_color(t.muted).child(`${v.matches.length ? v.hitIndex + 1 : 0}/${v.matches.length} lines`))
    .child(button("prev", "↑", cx => move(v, -1, cx), false, !!v.matches.length))
    .child(button("next", "↓", cx => move(v, 1, cx), false, !!v.matches.length))
    .child(button("history", "Search in History", () => {
      const { root, on, path } = props();
      openAdvanced({ root, on }, v.diffPath ?? v.entries?.[v.index]?.path ?? path, v.diffFind.value());
    }, false, !!v.diffFind.value().trim()))
    .child(button("dismiss", "Done", cx => find(v, false, cx)));
  const mode = split => button(split ? "split" : "unified", split ? "Split" : "Unified", cx => {
    if (v.split === split) return;
    v.split = split; v.gutterPress = null; v.confirmDiscard = null;
    v.restoreSelection = Boolean(v.patch && v.selectedRow);
    cx.notify();
  }, v.split === split);
  const reload = (cx, context, ignore) => {
    v.contextLines = context; v.ignoreSpace = ignore; v.reloadDiff(cx); cx.notify();
  };
  const context = v.contextLines;
  return bar.child(mode(false)).child(mode(true))
    .child(button("words", "Words", cx => { v.words = !v.words; cx.notify(); }, v.words))
    .child(button("space", "Ignore whitespace", cx => reload(cx, context, !v.ignoreSpace), v.ignoreSpace, !v.partialBusy))
    .child(div().flex_1())
    .child(button("collapse", "Collapse", cx => reload(cx, 0, v.ignoreSpace), context === 0, !v.partialBusy && context !== 0))
    .child(button("expand", context == null ? "+10 context" : `${context} (+10)`,
      cx => reload(cx, (context ?? 3) + 10, v.ignoreSpace), context > 0, !v.partialBusy))
    .when(context != null || v.ignoreSpace, x => x.child(button("reset", "Reset view", cx => reload(cx, null, false), false, !v.partialBusy)))
    .when(v.matches.length > 0, x => x.child(button("hit", `Match ${v.hitIndex + 1}/${v.matches.length} ↓`, cx => move(v, 1, cx), true)))
    .child(button("find", "Find", cx => find(v, true, cx)));
}
