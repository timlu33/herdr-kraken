import { exec } from "herdr";
import { changed } from "../graph/layout.js";

// Reads write nothing under .git, so polling never wakes a watcher.
export const READ = ["--no-optional-locks", "-c", "core.fsmonitor=false", "-c", "color.ui=never"];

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
export async function workState(root, on) {
  const [counts, op, trees] = await Promise.all([workCounts(root, on).catch(() => null), pendingOp(root, on).catch(() => null), otherTrees(root, on).catch(() => [])]);
  return counts ? { ...counts, op, trees } : null;
}
