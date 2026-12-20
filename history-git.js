import { exec } from "herdr";

const READ = ["--literal-pathspecs", "--no-optional-locks", "-c", "core.fsmonitor=false", "-c", "color.ui=never"];
const PLAIN = ["--no-ext-diff", "--no-textconv", "--no-color"];
const DIFF = ["diff", ...PLAIN];

async function run({ root, on }, command, args, allowed) {
  const result = await exec(command, args, { cwd: root, on, timeout: 60000 });
  if (result.code !== 0 && result.code !== allowed) {
    throw new Error(result.stderr.trim() || `${command} failed (exit ${result.code})`);
  }
  return result.stdout;
}

const git = (c, args, allowed) => run(c, "git", [...READ, ...args], allowed);

function checkPath(path) {
  if (!path || path.split("/").some(part => !part || part === "." || part === "..")) throw new Error("Invalid file path.");
}

async function revision(c, hash) {
  if (hash === "HEAD") return (await git(c, ["rev-parse", "--verify", "--quiet", "HEAD"], 1)).trim();
  if (!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/i.test(hash)) throw new Error("Invalid file revision.");
  return hash;
}

export async function history(c, follow = true) {
  let path = follow ? c.historyPath ?? c.path : c.path;
  checkPath(path);
  const start = await revision(c, c.hash);
  if (!start) return []; // unborn HEAD
  const output = await git(c, ["log", ...PLAIN, "--no-show-signature", "--no-notes", "--root", "--diff-merges=first-parent",
    ...(follow ? ["--follow", "--find-renames"] : ["--no-follow", "--no-renames"]),
    "--format=%H%x00%P%x00%h%x00%an%x00%ar%x00%s", "--raw", "--numstat", "-z", start, "--", path]);
  // --raw and --numstat share a queue. A path can also match a former directory;
  // consume every pair, but only retain the file at its name in that commit.
  const fields = output.split("\0"), rows = [];
  let i = 0;
  while (fields[i]) {
    const hash = fields[i++], parent = fields[i++].split(" ", 1)[0] || null;
    const short = fields[i++], author = fields[i++], date = fields[i++], subject = fields[i++];
    const files = [];
    while (/^\n?:/.test(fields[i])) {
      const header = fields[i++], status = header[header.lastIndexOf(" ") + 1];
      const file = { status, path: fields[i++] };
      if (status === "R" || status === "C") {
        file.oldPath = file.path;
        file.path = fields[i++];
      }
      files.push(file);
    }
    for (const file of files) {
      const [plus, minus] = fields[i++].split("\t", 2);
      if (file.oldPath) i += 2; // numstat's empty pathname, then both NUL-delimited names
      if (file.path !== path) continue;
      rows.push({ hash, short, subject, author, date, parent, ...file, deletedFile: file.status === "D",
        added: plus === "-" ? 0 : Number(plus), deleted: minus === "-" ? 0 : Number(minus) });
      if (file.oldPath) path = file.oldPath;
    }
  }
  return rows;
}

// Never read through a directory symlink. A symlink at the leaf is itself the
// file Git tracks; compare the link text, not the contents of its target.
const WORK_KIND = `
dir=$1
while [[ $dir = */* ]]; do
  dir=\${dir%/*}
  if [[ -L $dir ]]; then echo 'Cannot read through a symbolic link.' >&2; exit 1; fi
done
if [[ -L $1 ]]; then printf link
elif [[ -f $1 ]]; then printf file
elif [[ -e $1 && ! -d $1 ]]; then echo 'Not a regular file.' >&2; exit 1
fi`;

async function side(c, { hash, path, deleted }) {
  if (deleted === true) return null;
  checkPath(path);
  if (hash === null) {
    const kind = await run(c, "bash", ["-c", WORK_KIND, "git-tree-file", path]);
    return kind ? { hash, path, kind } : null;
  }
  const sha = await revision(c, hash);
  // A historical path may no longer exist at the current tip.
  if (hash === "HEAD") {
    if (!sha) return null;
    const entry = await git(c, ["ls-tree", "-z", sha, "--", path]);
    if (!entry || entry.startsWith("040000 ")) return null;
  }
  return { hash: sha, path };
}

export async function fullFile(c, version) {
  const file = await side(c, version);
  if (!file) throw new Error("File does not exist in this version.");
  const text = file.hash !== null ? await git(c, ["cat-file", "blob", `${file.hash}:${file.path}`])
    : file.kind === "link" ? await run(c, "readlink", ["-n", `./${file.path}`]) : await run(c, "cat", [`./${file.path}`]);
  if (text.includes("\0")) throw new Error("Binary file · no text preview");
  return text;
}

export async function fileDiff(c, a, b) {
  const [from, to] = await Promise.all([side(c, a), side(c, b)]);
  if (!from && !to) return "";
  if (from?.hash == null && to?.hash == null) {
    return git(c, [...DIFF, "--no-index", "--", from ? `./${from.path}` : "/dev/null", to ? `./${to.path}` : "/dev/null"], 1);
  }
  if (!from || !to) {
    const file = from ?? to;
    // Compute the repository's empty tree ID without writing an object (SHA-1 or SHA-256).
    const empty = (await git(c, ["hash-object", "-t", "tree", "/dev/null"])).trim();
    return git(c, [...DIFF, "--no-renames", from?.hash ?? empty, to?.hash ?? empty, "--", file.path]);
  }
  if (from.hash === null || to.hash === null) {
    const reverse = from.hash === null, commit = reverse ? to : from, work = reverse ? from : to;
    // Blob vs file includes staged, unstaged and even untracked worktree content.
    return git(c, [...DIFF, ...(reverse ? ["-R"] : []), `${commit.hash}:${commit.path}`, "--", work.path]);
  }
  if (from.path !== to.path) {
    const rename = await git(c, [...DIFF, "--find-renames", "--diff-filter=R", from.hash, to.hash, "--", from.path, to.path]);
    if (rename) return rename;
  }
  // A distant revision may have reused the old name or fallen below Git's
  // rename threshold. Compare only the two selected blobs, never both trees.
  return git(c, [...DIFF, `${from.hash}:${from.path}`, `${to.hash}:${to.path}`, "--"]);
}
