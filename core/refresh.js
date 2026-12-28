import { exec, notify, window, checking, watchFolder, shared, setShared } from "herdr";
import { PROVIDER_CONFIG, readProviders } from "../providers/remote.js";
import { invalidateChangedRefs } from "../providers/cache.js";
import { LIMIT, SEP, parse, parseStashes } from "../git/log.js";
import { graphLog, graphRows, historyChanged, toggleFilter } from "../graph/quick.js";
import { location, key } from "./repository.js";
import { workState } from "../git/worktree.js";
import { gitResult } from "../git/client.js";
import { findHits } from "../graph/search.js";
import { visitResult, restoreGraph } from "../graph/visit.js";

// How often `git status` reruns with no change seen: a watched local repo rarely needs it,
// a remote one (no watch) still wants to notice edits made there.
const STATUS_FALLBACK = 30000, STATUS_REMOTE = 6000;
// Include occupancy in the stamp even for clean linked worktrees. Paths can contain newlines.
const REFS = ["for-each-ref", "--format=%(refname) %(objectname)%(if)%(worktreepath)%(then) used%(end)"];

// A branch filter, set from the commit menu (another view) through shared state, per repo.
function branchFilter(v, root = v.root, on = v.on) {
  const o = shared("git-tree.only");
  return o?.root === root && (o?.on ?? null) === (on ?? null) ? o?.ref ?? null : null;
}

// Every 2s: refs and HEAD, which are cheap. `git status` walks the whole working tree,
// so it runs only after the folder watch saw a change, or as a slow fallback.
export function poll(v, cx) {
  if (window()?.active === false || v.loading || v.polling) return;
  if (key() !== v.key) return refresh(v, cx);
  if (!v.root) return;
  const { root, on } = v, now = Date.now(), status = v.dirty || now >= v.statusAt;
  v.polling = true;
  cx.spawn(async cx => {
    try {
      const [r, head, work] = await Promise.all([
        gitResult(exec, { root, on }, REFS).catch(() => null),
        gitResult(exec, { root, on }, ["rev-parse", "HEAD"]).catch(() => null),
        status ? workState(root, on) : v.work,
      ]);
      if (v.root !== root) return;
      if (status) { v.dirty = false; v.statusAt = now + (on ? STATUS_REMOTE : STATUS_FALLBACK); }
      const stamp = `${r?.stdout}\n${head?.stdout}`;
      if (stamp !== v.stamp || JSON.stringify(work) !== JSON.stringify(v.work)) refresh(v, cx);
    } finally { v.polling = false; }
  });
}

// A local repo is watched: any change under it marks the working tree for a recount.
// Remote folders can't be watched; they fall back to polling.
function watchRoot(v, root, on, cx) {
  if (on || v.watching?.root === root) return;
  v.watching?.pending?.cancel();
  const w = { root };
  v.watching = w;
  cx.spawn(async cx => {
    try {
      while (v.watching === w) {
        w.pending = watchFolder(root);
        const paths = await w.pending;
        if (paths.length && v.watching === w) v.dirty = true;
      }
    } catch { if (v.watching === w) v.watching = null; }
  });
}

export function loadMore(v, cx) {
  if (v.loading || !v.limited) return;
  v.limit = (v.limit ?? LIMIT) + LIMIT; v.stamp = null;
  refresh(v, cx);
}

function clearPage(v, cx, error) {
  v.graphPage = null; v.rows = []; v.limited = false; v.hits = []; v.error = error;
  if (v.selected) v.unselect(cx);
}

function showPage(v, cx, reloadWork) {
  Object.assign(v, graphRows(v.graphPage, v.headHash, v.work, v.root, v.quick));
  v.lastClick = null;
  findHits(v);
  const sel = v.selected && v.rows.find(r => r.hash === v.selected);
  if (v.selected && !sel) v.unselect(cx);
  else if (v.editing && !sel?.stash && v.editing !== v.headHash) v.editing = null;
  if (reloadWork && sel?.work) v.loadWork(sel, cx);
}

export function changeQuick(v, name, cx) {
  const previous = v.quick;
  if (name === "reset" && !Object.keys(previous).length) return;
  v.quick = toggleFilter(previous, name);
  if (name === "current" && v.quick.current && branchFilter(v)) setShared("git-tree.only", null);
  if (historyChanged(previous, v.quick)) v.limit = LIMIT;
  else if (!v.loading && v.graphPage && v.shownQuick === previous) {
    v.shownQuick = v.quick;
    showPage(v, cx, false);
  }
  // syncChanges picks up history changes, including clicks during an older load.
  cx.notify();
}

