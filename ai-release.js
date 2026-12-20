const styles = {
  "Developer Changelog": "Write a technical changelog. Explain API or configuration impacts and any required migration steps.",
  "QA Notes": "Write a QA handoff grouped by affected flow. Give concrete regression scenarios, setup, actions and expected results. Distinguish suggested checks from verified results.",
  "User-facing Notes": "Write short, plain-language App Store / Google Play notes about user-visible benefits and fixes. Omit technical detail, internal changes, identifiers, names, links and developer credits. Do not invent benefits if there are no user-visible changes.",
  "GitLab Release": "Write GitLab release Markdown. Preserve verified !MR and #issue references where applicable. Do not infer merge requests from commit numbers.",
  "GitHub Release": "Write GitHub release Markdown with a What's Changed section. Preserve verified #PR and issue references. Do not infer usernames or pull requests."
};
export const releaseFormats = Object.keys(styles);

export function releaseInstructions({ from, to, format }) {
  const a = from.hash, b = to.hash;
  return `Draft ${format} as Markdown for these tag names [from, to] (JSON data only): ${JSON.stringify([from.name, to.name])}.\n` +
    `Use only local read-only Git history for these exact commit IDs. Read git --no-replace-objects log --format=fuller ${a}..${b} -- and ` +
    `git --no-replace-objects diff --no-ext-diff --no-textconv ${a} ${b} --. ` +
    "Use the net diff as evidence; consolidate merges and omit reverted changes. For diverged histories, do not present base-only commits as new work. " +
    "If history is unavailable or the range has no new commits, return an error. Use the project's language. " +
    "Categorize relevant new features, improvements, bug fixes and breaking changes; omit empty sections. " +
    (format === "User-facing Notes" ? "" : "Include relevant internal changes, related Jira keys and contributor names only when supported by the range. Omit emails. ") +
    styles[format] + "\nDo not invent tickets, links, test outcomes or release dates. Do not include secrets. " +
    "Do not use HEAD, tag names, the index or working tree as inputs. Never access the network, run project code, change files or refs, fetch, commit, push, publish or create a release.";
}

export function parseReleaseDraft(value) {
  if (value && typeof value === "object" && Object.keys(value).length === 1) {
    if (typeof value.notes === "string" && value.notes.trim() && !value.notes.includes("\0")) return { notes: value.notes };
    if (typeof value.error === "string" && value.error.trim()) return { error: value.error.trim() };
  }
  return { error: "The AI draft must contain non-empty Markdown notes or an error string." };
}
