import { exec } from "herdr";
import { gitRead, gitResult } from "../git/client.js";
import { sourceLabel } from "../refs/hold-create.js";
import { holdIds } from "../refs/hold.js";
import { readTags, remoteTags } from "../refs/tag-git.js";
import { mergeTags } from "../refs/tag-list.js";
import { indexHistory, leftBehind, netState } from "./net-state.js";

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

/**
 * Apply changes to a tree one after another and list the ones that conflict. Refs, the
 * index and files stay as they are; Git only stores temporary objects. Null when it cannot tell.
 */
async function conflicts(ctx, start, changes) {
  const found = [];
  let tree = `${start}^{tree}`;
  for (const { m, undo } of changes) {
    const [from, to] = undo ? [m.hash, m.parent] : [m.parent, m.hash];
    const { code, stdout } = await gitResult(exec, ctx, ["--no-replace-objects", "merge-tree", "--write-tree", "--name-only", "--no-messages", "-z", `--merge-base=${from}`, tree, to]);
    if (code !== 0 && code !== 1) return null; // Needs Git 2.45 or later.
    const [next, ...files] = stdout.split("\0").filter(Boolean);
    if (code) found.push({ m, files });
    tree = next;
  }
  return found;
}

const step = undo => m => ({ m, undo });

// Do not act on a Hold that was removed, retargeted or replaced after review.
// Like the preview, this uses the last explicit origin check, not a network fetch.
export async function checkExclusion(ctx, data, rows) {
  const { trunk, line, base } = data;
  const now = await readLine(ctx, { trunk: trunk.ref, line: line.ref, base: base?.ref });
  const byHash = new Map(now.merges.map(m => [m.hash, m]));
  const holds = m => JSON.stringify(m.holds.map(h => [h.name, h.oid, h.remoteOid]));
  if (now.trunk.hash !== trunk.hash || now.line.hash !== line.hash || now.base?.hash !== base?.hash || rows.some(m => {
    const fresh = byHash.get(m.hash);
    return !fresh || fresh.state !== m.state || fresh.was !== m.was || holds(fresh) !== holds(m);
  })) throw new Error("The release history or Holds changed. Refresh and review again.");
}

/** Estimate conflicts in the same order as the reviewed batch. */
export const tryRestore = (ctx, line, merges) => conflicts(ctx, line.hash, merges.map(step(false)));
export const tryExclude = (ctx, line, merges) => conflicts(ctx, line.hash, merges.map(step(true)));

/** Estimate the conflicts of both ways to start, then prefer the one with fewer. */
export async function tryPlan(ctx, plan, base) {
  const [cut, onward] = await Promise.all([conflicts(ctx, plan.start, plan.exclude.map(step(true))),
    conflicts(ctx, base.hash, [...plan.restore.map(step(false)), ...plan.remove.map(step(true))])]);
  if (!cut || !onward) return plan;
  return { ...plan, conflicts: { cut, onward }, recut: cut.length === onward.length ? plan.recut : cut.length < onward.length };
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
  const [now, was, landed] = [line, base, trunk].map(tip => tip && netState(index, tip.hash, trunk.hash));
  const ships = m => m.state === "included" || m.state === "restored";

  const byMerge = new Map();
  for (const row of holds.rows) byMerge.set(row.hash, [...(byMerge.get(row.hash) ?? []), row]);
  const merges = listed.map(({ hash, parents, subject, authorTime }) => ({ hash, parent: parents[0], subject, time: authorTime, ...now.states.get(hash),
    was: was?.states.get(hash).state ?? null, landed: ships(landed.states.get(hash)), holds: byMerge.get(hash) ?? [], ids: holdIds(sourceLabel(subject)).split("_").filter(Boolean) }));
  // A held issue may have more merges that nobody marked.
  for (const m of merges) if (m.holds.length) {
    m.related = merges.filter(o => o !== m && !o.holds.length && ships(o) && o.ids.some(id => m.ids.includes(id))).length;
  }
  const known = new Set(listed.map(m => m.hash)), brief = commits => commits.map(({ hash, subject }) => ({ hash, subject })).reverse();
  return { trunk, line, base, cut: now.cut, truncated: found.length > limit, merges,
    others: brief(now.others), left: brief(was ? leftBehind(index, was.others, line.hash) : []),
    holds: { origin: holds.origin, checkedAt: holds.checkedAt, outside: holds.rows.filter(row => !known.has(row.hash)).map(row => row.name) } };
}
