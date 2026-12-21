// One rule per line: an exact name, a prefix ending in *, or * for the repo default.
export function parseRules(text) {
  const rules = [];
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    const pair = line.trim().match(/^([^\s*]*\*?)\s+->\s+(\S+)$/);
    if (!pair?.[1]) throw new Error(`Expected a rule like feature/* -> develop, got: ${line}`);
    rules.push({ source: pair[1], base: pair[2] });
  }
  return rules;
}

export function preferredBase(project, source, preferences, head) {
  const { branches, defaultBranch } = project;
  const eligible = name => branches.includes(name) && (project.project !== source.project || name !== source.branch);
  const rules = parseRules(preferences.rules ?? "");
  for (const { source: pattern, base } of rules) {
    if (pattern === "*") continue;
    const matches = pattern.endsWith("*") ? source.branch.startsWith(pattern.slice(0, -1)) : source.branch === pattern;
    if (matches && eligible(base)) return base;
  }
  return [rules.find(r => r.source === "*")?.base, preferences.last, defaultBranch, head].find(eligible) ?? "";
}

export function initialOptions(project) {
  return { draft: false, squash: project.squash ?? null, removeSource: project.removeSource ?? null,
    assignees: [], reviewers: [], labels: [], milestone: [] };
}

export function requestFields(title, description, options) {
  return { title: title.trim(), description, draft: options.draft, squash: options.squash, removeSource: options.removeSource,
    assignees: options.assignees.map(a => a.id), reviewers: options.reviewers.map(r => r.id),
    labels: options.labels.map(l => l.id), milestone: options.milestone[0]?.id ?? null };
}
