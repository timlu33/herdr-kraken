import { PLAIN } from "../git/options.js";
import { reader, searchScope } from "./backend-scope.js";
import { matchers } from "./backend-match.js";

const PAGE = 100, BATCH = 256, FILE_BATCH = 64;
const LOG = ["log", ...PLAIN, "--encoding=UTF-8", "--no-notes", "--no-show-signature", "--no-decorate", "-z"];
const MESSAGES = [...LOG, "--no-patch", "--format=%H%x00%P%x00%h%x00%an%x00%ae%x00%cn%x00%ct%x00%s%x00%B"];
const CHANGES = [...LOG, "--no-walk=unsorted", "--root", "--diff-merges=first-parent", "--find-renames", "--find-copies",
  "--find-copies-harder", "--ignore-submodules=none", "--format=%H", "--name-status"];

function messages(output) {
  const fields = output.split("\0"), rows = [];
  for (let i = 0; i + 8 < fields.length; i += 9) {
    const parents = fields[i + 1];
    rows.push({ hash: fields[i], parents: parents ? parents.split(" ") : [], short: fields[i + 2],
      author: fields[i + 3], email: fields[i + 4], committer: fields[i + 5], time: Number(fields[i + 6]),
      subject: fields[i + 7], body: fields[i + 8] });
  }
  return rows;
}

async function changedFiles(git, rows, match) {
  const ids = new Set();
  for (const row of rows) {
    ids.add(row.hash);
    if (row.stash && row.parents[2]) ids.add(row.parents[2]); // untracked tree, recorded as a root commit
  }
  // Git accepts only one -S or -G per invocation. Join their reduced queues
  // by destination path, preserving both names for rename/copy predicates.
  const changes = new Map();
  if (match.allPaths) readChanges(changes, await git([...CHANGES, ...ids, "--"]));
  for (const term of match.terms) {
    const flag = term.key === "code" ? "-S" : "-G";
    readChanges(changes, await git([...CHANGES, flag + term.value, ...ids, "--"]), term);
  }
  return changes;
}

function readChanges(changes, output, term) {
  const fields = output.split("\0");
  let i = 0;
  while (i < fields.length) {
    const hash = fields[i++];
    if (!hash) continue;
    let files = changes.get(hash);
    if (!files) changes.set(hash, files = new Map());
    while (/^\n?[ACDMRT]\d*$/.test(fields[i])) {
      const status = fields[i++].trimStart()[0];
      const oldPath = status === "R" || status === "C" ? fields[i++] : null;
      const path = fields[i++];
      let file = files.get(path);
      if (!file) files.set(path, file = { status, path, oldPath });
      if (term) (file.terms ??= []).push(term);
    }
  }
}

async function collect(git, batch, match, rows) {
  if (match.checkRoots) {
    // %P is empty at shallow boundaries, which aren't necessarily roots.
    for (const row of batch) if (!row.parents.length) {
      row.boundary = /^tree [^\n]+\nparent /.test(await git(["cat-file", "commit", row.hash]));
    }
  }
  if (!match.files) {
    for (const row of batch) if (match.commit(row)) rows.push(row);
    return;
  }
  const candidates = batch.filter(match.commit);
  for (let i = 0; i < candidates.length; i += FILE_BATCH) {
    const group = candidates.slice(i, i + FILE_BATCH), changes = await changedFiles(git, group, match);
    for (const row of group) if (match.files(row, changes)) rows.push(row);
  }
}

// Pin reflog IDs too: stash@{n} is only a display label. Walking the stash
// merge's parents would leak the index and untracked commits into the list.
async function stashBatch(git, stashes, offset) {
  const ids = stashes.slice(offset, offset + BATCH);
  const rows = messages(await git([...MESSAGES, "--no-walk=unsorted", ...ids, "--"]));
  const byId = new Map(rows.map(row => [row.hash, row]));
  return ids.map((hash, i) => ({ ...byId.get(hash), stash: `stash@{${offset + i}}` }));
}

// Offset counts Git records, not matches. Always walk the same object IDs;
// a new commit, checkout or ref deletion between pages cannot shift the walk.
export async function searchPage(ctx, criteria, cursor = null, cancelled = () => false, progress = () => {}) {
  const git = reader(ctx, cancelled);
  const scope = cursor?.scope ?? await searchScope(git, criteria);
  const match = cursor?.match ?? matchers(criteria, scope);
  const rows = cursor ? cursor.pending.slice() : [];
  let offset = cursor?.offset ?? 0, stash = cursor?.stash ?? 0, more = cursor?.more ?? !!scope.revisions.length;
  while (rows.length < PAGE && (stash < scope.stashes.length || more)) {
    let batch;
    if (stash < scope.stashes.length) {
      batch = await stashBatch(git, scope.stashes, stash);
      stash += batch.length;
    } else {
      const args = [...MESSAGES, `--skip=${offset}`, `--max-count=${BATCH}`];
      if (scope.firstParent) args.push("--first-parent");
      batch = messages(await git([...args, ...scope.revisions, "--"]));
      offset += batch.length;
      more = batch.length === BATCH;
    }
    await collect(git, batch, match, rows);
    progress(stash + offset);
    if (cancelled()) throw new Error("Search cancelled.");
  }
  if (cancelled()) throw new Error("Search cancelled.");
  const pending = rows.splice(PAGE);
  const next = pending.length || more || stash < scope.stashes.length ? { scope, match, offset, stash, more, pending } : null;
  return { rows, cursor: next, shallow: scope.shallow };
}
