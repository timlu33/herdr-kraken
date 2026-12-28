// Run on the repository's machine. Only the reviewed remote branch may be
// removed, even if the server or a background fetch advances it afterwards.
const REMOVE = `
set -eu
exec 2>/dev/null
remote=$1 target=$2 expected=$3
fetch=$(git remote get-url --all -- "$remote" && printf .)
push=$(git remote get-url --push --all -- "$remote" && printf .)
url=\${fetch%$'\\n.'}
[[ $fetch = "$push" && -n $url && $url != *$'\\n'* && $url != *$'\\r'* ]] || exit 32
git -c "remote.$remote.mirror=false" -c push.pushOption= -c credential.interactive=false push \\
  --no-follow-tags --recurse-submodules=no "--force-with-lease=$target:$expected" -- "$remote" ":$target" >/dev/null
`;

// Keep checks and writes on the repository machine. A checkout hook may move
// either tip, start another operation or leave edits behind, so check again.
const INTEGRATE = `
set -eu
current=$1 head=$2 selected=$3 tip=$4 reverse=$5 op=$6
dir=$(git rev-parse --absolute-git-dir)
check() {
  for marker in MERGE_HEAD CHERRY_PICK_HEAD REVERT_HEAD rebase-merge rebase-apply sequencer; do
    if test -e "$dir/$marker"; then exit 31; fi
  done
  if test "$reverse" = yes; then
    changes=$(git --no-optional-locks -c core.fsmonitor=false status --porcelain=v1 --untracked-files=normal --ignore-submodules=none)
    test -z "$changes" || exit 32
  fi
  test "$(git symbolic-ref -q HEAD)" = "$1" &&
    test "$(git show-ref --verify --hash -- "$current")" = "$head" &&
    test "$(git show-ref --verify --hash -- "$selected")" = "$tip" || exit 33
}
check "$current"
other=$tip
if test "$reverse" = yes; then
  git switch --no-guess --no-overwrite-ignore --no-recurse-submodules -- "\${selected#refs/heads/}"
  check "$selected"
  other=$head
fi
if test "$op" = merge; then
  exec git merge --no-edit --no-autostash --no-overwrite-ignore "$other"
else
  exec git rebase --no-autostash --no-update-refs "$other"
fi`;

async function integrate(exec, { root, on }, { row, current, head, reverse }, op) {
  const local = row.ref === `refs/heads/${row.name}`;
  if (!current || !head || !row.hash || (local ? row.name === current : row.ref !== `refs/remotes/${row.name}`) ||
      (reverse && (!local || row.worktree))) throw new Error("Cannot update this branch. Refresh and select another branch.");
  const update = reverse ? row.name : current, other = reverse ? current : row.name;
  const result = await exec("env", [...ENV, "sh", "-c", INTEGRATE, "git-tree-integrate",
    `refs/heads/${current}`, head, row.ref, row.hash, reverse ? "yes" : "no", op],
    { cwd: root, on, timeout: 120000 }).catch(() => {
      throw new Error("Cannot confirm the result. Check git status and both branches before retrying.");
    });
  if (result.code === 0) return op === "merge" ? `Merged ${other} into ${update}` : `Rebased ${update} onto ${other}`;
  const output = (result.stderr + result.stdout).trim();
  const reason = {
    31: "Finish the operation in progress first.",
    32: "Auto switch requires a clean worktree, including untracked files.",
    33: "A branch changed. Refresh and review both branches again.",
  }[result.code];
  const hint = /conflict|could not apply/i.test(output)
    ? `\nResolve, then git ${op} --continue, or git ${op} --abort.`
    : reverse ? "\nCheck git status: the branch may already have switched." : "";
  throw new Error((reason || output.split("\n").slice(0, 6).join("\n") || `git ${op} failed`) + hint);
}

const CHANGED = "The branch changed. Refresh Branch Manager and try again.";
const ENV = ["GIT_TERMINAL_PROMPT=0", "GIT_ASKPASS=false", "SSH_ASKPASS=false", "GIT_EDITOR=false", "LC_ALL=C"];

async function git(exec, { root, on }, args, failure) {
  const r = await exec("env", [...ENV, "git", "-c", "color.ui=never", "-c", "credential.interactive=false", ...args],
    { cwd: root, on, timeout: 120000 });
  if (r.code === 0) return r.stdout.trimEnd();
  const out = (r.stderr || r.stdout).trim().split("\n").slice(0, 6).join("\n");
  throw new Error(failure || out || `git ${args[0]} failed (exit ${r.code})`);
}

