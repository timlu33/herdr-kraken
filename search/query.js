const keys = new Set([
  "text", "author", "email", "committer", "branch", "range", "file", "path", "ext",
  "after", "before", "message", "subject", "sha", "is", "change", "first-parent",
  "code", "diff",
]);
const single = new Set(["after", "before", "range", "first-parent"]);
const choices = new Map([
  ["is", ["merge", "root", "unpublished", "revert", "stash"]],
  ["change", ["added", "modified", "deleted", "renamed", "copied", "type"]],
  ["first-parent", ["true"]],
]);

function validate(key, value) {
  if (!value.trim()) throw new Error(`Enter a value for ${key}.`);
  const allowed = choices.get(key);
  if (allowed && !allowed.includes(value)) throw new Error(`Use ${key}: with ${allowed.join(", ")}.`);
  if (key === "after" || key === "before") {
    const date = new Date(`${value}T00:00:00Z`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || !Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== value) {
      throw new Error(`Enter a valid ${key} date in YYYY-MM-DD format.`);
    }
  }
  if (key === "sha" && !/^[a-f0-9]{4,64}$/i.test(value)) throw new Error("Enter 4–64 hexadecimal digits for sha.");
  if (key === "range") {
    const refs = value.split("..");
    if (refs.length !== 2 || refs.some(ref => !ref || /^[-.]|\s|\.$/.test(ref))) {
      throw new Error("Enter a range like main..HEAD.");
    }
  }
  if (key === "branch" && (/^-|\s|\.\./.test(value))) throw new Error("Enter a branch name or use range:A..B.");
}

export function parseQuery(text) {
  if (text.includes("\0")) throw new Error("Remove the null character from the query.");
  const criteria = [];
  const seen = new Map();
  const operator = /([a-z][\w-]*):/iy;
  let i = 0;
  let bare = false;
  while (i < text.length) {
    if (/\s/.test(text[i])) { i++; continue; }
    const not = text[i] === "-";
    if (not) i++;
    operator.lastIndex = i;
    const match = operator.exec(text);
    let key = "text";
    if (match) {
      const name = match[1].toLowerCase();
      if (keys.has(name)) {
        key = name;
        i = operator.lastIndex;
      } else if (operator.lastIndex < text.length && !/\s/.test(text[operator.lastIndex])) {
        throw new Error(`Unknown filter ${name}:. Quote the phrase to search for literal text.`);
      }
    }
    const quote = text[i] === '"' || text[i] === "'" ? text[i++] : null;
    let value = "";
    while (i < text.length && (quote ? text[i] !== quote : !/\s/.test(text[i]))) {
      if (text[i] === "\\" && (text[i + 1] === quote || text[i + 1] === "\\")) i++;
      value += text[i++];
    }
    if (quote) {
      if (i === text.length) throw new Error(`Close the ${quote} quote for ${key}.`);
      if (++i < text.length && !/\s/.test(text[i])) throw new Error("Add a space after the closing quote.");
    }
    validate(key, value);
    if (single.has(key)) {
      if (not) throw new Error(`Cannot exclude ${key}:.`);
      if (seen.has(key)) throw new Error(`Use only one ${key}: filter.`);
    }
    seen.set(key, value);
    // Keep unquoted prose such as "fix: handle stale cache" as one phrase.
    const prose = !not && !quote && key === "text" && !match;
    if (bare && prose) criteria[criteria.length - 1].value += ` ${value}`;
    else criteria.push({ key, value, not });
    bare = prose || (!not && match && !keys.has(match[1].toLowerCase()));
  }
  if (seen.has("range") && seen.has("branch")) throw new Error("Use either range: or branch:, not both.");
  if (seen.has("range") && criteria.some(c => c.key === "is" && c.value === "unpublished")) {
    throw new Error("Use a branch instead of range: with is:unpublished.");
  }
  if ((seen.has("range") || criteria.some(c => c.key === "branch" && !c.not)) &&
      criteria.some(c => c.key === "is" && c.value === "stash" && !c.not)) {
    throw new Error("Remove the branch or range to search stashes.");
  }
  if (seen.get("after") > seen.get("before")) throw new Error("The after date must not be later than the before date.");
  return criteria;
}

export function formatQuery(criteria) {
  return criteria.map(({ key, value, not }) => {
    const quoted = key === "text" || /[\s'"\\]/.test(value);
    const literal = quoted ? `"${value.replace(/["\\]/g, "\\$&")}"` : value;
    return `${not ? "-" : ""}${key === "text" ? "" : `${key}:`}${literal}`;
  }).join(" ");
}
