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

// Keep the source side intact: index for Stage, working tree for Discard,
// index (the new side of HEAD → index) for Unstage.
function selectedPatch(parsed, selection, reverse) {
  const info = validate(parsed), groups = new Map();
  for (const { hunk, lineIndex } of selection) {
    const block = parsed.hunks[hunk];
    if (!block) throw invalid("invalid hunk selection.");
    if (lineIndex == null) {
      if (selection.length !== 1) throw invalid("select either lines or one hunk.");
      groups.set(hunk, null);
    } else {
      if (!["+", "-"].includes(block.lines[lineIndex]?.[0])) throw invalid("select an added or removed line.");
      if (!groups.has(hunk)) groups.set(hunk, new Set());
      groups.get(hunk).add(lineIndex);
    }
  }
  const hunks = [];
  let shift = 0, partialCreation = false, partialDeletion = false;
  for (const [index, block] of parsed.hunks.entries()) {
    if (!groups.has(index)) continue;
    const chosen = groups.get(index), c = coordinates(block.header), lines = [];
    let keep = true, old = 0, next = 0;
    for (const [i, line] of block.lines.entries()) {
      if (line === MARKER) {
        if (keep) lines.push(line);
        continue;
      }
      const skip = chosen && !chosen.has(i);
      keep = !skip || line[0] !== (reverse ? "-" : "+");
      if (!keep) continue;
      const out = skip && line[0] !== " " ? " " + line.slice(1) : line;
      lines.push(out);
      if (out[0] !== "+") old++;
      if (out[0] !== "-") next++;
    }
    const source = reverse ? c.newStart - Number(!!c.newCount) : c.oldStart - Number(!!c.oldCount);
    const a = source + (reverse ? shift : 0) + Number(!!old);
    const b = source + (reverse ? 0 : shift) + Number(!!next);
    shift += reverse ? old - next : next - old;
    partialCreation = info.created && old > 0;
    partialDeletion = info.deleted && next > 0;
    hunks.push({ header: `@@ -${a},${old} +${b},${next} @@${c.suffix}`, lines });
  }
  const header = parsed.header.filter(line => !/^(?:index |old mode |new mode )/.test(line) &&
    !(partialCreation && line.startsWith("new file mode ")) && !(partialDeletion && line.startsWith("deleted file mode ")));
  if (partialCreation) header[header.length - 2] = "--- " + otherSide(info.after, "b/", "a/");
  if (partialDeletion) header[header.length - 1] = "+++ " + otherSide(info.before, "a/", "b/");
  validate({ header, hunks });
  return [...header, ...hunks.flatMap(h => [h.header, ...h.lines])].join("\n") + "\n";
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
  if (file.scope !== "staged" && records.some(record => record.startsWith("?? ")) !== Boolean(file.untracked)) {
    throw new Error("This file's status has changed. Reload it before applying a partial change.");
  }
  const entries = await run(root, on, "git", [...GIT, "ls-files", "--stage", "-z", "--", file.path]);
  if (entries.stdout.split("\0").some(entry => /^(?:120000|160000) /.test(entry))) throw invalid("symlinks and submodules are not supported.");
  const symlink = await run(root, on, "bash", ["-c", 'if [ -L "$1" ]; then exit 2; fi', "git-tree-partial", file.path], [2]);
  if (symlink.code === 2) throw invalid("symlinks are not supported.");
  const result = await run(root, on, "git", [...GIT, ...DIFF, ...(file.scope === "staged" ? ["--cached"] : []),
    ...(file.untracked ? ["--no-index", "--", "/dev/null", file.path] : ["--", file.path])], file.untracked ? [1] : []);
  if (result.stdout !== rawDiff) throw new Error("This diff has changed. Reload it before applying a partial change.");
}

export async function applyPartial(root, on, file, rawDiff, selection, op) {
  const staged = file?.scope === "staged";
  if (staged ? op !== "unstage" || file.untracked : !["stage", "discard"].includes(op) || !(file?.scope === "unstaged" || file?.untracked)) {
    throw invalid("operation does not match the diff source.");
  }
  if (typeof file?.path !== "string" || !file.path || file.path.includes("\0") || file.path.startsWith("/") || file.path.endsWith("/") || file.path.split("/").includes("..")) throw new Error("Invalid file path.");
  const patch = selectedPatch(parsePatch(rawDiff), selection, op !== "stage");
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
    await run(root, on, "git", [...GIT, "apply", ...(op === "discard" ? [] : ["--cached"]),
      ...(op === "stage" ? [] : ["--reverse"]), "--whitespace=nowarn", "--", path]);
  } finally {
    await run(root, on, "rm", ["-f", "--", path]);
  }
}
