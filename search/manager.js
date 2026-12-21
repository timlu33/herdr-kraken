import { InputState, VirtualListScrollHandle } from "gpui-base";
import { props, setShared, closeOverlay } from "herdr";
import { key } from "../core/repository.js";
import { parseQuery, formatQuery } from "./query.js";
import { searchPage } from "./search-git.js";
import { initFilters, closeFilters, openFilters } from "./filters.js";
import { initDetails, closeDetails, selectDetail } from "./details.js";
import { initLibrary, closeLibrary, recordSearch } from "./library-view.js";
export { renderAdvanced } from "./view.js";

export function initAdvanced(v, cx) {
  const { root, on, query, sourceKey } = props();
  v.ctx = { root, on }; v.handle = cx.focus_handle(); v.scroll = VirtualListScrollHandle.new();
  v.input = InputState.new({ value: query || "", placeholder: "Message or author:me branch:current file:*.kt -is:merge" });
  v.rows = []; v.criteria = []; v.generation = 0; v.index = -1; v.selected = null; v.busy = false;
  initFilters(v, cx); initDetails(v, cx);
  initLibrary(v);
  v.action = (op, cx, value) => action(v, op, cx, value);
  v.cancelFilters = cx => { v.filtering = false; v.error = null; v.input.focus(); cx.notify(); };
  v.applyFilters = (criteria, cx) => {
    const query = formatQuery(criteria);
    try { v.criteria = parseQuery(query); }
    catch (e) { v.error = e.message; cx.notify(); return; }
    v.input.set_value(query); v.cancelFilters(cx);
  };
  v.showGraph = (row, cx) => {
    if (sourceKey && key() !== sourceKey) {
      v.error = "Return to the original Git Tree workspace to show this result."; cx.notify(); return;
    }
    setShared("git-tree.jump", { ...v.ctx, hash: row.hash, searchTip: row.stash ? row.parents[0] : row.hash, seq: Date.now() });
    closeOverlay(props().overlay);
  };
  v.input.on("submit", (_, cx) => action(v, "search", cx));
  v.input.on("change", (_, cx) => {
    if (v.busy && v.input.value() !== v.executed) cancel(v);
    v.error = null; v.note = null; parseInput(v); cx.notify();
  });
  parseInput(v); v.input.focus();
}

export function closeAdvanced(v) {
  closeLibrary(v);
  v.closed = true; closeFilters(v); closeDetails(v); v.input.release(); v.scroll.release();
}

// Parsing while typing only updates chips. Report incomplete syntax on submit.
function parseInput(v) {
  try { v.criteria = parseQuery(v.input.value()); v.invalid = null; }
  catch (e) { v.criteria = []; v.invalid = e.message; }
}

function cancel(v) {
  v.generation++; v.busy = false; v.note = "Search cancelled";
}

function select(v, index, cx) {
  v.index = index; v.selected = v.rows[index] ?? null;
  selectDetail(v, v.selected, cx);
}

function reset(v, cx) {
  v.rows = []; v.cursor = null; v.shallow = false; v.executed = null;
  select(v, -1, cx);
}

function action(v, op, cx, value) {
  if (v.closed) return;
  if (op === "close") return closeOverlay(props().overlay);
  if (op === "select") {
    if (!v.rows[value]) return;
    v.handle.focus();
    if (v.index !== value) select(v, value, cx);
    v.scroll.scroll_to_item(value, "center"); cx.notify(); return;
  }
  if (op === "cancel") { cancel(v); cx.notify(); return; }
  if (v.busy) return;
  v.error = null; v.note = null;
  if (op === "clear" || op === "remove") {
    if (op === "clear") reset(v, cx);
    v.input.set_value(op === "clear" ? "" : formatQuery(v.criteria.filter((_, i) => i !== value)));
    parseInput(v); v.input.focus(); cx.notify(); return;
  }
  if (["saved", "history", "new"].includes(op)) return v.libraryAction(op, cx);
  parseInput(v);
  if (v.invalid) { v.error = v.invalid; cx.notify(); return; }
  if (op === "filter") {
    v.filtering = true; openFilters(v, cx, value); cx.notify(); return;
  }
  if (op === "more" && (!v.cursor || v.executed !== v.input.value())) return;
  if (op === "search") reset(v, cx);
  load(v, cx);
}

function load(v, cx) {
  const id = ++v.generation, stale = () => v.closed || id !== v.generation;
  const { criteria, cursor } = v;
  v.executed = v.input.value(); v.busy = true; v.scanned = 0; cx.notify();
  cx.spawn(async cx => {
    try {
      const page = await searchPage(v.ctx, criteria, cursor, stale, n => {
        if (!stale()) { v.scanned = n; cx.notify(); }
      });
      if (stale()) return;
      if (!cursor) recordSearch(v, criteria);
      v.cursor = page.cursor; v.shallow = page.shallow; v.rows.push(...page.rows);
      if (!v.selected && v.rows.length) { select(v, 0, cx); v.scroll.scroll_to_item(0); }
    } catch (e) { if (!stale()) v.error = e.message ?? String(e); }
    finally { if (!stale()) { v.busy = false; cx.notify(); } }
  });
}
