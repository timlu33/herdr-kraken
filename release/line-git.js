import { exec } from "herdr";
import { gitRead } from "../git/client.js";
import { sourceLabel } from "../refs/hold-create.js";
import { holdIds } from "../refs/hold.js";
import { readTags, remoteTags } from "../refs/tag-git.js";
import { mergeTags } from "../refs/tag-list.js";
import { indexHistory, netState } from "./net-state.js";

const LIMIT = 500, FIELDS = 6;
const LOG = ["log", "--no-show-signature", "--no-notes", "-z", "--format=%H%x00%P%x00%an <%ae>%x00%at%x00%s%x00%B"];
const read = (ctx, args, options) => gitRead(exec, ctx, ["--no-replace-objects", ...args], options);
const shortRef = ref => ref.replace(/^refs\/(?:heads|remotes|tags)\//, "");

async function log(ctx, args) {
  const fields = (await read(ctx, [...LOG, ...args, "--"], { message: "Cannot read the release history." })).split("\0");
  const commits = [];
  for (let i = 0; i + FIELDS <= fields.length; i += FIELDS) {
    const [hash, parents, author, authorTime, subject, body] = fields.slice(i, i + FIELDS);
    commits.push({ hash, parents: parents.split(" ").filter(Boolean), author, authorTime: Number(authorTime), subject, body });
  }
  return commits;
}

async function resolve(ctx, ref) {
  const hash = await read(ctx, ["rev-parse", "--verify", "--quiet", "--end-of-options", `${ref}^{commit}`],
    { message: `${shortRef(ref)} no longer exists. Refresh and choose again.` });
  return { ref, name: shortRef(ref), hash: hash.trim() };
}

// Origin's Holds come from the last check only. Opening a report contacts no server.
async function readHolds(ctx) {
  const { rows, remotes } = await readTags(ctx);
  const origin = remotes.includes("origin"), snapshot = origin ? await remoteTags(ctx, "origin") : null;
  return { rows: mergeTags(rows, snapshot, false, true), origin, checkedAt: snapshot?.checkedAt ?? null };
}

/** The current branch, and a key for preferences shared by the repo's worktrees. */
export async function readPlace(ctx) {
  const [head, common] = await Promise.all([
    read(ctx, ["symbolic-ref", "--quiet", "HEAD"], { allowed: 1 }),
    read(ctx, ["rev-parse", "--path-format=absolute", "--git-common-dir"]),
  ]);
  return { head: head.trim() || null, key: `git-tree.release:${JSON.stringify([ctx.on ?? null, common.replace(/\n$/, "")])}` };
}

/** What `line` ships from `trunk`, optionally compared with an earlier version `base`. */
export async function readLine(ctx, refs, limit = LIMIT) {
  const [trunk, line, base] = await Promise.all([refs.trunk, refs.line, refs.base].map(ref => ref ? resolve(ctx, ref) : null));
  const [found, holds] = await Promise.all([
    log(ctx, ["--first-parent", "--min-parents=2", "--max-parents=2", "-n", String(limit + 1), trunk.hash]), readHolds(ctx)]);
  const listed = found.slice(0, limit);
  if (!listed.length) throw new Error(`${trunk.name} has no two-parent merges. Choose another trunk.`);
  const tips = [trunk, line, base].filter(Boolean).map(tip => tip.hash);
  const index = indexHistory(listed, await log(ctx, ["--topo-order", "--reverse", ...tips, "--not", listed.at(-1).parents[0]]));
  const now = netState(index, line.hash, trunk.hash), was = base && netState(index, base.hash, trunk.hash);

  const byMerge = new Map();
  for (const row of holds.rows) byMerge.set(row.hash, [...(byMerge.get(row.hash) ?? []), row]);
  const merges = listed.map(({ hash, subject, authorTime }) => ({ hash, subject, time: authorTime, ...now.states.get(hash),
    was: was?.states.get(hash).state ?? null, holds: byMerge.get(hash) ?? [], ids: holdIds(sourceLabel(subject)).split("_").filter(Boolean) }));
  const ships = m => m.state === "included" || m.state === "restored";
  // A held issue may have more merges that nobody marked.
  for (const m of merges) if (m.holds.length) {
    m.related = merges.filter(o => o !== m && !o.holds.length && ships(o) && o.ids.some(id => m.ids.includes(id))).length;
  }
  const known = new Set(listed.map(m => m.hash));
  return { trunk, line, base, cut: now.cut, truncated: found.length > limit, merges,
    others: now.others.map(({ hash, subject }) => ({ hash, subject })).reverse(),
    holds: { origin: holds.origin, checkedAt: holds.checkedAt, outside: holds.rows.filter(row => !known.has(row.hash)).map(row => row.name) } };
}
