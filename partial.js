import { exec } from "herdr";

const GIT = ["--literal-pathspecs", "--no-optional-locks", "-c", "core.fsmonitor=false", "-c", "color.ui=never"];
const DIFF = ["diff", "--no-ext-diff", "--no-textconv", "--no-color", "--no-renames"];
const MARKER = "\\ No newline at end of file";
const HUNK = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@(.*)$/;
const invalid = (reason) => new Error(`Cannot partially apply this diff: ${reason}`);

function coordinates(header) {
  const m = HUNK.exec(header);
  if (!m) throw invalid("invalid hunk header.");
  const [oldStart, oldCount, newStart, newCount] = [m[1], m[2] ?? "1", m[3], m[4] ?? "1"].map(Number);
  if (![oldStart, oldCount, newStart, newCount].every(Number.isSafeInteger) ||
      (oldCount && !oldStart) || (newCount && !newStart) || (!oldCount && !newCount)) throw invalid("invalid hunk coordinates.");
  return { oldStart, oldCount, newStart, newCount, suffix: m[5] };
}

function validate(parsed) {
  if (!parsed || !Array.isArray(parsed.header) || !Array.isArray(parsed.hunks) || !parsed.hunks.length) throw invalid("no text hunks.");
  const header = parsed.header;
  if (!header.every(line => typeof line === "string") || !header[0]?.startsWith("diff --git ")) throw invalid("expected a single-file Git diff.");
  let before = null, after = null, created = false, deleted = false;
  const metadata = new Set();
  for (let i = 1; i < header.length; i++) {
    const line = header[i];
    if (line.startsWith("--- ") && before === null) before = line.slice(4);
    else if (line.startsWith("+++ ") && after === null) after = line.slice(4);
    else if (/^(?:old mode|new mode|new file mode|deleted file mode) 100(?:644|755)$/.test(line)) {
      const name = line.slice(0, line.lastIndexOf(" "));
      if (metadata.has(name)) throw invalid("duplicate file modes.");
      metadata.add(name);
      if (name === "new file mode") created = true;
      if (name === "deleted file mode") deleted = true;
    } else if (/^index [0-9a-f]+\.\.[0-9a-f]+(?: 100(?:644|755))?$/.test(line) && !metadata.has("index")) metadata.add("index");
    else throw invalid("binary, conflicted, renamed, symlink, submodule, or unsupported headers.");
  }
  const path = (value, prefix) => typeof value === "string" && (value.startsWith(prefix) || value.startsWith(`\"${prefix}`));
  if (!(before === "/dev/null" || path(before, "a/")) || !(after === "/dev/null" || path(after, "b/")) ||
      created !== (before === "/dev/null") || deleted !== (after === "/dev/null") || (created && deleted) ||
      metadata.has("old mode") !== metadata.has("new mode") ||
      ((created || deleted) && metadata.has("old mode")) ||
      header[header.length - 2] !== "--- " + before || header[header.length - 1] !== "+++ " + after ||
      (!created && !deleted && otherSide(before, "a/", "b/") !== after)) throw invalid("unsupported file paths or file modes.");
  if ((created || deleted) && parsed.hunks.length !== 1) throw invalid("a created or deleted file must contain exactly one hunk.");
  let oldEnd = 0, newEnd = 0, oldEOF = false, newEOF = false;
  for (const hunk of parsed.hunks) {
    const c = coordinates(hunk.header);
    const oldBoundary = c.oldStart - (c.oldCount ? 1 : 0), newBoundary = c.newStart - (c.newCount ? 1 : 0);
    if (oldBoundary < oldEnd || newBoundary < newEnd || oldBoundary - oldEnd !== newBoundary - newEnd ||
        !Array.isArray(hunk.lines) || !hunk.lines.every(line => typeof line === "string")) throw invalid("overlapping or malformed hunks.");
    if ((created && (c.oldStart !== 0 || c.oldCount !== 0 || c.newStart !== 1)) ||
        (deleted && (c.newStart !== 0 || c.newCount !== 0 || c.oldStart !== 1))) throw invalid("invalid created or deleted file hunk.");
    let old = 0, next = 0, previous = null;
    for (const line of hunk.lines) {
      if (line === MARKER) {
        if (!previous) throw invalid("misplaced no-newline marker.");
        if (previous !== "+") oldEOF = true;
        if (previous !== "-") newEOF = true;
        previous = null;
        continue;
      }
      const kind = line[0];
      if (![" ", "+", "-"].includes(kind) || (kind !== "+" && oldEOF) || (kind !== "-" && newEOF)) throw invalid("malformed lines or no-newline markers.");
      if (kind !== "+") old++;
      if (kind !== "-") next++;
      previous = kind;
    }
    if (old !== c.oldCount || next !== c.newCount || !hunk.lines.some(line => line[0] === "+" || line[0] === "-")) throw invalid("hunk counts do not match its changes.");
    oldEnd = oldBoundary + old;
    newEnd = newBoundary + next;
  }
  return { created, deleted, before, after };
}

