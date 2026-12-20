import { exec } from "herdr";

const FORMAT = ["refname:strip=2", "objectname", "objecttype", "*objectname", "*objecttype", "subject", "contents",
  "taggername", "taggerdate:unix", "committerdate:unix", "*committerdate:unix", "symref"].map(atom => `%(${atom})%00`).join("");
const CHANGED = "The tag changed. Refresh Tag Manager and try again.";
const ERRORS = {
  31: CHANGED,
  32: "Tag push and deletion require one matching fetch and push URL.",
  33: "The remote changed. Refresh remote tags and try again.",
  34: "The remote tag was deleted, but the local tag could not be deleted. Refresh and check the local tag.",
  35: "Invalid tag name.",
  36: "A local tag with this name already exists.",
  37: "Select a valid commit for this tag.",
  38: "This remote maps the tag into local refs. Check its fetch refspec before pushing or deleting.",
};
const PRELUDE = `set -eu -o pipefail
exec 2>/dev/null
export GIT_TERMINAL_PROMPT=0 GIT_ASKPASS=false SSH_ASKPASS=false GIT_NO_LAZY_FETCH=1 LC_ALL=C
git() { command git --no-replace-objects -c color.ui=never -c credential.interactive=false "$@"; }
`;

// Git diagnostics (even for local config errors) may contain credentials.
async function run({ root, on }, script, args, failure) {
  let result;
  try {
    result = await exec("bash", ["-c", PRELUDE + script, "git-tree-tags", ...args], { cwd: root, on, timeout: 120000 });
  } catch { throw new Error(failure); }
  if (result.code === 0) return result.stdout;
  const error = new Error(ERRORS[result.code] || failure);
  if (result.code === 34) error.partial = true;
  throw error;
}

function validOid(id) {
  return /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(id) && !/^0+$/.test(id);
}

const SNAPSHOT = `git show-ref --hash --verify HEAD || :
printf '\\0'
git remote
printf '\\0'
git for-each-ref --format="$1" -- refs/tags/`;

function localRows(fields, start, nested) {
  const rows = [];
  for (let i = start; i < fields.length - 1;) {
    const name = fields[i++].replace(/^\n/, ""), oid = fields[i++], kind = fields[i++], target = fields[i++], targetKind = fields[i++];
    const subject = fields[i++], message = fields[i++].replace(/\n$/, ""), tagger = fields[i++], date = fields[i++];
    const commitDate = fields[i++], targetDate = fields[i++], symref = fields[i++];
    if (symref) continue;
    const hash = kind === "commit" ? oid : targetKind === "commit" ? target : null;
    const row = { name, oid, hash, type: kind === "tag" ? "annotated" : "lightweight", subject, message, tagger,
      time: date ? Number(date) : null, commitTime: hash ? Number(commitDate || targetDate) : null,
      remoteOid: null, status: "unknown" };
    rows.push(row);
    if (targetKind === "tag") nested.push(row);
  }
  return rows;
}

// for-each-ref's * atoms dereference only one layer. Resolve nested tags in
// batches; intermediate tag objects need not have refs of their own.
const PEEL = `targets=$(git cat-file --batch-check='%(objectname) %(objecttype)' <<< "$1")
printf '%s\\0' "$targets"
if [[ $targets = *' commit'* ]]; then
  awk '$2 == "commit" { print $1 }' <<< "$targets" | git log --stdin --no-walk --no-notes --no-show-signature --format='%H %ct'
fi`;

export async function readTags(ctx) {
  const fields = (await run(ctx, SNAPSHOT, [FORMAT], "Cannot read local tags.")).split("\0");
  const nested = [], rows = localRows(fields, 2, nested);
  for (let i = 0; i < nested.length; i += 1024) {
    const batch = nested.slice(i, i + 1024);
    const [targets, dates] = (await run(ctx, PEEL, [batch.map(row => row.oid + "^{}").join("\n")],
      "Cannot resolve nested tags.")).split("\0");
    const times = new Map(dates.trimEnd().split("\n").map(line => line.split(" ")));
    targets.split("\n").forEach((line, j) => {
      const [hash, kind] = line.split(" ");
      if (kind === "commit") { batch[j].hash = hash; batch[j].commitTime = Number(times.get(hash)); }
    });
  }
  return { rows, remotes: fields[1].split("\n").filter(Boolean), head: fields[0].trim() || null };
}

// Verify both the annotation and the peeled commit. The draft itself uses only
// immutable commit IDs, even if a tag moves after this check.
const RELEASE_RANGE = `for side in from to; do
  ref=refs/tags/$1
  [[ $(git show-ref --verify --hash -- "$ref") = "$2" && $(git rev-parse --verify "$2^{commit}") = "$3" ]] || exit 31
  if [[ $side = from ]]; then base=$3; else target=$3; fi
  shift 3
done
git rev-list --left-right --count "$base...$target" --`;

