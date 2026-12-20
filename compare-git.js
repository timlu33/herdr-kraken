const READ = ["--literal-pathspecs", "--no-optional-locks", "-c", "core.fsmonitor=false", "-c", "color.ui=never"];
const DIFF = ["diff", "--no-ext-diff", "--no-textconv", "--no-color"];
const NAMES = { heads: "Local", remotes: "Remote", tags: "Tag" };

async function git(exec, { root, on }, args, message) {
  const result = await exec("git", [...READ, ...args], { cwd: root, on, timeout: 60000 });
  if (result.code !== 0) throw new Error(message || result.stderr.trim() || `git ${args[0]} failed (exit ${result.code})`);
  return result.stdout;
}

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

function trackedArgs({ from, to }) {
  return [...DIFF, "--find-renames", "--ignore-submodules=none", ...(from === null ? ["-R", to] : to === null ? [from] : [from, to])];
}

export function diffArgs(snapshot, file) {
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
function readStats(output) {
  const records = output.split("\0"), files = [];
  let i = 0, added = 0, deleted = 0;
  while (records[i].startsWith(":")) {
    const header = records[i++], status = header[header.lastIndexOf(" ") + 1];
    const file = { status, path: records[i++] };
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

export async function compareRevisions(exec, ctx) {
  const { left, right, mode = "direct" } = ctx;
  const working = left.ref === null || right.ref === null;
  if (mode !== "direct" && mode !== "merge") throw new Error("Unknown comparison mode.");
  if (working && mode === "merge") throw new Error("Merge Base requires two commits, not the working tree.");
  if (left.ref === null && right.ref === null) throw new Error("Choose at least one commit to compare with the working tree.");
  const [leftSha, rightSha] = await Promise.all([resolve(exec, ctx, left), resolve(exec, ctx, right)]);
  const snapshot = { from: leftSha, to: rightSha, leftSha, rightSha, mode };
  if (leftSha === rightSha) return { ...snapshot, commits: 0, files: [], added: 0, deleted: 0 };
  if (mode === "merge") {
    snapshot.from = (await git(exec, ctx, ["merge-base", leftSha, rightSha],
      "No common ancestor found. Check the branch history or use Direct Compare.")).trim();
  }
  const [stats, count, others] = await Promise.all([
    git(exec, ctx, [...trackedArgs(snapshot), "--raw", "--numstat", "-z", "--"]),
    working ? null : git(exec, ctx, ["rev-list", "--count", `${leftSha}..${rightSha}`, "--"]),
    working ? git(exec, ctx, ["ls-files", "--others", "--exclude-standard", "-z"]) : null,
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
