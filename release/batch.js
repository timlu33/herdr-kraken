import { exec } from "herdr";
import { BATCH_TIMEOUT } from "../git/worktree.js";

const REFUSED = 64;
// The review stays valid only for the same branch, commit and clean files. Git itself
// starts a batch over unrelated edits, and can apply a single merge during a stopped batch.
const BATCH = `fail() { echo "$1" >&2; exit ${REFUSED}; }
ref=$1 head=$2; shift 2
g=$(git rev-parse --absolute-git-dir) || fail "Cannot read this worktree."
for marker in rebase-merge rebase-apply MERGE_HEAD CHERRY_PICK_HEAD REVERT_HEAD BISECT_START sequencer; do
  [ ! -e "$g/$marker" ] || fail "Finish the Git operation in this worktree first."
done
[ "$(git symbolic-ref --quiet HEAD)" = "$ref" ] && [ "$(git rev-parse --verify HEAD)" = "$head" ] ||
  fail "The branch changed after the review. Refresh and review again."
status=$(git --no-replace-objects --no-optional-locks -c core.fsmonitor=false status --porcelain=v1 --untracked-files=no --ignore-submodules=none) ||
  fail "Cannot read the state of the files."
[ -z "$status" ] || fail "Commit or stash the changed files in this worktree first."
GIT_EDITOR=true GIT_TERMINAL_PROMPT=0 exec git --no-replace-objects "$@"`;

/** Merges that a line lacks. One that needs review may already be there. */
export const canRestore = m => m.state === "excluded" || m.state === "absent";
/** What the trunk ships and nobody holds. */
export const suggested = m => canRestore(m) && m.landed && !m.holds.length;

const ships = state => state === "included" || state === "restored";
/** Only undo changes that the line ships. */
export const canExclude = m => ships(m.state);
/** A previous shipment or an uncertain record needs a manual decision. */
export const suggestedExclude = m => canExclude(m) && m.holds.length > 0 && !ships(m.was) && m.was !== "review";

/** Why a batch cannot run on this line now, or null. `checkout` means a worktree would help. */
export function batchBlock({ trunk, line }, tree, work) {
  const block = (reason, checkout = false) => ({ reason, checkout });
  if (line.ref === trunk.ref || trunk.ref.replace(/^refs\/remotes\/[^/]+\//, "refs/heads/") === line.ref) return block("To run a batch, choose a release branch as the line");
  if (!line.ref.startsWith("refs/heads/")) return block("To run a batch, choose a local branch as the line");
  if (!tree) return block(`To run a batch, check out ${line.name} in a worktree`, true);
  if (!work) return block(`Cannot read the state of ${tree.path}`);
  if (work.op) return block(`Finish the ${work.op} first`);
  if (work.conflicts || work.staged || work.unstaged) return block(`Commit or stash the changes in ${tree.path} first`);
  return null;
}

/** Cherry-pick original merges, oldest first. */
export const restoreMerges = (on, target, merges) => runBatch(on, target, merges, ["cherry-pick", "-x", "-m", "1"]);

/** Revert original merges, newest first, even when previously restored. */
export const excludeMerges = (on, target, merges) => runBatch(on, target, merges, ["-c", "revert.reference=false", "revert", "--no-edit", "-m", "1"]);

/** Throws on refusal. Otherwise read the branch again: an exit code does not say what it ships. */
async function runBatch(on, { path, ref, head }, merges, command) {
  let result;
  try {
    result = await exec("sh", ["-c", BATCH, "git-tree-batch", ref, head, ...command, ...merges.map(m => m.hash)], { cwd: path, on, timeout: BATCH_TIMEOUT });
  } catch (e) {
    return { unknown: true, output: String(e?.message ?? e) };
  }
  const output = (result.stderr || result.stdout).split("\n").filter(l => l && !l.startsWith("hint:")).slice(-6).join("\n");
  if (result.code === REFUSED) throw new Error(output);
  return { done: result.code === 0, output };
}
