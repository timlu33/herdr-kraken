import { exec, notify, window, checking, watchFolder, shared, setShared } from "herdr";
import { PROVIDER_CONFIG, readProviders } from "../providers/remote.js";
import { invalidateChangedRefs } from "../providers/cache.js";
import { LIMIT, SEP, parse, parseStashes } from "../git/log.js";
import { withStashes, layoutGraph, withWork, markWork } from "../graph/layout.js";
import { location, key } from "./repository.js";
import { workState } from "../git/worktree.js";
import { gitResult } from "../git/client.js";
import { findHits } from "../graph/search.js";
import { visitResult, restoreGraph } from "../graph/visit.js";

// How often `git status` reruns with no change seen: a watched local repo rarely needs it,
// a remote one (no watch) still wants to notice edits made there.
const STATUS_FALLBACK = 30000, STATUS_REMOTE = 6000;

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
        gitResult(exec, { root, on }, ["for-each-ref", "--format=%(refname) %(objectname)"]).catch(() => null),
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

export function refresh(v, cx) {
  const { cwd, on } = location(), next = key();
  if (next !== v.key) {
    v.key = next; v.root = null; v.branch = null; v.rows = []; v.selected = null; v.selectedFile = -1; v.detail = null; v.stamp = null; v.limit = LIMIT;
    v.restoreGraph = null;
    v.watching?.pending?.cancel(); v.watching = null;
  }
  if (checking()) return;
  if (!cwd || v.loading) { cx.notify(); return; }
  v.loading = true;
  cx.spawn(async cx => {
    try {
      const top = await gitResult(exec, { root: cwd, on }, ["rev-parse", "--show-toplevel"], { prefix: [] });
      if (key() !== next) return;
      if (top.code !== 0) { v.root = null; v.rows = []; v.error = "Not a git repository"; return; }
      const root = top.stdout.trim(), git = (args) => gitResult(exec, { root, on }, args);
      const only = branchFilter(v, root, on);
      const [refs, head, branch, log, upstream, counts, work, stash, hosting] = await Promise.all([
        git(["for-each-ref", "--format=%(refname) %(objectname)"]),
        git(["rev-parse", "HEAD"]),
        git(["branch", "--show-current"]),
        // Stashes are drawn on their own: as commits they'd bring their index commits along.
        // `--` ends the revisions last: options after it would be read as paths.
        git(["log", ...(only ? [only] : ["--exclude=refs/stash", "--all"]), "--date-order", "--decorate=full", `-n${v.limit ?? LIMIT}`,
          `--format=%H${SEP}%P${SEP}%D${SEP}%s${SEP}%an${SEP}%ar`, "--"]),
        git(["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{upstream}"]),
        git(["rev-list", "--left-right", "--count", "@{upstream}...HEAD"]),
        workState(root, on),
        git(["stash", "list", `--format=%gd${SEP}%H${SEP}%P${SEP}%gs${SEP}%ar`]),
        git(PROVIDER_CONFIG).then(r => readProviders(r.stdout, exec, root, on)),
      ]);
      if (key() !== next) return;
      v.shownOnly = only;
      if (log.code !== 0) {
        // A repo with no commits yet has nothing to draw.
        v.branch = branch.stdout.trim();
        v.root = root; v.on = on; v.rows = []; v.error = head.code !== 0 ? "No commits yet" : log.stderr.trim();
        return;
      }
      const previous = v.root === root && v.on === on ? v.remoteRefs : null;
      v.root = root; v.on = on; v.error = null;
      v.stamp = `${refs.stdout}\n${head.stdout}`;
      // Branches by short name: remote ones ("origin/feature/x") for offering to delete them too,
      // local ones for telling whether a remote branch already has a local copy.
      const remoteRefs = new Map(), localRefs = new Set();
      v.tagObjects = new Map();
      for (const line of refs.stdout.split("\n")) {
        const [ref, hash] = line.split(" ");
        if (ref.startsWith("refs/remotes/")) remoteRefs.set(ref.slice(13), hash);
        else if (ref.startsWith("refs/heads/")) localRefs.add(ref.slice(11));
        else if (ref.startsWith("refs/tags/")) v.tagObjects.set(ref.slice(10), hash);
      }
      invalidateChangedRefs(root, on, previous, remoteRefs);
      v.remoteRefs = remoteRefs; v.localRefs = localRefs;
      v.hosting = hosting;
      v.branch = branch.stdout.trim() || `detached at ${head.stdout.trim().slice(0, 7)}`;
      v.headHash = head.stdout.trim();
      v.detached = !branch.stdout.trim();
      // What Pull and Push would move: commits behind and ahead of the upstream.
      v.upstream = upstream.code === 0 ? upstream.stdout.trim() : null;
      const [behind, ahead] = counts.code === 0 ? counts.stdout.trim().split(/\s+/).map(Number) : [0, 0];
      v.behind = behind; v.ahead = ahead;
      v.work = work; v.op = work?.op ?? null; v.dirty = false; v.statusAt = Date.now() + (on ? STATUS_REMOTE : STATUS_FALLBACK);
      watchRoot(v, root, on, cx);
      const commits = withWork(log.stdout.replace(/\n$/, "").split("\n").filter(Boolean).map(parse), head.stdout.trim(), work, root);
      const lanes = layoutGraph(commits);
      markWork(commits);
      const entries = stash.code === 0 ? parseStashes(stash.stdout) : [];
      v.stashSnapshot = entries.map(s => `${s.hash} ${s.logMessage}`).join("\n");
      ({ rows: v.rows, width: v.lanes } = withStashes(commits, entries, lanes));
      v.stashLane = v.lanes > lanes ? lanes : -1;
      v.limited = commits.filter(c => !c.work).length >= (v.limit ?? LIMIT);
      findHits(v);
      const sel = v.rows.find(r => r.hash === v.selected);
      if (v.selected && !sel) { v.selected = null; v.selectedFile = -1; v.detail = null; v.editing = null; }
      else if (v.editing && !sel?.stash && v.editing !== v.headHash) v.editing = null;
      // A selected WIP row's files follow the worktree.
      if (sel?.work) v.loadWork(sel, cx);
      restoreGraph(v, cx);
    } catch (e) { if (key() === next) v.error = String(e?.message ?? e); }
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
  if (jump.searchTip) {
    if (v.shownOnly === jump.searchTip) return notify({ title: "Search result unavailable", body: jump.hash, level: "warning" });
    visitResult(v, jump.searchTip);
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
  const jump = shared("git-tree.jump");
  if (jump && jump.seq !== v.jumpSeq && !v.loading && matchesJump(v, jump)) {
    v.jumpSeq = jump.seq;
    cx.timer.after(0, cx => jumpTo(v, jump, cx));
  }
  if (key() !== v.key) refresh(v, cx);
  // The commit menu set or cleared the branch filter: reload with it.
  else if (v.root && !v.loading && branchFilter(v) !== v.shownOnly) { v.stamp = null; refresh(v, cx); }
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
