export const filters = ["All", "Commit", "Amend", "Checkout", "Reset", "Rebase", "Merge", "Cherry-pick", "Revert", "Pull", "Other"];
const operations = new Map(filters.slice(1).map(name => [name.toLowerCase(), name]));

// Classify Git's action prefix, never a keyword in a commit subject.
export function operation(message) {
  if (/^commit \(amend\):/i.test(message)) return "Amend";
  const action = /^([^\s:]+)(?:\s[^:]*)?:/.exec(message)?.[1].toLowerCase();
  return operations.get(action) ?? "Other";
}

export const logName = ref => ref.replace(/^refs\/heads\//, "");

export function indexLog(rows, ref) {
  const scope = logName(ref);
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    row.type = operation(row.message);
    row.selector = `${scope}@{${i}}`;
    row.search = [row.selector, row.before, row.after, row.actor, row.message, row.body || row.subject].join("\n").toLowerCase();
  }
}

export function matchingEntries(rows, query, filter) {
  const q = query.trim().toLowerCase();
  if (!q && filter === "All") return rows;
  return rows.filter(row => (filter === "All" || row.type === filter) && (!q || row.search.includes(q)));
}

export function suggestedBranch(ref, row, hash) {
  const label = ref === "HEAD" ? row.type.toLowerCase() : logName(ref).replaceAll("/", "-");
  return `recovery/${label}-${hash.slice(0, 10)}`;
}
