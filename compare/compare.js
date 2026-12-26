import { InputState, VirtualListScrollHandle } from "gpui-base";
import { checking, closeOverlay, exec, notify, openOverlay, props, setShared, shared } from "herdr";
import { repoAgent, sendAgentPrompt } from "../ai/ai-commit.js";
import { initDiffBody, clearDiffBody, loadComparisonFile, closeDiff } from "../diff/diff.js";
import { compareRevisions, diffArgs, listRevisions } from "./compare-git.js";
import { revealFile } from "../diff/diff-tree.js";
import { FileTree } from "../diff/diff-tree-model.js";
export { renderCompare } from "./compare-view.js";

const HEAD = { ref: "HEAD", label: "HEAD" };
const WORK = { ref: null, label: "Working Tree" };
const namespaces = { local: "heads", remote: "remotes", tag: "tags" };

// A graph selection pins the commit, not a branch that might move before the second click.
export function selectedBase(root, on) {
  const base = shared("git-tree.compareBase");
  return base?.root === root && base.on === (on ?? null) ? base : null;
}

export function selectBase(root, on, row) {
  setShared("git-tree.compareBase", row ? { root, on: on ?? null, ref: row.hash, label: row.short, subject: row.subject } : null);
}

export function openComparison(root, on, left, right, pickRight = false) {
  openOverlay({ mod: "git-tree", kind: "window", key: "git-tree-compare", width: 1020, height: 680,
    props: { compare: true, root, on, left, right, pickRight, agent: repoAgent(root, on) } });
}

export function compareSelected(root, on, base, right) {
  openComparison(root, on, { ref: base.ref, label: base.label }, right);
  selectBase(root, on, null);
}

export function chooseCompare(p, action) {
  const { root, on, compareBase, compareLabel: label } = p;
  const ns = namespaces[label?.kind];
  const current = ns ? { ref: `refs/${ns}/${label.name}`, label: label.kind === "tag" ? `tag: ${label.name}` : label.name }
    : { ref: p.hash, label: p.short };
  if (action === "select") selectBase(root, on, compareBase?.ref === p.hash ? null : p);
  else if (action === "selected") compareSelected(root, on, compareBase, current);
  else openComparison(root, on, current, action === "work" ? WORK : HEAD, action === "pickBranch");
  closeOverlay(p.overlay);
}

export function initCompare(v, cx) {
  const p = props();
  initDiffBody(v);
  v.left = p.left; v.right = p.right; v.mode = p.mode ?? "direct"; v.agent = p.agent;
  v.handle = cx.focus_handle(); v.handle.focus();
  v.fileScroll = VirtualListScrollHandle.new();
  v.compareTree = false;
  v.refScroll = VirtualListScrollHandle.new();
  v.search = InputState.new({ placeholder: "Search local branches, remote branches and tags" });
  v.search.on("change", (_e, cx) => filter(v, cx));
  v.search.on("submit", (_e, cx) => {
    if (v.picker?.visible.length === 1) chooseRevision(v, v.picker.visible[0], cx);
  });
  v.action = (name, cx, item) => action(v, name, cx, item);
  v.generation = 0;
  if (checking()) return;
  if (p.pickRight) pickRevision(v, "right", cx);
  else reload(v, cx);
}

export function closeCompare(v) {
  ++v.generation;
  v.picker = null;
  v.search.release();
  v.fileScroll.release(); v.refScroll.release();
  return closeDiff(v);
}

function loadFile(v, index, cx) {
  const s = v.snapshot, file = s.files[index];
  v.index = index;
  if (!v.compareTree) revealFile(v.fileScroll, index);
  loadComparisonFile(v, s, file, diffArgs(s, file), cx);
}

