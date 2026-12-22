import { exec } from "herdr";
import { changed } from "../graph/layout.js";

import { gitResult } from "./client.js";

// Continuing or skipping also runs the rest of a batch. Herdr allows ten minutes at most.
export const BATCH_TIMEOUT = 600000;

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
// A batch can also stop between two commits, where only the sequencer is left.
const OP_SCRIPT = `g=$(git rev-parse --absolute-git-dir) || exit 1
s=$g/sequencer
if [ -d "$g/rebase-merge" ] || [ -d "$g/rebase-apply" ]; then echo rebase
elif [ -f "$g/MERGE_HEAD" ]; then echo merge
elif [ -f "$g/CHERRY_PICK_HEAD" ]; then
  echo cherry-pick
  git rev-parse --verify CHERRY_PICK_HEAD || exit 1
  git rev-parse --verify HEAD || exit 1
  git rev-parse --symbolic-full-name HEAD || exit 1
  for file in todo opts head abort-safety; do
    if [ -f "$s/$file" ]; then
      echo "$file"
      git hash-object --no-filters -- "$s/$file" || exit 1
    fi
  done
elif [ -f "$g/REVERT_HEAD" ]; then echo revert
elif [ -f "$s/todo" ]; then
  read -r verb rest < "$s/todo"
  if [ "$verb" = pick ]; then echo cherry-pick; elif [ "$verb" = revert ]; then echo revert; fi
fi`;
const SEQUENCE = `
if [ -f "$s/todo" ] && [ -f "$s/head" ]; then
  start=$(cat "$s/head"); marker=
  if [ -f "$g/CHERRY_PICK_HEAD" ] || [ -f "$g/REVERT_HEAD" ]; then marker=1; fi
  printf 'sequence,%s,%s,%s,%s,%s,%s\\n' "$start" "$(cat "$s/abort-safety")" "$(git rev-parse --verify HEAD)" \\
    "$(git rev-list --count "$start..HEAD")" "$(grep -c . "$s/todo")" "$marker"
fi`;

/**
 * Where a batch of picks or reverts stopped:
 * - "applying": Git left a marker for this commit. Continue or skip it as usual.
 * - "committed": HEAD moved since. Git goes on with the rest but no longer rewinds.
 * - "blocked": this commit was not made, and `--continue` would silently leave it out.
 */
function sequence(line) {
  const [, start, safety, head, done, todo, marker] = line.split(",");
  const moved = safety !== head, stage = marker ? "applying" : moved ? "committed" : "blocked";
  return { start, head, done: Number(done), left: Number(todo) - (stage === "committed" ? 1 : 0), moved, stage };
}

async function pendingOp(root, on) {
  const r = await exec("sh", ["-c", OP_SCRIPT + SEQUENCE], { cwd: root, on });
  if (r.code !== 0) return null;
  const lines = r.stdout.trimEnd().split("\n"), last = lines.at(-1).startsWith("sequence,") ? lines.pop() : null;
  const [op, oid] = lines;
  const batch = last && (op === "cherry-pick" || op === "revert") ? sequence(last) : null;
  return op ? { op, oid, snapshot: lines.join("\n"), sequence: batch } : null;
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
  return exec("sh", ["-c", SKIP_SCRIPT, "skip-empty-pick", pick.snapshot], { cwd: root, on, timeout: BATCH_TIMEOUT });
}

// One working tree's counts and any stopped operation.
export async function treeWork(root, on) {
  const [counts, pending] = await Promise.all([workCounts(root, on).catch(() => null), pendingOp(root, on).catch(() => null)]);
  if (!counts) return null;
  const { op = null, oid, sequence = null } = pending ?? {};
  // Only a pick that Git marked has an ID to skip.
  const emptyPick = op === "cherry-pick" && oid && !counts.conflicts && !counts.staged && !counts.unstaged ? pending : null;
  return { ...counts, op, emptyPick, sequence };
}

// The above and the other worktrees, compared between polls as one value.
export async function workState(root, on) {
  const [work, trees] = await Promise.all([treeWork(root, on), otherTrees(root, on).catch(() => [])]);
  return work && { ...work, trees };
}
