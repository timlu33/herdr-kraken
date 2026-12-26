import { InputState } from "gpui-base";
import { checking, closeOverlay, exec, shared } from "herdr";
import { selectedBase } from "../compare/compare.js";
import { openTagMenu } from "../menu.js";
import { PROVIDER_CONFIG, readProviders } from "../providers/remote.js";
import { openTagDetails, tagMetadata } from "./tag-details.js";
import { readTags, remoteTags } from "./tag-git.js";
import { mergeTags, filterTags } from "./tag-list.js";
import { sortTags } from "./tag-versions.js";
import { openHoldForm, openTagForm } from "./tag-form.js";
import { openReleaseLine } from "../release/manager.js";
import { tagsView } from "./tags-view.js";

const CHANGED = "git-tree.tagsChanged";
export function initTags(v, cx, name = "") {
  v.seq = shared(CHANGED)?.seq;
  v.search = InputState.new({ value: name, placeholder: v.holds ?
    "Search Jira, hold name, SHA or reason · MMDD filters by date" : "Search tag, message, tagger or SHA" });
  v.search.on("change", (_, cx) => filter(v, cx));
  v.search.on("submit", (_, cx) => act(v, "details", cx));
  v.action = (action, cx, value) => act(v, action, cx, value);
  v.sort = v.holds ? "Date" : "Version"; v.filter = "all"; v.rows = []; v.visible = []; v.counts = {}; v.index = 0;
  if (checking()) return;
  load(v, cx);
  cx.spawn(async cx => {
    const { root, on } = v.ctx;
    const config = await exec("git", PROVIDER_CONFIG, {cwd:root, on}).catch(() => ({ code: 1 }));
    if (!v.closed && config.code === 0) {
      const providers = await readProviders(config.stdout, exec, root, on);
      if (v.closed) return;
      v.providers = providers.remotes; cx.notify();
    }
  });
}

function filter(v, cx, keep) {
  Object.assign(v, filterTags(v.rows, v.search.value(), v.filter, v.holds));
  v.index = keep ? Math.max(0, v.visible.findIndex(r => r.name === keep)) : 0;
  if (v.visible.length) v.scroll.scroll_to_item(v.index, "top");
  cx.notify();
}

function combine(v, cx, snapshot, unavailable = false) {
  const keep = v.visible[v.index]?.name ?? v.search.value();
  v.snapshot = snapshot;
  if (!snapshot) v.filter = "all";
  v.rows = sortTags(mergeTags(v.local.rows, snapshot, unavailable, v.holds), v.sort);
  filter(v, cx, keep);
  // Expire displayed information too, without polling or contacting a server.
  v.expiry?.cancel();
  v.expiry = snapshot ? cx.timer.after(Math.max(1, snapshot.checkedAt + 3600000 - Date.now()), cx => {
    v.expiry = null;
    combine(v, cx, null);
  }) : null;
}

function load(v, cx, action = "local", remote) {
  if (v.closed || v.loading) return;
  v.loading = action; v.error = null; cx.notify();
  cx.spawn(async cx => {
    try {
      if (action === "local") {
        const local = await readTags(v.ctx);
        if (v.closed) return;
        v.local = local;
      }
      const { remotes } = v.local;
      const next = remote ?? v.remote;
      v.remote = v.holds ? remotes.find(name => name === "origin") :
        remotes.includes(next) ? next : remotes.includes("origin") ? "origin" : remotes[0];
      const snapshot = v.remote ? await remoteTags(v.ctx, v.remote, action === "check") : null;
      if (!v.closed) combine(v, cx, snapshot);
    } catch (e) {
      if (v.closed) return;
      v.error = String(e.message ?? e);
      if (v.local) combine(v, cx, null, true);
    } finally { v.loading = null; if (!v.closed) cx.notify(); }
  });
}

function act(v, action, cx, value) {
  if (action === "close") return closeOverlay(v.ctx.manager);
  if (action === "branches" || action === "tags" || action === "holds") return v.switchSection(action);
  if (v.loading) return;
  const r = v.visible[v.index];
  switch (action) {
    case "create": return v.holds ? openHoldForm(v.ctx) : openTagForm(v.ctx);
    case "release": return openReleaseLine(v.ctx);
    case "cut": return openReleaseLine(v.ctx, null, true);
    case "refresh": return load(v, cx);
    case "check": return load(v, cx, "check");
    case "remote": v.picking = !v.picking; cx.notify(); return;
    case "choose": v.picking = false; v.filter = "all"; return load(v, cx, "cached", value);
    case "sort": v.sort = value; v.rows = sortTags(v.rows, value); return filter(v, cx);
    case "filter": v.filter = value; return filter(v, cx);
    case "details": if (r) openTagDetails(v.ctx, r, v.remote); return;
    case "menu":
      if (r) openTagMenu({ ...v.ctx, holds:v.holds }, tagMetadata(r), v.remote, v.providers?.get(v.remote), selectedBase(v.ctx.root, v.ctx.on));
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
