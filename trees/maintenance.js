import { exec } from "herdr";
import { listTrees, treeStatus } from "./data.js";

async function run({ root, on }, command, args) {
  const result = await exec(command, args, { cwd: root, on, timeout: 60000 });
  if (result.code !== 0) throw new Error(result.stderr.trim() || `Worktree operation failed (exit ${result.code}). Refresh before retrying.`);
}

async function registrations(ctx) {
  const rows = new Map();
  for (const row of await listTrees(ctx)) {
    if (rows.has(row.path)) throw new Error(`Duplicate worktree path: ${row.path}. Repair the registrations first.`);
    rows.set(row.path, row);
  }
  return rows;
}

const identity = ["head", "ref", "main", "current", "bare", "detached", "locked", "lockReason", "prunable", "pruneReason"];
function checked(rows, reviewed) {
  const row = rows.get(reviewed.path);
  if (!row || identity.some(key => row[key] !== reviewed[key])) {
    throw new Error(`Worktree changed: ${reviewed.path}. Refresh and review again.`);
  }
  if (row.main || row.bare) throw new Error("Select a linked worktree, not the main repository.");
  if (!row.path.startsWith("/") || row.path.includes("\uFFFD") || /\/(?:\.|\.\.)?(?:\/|$)/.test(row.path)) {
    throw new Error("Cannot safely identify this worktree path. Check git worktree list.");
  }
  return row;
}

export async function lockTree(ctx, row, reason = "") {
  const fresh = checked(await registrations(ctx), row);
  if (fresh.locked) throw new Error("This worktree is already locked.");
  if (reason.includes("\0")) throw new Error("Remove the NUL character from the lock reason.");
  await run(ctx, "git", ["worktree", "lock", ...(reason ? ["--reason", reason] : []), "--", fresh.path]);
}

export async function unlockTree(ctx, row) {
  const fresh = checked(await registrations(ctx), row);
  if (!fresh.locked) throw new Error("This worktree is not locked. Refresh the list.");
  await run(ctx, "git", ["worktree", "unlock", "--", fresh.path]);
}

// Never run repository-wide prune: it can also delete broken or duplicate
// registrations absent from the preview. Git accepts an exact missing path
// for worktree remove. Check every reviewed index before removing any of them.
const REMOVE = `set -eu -o pipefail
export LC_ALL=C GIT_NO_LAZY_FETCH=1 GIT_ALLOW_PROTOCOL= GIT_NO_REPLACE_OBJECTS=1
mode=$1; shift
common=$(git rev-parse --path-format=absolute --git-common-dir)
current=$(git rev-parse --absolute-git-dir)
fail() { printf '%s: %s\\n' "$path" "$1" >&2; exit 1; }
missing() {
  [[ ! -e $path && ! -L $path ]] || fail 'The directory still exists. Inspect it and repair the worktree instead.'
  parent=\${path%/*}
  while [[ -n $parent && ! -e $parent && ! -L $parent ]]; do parent=\${parent%/*}; done
  [[ -x \${parent:-/} && -d \${parent:-/} ]] || fail 'Cannot confirm the directory is missing. Check access to its parent.'
}
# Without a checkout, find its administrative directory by backlink, not
# basename (two checkouts can have the same name). Git also supports relative links.
stale_admin() {
  missing
  for dir in "$common"/worktrees/*; do
    [[ -f $dir/gitdir ]] || continue
    link=$(<"$dir/gitdir")
    if [[ $link != /* ]]; then
      rel=\${link%/.git}
      parent=$(cd -P -- "$dir/\${rel%/*}" 2>/dev/null && pwd -P) || continue
      link=\${parent%/}/\${rel##*/}/.git
    fi
    if [[ $link = "$path/.git" ]]; then admin=$dir; return; fi
  done
  fail 'Cannot verify the missing worktree. Check git worktree list and repair its registration.'
}
check() {
  path=$1 head=$2 ref=$3
  if [[ $mode = remove ]]; then
    [[ -f $path/.git && ! -L $path && ! -L $path/.git ]] || fail 'Worktree moved. Refresh and review again.'
    admin=$(git -C "$path" rev-parse --absolute-git-dir)
    # Git normally ignores these files and index flags when removing a checkout.
    ignored=$(git -C "$path" -c core.fsmonitor=false ls-files --others --ignored --exclude-standard 2>&1 | wc -c)
    (( ignored == 0 )) || fail 'Move or back up ignored files before removing this worktree.'
    git -C "$path" ls-files -v | awk '/^[a-zS] / { unsafe=1 } END { exit unsafe }' ||
      fail 'Cannot verify files marked assume-unchanged or skip-worktree. Check the index first.'
  else
    stale_admin
  fi
  [[ \${admin%/*} -ef $common/worktrees && ! -L $admin && ! $admin -ef $current && ! -e $admin/locked ]] ||
    fail 'Worktree is locked, current or no longer linked. Refresh and review again.'
  for marker in index.lock HEAD.lock MERGE_HEAD CHERRY_PICK_HEAD REVERT_HEAD rebase-apply rebase-merge sequencer BISECT_START; do
    [[ ! -e $admin/$marker ]] || fail 'Finish the Git operation in this worktree first.'
  done
  actual=$(git --git-dir="$admin" symbolic-ref -q HEAD || test $? = 1)
  [[ $actual = "$ref" && $(git --git-dir="$admin" rev-parse --verify HEAD) = "$head" ]] ||
    fail 'Branch or HEAD changed. Refresh and review again.'
  if [[ -z $ref ]]; then
    keep=$(git for-each-ref --contains="$head" --count=1 --format='%(refname)' refs/heads refs/tags refs/remotes)
    [[ -n $keep ]] || fail 'Save the detached commit on a branch or tag before removing this worktree.'
  fi
  if [[ $mode != remove ]]; then
    git --git-dir="$admin" --work-tree=. diff --cached --quiet --ignore-submodules=none HEAD -- ||
      fail 'The missing worktree has staged changes or an unreadable index. Restore it before pruning.'
  fi
}
paths=()
while (( $# )); do
  check "$1" "$2" "$3"
  paths+=("$1")
  shift 3
done
if [[ $mode != preview ]]; then
  for path in "\${paths[@]}"; do
    if [[ $mode = prune ]]; then missing; fi
    git worktree remove -- "$path"
  done
fi`;