export function refresh(v, cx) {
  const { cwd, on } = location(), next = key();
  if (next !== v.key) {
    v.key = next; v.root = null; v.branch = null; v.rows = []; v.selected = null; v.selectedFile = -1; v.detail = null; v.stamp = null; v.limit = LIMIT;
    v.restoreGraph = null; v.shownOnly = null; v.quick = {}; v.quickOpen = false;
    v.graphPage = null; v.limited = false; v.hits = [];
    v.watching?.pending?.cancel(); v.watching = null;
  }
  if (checking()) return;
  if (!cwd || v.loading) { cx.notify(); return; }
  v.loading = true;
  let quick = v.quick, only = branchFilter(v);
  cx.spawn(async cx => {
    try {
      const top = await gitResult(exec, { root: cwd, on }, ["rev-parse", "--show-toplevel"], { prefix: [] });
      if (key() !== next) return;
      if (top.code !== 0) { v.root = null; v.rows = []; v.error = "Not a git repository"; return; }
      const root = top.stdout.trim(), git = (args) => gitResult(exec, { root, on }, args);
      only = branchFilter(v, root, on);
      // A branch chosen from the menu supersedes Current Branch Only, and vice versa.
      if (only && v.quick.current) v.quick = toggleFilter(v.quick, "current");
      quick = v.quick;
      const limit = v.limit ?? LIMIT;
      const [refs, revision, branch, log, upstream, counts, work, stash, hosting] = await Promise.all([
        git(REFS),
        git(["rev-parse", "HEAD", "--path-format=absolute", "--git-common-dir"]),
        git(["branch", "--show-current"]),
        graphLog(git, only, quick, limit),
        git(["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{upstream}"]),
        git(["rev-list", "--left-right", "--count", "@{upstream}...HEAD"]),
        workState(root, on),
        git(["stash", "list", `--format=%gd${SEP}%H${SEP}%P${SEP}%gs${SEP}%ar`]),
        git(PROVIDER_CONFIG).then(r => readProviders(r.stdout, exec, root, on)),
      ]);
      if (key() !== next || v.quick !== quick || branchFilter(v, root, on) !== only) return;
      v.shownOnly = only; v.shownQuick = quick;
      const previous = v.root === root && v.on === on ? v.remoteRefs : null;
      v.root = root; v.on = on; v.error = null;
      // The first line is still the HEAD used by poll. Linked worktrees share
      // the second path, including when only a non-tip stash has changed.
      const end = revision.stdout.indexOf("\n") + 1;
      const head = revision.stdout.slice(0, end);
      v.common = revision.code === 0 ? revision.stdout.slice(end).replace(/\n$/, "") : null;
      v.stamp = `${refs.stdout}\n${head}`;
      // Branches by short name: remote ones ("origin/feature/x") for offering to delete them too,
      // local ones for telling whether a remote branch already has a local copy.
      const remoteRefs = new Map(), localRefs = new Set(), checkedOut = new Set();
      v.tagObjects = new Map();
      for (const line of refs.stdout.split("\n")) {
        const [ref, hash, used] = line.split(" ");
        if (ref.startsWith("refs/remotes/")) remoteRefs.set(ref.slice(13), hash);
        else if (ref.startsWith("refs/heads/")) {
          localRefs.add(ref.slice(11));
          if (used) checkedOut.add(ref.slice(11));
        } else if (ref.startsWith("refs/tags/")) v.tagObjects.set(ref.slice(10), hash);
      }
      invalidateChangedRefs(root, on, previous, remoteRefs);
      v.remoteRefs = remoteRefs; v.localRefs = localRefs; v.checkedOut = checkedOut;
      v.hosting = hosting;
      v.branch = branch.stdout.trim() || `detached at ${head.trim().slice(0, 7)}`;
      v.headHash = head.trim();
      v.detached = !branch.stdout.trim();
      // What Pull and Push would move: commits behind and ahead of the upstream.
      v.upstream = upstream.code === 0 ? upstream.stdout.trim() : null;
      const [behind, ahead] = counts.code === 0 ? counts.stdout.trim().split(/\s+/).map(Number) : [0, 0];
      v.behind = behind; v.ahead = ahead;
      v.work = work; v.op = work?.op ?? null; v.dirty = false; v.statusAt = Date.now() + (on ? STATUS_REMOTE : STATUS_FALLBACK);
      watchRoot(v, root, on, cx);
      if (log.code !== 0) {
        clearPage(v, cx, revision.code !== 0 ? "No commits yet" : log.stderr.trim());
        return;
      }
      const lines = log.stdout.split("\n").filter(Boolean);
      v.limited = lines.length > limit;
      if (v.limited) lines.length = limit;
      const stashes = stash.code === 0 ? parseStashes(stash.stdout) : [];
      v.stashSnapshot = stashes.map(s => `${s.hash} ${s.logMessage}`).join("\n");
      v.graphPage = { commits: lines.map(parse), stashes };
      showPage(v, cx, true);
      restoreGraph(v, cx);
    } catch (e) {
      if (key() === next && v.quick === quick) {
        v.shownOnly = only; v.shownQuick = quick;
        clearPage(v, cx, String(e?.message ?? e));
      }
    }
    finally {
      v.loading = false; cx.notify();
      // The location moved while this load ran (switching space, tab and pane in a row):
      // the refresh for the new one was skipped as busy, so load it now.
      if (v.key !== next) refresh(v, cx);
    }
  });
}

