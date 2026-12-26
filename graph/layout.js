// Stashes sit just above the commit they were made on, in one extra lane right of the graph, joined
// to that commit like a side branch. They're placed after the lanes are laid out, so they never
// reshape the graph. A stash whose base isn't loaded (older than the limit, or outside a branch
// filter) isn't shown. Returns the rows and the graph's new width.
export function withStashes(rows, stashes, width) {
  if (!stashes.length) return { rows, width };
  const loaded = new Set(rows.map(r => r.hash)), shown = stashes.filter(s => loaded.has(s.base));
  if (!shown.length) return { rows, width };
  const lane = width, byBase = new Map();
  for (const s of shown) byBase.set(s.base, [...(byBase.get(s.base) ?? []), s]);
  const out = [];
  for (const r of rows) {
    const mine = byBase.get(r.hash) ?? [];
    // Every lane that reaches the base from above passes by its stashes.
    const through = [...new Set([...r.graph.through, ...r.graph.into])].sort((a, b) => a - b);
    mine.forEach((s, n) => out.push({ ...s, graph: { col: lane, into: n ? [lane] : [], through, out: [lane], dashed: r.graph.dashed } }));
    // The base takes the stash lane in, as it would a merged branch.
    out.push(mine.length ? { ...r, graph: { ...r.graph, into: [...r.graph.into, lane] } } : r);
  }
  return { rows: out, width: width + 1 };
}

// Lays commits out in lanes as Git Graph does. Commits come children-first (--date-order);
// each lane waits for the hash it continues to. Per row: `through` lanes pass straight by,
// `into` lanes end in the commit's dot, `out` lanes leave the dot towards its parents.
export function layoutGraph(commits, firstParent = false) {
  const lanes = [], loaded = new Set(commits.map(c => c.hash));
  let width = 1;
  const freeLane = () => { const f = lanes.indexOf(null); return f < 0 ? lanes.length : f; };
  for (const c of commits) {
    const before = lanes.slice();
    let col = lanes.indexOf(c.hash);
    if (col < 0) col = freeLane(); // A branch tip: nothing above leads here.
    const into = [], through = [];
    before.forEach((h, k) => {
      if (h == null) return;
      if (h === c.hash) { into.push(k); lanes[k] = null; } else through.push(k);
    });
    lanes[col] = null;
    const out = [];
    c.parents.forEach((p, n) => {
      // A filtered parent isn't the next visible commit. Keep the real parents
      // for actions/diffs, but don't draw a lane that can never terminate.
      if ((firstParent && n > 0) || !loaded.has(p)) return;
      let j = lanes.indexOf(p);
      if (j < 0) { j = n === 0 ? col : freeLane(); lanes[j] = p; }
      out.push(j);
    });
    while (lanes.length && lanes[lanes.length - 1] == null) lanes.pop();
    width = Math.max(width, before.length, lanes.length, col + 1);
    c.graph = { col, into, through, out };
  }
  return width;
}

export const changed = (c) => c.added + c.modified + c.deleted + c.conflicts > 0;

// Uncommitted-changes nodes, one per worktree with changes, joined to its HEAD by a dashed line:
// the current worktree's on top, every other one just above its HEAD commit.
// When that HEAD isn't loaded (older than the limit, or filtered out), the current one is drawn without
// a line and the others aren't drawn. Before the first commit, `git rev-parse HEAD` prints "HEAD".
export function withWork(commits, headHash, work, root) {
  if (!work || (!work.trees?.length && !changed(work))) return commits;
  const loaded = new Set(commits.map(c => c.hash));
  const wip = (dir, head, { added, modified, deleted, conflicts }, branch) => ({
    work: true, hash: dir === root ? "WORKTREE" : `WORKTREE:${dir}`, short: "WIP", subject: "Uncommitted changes", parents: [head], refs: [],
    counts: { added, modified, deleted, conflicts }, dir, branch });
  const above = new Map();
  for (const t of work?.trees ?? []) if (loaded.has(t.head)) above.set(t.head, [...(above.get(t.head) ?? []), wip(t.path, t.head, t.counts, t.branch)]);
  const rows = headHash && headHash !== "HEAD" && changed(work) ? [wip(root, headHash, work, null)] : [];
  for (const c of commits) rows.push(...(above.get(c.hash) ?? []), c);
  return rows;
}

// Rows each dashed work line runs down, from its work row to its HEAD. It stops early where
// a real commit above HEAD joins the same lane: from there on the line is history. A work row
// whose lane already carries history (another worktree on a commit with children) only curves into it.
export function markWork(rows) {
  rows.forEach((w, at) => {
    if (!w.work) return;
    const lane = w.graph.out[0], head = w.parents[0];
    if (lane === undefined || w.graph.through.includes(lane)) return;
    for (let i = at + 1; i < rows.length; i++) {
      (rows[i].graph.dashed ??= []).push(lane);
      if (rows[i].hash === head || rows[i].graph.out.includes(lane)) break;
    }
  });
}
