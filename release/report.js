const ships = state => state === "included" || state === "restored";
const count = (n, one, many) => `${n} ${n === 1 ? one : many}`;

/** Every merge once, the ones to act on first. */
export function groupLine({ merges, others, left, base }) {
  const groups = [
    { key: "held", title: "On Hold but included", open: true, warn: true },
    { key: "review", title: "Needs review", open: true, warn: true },
    { key: "stale", title: `Already shipped in ${base?.name}, still on Hold`, open: true },
    { key: "again", title: `Excluded in ${base?.name}, included now`, open: true },
    { key: "new", title: `New since ${base?.name}`, open: true },
    { key: "removed", title: `No longer shipped since ${base?.name}`, open: true },
    { key: "left", title: `Only on ${base?.name}, not in this line`, open: true, rows: left },
    { key: "excluded", title: "Excluded from this line", open: true },
    { key: "included", title: base ? `Unchanged since ${base.name}` : "Included" },
    { key: "absent", title: "Not in this line" },
    { key: "others", title: "Other commits on this line", rows: others },
  ];
  const keyOf = m => {
    if (m.state === "review" || m.was === "review") return "review";
    const now = ships(m.state), was = ships(m.was);
    if (now && m.holds.length) return was ? "stale" : "held";
    if (base && now !== was) return !now ? "removed" : m.was === "excluded" ? "again" : "new";
    return now ? "included" : m.state;
  };
  const byKey = new Map(groups.map(g => [g.key, { ...g, rows: g.rows ?? [] }]));
  for (const m of merges) byKey.get(keyOf(m)).rows.push(m);
  return [...byKey.values()].filter(g => g.rows.length);
}

/**
 * How to start the next version while `line` is still a plain point on the trunk:
 * cut there and exclude, or continue `base` and restore. Both ship the same merges.
 * `recut` prefers fewer changes until their conflicts are known.
 */
export function planCut(data) {
  const { line, base, cut, merges } = data;
  if (!base || cut !== line.hash) return null;
  const groups = new Map(groupLine(data).map(g => [g.key, g.rows])), rows = key => groups.get(key) ?? [];
  const byHash = new Map(merges.map(m => [m.hash, m])), held = new Set(rows("held")), added = new Set([...rows("again"), ...rows("new")]);
  let start = line.hash;
  // A held merge at the very end needs no revert. Start before it.
  for (let m; held.delete(m = byHash.get(start));) start = m.parent;
  const exclude = [...held], restore = merges.filter(m => added.has(m)).reverse(), remove = rows("removed");
  if (!restore.length && !remove.length) return null; // Nothing new to ship.
  return { start, exclude, restore, remove, recut: exclude.length < restore.length + remove.length };
}

export function planText(plan, base) {
  const way = (steps, found) => [steps.filter(Boolean).join(" and "), found && `(${count(found.length, "conflict", "conflicts")})`].filter(Boolean).join(" ");
  const cut = way([`start at ${plan.start.slice(0, 9)}`, `exclude ${plan.exclude.length}`], plan.conflicts?.cut);
  const onward = way([`continue ${base.name}`, `restore ${plan.restore.length}`, plan.remove.length && `exclude ${plan.remove.length}`], plan.conflicts?.onward);
  const [first, second] = plan.recut ? [cut, onward] : [onward, cut];
  return `Not cut yet · Suggested: ${first} · Or ${second}`;
}

/** One line of context for a merge or commit. */
export function describe(m, base) {
  const parts = m.holds?.map(h => `${h.name}: ${h.type !== "annotated" ? "no reason recorded" : h.oid ? h.subject : "fetch the tag to read the reason"}`) ?? [];
  if (m.related) parts.push(`${count(m.related, "more merge of the same issue has", "more merges of the same issue have")} no Hold`);
  const by = m.by?.slice(0, 7);
  if (m.state === "review") parts.push(`Cannot confirm the change made with ${by}`);
  else if (m.was === "review") parts.push(`Cannot confirm its state in ${base.name}`);
  if (m.was === "excluded" && ships(m.state)) parts.push(`Excluded in ${base.name}`);
  if (m.state === "excluded") parts.push(`Reverted in ${by}`);
  if (m.state === "restored") parts.push(m.inferred ? `Restored in ${by}, matched by author and time` : `Restored in ${by}`);
  return parts.join(" · ");
}

