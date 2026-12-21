import { exec } from "herdr";
import { changed } from "../graph/layout.js";

import { gitResult } from "./client.js";

// Uncommitted files by kind, from `git status --porcelain -z`: added (new or untracked), deleted,
// modified, and unmerged (a conflict left by a merge, rebase, cherry-pick or revert).
export const UNMERGED = new Set(["DD", "AU", "UD", "UA", "DU", "AA", "UU"]);
async function workCounts(root, on) {
  const r = await gitResult(exec, { root, on }, ["status", "--porcelain=v1", "-z", "--no-renames", "--untracked-files=all"]);
  if (r.code !== 0) return null;
  const c = { added: 0, modified: 0, deleted: 0, conflicts: 0, staged: false, unstaged: false };
  for (const e of r.stdout.split("\0")) {
    if (!e) continue;
    const xy = e.slice(0, 2);
    if (UNMERGED.has(xy)) { c.conflicts++; continue; }
    if (xy === "??" || xy.includes("A")) c.added++;
    else if (xy.includes("D")) c.deleted++;
    else c.modified++;
    if (xy !== "??") {
      if (xy[0] !== " ") c.staged = true;
      if (xy[1] !== " ") c.unstaged = true;
    }
  }
  return c;
}

// The repo's other worktrees (`git worktree list`) that have uncommitted changes: folder, HEAD, branch, counts.
// They aren't watched: they're recounted with the current one's slow fallback.
async function otherTrees(root, on) {
  const r = await gitResult(exec, { root, on }, ["worktree", "list", "--porcelain"]);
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
    const top = await gitResult(exec, { root: t.worktree, on }, ["rev-parse", "--show-toplevel"]).catch(() => null);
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

// A skip resumes the sequencer. Bind it to the current pick, destination and remaining sequence.
// Keep this in the marker probe so a remote repo still costs one round trip.
const OP_SCRIPT = `g=$(git rev-parse --absolute-git-dir) || exit 1
if [ -d "$g/rebase-merge" ] || [ -d "$g/rebase-apply" ]; then echo rebase
elif [ -f "$g/MERGE_HEAD" ]; then echo merge
elif [ -f "$g/CHERRY_PICK_HEAD" ]; then
  echo cherry-pick
  git rev-parse --verify CHERRY_PICK_HEAD || exit 1
  git rev-parse --verify HEAD || exit 1
  git rev-parse --symbolic-full-name HEAD || exit 1
  for file in todo opts head abort-safety; do
    if [ -f "$g/sequencer/$file" ]; then
      echo "$file"
      git hash-object --no-filters -- "$g/sequencer/$file" || exit 1
    fi
  done
elif [ -f "$g/REVERT_HEAD" ]; then echo revert; fi`;
async function pendingOp(root, on) {
  const r = await exec("sh", ["-c", OP_SCRIPT], { cwd: root, on });
  if (r.code !== 0) return null;
  const snapshot = r.stdout.trimEnd();
  const [op, oid] = snapshot.split("\n", 2);
  return op ? { op, oid, snapshot } : null;
}

const SKIP_SCRIPT = `changed() { echo "Cherry-pick or tracked files changed. Review before skipping." >&2; exit 1; }
status=$(git --no-optional-locks -c core.fsmonitor=false status --porcelain=v1 --untracked-files=no --ignore-submodules=none) || exit 1
[ -z "$status" ] || changed
actual=$(
${OP_SCRIPT}
) || exit 1
[ "$actual" = "$1" ] || changed
GIT_EDITOR=true GIT_TERMINAL_PROMPT=0 exec git cherry-pick --skip`;

export function skipEmptyPick(root, on, pick) {
  return exec("sh", ["-c", SKIP_SCRIPT, "skip-empty-pick", pick.snapshot], { cwd: root, on, timeout: 120000 });
}

// The working tree's counts, any stopped operation and the other worktrees, compared between polls as one value.
export async function workState(root, on) {
  const [counts, pending, trees] = await Promise.all([workCounts(root, on).catch(() => null), pendingOp(root, on).catch(() => null), otherTrees(root, on).catch(() => [])]);
  if (!counts) return null;
  const op = pending?.op ?? null;
  const emptyPick = op === "cherry-pick" && !counts.conflicts && !counts.staged && !counts.unstaged ? pending : null;
  return { ...counts, op, emptyPick, trees };
}
