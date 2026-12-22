import { exec } from "herdr";
import { gitRead } from "../git/client.js";
import { holdId, holdName } from "./hold.js";
import { createTag, readTags, remoteTags } from "./tag-git.js";

const LOG = ["--no-replace-objects", "log", "--no-show-signature", "--no-notes"];
const MERGE = "Choose a two-parent merge commit, not a stash or tag object.";

export function holdPreview(id, date) {
  return /^[A-Z][A-Z0-9]*-[1-9][0-9]*$/i.test(id) ? holdName(id, date) : "";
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
function sourceId(subject) {
  const source = /^Merge pull request #\d+ from [^/\s]+\/(\S+)/i.exec(subject)
    || /^Merge (?:remote-tracking branch |branch )?['"]?([^'"\s]+)['"]?(?: into | of |$)/i.exec(subject);
  return holdId(source ? source[1] : subject.split(/\s+into\s+/i, 1)[0]);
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
  return { hash, subject, id: sourceId(subject) };
}

// Recheck the exact target and both namespaces before writing. createTag
// still uses a create-only update if another writer races the lookup.
export async function createHold(ctx, { name, hash, message, date }, push) {
  if (!name || name !== holdPreview(holdId(name), date)) throw new Error("Invalid hold tag. Review the date and Jira ID.");
  if (!message?.trim()) throw new Error("Enter a reason for this hold.");
  await readHoldTarget(ctx, hash);
  const { rows, remotes } = await readTags(ctx);
  if (rows.some(row => row.name === name)) throw new Error(`${name} already exists locally.`);
  let endpoint;
  if (remotes.includes("origin")) {
    const snapshot = await remoteTags(ctx, "origin", true);
    if (snapshot.rows.some(row => row.name === name)) throw new Error(`${name} already exists on origin.`);
    endpoint = snapshot.endpoint;
  } else if (push) throw new Error("No origin remote. Uncheck Push to create a local hold.");
  const row = await createTag(ctx, { name, hash, message, annotated: true });
  row.endpoint = endpoint;
  return row;
}
