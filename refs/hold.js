// The entire hold/ namespace stays visible, including older branch-based names.
export const isHold = name => name.startsWith("hold/");
export const HOLD_COLOR = "#e69a42";

export function holdId(text) {
  let id = "";
  for (const match of text.matchAll(/(?:^|[^a-z0-9])([a-z][a-z0-9]*-[1-9][0-9]*)(?![a-z0-9])/gi)) {
    const next = match[1].toUpperCase();
    if (id && id !== next) return "";
    id = next;
  }
  return id;
}

export function holdName(id, date = new Date()) {
  const mmdd = String(date.getMonth() + 1).padStart(2, "0") + String(date.getDate()).padStart(2, "0");
  return `hold/${mmdd}_${id.toUpperCase()}`;
}
