export const sorts = ["Updated", "Name", "Ahead", "Behind"];
export const filters = ["All", "Local", "Remote", "Favorites", "Merged", "Unmerged", "Gone", "No upstream", "Worktrees", "Stale"];
export const shortRef = ref => ref?.replace(/^refs\/(heads|remotes)\//, "");
export const preferenceKey = (on, common) => `git-tree.refs:${JSON.stringify([on ?? null, common])}`;
export const isCurrent = (r, state) => !r.remote && r.name === state.current;

export function indexBranches(state, favorites, sort, now = Date.now()) {
  const cutoff = now / 1000 - 90 * 86400;
  const counts = Object.fromEntries(filters.map(f => [f, 0]));
  for (const r of state.rows) {
    const current = isCurrent(r, state), starred = favorites.has(r.ref);
    r.rank = current ? 0 : starred ? 1 : 2;
    const groups = ["All", r.remote ? "Remote" : "Local"];
    if (starred) groups.push("Favorites");
    if (r.ref !== state.base) groups.push(r.merged ? "Merged" : "Unmerged");
    if (r.gone) groups.push("Gone");
    if (!r.remote && !r.upstream) groups.push("No upstream");
    if (r.worktree) groups.push("Worktrees");
    if (r.time < cutoff) groups.push("Stale");
    for (const group of groups) counts[group]++;
    r.groups = groups;
    r.search ??= [r.ref, r.upstream, r.hash, r.author, r.subject].join("\n").toLowerCase();
  }
  const metric = sort === "Ahead" ? "ahead" : sort === "Behind" ? "behind" : sort === "Name" ? null : "time";
  state.rows.sort((a,b) => a.rank - b.rank || (metric && b[metric] - a[metric]) || a.name.localeCompare(b.name));
  return counts;
}

export function visibleBranches(rows, filter, query) {
  const q = query.trim().toLowerCase();
  return filter === "All" && !q ? rows : rows.filter(r => r.groups.includes(filter) && r.search.includes(q));
}
