import { DIFF, PLAIN } from "../git/options.js";
import { gitRead } from "../git/client.js";
const NAMES = { heads: "Local", remotes: "Remote", tags: "Tag" };

const git = (exec, ctx, args, message) => gitRead(exec, ctx, args, { message });

export async function listRevisions(exec, ctx) {
  const output = await git(exec, ctx, ["for-each-ref", "--format=%(refname) %(symref)", "refs/heads", "refs/remotes", "refs/tags"]);
  const revisions = [];
  for (const line of output.split("\n")) {
    if (!line) continue;
    const [ref, target] = line.split(" ");
    const slash = ref.indexOf("/", 5), kind = ref.slice(5, slash);
    if (kind === "remotes" && target && ref.endsWith("/HEAD")) continue;
    revisions.push({ ref, label: `${NAMES[kind]} · ${ref.slice(slash + 1)}` });
  }
  return revisions;
}

async function resolve(exec, ctx, { ref }) {
  if (ref === null) return null;
  const error = `Cannot resolve ${ref} to a commit. Refresh and select another revision.`;
  let sha = ref;
  if (ref === "HEAD" || /^refs\/(heads|remotes|tags)\//.test(ref)) {
    // Match exactly: a deleted branch must not silently resolve to a similarly named tag.
    sha = (await git(exec, ctx, ["show-ref", "--verify", "--hash", "--", ref], error)).trim();
  } else if (!/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/i.test(ref)) throw new Error(error);
  // Peel annotated tags, and reject missing objects and non-commit tags.
  return (await git(exec, ctx, ["rev-parse", "--verify", "--end-of-options", `${sha}^{commit}`], error)).trim();
}

function trackedArgs({ from, to, sparse }) {
  return [...DIFF, sparse ? "--no-renames" : "--find-renames", "--ignore-submodules=none",
    ...(from === null ? ["-R", to] : to === null ? [from] : [from, to])];
}

// Compare exactly U's paths to live files, even ignored/untracked ones. A
// private index seeded from U gives Git the right tracked set, without adding
// files, refreshing the user's index, or following a directory symlink.
const SPARSE_WORK = `set -eu
dir=$(mktemp -d)
trap 'rm -f "$dir/index" "$dir/index.lock"; rmdir "$dir"' EXIT
export GIT_INDEX_FILE="$dir/index" GIT_NO_REPLACE_OBJECTS=1
git --no-optional-locks -c core.fsmonitor=false -c core.splitIndex=false read-tree --no-sparse-checkout "$1"
shift
git -c core.splitIndex=false -c core.sparseCheckout=false "$@"`;

export function comparisonExec(exec, snapshot) {
  if (snapshot?.sparse && (snapshot.from === null || snapshot.to === null)) {
    return (_cmd, args, opts) => exec("bash", ["-c", SPARSE_WORK, "git-tree-extra", snapshot.from ?? snapshot.to, ...args], opts);
  }
  if (snapshot?.exact) return (cmd, args, opts) => exec(cmd, ["--no-replace-objects", ...args], opts);
  return exec;
}

export function diffArgs(snapshot, file) {
  if (!("from" in snapshot)) {
    return ["diff-tree", ...PLAIN, "--root", "-r", "-p", "--no-commit-id", snapshot.to, "--", file.path];
  }
  if (file.untracked) {
    // A bare '-' means stdin to --no-index, even after '--'.
    const path = `./${file.path}`;
    return [...DIFF, "--no-index", "--", ...(snapshot.from === null ? [path, "/dev/null"] : ["/dev/null", path])];
  }
  // A path can also match a directory on the opposite side of a file/directory swap.
  return [...trackedArgs(snapshot), `--diff-filter=${file.status}`, "--", ...(file.oldPath ? [file.oldPath] : []), file.path];
}

