import { exec } from "herdr";

const GIT = ["--literal-pathspecs", "--no-optional-locks", "-c", "core.fsmonitor=false", "-c", "color.ui=never"];
const UNMERGED = new Set(["DD", "AU", "UD", "UA", "DU", "AA", "UU"]);
const staged = (file) => file.index !== " " && file.index !== "?";
const unstaged = (file) => file.untracked || file.worktree !== " ";

function failure(command, result) {
  const detail = (result.stderr || result.stdout || "").trim();
  return new Error(`${command}: ${detail || `failed (exit ${result.code})`}`);
}

async function git(root, on, args, allowed = []) {
  const result = await exec("git", [...GIT, ...args], { cwd: root, on, timeout: 60000 });
  if (result.code !== 0 && !allowed.includes(result.code)) throw failure(`git ${args[0]}`, result);
  return result;
}

export async function readChanges(root, on) {
  const result = await git(root, on, ["status", "--porcelain=v1", "-z", "--branch", "--no-renames", "--untracked-files=all", "--ignore-submodules=none"]);
  const records = result.stdout.split("\0"), files = [];
  let branch = "HEAD";
  for (let i = 0; i < records.length; i++) {
    const record = records[i];
    if (!record) continue;
    if (record.startsWith("## ")) {
      branch = record.slice(3).replace(/^(?:No commits yet on |Initial commit on )/, "").split("...")[0];
      if (branch === "HEAD (no branch)") branch = "HEAD (detached)";
      continue;
    }
    const xy = record.slice(0, 2);
    if (xy !== "!!") files.push({
      path: record.slice(3), index: xy[0], worktree: xy[1],
      untracked: xy === "??", conflict: UNMERGED.has(xy),
    });
    // In -z output a rename/copy's destination comes first, then its old path as a separate record.
    if (xy.includes("R") || xy.includes("C")) i++;
  }
  return { branch, files };
}

// Hash full blob IDs, modes and literal paths on the repo machine. Status
// letters alone cannot distinguish two different staged edits of one file.
const SNAPSHOT = `set -eo pipefail
ref=$(git symbolic-ref -q HEAD || test $? = 1)
head=$(git rev-parse --verify --quiet HEAD || test $? = 1)
index=$(git diff --cached --raw --no-abbrev --no-renames --no-ext-diff --no-textconv --ignore-submodules=none -z -- | git hash-object --stdin)
printf '%s\\n%s\\n%s' "$ref" "$head" "$index"`;

export async function stagedSnapshot(root, on) {
  const r = await exec("bash", ["-c", SNAPSHOT], { cwd: root, on, timeout: 60000 });
  if (r.code !== 0) throw failure("Read staged snapshot", r);
  const [ref, head, index] = r.stdout.split("\n");
  if (!index) throw new Error("Cannot read the staged snapshot.");
  return { ref, head, id: r.stdout };
}

export async function draftSource(root, on, expected) {
  const tree = (await git(root, on, ["write-tree"])).stdout.trim();
  const current = await stagedSnapshot(root, on);
  if (current.id !== expected.id) throw new Error("HEAD or staged content changed. Refresh before generating a message.");
  const base = current.head || (await git(root, on, ["hash-object", "-t", "tree", "-w", "/dev/null"])).stdout.trim();
  if ((await git(root, on, ["diff", "--quiet", base, tree, "--"], [1])).code === 0) throw new Error("No staged changes.");
  return { base, tree };
}

export async function amendPreview(root, on, snapshot) {
  if (!snapshot.head) throw new Error("No commit to amend.");
  const [message, remotes] = await Promise.all([
    git(root, on, ["show", "-s", "--no-show-signature", "--no-notes", "--format=%B", snapshot.head]),
    git(root, on, ["for-each-ref", "--count=1", `--contains=${snapshot.head}`, "--format=%(refname:short)", "refs/remotes"]),
  ]);
  return { ...snapshot, message: message.stdout.trimEnd(), remote: remotes.stdout.trim() };
}

