import { exec } from "herdr";
import { isHold } from "./hold.js";

// Accept release prefixes and abbreviated numeric versions as well as SemVer.
// Build metadata is not part of precedence, even when finding a predecessor.
function version(name) {
  const match = /^(.*?)(\d+(?:\.\d+)*)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/.exec(name);
  if (!match) return null;
  const [, prefix, core, pre] = match;
  return { prefix, numbers: core.split(".").map(BigInt),
    pre: pre?.split(".").map(id => /^\d+$/.test(id) ? BigInt(id) : id) };
}

// Numeric identifiers sort before text; text compares in ASCII order, not
// according to the host locale. Avoid rounding long version/build numbers.
function compareVersion(a, b) {
  for (let i = 0; i < Math.max(a.numbers.length, b.numbers.length); i++) {
    const x = a.numbers[i] ?? 0n, y = b.numbers[i] ?? 0n;
    if (x !== y) return x < y ? -1 : 1;
  }
  if (!a.pre || !b.pre) return Number(!a.pre) - Number(!b.pre);
  for (let i = 0; i < Math.min(a.pre.length, b.pre.length); i++) {
    const x = a.pre[i], y = b.pre[i];
    if (typeof x !== typeof y) return typeof x === "string" ? 1 : -1;
    if (x !== y) return x < y ? -1 : 1;
  }
  return a.pre.length - b.pre.length;
}

const byName = (a, b) => a.name.localeCompare(b.name);
const byDate = (a, b) => (b.time ?? b.commitTime ?? -Infinity) - (a.time ?? a.commitTime ?? -Infinity) || byName(a, b);

export function sortTags(rows, sort) {
  if (sort === "Name" || sort === "Date") return rows.slice().sort(sort === "Name" ? byName : byDate);
  const entries = rows.map(row => ({ row, v: version(row.name) }));
  entries.sort((a, b) => {
    if (!a.v || !b.v) return Number(!a.v) - Number(!b.v) || byName(a.row, b.row);
    return compareVersion(b.v, a.v) || byName(a.row, b.row);
  });
  return entries.map(entry => entry.row);
}

export async function previousTag({ root, on }, row, rows) {
  if (!row.oid || !row.hash) return null;
  // One reachability walk from the selected commit, not HEAD. Match both ref
  // and raw object so a moved or deleted tag can't stand in for the snapshot.
  const result = await exec("git", ["for-each-ref", `--merged=${row.hash}`,
    "--format=%(objectname) %(refname:strip=2)", "refs/tags/"], { cwd: root, on, timeout: 60000 });
  if (result.code !== 0) throw new Error(result.stderr.trim() || `git failed (exit ${result.code})`);
  const merged = new Set(result.stdout.split("\n")), current = version(row.name);
  const namespace = row.name.slice(0, row.name.lastIndexOf("/") + 1);
  let best = null, bestVersion = null, bestRank = -1;
  for (const tag of rows) {
    if (isHold(tag.name)) continue;
    if (!tag.oid || !tag.hash || tag.hash === row.hash || !merged.has(`${tag.oid} ${tag.name}`)) continue;
    const v = current && version(tag.name);
    if (v && compareVersion(v, current) >= 0) continue;
    const rank = v ? (v.prefix === current.prefix ? 2 : 1) : Number(!current && namespace && tag.name.startsWith(namespace));
    if (rank < bestRank) continue;
    if (rank === bestRank) {
      const order = v ? compareVersion(bestVersion, v) : (best.commitTime ?? 0) - (tag.commitTime ?? 0);
      if ((order || byDate(tag, best)) >= 0) continue;
    }
    best = tag;
    bestVersion = v;
    bestRank = rank;
  }
  return best;
}