export async function upstreamOptions(exec, ctx) {
  const output = await git(exec, ctx, ["for-each-ref", "--format=%(refname) %(symref)", "refs/remotes"]);
  const options = [];
  for (const line of output.split("\n")) {
    const [ref, target] = line.split(" ");
    if (ref && !target) options.push(ref);
  }
  return options;
}

// Never guess a server-side name from a tracking label with a different
// mapping. A remote name (as well as the branch) can contain slashes.
async function remoteChange(exec, ctx, row, op) {
  const { remote, branch, ref, hash } = row, target = `refs/heads/${branch}`;
  const specs = await git(exec, ctx, ["config", "--get-all", `remote.${remote}.fetch`], CHANGED);
  if (!remote || ref !== `refs/remotes/${remote}/${branch}` || !specs.split("\n").some(line => {
    const spec = line.replace(/^\+/, "");
    return spec === `refs/heads/*:refs/remotes/${remote}/*` || spec === `${target}:${ref}`;
  })) throw new Error("Cannot verify which remote branch this ref tracks. Check the remote’s fetch refspec.");
  // Neither Git's nor the host's transport errors may reach the user: both can contain the URL.
  if (op === "fetch") {
    try { await git(exec, ctx, ["fetch", "--no-tags", "--no-prune", "--no-recurse-submodules", "--refmap=", "--", remote, `+${target}:${ref}`]); }
    catch { throw new Error(`Cannot fetch ${row.name}. Check branch name and remote access.`); }
    return;
  }
  const r = await exec("env", [...ENV, "bash", "-c", REMOVE, "git-tree-delete", remote, target, hash],
    { cwd: ctx.root, on: ctx.on, timeout: 120000 }).catch(() => null);
  if (r?.code === 32) throw new Error("Remote deletion requires one matching fetch and push URL.");
  // A connection lost after the server deleted the branch fails like a rejection does.
  if (r?.code !== 0) throw new Error(`Cannot confirm deletion of ${row.name}. Fetch from the toolbar, then check whether the branch is gone, changed or protected.`);
}

// The popup holds a snapshot. Check both ends before operating on the current
// branch, and pass object IDs for the history operations, not ambiguous names.
export async function changeBranch(exec, ctx, snapshot, op, value) {
  if (op === "merge" || op === "rebase") return integrate(exec, ctx, snapshot, op);
  const { row, current, head } = snapshot;
  const run = (args, failure) => git(exec, ctx, args, failure);
  const remote = row?.ref.startsWith("refs/remotes/");
  if (op === "create" || op === "rename" || op === "track") {
    // --branch alone accepts @{-1}, which Git expands to a different name.
    if (await run(["check-ref-format", "--branch", value], "Invalid branch name.") !== value)
      throw new Error("Invalid branch name.");
  }
  if (row && await run(["show-ref", "--verify", "--hash", "--", row.ref], CHANGED) !== row.hash) throw new Error(CHANGED);
  if (op === "set-current") {
    if (!current || !head || await run(["symbolic-ref", "--quiet", "HEAD"], CHANGED) !== `refs/heads/${current}` ||
        await run(["show-ref", "--verify", "--hash", "HEAD"], CHANGED) !== head) throw new Error(CHANGED);
  }
  switch (op) {
    case "checkout":
      await run(["switch", "--no-guess", "--", row.branch]);
      return `Switched to ${row.branch}`;
    case "track":
      await run(["switch", "--track", "-c", value, row.ref]);
      return `Switched to ${value} · tracking ${row.name}`;
    case "create":
      await run(["switch", "--no-track", "-c", value, row?.hash ?? "HEAD"]);
      return `Created and switched to ${value}`;
    case "rename":
      if (value === row.branch) throw new Error("Choose a different name.");
      await run(["branch", "-m", "--", row.branch, value]);
      return `Renamed ${row.branch} to ${value}`;
    case "set": case "set-current": {
      const name = remote ? current : row.branch, upstream = remote ? row.ref : value;
      await run(["branch", `--set-upstream-to=${upstream}`, "--", name]);
      return `${name} now tracks ${upstream.slice("refs/remotes/".length)}`;
    }
    case "unset":
      await run(["branch", "--unset-upstream", "--", row.branch]);
      return `Unset upstream for ${row.branch}`;
    case "fetch":
      await remoteChange(exec, ctx, row, op);
      return `Fetched ${row.name}`;
    case "delete":
      if (row.isDefault || row.worktree || (!remote && row.branch === current))
        throw new Error("Cannot delete a default or checked out branch.");
      if (remote) await remoteChange(exec, ctx, row, op);
      else await run(["branch", "-d", "--", row.branch]);
      return `Deleted ${row.name}`;
  }
}
