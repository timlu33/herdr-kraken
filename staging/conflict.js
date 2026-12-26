// Resolve one conflicted file: pick a side per block, edit the result, or let an agent suggest one.
import { EditorState } from "gpui-base";
import { checking, closeOverlay, exec, notify, openOverlay, props, setShared, settings, shared, theme } from "herdr";
import { repoAgent } from "../ai/ai-commit.js";
import { cancelDraft, startConflictDraft, stopDraft, waitForDraft } from "../ai/ai-draft.js";
import { treeWork } from "../git/worktree.js";
import { applySuggestions, markersRemain, parseConflicts } from "./conflict-text.js";
import { deleteConflict, readConflict, writeConflict } from "./resolve-git.js";
export { renderConflict } from "./conflict-view.js";

const OPEN = "git-tree.conflictOpen";
const LANG = { ts: "js", tsx: "js", mts: "js", cts: "js", jsx: "js", mjs: "js", toml: "yaml", jsonc: "json", svelte: "html", vue: "html" };

// In a rebase the sides are the other way around from what "ours" and "theirs" suggest, so say what each one is.
const SIDES = {
  rebase: { current: "the branch being rebased onto, with commits already replayed", incoming: "the commit being replayed" },
  merge: { current: "the checked-out branch", incoming: "the branch being merged" },
  "cherry-pick": { current: "the checked-out branch", incoming: "the commit being picked" },
  revert: { current: "the checked-out branch", incoming: "the content before the reverted commit" },
};
const OTHER = { current: "the content already here", incoming: "the content being applied" };

// The window has one key, so opening another file would replace edits that aren't saved.
let active = null;

export function openConflict({ root, on }, path, agent) {
  if (active && !active.closed && dirty(active)) {
    notify({ title: "Unsaved conflict edits", body: `Save or discard your edits in ${active.ctx.path} first.`, level: "warning" });
    return;
  }
  openOverlay({ mod: "git-tree", kind: "window", key: "git-tree-conflict", width: 1040, height: 780,
    props: { conflict: true, root, on, path, agent: agent ?? repoAgent(root, on) } });
}

const dirty = v => Boolean(v.file) && v.text !== v.file.text;

function editor(options) {
  const t = theme();
  return EditorState.new({ font_family: settings().font_family, syntax: { keyword: t.ansi5, string: t.ansi2, comment: t.dim,
    function: t.ansi4, type: t.ansi3, number: t.ansi1, constant: t.ansi6 }, ...options });
}

export function initConflict(v, cx) {
  const { root, on, path, agent, overlay } = props();
  v.ctx = { root, on, path }; v.agent = agent; v.overlay = overlay;
  v.conflicts = []; v.at = 0; v.text = ""; v.sides = OTHER;
  v.handle = cx.focus_handle(); v.handle.focus();
  v.dirty = () => dirty(v);
  v.action = (name, cx, value) => action(v, name, cx, value);
  if (checking()) return;
  active = v;
  setShared(OPEN, { root, on: on ?? null, overlay });
  perform(v, cx, "Reading conflicts…", () => load(v));
}

export async function closeConflict(v) {
  v.closed = true;
  if (active === v) active = null;
  if (v.overlay != null && shared(OPEN)?.overlay === v.overlay) setShared(OPEN, null);
  for (const state of [v.editor, v.current, v.incoming]) state?.release();
  if (v.aiRequest) await cancelDraft(v.aiRequest);
}

function perform(v, cx, label, task) {
  v.busy = label; v.error = null; v.confirm = null; cx.notify();
  cx.spawn(async cx => {
    try { await task(cx); }
    catch (e) { v.error = e?.message ?? String(e); }
    finally { v.busy = null; if (!v.closed) cx.notify(); }
  });
}

async function load(v) {
  const { root, on, path } = v.ctx;
  const [file, work] = await Promise.all([readConflict(exec, v.ctx), treeWork(root, on).catch(() => null)]);
  if (v.closed) return;
  v.op = work?.op ?? null; v.sides = SIDES[v.op] ?? OTHER; v.ai = null;
  if (file.text === null) {
    v.file = null;
    throw new Error("The file is missing. Restore it, or use Mark as Resolved to stage its deletion.");
  }
  if (!v.editor) {
    const ext = path.includes(".") ? path.split(".").pop().toLowerCase() : "txt", language = LANG[ext] ?? ext;
    const side = { language, readonly: true, line_numbers: false, folding: false };
    v.current = editor(side); v.incoming = editor(side);
    v.editor = editor({ language, value: file.text });
    v.editor.on("change", (_, cx) => { sync(v); cx.notify(); });
  } else if (v.editor.value() !== file.text) v.editor.set_value(file.text);
  if (v.editor.value() !== file.text) {
    v.file = null;
    throw new Error("The editor cannot show this file exactly. Edit it in your editor, then use Mark as Resolved.");
  }
  v.file = file; v.at = 0;
  sync(v); reveal(v);
}

