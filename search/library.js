import { parseQuery, formatQuery } from "./query.js";

export const libraryKey = ({ root, on }) => `git-tree.search:${JSON.stringify([on ?? null, root])}`;
export const privateQuery = criteria => criteria.some(c => c.key === "code" || c.key === "diff");

// Store only successful searches, never their results or source text. Normalizing
// token order makes a re-run via the visual filters move the same item to the top.
export function remember(library, criteria) {
  if (library.paused || !criteria.length || privateQuery(criteria)) return library;
  const query = formatQuery(criteria.slice().sort((a, b) => a.key.localeCompare(b.key) ||
    Number(a.not) - Number(b.not) || a.value.localeCompare(b.value)));
  if (library.history[0] === query) return library;
  return { ...library, history: [query, ...library.history.filter(q => q !== query)].slice(0, 20) };
}

function dateString(date) {
  return [date.getFullYear(), String(date.getMonth() + 1).padStart(2, '0'), String(date.getDate()).padStart(2, '0')].join('-');
}

// Compute inclusive local calendar dates at run time, including across DST.
export function resolveSaved({ query, days }, today = new Date()) {
  if (!days) return query;
  const start = new Date(today.getFullYear(), today.getMonth(), today.getDate() - days + 1);
  return `${query} after:${dateString(start)} before:${dateString(today)}`.trim();
}

export function saveEntry(saved, original, name, query, days) {
  name = name.trim();
  if (!name) throw new Error('Enter a search name.');
  if (saved.some(s => s.name !== original && s.name.toLowerCase() === name.toLowerCase())) {
    throw new Error('Choose a unique name.');
  }
  const criteria = parseQuery(query);
  if (!criteria.length && !days) throw new Error('Enter a query or choose a rolling date range.');
  if (days) query = formatQuery(criteria.filter(c => c.key !== 'after' && c.key !== 'before'));
  const entry = { name, query: query.trim(), days, pinned: false };
  if (!original) return [entry, ...saved];
  return saved.map(s => s.name === original ? { ...entry, pinned: s.pinned } : s);
}
