import { appHome, exec, home, readTextFile } from "herdr";

const HEADS = "refs/heads/", REMOTES = "refs/remotes/";
const OID = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/i;
const ERRORS = {
  31: "Invalid branch name. Enter a literal local branch name.",
  32: "Select a valid commit. A typed SHA must identify one commit, not a tag or file.",
  33: "The selected ref changed or was deleted. Select it again.",
  34: "This branch is already checked out in a worktree.",
  35: "This branch already exists. Choose a different name.",
  36: "The worktree path already exists. Choose a new folder.",
  37: "Choose an absolute path outside Git metadata, without . or .. components.",
  38: "The remote-tracking ref is ambiguous. Select a different branch.",
  39: "The new worktree changed during checkout. Inspect its branch and HEAD before continuing.",
};
const PRELUDE = `set -eu -o pipefail
export LC_ALL=C GIT_TERMINAL_PROMPT=0
git() { command git --no-replace-objects -c color.ui=never -c credential.interactive=false "$@"; }
`;

async function run({ root, on }, script, args = [], timeout = 60000) {
  const r = await exec("bash", ["-c", PRELUDE + script, "git-tree-create", ...args], { cwd: root, on, timeout });
  if (r.code !== 0) throw new Error(ERRORS[r.code] || r.stderr.trim() || `Git failed (exit ${r.code})`);
  return r.stdout;
}

// The preference belongs to the app. Its path, including ~, belongs to the repository machine.
const absolute = path => /^(?:\/|[a-z]:\/)/i.test(path);
function expand(path, userHome) {
  if (userHome && (path === "~" || path.startsWith("~/"))) return userHome.replace(/\/$/, "") + path.slice(1);
  return path;
}

export async function createDefaults(ctx) {
  const [raw, output] = await Promise.all([
    readTextFile(`${appHome()}/settings.json`),
    run(ctx, `git rev-parse --path-format=absolute --git-common-dir
printf '\\0%s\\0' "$HOME"
git remote`),
  ]);
  const [common, remoteHome, remotes] = output.split("\0");
  const userHome = (ctx.on ? remoteHome : home()).replace(/\\/g, "/");
  const parts = common.replace(/\n$/, "").replace(/\/\.(git|bare)$/, "").split("/");
  const directory = JSON.parse(raw)?.worktrees?.directory ?? "~/.herdr/worktrees";
  const base = typeof directory === "string" && expand(directory.replace(/\\/g, "/"), userHome);
  if (!base || !absolute(base)) throw new Error("worktrees.directory must be an absolute path or start with ~/.");
  return { base: `${base.replace(/\/+$/, "")}/${parts.at(-1)}`, userHome, remotes: new Set(remotes.split("\n").filter(Boolean)) };
}

// Match the shipped worktree mod, including distinct folders for symbol-only names.
export function suggestedPath(base, branch) {
  if (!base || !branch) return "";
  const normalized = branch.normalize("NFC");
  let slug = normalized.replace(/[^\p{L}\p{M}\p{N}._-]+/gu, "-").replace(/^-+|-+$/g, "");
  if (!slug) {
    let hash = 2166136261;
    for (const c of normalized) hash = Math.imul(hash ^ c.codePointAt(0), 16777619);
    slug = `branch-${(hash >>> 0).toString(16).padStart(8, "0")}`;
  }
  return `${base}/${slug}`;
}

export function localName(ref, remotes) {
  if (ref.startsWith(HEADS)) return ref.slice(HEADS.length);
  const name = ref.slice(REMOTES.length);
  for (let i = name.lastIndexOf("/"); i > 0; i = name.lastIndexOf("/", i - 1)) {
    if (remotes.has(name.slice(0, i))) return name.slice(i + 1);
  }
  return name.slice(name.indexOf("/") + 1);
}

export async function creationRefs(ctx, mode) {
  const paths = mode === "existing" ? [HEADS] : mode === "track" ? [REMOTES] : [HEADS, REMOTES, "refs/tags/"];
  const output = await run(ctx, `git for-each-ref --format='%(refname) %(objectname) %(symref) %(if)%(worktreepath)%(then)used%(end)' "$@"`, paths);
  const items = paths.length === 1 ? [] : [{ ref: "HEAD", label: "HEAD" }];
  for (const line of output.split("\n")) {
    if (!line) continue;
    const [ref, object, symref, used] = line.split(" ");
    if (symref) continue;
    const kind = ref.startsWith(HEADS) ? "Local" : ref.startsWith(REMOTES) ? "Remote" : "Tag";
    items.push({ ref, object, label: `${kind} · ${ref.slice(ref.indexOf("/", 5) + 1)}`, occupied: !!used });
  }
  return items;
}

// Recheck the actual ref object, not just its peeled commit. This also catches a
// replaced annotated tag and a branch replaced by a symref to the same commit.
const SOURCE = `ref=$1 object=$2 expected=$3
check_ref() {
  if [[ $ref != HEAD ]]; then
    git check-ref-format "$ref" || exit 33
    if git symbolic-ref --quiet --no-recurse "$ref" >/dev/null; then exit 33; fi
  fi
  current=$(git show-ref --verify --hash -- "$ref") || exit 33
  [[ -z $object || $object = "$current" ]] || exit 33
  object=$current
}
if [[ -n $ref ]]; then
  check_ref
else
  object=$(git rev-parse --disambiguate="$expected")
  [[ -n $object && $object != *$'\\n'* && $object = "$expected"* ]] || exit 32
fi
id=$(git rev-parse --verify --quiet --end-of-options "$object^{commit}") || exit 32
if [[ $ref != refs/tags/* && $object != "$id" ]]; then exit 32; fi
if [[ -n $ref && -n $expected && $id != "$expected" ]]; then exit 33; fi
occupied() {
  local trees
  trees=$(git worktree list --porcelain) || exit 1
  grep -Fxq "branch $1" <<< "$trees"
}
`;

