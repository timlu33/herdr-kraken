import { View, div, svg, PathBuilder } from "gpui-kit";
import { v_flex, h_flex, Scrollbar, v_virtual_list, VirtualListScrollHandle, ScrollHandle, TextView, InputState, Input, TextareaState, Textarea } from "gpui-base";
import { spaces, panes, focused, exec, notify, props, run, theme, settings, window, checking, watchFolder, nextCommand, shared, setShared, home } from "herdr";
import { openCommitMenu, openDropMenu, openStashMenu, openWorkMenu, initMenu, renderMenu, showWorktreeTab } from "./menu.js";
import { openDiff, initDiff, renderDiff, closeDiff, ADD, DEL } from "./diff.js";
import { initRebase, renderRebase, closeRebase } from "./rebase.js";
import { openForcePush, initForce, renderForce } from "./force.js";
import { changeStash } from "./stash.js";
import { openWorkFiles, initWorkFiles, renderWorkFiles, closeWorkFiles } from "./work.js";
import { initRequest, renderRequest, closeRequest } from "./request.js";
import { initCompare, renderCompare, closeCompare, selectedBase, selectBase, compareSelected } from "./compare.js";
import { openFileMenu, initFileMenu, renderFileMenu, closeFileMenu } from "./file-menu.js";
import { initHistory, renderHistory, closeHistory } from "./history.js";
import { initRestore, renderRestore, closeRestore } from "./restore.js";
import { openManager, initManager, renderManager, closeManager } from "./refs/manager.js";
import { initTagForm, renderTagForm, closeTagForm } from "./refs/tag-form.js";
import { initTagDetails, renderTagDetails } from "./refs/tag-details.js";
import { initReleaseNotes, renderReleaseNotes, closeReleaseNotes } from "./refs/release.js";
import { openRecovery, initRecovery, renderRecovery, closeRecovery } from "./recovery/center.js";
import { openTrees, initTrees, renderTrees, closeTrees } from "./trees/manager.js";
import { initCreate, renderCreate, closeCreate } from "./trees/create.js";
import { initBranchActions, renderBranchActions, closeBranchActions } from "./refs/actions.js";
import { repoAgent } from "./ai-commit.js";
import { PROVIDER_CONFIG, readProviders, menuTargets } from "./providers/remote.js";
import { invalidateRequests, invalidateChangedRefs } from "./providers/cache.js";

// Row geometry, shared by drawing and by hit-testing a press (rows can't own handlers).
const LANE_W = 14, GAP = 6, MONO = 0.6, LABEL_TEXT = 10, LABEL_PAD = 12;
// Drag auto-scroll: the band at each edge of the list, and how often it scrolls.
const EDGE = 28, EDGE_TICK = 70;
const labelText = (ref) => ref.head && ref.kind === "local" ? `● ${ref.name}` : ref.name;
// CJK and emoji take two monospace columns; counting them as one put every later label in the wrong place.
const WIDE = /[\p{Ideographic}\p{Emoji_Presentation}\p{Extended_Pictographic}\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\ufe10-\ufe19\ufe30-\ufe6f\uff01-\uff60\uffe0-\uffe6]/u;
const columns = (s) => { let n = 0; for (const ch of s) n += WIDE.test(ch) ? 2 : 1; return n; };
const labelWidth = (ref) => LABEL_PAD + columns(labelText(ref)) * LABEL_TEXT * MONO;

