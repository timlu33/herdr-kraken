export const statuses = { all: "All", local: "Local only", remote: "Remote only", synced: "Synced", conflict: "Conflict", unknown: "Unknown", unavailable: "Unavailable" };

// Compare tag objects, not just their peeled commits: two annotations may
// describe the same release commit without being the same tag.
export function mergeTags(local, snapshot, unavailable = false) {
  const refs = new Map(snapshot?.rows.map(r => [r.name, r]));
  const rows = local.map(r => {
    const peer = refs.get(r.name);
    refs.delete(r.name);
    const status = peer ? (peer.remoteOid === r.oid ? "synced" : "conflict") :
      snapshot ? "local" : unavailable ? "unavailable" : "unknown";
    return { ...r, status, remoteOid: peer?.remoteOid ?? null, endpoint: peer?.endpoint ?? snapshot?.endpoint };
  });
  for (const r of refs.values()) rows.push({ ...r, status: "remote" });
  return rows;
}

export function filterTags(rows, query, filter) {
  const q = query.trim().toLowerCase();
  const counts = { all: 0 }, visible = [];
  for (const r of rows) {
    if (q) {
      r.search ??= [r.name, r.hash, r.oid, r.remoteOid, r.tagger, r.message || r.subject].join("\n").toLowerCase();
      if (!r.search.includes(q)) continue;
    }
    counts.all++;
    counts[r.status] = (counts[r.status] ?? 0) + 1;
    if (filter === "all" || filter === r.status) visible.push(r);
  }
  return { counts, visible };
}
