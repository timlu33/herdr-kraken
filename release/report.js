const ships = state => state === "included" || state === "restored";
const count = (n, one, many) => `${n} ${n === 1 ? one : many}`;

/** Every merge once, the ones to act on first. */
export function groupLine({ merges, others, base }) {
  const groups = [
    { key: "held", title: "On Hold but included", open: true, warn: true },
    { key: "review", title: "Needs review", open: true, warn: true },
    { key: "stale", title: `Already shipped in ${base?.name}, still on Hold`, open: true },
    { key: "new", title: `New since ${base?.name}`, open: true },
    { key: "removed", title: `No longer shipped since ${base?.name}`, open: true },
    { key: "excluded", title: "Excluded from this line", open: true },
    { key: "included", title: base ? `Unchanged since ${base.name}` : "Included" },
    { key: "absent", title: "Not in this line" },
    { key: "others", title: "Other commits on this line", rows: others },
  ];
  const keyOf = m => {
    if (m.state === "review" || m.was === "review") return "review";
    const now = ships(m.state), was = ships(m.was);
    if (now && m.holds.length) return was ? "stale" : "held";
    if (base && now !== was) return now ? "new" : "removed";
    return now ? "included" : m.state;
  };
  const byKey = new Map(groups.map(g => [g.key, { ...g, rows: g.rows ?? [] }]));
  for (const m of merges) byKey.get(keyOf(m)).rows.push(m);
  return [...byKey.values()].filter(g => g.rows.length);
}

/** One line of context for a merge or commit. */
export function describe(m, base) {
  const parts = m.holds?.map(h => `${h.name}: ${h.type !== "annotated" ? "no reason recorded" : h.oid ? h.subject : "fetch the tag to read the reason"}`) ?? [];
  if (m.related) parts.push(`${count(m.related, "more merge of the same issue has", "more merges of the same issue have")} no Hold`);
  const by = m.by?.slice(0, 7);
  if (m.state === "review") parts.push(`Cannot confirm the change made with ${by}`);
  else if (m.was === "review") parts.push(`Cannot confirm its state in ${base.name}`);
  if (m.state === "excluded") parts.push(`Reverted in ${by}`);
  if (m.state === "restored") parts.push(m.inferred ? `Restored in ${by}, matched by author and time` : `Restored in ${by}`);
  return parts.join(" · ");
}

export function lineReport(data, now = new Date()) {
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
  const settled = merges.filter(m => m.state !== "review" && m.was !== "review");
  if (base) {
    section(`New since ${base.name}`, settled.filter(m => ships(m.state) && !ships(m.was)));
    section(`No longer shipped since ${base.name}`, settled.filter(m => !ships(m.state) && ships(m.was)));
  } else section("Included", settled.filter(m => ships(m.state)));
  section("Excluded", merges.filter(m => m.state === "excluded"));
  const warnings = ["held", "review", "stale"].map(key => groups.get(key)).filter(Boolean);
  out.push("", "## Warnings");
  for (const g of warnings) out.push("", `### ${g.title} · ${g.rows.length}`, "", ...g.rows.map(item));
  if (holds.outside.length) out.push("", `### Holds outside the listed merges · ${holds.outside.length}`, "", ...holds.outside.map(name => `- ${name}`));
  if (!warnings.length && !holds.outside.length) out.push("", "None");
  return `${out.join("\n")}\n`;
}