function conflictList(title, found) {
  return found?.length ? [`Expected conflicts · ${title}:`, "", ...found.map(({ m, files }) => `- ${m.subject} (${m.hash.slice(0, 9)}): ${files.join(", ")}`), ""] : [];
}

// Full IDs and a fixed revert message, so the result can be read back as records.
function planCommands({ recut, start, exclude, restore, remove, conflicts }, base) {
  const revert = rows => rows.length ? [`git -c revert.reference=false revert --no-edit -m 1 ${rows.map(m => m.hash).join(" ")}`] : [];
  const pick = restore.length ? [`git cherry-pick -x -m 1 ${restore.map(m => m.hash).join(" ")}`] : [];
  return ["```sh", `git switch -c release/NEXT ${recut ? start : base.hash}`, ...(recut ? revert(exclude) : [...pick, ...revert(remove)]), "```", "",
    ...conflictList("Starting from the trunk", conflicts?.cut), ...conflictList(`Continuing ${base.name}`, conflicts?.onward),
    "On a conflict, resolve it and use `--continue`, or stop with `--abort`. `--skip` leaves that merge as it was.",
    "If a local file blocks a merge, `--continue` skips it without a warning. Use `--quit`, move the file, then run the remaining IDs.",
    "Then compare the new branch here again before testing it."];
}

export function lineReport(data, now = new Date(), plan = planCut(data)) {
  const { trunk, line, base, cut, merges, truncated, holds } = data;
  const groups = new Map(groupLine(data).map(g => [g.key, g]));
  const item = m => `- ${m.subject} (${m.hash.slice(0, 9)})${describe(m, base) ? ` · ${describe(m, base)}` : ""}`;
  const pad = n => String(n).padStart(2, "0");
  const out = [`# Release report: ${line.name}`, "",
    `- Line: ${line.name} at ${line.hash}`, `- Trunk: ${trunk.name} at ${trunk.hash}`,
    `- Cut from trunk: ${cut ?? "before the listed merges"}`,
    base ? `- Compared with: ${base.name} at ${base.hash}` : "- No comparison selected",
    `- Created: ${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())}`,
    `- Origin Holds: ${holds.checkedAt ? `checked ${new Date(holds.checkedAt).toISOString()}` : "not checked, local Holds only"}`];
  if (truncated) out.push(`- Covers the latest ${merges.length} trunk merges only`);
  const section = (title, rows) => out.push("", `## ${title} · ${rows.length}`, "", ...(rows.length ? rows.map(item) : ["None"]));
  if (plan) out.push("", "## Start the next version", "", `${planText(plan, base)}.`, "", ...planCommands(plan, base));
  const settled = merges.filter(m => m.state !== "review" && m.was !== "review");
  if (base) {
    section(`New since ${base.name}`, settled.filter(m => ships(m.state) && !ships(m.was)));
    section(`No longer shipped since ${base.name}`, settled.filter(m => !ships(m.state) && ships(m.was)));
  } else section("Included", settled.filter(m => ships(m.state)));
  section("Excluded", merges.filter(m => m.state === "excluded"));
  const warnings = ["held", "review", "stale", "left"].map(key => groups.get(key)).filter(Boolean);
  out.push("", "## Warnings");
  for (const g of warnings) out.push("", `### ${g.title} · ${g.rows.length}`, "", ...g.rows.map(item));
  if (holds.outside.length) out.push("", `### Holds outside the listed merges · ${holds.outside.length}`, "", ...holds.outside.map(name => `- ${name}`));
  if (!warnings.length && !holds.outside.length) out.push("", "None");
  return `${out.join("\n")}\n`;
}
