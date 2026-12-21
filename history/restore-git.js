// Run the checks and the replacement together on the repository's machine. Only
// the preview crosses exec's UTF-8 boundary; the actual file may be binary.
const RESTORE = `
set -eu -o pipefail
revision=$1 source=$2 path=$3 expected=$4
file=./$path
fail() { echo "$1" >&2; exit 1; }
git() { command git --no-replace-objects --literal-pathspecs --no-optional-locks -c core.fsmonitor=false -c color.ui=never "$@"; }
[[ $(git rev-parse --is-inside-work-tree --show-prefix) = true ]] || fail 'Open the repository root to restore a file.'
commit=$(git rev-parse --verify --end-of-options "$revision^{commit}")
[[ $revision = HEAD || $revision = "$commit" ]] || fail 'Select a commit to restore.'
entry=$(git ls-tree "$commit" -- "$source")
mode=\${entry%% *}
[[ $mode = 100644 || $mode = 100755 ]] || fail 'Only regular files can be restored. This version is missing or not a regular file.'
entry=\${entry%%$'\\t'*}
blob=\${entry##* }

# Check all components, including dangling links and embedded worktrees. Keep
# the nearest existing parent for a same-filesystem, atomic replacement.
check_path() {
  parent=. nearest=. rest=$path
  while [[ $rest = */* ]]; do
    parent=$parent/\${rest%%/*}
    rest=\${rest#*/}
    [[ ! -L $parent ]] || fail 'Cannot restore through a symbolic link.'
    if [[ -e $parent ]]; then
      [[ -d $parent ]] || fail 'A parent of this path is not a directory.'
      [[ ! -e $parent/.git && ! -L $parent/.git && ! $parent -ef .git ]] || fail 'Cannot restore inside another repository or Git metadata.'
      nearest=$parent
    fi
  done
  [[ ! -L $file ]] || fail 'Cannot restore over a symbolic link.'
  [[ ! -e $file || ( -f $file && ! $file -ef .git ) ]] || fail 'The destination is not a regular file.'
}
check_path
base=\${TMPDIR:-/tmp}
if [[ -n $expected ]]; then base=$nearest; fi
tmp=$(mktemp -d "$base/.git-tree-restore.XXXXXXXXXX")
trap 'rm -f "$tmp/version" "$tmp/entries"; rmdir "$tmp"' EXIT
# Use the destination's checkout rules (e.g. eol), even after a rename.
git cat-file --filters --path="$path" "$blob" > "$tmp/version"
if [[ $mode = 100755 ]]; then chmod +x "$tmp/version"; fi
after=$(git hash-object --no-filters -- "$tmp/version")

check_path
git ls-files --stage -v -z -- "$path" > "$tmp/entries"
index=
while IFS= read -r -d '' record; do
  [[ \${record#*$'\\t'} = "$path" ]] || fail 'Cannot replace an indexed directory with a file.'
  index=\${record%%$'\\t'*}
  [[ $index = *' 0' ]] || fail 'Resolve this file’s conflicts before restoring.'
  [[ $index = ?' 100644 '* || $index = ?' 100755 '* ]] || fail 'Cannot restore a symbolic link or submodule.'
done < "$tmp/entries"
status=$(git status --porcelain=v1 --no-renames --untracked-files=no -- "$path")
head=$(git rev-parse --verify --quiet HEAD) || [[ $? = 1 ]]
dirty=no
if [[ -n $status || ( -n $index && $index != 'H '* ) ]]; then dirty=yes; fi
before=missing oldmode=missing permissions=missing input=/dev/null
if [[ -f $file ]]; then
  if [[ -z $index ]]; then dirty=yes; fi
  input=$file
  case $OSTYPE in
    darwin*|*bsd*) permissions=$(stat -f %Lp "$file") ;;
    *) permissions=$(stat -c %a "$file") ;;
  esac
  oldmode=100644
  if (( 8#$permissions & 0100 )); then oldmode=100755; fi
  before=$(git hash-object --no-filters -- "$file")
fi
# Bind approval to the exact raw bytes (not a filtered or truncated diff),
# mode, staged entry and source, including a potentially moving HEAD.
token=$(printf '%s\\0' "$commit" "$source" "$path" "$mode" "$after" "$head" "$index" "$status" "$permissions" "$before" | git hash-object --stdin)
if [[ -n $expected ]]; then
  [[ $expected = "$token" ]] || fail 'The file or index changed. Refresh the preview before restoring.'
  if [[ $oldmode = missing ]]; then
    check_path
    if [[ $parent != "$nearest" ]]; then mkdir -p "$parent"; check_path; fi
    # Never overwrite a file that appeared after the absence check.
    ln "$tmp/version" "$file"
  else
    # Preserve existing permissions unless Git's executable bit changed.
    bits=$(( 8#$permissions & 0777 ))
    if [[ $mode != "$oldmode" ]]; then
      bits=$(( bits & 0666 ))
      if [[ $mode = 100755 ]]; then bits=$(( bits | ((bits & 0444) >> 2) | 0100 )); fi
    fi
    chmod "$(printf '%03o' "$bits")" "$tmp/version"
    check_path
    [[ -f $file ]] || fail 'The file was removed. Refresh the preview before restoring.'
    mv -f "$tmp/version" "$file"
  fi
  exit 0
fi
printf '%s\\0' "$token" "$dirty" "$oldmode" "$mode" "$before" "$after"
git show -s --no-notes --no-show-signature --format=format:%H%x00%an%x00%ar%x00%s%x00 "$commit" --
git diff --no-index --no-color --no-ext-diff --no-textconv -- "$input" "$tmp/version" || [[ $? = 1 ]]
`;

const hash = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/;

function safePath(path) {
  return typeof path === "string" && !/[\0\uFFFD]/.test(path) &&
    path.split("/").every(part => part && part !== "." && part !== ".." && !/^\.git[. ]*$/i.test(part));
}

async function run(exec, { root, on, path }, version, expected) {
  if (!safePath(path) || !safePath(version.path)) throw new Error("Invalid file path.");
  if (version.deleted || (version.hash !== "HEAD" && !hash.test(version.hash))) throw new Error("Select an existing historical file version.");
  const result = await exec("bash", ["-c", RESTORE, "git-tree-restore", version.hash, version.path, path, expected],
    { cwd: root, on, timeout: 60000 });
  if (result.code !== 0) throw new Error(result.stderr.trim() || `Restore failed (exit ${result.code}).`);
  return result.stdout;
}

export async function previewRestore(exec, ctx, version) {
  const raw = await run(exec, ctx, version, "");
  const [token, dirty, oldMode, mode, before, after, commit, author, date, subject, patch] = raw.split("\0");
  if (!hash.test(token) || !hash.test(commit) || patch == null) throw new Error("Cannot read the restore preview.");
  return { token, dirty: dirty === "yes", oldMode, mode, changed: before !== after || oldMode !== mode,
    commit, author, date, subject, patch };
}

export async function applyRestore(exec, ctx, version, preview) {
  if (!preview?.changed || !hash.test(preview.token)) throw new Error("Preview the changes before restoring.");
  await run(exec, ctx, version, preview.token);
}
