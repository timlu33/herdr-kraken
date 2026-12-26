// What a release line really ships. A reverted merge stays an ancestor, so
// reachability alone is not enough: replay the records its commits left behind.
const OID = "[0-9a-f]{40}(?:[0-9a-f]{24})?";
const PICK = new RegExp(`^\\(cherry picked from commit (${OID})\\)$`, "gm");
const REVERT = new RegExp(`^This reverts commit (${OID})\\b`, "gm");
const SHORT_REVERT = /^This reverts commit ([0-9a-f]{4,63}) \(/m; // git revert --reference
const QUOTED = /^(Revert|Reapply) "(.*)"$/;

const ids = (text, pattern) => Array.from(text.matchAll(pattern), match => match[1]);
// A cherry-pick keeps the author and author time, even without -x.
const origin = c => [c.author, c.authorTime, c.subject].join("\0");

function reach(parents, start) {
  const seen = new Set(), todo = [start];
  while (todo.length) {
    const hash = todo.pop();
    if (seen.has(hash) || !parents.has(hash)) continue;
    seen.add(hash); todo.push(...parents.get(hash));
  }
  return seen;
}

/** Index trunk merges (newest first) and the shared history (oldest first). */
export function indexHistory(merges, history) {
  const byHash = new Map(merges.map(m => [m.hash, m])), byOrigin = new Map(), bySubject = new Map();
  for (const m of merges) {
    byOrigin.set(origin(m), byOrigin.has(origin(m)) ? null : m);
    bySubject.set(m.subject, [...(bySubject.get(m.subject) ?? []), m]);
  }
  return { merges, history, byHash, byOrigin, bySubject, parents: new Map(history.map(c => [c.hash, c.parents])) };
}

/** Commits of an earlier version that `tip` has neither as they are nor as a copy. */
export function leftBehind({ history, parents }, commits, tip) {
  const line = reach(parents, tip), copies = new Set(history.filter(c => line.has(c.hash)).map(origin));
  return commits.filter(c => !copies.has(origin(c)));
}

/** Each trunk merge's state on `tip`, and the line's own commits that explain none of them. */
export function netState({ merges, history, byHash, byOrigin, bySubject, parents }, tip, trunk) {
  const line = reach(parents, tip), onTrunk = reach(parents, trunk);
  const ships = new Map(merges.map(m => [m.hash, line.has(m.hash)]));
  const changed = new Map(), excluded = new Set(), review = new Map(), effects = new Map(), others = [];
  let at = 0;

  function change(c, hash, on, inferred = false) {
    ships.set(hash, on); changed.set(hash, { by: c.hash, inferred, at: ++at }); review.delete(hash);
    if (!on) excluded.add(hash);
    effects.set(c.hash, [...(effects.get(c.hash) ?? []), { hash, on }]);
  }

  function apply(c) {
    const picks = ids(c.body, PICK).filter(hash => byHash.has(hash));
    if (picks.length) return picks.forEach(hash => change(c, hash, true));
    const reverts = ids(c.body, REVERT);
    for (const hash of reverts) {
      if (effects.has(hash)) for (const e of effects.get(hash)) change(c, e.hash, !e.on);
      else if (byHash.has(hash)) change(c, hash, false);
    }
    if (reverts.length) return;
    const source = byOrigin.get(origin(c));
    if (source) return change(c, source.hash, true, true);
    // Only a title or a short ID is left. Point at the merges it could mean.
    const short = SHORT_REVERT.exec(c.body)?.[1], [, verb, quoted] = QUOTED.exec(c.subject) ?? [];
    const candidates = short ? merges.filter(m => m.hash.startsWith(short)) : bySubject.get(quoted ?? c.subject) ?? [];
    const undoes = Boolean(short) || verb === "Revert";
    for (const m of candidates) if (ships.get(m.hash) === undoes) {
      review.set(m.hash, c.hash); effects.set(c.hash, effects.get(c.hash) ?? []);
    }
  }

  for (const c of history) {
    if (!line.has(c.hash) || c.parents.length > 1) continue;
    apply(c);
    if (!onTrunk.has(c.hash) && !effects.has(c.hash)) others.push(c);
  }

  // Changing a merge also changes the excludes and picks that arrived with it.
  const bodies = new Map(history.map(c => [c.hash, c]));
  for (const [hash, { at }] of [...changed]) {
    const [first, second] = byHash.get(hash).parents, before = reach(parents, first);
    for (const side of reach(parents, second)) {
      const c = bodies.get(side);
      if (before.has(side) || c.parents.length > 1) continue;
      const targets = [...ids(c.body, PICK), ...ids(c.body, REVERT)].flatMap(id => byHash.has(id) ? [id] : (effects.get(id) ?? []).map(e => e.hash));
      for (const target of targets) if (!(changed.get(target)?.at > at)) review.set(target, hash);
    }
  }

  const states = new Map(merges.map(({ hash }) => {
    const record = changed.get(hash), on = ships.get(hash);
    if (review.has(hash)) return [hash, { state: "review", by: review.get(hash) }];
    const state = !on ? (record ? "excluded" : "absent") : line.has(hash) && !excluded.has(hash) ? "included" : "restored";
    return [hash, { state, by: record?.by, inferred: record?.inferred }];
  }));
  let cut = trunk;
  while (cut && !line.has(cut)) cut = parents.get(cut)?.[0];
  return { states, others, cut: cut ?? null };
}
