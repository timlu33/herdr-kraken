import { exec } from "herdr";
import { displayFlags } from "../diff/diff-display.js";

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

export async function fileDiff(c, a, b, options = {}) {
  const diff = [...DIFF, ...displayFlags(options)];
  const [from, to] = await Promise.all([side(c, a), side(c, b)]);
  if (!from && !to) return "";
  if (from?.hash == null && to?.hash == null) {
    return git(c, [...diff, "--no-index", "--", from ? `./${from.path}` : "/dev/null", to ? `./${to.path}` : "/dev/null"], 1);
  }
  if (!from || !to) {
    const file = from ?? to;
    // Compute the repository's empty tree ID without writing an object (SHA-1 or SHA-256).
    const empty = (await git(c, ["hash-object", "-t", "tree", "/dev/null"])).trim();
    return git(c, [...diff, "--no-renames", from?.hash ?? empty, to?.hash ?? empty, "--", file.path]);
  }
  if (from.hash === null || to.hash === null) {
    const reverse = from.hash === null, commit = reverse ? to : from, work = reverse ? from : to;
    // Blob vs file includes staged, unstaged and even untracked worktree content.
    return git(c, [...diff, ...(reverse ? ["-R"] : []), `${commit.hash}:${commit.path}`, "--", work.path]);
  }
  if (from.path !== to.path) {
    const rename = await git(c, [...diff, "--find-renames", "--diff-filter=R", from.hash, to.hash, "--", from.path, to.path]);
    if (rename) return rename;
  }
  // A distant revision may have reused the old name or fallen below Git's
  // rename threshold. Compare only the two selected blobs, never both trees.
  return git(c, [...diff, `${from.hash}:${from.path}`, `${to.hash}:${to.path}`, "--"]);
}

// With core.quotePath=false Git only escapes ASCII controls, quotes and backslashes.
function blamePath(value) {
  if (!value.startsWith('"')) return value;
  const escapes = { a: "\x07", b: "\b", t: "\t", n: "\n", v: "\v", f: "\f", r: "\r" };
  return value.slice(1, -1).replace(/\\([0-7]{3}|.)/g, (_, code) =>
    code.length === 3 ? String.fromCharCode(parseInt(code, 8)) : escapes[code] ?? code);
}

export async function blame(c, version, ignoreWhitespace = false) {
  const file = await side(c, version);
  if (!file?.hash) throw new Error("Select an existing committed file.");
  const raw = await git(c, ["-c", "core.quotePath=false", "blame", "--porcelain", "--no-textconv",
    ...(ignoreWhitespace ? ["-w"] : []), file.hash, "--", file.path]);
  if (raw.includes("\0")) throw new Error("Binary file · no blame available");
  const lines = raw.split("\n"), commits = new Map(), rows = [];
  for (let i = 0; i < lines.length - 1;) {
    const [hash, original, number] = lines[i++].split(" ");
    if (+number !== rows.length + 1) throw new Error("Incomplete blame output.");
    let commit = commits.get(hash);
    if (!commit || lines[i]?.startsWith("filename ") || lines[i]?.startsWith("previous ")) {
      commit = { ...commit, hash, previous: null };
      commits.set(hash, commit);
    }
    while (i < lines.length && !lines[i].startsWith("\t")) {
      const field = lines[i++], at = field.indexOf(" "), value = field.slice(at + 1);
      switch (field.slice(0, at)) {
        case "author": commit.author = value; break;
        case "author-time": commit.time = Number(value) * 1000; break;
        case "summary": commit.subject = value; break;
        case "filename": commit.path = blamePath(value); break;
        case "previous": commit.previous = { hash: value.slice(0, hash.length), path: blamePath(value.slice(hash.length + 1)) }; break;
      }
    }
    if (!commit.path || i >= lines.length) throw new Error("Incomplete blame output.");
    rows.push({ commit, original: +original, start: rows.at(-1)?.commit.hash !== hash, text: lines[i++].slice(1).replace(/\r$/, "") });
  }
  return { ...file, rows };
}

// Git reports the origin line in the introducing commit, not in its parent.
// Inside a replacement use the corresponding old line, or the insertion boundary.
export async function previousLine(c, { commit, original }) {
  const patch = await git(c, [...DIFF, "--unified=0", `${commit.previous.hash}:${commit.previous.path}`, `${commit.hash}:${commit.path}`, "--"]);
  let shift = 0;
  for (const match of patch.matchAll(/^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/gm)) {
    const old = +match[1], removed = Number(match[2] ?? 1), next = +match[3], added = Number(match[4] ?? 1);
    if (original < next || (!added && original === next)) break;
    if (original < next + added) return Math.max(1, old + Math.min(original - next, Math.max(0, removed - 1)));
    shift += removed - added;
  }
  return original + shift;
}