export async function releaseRange(ctx, from, to) {
  if (![from, to].every(tag => tag?.name && validOid(tag.oid) && validOid(tag.hash))) throw new Error("Select two local commit tags.");
  if (from.hash === to.hash) throw new Error("Both tags point to the same commit.");
  const output = await run(ctx, RELEASE_RANGE, [from.name, from.oid, from.hash, to.name, to.oid, to.hash], "Cannot inspect release history.");
  const [behind, commits] = output.trim().split(/\s+/).map(Number);
  if (!commits) throw new Error("No new commits in the target. Check the tag order.");
  return { commits, diverged: behind > 0 };
}

export async function readTagDetail(ctx, row) {
  if (!row.oid) return "Fetch this tag to view its message.";
  if (row.message != null) return row.message;
  if (!validOid(row.oid)) throw new Error(CHANGED);
  const raw = await run(ctx, `case $(git cat-file -t "$1") in
    tag|commit) git cat-file -p "$1" ;;
    tree|blob) ;;
    *) exit 31 ;;
  esac`, [row.oid], "Cannot read tag details.");
  return raw.slice(raw.indexOf("\n\n") + 2).replace(/\n$/, "");
}

// Build the unsigned object explicitly. Publish only if the name is still
// unused, and retain the exact object ID for a subsequent optional push.
const CREATE = `name=$1 hash=$2 message=$3 annotated=$4 ref=refs/tags/$1
[[ $name != -* ]] && git check-ref-format "$ref" || exit 35
[[ $(git cat-file -t "$hash") = commit ]] || exit 37
if git show-ref --verify --quiet -- "$ref" || git symbolic-ref -q "$ref" >/dev/null; then exit 36; fi
oid=$hash
if [[ $annotated = 1 ]]; then
  tagger=$(git var GIT_COMMITTER_IDENT)
  oid=$(printf 'object %s\\ntype commit\\ntag %s\\ntagger %s\\n\\n%s\\n' "$hash" "$name" "$tagger" "$message" | git mktag)
fi
git update-ref --no-deref "$ref" "$oid" ''
printf '%s\\0' "$oid"
git for-each-ref --format="$5" -- "$ref"`;

export async function createTag(ctx, { name, hash, message, annotated }) {
  if (!validOid(hash)) throw new Error(ERRORS[37]);
  if (annotated && !message?.trim()) throw new Error("Enter a tag message.");
  const fields = (await run(ctx, CREATE, [name, hash, annotated ? message : "", annotated ? "1" : "0", FORMAT],
    "Cannot create tag. Check the name, Git identity and repository permissions.")).split("\0");
  const [row] = localRows(fields, 1, []);
  if (row?.oid !== fields[0]) throw new Error(CHANGED);
  return row;
}

// Only an opaque fingerprint leaves the repository machine. Keep a sentinel
// so command substitution cannot hide extra empty URLs or trailing newlines.
const ENDPOINT = `git check-ref-format "refs/remotes/$remote/branch" || exit 33
fetch=$(git remote get-url --all -- "$remote" && printf .) || exit 33
url=\${fetch%$'\\n.'}
[[ -n $url && $url != *$'\\n'* && $url != *$'\\r'* ]] || exit 32
endpoint=$(printf '%s\\0' "$PWD" "$remote" "$url" | git hash-object --stdin)`;
const LIST = `remote=$1
${ENDPOINT}
printf '%s\\0' "$endpoint"
git ls-remote --tags -- "$remote"`;

const snapshots = new Map();
const TTL = 60 * 60 * 1000;

export function invalidateTags({ root, on }, remote) {
  for (const [key, entry] of snapshots) {
    if (entry.root === root && entry.on === (on ?? null) && (!remote || entry.remote === remote)) snapshots.delete(key);
  }
}

async function listRemote(ctx, remote) {
  const [endpoint, data] = (await run(ctx, LIST, [remote], "Cannot list remote tags. Check remote access.")).split("\0");
  const byName = new Map();
  for (const line of data.split("\n")) {
    if (!line) continue;
    const [, oid, name, peeled] = /^([0-9a-f]+)\trefs\/tags\/(.+?)(\^\{\})?$/.exec(line) || [];
    if (!name || !validOid(oid)) throw new Error("Cannot read the remote tag listing.");
    let row = byName.get(name);
    if (!row) {
      row = { name, oid: null, hash: null, type: "lightweight", subject: "", message: "", tagger: "", time: null,
        commitTime: null, remoteOid: null, status: "remote", endpoint };
      byName.set(name, row);
    }
    if (peeled) { row.type = "annotated"; row.hash = oid; }
    else { row.remoteOid = oid; row.hash ??= oid; }
  }
  return { rows: [...byName.values()], checkedAt: Date.now(), endpoint };
}

