import { isHold } from "./hold.js";

export const statuses = { all: "All", local: "Local only", remote: "Remote only", synced: "Synced", conflict: "Conflict", unknown: "Unknown", unavailable: "Unavailable" };

// Compare tag objects, not just their peeled commits: two annotations may
// describe the same release commit without being the same tag.
export function mergeTags(local, snapshot, unavailable = false, holdsOnly = false) {
  const refs = new Map(), rows = [];
  if (snapshot) for (const r of snapshot.rows) {
    if (!holdsOnly || isHold(r.name)) refs.set(r.name, r);
  }
  for (const r of local) {
    if (holdsOnly && !isHold(r.name)) continue;
    const peer = refs.get(r.name);
    refs.delete(r.name);
    const status = peer ? (peer.remoteOid === r.oid ? "synced" : "conflict") :
      snapshot ? "local" : unavailable ? "unavailable" : "unknown";
    rows.push({ ...r, status, remoteOid: peer?.remoteOid ?? null, endpoint: peer?.endpoint ?? snapshot?.endpoint });
  }
  for (const r of refs.values()) rows.push({ ...r, status: "remote" });
  return rows;
}

export function filterTags(rows, query, filter, holdsOnly = false) {
  const q = query.trim().toLowerCase();
  const prefix = holdsOnly && /^\d{4}$/.test(q) ? `hold/${q}` : "";
  const counts = { all: 0 }, visible = [];
  for (const r of rows) {
    if (prefix) {
      if (!r.name.startsWith(prefix)) continue;
    } else if (q) {
      r.search ??= [r.name, r.hash, r.oid, r.remoteOid, r.tagger, r.message || r.subject].join("\n").toLowerCase();
      if (!r.search.includes(q)) continue;
    }
    counts.all++;
    counts[r.status] = (counts[r.status] ?? 0) + 1;
    if (filter === "all" || filter === r.status) visible.push(r);
  }
  return { counts, visible };
}