function sourceArgs({ ref = "", object = "", hash = "", sha }) {
  if (ref && ref !== "HEAD" && (!/^refs\/(heads|remotes|tags)\//.test(ref) || ref.includes("\0"))) throw new Error(ERRORS[33]);
  if (object && !OID.test(object)) throw new Error(ERRORS[33]);
  if (sha !== undefined) {
    if (ref || !/^[a-f0-9]{4,64}$/i.test(sha)) throw new Error(ERRORS[32]);
    hash = sha;
  } else if ((!ref || hash) && !OID.test(hash)) throw new Error(ERRORS[32]);
  return [ref, object.toLowerCase(), hash.toLowerCase()];
}

export async function resolveSource(ctx, source) {
  const [hash, object, used] = (await run(ctx, SOURCE + `printf '%s %s ' "$id" "$object"
if [[ $ref = refs/heads/* ]] && occupied "$ref"; then printf used; fi`, sourceArgs(source))).split(" ");
  if (source.hash && hash !== source.hash.toLowerCase()) throw new Error(ERRORS[32]);
  return { ref: source.ref || "", hash, object, occupied: !!used };
}

const CREATE = SOURCE + `mode=$4 name=$5 path=$6
[[ $id = "$expected" ]] || exit 32
check_target() {
  [[ $name != @ && $(git check-ref-format --branch "$name") = "$name" ]] || exit 31
  target=refs/heads/$name
  if occupied "$target"; then exit 34; fi
  if [[ $mode != existing ]] && { git symbolic-ref -q --no-recurse "$target" >/dev/null || git show-ref --verify --quiet -- "$target"; }; then exit 35; fi
  if [[ $mode = track && $(git rev-parse --verify --symbolic-full-name --end-of-options "$ref") != "$ref" ]]; then exit 38; fi
}
if [[ $mode != detached ]]; then check_target; fi
[[ $path = /* || $OSTYPE = msys* || $OSTYPE = cygwin* ]] || exit 37
[[ ! -e $path && ! -L $path ]] || exit 36
parent=$(dirname -- "$path")
mkdir -p -- "$parent"
if [[ $(git -C "$parent" rev-parse --is-inside-git-dir 2>/dev/null) = true ]]; then exit 37; fi
# Reserve the leaf ourselves: git worktree add accepts an existing empty folder.
mkdir -- "$path" || exit 36
trap 'rmdir -- "$path" 2>/dev/null || :' EXIT
case $mode in
  existing) git worktree add --no-guess-remote -- "$path" "$name" ;;
  detached) git worktree add --detach -- "$path" "$id" ;;
  *)
    # git worktree add -b creates its branch *before* checking out files. Stage
    # a detached checkout first, then use switch's create-only transaction.
    git worktree add --detach -- "$path" "$id"
    cleanup() {
      # Never remove a branch or discard edits made by a hook or another user.
      if [[ $(git -C "$path" rev-parse --verify HEAD) = "$id" ]] && ! git -C "$path" symbolic-ref -q HEAD >/dev/null &&
         changes=$(git -C "$path" status --porcelain --untracked-files=all --ignored) && [[ -z $changes ]]; then
        git worktree remove -- "$path"
      fi
    }
    trap cleanup EXIT
    if [[ -n $ref ]]; then check_ref; fi
    check_target
    if [[ $mode = track ]]; then
      git -C "$path" switch --track -c "$name" "$ref"
    else
      git -C "$path" switch --no-track -c "$name" "$id"
      # A post-checkout hook can move HEAD even when switch succeeds.
      [[ $(git -C "$path" symbolic-ref -q HEAD) = "$target" && $(git -C "$path" rev-parse --verify HEAD) = "$id" ]] || exit 39
    fi
    ;;
esac
trap - EXIT`;

export async function createWorktree(ctx, { mode, source, name = "", path, userHome = "" }) {
  if (!OID.test(source.hash) || source.sha !== undefined) throw new Error(ERRORS[32]);
  const [ref, object, hash] = sourceArgs(source);
  if (mode === "existing" && ref.startsWith(HEADS)) name = ref.slice(HEADS.length);
  else if (mode === "detached") name = "";
  else if (mode !== "new" && !(mode === "track" && ref.startsWith(REMOTES))) throw new Error("Select a matching branch.");
  if (mode !== "detached" && (!name || name.includes("\0"))) throw new Error(ERRORS[31]);
  path = expand(path, userHome).replace(/\/+$/, "");
  if (!absolute(path) || /[\0\r\n]|(?:^|\/)\.(?:\.|git)?(?:\/|$)/i.test(path)) throw new Error(ERRORS[37]);
  await run(ctx, CREATE, [ref, object, hash, mode, name, path], 600000);
  return path;
}