/** Parse a complete, single-file unified Git diff without changing its line bytes. */
export function parsePatch(text) {
  if (typeof text !== "string" || text.includes("\0") || !text.endsWith("\n")) throw invalid("incomplete or binary diff.");
  const parsed = { header: [], hunks: [] };
  let current = null;
  for (const line of text.slice(0, -1).split("\n")) {
    if (line.startsWith("@@")) {
      coordinates(line);
      current = { header: line, lines: [] };
      parsed.hunks.push(current);
    } else if (current) current.lines.push(line);
    else parsed.header.push(line);
  }
  validate(parsed);
  return parsed;
}

function otherSide(path, from, to) {
  return path.startsWith('"') ? `"${to}${path.slice(from.length + 1)}` : to + path.slice(from.length);
}

function selectedPatch(parsed, hunkIndex, lineIndex, reverse) {
  const info = validate(parsed);
  if (!Number.isInteger(hunkIndex) || hunkIndex < 0 || hunkIndex >= parsed.hunks.length) throw invalid("invalid hunk selection.");
  const hunk = parsed.hunks[hunkIndex], c = coordinates(hunk.header);
  if (lineIndex !== null && (!Number.isInteger(lineIndex) || !["+", "-"].includes(hunk.lines[lineIndex]?.[0]))) throw invalid("select an added or removed line.");
  let first = lineIndex, last = lineIndex;
  if (lineIndex !== null) {
    // A contiguous -/+ block is one replacement; never stage only half of it.
    const changed = line => line === MARKER || line?.[0] === "+" || line?.[0] === "-";
    while (first > 0 && changed(hunk.lines[first - 1])) first--;
    while (last + 1 < hunk.lines.length && changed(hunk.lines[last + 1])) last++;
    let added = false, removed = false;
    for (let i = first; i <= last; i++) {
      added ||= hunk.lines[i][0] === "+";
      removed ||= hunk.lines[i][0] === "-";
    }
    if (!added || !removed) first = last = lineIndex;
  }
  const lines = [];
  let kept = false;
  for (let i = 0; i < hunk.lines.length; i++) {
    const line = hunk.lines[i], kind = line[0];
    if (line === MARKER) {
      if (kept) lines.push(line);
      continue;
    }
    const selected = lineIndex === null || (i >= first && i <= last);
    kept = kind !== "+" || selected;
    if (!kept) continue;
    lines.push(kind === "-" && !selected ? " " + line.slice(1) : line);
  }
  const oldCount = lines.filter(line => line !== MARKER && line[0] !== "+").length;
  const newCount = lines.filter(line => line !== MARKER && line[0] !== "-").length;
  const boundary = reverse ? c.newStart - (c.newCount ? 1 : 0) : c.oldStart - (c.oldCount ? 1 : 0);
  const oldStart = boundary + (oldCount ? 1 : 0), newStart = boundary + (newCount ? 1 : 0);
  // A partial deletion is an ordinary edit: the unselected original lines still exist.
  const header = parsed.header.filter(line => !/^(?:index |old mode |new mode )/.test(line)).map(line => {
    if (info.deleted && newCount && line.startsWith("+++ ")) return "+++ " + otherSide(info.before, "a/", "b/");
    return line;
  }).filter(line => !(info.deleted && newCount && line.startsWith("deleted file mode ")));
  return [...header, `@@ -${oldStart},${oldCount} +${newStart},${newCount} @@${c.suffix}`, ...lines].join("\n") + "\n";
}