export async function remoteTags(ctx, remote, refresh = false) {
  const { root, on } = ctx, key = JSON.stringify([on ?? null, root, remote]);
  if (!refresh) {
    const cached = snapshots.get(key)?.result;
    if (cached && Date.now() - cached.checkedAt < TTL) return cached;
    if (cached) snapshots.delete(key);
    return null;
  }
  // An invalidated or superseded request must not repopulate the cache.
  const entry = { root, on: on ?? null, remote };
  snapshots.delete(key);
  snapshots.set(key, entry);
  if (snapshots.size > 32) snapshots.delete(snapshots.keys().next().value);
  try {
    entry.result = await listRemote(ctx, remote);
    return entry.result;
  } catch (error) {
    if (snapshots.get(key) === entry) snapshots.delete(key);
    throw error;
  }
}

const CHANGE = `op=$1 ref=refs/tags/$2 oid=$3 remote=$4 remoteOid=$5 expected=$6
git check-ref-format "$ref" || exit 35
if [[ $op != delete-remote ]]; then
  if git symbolic-ref -q "$ref" >/dev/null; then exit 31; fi
  if [[ $op = fetch ]]; then
    if git show-ref --verify --quiet -- "$ref"; then exit 36; fi
  else
    [[ $(git show-ref --verify --hash -- "$ref") = "$oid" ]] || exit 31
  fi
fi
if [[ $op = delete-local ]]; then
  git update-ref --no-deref -d "$ref" "$oid" || exit 31
  exit 0
fi
${ENDPOINT}
[[ -z $expected || $endpoint = "$expected" ]] || exit 33
if [[ $op = fetch ]]; then
  # Fetch to FETCH_HEAD, not the tag ref. Verify this process's porcelain
  # output, not a shared FETCH_HEAD file another fetch might have replaced.
  result=$(git fetch --porcelain --no-tags --no-prune --no-prune-tags --no-recurse-submodules \\
    --refmap= -- "$remote" "$ref")
  read -r flag old actual dest <<< "$result"
  [[ $actual = "$remoteOid" && $dest = FETCH_HEAD ]] || exit 31
  git update-ref --no-deref "$ref" "$remoteOid" '' || exit 31
  exit 0
fi
push=$(git remote get-url --push --all -- "$remote" && printf .) || exit 32
[[ $fetch = "$push" ]] || exit 32
# A push also updates local tracking refs. Do not let a mirror mapping
# delete a local tag (or a branch) during a remote-only deletion.
specs=$(git config --get-all "remote.$remote.fetch") || test $? = 1
while IFS= read -r spec; do
  [[ $spec = ^* || $spec != *:* ]] && continue
  src=\${spec%%:*}
  [[ $ref != \${src#+} ]] || exit 38
done <<< "$specs"
publish() {
  git -c "remote.$remote.mirror=false" -c push.pushOption= -c push.gpgSign=false push \\
    --no-follow-tags --recurse-submodules=no "$@" >/dev/null
}
if [[ $op = push ]]; then
  publish -- "$remote" "$oid:$ref"
else
  publish "--force-with-lease=$ref:$remoteOid" -- "$remote" ":$ref"
  if [[ $op = delete-both ]]; then git update-ref --no-deref -d "$ref" "$oid" || exit 34; fi
fi`;

const FAILURES = {
  push: "Cannot push tag. Check remote access and refresh remote tags. Existing tags will not be overwritten.",
  fetch: "Cannot fetch tag. Check remote access and refresh remote tags.",
  "delete-local": "Cannot delete the local tag.",
  "delete-remote": "Cannot delete the remote tag. Check remote access and refresh remote tags.",
  "delete-both": "Cannot confirm remote deletion. The local tag was kept. Check remote access and refresh remote tags.",
};

export async function changeTag(ctx, op, row, remote) {
  if (!Object.hasOwn(FAILURES, op)) throw new Error("Unknown tag action.");
  if (op !== "fetch" && op !== "delete-remote" && !validOid(row.oid)) throw new Error(CHANGED);
  if (op !== "push" && op !== "delete-local" && (!validOid(row.remoteOid) || !validOid(row.endpoint))) throw new Error(CHANGED);
  try {
    await run(ctx, CHANGE, [op, row.name, row.oid || "", remote || "", row.remoteOid || "", row.endpoint || ""], FAILURES[op]);
  } finally {
    if (op !== "delete-local") invalidateTags(ctx, remote);
  }
}
