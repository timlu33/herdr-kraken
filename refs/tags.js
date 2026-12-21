import { InputState } from "gpui-base";
import { checking, closeOverlay, exec, shared } from "herdr";
import { selectedBase } from "../compare/compare.js";
import { openTagMenu } from "../menu.js";
import { PROVIDER_CONFIG, readProviders } from "../providers/remote.js";
import { tagMetadata } from "./tag-details.js";
import { readTags, remoteTags } from "./tag-git.js";
import { mergeTags, filterTags } from "./tag-list.js";
import { sortTags } from "./tag-versions.js";
import { openTagDetails } from "./tag-details.js";
import { openTagForm } from "./tag-form.js";
import { tagsView } from "./tags-view.js";

const CHANGED = "git-tree.tagsChanged";
export function initTags(v, cx) {
  v.seq = shared(CHANGED)?.seq;
  v.search = InputState.new({ placeholder: "Search tag, message, tagger or SHA" });
  v.search.on("change", (_, cx) => filter(v, cx));
  v.search.on("submit", (_, cx) => act(v, "details", cx));
  v.action = (action, cx, value) => act(v, action, cx, value);
  v.sort = "Version"; v.filter = "all"; v.rows = []; v.visible = []; v.counts = {}; v.index = 0;
  if (checking()) return;
  load(v, cx);
  cx.spawn(async cx => {
    const { root, on } = v.ctx;
    const config = await exec("git", PROVIDER_CONFIG, {cwd:root, on}).catch(() => ({ code: 1 }));
    if (config.code === 0) {
      v.providers = (await readProviders(config.stdout, exec, root, on)).remotes;
      cx.notify();
    }
  });
}

function filter(v, cx, keep) {
  Object.assign(v, filterTags(v.rows, v.search.value(), v.filter));
  v.index = keep ? Math.max(0, v.visible.findIndex(r => r.name === keep)) : 0;
  if (v.visible.length) v.scroll.scroll_to_item(v.index, "top");
  cx.notify();
}

function combine(v, cx, snapshot, unavailable = false) {
  const keep = v.visible[v.index]?.name;
  v.snapshot = snapshot;
  if (!snapshot) v.filter = "all";
  v.rows = sortTags(mergeTags(v.local.rows, snapshot, unavailable), v.sort);
  filter(v, cx, keep);
  // Expire displayed information too, without polling or contacting a server.
  v.expiry?.cancel();
  v.expiry = snapshot ? cx.timer.after(Math.max(1, snapshot.checkedAt + 3600000 - Date.now()), cx => {
    v.expiry = null;
    combine(v, cx, null);
  }) : null;
}

function load(v, cx, action = "local", remote) {
  if (v.loading) return;
  v.loading = action; v.error = null; cx.notify();
  cx.spawn(async cx => {
    try {
      if (action === "local") v.local = await readTags(v.ctx);
      const { remotes } = v.local;
      const next = remote ?? v.remote;
      v.remote = remotes.includes(next) ? next : remotes.includes("origin") ? "origin" : remotes[0];
      const snapshot = v.remote ? await remoteTags(v.ctx, v.remote, action === "check") : null;
      combine(v, cx, snapshot);
    } catch (e) {
      v.error = String(e.message ?? e);
      if (v.local) combine(v, cx, null, true);
    } finally { v.loading = null; cx.notify(); }
  });
}

function act(v, action, cx, value) {
  if (action === "close") return closeOverlay(v.ctx.manager);
  if (action === "branches") return v.switchSection("branches");
  if (v.loading) return;
  const r = v.visible[v.index];
  switch (action) {
    case "create": return openTagForm(v.ctx);
    case "refresh": return load(v, cx);
    case "check": return load(v, cx, "check");
    case "remote": v.picking = !v.picking; cx.notify(); return;
    case "choose": v.picking = false; v.filter = "all"; return load(v, cx, "cached", value);
    case "sort": v.sort = value; v.rows = sortTags(v.rows, value); return filter(v, cx);
    case "filter": v.filter = value; return filter(v, cx);
    case "details": if (r) openTagDetails(v.ctx, r, v.remote); return;
    case "menu":
      if (r) openTagMenu(v.ctx, tagMetadata(r), v.remote, v.providers?.get(v.remote), selectedBase(v.ctx.root, v.ctx.on));
      return;
  }
}

export function renderTags(v, cx) {
  const changed = shared(CHANGED);
  if (changed && changed.seq !== v.seq && !v.loading && changed.root === v.ctx.root && (changed.on ?? null) === (v.ctx.on ?? null)) {
    v.seq = changed.seq;
    cx.timer.after(0, cx => load(v, cx));
  }
  return tagsView(v, selectedBase(v.ctx.root, v.ctx.on));
}