async function remove(ctx, mode, rows, occupied) {
  const args = ["-c", REMOVE, "git-tree-remove", mode];
  for (const row of rows) {
    if (row.current) throw new Error("Switch to a different worktree before removing this one.");
    if (row.locked) throw new Error("This worktree is locked. Unlock it before removing it.");
    if (!row.head) throw new Error(`Cannot verify HEAD for ${row.path}. Check the branch before removing it.`);
    args.push(row.path, row.head, row.ref || "");
  }
  if (mode === "remove") {
    const status = await treeStatus(ctx, rows[0]);
    if (status.operation) throw new Error(`Finish the ${status.operation} in this worktree first.`);
    if (status.dirty) throw new Error("Commit, stash or move all local changes and untracked files before removing this worktree.");
  }
  if (mode !== "preview") {
    for (const { path } of rows) {
      if (occupied(path)) throw new Error(`Close the terminal or agent using ${path} before removing it.`);
    }
  }
  await run(ctx, "bash", args);
}

export async function removeTree(ctx, row, occupied) {
  const rows = await registrations(ctx), fresh = checked(rows, row);
  if (fresh.prunable) throw new Error("This worktree is missing. Review it in Prune instead.");
  for (const path of rows.keys()) {
    if (path.startsWith(`${fresh.path}/`)) throw new Error(`Move or remove the nested worktree at ${path} first.`);
  }
  await remove(ctx, "remove", [fresh], occupied);
}

async function candidates(ctx) {
  const rows = await registrations(ctx);
  for (const [path, row] of rows) {
    if (!row.prunable || row.locked) rows.delete(path);
    else checked(rows, row);
  }
  return rows;
}

export async function prunePreview(ctx) {
  const rows = [...(await candidates(ctx)).values()];
  if (rows.length) await remove(ctx, "preview", rows);
  return rows;
}

export async function pruneTrees(ctx, reviewed, occupied) {
  const pending = await candidates(ctx);
  if (!pending.size || !Array.isArray(reviewed) || pending.size !== reviewed.length) {
    throw new Error("Prunable worktrees changed. Preview again before pruning.");
  }
  const rows = reviewed.map(row => {
    const fresh = checked(pending, row);
    pending.delete(row.path);
    return fresh;
  });
  await remove(ctx, "prune", rows, occupied);
  return rows.length;
}
