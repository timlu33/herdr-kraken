const STATUS = { added: "A", modified: "M", deleted: "D", renamed: "R", copied: "C", type: "T" };

// Match '*' within a name and '**' across whole directory components. Other
// Git/pathspec metacharacters (including '[' and ':') are literal. Backtrack
// only to the latest wildcard, not recursively through a user-provided regex.
function wildcard(pattern, input, star) {
  let p = 0, i = 0, retry = -1, start = 0;
  while (i < input.length) {
    if (pattern[p] === star) { retry = ++p; start = i; }
    else if (star === "*" ? pattern[p] === input[i] : pattern[p] && wildcard(pattern[p], input[i], "*")) { p++; i++; }
    else if (retry >= 0) { p = retry; i = ++start; }
    else return false;
  }
  while (pattern[p] === star) p++;
  return p === pattern.length;
}

function filePattern(value) {
  const dirs = value.includes("/"), glob = value.includes("*");
  if (glob && dirs) {
    const pattern = value.split("/");
    return file => wildcard(pattern, file.path.split("/"), "**");
  }
  return file => {
    const name = dirs ? file.path : file.path.slice(file.path.lastIndexOf("/") + 1);
    return glob ? wildcard(value, name, "*") : name === value;
  };
}

function predicate({ key, value }, scope) {
  const lower = value.toLowerCase();
  switch (key) {
    case "file": return filePattern(value);
    case "path": {
      const prefix = value.replace(/\/+$/, "") + "/";
      return file => file.path.startsWith(prefix);
    }
    case "ext": {
      const suffix = "." + value.replace(/^\./, "");
      return file => file.path.endsWith(suffix);
    }
    case "change": return file => file.status === STATUS[value];
    case "after": case "before": {
      const date = new Date(`${value}T00:00:00`);
      if (key === "before") date.setDate(date.getDate() + 1);
      const boundary = date.getTime() / 1000;
      return key === "after" ? row => row.time >= boundary : row => row.time < boundary;
    }
    case "sha": return row => row.hash === scope.shas.get(value);
    case "author": if (lower === "me") return row => row.email.toLowerCase() === scope.me;
      return row => row.author.toLowerCase().includes(lower);
    case "email": case "committer": case "subject": return row => row[key].toLowerCase().includes(lower);
    case "text": case "message": return row => row.body.toLowerCase().includes(lower);
    case "is":
      switch (value) {
        case "merge": return row => !row.stash && row.parents.length > 1;
        case "root": return row => !row.parents.length && !row.boundary;
        case "revert": return row => /^revert\b/i.test(row.subject) || /^This reverts commit [0-9a-f]+/im.test(row.body);
        case "stash": return row => !!row.stash;
        case "unpublished": return row => !row.stash && (scope.unpushed === null || scope.unpushed.has(row.hash));
      }
  }
}

// Positive file filters must describe the same changed path, not e.g. an
// unrelated deletion in a commit that also modified the requested file.
export function matchers(criteria, scope) {
  const commits = new Map(), files = new Map(), omitCommits = [], omitFiles = [];
  const terms = [];
  let pickaxe = false, needAllPaths = false;
  for (const c of criteria) {
    if (c.key === "branch" || c.key === "range" || c.key === "first-parent") continue;
    const content = c.key === "code" || c.key === "diff";
    const file = content || ["file", "path", "ext", "change"].includes(c.key);
    if (content) {
      terms.push(c);
      if (!c.not) pickaxe = true;
    } else if (file && c.not) needAllPaths = true;
    const test = content ? file => file.terms?.includes(c) : predicate(c, scope);
    if (c.not) (file ? omitFiles : omitCommits).push(test);
    else {
      const groups = file ? files : commits;
      if (!groups.has(c.key)) groups.set(c.key, []);
      groups.get(c.key).push(test);
    }
  }
  const positive = groups => {
    const clauses = [...groups.values()];
    return item => clauses.every(any => any.some(test => test(item)));
  };
  const commit = positive(commits), path = positive(files);
  function acceptFiles(row, changes) {
    let found = !files.size;
    const extra = row.stash && row.parents[2];
    for (const hash of extra ? [row.hash, extra] : [row.hash]) {
      const paths = changes.get(hash);
      if (!paths) continue;
      for (const file of paths.values()) {
        const old = file.oldPath && { ...file, path: file.oldPath };
        if (omitFiles.some(test => test(file) || (old && test(old)))) return false;
        if (!files.size || (!path(file) && !(old && path(old)))) continue;
        found = true;
        if (pickaxe) (row.matches ??= []).push({ hash, path: file.path, terms: file.terms });
        else if (!omitFiles.length) return true;
      }
    }
    return found;
  }
  return {
    checkRoots: scope.shallow && criteria.some(c => c.key === "is" && c.value === "root"),
    commit: row => !omitCommits.some(test => test(row)) && commit(row),
    files: files.size || omitFiles.length ? acceptFiles : null,
    terms, allPaths: needAllPaths || (!pickaxe && files.size > 0),
  };
}
