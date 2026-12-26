// The entire hold/ namespace stays visible, including older branch-based names.
export const isHold = name => name.startsWith("hold/");
export const HOLD_COLOR = "#e69a42";

// Every Jira ID in the text, in order and without repeats.
export function holdIds(text) {
  const ids = text.matchAll(/(?:^|[^a-z0-9])([a-z][a-z0-9]*-[1-9][0-9]*)(?![a-z0-9])/gi);
  return [...new Set(Array.from(ids, match => match[1].toUpperCase()))].join("_");
}

// Suggest a branch's Jira IDs, else its name without a type prefix.
export function holdLabel(branch) {
  return holdIds(branch) || branch.replace(/^(?:feature|feat|fix|bugfix|hotfix|refactor|chore)\//i, "")
    .replace(/[^a-z0-9._-]+/gi, "-").replace(/^[._-]+|[._-]+$/g, "");
}

export function holdName(label, date = new Date()) {
  const mmdd = String(date.getMonth() + 1).padStart(2, "0") + String(date.getDate()).padStart(2, "0");
  return `hold/${mmdd}_${label.replace(/(?<=^|_)[a-z][a-z0-9]*-[1-9][0-9]*(?=_|$)/gi, id => id.toUpperCase())}`;
}
