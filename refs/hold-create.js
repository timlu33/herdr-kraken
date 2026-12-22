import { exec } from "herdr";
import { gitRead } from "../git/client.js";
import { holdIds, holdLabel, holdName, isHold } from "./hold.js";
import { createTag, readTags, remoteTags } from "./tag-git.js";

const LOG = ["--no-replace-objects", "log", "--no-show-signature", "--no-notes"];
const MERGE = "Choose a two-parent merge commit, not a stash or tag object.";

// Number a name that is already taken. A case-insensitive file system may
// treat names that differ only in letter case as one ref.
export function holdPreview(label, date, names = []) {
  if (!/^[a-z0-9](?:[a-z0-9_-]|\.(?!\.|$|lock$))*$/i.test(label)) return "";
  const taken = new Set(names.map(name => name.toLowerCase())), name = holdName(label, date);
  let free = name;
  for (let i = 2; taken.has(free.toLowerCase()); i++) free = `${name}_${i}`;
  return free;
}

export async function listHoldTargets(ctx) {
  const output = await gitRead(exec, ctx, [...LOG, "--min-parents=2", "--max-parents=2", "-n", "200",
    "--format=%H%x00%s", "--branches", "--remotes", "--tags", "--"], { message: "Cannot list recent merges." });
  const items = [];
  for (const line of output.split("\n")) {
    if (!line) continue;
    const [sha, subject] = line.split("\0");
    items.push({ sha, label: `${sha.slice(0, 12)} · ${subject}` });
  }
  return items;
}

// A destination like release/APP-42 must not supply the source issue.
export function sourceLabel(subject) {
  const source = /^Merge pull request #\d+ from [^/\s]+\/(\S+)/i.exec(subject)
    || /^Merge (?:remote-tracking branch |branch )?['"]?([^'"\s]+)['"]?(?: into | of |$)/i.exec(subject);
  return source ? holdLabel(source[1]) : holdIds(subject.split(/\s+into\s+/i, 1)[0]);
}

export async function readHoldTarget(ctx, hash) {
  if (!/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(hash)) throw new Error(MERGE);
  // A tracked-files stash also has two parents. Its second parent records
  // the index on top of the first parent, even when the stash was renamed.
  const output = await gitRead(exec, ctx, [...LOG, "--no-walk=unsorted", "--format=%H%x00%P%x00%s",
    "--end-of-options", hash, `${hash}^2`, "--"], { message: MERGE });
  const [commit, second] = output.split("\n");
  if (!second) throw new Error(MERGE);
  const [oid, parents, subject] = commit.split("\0");
  const [first, other, extra] = parents.split(" ");
  const [tip, base, title] = second.split("\0");
  if (hash !== oid || !other || extra || tip !== other || (base === first && title.startsWith("index on "))) throw new Error(MERGE);
  return { hash, subject, label: sourceLabel(subject) };
}

// A merge has one hold, whatever its name or date.
function checkHeld(rows, hash, where) {
  const held = rows.find(row => isHold(row.name) && row.hash === hash);
  if (held) throw new Error(`This merge is already on hold ${where} as ${held.name}.`);
}

function checkName(rows, name, where) {
  const names = rows.map(row => row.name);
  if (names.some(other => other.toLowerCase() === name.toLowerCase())) {
    throw Object.assign(new Error(`${name} already exists ${where}.`), { names });
  }
}

// Local tags are enough to suggest a name. createHold also asks origin.
export async function reviewHoldTarget(ctx, sha) {
  const target = await readHoldTarget(ctx, sha);
  const { rows } = await readTags(ctx);
  checkHeld(rows, sha, "locally");
  return { ...target, names: rows.map(row => row.name) };
}

// Recheck the exact target and both namespaces before writing. createTag
// still uses a create-only update if another writer races the lookup.
export async function createHold(ctx, { name, hash, message, date }, push) {
  if (!name || name !== holdPreview(name.slice(10), date)) throw new Error("Invalid hold tag. Review the date and label.");
  if (!message?.trim()) throw new Error("Enter a reason for this hold.");
  await readHoldTarget(ctx, hash);
  const { rows, remotes } = await readTags(ctx);
  checkHeld(rows, hash, "locally");
  checkName(rows, name, "locally");
  let endpoint;
  if (remotes.includes("origin")) {
    const snapshot = await remoteTags(ctx, "origin", true);
    checkHeld(snapshot.rows, hash, "on origin");
    checkName(snapshot.rows, name, "on origin");
    endpoint = snapshot.endpoint;
  } else if (push) throw new Error("No origin remote. Uncheck Push to create a local hold.");
  const row = await createTag(ctx, { name, hash, message, annotated: true });
  row.endpoint = endpoint;
  return row;
}
