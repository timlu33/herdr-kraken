import { exec } from "herdr";
import { readBranches } from "./branch-git.js";

export const DEFAULT_RULES = "main master develop release/* hotfix/*";

export function cleanupRows(state, favorites, rules) {
  const patterns = rules.split(/[\s,]+/).filter(Boolean);
  return state.rows.filter(r => !r.remote && r.ref.startsWith("refs/heads/")).map(row => {
    const protectedName = patterns.some(p => p.endsWith("*") ? row.name.startsWith(p.slice(0,-1)) : row.name === p);
    const reason = row.name === state.current ? "Current" : row.ref === state.base ? "Merge target" :
      row.worktree ? "In worktree" : row.isDefault ? "Default" : favorites.has(row.ref) ? "Favorite" :
      protectedName ? "Protected" : !row.merged ? "Unmerged" : null;
    return { row, reason };
  });
}

// Recheck the reviewed tips immediately before each deletion. Keep Git's own
// worktree and upstream/HEAD checks, including refusal of an unsafe -d.
const REMOVE = `set -eu
export LC_ALL=C GIT_NO_REPLACE_OBJECTS=1
base=$1 expected=$2 current=$3
shift 3
while (( $# )); do
  ref=$1 tip=$2
  shift 2
  [[ $(git symbolic-ref -q HEAD) = "$current" ]] || exit 31
  [[ $(git show-ref --verify --hash -- "$base") = "$expected" && $(git show-ref --verify --hash -- "$ref") = "$tip" ]] || exit 31
  git merge-base --is-ancestor "$tip" "$expected" || exit 31
  git branch -d -- "\${ref#refs/heads/}" >/dev/null || exit 32
  printf '%s\\n' "$ref"
done`;

export async function deleteMerged(ctx, state, selected, preferences) {
  const base = state.rows.find(r => r.ref === state.base);
  const changed = "Branch, worktree or merge target changed. Refresh and review again.";
  if (!base || !selected.length || new Set(selected.map(r => r.ref)).size !== selected.length) throw new Error(changed);
  const fresh = await readBranches(ctx, state.base);
  const prefs = preferences();
  if (fresh.common !== state.common || fresh.base !== state.base || fresh.current !== state.current ||
      !fresh.rows.some(r => r.ref === base.ref && r.hash === base.hash)) throw new Error(changed);
  const eligible = new Map();
  const current = state.current ? `refs/heads/${state.current}` : "";
  for (const {row,reason} of cleanupRows(fresh, new Set(prefs.favorites), prefs.cleanupRules ?? DEFAULT_RULES)) {
    if (!reason) eligible.set(row.ref,row.hash);
  }
  if (selected.some(r => !r.hash || eligible.get(r.ref) !== r.hash)) throw new Error(changed);
  const deleted = [];
  for (let i = 0; i < selected.length; i += 100) {
    const args = selected.slice(i,i+100).flatMap(r => [r.ref,r.hash]);
    let result;
    try {
      result = await exec("bash", ["-c", REMOVE, "git-tree-cleanup", base.ref, base.hash, current, ...args],
        { cwd:ctx.root, on:ctx.on, timeout:120000 });
    } catch (e) {
      return { deleted, error:`Outcome uncertain. Refresh before retrying. ${e.message}` };
    }
    deleted.push(...result.stdout.split("\n").filter(Boolean));
    if (result.code !== 0) return { deleted, error:result.code === 31 ? changed :
      `Git refused ${selected[deleted.length]?.name}: ${result.stderr.trim().split("\n").find(s => s.startsWith("error:")) || "check HEAD, upstream and worktrees"}` };
  }
  return { deleted };
}