// Blocks are read from the text again after every edit, by hand or not.
function sync(v) {
  if (v.closed) return;
  const text = v.editor.value();
  if (text !== v.text) v.confirm = null;
  v.text = text;
  v.conflicts = parseConflicts(text, v.file?.size);
  v.at = Math.max(0, Math.min(v.at, v.conflicts.length - 1));
  const c = v.conflicts[v.at];
  for (const [state, value] of [[v.current, c?.ours ?? ""], [v.incoming, c?.theirs ?? ""]]) {
    if (state.value() !== value) state.set_value(value);
  }
}

function reveal(v) {
  const c = v.conflicts[v.at];
  if (c) v.editor.set_selected_range({ start: c.start, end: c.start });
}

function replace(v, { start, end, text }) {
  v.editor.set_selected_range({ start, end });
  v.editor.replace(text);
  sync(v); reveal(v);
}

function changed(v) {
  setShared("git-tree.workChanged", { root: v.ctx.root, on: v.ctx.on ?? null, seq: Date.now() });
}

function save(v, cx, stage) {
  const text = v.text;
  if (stage && v.conflicts.length) return;
  if (stage && v.confirm !== "markers" && markersRemain(text, v.file.size)) { v.confirm = "markers"; cx.notify(); return; }
  const confirmMarkers = v.confirm === "markers";
  perform(v, cx, stage ? "Marking as resolved…" : "Saving…", async () => {
    await writeConflict(exec, v.ctx, v.file, text, { stage, confirmMarkers });
    changed(v);
    if (stage) {
      notify({ title: "File marked as resolved", body: v.ctx.path, level: "success" });
      if (!v.closed) closeOverlay(v.overlay);
      return;
    }
    const file = await readConflict(exec, v.ctx);
    if (v.closed) return;
    if (file.text !== text) throw new Error("The file changed again after saving. Reload to see it.");
    v.file = file;
  });
}

async function suggest(v, cx) {
  const requested = v.conflicts, { op, sides, file } = v;
  const request = await startConflictDraft(v.ctx, v.agent, { op, sides, stages: file.stages, size: file.size }, v.text, requested.length);
  const result = await waitForDraft(v, cx, request);
  if (!result || v.closed) return;
  const before = v.text, { edit, ...counts } = applySuggestions(before, requested, result.resolutions, file.size);
  if (edit) replace(v, edit);
  v.ai = { ...counts, notes: result.notes, before, after: v.text };
}

// Saving and editing stay possible while the agent works: a suggestion only replaces its unchanged block.
function askAgent(v, cx) {
  v.asking = true; v.error = null; v.ai = null; cx.notify();
  cx.spawn(async cx => {
    try { await suggest(v, cx); }
    catch (e) { v.error = e?.message ?? String(e); }
    finally { v.asking = false; if (!v.closed) cx.notify(); }
  });
}

function action(v, name, cx, value) {
  if (v.closed) return;
  if (name === "cancel-ai") return stopDraft(v, cx);
  if (v.busy) return;
  const c = v.conflicts[v.at];
  switch (name) {
    case "close":
      if (dirty(v) && v.confirm !== "close") { v.confirm = "close"; break; }
      return closeOverlay(v.overlay);
    case "back": v.confirm = null; break;
    case "reload":
      if (dirty(v) && v.confirm !== "reload") { v.confirm = "reload"; break; }
      return perform(v, cx, "Reading conflicts…", () => load(v));
    case "step":
      if (!c) return;
      v.at = (v.at + value + v.conflicts.length) % v.conflicts.length;
      sync(v); reveal(v); break;
    case "accept":
      if (!c) return;
      replace(v, { start: c.start, end: c.end, text: { current: c.ours, incoming: c.theirs, both: c.ours + c.theirs }[value] }); break;
    case "ask": if (c && v.agent && !v.asking) askAgent(v, cx); return;
    case "undo-ai":
      if (v.ai?.after !== v.text) return;
      v.editor.set_value(v.ai.before); v.ai = null; sync(v); reveal(v); break;
    case "save": if (v.file && dirty(v)) save(v, cx, false); return;
    case "resolve": if (v.file) save(v, cx, true); return;
    case "delete":
      if (!v.file) return;
      if (v.confirm !== "delete") { v.confirm = "delete"; break; }
      return perform(v, cx, "Deleting…", async () => {
        await deleteConflict(exec, v.ctx, v.file);
        changed(v);
        notify({ title: "Deletion marked as resolved", body: v.ctx.path, level: "success" });
        if (!v.closed) closeOverlay(v.overlay);
      });
  }
  cx.notify();
}