/** Build one independently applicable index-to-worktree selection. */
export function buildPatch(parsed, hunkIndex, lineIndex = null) {
  return selectedPatch(parsed, hunkIndex, lineIndex, false);
}

function failed(label, result) {
  return new Error(`${label}: ${(result.stderr || result.stdout || "").trim() || `failed (exit ${result.code})`}`);
}

async function run(root, on, program, args, allowed = []) {
  const result = await exec(program, args, { cwd: root, on, timeout: 60000 });
  if (result.code !== 0 && !allowed.includes(result.code)) throw failed(program, result);
  return result;
}

async function snapshot(root, on, file, rawDiff) {
  const status = await run(root, on, "git", [...GIT, "status", "--porcelain=v1", "-z", "--no-renames", "--untracked-files=all", "--", file.path]);
  const records = status.stdout.split("\0").filter(record => record.slice(3) === file.path);
  if (records.some(record => ["DD", "AU", "UD", "UA", "DU", "AA", "UU"].includes(record.slice(0, 2)))) {
    throw new Error("Resolve this file's conflicts before applying a partial change.");
  }
  // A staged deletion and an untracked replacement can have the same path.
  if (records.some(record => record.startsWith("?? ")) !== Boolean(file.untracked)) {
    throw new Error("This file's status has changed. Reload it before applying a partial change.");
  }
  const entries = await run(root, on, "git", [...GIT, "ls-files", "--stage", "-z", "--", file.path]);
  if (entries.stdout.split("\0").some(entry => /^(?:120000|160000) /.test(entry))) throw invalid("symlinks and submodules are not supported.");
  const symlink = await run(root, on, "bash", ["-c", 'if [ -L "$1" ]; then exit 2; fi', "git-tree-partial", file.path], [2]);
  if (symlink.code === 2) throw invalid("symlinks are not supported.");
  const result = await run(root, on, "git", [...GIT, ...DIFF,
    ...(file.untracked ? ["--no-index", "--", "/dev/null", file.path] : ["--", file.path])], file.untracked ? [1] : []);
  if (result.stdout !== rawDiff) throw new Error("This diff has changed. Reload it before applying a partial change.");
}

/** Apply only the selected unstaged change; no implicit whole-file staging or index reset. */
export async function applyPartial(root, on, file, rawDiff, hunkIndex, lineIndex, op) {
  if (!["stage", "discard"].includes(op)) throw new Error("Unknown partial operation.");
  if (![undefined, "unstaged", "all"].includes(file?.scope)) throw new Error("Only unstaged changes can be partially applied.");
  if (typeof file?.path !== "string" || !file.path || file.path.includes("\0") || file.path.startsWith("/") || file.path.endsWith("/") || file.path.split("/").includes("..")) throw new Error("Invalid file path.");
  if (op === "discard" && lineIndex !== null) throw new Error("Discard selects a whole hunk, not an individual line.");
  const parsed = parsePatch(rawDiff);
  const patch = selectedPatch(parsed, hunkIndex, lineIndex, op === "discard");
  await snapshot(root, on, file, rawDiff);
  const temp = await run(root, on, "bash", ["-c", 'umask 077; mktemp "${TMPDIR:-/tmp}/git-tree-partial.XXXXXXXXXX"', "git-tree-partial"]);
  const path = temp.stdout.replace(/\n$/, "");
  if (!path || path.includes("\0")) throw new Error("Cannot create a temporary patch file.");
  try {
    // Keep each argument bounded even for huge diffs; positional printf never interprets patch bytes.
    for (let start = 0; start < patch.length;) {
      let end = Math.min(start + 8192, patch.length);
      if (end < patch.length && /[\uD800-\uDBFF]/.test(patch[end - 1])) end--;
      await run(root, on, "bash", ["-c", 'printf %s "$2" >> "$1"', "git-tree-partial", path, patch.slice(start, end)]);
      start = end;
    }
    await snapshot(root, on, file, rawDiff);
    await run(root, on, "git", [...GIT, "apply", ...(op === "stage" ? ["--cached"] : ["--reverse"]), "--whitespace=nowarn", "--", path]);
  } finally {
    await run(root, on, "rm", ["-f", "--", path]);
  }
}
