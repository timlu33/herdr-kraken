import { writeText } from "../core/write-text.js";

// Keep file bytes and NUL-delimited index records on the worktree's machine.
// A resolution is for one literal, still-unmerged path, never a directory.
const RESOLVE = `
set -eu -o pipefail
export LC_ALL=C
path=$1 expected=$2 confirmed=$3 action=$4 input=$5 file=./$1
fail() { echo "$1" >&2; exit 1; }
git() { command git --literal-pathspecs --no-optional-locks -c core.fsmonitor=false -c color.ui=never "$@"; }
[[ $(git rev-parse --is-inside-work-tree --show-prefix) = true ]] || fail 'Open the repository root to resolve a file.'

entries=$(mktemp "\${TMPDIR:-/tmp}/git-tree-resolve.XXXXXXXXXX")
lock= new=
cleanup() {
  rm -f "$entries"
  if [[ -n $new ]]; then rm -f "$new"; fi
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
attr=$(git check-attr conflict-marker-size -- "$path")
written=\${attr##*: }
if [[ ! $written =~ ^[1-9][0-9]?$ ]]; then written=7; fi
# Also catch isolated separators, diff3 base markers and custom short markers.
size=$written
if (( size > 7 )); then size=7; fi
scan() {
  bytes=$(git hash-object --no-filters -- "$1")
  nuls=$(tr -cd '\\000' < "$1" | wc -c)
  (( nuls == 0 )) || fail 'Binary files cannot be checked for conflict markers. Resolve this file with Git.'
  markers=no
  if grep -aEq "^[[:blank:]]*(<{$size,}|>{$size,}|={$size,}|[|]{$size,})" "$1"; then markers=yes; else test $? = 1; fi
}
if [[ -f $file ]]; then
  mode=100644
  if [[ -x $file ]]; then mode=100755; fi
  scan "$file"
fi
token=$(printf '%s\\0' "$PWD" "$ref" "$head" "$path" "$stages" "$mode" "$bytes" "$markers" | git hash-object --stdin)
if [[ -z $expected ]]; then
  printf '%s\\0' "$token" "$mode" "$markers"
  if [[ $action = read ]]; then
    # The token above binds these bytes: an edit in between fails the later write.
    for n in 1 2 3; do
      oid=
      while IFS= read -r -d '' record; do
        record=\${record%%$'\\t'*}
        if [[ $record = *" $n" ]]; then oid=\${record#* }; oid=\${oid% *}; fi
      done < "$entries"
      printf '%s\\0' "$oid"
    done
    printf '%s\\0' "$written"
    if [[ -f $file ]]; then
      (( $(wc -c < "$file") <= 1048576 )) || fail 'This file is over 1 MiB. Resolve it in your editor, then use Mark as Resolved.'
      cat "$file"
    fi
  fi
  exit 0
fi
changed='The conflict, file or index changed. Review this file again.'
[[ $token = "$expected" ]] || fail "$changed"
if [[ $action = save || $action = resolve ]]; then
  [[ -f $file ]] || fail "$changed"
  # Replace by rename from the same folder, keeping the file's permissions.
  new=$(mktemp "$parent/.git-tree-resolve.XXXXXXXXXX")
  cp -p "$file" "$new"
  cat "$input" > "$new"
  scan "$new"
  [[ $action = save || $markers = no || $confirmed = yes ]] || fail 'Confirm the remaining conflict markers before staging.'
  check_path
  mv -f "$new" "$file"
  new=
  if [[ $action = save ]]; then exit 0; fi
elif [[ $action = delete ]]; then
  [[ -f $file ]] || fail "$changed"
  rm -f "$file"
  mode=deleted markers=no
fi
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

async function run(exec, { root, on, path }, token, confirmed, action = "mark", input = "") {
  if (typeof path !== "string" || /[\0\uFFFD]/.test(path) || path.split("/").some(part =>
    !part || part === "." || part === ".." || /^\.git[. ]*$/i.test(part))) throw new Error("Invalid file path.");
  const result = await exec("bash", ["-c", RESOLVE, "git-tree-resolve", path, token, confirmed ? "yes" : "no", action, input],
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

/** The conflicted file as text, with what `writeConflict` needs to refuse a stale write. `text` is null when the file is missing. */
export async function readConflict(exec, ctx) {
  const [token, mode, , base, ours, theirs, size, ...rest] = (await run(exec, ctx, "", false, "read")).split("\0");
  if (!hash.test(token) || !["100644", "100755", "deleted"].includes(mode) || rest.length !== 1) throw new Error("Cannot read the conflicted file.");
  const file = { token, stages: { 1: base, 2: ours, 3: theirs }, size: Number(size), text: null, crlf: false };
  if (mode === "deleted") return file;
  const text = rest[0], outside = "Edit it in your editor, then use Mark as Resolved.";
  if (text.includes("\uFFFD")) throw new Error(`This file is not valid UTF-8. ${outside}`);
  file.text = text.replaceAll("\r\n", "\n");
  file.crlf = file.text !== text;
  // Editing would silently rewrite the other kind of line break.
  if (file.text.includes("\r") || (file.crlf && /(?<!\r)\n/.test(text))) throw new Error(`This file mixes line endings. ${outside}`);
  return file;
}

/** Replace the working file with `text`; with `stage`, also mark it as resolved. Refused if anything changed since `file` was read. */
export async function writeConflict(exec, ctx, file, text, { stage = false, confirmMarkers = false } = {}) {
  if (!hash.test(file?.token) || file.text === null) throw new Error("Review the file before resolving it.");
  const { root, on } = ctx;
  const temp = await exec("sh", ["-c", 'umask 077; mktemp "${TMPDIR:-/tmp}/git-tree-conflict.XXXXXXXXXX"'], { cwd: root, on, timeout: 10000 });
  const input = temp.stdout.replace(/\n$/, "");
  if (temp.code !== 0 || !input) throw new Error(temp.stderr.trim() || "Cannot create a temporary file.");
  try {
    await writeText(exec, ctx, input, file.crlf ? text.replaceAll("\n", "\r\n") : text);
    await run(exec, ctx, file.token, confirmMarkers === true, stage ? "resolve" : "save", input);
  } finally { await exec("rm", ["-f", "--", input], { cwd: root, on, timeout: 10000 }); }
}

/** Delete the working file and stage that as the resolution. */
export async function deleteConflict(exec, ctx, file) {
  if (!hash.test(file?.token) || file.text === null) throw new Error("Review the file before resolving it.");
  await run(exec, ctx, file.token, false, "delete");
}
