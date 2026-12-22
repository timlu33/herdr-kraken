import { exec } from "herdr";
import { BATCH_TIMEOUT } from "../git/worktree.js";

const REFUSED = 64;
// The review stays valid only for the same branch, commit and clean files. Git itself
// starts a batch over unrelated edits, and picks a single merge into a stopped batch.
const RESTORE = `fail() { echo "$1" >&2; exit ${REFUSED}; }
ref=$1 head=$2; shift 2
g=$(git rev-parse --absolute-git-dir) || fail "Cannot read this worktree."
for marker in rebase-merge rebase-apply MERGE_HEAD CHERRY_PICK_HEAD REVERT_HEAD BISECT_START sequencer; do
  [ ! -e "$g/$marker" ] || fail "Finish the Git operation in this worktree first."
done
[ "$(git symbolic-ref --quiet HEAD)" = "$ref" ] && [ "$(git rev-parse --verify HEAD)" = "$head" ] ||
  fail "The branch changed after the review. Refresh and review again."
status=$(git --no-optional-locks -c core.fsmonitor=false status --porcelain=v1 --untracked-files=no --ignore-submodules=none) ||
  fail "Cannot read the state of the files."
[ -z "$status" ] || fail "Commit or stash the changed files in this worktree first."
GIT_EDITOR=true GIT_TERMINAL_PROMPT=0 exec git cherry-pick -x -m 1 "$@"`;

/** Merges that a line lacks. One that needs review may already be there. */
export const canRestore = m => m.state === "excluded" || m.state === "absent";
/** What the trunk ships and nobody holds. */
export const suggested = m => canRestore(m) && m.landed && !m.holds.length;

/** Why merges cannot be restored on this line now, or null. `checkout` means a worktree would help. */
export function restoreBlock({ trunk, line }, tree, work) {
  const block = (reason, checkout = false) => ({ reason, checkout });
  if (line.ref === trunk.ref || trunk.ref.replace(/^refs\/remotes\/[^/]+\//, "refs/heads/") === line.ref) return block("To restore merges, choose a release branch as the line");
  if (!line.ref.startsWith("refs/heads/")) return block("To restore merges, choose a local branch as the line");
  if (!tree) return block(`To restore merges, check out ${line.name} in a worktree`, true);
  if (!work) return block(`Cannot read the state of ${tree.path}`);
  if (work.op) return block(`Finish the ${work.op} first`);
  if (work.conflicts || work.staged || work.unstaged) return block(`Commit or stash the changes in ${tree.path} first`);
  return null;
}

/**
 * Cherry-pick merges, oldest first, onto the reviewed commit of a branch. Throws when nothing
 * was written. Otherwise read the branch again: an exit code does not say what it ships.
 */
export async function restoreMerges(on, { path, ref, head }, merges) {
  let result;
  try {
    result = await exec("sh", ["-c", RESTORE, "git-tree-restore", ref, head, ...merges.map(m => m.hash)], { cwd: path, on, timeout: BATCH_TIMEOUT });
  } catch (e) {
    return { unknown: true, output: String(e?.message ?? e) };
  }
  const output = (result.stderr || result.stdout).split("\n").filter(l => l && !l.startsWith("hint:")).slice(-6).join("\n");
  if (result.code === REFUSED) throw new Error(output);
  return { done: result.code === 0, output };
}