// Never stage here: only the index the user already prepared is committed.
export async function commitStaged(root, on, message, expected, mode = "commit") {
  if (!["commit", "amend", "keep"].includes(mode)) throw new Error("Unknown commit mode.");
  if (mode !== "keep" && !message.trim()) throw new Error("Enter a commit message.");
  if (mode !== "commit" && !expected.head) throw new Error("No commit to amend.");
  const { files } = await readChanges(root, on);
  if (files.some(f => f.conflict)) throw new Error("Resolve conflicts before committing.");
  if (!files.some(f => !f.untracked && staged(f))) throw new Error("No staged changes to commit.");
  if ((await stagedSnapshot(root, on)).id !== expected.id) throw new Error("HEAD or staged content changed. Review again before committing.");
  const result = await exec("env", ["GIT_TERMINAL_PROMPT=0", "GIT_EDITOR=false", "GIT_SEQUENCE_EDITOR=false",
    "GIT_ASKPASS=false", "SSH_ASKPASS=false", "git", ...GIT, "-c", "credential.interactive=false",
    "commit", "--no-interactive", ...(mode === "commit" ? [] : ["--amend"]),
    ...(mode === "keep" ? ["--no-edit"] : ["-m", message])], { cwd: root, on, timeout: 120000 });
  if (result.code !== 0) throw failure("git commit", result);
}

async function unstage(root, on, paths) {
  const head = await git(root, on, ["rev-parse", "--verify", "--quiet", "HEAD"], [1]);
  if (head.code === 0) await git(root, on, ["restore", "--staged", "--source=HEAD", "--", ...paths]);
  else await git(root, on, ["rm", "--cached", "--force", "--ignore-unmatch", "-r", "--", ...paths]);
}

async function checkDiscardPath(root, on, file) {
  // --untracked-files=all reports individual files, except opaque embedded repositories.
  if (file.path.endsWith("/")) throw new Error("Cannot discard a nested repository or directory.");
  if (!file.untracked) {
    const index = await git(root, on, ["ls-files", "--stage", "-z", "--", file.path]);
    if (index.stdout.split("\0").some(entry => entry.startsWith("160000 "))) {
      throw new Error("Cannot discard submodule changes.");
    }
  }
  // A previously tracked directory may since have become a repository. Check its closest
  // existing parent; deleted directories are skipped so restore can recreate their files.
  let parent = file.path.slice(0, Math.max(0, file.path.lastIndexOf("/")));
  while (parent) {
    const directory = await exec("test", ["-d", parent], { cwd: root, on, timeout: 30000 });
    if (directory.code === 0) break;
    if (directory.code !== 1) throw failure("Cannot inspect file directory", directory);
    parent = parent.slice(0, Math.max(0, parent.lastIndexOf("/")));
  }
  if (parent) {
    const prefix = await git(root, on, ["-C", parent, "rev-parse", "--show-prefix"]);
    if (prefix.stdout !== `${parent}/\n`) throw new Error("Cannot discard files inside a nested repository.");
  }
}

async function discard(root, on, file) {
  if (file.conflict) throw new Error("Cannot discard a conflicted file.");
  if (!unstaged(file)) throw new Error("Only unstaged changes can be discarded.");
  const { files } = await readChanges(root, on);
  const entries = files.filter(entry => entry.path === file.path);
  if (entries.some(entry => entry.conflict)) throw new Error("Cannot discard a conflicted file.");
  const current = entries.find(entry => entry.index === file.index && entry.worktree === file.worktree
    && entry.untracked === file.untracked && entry.conflict === file.conflict);
  if (!current) throw new Error("File status changed; refresh before discarding changes.");
  await checkDiscardPath(root, on, current);
  // The index, not HEAD, is the source: discarding must never erase already staged edits.
  await git(root, on, current.untracked
    ? ["clean", "-f", "--", current.path]
    : ["restore", "--worktree", "--", current.path]);
}

export async function applyChange(root, on, op, selection) {
  if (op === "discard") return discard(root, on, selection);
  if (op !== "stage" && op !== "unstage") throw new Error(`Unknown worktree operation: ${op}`);
  const { files } = await readChanges(root, on);
  const current = new Map(files.filter(op === "stage" ? unstaged : staged).map(f => [f.path, f]));
  const paths = selection.map(f => {
    const now = current.get(f.path);
    if (!now || now.conflict || now.index !== f.index || now.worktree !== f.worktree || f.path.endsWith("/")) {
      throw new Error(`Cannot ${op} ${f.path}. Refresh and check for conflicts or nested repositories.`);
    }
    return f.path;
  });
  if (!paths.length) throw new Error("No files selected.");
  if (op === "unstage") return unstage(root, on, paths);
  await git(root, on, ["add", "--all", "--", ...paths]);
}