function matchesJump(v, jump) {
  return (jump.on ?? null) === (v.on ?? null) &&
    (jump.root === v.root || v.work?.trees?.some(tree => tree.path === jump.root));
}

function jumpTo(v, jump, cx) {
  if (v.jumpSeq !== jump.seq || !matchesJump(v, jump)) return;
  const i = v.rows.findIndex(r => r.hash === jump.hash);
  if (i >= 0) {
    v.pick(jump.hash, cx); v.listScroll.scroll_to_item(i, "center"); v.focus.focus(); return;
  }
  const filtered = Object.keys(v.quick).length > 0;
  if (jump.searchTip || filtered) {
    const tip = jump.searchTip || jump.hash;
    if (!filtered && v.shownOnly === tip) return notify({ title: "Search result unavailable", body: jump.hash, level: "warning" });
    visitResult(v, tip);
    v.jumpSeq = null; refresh(v, cx); return;
  }
  // A reflog-only commit may never appear in --all. Show its history directly
  // instead of repeatedly doubling the graph limit looking for a lost tip.
  if (jump.recovery) {
    if (v.shownOnly === jump.hash) return notify({ title: "Commit unavailable", body: jump.hash, level: "warning" });
    setShared("git-tree.only", { root: v.root, on: v.on, ref: jump.hash, recovery: true });
    v.jumpSeq = null; refresh(v, cx); return;
  }
  if (v.shownOnly) setShared("git-tree.only", null);
  else if (v.limited && !v.error) v.limit = (v.limit ?? LIMIT) * 2;
  else return notify({title:"Commit not in graph", body:jump.hash, level:"warning"});
  v.jumpSeq = null; refresh(v, cx);
}

export function syncChanges(v, cx) {
  const stashes = shared("git-tree.stashesChanged");
  if (stashes && stashes.seq !== v.stashSeq && !v.loading && v.root && (stashes.on ?? null) === (v.on ?? null) &&
      (stashes.root === v.root || (v.common && stashes.common === v.common))) {
    v.stashSeq = stashes.seq; v.stamp = null; refresh(v, cx);
  }
  const tagChange = shared("git-tree.tagsChanged");
  if (tagChange && tagChange.seq !== v.tagSeq && !v.loading && matchesJump(v, tagChange)) {
    v.tagSeq = tagChange.seq; v.stamp = null; refresh(v, cx);
  }
  const changed = shared("git-tree.branchesChanged");
  if (changed && changed.seq !== v.branchSeq && !v.loading && matchesJump(v, changed)) {
    v.branchSeq = changed.seq;
    const only = branchFilter(v);
    const removed = changed.deleted?.some(ref => ref === only || ref.slice("refs/heads/".length) === only);
    if (only && (removed || (changed.oldRef && (only === changed.oldRef || only === changed.oldRef.replace(/^refs\/(heads|remotes)\//, ""))))) {
      setShared("git-tree.only", changed.newRef ? { root: v.root, on: v.on, ref: changed.newRef } : null);
    }
    v.stamp = null; refresh(v, cx);
  }
  if (key() !== v.key) refresh(v, cx);
  else if (v.root && !v.loading && (branchFilter(v) !== v.shownOnly || v.quick !== v.shownQuick)) {
    v.stamp = null; refresh(v, cx);
  }
  const jump = shared("git-tree.jump");
  if (jump && jump.seq !== v.jumpSeq && !v.loading && matchesJump(v, jump)) {
    v.jumpSeq = jump.seq;
    cx.timer.after(0, cx => jumpTo(v, jump, cx));
  }
  const df = shared("git-tree.diffFile");
  if (df && df.seq && df.seq !== v.lastDiffSeq) {
    v.lastDiffSeq = df.seq;
    const r = v.selectedRow();
    if (df.hash === v.selected && (df.root === v.root || df.root === r?.dir) && df.index >= 0 && df.index < (v.files?.length ?? 0)) {
      v.selectedFile = df.index;
      v.filesScroll.scroll_to_item(df.index);
    }
  }
}
