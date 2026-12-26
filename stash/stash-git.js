import { readStats as parseStats } from "../compare/compare-git.js";
import { gitRead } from "../git/client.js";
import { DIFF, LITERAL_READ, PLAIN } from "../git/options.js";

const PREFIX = ["--no-replace-objects", ...LITERAL_READ];
const OID = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
const read = (exec, ctx, args, message, allowed) => gitRead(exec, ctx, args, { prefix: PREFIX, message, allowed });
const line = text => text.replace(/\n$/, "");

export async function readStashes(exec, { root, on }) {
  const ctx = { root, on };
  // Read the selectors and commit metadata in one walk: store/drop can reorder
  // the reflog between requests. Only the first three fields belong to the guard.
  const [list, common, head, branch] = await Promise.all([
    read(exec, ctx, ["stash", "list", "-z", "--format=%gd%x00%H%x00%gs%x00%ct%x00%P"], "Cannot read the stash list."),
    read(exec, ctx, ["rev-parse", "--path-format=absolute", "--git-common-dir"], "Cannot locate the common Git directory."),
    read(exec, ctx, ["rev-parse", "--verify", "--quiet", "HEAD"], "Cannot read HEAD.", 1),
    read(exec, ctx, ["symbolic-ref", "--quiet", "HEAD"], "Cannot read the current branch.", 1),
  ]);
  const fields = list.split("\0"), rows = [];
  if (fields.pop() !== "" || fields.length % 5) throw new Error("Incomplete stash list. Refresh and try again.");
  let stack = "";
  for (let i = 0; i < fields.length; i += 5) {
    const slot = fields[i], oid = fields[i + 1], message = fields[i + 2], time = Number(fields[i + 3]);
    if (!slot || !OID.test(oid) || !Number.isSafeInteger(time)) throw new Error("Invalid stash list entry.");
    stack += `${slot}\0${oid}\0${message}\0`;
    const parents = fields[i + 4].split(" ");
    const [base = "", index = "", extra = ""] = parents.length === 2 || parents.length === 3 ? parents : [];
    const branch = /^(?:WIP on|On) ([^:\s]+):/.exec(message)?.[1] ?? "";
    rows.push({ slot, oid, message, time, branch, base, index, extra });
  }
  return { ctx: { root, on, common: line(common), head: line(head), branch: line(branch), stack }, rows };
}

export function stashSnapshot(row, kind) {
  const { oid, base, index, extra } = row;
  if (!OID.test(oid) || !OID.test(base) || !OID.test(index) || (extra && !OID.test(extra))) {
    throw new Error("Cannot read this stash's base and index parents. Check its history and refresh.");
  }
  switch (kind) {
    case "all": return { from: base, to: oid, exact: true };
    case "staged": return { from: base, to: index, exact: true };
    case "unstaged": return { from: index, to: oid, exact: true };
    case "extra":
      if (!extra) throw new Error("This stash has no extra files snapshot.");
      return { to: extra, exact: true };
    default: throw new Error("Unknown stash snapshot.");
  }
}

export async function readDetails(exec, ctx, row, kind) {
  const { oid, base, index, extra } = row, { from, to } = stashSnapshot(row, kind);
  const ids = extra ? [oid, base, index, extra] : [oid, base, index];
  const stats = ["--raw", "--numstat", "-z", "--ignore-submodules=none"];
  const [parents, message, output] = await Promise.all([
    read(exec, ctx, ["rev-list", "--parents", "--no-walk=unsorted", ...ids, "--"], "Cannot read the stash parents."),
    read(exec, ctx, ["show", "-s", "--no-notes", "--no-show-signature", "--format=format:%B", oid, "--"], "Cannot read the stash message."),
    read(exec, ctx, from ? [...DIFF, ...stats, "--find-renames", from, to, "--"]
      : ["diff-tree", ...PLAIN, ...stats, "--root", "-r", "--no-commit-id", to, "--"], "Cannot read the stash files."),
  ]);
  // A missing/shallow base must not turn a tracked snapshot into an all-additions diff.
  const records = line(parents).split("\n");
  if (records.length !== ids.length || records[0] !== ids.join(" ") || records[1].split(" ", 1)[0] !== base ||
      records[2] !== `${index} ${base}` || (extra && records[3] !== extra)) {
    throw new Error("Unexpected stash parents. Check for missing or shallow history and refresh.");
  }
  const { files } = parseStats(output, true);
  for (const file of files) {
    file.binary = file.added == null;
    file.add = file.added;
    file.del = file.deleted;
  }
  return { message, files };
}

// One trip per visible batch. Count B → S tracked paths (a rename counts once),
// not staged + unstaged or U. A failed diff is unknown, distinct from zero.
const COUNTS = String.raw`set -o pipefail
export LC_ALL=C
while [ "$#" -ge 2 ]; do
  if [ -n "$1" ] && n=$(git --no-replace-objects --literal-pathspecs --no-optional-locks -c core.fsmonitor=false \
    diff --no-ext-diff --no-textconv --ignore-submodules=none --find-renames --name-only -z "$1" "$2" -- | tr -cd '\000' | wc -c); then
    printf '%d\n' "$n"
  else
    printf '%s\n' '-'
  fi
  shift 2
done`;

export async function readStats(exec, ctx, rows) {
  if (!rows.length) return [];
  const args = ["-c", COUNTS, "git-tree-stash-counts"];
  for (const { base, oid } of rows) args.push(OID.test(base) && OID.test(oid) ? base : "", oid);
  const r = await exec("bash", args, { cwd: ctx.root, on: ctx.on, timeout: 60000 });
  const counts = line(r.stdout).split("\n");
  if (r.code !== 0 || counts.length !== rows.length) throw new Error("Cannot read stash file counts.");
  return counts.map(n => /^\d+$/.test(n) ? Number(n) : null);
}
