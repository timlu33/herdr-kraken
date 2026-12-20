// Keep file bytes and NUL-delimited index records on the worktree's machine.
// A resolution is for one literal, still-unmerged path, never a directory.
const RESOLVE = `
set -eu -o pipefail
export LC_ALL=C
path=$1 expected=$2 confirmed=$3 file=./$1
fail() { echo "$1" >&2; exit 1; }
git() { command git --literal-pathspecs --no-optional-locks -c core.fsmonitor=false -c color.ui=never "$@"; }
[[ $(git rev-parse --is-inside-work-tree --show-prefix) = true ]] || fail 'Open the repository root to resolve a file.'

entries=$(mktemp "\${TMPDIR:-/tmp}/git-tree-resolve.XXXXXXXXXX")
lock=
cleanup() {
  rm -f "$entries"
  if [[ -n $lock ]]; then rm -f "$lock"; fi
}
trap cleanup EXIT
if [[ -n $expected ]]; then
  # Acquire Git's index lock without copying the index. Git add writes a new
  # index by rename, so the original stays intact until our final checks pass.
  index=$(git rev-parse --git-path index)
  [[ -f $index && ! -L $index && ! -d $index.lock ]] || fail 'Cannot lock the Git index.'
  ln "$index" "$index.lock" || fail 'Cannot lock the Git index. Check for another Git operation.'
  lock=$index.lock
fi

git ls-files --stage -z -- "$path" > "$entries"
[[ -s $entries ]] || fail 'This file is no longer conflicted.'
while IFS= read -r -d '' record; do
  [[ \${record#*$'\\t'} = "$path" ]] || fail 'Cannot resolve a directory.'
  [[ \${record%%$'\\t'*} = *' '[123] ]] || fail 'This file is no longer conflicted.'
  [[ $record = '100644 '* || $record = '100755 '* ]] || fail 'Cannot resolve a symbolic link or submodule.'
done < "$entries"

check_path() {
  parent=. rest=$path
  while [[ $rest = */* ]]; do
    parent=$parent/\${rest%%/*}
    rest=\${rest#*/}
    [[ ! -L $parent ]] || fail 'Cannot resolve through a symbolic link.'
    if [[ -e $parent ]]; then
      [[ -d $parent && -x $parent ]] || fail 'Cannot access the parent directory.'
      [[ ! -e $parent/.git && ! -L $parent/.git && ! $parent -ef .git ]] || fail 'Cannot resolve inside a nested repository.'
    fi
  done
  [[ ! -L $file ]] || fail 'Cannot resolve a symbolic link.'
  [[ ! -e $file || ( -f $file && ! $file -ef .git ) ]] || fail 'Only regular files and deletions can be resolved.'
}
check_path
head=$(git rev-parse --verify HEAD)
ref=$(git symbolic-ref -q HEAD || test $? = 1)
stages=$(git hash-object --no-filters -- "$entries")
mode=deleted bytes=missing markers=no
if [[ -f $file ]]; then
  mode=100644
  if [[ -x $file ]]; then mode=100755; fi
  bytes=$(git hash-object --no-filters -- "$file")
  nuls=$(tr -cd '\\000' < "$file" | wc -c)
  (( nuls == 0 )) || fail 'Binary files cannot be checked for conflict markers. Resolve this file with Git.'
  attr=$(git check-attr conflict-marker-size -- "$path")
  size=\${attr##*: }
  # Also catch isolated separators, diff3 base markers and custom short markers.
  if [[ ! $size =~ ^[1-6]$ ]]; then size=7; fi
  if grep -aEq "^[[:blank:]]*(<{$size,}|>{$size,}|={$size,}|[|]{$size,})" "$file"; then markers=yes; else test $? = 1; fi
fi
token=$(printf '%s\\0' "$PWD" "$ref" "$head" "$path" "$stages" "$mode" "$bytes" "$markers" | git hash-object --stdin)
if [[ -z $expected ]]; then
  printf '%s\\0' "$token" "$mode" "$markers"
  exit 0
fi
changed='The conflict, file or index changed. Review this file again.'
[[ $token = "$expected" ]] || fail "$changed"
[[ $markers = no || $confirmed = yes ]] || fail 'Confirm the remaining conflict markers before staging.'
check_path
GIT_INDEX_FILE=$lock git add --update -- "$path"
check_path
staged=$(GIT_INDEX_FILE=$lock git ls-files --stage -- "$path")
if [[ $mode = deleted ]]; then
  [[ ! -e $file && -z $staged ]] || fail "$changed"
else
  [[ -f $file ]] || fail "$changed"
  blob=$(git hash-object --path="$path" -- "$file")
  [[ $staged = 100???" $blob 0"$'\\t'* && $(git hash-object --no-filters -- "$file") = "$bytes" ]] || fail "$changed"
fi
mv -f "$lock" "$index"
lock=
`;

const hash = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/;

async function run(exec, { root, on, path }, token, confirmed) {
  if (typeof path !== "string" || /[\0\uFFFD]/.test(path) || path.split("/").some(part =>
    !part || part === "." || part === ".." || /^\.git[. ]*$/i.test(part))) throw new Error("Invalid file path.");
  const result = await exec("bash", ["-c", RESOLVE, "git-tree-resolve", path, token, confirmed ? "yes" : "no"],
    { cwd: root, on, timeout: 60000 });
  if (result.code !== 0) throw new Error(result.stderr.trim() || `Cannot resolve file (exit ${result.code}).`);
  return result.stdout;
}

export async function previewResolve(exec, ctx) {
  const [token, mode, markers] = (await run(exec, ctx, "", false)).split("\0");
  if (!hash.test(token) || !["100644", "100755", "deleted"].includes(mode) || !["yes", "no"].includes(markers)) {
    throw new Error("Cannot read the resolution preview.");
  }
  return { token, deleted: mode === "deleted", markers: markers === "yes" };
}

export async function applyResolve(exec, ctx, preview, confirmMarkers = false) {
  if (!hash.test(preview?.token)) throw new Error("Review the file before resolving it.");
  await run(exec, ctx, preview.token, confirmMarkers === true);
}
