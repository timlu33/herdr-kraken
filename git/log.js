// Commits loaded at first, and how many more each "Load more" adds.
export const LIMIT = 500;
export const SEP = "\x1f";

// A `--decorate=full` name, typed: a local "feature/x" and a remote "origin/x" look alike when short.
function parseRef(s) {
  const head = s.startsWith("HEAD -> "), n = s.replace(/^HEAD -> /, "");
  if (n === "HEAD") return { kind: "head", name: "HEAD", head: true };
  if (n.startsWith("tag: ")) return { kind: "tag", name: n.slice(5).replace(/^refs\/tags\//, "") };
  if (n.startsWith("refs/heads/")) return { kind: "local", name: n.slice(11), head };
  if (n.startsWith("refs/remotes/")) return { kind: "remote", name: n.slice(13) };
  return { kind: "other", name: n.replace(/^refs\//, "") };
}

// One commit line: full hash, parents, refs, subject, author, relative date.
export function parse(line) {
  const [hash, parents, refs, subject, author, when] = line.split(SEP);
  const list = refs ? refs.split(", ").filter(Boolean).map(parseRef) : [];
  return {
    hash, short: hash.slice(0, 7), parents: parents ? parents.split(" ") : [], subject, author, when,
    refs: list, head: list.some(r => r.head),
  };
}

// `git stash list`: one line per stash, newest first: its reflog name, hash, base commit, message, age.
export function parseStashes(out) {
  return out.split("\n").filter(Boolean).map((line) => {
    const [ref, hash, parents, subject, when] = line.split(SEP);
    return { stash: ref, hash, short: hash.slice(0, 7), base: parents.split(" ")[0], subject: subject.replace(/^(WIP on|On) [^:]+: /, ""),
      logMessage: subject, author: "", when, parents: [], refs: [] };
  });
}

// `git show --numstat -z`: "added\tdeleted\tpath\0" per file; "-" counts mean binary.
export function parseNumstat(out) {
  const parts = out.split("\0");
  let at = 0;
  while (parts[at]?.startsWith(":")) at += 2;
  return parts.slice(at).filter(Boolean).map((e,i) => {
    const [add, del, ...rest] = e.split("\t");
    return { path: rest.join("\t"), deleted: at > 0 && parts[i*2].endsWith(" D"), add: add === "-" ? null : Number(add), del: del === "-" ? null : Number(del) };
  });
}