// Reads write nothing under .git, so polling never wakes a watcher.
const READ = ["--no-optional-locks", "-c", "core.fsmonitor=false", "-c", "color.ui=never"];
// Commits loaded at first, and how many more each "Load more" adds.
const LIMIT = 500, SEP = "\x1f";
// How often `git status` reruns with no change seen: a watched local repo rarely needs it,
// a remote one (no watch) still wants to notice edits made there.
const STATUS_FALLBACK = 30000, STATUS_REMOTE = 6000;
const LANES = ["ansi4", "ansi2", "ansi5", "ansi3", "ansi6", "ansi1"];
// Text as one Markdown code block, shown verbatim: the fence is longer than any backtick run inside.
const fence = (s) => { const f = "`".repeat(Math.max(3, ...(s.match(/`+/g) ?? []).map(m => m.length + 1))); return `${f}\n${s}\n${f}`; };
// A local path under the home folder, written from ~.
const tilde = (p) => { const h = home(); return h && p.startsWith(h + "/") ? "~" + p.slice(h.length) : p; };

// The repo of the focused pane, as the Changes panel finds it.
function location() {
  const space = spaces().find((s) => s.active), f = focused();
  const pane = f?.pane ? panes().find(p => p.pane === f.pane) : null;
  const on = f?.pane === null ? (f.terminal?.includes("/") ? f.terminal.split("/")[0] : null) : space?.machine ?? null;
  return { cwd: pane?.cwd || f?.cwd || space?.folder, on };
}

const key = () => JSON.stringify(location());

// A `--decorate=full` name, typed: a local "feature/x" and a remote "origin/x" look alike when short.
function parseRef(s) {
  const head = s.startsWith("HEAD -> "), n = s.replace(/^HEAD -> /, "");
  if (n === "HEAD") return { kind: "head", name: "HEAD", head: true };
  if (n.startsWith("tag: ")) return { kind: "tag", name: n.slice(5).replace(/^refs\/tags\//, "") };
  if (n.startsWith("refs/heads/")) return { kind: "local", name: n.slice(11), head };
  if (n.startsWith("refs/remotes/")) return { kind: "remote", name: n.slice(13) };
  return { kind: "other", name: n.replace(/^refs\//, "") };
}

// One commit line: full hash, parents, refs, subject, author, relative date.
function parse(line) {
  const [hash, parents, refs, subject, author, when] = line.split(SEP);
  const list = refs ? refs.split(", ").filter(Boolean).map(parseRef) : [];
  return {
    hash, short: hash.slice(0, 7), parents: parents ? parents.split(" ") : [], subject, author, when,
    refs: list, head: list.some(r => r.head),
  };
}

// `git stash list`: one line per stash, newest first: its reflog name, hash, base commit, message, age.
function parseStashes(out) {
  return out.split("\n").filter(Boolean).map((line) => {
    const [ref, hash, parents, subject, when] = line.split(SEP);
    return { stash: ref, hash, short: hash.slice(0, 7), base: parents.split(" ")[0], subject: subject.replace(/^(WIP on|On) [^:]+: /, ""),
      logMessage: subject, author: "", when, parents: [], refs: [] };
  });
}

// Stashes sit just above the commit they were made on, in one extra lane right of the graph, joined
// to that commit like a side branch. They're placed after the lanes are laid out, so they never
// reshape the graph. A stash whose base isn't loaded (older than the limit, or outside a branch
// filter) isn't shown. Returns the rows and the graph's new width.
function withStashes(rows, stashes, width) {
  const loaded = new Set(rows.map(r => r.hash)), shown = stashes.filter(s => loaded.has(s.base));
  if (!shown.length) return { rows, width };
  const lane = width, byBase = new Map();
  for (const s of shown) byBase.set(s.base, [...(byBase.get(s.base) ?? []), s]);
  const out = [];
  for (const r of rows) {
    const mine = byBase.get(r.hash) ?? [];
    // Every lane that reaches the base from above passes by its stashes.
    const through = [...new Set([...r.graph.through, ...r.graph.into])].sort((a, b) => a - b);
    mine.forEach((s, n) => out.push({ ...s, graph: { col: lane, into: n ? [lane] : [], through, out: [lane], dashed: r.graph.dashed } }));
    // The base takes the stash lane in, as it would a merged branch.
    out.push(mine.length ? { ...r, graph: { ...r.graph, into: [...r.graph.into, lane] } } : r);
  }
  return { rows: out, width: width + 1 };
}

// The branch a double-click switches to: a local one first, else a remote to track.
function switchTarget(row) {
  const local = row.refs.find(r => r.kind === "local" && !r.head);
  if (local) return { branch: local.name, label: local.name };
  const remote = row.refs.find(r => r.kind === "remote" && !r.name.endsWith("/HEAD"));
  // `git switch x` creates a local x tracking <remote>/x when exactly one remote has it.
  if (remote) return { branch: remote.name.slice(remote.name.indexOf("/") + 1), label: remote.name };
  return null;
}

// Lays commits out in lanes as Git Graph does. Commits come children-first (--date-order);
// each lane waits for the hash it continues to. Per row: `through` lanes pass straight by,
// `into` lanes end in the commit's dot, `out` lanes leave the dot towards its parents.
function layoutGraph(commits) {
  const lanes = [];
  let width = 1;
  const freeLane = () => { const f = lanes.indexOf(null); return f < 0 ? lanes.length : f; };
  for (const c of commits) {
    const before = lanes.slice();
    let col = lanes.indexOf(c.hash);
    if (col < 0) col = freeLane(); // A branch tip: nothing above leads here.
    const into = [], through = [];
    before.forEach((h, k) => {
      if (h == null) return;
      if (h === c.hash) { into.push(k); lanes[k] = null; } else through.push(k);
    });
    lanes[col] = null;
    const out = [];
    c.parents.forEach((p, n) => {
      let j = lanes.indexOf(p);
      if (j < 0) { j = n === 0 ? col : freeLane(); lanes[j] = p; }
      out.push(j);
    });
    while (lanes.length && lanes[lanes.length - 1] == null) lanes.pop();
    width = Math.max(width, before.length, lanes.length, col + 1);
    c.graph = { col, into, through, out };
  }
  return width;
}

// Uncommitted files by kind, from `git status --porcelain -z`: added (new or untracked), deleted,
// modified, and unmerged (a conflict left by a merge, rebase, cherry-pick or revert).
const UNMERGED = new Set(["DD", "AU", "UD", "UA", "DU", "AA", "UU"]);
async function workCounts(root, on) {
  const r = await exec("git", [...READ, "status", "--porcelain=v1", "-z", "--no-renames", "--untracked-files=all"], { cwd: root, on });
  if (r.code !== 0) return null;
  const c = { added: 0, modified: 0, deleted: 0, conflicts: 0 };
  for (const e of r.stdout.split("\0")) {
    if (!e) continue;
    const xy = e.slice(0, 2);
    if (UNMERGED.has(xy)) c.conflicts++;
    else if (xy === "??" || xy.includes("A")) c.added++;
    else if (xy.includes("D")) c.deleted++;
    else c.modified++;
  }
  return c;
}
const changed = (c) => c.added + c.modified + c.deleted + c.conflicts > 0;

// The repo's other worktrees (`git worktree list`) that have uncommitted changes: folder, HEAD, branch, counts.
// They aren't watched: they're recounted with the current one's slow fallback.
async function otherTrees(root, on) {
  const r = await exec("git", [...READ, "worktree", "list", "--porcelain"], { cwd: root, on });
  if (r.code !== 0) return [];
  const list = r.stdout.split("\n\n").map(block => {
    const t = {};
    for (const l of block.split("\n")) { const i = l.indexOf(" "); t[i < 0 ? l : l.slice(0, i)] = i < 0 ? "" : l.slice(i + 1); }
    return t;
  }).filter(t => t.worktree && t.worktree !== root && t.HEAD && !("bare" in t) && !("prunable" in t));
  // Git may list a submodule's administrative directory instead of its checkout.
  // Compare actual roots, not HEADs: distinct worktrees can share a commit.
  const seen = new Set([root]);
  const trees = await Promise.all(list.map(async t => {
    const top = await exec("git", [...READ, "rev-parse", "--show-toplevel"], { cwd: t.worktree, on }).catch(() => null);
    if (top?.code !== 0) return null;
    const path = top.stdout.replace(/\n$/, "");
    if (!path || seen.has(path)) return null;
    seen.add(path);
    const counts = await workCounts(path, on).catch(() => null);
    if (!counts || !changed(counts)) return null;
    return { path, head: t.HEAD, branch: t.branch?.replace(/^refs\/heads\//, "") ?? null, counts };
  }));
  return trees.filter(Boolean);
}

// The operation a conflict stopped, from the marker files git leaves in the git dir; null when none.
// One shell call, so a remote repo costs one round trip.
const OP_SCRIPT = `g=$(git rev-parse --absolute-git-dir) || exit 0
if [ -d "$g/rebase-merge" ] || [ -d "$g/rebase-apply" ]; then echo rebase
elif [ -f "$g/MERGE_HEAD" ]; then echo merge
elif [ -f "$g/CHERRY_PICK_HEAD" ]; then echo cherry-pick
elif [ -f "$g/REVERT_HEAD" ]; then echo revert; fi`;
async function pendingOp(root, on) {
  const r = await exec("sh", ["-c", OP_SCRIPT], { cwd: root, on });
  return r.code === 0 ? r.stdout.trim() || null : null;
}

// The working tree's counts, any stopped operation and the other worktrees, compared between polls as one value.
async function workState(root, on) {
  const [counts, op, trees] = await Promise.all([workCounts(root, on).catch(() => null), pendingOp(root, on).catch(() => null), otherTrees(root, on).catch(() => [])]);
  return counts ? { ...counts, op, trees } : null;
}

// Uncommitted-changes nodes, one per worktree with changes, joined to its HEAD by a dashed line:
// the current worktree's on top, every other one just above its HEAD commit.
// Not drawn when that HEAD isn't loaded (a branch filter without it), since the line would lead nowhere.
function withWork(commits, headHash, work, root) {
  const loaded = new Set(commits.map(c => c.hash));
  const wip = (dir, head, { added, modified, deleted, conflicts }, branch) => ({
    work: true, hash: dir === root ? "WORKTREE" : `WORKTREE:${dir}`, short: "WIP", subject: "Uncommitted changes", parents: [head], refs: [],
    counts: { added, modified, deleted, conflicts }, dir, branch });
  const above = new Map();
  for (const t of work?.trees ?? []) if (loaded.has(t.head)) above.set(t.head, [...(above.get(t.head) ?? []), wip(t.path, t.head, t.counts, t.branch)]);
  const rows = work && headHash && loaded.has(headHash) && changed(work) ? [wip(root, headHash, work, null)] : [];
  for (const c of commits) rows.push(...(above.get(c.hash) ?? []), c);
  return rows;
}

// Rows each dashed work line runs down, from its work row to its HEAD. It stops early where
// a real commit above HEAD joins the same lane: from there on the line is history. A work row
// whose lane already carries history (another worktree on a commit with children) only curves into it.
function markWork(rows) {
  rows.forEach((w, at) => {
    if (!w.work) return;
    const lane = w.graph.out[0], head = w.parents[0];
    if (w.graph.through.includes(lane)) return;
    for (let i = at + 1; i < rows.length; i++) {
      (rows[i].graph.dashed ??= []).push(lane);
      if (rows[i].hash === head || rows[i].graph.out.includes(lane)) break;
    }
  });
}

// Whether a commit matches a search: its subject, author, hash or any of its labels.
function matches(r, q) {
  if (r.work) return false;
  return r.hash.startsWith(q) || r.subject.toLowerCase().includes(q) || r.author.toLowerCase().includes(q)
    || r.refs.some(x => x.name.toLowerCase().includes(q));
}

// `git show --numstat -z`: "added\tdeleted\tpath\0" per file; "-" counts mean binary.
function parseNumstat(out) {
  const parts = out.split("\0");
  let at = 0;
  while (parts[at]?.startsWith(":")) at += 2;
  return parts.slice(at).filter(Boolean).map((e,i) => {
    const [add, del, ...rest] = e.split("\t");
    return { path: rest.join("\t"), deleted: at > 0 && parts[i*2].endsWith(" D"), add: add === "-" ? null : Number(add), del: del === "-" ? null : Number(del) };
  });
}

const MIN_PANE = 40;

export default class GitTree extends View {
  init(_props, cx) {
    // Opened as its own popup menu, diff window, rebase window or force push dialog, not the tree.
    if (props()?.trees) { this.isTrees = true; return initTrees(this,cx); }
    if (props()?.treeCreate) { this.isCreate = true; return initCreate(this,cx); }
    if (props()?.branchActions) { this.isBranchActions = true; return initBranchActions(this, cx); }
    if (props()?.tagForm) { this.isTagForm = true; return initTagForm(this, cx); }
    if (props()?.tagDetails) { this.isTagDetails = true; return initTagDetails(this, cx); }
    if (props()?.releaseNotes) { this.isReleaseNotes = true; return initReleaseNotes(this, cx); }
    if (props()?.recovery) { this.isRecovery = true; return initRecovery(this, cx); }
    this.tagSeq = shared("git-tree.tagsChanged")?.seq;
    if (props()?.refsManager) { this.isManager = true; return initManager(this, cx); }
    this.branchSeq = shared("git-tree.branchesChanged")?.seq;
    if (props()?.menu) { this.isMenu = true; return initMenu(this, cx); }
    if (props()?.diff) { this.isDiff = true; return initDiff(this, cx); }
    if (props()?.rebase) { this.isRebase = true; return initRebase(this, cx); }
    if (props()?.forcePush) { this.isForce = true; return initForce(this, cx); }
    if (props()?.workFiles) { this.isWorkFiles = true; return initWorkFiles(this, cx); }
    if (props()?.createRequest) { this.isRequest = true; return initRequest(this, cx); }
    if (props()?.compare) { this.isCompare = true; return initCompare(this, cx); }
    if (props()?.fileMenu) { this.isFileMenu = true; return initFileMenu(this,cx); }
    if (props()?.history) { this.isHistory = true; return initHistory(this,cx); }
    if (props()?.restore) { this.isRestore = true; return initRestore(this,cx); }
    this.jumpSeq = shared("git-tree.jump")?.seq;
    this.rows = []; this.selected = null; this.detail = null; this.error = null; this.drag = null; this.work = null;
    this.listScroll = VirtualListScrollHandle.new(); this.xScroll = ScrollHandle.new(); this.focus = cx.focus_handle();
    this.filesScroll = ScrollHandle.new(); this.fileFocus = cx.focus_handle(); this.selectedFile = -1; this.lastDiffSeq = 0;
    this.query = ""; this.hits = [];
    this.search = InputState.new({ placeholder: "Search subject, author, hash, branch" });
    this.search.on("change", (_e, cx) => { this.setQuery(this.search.value(), cx); });
    this.search.on("submit", (_e, cx) => this.nextHit(1, cx));
    // Editing HEAD's message for an amend; `this.editing` is the hash being edited.
    this.editing = null; this.amendText = TextareaState.new({ rows: 6 }); this.amendText.set_auto_grow(3, 12);
    // A check only loads and draws the view: no git calls, no timer left behind.
    if (checking()) return;
    this.refresh(cx);
    cx.timer.every(2000, cx => this.poll(cx));
    // pane.go hands this pane the keyboard (mod.json "focusable"); so does a popup closing over it.
    cx.spawn(async cx => { for (;;) { if (await nextCommand() === "focus") { this.focus.focus(); cx.notify(); } } });
  }

  // The search bar: typing marks matching commits, Enter steps to the next one.
  openSearch(cx) { this.searching = true; this.search.focus(); cx.notify(); }
  closeSearch(cx) {
    this.searching = false; this.search.set_value(""); this.setQuery("", cx);
    this.focus.focus();
  }
  setQuery(text, cx) {
    this.query = text.trim().toLowerCase();
    this.findHits();
    // The first match is shown as you type.
    if (this.hits.length && !this.hits.includes(this.rows.findIndex(r => r.hash === this.selected))) this.nextHit(0, cx);
    cx.notify();
  }
  findHits() {
    const q = this.query;
    this.hits = q ? this.rows.flatMap((r, i) => matches(r, q) ? [i] : []) : [];
  }
  // step 1: the next match after the selection, wrapping; 0: the first match.
  nextHit(step, cx) {
    if (!this.hits.length) return;
    const at = this.rows.findIndex(r => r.hash === this.selected);
    const i = step === 0 || at < 0 ? this.hits[0] : this.hits.find(h => h > at) ?? this.hits[0];
    this.pick(this.rows[i].hash, cx);
    this.listScroll.scroll_to_item(i, "center");
  }

  // A branch filter, set from the commit menu (another view) through shared state, per repo.
  only(root = this.root, on = this.on) {
    const o = shared("git-tree.only");
    return o?.root === root && (o?.on ?? null) === (on ?? null) ? o?.ref ?? null : null;
  }

  // Every 2s: refs and HEAD, which are cheap. `git status` walks the whole working tree,
  // so it runs only after the folder watch saw a change, or as a slow fallback.
  poll(cx) {
    if (window()?.active === false || this.loading || this.polling) return;
    if (key() !== this.key) return this.refresh(cx);
    if (!this.root) return;
    const { root, on } = this, now = Date.now(), status = this.dirty || now >= this.statusAt;
    this.polling = true;
    cx.spawn(async cx => {
      try {
        const [r, head, work] = await Promise.all([
          exec("git", [...READ, "for-each-ref", "--format=%(refname) %(objectname)"], { cwd: root, on }).catch(() => null),
          exec("git", [...READ, "rev-parse", "HEAD"], { cwd: root, on }).catch(() => null),
          status ? workState(root, on) : this.work,
        ]);
        if (this.root !== root) return;
        if (status) { this.dirty = false; this.statusAt = now + (on ? STATUS_REMOTE : STATUS_FALLBACK); }
        const stamp = `${r?.stdout}\n${head?.stdout}`;
        if (stamp !== this.stamp || JSON.stringify(work) !== JSON.stringify(this.work)) this.refresh(cx);
      } finally { this.polling = false; }
    });
  }

  // A local repo is watched: any change under it marks the working tree for a recount.
  // Remote folders can't be watched; they fall back to polling.
  watch(root, on, cx) {
    if (on || this.watching?.root === root) return;
    this.watching?.pending?.cancel();
    const w = { root };
    this.watching = w;
    cx.spawn(async cx => {
      try {
        while (this.watching === w) {
          w.pending = watchFolder(root);
          const paths = await w.pending;
          if (paths.length && this.watching === w) this.dirty = true;
        }
      } catch { if (this.watching === w) this.watching = null; }
    });
  }

  async close() {
    if (this.isTrees) return closeTrees(this);
    if (this.isCreate) return closeCreate(this);
    if (this.isBranchActions) return closeBranchActions(this);
    if (this.isTagForm) return closeTagForm(this);
    if (this.isReleaseNotes) return closeReleaseNotes(this);
    if (this.isRecovery) return closeRecovery(this);
    if (this.isManager) return closeManager(this);
    if (this.isDiff) return closeDiff(this);
    if (this.isRebase) return closeRebase(this);
    if (this.isWorkFiles) return closeWorkFiles(this);
    if (this.isRequest) return closeRequest(this);
    if (this.isCompare) return closeCompare(this);
    if (this.isFileMenu) return closeFileMenu(this);
    if (this.isHistory) return closeHistory(this);
    if (this.isRestore) return closeRestore(this);
    this.watching?.pending?.cancel(); this.watching = null;
  }

  loadMore(cx) {
    if (this.loading || !this.limited) return;
    this.limit = (this.limit ?? LIMIT) + LIMIT; this.stamp = null;
    this.refresh(cx);
  }

  refresh(cx) {
    const { cwd, on } = location(), next = key();
    if (next !== this.key) {
      this.key = next; this.root = null; this.branch = null; this.rows = []; this.selected = null; this.selectedFile = -1; this.detail = null; this.stamp = null; this.limit = LIMIT;
      this.watching?.pending?.cancel(); this.watching = null;
    }
    if (checking()) return;
    if (!cwd || this.loading) { cx.notify(); return; }
    this.loading = true;
    cx.spawn(async cx => {
      try {
        const top = await exec("git", ["rev-parse", "--show-toplevel"], { cwd, on });
        if (key() !== next) return;
        if (top.code !== 0) { this.root = null; this.rows = []; this.error = "Not a git repository"; return; }
        const root = top.stdout.trim(), git = (args) => exec("git", [...READ, ...args], { cwd: root, on });
        const only = this.only(root, on);
        const [refs, head, branch, log, upstream, counts, work, stash, hosting] = await Promise.all([
          git(["for-each-ref", "--format=%(refname) %(objectname)"]),
          git(["rev-parse", "HEAD"]),
          git(["branch", "--show-current"]),
          // Stashes are drawn on their own: as commits they'd bring their index commits along.
          // `--` ends the revisions last: options after it would be read as paths.
          git(["log", ...(only ? [only] : ["--exclude=refs/stash", "--all"]), "--date-order", "--decorate=full", `-n${this.limit ?? LIMIT}`,
            `--format=%H${SEP}%P${SEP}%D${SEP}%s${SEP}%an${SEP}%ar`, "--"]),
          git(["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{upstream}"]),
          git(["rev-list", "--left-right", "--count", "@{upstream}...HEAD"]),
          workState(root, on),
          git(["stash", "list", `--format=%gd${SEP}%H${SEP}%P${SEP}%gs${SEP}%ar`]),
          git(PROVIDER_CONFIG).then(r => readProviders(r.stdout, exec, root, on)),
        ]);
        if (key() !== next) return;
        this.shownOnly = only;
        if (log.code !== 0) {
          // A repo with no commits yet has nothing to draw.
          this.branch = branch.stdout.trim();
          this.root = root; this.on = on; this.rows = []; this.error = head.code !== 0 ? "No commits yet" : log.stderr.trim();
          return;
        }
        const previous = this.root === root && this.on === on ? this.remoteRefs : null;
        this.root = root; this.on = on; this.error = null;
        this.stamp = `${refs.stdout}\n${head.stdout}`;
        // Branches by short name: remote ones ("origin/feature/x") for offering to delete them too,
        // local ones for telling whether a remote branch already has a local copy.
        const remoteRefs = new Map(), localRefs = new Set();
        this.tagObjects = new Map();
        for (const line of refs.stdout.split("\n")) {
          const [ref, hash] = line.split(" ");
          if (ref.startsWith("refs/remotes/")) remoteRefs.set(ref.slice(13), hash);
          else if (ref.startsWith("refs/heads/")) localRefs.add(ref.slice(11));
          else if (ref.startsWith("refs/tags/")) this.tagObjects.set(ref.slice(10), hash);
        }
        invalidateChangedRefs(root, on, previous, remoteRefs);
        this.remoteRefs = remoteRefs; this.localRefs = localRefs;
        this.hosting = hosting;
        this.branch = branch.stdout.trim() || `detached at ${head.stdout.trim().slice(0, 7)}`;
        this.headHash = head.stdout.trim();
        this.detached = !branch.stdout.trim();
        // What Pull and Push would move: commits behind and ahead of the upstream.
        this.upstream = upstream.code === 0 ? upstream.stdout.trim() : null;
        const [behind, ahead] = counts.code === 0 ? counts.stdout.trim().split(/\s+/).map(Number) : [0, 0];
        this.behind = behind; this.ahead = ahead;
        this.work = work; this.op = work?.op ?? null; this.dirty = false; this.statusAt = Date.now() + (on ? STATUS_REMOTE : STATUS_FALLBACK);
        this.watch(root, on, cx);
        const commits = withWork(log.stdout.replace(/\n$/, "").split("\n").filter(Boolean).map(parse), head.stdout.trim(), work, root);
        const lanes = layoutGraph(commits);
        markWork(commits);
        const entries = stash.code === 0 ? parseStashes(stash.stdout) : [];
        this.stashSnapshot = entries.map(s => `${s.hash} ${s.logMessage}`).join("\n");
        ({ rows: this.rows, width: this.lanes } = withStashes(commits, entries, lanes));
        this.stashLane = this.lanes > lanes ? lanes : -1;
        this.limited = commits.filter(c => !c.work).length >= (this.limit ?? LIMIT);
        this.findHits();
        const sel = this.rows.find(r => r.hash === this.selected);
        if (this.selected && !sel) { this.selected = null; this.selectedFile = -1; this.detail = null; this.editing = null; }
        else if (this.editing && !sel?.stash && this.editing !== this.headHash) this.editing = null;
        // A selected WIP row's files follow the worktree.
        if (sel?.work) this.loadWork(sel, cx);
      } catch (e) { if (key() === next) this.error = String(e?.message ?? e); }
      finally {
        this.loading = false; cx.notify();
        // The location moved while this load ran (switching space, tab and pane in a row):
        // the refresh for the new one was skipped as busy, so load it now.
        if (this.key !== next) this.refresh(cx);
      }
    });
  }

  // Fetch, Pull and Push. Never prompts: a credential prompt would hang with no terminal to answer it.
  remote(op, cx) {
    if (!this.root || this.remoteOp) return;
    if (op !== "fetch" && this.detached) { notify({ title: `Can't ${op} a detached HEAD`, body: "Switch to a branch first.", level: "info", timeout: 4000 }); return; }
    const { root, on, branch, upstream } = this;
    this.remoteOp = op; cx.notify();
    cx.spawn(async cx => {
      try {
        let args, done;
        if (op === "fetch") { args = ["fetch", "--all", "--prune"]; done = "Fetched all remotes"; }
        else if (op === "pull") {
          if (!upstream) throw new Error(`${branch} has no upstream branch to pull from. Push it first.`);
          // Fast-forward only: a diverged branch is a rebase or merge, which drag-and-drop offers.
          args = ["pull", "--ff-only"]; done = `Pulled ${upstream} into ${branch}`;
        } else {
          // A branch that was never pushed gets an upstream on the first remote, as GitKraken offers.
          const remotes = (await exec("git", ["remote"], { cwd: root, on })).stdout.split("\n").filter(Boolean);
          const target = remotes.includes("origin") ? "origin" : remotes[0];
          if (!upstream && !target) throw new Error("This repository has no remote to push to.");
          args = upstream ? ["push"] : ["push", "--set-upstream", target, branch];
          done = upstream ? `Pushed ${branch} to ${upstream}` : `Pushed ${branch} to ${target}/${branch}`;
        }
        const r = await exec("env", ["GIT_TERMINAL_PROMPT=0", "git", ...args], { cwd: root, on, timeout: 180000 });
        if (r.code !== 0) {
          let body = (r.stderr || r.stdout).trim().split("\n").slice(-6).join("\n");
          const rejected = op === "push" && /rejected|non-fast-forward|fetch first/i.test(body);
          // Rejected because the branch was rewritten (amend, rebase) after it was pushed: offer a force push.
          if (rejected && upstream && await openForcePush(root, on, branch, upstream)) return;
          if (op === "pull" && /not possible to fast-forward|diverg/i.test(body)) body = `${branch} and ${upstream} have diverged. Drag ${branch} onto ${upstream} to rebase or merge.`;
          if (rejected) body = `${upstream ?? "The remote"} has commits you don't have. Pull (or rebase) first, then push.`;
          notify({ title: `${op[0].toUpperCase()}${op.slice(1)} failed`, body, level: "error", timeout: 15000 });
        } else {
          if (op === "push") invalidateRequests(root, on);
          notify({ title: done, level: "success", timeout: 3000 });
        }
      } catch (e) {
        notify({ title: `${op[0].toUpperCase()}${op.slice(1)} failed`, body: String(e?.message ?? e), level: "error", timeout: 10000 });
      } finally { this.remoteOp = null; this.stamp = null; this.refresh(cx); }
    });
  }

  remoteButton(op, label, count, t) {
    const busy = this.remoteOp === op, idle = !this.remoteOp && this.root;
    return h_flex().id(`git-tree-${op}`).h(24).px(7).gap(4).flex_none().items_center().rounded(6).text_size(11)
      .border_1().border_color(t.border).text_color(idle ? t.foreground : t.dim)
      .when(Boolean(idle), e => e.cursor_pointer().hover(s => s.bg(t.hover)))
      .on_click((_e, cx) => this.remote(op, cx))
      .child(busy ? `${label}…` : label)
      .when(count > 0 && !busy, e => e.child(div().px(4).rounded(4).bg(t.accent + "33").text_color(t.accent).text_size(10).child(String(count))));
  }

  selectedRow() { return this.rows.find(r => r.hash === this.selected) ?? null; }

  unselect(cx) { this.selected = null; this.selectedFile = -1; this.detail = null; this.editing = null; cx.notify(); }

  // Amend works on HEAD (when no operation is stopped) or on any stash row.
  canAmend() {
    if (!this.selected || this.message == null) return false;
    if (this.selectedRow()?.stash) return true;
    return this.selected === this.headHash && !this.op;
  }

  startAmend(cx) {
    if (!this.canAmend()) return;
    this.editStack = this.stashSnapshot;
    this.editing = this.selected; this.amendText.set_value(this.message); this.amendText.focus(); cx.notify();
  }
  cancelAmend(cx) { this.editing = null; this.amendText.blur(); this.focus.focus(); cx.notify(); }

  // `--only` with no paths rewrites the message alone: anything staged stays staged.
  // For a stash row, rewrites its commit object and rebuilds the stash reflog stack.
  saveAmend(cx) {
    const hash = this.editing, msg = this.amendText.value().trim();
    if (!hash || this.amending) return;
    if (!msg) { notify({ title: "The commit message can't be empty", level: "info", timeout: 3000 }); return; }
    if (msg === this.message.trim()) return this.cancelAmend(cx);
    if (this.selectedRow()?.stash) return this.saveStashMessage(hash, msg, cx);
    const { root, on } = this, pushed = this.upstream && this.ahead === 0;
    this.amending = true; cx.notify();
    cx.spawn(async cx => {
      try {
        // HEAD may have moved since the edit began (a commit made in a terminal): don't amend another commit.
        const head = await exec("git", [...READ, "rev-parse", "HEAD"], { cwd: root, on });
        if (head.stdout.trim() !== hash) throw new Error("HEAD moved since you started editing. Select the new HEAD and try again.");
        const r = await exec("env", ["GIT_EDITOR=true", "git", "commit", "--amend", "--only", "--allow-empty", "-m", msg], { cwd: root, on, timeout: 60000 });
        if (r.code !== 0) throw new Error((r.stderr || r.stdout).trim().split("\n").slice(-6).join("\n"));
        const now = (await exec("git", [...READ, "rev-parse", "HEAD"], { cwd: root, on })).stdout.trim();
        notify({ title: "Commit message amended", body: pushed ? `It was already on ${this.upstream}: Push offers a force push (--force-with-lease) to replace it there.` : undefined, level: "success", timeout: pushed ? 8000 : 3000 });
        this.editing = null; this.amendText.blur(); this.focus.focus();
        if (this.selected === hash) { this.selected = null; this.pick(now, cx); }
      } catch (e) {
        notify({ title: "Amend failed", body: String(e?.message ?? e), level: "error", timeout: 10000 });
      } finally { this.amending = false; this.stamp = null; this.refresh(cx); }
    });
  }

  saveStashMessage(hash, msg, cx) {
    const { root, on } = this;
    this.amending = true; cx.notify();
    cx.spawn(async cx => {
      try {
        const newHash = await changeStash({ root, on, hash }, "rename", this.editStack, msg);
        notify({ title: "Stash message updated", level: "success", timeout: 3000 });
        this.editing = null; this.amendText.blur(); this.focus.focus();
        if (this.selected === hash) { this.selected = null; this.pick(newHash, cx); }
      } catch (e) {
        notify({ title: "Update stash failed", body: String(e?.message ?? e), level: "error", timeout: 10000 });
      } finally { this.amending = false; this.stamp = null; this.refresh(cx); }
    });
  }

  // Keyboard: ↑/↓ (j/k) move, Home/End jump, Enter switches like a double-click,
  // m opens the commit menu, / or ⌘F searches, n/N step through matches, Esc clears the selection.
  onKey(e, cx) {
    const rows = this.rows, k = e.keystroke;
    if ((k === "/" || k === "cmd-f") && this.root) { this.openSearch(cx); cx.stop_propagation(); return; }
    if (!rows.length || this.drag) return;
    const at = rows.findIndex(r => r.hash === this.selected);
    const go = (i) => {
      i = Math.max(0, Math.min(rows.length - 1, i));
      this.pick(rows[i].hash, cx);
      this.listScroll.scroll_to_item(i);
    };
    const page = Math.max(1, Math.floor((this.listScroll.viewport_size().height || 300) / Math.ceil((settings().font_size ?? 13) * 1.8)) - 1);
    if (k === "n" && this.query) this.nextHit(1, cx);
    else if (k === "shift-n" && this.query) this.prevHit(cx);
    else if (k === "down" || k === "j") go(at < 0 ? 0 : at + 1);
    else if (k === "up" || k === "k") go(at < 0 ? 0 : at - 1);
    else if (k === "pagedown") go(at + page);
    else if (k === "pageup") go(at - page);
    else if (k === "home") go(0);
    else if (k === "end") go(rows.length - 1);
    else if (k === "enter" && at >= 0) this.switchTo(rows[at], cx);
    else if ((k === "m" || k === "shift-f10") && at >= 0) this.menu(rows[at], null, cx);
    else if (k === "escape" && at >= 0) this.unselect(cx);
    else return;
    cx.stop_propagation();
  }

  pick(hash, cx) {
    if (this.selected === hash) return;
    this.selected = hash; this.selectedFile = -1; this.detail = null; this.files = null; this.message = null; this.editing = null;
    const w = this.rows.find(r => r.hash === hash && r.work);
    if (w) { this.loadWork(w, cx); cx.notify(); return; }
    const { root, on } = this;
    cx.spawn(async cx => {
      const r = await exec("git", [...READ, "show", "--no-patch", "--format=%H%n%an <%ae>%n%ad%n%n%B", hash], { cwd: root, on }).catch(e => ({ code: 1, stderr: String(e) }));
      // Changed files against the first parent (a root commit against nothing), each opening its diff.
      const files = await exec("git", [...READ, "show", "--raw", "--numstat", "-z", "--no-renames", "--diff-merges=first-parent", "--format=", hash], { cwd: root, on }).catch(() => null);
      if (this.selected !== hash) return;
      this.detail = r.code === 0 ? r.stdout.trimEnd() : r.stderr.trim();
      // The message alone, after the hash, author, date and blank line.
      this.message = r.code === 0 ? r.stdout.split("\n").slice(4).join("\n").trimEnd() : null;
      this.files = files?.code === 0 ? parseNumstat(files.stdout) : [];
      cx.notify();
    });
    cx.notify();
  }

  // A WIP row: its changed files against HEAD, untracked ones included, read in that worktree.
  loadWork(r, cx) {
    const { on } = this, hash = r.hash, git = (args) => exec("git", [...READ, ...args], { cwd: r.dir, on }).catch(() => null);
    cx.spawn(async cx => {
      const [st, num] = await Promise.all([
        git(["status", "--porcelain=v1", "-z", "--no-renames", "--untracked-files=all"]),
        git(["diff", "HEAD", "--numstat", "-z", "--no-renames", "--no-ext-diff"]),
      ]);
      if (this.selected !== hash) return;
      const lines = new Map(num?.code === 0 ? parseNumstat(num.stdout).map(f => [f.path, f]) : []);
      this.files = st?.code === 0 ? st.stdout.split("\0").filter(Boolean).map(e => {
        const path = e.slice(3), f = lines.get(path);
        return { path, add: f?.add ?? null, del: f?.del ?? null, added: e.startsWith("A"), conflict: UNMERGED.has(e.slice(0, 2)),
          deleted: e.slice(0, 2).includes("D"), untracked: e.startsWith("??") };
      }) : [];
      if (this.selectedFile >= this.files.length) this.selectedFile = this.files.length ? this.files.length - 1 : -1;
      const base = r.parents[0].slice(0, 7), n = this.files.length;
      const branch = r.hash === "WORKTREE" ? this.branch : r.branch ?? `detached at ${base}`;
      this.detail = `Uncommitted changes · ${n} file${n === 1 ? "" : "s"}\n${tilde(r.dir)}\nOn ${branch}, based on ${base}`;
      cx.notify();
    });
  }

  openDiff(file, index = -1) {
    const r = this.selectedRow();
    const i = index >= 0 ? index : Math.max(0, this.files?.indexOf(file) ?? 0);
    openDiff(r?.work ? r.dir : this.root, this.on, r, file, this.files ?? [file], i);
  }

  onFileKey(e, cx) {
    const files = this.files ?? [], k = e.keystroke;
    if (!files.length) return;
    const go = (i) => {
      i = Math.max(0, Math.min(files.length - 1, i));
      this.selectedFile = i;
      this.filesScroll.scroll_to_item(i);
      cx.notify();
    };
    if (k === "down" || k === "j") go(this.selectedFile < 0 ? 0 : this.selectedFile + 1);
    else if (k === "up" || k === "k") go(this.selectedFile < 0 ? 0 : this.selectedFile - 1);
    else if (k === "home") go(0);
    else if (k === "end") go(files.length - 1);
    else if (k === "enter" && this.selectedFile >= 0 && files[this.selectedFile]) this.openDiff(files[this.selectedFile], this.selectedFile);
    else if (k === "escape") { this.focus.focus(); cx.notify(); }
    else return;
    cx.stop_propagation();
  }

  // Item clicks carry no click count: two on one row within 400 ms are a double-click.
  click(k, cx) {
    const r = this.rows[Number(k)];
    // Virtual list clicks carry only the row key; the matching press supplied the modifiers.
    const comparing = this.comparePress;
    this.comparePress = false;
    if (comparing) {
      this.lastClick = null;
      if (!r || r.work || r.stash) return;
      const base = selectedBase(this.root, this.on);
      if (!base || base.ref === r.hash) return selectBase(this.root, this.on, base ? null : r);
      return compareSelected(this.root, this.on, base, { ref: r.hash, label: r.short });
    }
    if (!r) return;
    if (r.work) return this.openChanges(r.dir);
    const now = Date.now(), double = this.lastClick?.k === k && now - this.lastClick.at < 400;
    this.lastClick = double ? null : { k, at: now };
    if (!double) return this.selected === r.hash ? this.unselect(cx) : this.pick(r.hash, cx);
    // The first click already selected it; keep it selected. A stash has no branch to switch to.
    if (!r.stash) this.switchTo(r, cx);
  }

  // Every worktree has its own staging window; never changes the surrounding layout.
  openChanges(root = this.root) {
    openWorkFiles(root, this.on);
  }

  switchTo(r, cx) {
    if (r.work) return this.openChanges(r.dir);
    const target = switchTarget(r);
    if (!target) {
      const current = r.refs.find(x => x.kind === "local" && x.head);
      notify(current
        ? { title: `Already on ${current.name}`, level: "info", timeout: 3000 }
        : { title: "No branch on this commit", body: "Right-click it and choose Checkout (detached HEAD) to look at it, or Create branch here.", level: "info", timeout: 5000 });
      return;
    }
    if (this.switching) return;
    const { root, on } = this;
    this.switching = target.label; cx.notify();
    cx.spawn(async cx => {
      try {
        const res = await exec("git", ["switch", target.branch], { cwd: root, on, timeout: 60000 });
        if (res.code === 0) notify({ title: `Switched to ${target.branch}`, body: target.label !== target.branch ? `Tracking ${target.label}` : undefined, level: "success", timeout: 3000 });
        else if (!showWorktreeTab(res.stderr || res.stdout, on, target.branch)) notify({ title: `Could not switch to ${target.branch}`, body: (res.stderr || res.stdout).trim().split("\n").slice(0, 8).join("\n"), level: "error", timeout: 15000 });
      } catch (e) {
        notify({ title: `Could not switch to ${target.branch}`, body: String(e?.message ?? e), level: "error" });
      } finally { this.switching = null; this.stamp = null; this.refresh(cx); }
    });
  }

  // Right-click: a menu of actions for that commit, stash or the uncommitted changes.
  menu(r, e, cx) {
    if (!r || !this.root) return;
    if (r.work) { if (this.selected !== r.hash) this.pick(r.hash, cx); return openWorkMenu(r.dir, this.on, r.counts, repoAgent(r.dir, this.on)); }
    if (r.stash) { if (this.selected !== r.hash) this.pick(r.hash, cx); return openStashMenu(this.root, this.on, r); }
    if (this.selected !== r.hash) this.pick(r.hash, cx);
    // Branches to offer deleting: the label right-clicked, else every other local branch here.
    const size = settings().font_size ?? 13, z = settings().zoom ?? 1;
    const under = e?.local_position ? this.labelAt(r, e.local_position.x / z + (this.xScroll.offset().x ?? 0), size) : null;
    const locals = r.refs.filter(x => x.kind === "local" && !x.head);
    // A right-click on another kind of label (remote, tag) offers no local deletes.
    const picked = under?.kind === "local" ? locals.filter(x => x.name === under.name) : under ? [] : locals;
    const deletable = picked.map(x => ({ name: x.name, remote: this.remoteRefs?.has(`origin/${x.name}`) ? "origin" : null }));
    // Remote branches to check out or delete: the label right-clicked, else every one here.
    const remotes = r.refs.filter(x => x.kind === "remote" && !x.name.endsWith("/HEAD"));
    const remotePicked = (under?.kind === "remote" ? remotes.filter(x => x.name === under.name) : under ? [] : remotes).map(x => {
      const slash = x.name.indexOf("/"), remote = x.name.slice(0, slash), name = x.name.slice(slash + 1);
      // A local branch of that name already exists: checking out the remote one would only switch to it.
      return { ref: x.name, remote, name, local: this.localRefs?.has(name) ?? false };
    });
    // Branches this row can filter the graph to: the label right-clicked, else every branch label here.
    const branches = r.refs.filter(x => (x.kind === "local" || x.kind === "remote") && !x.name.endsWith("/HEAD"));
    const selectedBranches = under && branches.includes(under) ? [under] : branches;
    const filterable = selectedBranches.map(x => x.name);
    const targets = menuTargets(this.hosting, under?.kind === "tag" ? [] : selectedBranches);
    for (const target of targets) {
      if (target.local) target.unpublished = !this.remoteRefs.has(`${target.remote}/${target.branch}`);
    }
    // Branches an agent can open a pull or merge request for: the same labels. A remote branch's request goes to
    // its own remote; a local one's to origin, else the first remote. Only remotes on GitHub or GitLab.
    const agent = repoAgent(this.root, this.on), hosts = this.hosting.remotes;
    const fallback = hosts.has("origin") ? "origin" : [...hosts.keys()][0];
    const requests = [];
    if (agent) for (const x of selectedBranches) {
      const slash = x.name.indexOf("/");
      const b = x.kind === "remote" ? { remote: x.name.slice(0, slash), name: x.name.slice(slash + 1) } : { remote: fallback, name: x.name };
      if (hosts.has(b.remote) && !requests.some(o => o.name === b.name)) requests.push({ ...b, host: hosts.get(b.remote).provider });
    }
    // Tags here: the label right-clicked, else every one. They push to origin, else the first remote.
    const tags = r.refs.filter(x => x.kind === "tag" && (!under || under === x))
      .map(x => ({ name: x.name, oid: this.tagObjects.get(x.name), hash: r.hash }));
    const remoteNames = [...new Set([...this.remoteRefs.keys()].map(n => n.slice(0, n.indexOf("/"))))];
    const remote = remoteNames.includes("origin") ? "origin" : remoteNames[0] ?? null;
    // Reset moves the current branch; a detached HEAD has none to name.
    const branch = this.branch?.startsWith("detached") ? null : this.branch;
    openCommitMenu(this.root, this.on, r, {
      compareLabel: under, compareBase: selectedBase(this.root, this.on),
      branch, deletable, filterable, only: this.shownOnly, remotes: remotePicked, tags, remote, agent, requests, targets,
      // Interactive rebase rewrites the current branch after this commit: it needs a branch, an ancestor of HEAD, and no stopped operation.
      rebase: Boolean(branch && !r.head && !this.op && this.isAncestor(r.hash)),
    });
  }

  // Whether commit `hash` is an ancestor of HEAD, as far as the loaded history shows.
  isAncestor(hash) {
    const byHash = new Map(this.rows.map(r => [r.hash, r]));
    const seen = new Set(), stack = [this.headHash];
    while (stack.length) {
      const h = stack.pop();
      if (h === hash) return true;
      if (seen.has(h)) continue;
      seen.add(h);
      for (const p of byHash.get(h)?.parents ?? []) stack.push(p);
    }
    return false;
  }

  // The label at x (script px from the row's left edge), laid out as row() draws them.
  labelAt(row, x, size) {
    let left = this.lanes * LANE_W + 4 + GAP + 7 * size * MONO + GAP;
    // A stash row has its stash@{n} label first.
    if (row.stash) left += LABEL_PAD + columns(row.stash) * LABEL_TEXT * MONO + GAP;
    for (const r of row.refs) {
      const w = labelWidth(r);
      if (x >= left - 3 && x <= left + w + 3) return r;
      left += w + GAP;
    }
    return null;
  }

  // Where a point in the list area lands: the row under it, and the branch label under it if any.
  // `lx`/`ly` are script px against the list area; scroll offsets are too.
  hit(lx, ly, size) {
    const h = Math.ceil(size * 1.8);
    const x = lx + (this.xScroll.offset().x ?? 0);
    const y = ly + (this.listScroll.offset().y ?? 0);
    const index = Math.floor(y / h), row = this.rows[index];
    if (!row) return { index: -1, row: null, ref: null, x: lx, y: ly };
    return { index, row, ref: this.labelAt(row, x, size), x: lx, y: ly };
  }

  // Event positions are window px; layout is script px.
  local(e) { const z = settings().zoom ?? 1; return [e.local_position.x / z, e.local_position.y / z]; }

  // A press on a local branch label may become a drag; a plain click still selects.
  press(e, size, cx) {
    this.comparePress = e.modifiers.platform || e.modifiers.control;
    if (this.comparePress) return;
    if (e.click_count > 1) return;
    const at = this.hit(...this.local(e), size);
    if (at.ref?.kind !== "local") return;
    this.drag = { src: at.ref.name, from: at.index, x0: at.x, y0: at.y, x: at.x, y: at.y, over: -1, moving: false };
    cx.notify();
  }

  // The branch or commit a drop on this row means: a local branch, else a remote one, else the commit.
  dropTarget(row, src) {
    const local = row.refs.find(r => r.kind === "local" && r.name !== src);
    if (local) return { ref: local.name, label: local.name };
    const remote = row.refs.find(r => r.kind === "remote" && !r.name.endsWith("/HEAD"));
    if (remote) return { ref: remote.name, label: remote.name };
    return { ref: row.hash, label: row.short };
  }

  dragMove(e, size, cx) {
    const d = this.drag;
    if (!d) return;
    if (e.pressed_button !== "left") { this.endDrag(); cx.notify(); return; } // Released outside the window.
    [d.x, d.y] = this.local(e);
    if (!d.moving && Math.hypot(d.x - d.x0, d.y - d.y0) < 5) return;
    d.moving = true;
    this.retarget(size);
    // Near the top or bottom edge, keep scrolling while the pointer stays there.
    if (this.edge() && !d.scroller) d.scroller = cx.timer.every(EDGE_TICK, cx => this.edgeScroll(size, cx));
    cx.notify();
  }

  retarget(size) {
    const d = this.drag, at = this.hit(d.x, d.y, size);
    d.over = at.row && !at.row.work && !at.row.stash && at.index !== d.from && this.dropTarget(at.row, d.src).ref !== d.src ? at.index : -1;
  }

  // -1 above, +1 below, 0 inside; with how deep into the edge band the pointer is (0..1).
  edge() {
    const d = this.drag, height = this.listScroll.viewport_size().height;
    if (!d?.moving || !height) return 0;
    if (d.y < EDGE) return -Math.min(1, (EDGE - d.y) / EDGE);
    if (d.y > height - EDGE) return Math.min(1, (d.y - (height - EDGE)) / EDGE);
    return 0;
  }

  // The list scrolls by whole rows: deeper into the band (or past it) moves faster.
  edgeScroll(size, cx) {
    const d = this.drag, dir = this.edge();
    if (!d?.moving || !dir) { d?.scroller?.cancel(); if (d) d.scroller = null; return; }
    const h = Math.ceil(size * 1.8), off = this.listScroll.offset().y ?? 0;
    const first = Math.floor(off / h), shown = Math.floor(this.listScroll.viewport_size().height / h);
    const step = Math.max(1, Math.round(Math.abs(dir) * 3));
    if (dir < 0) { if (first <= 0) return; this.listScroll.scroll_to_item(Math.max(0, first - step), "top"); }
    else {
      const last = first + shown;
      if (last >= this.rows.length - 1) return;
      this.listScroll.scroll_to_item(Math.min(this.rows.length - 1, last + step - 1));
    }
    // The rows moved under a still pointer: re-aim once the scroll has landed.
    cx.timer.after(EDGE_TICK / 2, cx => { if (this.drag === d) { this.retarget(size); cx.notify(); } });
    cx.notify();
  }

  endDrag() { this.drag?.scroller?.cancel(); this.drag = null; }

  dragEnd(cx) {
    const d = this.drag;
    this.endDrag(); cx.notify();
    if (!d?.moving || d.over < 0) return;
    const row = this.rows[d.over];
    if (row) openDropMenu(this.root, this.on, d.src, this.dropTarget(row, d.src));
  }

  // Dots and curves, one stroked path per lane colour. Rows join seamlessly at their edges.
  graph(g, head, t, h, work, stash) {
    // The stash lane (right of every branch) is drawn dashed and muted, whatever its index.
    const sl = this.stashLane ?? -1;
    const LW = LANE_W, x = k => k * LW + LW / 2 + 2, mid = h / 2, color = k => k === sl ? t.muted : t[LANES[k % LANES.length]];
    const pens = new Map();
    // A dashed pen for the line from the uncommitted node down to HEAD, and for stashes.
    const pen = (k, dash) => {
      dash = dash || k === sl;
      const c = color(k), id = `${c}${dash ? "-" : ""}`;
      if (!pens.has(id)) pens.set(id, [c, dash ? PathBuilder.stroke(1.6).dash_array([3, 3]) : PathBuilder.stroke(1.6)]);
      return pens.get(id)[1];
    };
    const curve = (b, x1, y1, x2, y2) => {
      b.move_to(x1, y1);
      if (x1 === x2) b.line_to(x2, y2);
      else b.cubic_bezier_to(x2, y2, x1, (y1 + y2) / 2, x2, (y1 + y2) / 2);
    };
    for (const k of g.through) curve(pen(k, g.dashed?.includes(k)), x(k), 0, x(k), h);
    // A curve between two lanes belongs to the branch side (the outer lane), as in Git Graph.
    for (const k of g.into) curve(pen(Math.max(k, g.col), g.dashed?.includes(k)), x(k), 0, x(g.col), mid);
    for (const j of g.out) curve(pen(Math.max(j, g.col), work), x(g.col), mid, x(j), h);
    const w = globalThis.window, cx = x(g.col), r = head ? 4.5 : 4;
    const circle = b => b.move_to(cx - r, mid).arc_to(r, r, 0, false, true, cx + r, mid).arc_to(r, r, 0, false, true, cx - r, mid).close().build();
    const box = div().w(this.lanes * LANE_W + 4).h(h).flex_none().relative();
    const layers = [...pens.values()].map(([c, b]) => w.paint_path(b.build(), c).absolute().inset_0());
    if (stash) {
      // A stash: a hollow square.
      const s = 3.6, sq = b => b.move_to(cx - s, mid - s).line_to(cx + s, mid - s).line_to(cx + s, mid + s).line_to(cx - s, mid + s).close().build();
      layers.push(w.paint_path(sq(PathBuilder.fill()), t.background).absolute().inset_0());
      layers.push(w.paint_path(sq(PathBuilder.stroke(1.6)), t.muted).absolute().inset_0());
      return box.children(layers);
    }
    if (work) {
      // Uncommitted: a dashed, hollow ring.
      layers.push(w.paint_path(circle(PathBuilder.fill()), t.background).absolute().inset_0());
      layers.push(w.paint_path(circle(PathBuilder.stroke(1.6).dash_array([2.5, 2])), color(g.col)).absolute().inset_0());
      return box.children(layers);
    }
    // HEAD is a hollow ring, every other commit a solid dot.
    layers.push(w.paint_path(circle(PathBuilder.fill()), head ? t.background : color(g.col)).absolute().inset_0());
    if (head) layers.push(w.paint_path(circle(PathBuilder.stroke(2.2)), color(g.col)).absolute().inset_0());
    return box.children(layers);
  }

  ref(ref, t, dragging) {
    const color = ref.kind === "tag" ? t.ansi3 : ref.kind === "remote" ? t.ansi6 : ref.kind === "local" ? t.ansi2 : t.muted;
    return div().flex_none().px(5).rounded(4).border_1().border_color(color).text_color(color).text_size(LABEL_TEXT)
      .when(Boolean(ref.head), e => e.bg(color + "26").font_semibold())
      .when(dragging, e => e.opacity(0.4)).child(labelText(ref));
  }

  row(r, i, t, size) {
    const h = Math.ceil(size * 1.8);
    if (r.work) return this.workRow(r, i, t, h);
    const on = this.selected === r.hash, d = this.drag?.moving ? this.drag : null, over = d?.over === i;
    // While searching, commits that don't match fade; the graph stays whole.
    const faded = Boolean(this.query) && !matches(r, this.query);
    return h_flex().id(`g-${i}`).w_full().h(h).flex_none().pr(8).gap(GAP).items_center().cursor_pointer()
      .when(on && !over, e => e.bg(t.selected)).when(!d, e => e.hover(s => s.bg(t.hover)))
      .when(over, e => e.bg(t.accent + "33").border_1().border_color(t.accent))
      .child(this.graph(r.graph, r.head, t, h, false, Boolean(r.stash)))
      .child(h_flex().flex_1().min_w(0).gap(GAP).items_center().when(faded, e => e.opacity(0.35))
        .child(div().flex_none().text_color(t.dim).child(r.short))
        .when(Boolean(r.stash), e => e.child(div().flex_none().px(5).rounded(4).border_1().border_color(t.muted).text_color(t.muted)
          .text_size(LABEL_TEXT).child(r.stash)))
        .children(r.refs.map(n => this.ref(n, t, d && i === d.from && n.kind === "local" && n.name === d.src)))
        .child(div().flex_1().min_w(0).truncate().when(r.head, e => e.font_semibold()).when(Boolean(r.stash), e => e.italic().text_color(t.muted)).child(r.subject))
        .child(div().flex_none().text_size(11).text_color(t.dim).child(r.stash ? r.when : `${r.author} · ${r.when}`)));
  }

  // "Uncommitted changes" with how many files are added, modified, deleted and in conflict;
  // another worktree's row names its branch (or folder) and shows where it is.
  workRow(r, i, t, h) {
    const { added, modified, deleted, conflicts } = r.counts, other = r.hash !== "WORKTREE";
    const chip = (n, sign, color) => div().flex_none().px(5).rounded(4).bg(color + "22").text_color(color).text_size(LABEL_TEXT).child(`${sign}${n}`);
    return h_flex().id(`g-${i}`).w_full().h(h).flex_none().pr(8).gap(GAP).items_center().cursor_pointer()
      .when(this.selected === r.hash, e => e.bg(t.selected))
      .when(!this.drag?.moving, e => e.hover(s => s.bg(t.hover)))
      .child(this.graph(r.graph, false, t, h, true))
      .when(other, e => e.child(div().flex_none().px(5).rounded(4).border_1().border_color(t.ansi5).text_color(t.ansi5).text_size(LABEL_TEXT)
        .child(`⎇ ${r.branch ?? r.dir.split("/").pop()}`)))
      .child(div().flex_none().italic().text_color(t.muted).child("Uncommitted changes"))
      .when(conflicts > 0, e => e.child(chip(conflicts, "! ", DEL)))
      .when(added > 0, e => e.child(chip(added, "+", ADD)))
      .when(modified > 0, e => e.child(chip(modified, "~", t.ansi3)))
      .when(deleted > 0, e => e.child(chip(deleted, "−", DEL)))
      .child(div().flex_1())
      .when(other, e => e.child(div().flex_none().min_w(0).truncate().text_size(11).text_color(t.dim).child(tilde(r.dir))));
  }

  // A merge, rebase, cherry-pick or revert stopped on conflicts: what's left, and buttons to go on or back out.
  opBanner(t) {
    const op = this.op, n = this.work?.conflicts ?? 0, busy = this.opBusy;
    const name = { merge: "Merge", rebase: "Rebase", "cherry-pick": "Cherry-pick", revert: "Revert" }[op] ?? op;
    const button = (id, label, color, enabled, onClick) => h_flex().id(id).h(24).px(9).flex_none().items_center().rounded(6).text_size(11)
      .border_1().border_color(enabled ? color : t.border).text_color(enabled ? color : t.dim)
      .when(enabled, e => e.cursor_pointer().hover(s => s.bg(color + "22")).on_click((_e, cx) => onClick(cx)))
      .child(busy === id ? `${label}…` : label);
    return h_flex().h(38).flex_none().px(12).gap(8).items_center().border_b(1).border_color(t.border).bg(t.blocked + "18").text_size(12)
      .child(div().flex_none().font_semibold().text_color(t.blocked).child(`${name} in progress`))
      .child(div().flex_1().min_w(0).truncate().text_size(11).text_color(t.muted)
        .child(n ? `${n} conflicted file${n === 1 ? "" : "s"}: resolve, then Continue` : "Conflicts resolved: Continue to finish"))
      .child(button("op-changes", "Open Changes", t.muted, true, () => this.openChanges()))
      // Continue needs every conflict resolved and staged; git says which aren't if any remain.
      .child(button("op-continue", "Continue", ADD, !busy && n === 0, cx => this.runOp("continue", cx)))
      .child(button("op-abort", "Abort", DEL, !busy, cx => this.runOp("abort", cx)));
  }

  runOp(action, cx) {
    if (!this.op || this.opBusy) return;
    const { root, on, op } = this;
    this.opBusy = `op-${action}`; cx.notify();
    cx.spawn(async cx => {
      try {
        // A merge has no --continue before git 2.12, and every --continue would open an editor for the
        // message: GIT_EDITOR=true keeps the message git prepared.
        const args = op === "merge" && action === "continue" ? ["commit", "--no-edit"] : [op, `--${action}`];
        const r = await exec("env", ["GIT_EDITOR=true", "GIT_TERMINAL_PROMPT=0", "git", ...args], { cwd: root, on, timeout: 120000 });
        const out = (r.stderr || r.stdout).trim().split("\n").slice(-6).join("\n");
        if (r.code === 0) notify({ title: action === "abort" ? `${op} aborted` : `${op} continued`, level: "success", timeout: 3000 });
        // A rebase continues into the next commit and may stop on its conflicts: the banner stays.
        else notify({ title: `${op} --${action} failed`, body: out, level: /conflict/i.test(out) ? "warning" : "error", timeout: 15000 });
      } catch (e) {
        notify({ title: `${op} --${action} failed`, body: String(e?.message ?? e), level: "error" });
      } finally { this.opBusy = null; this.stamp = null; this.dirty = true; this.refresh(cx); }
    });
  }

  // Under the header: the search field with its match count, and the branch filter if one is set.
  searchBar(t) {
    const at = this.rows.findIndex(r => r.hash === this.selected), n = this.hits.indexOf(at);
    const count = !this.query ? "" : this.hits.length ? `${n < 0 ? "–" : n + 1}/${this.hits.length}` : "no match";
    return h_flex().h(34).flex_none().px(10).gap(8).items_center().border_b(1).border_color(t.border).text_size(12)
      .when(Boolean(this.shownOnly), e => e.child(h_flex().id("git-tree-only").flex_none().h(22).px(7).gap(5).items_center().rounded(6)
        .bg(t.accent + "22").text_color(t.accent).text_size(11).cursor_pointer().hover(s => s.bg(t.accent + "33"))
        .on_click(() => setShared("git-tree.only", null))
        .child(`only ${shared("git-tree.only")?.recovery ? this.shownOnly.slice(0, 10) : this.shownOnly}`).child(div().text_color(t.muted).child("×"))))
      .when(Boolean(this.searching), e => e
        .child(div().id("git-tree-query").flex_1().min_w(0).h(24).px(8).flex().items_center().rounded(6).border_1().border_color(t.accent)
          // The field keeps its own presses: a press here must not start a drag or move focus to the list.
          .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
          .on_key_down((e, cx) => {
            if (e.key === "escape") { this.closeSearch(cx); cx.stop_propagation(); }
            else if (e.keystroke === "shift-enter") { this.prevHit(cx); cx.stop_propagation(); }
            else if (e.key === "down") { this.nextHit(1, cx); cx.stop_propagation(); }
            else if (e.key === "up") { this.prevHit(cx); cx.stop_propagation(); }
          })
          .child(Input.new(this.search).w_full().h_full().text_size(12).text_color(t.foreground)))
        .child(div().flex_none().text_size(11).text_color(this.query && !this.hits.length ? DEL : t.dim).child(count)))
      .when(!this.searching, e => e.child(div().flex_1()));
  }

  prevHit(cx) {
    if (!this.hits.length) return;
    const at = this.rows.findIndex(r => r.hash === this.selected);
    const i = at < 0 ? this.hits[this.hits.length - 1] : [...this.hits].reverse().find(h => h < at) ?? this.hits[this.hits.length - 1];
    this.pick(this.rows[i].hash, cx);
    this.listScroll.scroll_to_item(i, "center");
  }

  render(cx) {
    if (this.isTrees) return renderTrees(this,cx);
    if (this.isCreate) return renderCreate(this);
    if (this.isBranchActions) return renderBranchActions(this, cx);
    if (this.isTagForm) return renderTagForm(this, cx);
    if (this.isTagDetails) return renderTagDetails(this);
    if (this.isReleaseNotes) return renderReleaseNotes(this);
    if (this.isRecovery) return renderRecovery(this);
    if (this.isManager) return renderManager(this, cx);
    if (this.isMenu) return renderMenu(this, cx);
    if (this.isDiff) return renderDiff(this, cx);
    if (this.isRebase) return renderRebase(this, cx);
    if (this.isForce) return renderForce(this, cx);
    if (this.isWorkFiles) return renderWorkFiles(this, cx);
    if (this.isRequest) return renderRequest(this, cx);
    if (this.isCompare) return renderCompare(this);
    if (this.isFileMenu) return renderFileMenu(this);
    if (this.isHistory) return renderHistory(this);
    if (this.isRestore) return renderRestore(this);
    const tagChange = shared("git-tree.tagsChanged");
    if (tagChange && tagChange.seq !== this.tagSeq && !this.loading && this.matchesJump(tagChange)) {
      this.tagSeq = tagChange.seq; this.stamp = null; this.refresh(cx);
    }
    const changed = shared("git-tree.branchesChanged");
    if (changed && changed.seq !== this.branchSeq && !this.loading && this.matchesJump(changed)) {
      this.branchSeq = changed.seq;
      const only = this.only();
      const removed = changed.deleted?.some(ref => ref === only || ref.slice("refs/heads/".length) === only);
      if (only && (removed || (changed.oldRef && (only === changed.oldRef || only === changed.oldRef.replace(/^refs\/(heads|remotes)\//, ""))))) {
        setShared("git-tree.only", changed.newRef ? { root: this.root, on: this.on, ref: changed.newRef } : null);
      }
      this.stamp = null; this.refresh(cx);
    }
    const jump = shared("git-tree.jump");
    if (jump && jump.seq !== this.jumpSeq && !this.loading && this.matchesJump(jump)) {
      this.jumpSeq = jump.seq;
      cx.timer.after(0, cx => this.jumpTo(jump, cx));
    }
    if (key() !== this.key) this.refresh(cx);
    // The commit menu set or cleared the branch filter: reload with it.
    else if (this.root && !this.loading && this.only() !== this.shownOnly) { this.stamp = null; this.refresh(cx); }
    const df = shared("git-tree.diffFile");
    if (df && df.seq && df.seq !== this.lastDiffSeq) {
      this.lastDiffSeq = df.seq;
      const r = this.selectedRow();
      if (df.hash === this.selected && (df.root === this.root || df.root === r?.dir) && df.index >= 0 && df.index < (this.files?.length ?? 0)) {
        this.selectedFile = df.index;
        this.filesScroll.scroll_to_item(df.index);
      }
    }
    const t = theme(), size = settings().font_size ?? 13, rows = this.rows;
    const base = this.root && selectedBase(this.root, this.on);
    const commits = rows.filter(r => !r.work).length;
    // Narrow panels drop the commit count so the branch name keeps its room.
    const wide = (this.width ?? 0) >= 510;
    return v_flex().id("git-tree").size_full().min_h(0).rounded(10).overflow_hidden().bg(t.background).border_1().border_color(t.border).text_color(t.foreground).text_size(13)
      .on_size_change((s, cx) => { const z = settings().zoom ?? 1; if (Math.round(s.width / z) !== this.width) { this.width = Math.round(s.width / z); cx.notify(); } })
      .when(Boolean(this.split), e => e
        .on_window_mouse_move((ev, cx) => this.splitMove(ev, cx))
        .on_window_mouse_up("left", (_ev, cx) => { this.split = null; cx.notify(); }))
      .child(h_flex().h(42).flex_none().px(14).gap(6).items_center().border_b(1).border_color(t.border)
        .child(div().flex_none().font_semibold().child("Git Tree"))
        .when(Boolean(this.root) && wide, e => e.child(div().flex_none().px(5).py(1).rounded(4).border_1().border_color(t.border).text_size(10).text_color(t.muted).child(`${commits}${this.limited ? "+" : ""} commits`)))
        .child(h_flex().flex_1().min_w(0).justify_end()
          .when(Boolean(this.root), e => e.child(div().id("git-tree-branches").min_w(0).px(5).py(4).rounded(4).cursor_pointer().hover(s => s.bg(t.hover))
            .tooltip("Manage branches").on_click(() => openManager(this.root, this.on)).text_size(11).text_color(this.switching ? t.dim : t.ansi2)
            .truncate().child(this.switching ? `switching to ${this.switching}…` : `${this.branch || "Branches"} ⌄`))))
        .when(Boolean(this.root), e => e
          .child(div().id("git-tree-tags").flex_none().px(5).py(4).rounded(4).text_size(11).text_color(t.ansi3)
            .cursor_pointer().hover(s => s.bg(t.hover)).tooltip("Manage tags").on_click(() => openManager(this.root, this.on, "tags")).child("Tags"))
          .child(div().id("git-tree-trees").flex_none().px(4).py(4).rounded(4).text_size(11).cursor_pointer().hover(s => s.bg(t.hover))
            .tooltip("Worktree Manager").on_click(() => openTrees(this.root,this.on)).child(this.width >= 720 ? "Worktrees" : "WT"))
          .child(h_flex().id("git-tree-recovery").flex_none().items_center().gap(4).px(4).py(4).rounded(4).text_size(11).text_color(t.muted)
            .cursor_pointer().hover(s => s.bg(t.hover)).tooltip("Recovery Center · View reflog").on_click(() => openRecovery(this.root, this.on))
            .child(svg("mods/git-tree/recovery/history.svg").size(14)).when(this.width >= 620, el => el.child("Reflog")))
          .child(this.remoteButton("fetch", "Fetch", 0, t))
          .child(this.remoteButton("pull", "Pull ↓", this.behind, t))
          .child(this.remoteButton("push", "Push ↑", this.ahead, t)))
        .when(Boolean(this.root), e => e.child(div().id("git-tree-search").px(6).py(4).rounded(4).cursor_pointer().hover(s => s.bg(t.hover))
          .on_click((_e, cx) => this.searching ? this.closeSearch(cx) : this.openSearch(cx))
          .child(svg("mods/workspace-chrome/search.svg").size(13).text_color(this.searching ? t.accent : t.muted))))
        .child(div().id("git-tree-reload").px(6).rounded(4).text_size(12).text_color(t.muted).cursor_pointer().hover(s => s.bg(t.hover))
          .on_click((_e, cx) => { invalidateRequests(this.root, this.on); this.stamp = null; this.refresh(cx); }).child(this.loading ? "…" : "↻")))
      .when(Boolean(this.op && this.root), e => e.child(this.opBanner(t)))
      .when(Boolean(this.searching || this.shownOnly), e => e.child(this.searchBar(t)))
      .when(Boolean(base), e => e.child(h_flex().h(28).flex_none().px(12).gap(8).items_center().bg(t.surface).text_size(11)
        .child(div().flex_none().text_color(t.accent).child(`Compare from ${base.label}`))
        .child(div().flex_1().min_w(0).truncate().text_color(t.muted).child(base.subject))
        .child(div().id("git-tree-clear-base").px(6).rounded(4).cursor_pointer().hover(s => s.bg(t.hover))
          .on_click(() => selectBase(this.root, this.on, null)).child("×"))))
      .child(div().id("git-tree-area").flex_1().min_h(0).relative().font_family(settings().font_family ?? "JetBrains Mono").text_size(size)
        .track_focus(this.focus).on_key_down((e, cx) => this.onKey(e, cx))
        .on_mouse_down("left", (e, cx) => { this.focus.focus(); this.press(e, size, cx); })
        .when(Boolean(this.drag), e => e
          .on_window_mouse_move((ev, cx) => this.dragMove(ev, size, cx))
          .on_window_mouse_up("left", (_ev, cx) => this.dragEnd(cx)))
        .when(rows.length > 0, e => e
          .child(div().id("git-tree-x").size_full().overflow_x_scrollbar().track_scroll(this.xScroll)
            .child(div().w_full().min_w(520).h_full().child(v_virtual_list("git-tree-list", rows.length, Math.ceil(size * 1.8), i => String(i),
              range => rows.slice(range.start, range.end).map((r, j) => this.row(r, range.start + j, t, size)))
              .track_scroll(this.listScroll)
              // Rows can't own handlers; the key is the row index.
              .on_item_click((k, cx) => { if (!this.drag?.moving) this.click(k, cx); })
              .on_item_secondary_click((k, e, cx) => this.menu(rows[Number(k)], e, cx))
              .size_full())))
          .child(Scrollbar.vertical("git-tree-list").viewport_from_layout().absolute().inset_0()))
        // The dragged branch follows the pointer.
        .when(Boolean(this.drag?.moving), e => e.child(div().absolute().left(this.drag.x + 12).top(this.drag.y - 10)
          .px(6).py(1).rounded(4).bg(t.ansi2).text_color(t.background).text_size(LABEL_TEXT).font_semibold()
          .child(this.drag.over >= 0 ? `${this.drag.src} → ${this.dropTarget(rows[this.drag.over], this.drag.src).label}` : this.drag.src)))
        .when(!rows.length, e => e.child(div().p(12).text_color(t.dim).child(this.error || (this.loading ? "Loading history…" : "No folder")))))
      // History stops at the limit: a bar under the list loads the next batch.
      .when(Boolean(this.limited && this.root), e => e.child(h_flex().id("git-tree-more").h(26).flex_none().px(14).gap(6).items_center()
        .border_t(1).border_color(t.border).text_size(11).text_color(t.muted).cursor_pointer().hover(s => s.bg(t.hover))
        .on_click((_e, cx) => this.loadMore(cx))
        .child(div().flex_1().child(`Showing the latest ${this.limit ?? LIMIT} commits`))
        .child(div().text_color(this.loading ? t.dim : t.accent).child(this.loading ? "Loading…" : `Load ${LIMIT} more`))))
      // Message and files each scroll within their own cap, so a long message never hides the files.
      // A capped overflow_y_scrollbar() measures its content at the cap and never scrolls, so each area
      // is overflow_y_scroll() with its bar placed over it.
      .when(Boolean(this.selected), e => e.child(v_flex().id("git-tree-detail").flex_none()
        .child(this.splitter("git-tree-split-msg", "msg", t))
        .child(this.editing ? this.amendEditor(t) : div().relative().flex_none()
          .child(this.scrollArea("git-tree-detail-msg", this.paneH("msg"),
            div().p(10).font_family(settings().font_family ?? "JetBrains Mono").text_size(11).text_color(t.muted)
              // A fenced block keeps the message verbatim; its fence outruns any backticks in it.
              .child(TextView.markdown(`git-tree-detail-${this.selected}`, fence(this.detail ?? "Loading…")).selectable(true))))
          .when(this.canAmend(), e => e.child(div().id("git-tree-amend").absolute().top(6).right(12).p(4).rounded(5)
            .bg(t.background).border_1().border_color(t.border).cursor_pointer().hover(s => s.bg(t.hover))
            .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
            .on_click((_e, cx) => this.startAmend(cx))
            .child(svg("mods/workspace-chrome/square-pen.svg").size(13).text_color(t.muted)))))
        .when(Boolean(this.files?.length), e => e
          .child(this.splitter("git-tree-split-files", "files", t))
          .child(div().relative().flex_none().pt(4)
            .track_focus(this.fileFocus)
            .on_mouse_down("left", () => this.fileFocus.focus())
            .on_key_down((e, cx) => this.onFileKey(e, cx))
            .child(this.fileList(t))
            .child(Scrollbar.vertical("git-tree-detail-files").absolute().inset_0())))));
  }

  // Saved max heights of the message and files areas; the graph takes the rest.
  paneH(which) {
    const saved = Number(localStorage.getItem(`git-tree.h.${which}`));
    return saved > 0 ? saved : which === "msg" ? (this.files?.length ? 140 : 300) : 160;
  }

  // A 5px bar on the border; dragging it resizes the areas on either side.
  splitter(id, which, t) {
    const active = this.split?.which === which;
    return div().id(id).h(5).flex_none().relative().cursor_row_resize().hover(s => s.bg(t.hover))
      .on_mouse_down("left", (ev, cx) => {
        cx.stop_propagation();
        const z = settings().zoom ?? 1;
        this.split = { which, y: ev.position.y / z, msg: this.paneH("msg"), files: this.paneH("files"),
          room: Math.max(0, (this.listScroll.viewport_size().height || 0) - MIN_PANE) };
        cx.notify();
      })
      .child(div().absolute().left(0).right(0).top(2).h(1).bg(active ? t.accent : t.border));
  }

  splitMove(ev, cx) {
    const s = this.split;
    if (ev.pressed_button !== "left") { this.split = null; cx.notify(); return; }
    const dy = ev.position.y / (settings().zoom ?? 1) - s.y;
    if (s.which === "msg") {
      // Graph above grows/shrinks; keep it at least MIN_PANE tall.
      const msg = Math.max(MIN_PANE, Math.min(s.msg - dy, s.msg + s.room));
      localStorage.setItem("git-tree.h.msg", String(Math.round(msg)));
    } else {
      // Trade height between message and files.
      const d = Math.max(MIN_PANE - s.msg, Math.min(dy, s.files - MIN_PANE));
      localStorage.setItem("git-tree.h.msg", String(Math.round(s.msg + d)));
      localStorage.setItem("git-tree.h.files", String(Math.round(s.files - d)));
    }
    cx.notify();
  }

  // HEAD's or a stash's message as an editable field; ⌘Enter saves, Esc cancels.
  amendEditor(t) {
    const r = this.selectedRow(), isStash = Boolean(r?.stash);
    const button = (id, label, primary, action) => div().id(id).px(9).py(3).rounded(5).text_size(11).cursor_pointer()
      .when(primary, e => e.bg(this.amending ? t.dim : t.solid).text_color(t.solid_foreground))
      .when(!primary, e => e.border_1().border_color(t.border).text_color(t.foreground).hover(s => s.bg(t.hover)))
      .on_click((_e, cx) => action(cx)).child(label);
    return v_flex().id("git-tree-amend-edit").flex_none().p(10).gap(8)
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_key_down((e, cx) => {
        if (e.key === "escape") { this.cancelAmend(cx); cx.stop_propagation(); }
        else if (e.keystroke === "cmd-enter" || e.keystroke === "ctrl-enter") { this.saveAmend(cx); cx.stop_propagation(); }
      })
      .child(div().text_size(11).text_color(t.muted).child(isStash ? `Edit ${r.stash} (${this.editing.slice(0, 7)}): edit the message` : `Amend ${this.editing.slice(0, 7)}: edit the message`))
      .child(div().rounded(6).border_1().border_color(t.accent).px(8).py(6)
        .child(Textarea.new(this.amendText).w_full().font_family(settings().font_family ?? "JetBrains Mono").text_size(12).text_color(t.foreground)))
      .child(h_flex().gap(6).justify_end()
        .child(div().flex_1().text_size(10.5).text_color(t.dim).child(isStash ? "⌘Enter to save · Esc to cancel" : "⌘Enter to amend · Esc to cancel"))
        .child(button("git-tree-amend-cancel", "Cancel", false, cx => this.cancelAmend(cx)))
        .child(button("git-tree-amend-save", isStash ? (this.amending ? "Saving…" : "Save") : (this.amending ? "Amending…" : "Amend"), true, cx => this.saveAmend(cx))));
  }

  // A vertical scroll area exactly `h` px tall (the user drags it to size).
  scrollArea(id, h, content) {
    return div().relative().flex_none()
      .child(div().id(id).h(h).overflow_y_scroll().child(content))
      .child(Scrollbar.vertical(id).absolute().inset_0());
  }

  matchesJump(jump) {
    return (jump.on ?? null) === (this.on ?? null) &&
      (jump.root === this.root || this.work?.trees?.some(tree => tree.path === jump.root));
  }

  jumpTo(jump, cx) {
    if (this.jumpSeq !== jump.seq || !this.matchesJump(jump)) return;
    const i = this.rows.findIndex(r => r.hash === jump.hash);
    if (i >= 0) {
      this.pick(jump.hash, cx); this.listScroll.scroll_to_item(i, "center"); this.focus.focus(); return;
    }
    // A reflog-only commit may never appear in --all. Show its history directly
    // instead of repeatedly doubling the graph limit looking for a lost tip.
    if (jump.recovery) {
      if (this.shownOnly === jump.hash) return notify({ title: "Commit unavailable", body: jump.hash, level: "warning" });
      setShared("git-tree.only", { root: this.root, on: this.on, ref: jump.hash, recovery: true });
      this.jumpSeq = null; this.refresh(cx); return;
    }
    if (this.shownOnly) setShared("git-tree.only", null);
    else if (this.limited && !this.error) this.limit = (this.limit ?? LIMIT) * 2;
    else return notify({title:"Commit not in graph", body:jump.hash, level:"warning"});
    this.jumpSeq = null; this.refresh(cx);
  }

  // The commit's (or worktree's) files: a click opens that file's diff in a window.
  fileList(t) {
    return v_flex().id("git-tree-detail-files").h(this.paneH("files")).px(6).pb(8).text_size(11.5)
      .overflow_y_scroll().track_scroll(this.filesScroll)
      .children(this.files.map((f, i) => {
        const slash = f.path.lastIndexOf("/");
        return h_flex().id(`gt-file-${i}`).h(24).flex_none().px(6).gap(8).items_center().rounded(6).cursor_pointer()
          .when(i === this.selectedFile, e => e.bg(t.selected))
          .hover(s => s.bg(t.hover))
          .on_mouse_down("right", (_e, cx) => {
            cx.stop_propagation();
            const r = this.selectedRow();
            openFileMenu({ root: r.work ? r.dir : this.root, on: this.on, path: f.path, hash: r.work ? "HEAD" : r.hash,
              mayRename: f.added && this.files.some(file => file.deleted), conflict: f.conflict,
              work: Boolean(r.work), added: f.added, untracked: Boolean(f.untracked), deleted: f.deleted, subject: r.subject });
          })
          .on_click((_e, cx) => { this.selectedFile = i; this.fileFocus.focus(); this.openDiff(f, i); cx.notify(); })
          .child(h_flex().flex_1().min_w(0)
            .child(div().min_w(0).truncate().text_color(t.dim).child(slash < 0 ? "" : f.path.slice(0, slash + 1)))
            .child(div().flex_none().max_w(280).truncate().text_color(t.foreground).child(f.path.slice(slash + 1))))
          .child(f.untracked ? div().flex_none().text_color(ADD).child("untracked")
            : f.add == null ? div().flex_none().text_color(t.dim).child("binary")
            : h_flex().flex_none().gap(6).child(div().text_color(ADD).child(`+${f.add}`)).child(div().text_color(DEL).child(`−${f.del}`)));
      }));
  }
}
