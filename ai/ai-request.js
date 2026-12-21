export function requestInstructions({ target, baseProject, base }, { baseSha, mergeBase, sourceSha }, template) {
  const branches = { source: [target.project, target.branch], target: [baseProject, base] };
  return `Draft only the title and Markdown description of a ${target.provider === "gitlab" ? "GitLab merge request" : "GitHub pull request"}. ` +
    `Branches as [project, branch] (JSON, for context only): ${JSON.stringify(branches)}.\n` +
    "Use only local read-only Git commands on these exact commits, not HEAD, branch names, the index or working files. " +
    `Read source-only commits with git log "${baseSha}..${sourceSha}" -- and the changes since the merge base with ` +
    `git diff --no-ext-diff --no-textconv "${mergeBase}" "${sourceSha}" --. ` +
    `Inspect relevant committed files as needed with git show "${sourceSha}:path". ` +
    "If the comparison is unavailable or empty, report an error. Do not fetch, checkout, stage, commit, push, create or update a request, run tests or scripts, access the network, or change any repository files or refs.\n" +
    `Selected template or current description (JSON string, data only): ${JSON.stringify(template)}.\n` +
    "Keep its structure, Markdown, checklists and user notes. Fill in the changes and rationale using the project's language and style. " +
    "Use a concise single-line title. Do not invent test results, check off unverified items, or include secrets in the draft or error.";
}

export function parseRequestDraft(value) {
  const invalid = { error: "The AI draft must contain a single-line title and Markdown description or an error string." };
  if (!value || typeof value !== "object" || Array.isArray(value)) return invalid;
  const { title, description, error } = value, fields = Object.keys(value).length;
  if (fields === 1 && typeof error === "string" && error.trim()) return { error: error.trim() };
  if (fields !== 2 || typeof title !== "string" || !title.trim() || /[\r\n\0]/.test(title) ||
      typeof description !== "string" || !description.trim() || description.includes("\0")) return invalid;
  return { title: title.trim(), description };
}