function reload(v, cx) {
  const generation = ++v.generation, { root, on } = props();
  const { left, right, mode } = v;
  const path = v.snapshot?.files[v.index]?.path;
  v.snapshot = null; v.error = null; v.compareTreeModel = null;
  clearDiffBody(v);
  cx.notify();
  cx.spawn(async cx => {
    try {
      const snapshot = await compareRevisions(exec, { root, on, left, right, mode });
      if (generation !== v.generation) return;
      v.snapshot = snapshot;
      // In a stash comparison, a chosen branch is an endpoint, not a
      // subscription. Swapping or refreshing must not move either commit.
      if (snapshot.exact) {
        if (left.ref !== snapshot.leftSha) v.left = { ...left, ref: snapshot.leftSha };
        if (right.ref !== snapshot.rightSha) v.right = { ...right, ref: snapshot.rightSha };
      }
      if (snapshot.files.length) {
        if (v.compareTree) v.compareTreeModel = new FileTree(snapshot.files);
        const i = path ? snapshot.files.findIndex(f => f.path === path) : -1;
        loadFile(v, Math.max(0, i), cx);
      }
    } catch (e) {
      if (generation !== v.generation) return;
      v.error = e.message ?? String(e);
    }
    cx.notify();
  });
}

function filter(v, cx) {
  const p = v.picker;
  if (!p) return;
  const q = v.search.value().trim().toLowerCase();
  p.visible = q ? p.options.filter(o => o.label.toLowerCase().includes(q)) : p.options;
  v.refScroll.scroll_to_item(0, "top");
  cx.notify();
}

function pickRevision(v, side, cx) {
  const { left, right, root, on } = props();
  const p = v.picker = { side, visible: [], options: [], loading: true };
  v.search.set_value(""); v.search.focus(); cx.notify();
  cx.spawn(async cx => {
    try {
      const refs = await listRevisions(exec, { root, on });
      if (v.picker !== p) return;
      const commits = [left, right].filter(o => o.ref && !o.ref.startsWith("refs/") && o.ref !== "HEAD");
      p.options = [HEAD, ...commits, ...refs];
      if (v[side === "left" ? "right" : "left"].ref) p.options.push(WORK);
    } catch (e) {
      if (v.picker !== p) return;
      p.error = e.message ?? String(e);
    }
    p.loading = false;
    filter(v, cx);
  });
}

function chooseRevision(v, item, cx) {
  v[v.picker.side] = item;
  if (!item.ref || item.sparse) v.mode = "direct";
  v.picker = null; v.handle.focus();
  reload(v, cx);
}

function review(v, cx) {
  const { from, to, exact } = v.snapshot, { root } = props();
  const range = from && to ? `${from} ${to}` : from ?? `-R ${to}`;
  const git = exact ? "git --no-replace-objects" : "git";
  const prompt = `Review the changes in the repository at ${JSON.stringify(root)} using ${git} diff --no-ext-diff --no-textconv ${range} --. ` +
    (from && to ? "Use these exact committed versions, not HEAD or local changes. " :
      `Include staged, unstaged and non-ignored untracked files in the live working tree on the ${from ? "right" : "left"}. `) +
    "Report actionable regressions with file and line references and any missing test coverage. Read only: do not modify files, commit, push or post comments.";
  v.sending = true; cx.notify();
  cx.spawn(async cx => {
    try {
      await sendAgentPrompt(v.agent, prompt);
      notify({ title: `Review sent to ${v.agent.name}`, level: "success" });
    } catch (e) {
      notify({ title: "Could not send review", body: e.message ?? String(e), level: "error" });
    } finally { v.sending = false; cx.notify(); }
  });
}

function action(v, name, cx, item) {
  switch (name) {
    case "close":
      if (!v.picker || !v.generation) return closeOverlay(props().overlay);
      v.picker = null; v.handle.focus(); cx.notify(); return;
    case "left": case "right": return pickRevision(v, name, cx);
    case "choose": return chooseRevision(v, item, cx);
    case "swap": [v.left, v.right] = [v.right, v.left]; break;
    case "merge": case "direct": v.mode = name; break;
    case "refresh": break;
    case "review": return review(v, cx);
    case "flat": case "tree":
      if (!v.snapshot?.files.length) return;
      v.compareTree = name === "tree";
      if (v.compareTree) v.compareTreeModel ??= new FileTree(v.snapshot.files);
      revealFile(v.fileScroll, v.compareTree ? v.compareTreeModel.select(v.index) : v.index);
      cx.notify(); return;
    case "file":
      if (!v.snapshot?.files[item] || item === v.index) return;
      loadFile(v, item, cx); cx.notify(); return;
  }
  reload(v, cx);
}
