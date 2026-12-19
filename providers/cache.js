// Shared by popup instances, never persisted. Each snapshot covers all source branches.
const snapshots = new Map();
const TTL = 60 * 60 * 1000;
const MAX_REPOS = 32;

export function invalidateRequests(root, on, remote) {
  for (const [key, entry] of snapshots) {
    if (entry.root === root && entry.on === (on ?? null) && (!remote || entry.remote === remote)) snapshots.delete(key);
  }
}

// Reuse the graph's remote refs, without starting a Git or provider poll.
export function invalidateChangedRefs(root, on, before, after) {
  if (!before || !snapshots.size) return;
  for (const [key, entry] of snapshots) {
    if (entry.root !== root || entry.on !== (on ?? null)) continue;
    const prefix = entry.remote + "/";
    for (const [ref, hash] of after) {
      if (ref.startsWith(prefix) && before.get(ref) !== hash) { snapshots.delete(key); break; }
    }
    if (!snapshots.has(key)) continue;
    for (const ref of before.keys()) {
      if (ref.startsWith(prefix) && !after.has(ref)) { snapshots.delete(key); break; }
    }
  }
}

export async function requestIndex(target, root, on, load) {
  const { provider, host, project, remote } = target;
  const key = JSON.stringify([on ?? null, root, remote, provider, host, project]);
  const cached = snapshots.get(key);
  if (cached && Date.now() < cached.expires) return cached.result;

  // Publish the promise before awaiting. An invalidated load can finish for its
  // own callers, but must never replace or evict a newer snapshot.
  const entry = { root, on: on ?? null, remote, provider, host, result: load(), expires: Infinity };
  snapshots.delete(key);
  snapshots.set(key, entry);
  if (snapshots.size > MAX_REPOS) snapshots.delete(snapshots.keys().next().value);
  try {
    const index = await entry.result;
    entry.expires = Date.now() + TTL;
    return index;
  } catch (error) {
    if (snapshots.get(key) === entry) {
      snapshots.delete(key);
      if (error.auth) {
        for (const [otherKey, other] of snapshots) {
          if (other.on === entry.on && other.provider === provider && other.host === host) snapshots.delete(otherKey);
        }
      }
    }
    throw error;
  }
}
