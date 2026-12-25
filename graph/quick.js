import { SEP } from "../git/log.js";
import { layoutGraph, markWork, withStashes, withWork } from "./layout.js";

export const quickLabels = {
  mine: "My Commits", current: "Current Branch Only", unpublished: "Unpublished",
  noMerges: "Exclude Merge", firstParent: "First Parent", hideRemote: "Hide Remote Labels",
  hideTags: "Hide Tags", hideStashes: "Hide Stashes", hideTrees: "Hide Other Worktrees",
};

export function toggleFilter(filters, name) {
  if (name === "reset") return {};
  const next = { ...filters };
  if (next[name]) delete next[name];
  else next[name] = true;
  return next;
}

export function historyChanged(a, b) {
  return a.mine !== b.mine || a.current !== b.current || a.unpublished !== b.unpublished ||
    a.noMerges !== b.noMerges || a.firstParent !== b.firstParent;
}

// Filter in Git before the page limit, not on the last page of unfiltered commits.
// Read one extra record so a full last page doesn't offer an empty next page.
export async function graphLog(git, only, filters, limit) {
  const args = ["log", "--date-order", "--decorate=full", `-n${limit + 1}`,
    `--format=%H${SEP}%P${SEP}%D${SEP}%s${SEP}%an${SEP}%ar`];
  if (filters.mine) {
    const config = await git(["config", "--get", "user.email"]);
    const email = config.stdout.trim();
    if (config.code || !email) return { code: 1, stderr: "Set Git user.email to use My Commits." };
    args.push("--fixed-strings", "--regexp-ignore-case", `--author=<${email}>`);
  }
  if (filters.noMerges) args.push("--no-merges");
  if (filters.firstParent) args.push("--first-parent");
  if (filters.unpublished) {
    const branch = only?.replace(/^refs\/heads\//, "") ?? "";
    args.push("--end-of-options", `${branch}@{upstream}..${only || "HEAD"}`);
  } else if (only || filters.current) args.push("--end-of-options", only || "HEAD");
  // Tools keep commits under their own refs (refs/orca, refs/pull, refs/notes), which the graph can't label.
  // Excluding refs/* leaves --all with only the worktrees' HEADs. Stashes are drawn separately.
  else args.push("--exclude=refs/*", "--all", "--branches", "--remotes", "--tags");
  args.push("--");
  const log = await git(args);
  if (log.code && filters.unpublished) return { ...log, stderr: `Unpublished needs a local branch with an upstream. ${log.stderr.trim()}` };
  return log;
}

// Keep the full page for presentation-only toggles. The same visible refs drive
// drawing, hit testing, drag targets, quick search and the commit menu.
export function graphRows({ commits, stashes }, head, work, root, filters) {
  if (filters.hideRemote || filters.hideTags) {
    commits = commits.map(row => row.refs.length ? { ...row, refs: row.refs.filter(ref =>
      !(filters.hideRemote && ref.kind === "remote") && !(filters.hideTags && ref.kind === "tag")) } : row);
  }
  if (work && filters.hideTrees) work = { ...work, trees: [] };
  const rows = withWork(commits, head, work, root);
  const lanes = layoutGraph(rows, filters.firstParent);
  markWork(rows);
  const graph = withStashes(rows, filters.hideStashes ? [] : stashes, lanes);
  return { rows: graph.rows, lanes: graph.width, stashLane: graph.width > lanes ? lanes : -1 };
}
