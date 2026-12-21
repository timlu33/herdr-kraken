import { InputState, TextareaState, VirtualListScrollHandle } from "gpui-base";
import { checking, closeOverlay, notify, openOverlay, props } from "herdr";
import { repoAgent } from "../ai/ai-commit.js";
import { startReleaseDraft, waitForDraft, cancelDraft, stopDraft } from "../ai/ai-draft.js";
import { releaseFormats } from "../ai/ai-release.js";
import { openComparison } from "../compare/compare.js";
import { readTags, releaseRange } from "./tag-git.js";
import { previousTag, sortTags } from "./tag-versions.js";
export { renderReleaseNotes } from "./release-view.js";

export function openReleaseNotes({ root, on }, { name, oid, hash }) {
  openOverlay({ mod: "git-tree", kind: "window", key: "git-tree-release", width: 880, height: 650,
    props: { releaseNotes: true, root, on, to: { name, oid, hash } } });
}

export function initReleaseNotes(v, cx) {
  const { root, on, to } = props();
  v.ctx = { root, on }; v.to = to; v.format = releaseFormats[0];
  v.handle = cx.focus_handle(); v.handle.focus();
  v.tags = []; v.drafts = new Map();
  v.scroll = VirtualListScrollHandle.new();
  v.search = InputState.new({ placeholder: "Search local tags by name or commit SHA" });
  v.search.on("change", (_, cx) => filter(v, cx));
  v.search.on("submit", (_, cx) => { if (v.picker?.items.length === 1) select(v, v.picker.items[0], cx); });
  v.notes = TextareaState.new({ rows: 16, placeholder: "Generate a draft or write Markdown here…" });
  v.notes.on("change", (_, cx) => cx.notify());
  v.action = (name, cx, value) => action(v, name, cx, value);
  if (checking()) return;
  perform(v, cx, "Finding previous tag…", async () => {
    const { rows } = await readTags(v.ctx);
    if (v.closed) return;
    v.tags = sortTags(rows.filter(r => r.hash), "Version");
    if (!v.tags.some(r => r.name === to.name && r.oid === to.oid && r.hash === to.hash)) {
      v.to = null;
      throw new Error("Target tag changed. Choose the tags again.");
    }
    v.from = await previousTag(v.ctx, to, v.tags);
    if (!v.closed && v.from) v.range = await releaseRange(v.ctx, v.from, to);
  });
}

export async function closeReleaseNotes(v) {
  v.closed = true;
  v.notes.release(); v.search.release(); v.scroll.release();
  if (v.aiRequest) await cancelDraft(v.aiRequest);
}

function perform(v, cx, label, task) {
  v.busy = label; v.error = null; cx.notify();
  cx.spawn(async cx => {
    try { await task(cx); }
    catch (e) { v.error = e?.message ?? String(e); }
    finally { v.busy = null; if (!v.closed) cx.notify(); }
  });
}

function filter(v, cx) {
  const p = v.picker;
  if (!p) return;
  const query = v.search.value().trim().toLowerCase();
  const other = p.side === "from" ? v.to : v.from;
  p.items = v.tags.filter(r => r.hash !== other?.hash && (r.name.toLowerCase().includes(query) || r.hash.includes(query)));
  if (p.items.length) v.scroll.scroll_to_item(0, "top");
  cx.notify();
}

// Keep edits separate when trying another audience or changing either endpoint.
function switchDraft(v, field, value) {
  const key = () => JSON.stringify([v.from?.name, v.to?.name, v.format]);
  const notes = v.notes.value();
  if (notes || v.undo) v.drafts.set(key(), { notes, undo: v.undo });
  else v.drafts.delete(key());
  v[field] = value;
  const saved = v.drafts.get(key());
  v.notes.set_value(saved?.notes ?? ""); v.undo = saved?.undo;
}

function select(v, tag, cx) {
  const { side } = v.picker;
  v.picker = null; v.handle.focus();
  switchDraft(v, side, tag); v.range = null; v.error = null;
  if (!v.from || !v.to) { cx.notify(); return; }
  perform(v, cx, "Checking tags…", async () => { v.range = await releaseRange(v.ctx, v.from, v.to); });
}

async function generate(v, cx) {
  await releaseRange(v.ctx, v.from, v.to);
  if (v.closed) return;
  const request = await startReleaseDraft(v.ctx, v.agent, { from: v.from, to: v.to, format: v.format });
  const result = await waitForDraft(v, cx, request);
  if (!result || v.closed) return;
  v.undo = v.notes.value(); v.notes.set_value(result.notes);
}

function action(v, name, cx, value) {
  if (v.closed) return;
  if (name === "cancel") return stopDraft(v, cx);
  if (v.busy || v.stopping) return;
  switch (name) {
    case "close": return closeOverlay(props().overlay);
    case "back": v.picker = null; v.handle.focus(); break;
    case "from": case "to":
      v.search.set_value(""); v.picker = { side: name }; v.search.focus(); return filter(v, cx);
    case "select": return select(v, value, cx);
    case "format": switchDraft(v, "format", value); break;
    case "compare": {
      const rev = tag => ({ ref: tag.hash, label: `tag: ${tag.name}` });
      return openComparison(v.ctx.root, v.ctx.on, rev(v.from), rev(v.to));
    }
    case "generate":
      v.agent = repoAgent(v.ctx.root, v.ctx.on, { requireRepo: true });
      if (!v.range || !v.agent || v.agent.address !== value) { cx.notify(); return; }
      return perform(v, cx, "Generating draft…", cx => generate(v, cx));
    case "undo": v.notes.set_value(v.undo); v.undo = null; break;
    case "copy":
      cx.write_to_clipboard(v.notes.value());
      notify({ title: "Copied Markdown", body: v.format, level: "success", timeout: 2500 }); return;
  }
  cx.notify();
}
