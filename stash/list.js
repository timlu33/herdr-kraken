export const snapshots = {
  all: { label: "All tracked", source: "Working files · S", change: "Base → stash" },
  staged: { label: "Staged", source: "Index · I", change: "Base → index" },
  unstaged: { label: "Unstaged", source: "Working files · S", change: "Index → stash" },
  extra: { label: "Extra files", source: "Extra files · U", change: "New files · may include ignored files" },
};

export function visibleRows(rows, search, branch, order, cutoff) {
  const q = search.trim().toLowerCase(), hint = branch.trim().toLowerCase();
  const result = rows.filter(r => (!cutoff || r.time < cutoff) &&
    (!hint || r.branch.toLowerCase().includes(hint)) &&
    (!q || r.message.toLowerCase().includes(q) || r.oid.startsWith(q) || r.branch.toLowerCase().includes(q)));
  if (order !== "stack") result.sort((a, b) => order === "old" ? a.time - b.time : b.time - a.time);
  return result;
}

// Reflog positions shift after every push. A repeated OID cannot identify which
// copy survived a refresh, even if the message at that position is unchanged.
export function locate(rows, previous, unchanged) {
  if (!previous) return rows[0];
  if (unchanged) return rows.find(r => r.slot === previous.slot && r.oid === previous.oid);
  const matches = rows.filter(r => r.oid === previous.oid);
  return matches.length === 1 ? matches[0] : undefined;
}
