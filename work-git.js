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

// Never stage here: only the index the user already prepared is committed.
export async function commitStaged(root, on, message) {
  if (!message.trim()) throw new Error("Enter a commit message.");
  const { files } = await readChanges(root, on);
  if (files.some(f => f.conflict)) throw new Error("Resolve conflicts before committing.");
  if (!files.some(f => !f.untracked && staged(f))) throw new Error("No staged changes to commit.");
  const result = await exec("env", ["GIT_TERMINAL_PROMPT=0", "GIT_EDITOR=false", "GIT_SEQUENCE_EDITOR=false",
    "GIT_ASKPASS=false", "SSH_ASKPASS=false", "git", ...GIT, "-c", "credential.interactive=false",
    "commit", "--no-interactive", "-m", message], { cwd: root, on, timeout: 120000 });
  if (result.code !== 0) throw failure("git commit", result);
}

async function unstage(root, on, path) {
  const head = await git(root, on, ["rev-parse", "--verify", "--quiet", "HEAD"], [1]);
  if (head.code === 0) await git(root, on, ["restore", "--staged", "--source=HEAD", "--", path]);
  else await git(root, on, ["rm", "--cached", "--force", "--ignore-unmatch", "-r", "--", path]);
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

export async function applyChange(root, on, op, file) {
  switch (op) {
    case "stage":
      if (unstaged(file)) await git(root, on, ["add", "--all", "--", file.path]);
      return;
    case "stageAll": {
      const { files } = await readChanges(root, on);
      if (files.some(unstaged)) await git(root, on, ["add", "--all", "--", "."]);
      return;
    }
    case "unstage":
      if (staged(file)) await unstage(root, on, file.path);
      return;
    case "unstageAll": {
      const { files } = await readChanges(root, on);
      if (files.some(staged)) await unstage(root, on, ".");
      return;
    }
    case "discard":
      await discard(root, on, file);
      return;
    default:
      throw new Error(`Unknown worktree operation: ${op}`);
  }
}
