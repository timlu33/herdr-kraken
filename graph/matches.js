// Whether a commit matches a search: its subject, author, hash or any of its labels.
export function matches(r, q) {
  if (r.work) return false;
  return r.hash.startsWith(q) || r.subject.toLowerCase().includes(q) || r.author.toLowerCase().includes(q)
    || r.refs.some(x => x.name.toLowerCase().includes(q));
}
