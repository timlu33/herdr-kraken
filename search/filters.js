import { InputState, VirtualListScrollHandle } from "gpui-base";
import { checking, exec } from "herdr";
import { gitRead } from "../git/client.js";
import { listRevisions } from "../compare/compare-git.js";
import { filterView } from "./filter-view.js";

// Shortlog groups on the repository machine, so the picker transfers identities,
// not a log record per commit. Author names and email share the same request.
async function suggestions(ctx, source) {
  if (source === "refs") return listRevisions(exec, ctx);
  const output = await gitRead(exec, ctx, ["shortlog", "-sne", ...(source === "committer" ? ["--committer"] : []), "--all", "--"]);
  const rows = [];
  for (const line of output.split("\n")) {
    const match = /^\s*\d+\s+(.*?) <(.*)>$/.exec(line);
    if (match) rows.push({ label: `${match[1]} <${match[2]}>`, name: match[1], email: match[2] });
  }
  return rows;
}

function visible(f) {
  if (!f.source) return;
  const q = f.input.value().trim().toLowerCase();
  f.visible = f.cache[f.source].rows.filter(r => {
    if (r.ref) {
      if (f.key === "branch" && r.ref.startsWith("refs/tags/")) return false;
      if (f.kind && !r.ref.startsWith(`refs/${f.kind}/`)) return false;
    } else if (!(f.key === "email" ? r.email : r.name)) return false;
    return !q || r.label.toLowerCase().includes(q) || r.ref?.toLowerCase().includes(q);
  });
  f.scroll.scroll_to_item(0);
}

function load(v, cx) {
  const f = v.filters, { cache, source } = f;
  if (!source) return;
  if (!cache[source]) {
    const data = cache[source] = { rows: [], loading: true };
    if (!checking()) cx.spawn(async cx => {
      try { data.rows = await suggestions(v.ctx, source); }
      catch (e) { data.error = e.message ?? String(e); }
      data.loading = false;
      if (v.closed || f.cache !== cache || f.source !== source || !v.filtering) return;
      visible(f); cx.notify();
    });
  }
  visible(f);
}

const isPair = key => key === "after" || key === "range";
const value = (f, key) => f.draft.find(c => c.key === key)?.value ?? "";
const item = (key, value, not = false) => ({ key, value, not });
const matches = (c, key, value) => c.key === key && c.value === value;

function syncPair(f) {
  const [start, end] = f.key === "range" ? value(f, "range").split("..") : [value(f, "after"), value(f, "before")];
  f.start.set_value(start); f.end.set_value(end ?? "");
}

function choose(v, key, cx) {
  const f = v.filters;
  f.key = key; f.not = false; f.kind = ""; f.target = "start";
  f.source = key === "branch" || key === "range" ? "refs" : key === "email" ? "author" :
    key === "author" || key === "committer" ? key : null;
  f.input.set_value("");
  if (isPair(key)) syncPair(f);
  if (key === "is" || key === "change") v.handle.focus();
  else (isPair(key) ? f.start : f.input).focus();
  load(v, cx);
}

function setPair(f, start, end) {
  if (f.key === "range") {
    f.draft = f.draft.filter(c => c.key !== "range" && (!(start || end) || c.key !== "branch"));
    if (start || end) f.draft.push(item("range", `${start}..${end}`));
  } else {
    f.draft = f.draft.filter(c => c.key !== "after" && c.key !== "before");
    if (start) f.draft.push(item("after", start));
    if (end) f.draft.push(item("before", end));
  }
}

// Use local calendar arithmetic rather than subtracting 24h across DST.
function preset(name) {
  if (name === "Any Date") return ["", ""];
  const now = new Date(), y = now.getFullYear(), m = now.getMonth(), d = now.getDate();
  const day = (month, date) => new Date(Date.UTC(y, month, date)).toISOString().slice(0, 10);
  const today = day(m, d);
  if (name === "Yesterday") return [day(m, d - 1), day(m, d - 1)];
  if (name === "Last Month") return [day(m - 1, 1), day(m, 0)];
  const start = name === "This Year" ? day(0, 1) : name === "This Month" ? day(m, 1) :
    day(m, d - (name === "Last 7 Days" ? 6 : name === "Last 30 Days" ? 29 : 0));
  return [start, today];
}