// --raw and --numstat emit the same queue in order. Consume NUL-delimited paths
// separately from headers: tabs and newlines are legal in either rename path.
export function readStats(output, withModes = false) {
  const records = output.split("\0"), files = [];
  let i = 0, added = 0, deleted = 0;
  while (records[i].startsWith(":")) {
    const header = records[i++], status = header[header.lastIndexOf(" ") + 1];
    const file = { status, path: records[i++] };
    if (withModes) {
      file.oldMode = header.slice(1, 7);
      file.newMode = header.slice(8, 14);
    }
    if (status === "R" || status === "C") {
      file.oldPath = file.path;
      file.path = records[i++];
    }
    files.push(file);
  }
  for (const file of files) {
    const [plus, minus] = records[i++].split("\t", 2);
    if (file.oldPath) i += 2; // empty numstat path followed by old and new names
    file.added = plus === "-" ? null : Number(plus);
    file.deleted = minus === "-" ? null : Number(minus);
    added += file.added ?? 0;
    deleted += file.deleted ?? 0;
  }
  return { files, added, deleted };
}

async function sparseChanges(exec, ctx, snapshot) {
  const args = [...trackedArgs(snapshot), "--raw", "--numstat", "-z"];
  const run = comparisonExec(exec, snapshot);
  if (snapshot.from === null || snapshot.to === null || (ctx.left.sparse && ctx.right.sparse)) {
    return readStats(await git(run, ctx, [...args, "--"]));
  }
  // A sparse snapshot vs. a project is not a whole-tree diff. A literal file
  // can also name a directory on the project side; exclude all such children.
  const left = ctx.left.sparse, oid = left ? snapshot.from : snapshot.to;
  const paths = (await git(run, ctx, ["ls-tree", "-r", "--name-only", "-z", oid])).split("\0");
  if (paths.pop() !== "") throw new Error("The extra files list is incomplete. Refresh and try again.");
  const changes = { files: [], added: 0, deleted: 0 };
  let start = 0;
  while (start < paths.length) {
    // Bound both UTF-8 argv bytes and the number of argument pointers.
    let end = start, size = 0;
    while (end < paths.length && size < 32000 && end - start < 1024) size += paths[end++].length;
    const part = readStats(await git(run, ctx, [...args, left ? "--diff-filter=a" : "--diff-filter=d", "--", ...paths.slice(start, end)]));
    for (const file of part.files) changes.files.push(file);
    changes.added += part.added;
    changes.deleted += part.deleted;
    start = end;
  }
  return changes;
}

export async function compareRevisions(exec, ctx) {
  const { left, right, mode = "direct" } = ctx;
  const working = left.ref === null || right.ref === null;
  if (mode !== "direct" && mode !== "merge") throw new Error("Unknown comparison mode.");
  if (working && mode === "merge") throw new Error("Merge Base requires two commits, not the working tree.");
  if (left.ref === null && right.ref === null) throw new Error("Choose at least one commit to compare with the working tree.");
  const exact = left.exact || right.exact, sparse = left.sparse || right.sparse;
  if (sparse && mode !== "direct") throw new Error("Extra files support Direct comparison only.");
  const run = comparisonExec(exec, { exact });
  const [leftSha, rightSha] = await Promise.all([resolve(run, ctx, left), resolve(run, ctx, right)]);
  const snapshot = { from: leftSha, to: rightSha, leftSha, rightSha, mode };
  if (exact) snapshot.exact = true;
  if (sparse) {
    snapshot.sparse = true;
    return { ...snapshot, ...await sparseChanges(exec, ctx, snapshot), commits: null };
  }
  if (leftSha === rightSha) return { ...snapshot, commits: 0, files: [], added: 0, deleted: 0 };
  if (mode === "merge") {
    snapshot.from = (await git(run, ctx, ["merge-base", leftSha, rightSha],
      "No common ancestor found. Check the branch history or use Direct Compare.")).trim();
  }
  const [stats, count, others] = await Promise.all([
    git(run, ctx, [...trackedArgs(snapshot), "--raw", "--numstat", "-z", "--"]),
    working ? null : git(run, ctx, ["rev-list", "--count", `${leftSha}..${rightSha}`, "--"]),
    working ? git(run, ctx, ["ls-files", "--others", "--exclude-standard", "-z"]) : null,
  ]);
  const changes = readStats(stats);
  // Untracked files are outside Git's diff queue. Read their content only on selection.
  if (others) {
    for (const path of others.split("\0")) {
      if (!path || path.endsWith("/")) continue; // do not recurse into embedded repositories
      changes.files.push({ path, status: leftSha === null ? "D" : "A", untracked: true, added: null, deleted: null });
    }
  }
  return { ...snapshot, ...changes, commits: working ? null : Number(count) };
}
