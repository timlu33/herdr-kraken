import { exec } from "herdr";

const PRELUDE = `set -eu -o pipefail
export LC_ALL=C GIT_TERMINAL_PROMPT=0 GIT_NO_LAZY_FETCH=1
git() { command git --no-replace-objects -c color.ui=never -c credential.interactive=false "$@"; }
is_commit() { [[ $(git rev-parse --verify --quiet --end-of-options "$1^{commit}") = "$1" ]]; }
`;

const ERRORS = {
  31: "Invalid branch name. Enter a literal local branch name.",
  32: "This commit is no longer available. Refresh Recovery Center and select another commit.",
  33: "This branch already exists. Choose a different name.",
  34: "This branch is checked out in a worktree. Choose a different name.",
  35: "The recovery branch changed or was deleted. Refresh and check the branch before switching.",
};

async function run({ root, on }, script, args) {
  const r = await exec("bash", ["-c", PRELUDE + script, "git-tree-recovery", ...args], { cwd: root, on, timeout: 60000 });
  if (r.code !== 0) throw new Error(ERRORS[r.code] || r.stderr.trim() || `Git recovery failed (exit ${r.code})`);
  return r.stdout;
}

function oid(hash) {
  return /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/i.test(hash) && !/^0+$/.test(hash) ? hash.toLowerCase() : null;
}

// Keep the detail lookup on the repository machine. A pruned side must not
// hide the other commit, and a missing tree need not prevent counting commits.
const DETAILS = `commits=()
for id do
  if is_commit "$id"; then commits+=("$id"); fi
done
counts= files=
if (( \${#commits[@]} == 2 )); then
  counts=$(git rev-list --left-right --count "$1...$2" --) || counts=
  # --name-only quotes embedded newlines and emits just the destination of a rename.
  files=$(git diff --no-ext-diff --no-textconv --find-renames --ignore-submodules=none --name-only "$1" "$2" -- | wc -l) || files=
fi
printf '%s\\0%s\\0' "$counts" "$files"
if (( \${#commits[@]} )); then
  git log --no-walk --no-notes --no-show-signature --no-decorate -z --format='%H%x00%s%x00%an%x00%ct%x00%B' "\${commits[@]}" --
fi`;

export async function operationDetails(ctx, { before, after }) {
  const left = oid(before), right = oid(after);
  const result = { before: null, after: null, removed: null, added: null, files: null };
  const ids = left === right ? [left] : [left, right];
  if (!left && !right) return result;
  const fields = (await run(ctx, DETAILS, ids.filter(Boolean))).split("\0");
  for (let i = 2; i < fields.length - 1; i += 5) {
    const commit = { hash: fields[i], subject: fields[i + 1], author: fields[i + 2],
      time: Number(fields[i + 3]), body: fields[i + 4].replace(/\n$/, "") };
    if (commit.hash === left) result.before = commit;
    if (commit.hash === right) result.after = commit;
  }
  if (left === right && result.before) result.removed = result.added = result.files = 0;
  if (fields[0]) [result.removed, result.added] = fields[0].split(/\s+/).map(Number);
  if (fields[1]) result.files = Number(fields[1]);
  return result;
}

// --branch can expand @{-1}. Only operate on the exact name the user reviewed.
const BRANCH = `name=$1 ref=refs/heads/$1
[[ $name != @ && $(git check-ref-format --branch "$name") = "$name" ]] || exit 31
is_commit "$2" || exit 32
`;

const CREATE = BRANCH + `# A dangling symref has no object ID and an unborn branch has no ref at all.
if git symbolic-ref --quiet --no-recurse "$ref" >/dev/null || git show-ref --verify --quiet -- "$ref"; then exit 33; fi
trees=$(git worktree list --porcelain)
if grep -Fxq "branch $ref" <<< "$trees"; then exit 34; fi
# The empty expected ID makes this a create-only transaction, without tracking or checkout.
git update-ref --no-deref -m "branch: Created from $2" "$ref" "$2" ''`;

const CHECKOUT = BRANCH + `if git symbolic-ref --quiet --no-recurse "$ref" >/dev/null; then exit 35; fi
[[ $(git show-ref --verify --hash -- "$ref") = "$2" ]] || exit 35
git switch --no-guess --no-overwrite-ignore -- "$name"`;

function branchArgs(name, hash) {
  if (!name || name.includes("\0")) throw new Error(ERRORS[31]);
  const id = oid(hash);
  if (!id) throw new Error(ERRORS[32]);
  return [name, id];
}

export async function recoverBranch(ctx, name, hash) {
  await run(ctx, CREATE, branchArgs(name, hash));
}

export async function checkoutRecovery(ctx, name, hash) {
  await run(ctx, CHECKOUT, branchArgs(name, hash));
}
