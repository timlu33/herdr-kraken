import { readStats } from "../compare/compare-git.js";
import { gitRead } from "../git/client.js";
import { PLAIN } from "../git/options.js";

// Search already supplies the message, author and parent IDs. Fetch the remaining
// metadata and both sets of file records in the same trip to the selected machine.
const SHOW = ["show", ...PLAIN, "--no-notes", "--no-show-signature", "--root", "--diff-merges=first-parent",
  "--ignore-submodules=none", "--find-renames", "--find-copies", "--find-copies-harder", "--raw", "--numstat", "-z"];

export async function readDetail(exec, ctx, row) {
  const sourceHash = row.stash && row.parents[2];
  const [output, extra] = await Promise.all([
    gitRead(exec, ctx, [...SHOW, "--format=format:%ai%n%cn <%ce>%n%ci%n%D%x00", "--end-of-options", row.hash, "--"]),
    sourceHash ? gitRead(exec, ctx, [...SHOW, "--format=", "--end-of-options", sourceHash, "--"]) : null,
  ]);
  const end = output.indexOf("\0");
  const [authored, committer, committed, refs] = output.slice(0, end).split("\n");
  const stats = readStats(output.slice(end + 1).trimStart());
  if (extra) {
    // A stash's third parent is a root commit containing only the untracked
    // snapshot. Keep its identity for diff, history and blame, even after a pop.
    const untracked = readStats(extra);
    for (const file of untracked.files) {
      file.sourceHash = sourceHash;
      stats.files.push(file);
    }
    stats.added += untracked.added;
    stats.deleted += untracked.deleted;
  }
  if (row.matches) {
    const hits = new Map(row.matches.map(hit => [hit.hash + hit.path, hit.terms]));
    for (const file of stats.files) {
      const terms = hits.get((file.sourceHash ?? row.hash) + file.path);
      if (terms) file.terms = terms;
    }
  }
  return { authored, committer, committed, refs, ...stats };
}
