import { InputState, VirtualListScrollHandle } from "gpui-base";
import { checking, closeOverlay, openOverlay, props, shared, setShared } from "herdr";
import { readBranches } from "./branch-git.js";
import { filters, sorts, indexBranches, preferenceKey, visibleBranches } from "./branches.js";
import { openBranchActions } from "./actions.js";
import { managerView } from "./manager-view.js";
import { initTags, renderTags } from "./tags.js";
import { startCleanup, endCleanup, cleanupView } from "./cleanup.js";

const CHANGED = "git-tree.branchesChanged";
export function openHoldManager({ root, on }, name = "") {
  openManager(root, on, "holds", name);
}

export function openManager(root, on, section = "branches", name = "") {
  openOverlay({ mod: "git-tree", kind: "window", key: "git-tree-refs", width: 1000, height: 660,
    props: { refsManager: true, root, on, section, name } });
}

export function initManager(v, cx) {
  const { root, on, overlay, section, name } = props();
  v.ctx = { root, on, manager: overlay };
  v.handle = cx.focus_handle(); v.handle.focus();
  v.scroll = VirtualListScrollHandle.new();
  v.switchSection = section => openManager(root, on, section);
  v.holds = section === "holds";
  if (section === "tags" || v.holds) return initTags(v, cx, name);
  v.openCleanup = section === "cleanup";
  v.search = InputState.new({ placeholder: "Search branch, upstream, SHA, author or message" });
  v.search.on("change", (_, cx) => update(v, cx));
  v.search.on("submit", (_, cx) => act(v, "enter", cx));
  v.seq = shared(CHANGED)?.seq;
  v.visible = []; v.index = 0; v.filter = "All"; v.sort = "Updated";
  v.action = (action, cx, value) => act(v, action, cx, value);
  if (!checking()) load(v, cx);
}

export function closeManager(v) {
  v.closed = true;
  if (v.cleanup) endCleanup(v);
  v.expiry?.cancel(); v.search.release(); v.scroll.release();
}

function save(v, patch) {
  setShared(v.prefKey, { ...shared(v.prefKey), ...patch });
}

function load(v, cx, base) {
  if (v.loading) return;
  v.loading = true; v.error = null;
  cx.spawn(async cx => {
    try {
      const state = await readBranches(v.ctx, common => {
        v.prefKey = preferenceKey(v.ctx.on, common);
        return base ?? shared(v.prefKey)?.base;
      });
      const prefs = shared(v.prefKey) ?? {};
      v.favorites = new Set(prefs.favorites);
      v.sort = sorts.includes(prefs.sort) ? prefs.sort : "Updated";
      v.filter = filters.includes(prefs.filter) ? prefs.filter : "All";
      if (base && state.base === base) save(v, { base });
      if (base && state.base !== base) v.error = "That base no longer exists. The default is shown instead.";
      v.state = state;
      reindex(v, cx);
      if (v.openCleanup && state.base) {
        v.openCleanup = false; startCleanup(v, cx);
      }
    } catch (e) { v.error = String(e?.message ?? e); }
    finally { v.loading = false; cx.notify(); }
  });
  cx.notify();
}

function reindex(v, cx) {
  v.counts = indexBranches(v.state, v.favorites, v.sort);
  update(v, cx);
}

function update(v, cx) {
  if (!v.state) return;
  v.visible = visibleBranches(v.state.rows, v.picking ? "All" : v.filter, v.search.value());
  v.index = 0; v.press = null;
  if (v.visible.length) v.scroll.scroll_to_item(0);
  cx.notify();
}

function picker(v, cx, open) {
  if (open) v.previousQuery = v.search.value();
  v.picking = open;
  v.search.set_value(open ? "" : v.previousQuery);
  if (open) v.search.focus(); else v.handle.focus();
  update(v, cx);
}

function act(v, action, cx, value) {
  if (action === "close") return closeOverlay(v.ctx.manager);
  if (action === "tags" || action === "holds") return v.switchSection(action);
  if (action === "refresh") return load(v, cx);
  if (v.loading || !v.state) return;
  const r = v.visible[v.index];
  switch (action) {
    case "base": return picker(v, cx, !v.picking);
    case "cleanup": return v.switchSection("cleanup");
    case "sort": v.sort = value; save(v, { sort: value }); return reindex(v, cx);
    case "filter": v.filter = value; save(v, { filter: value }); return update(v, cx);
    case "favorite":
      if (!r) return;
      if (!v.favorites.delete(r.ref)) v.favorites.add(r.ref);
      save(v, { favorites: [...v.favorites] }); reindex(v, cx);
      break;
    case "create": return openBranchActions(v.ctx, v.state, null, "create");
    case "enter":
      if (!r) return;
      if (v.picking) { picker(v, cx, false); return load(v, cx, r.ref); }
      return openBranchActions(v.ctx, v.state, r, "checkout");
    case "menu": if (r && !v.picking) return openBranchActions(v.ctx, v.state, r);
  }
}

export function renderManager(v, cx) {
  if (props().section === "tags" || v.holds) return renderTags(v, cx);
  if (v.cleanup) return cleanupView(v);
  const change = shared(CHANGED);
  if (change && change.seq !== v.seq && !v.loading && change.root === v.ctx.root && (change.on ?? null) === (v.ctx.on ?? null)) {
    v.seq = change.seq;
    cx.timer.after(0, cx => {
      if (change.oldRef && v.state) {
        if (v.favorites.delete(change.oldRef) && change.newRef) v.favorites.add(change.newRef);
        save(v, { favorites: [...v.favorites], ...(shared(v.prefKey)?.base === change.oldRef ? { base: change.newRef ?? null } : {}) });
      }
      load(v, cx);
    });
  }
  return managerView(v);
}