function put(f, { key, value, not }, toggle) {
  const active = f.draft.some(c => matches(c, key, value) && c.not === not);
  f.draft = f.draft.filter(c => !matches(c, key, value) && !(key === "branch" && c.key === "range"));
  if (!toggle || !active) f.draft.push(item(key, value, not));
}

function add(f, text) {
  put(f, item(f.key, text, f.not), false);
  f.input.set_value(""); visible(f);
}

function inputValue(f) {
  const raw = f.input.value();
  return f.key === "code" || f.key === "diff" ? raw : raw.trim();
}

function action(v, op, cx, arg) {
  const f = v.filters;
  v.error = null;
  switch (op) {
    case "key": choose(v, arg, cx); break;
    case "kind": f.kind = arg; visible(f); break;
    case "not": f.not = arg; break;
    case "target": f.target = arg; f.input.focus(); break;
    case "pick":
      if (f.key === "range") {
        f[f.target].set_value(arg);
        setPair(f, f.start.value().trim(), f.end.value().trim());
        if (!f.end.value()) f.target = "end";
        else if (!f.start.value()) f.target = "start";
        f.input.set_value(""); visible(f);
      } else add(f, arg);
      break;
    case "add": {
      const text = inputValue(f);
      if (text) add(f, text);
      f.input.focus(); break;
    }
    case "toggle": put(f, arg, true); break;
    case "preset": setPair(f, ...preset(arg)); syncPair(f); break;
    case "remove":
      f.draft = f.draft.filter(c => c !== arg);
      if (isPair(f.key)) syncPair(f);
      break;
    case "clear":
      f.draft = arg ? f.draft.filter(c => !arg.includes(c.key)) : [];
      f.input.set_value(""); visible(f);
      if (isPair(f.key)) syncPair(f);
      break;
    case "apply": {
      const text = inputValue(f);
      if (text && !isPair(f.key)) add(f, text);
      return v.applyFilters(f.draft, cx);
    }
  }
  cx.notify();
}

export function initFilters(v, cx) {
  const f = v.filters = {
    input: InputState.new({ placeholder: "Enter a value…" }),
    start: InputState.new({ placeholder: "From" }), end: InputState.new({ placeholder: "To" }),
    scroll: VirtualListScrollHandle.new(),
    action: (op, cx, arg) => action(v, op, cx, arg),
  };
  f.input.on("change", (_, cx) => {
    if (!v.filtering || v.closed) return;
    visible(f); cx.notify();
  });
  f.input.on("submit", (_, cx) => {
    if (f.key !== "range") action(v, "add", cx);
    else if (f.visible.length === 1) action(v, "pick", cx, f.visible[0].ref);
  });
  for (const input of [f.start, f.end]) input.on("change", (_, cx) => {
    if (!v.filtering || v.closed || !isPair(f.key)) return;
    const start = f.start.value().trim(), end = f.end.value().trim();
    if (f.key === "range" ? value(f, "range") === (start || end ? `${start}..${end}` : "") :
      value(f, "after") === start && value(f, "before") === end) return;
    setPair(f, start, end); v.error = null; cx.notify();
  });
}

export function closeFilters(v) {
  const f = v.filters;
  f.input.release(); f.start.release(); f.end.release(); f.scroll.release();
}

export function openFilters(v, cx, key) {
  const f = v.filters;
  f.cache = {}; f.draft = v.criteria.slice();
  choose(v, key, cx);
  cx.notify();
}

export function renderFilters(v, cx) {
  return filterView(v);
}
