// Conflict markers as Git writes them. Everything is derived from the text, so edits by hand need no bookkeeping.
const marker = (char, size) => new RegExp(`^${char}{${size}}(?: (.*))?$`);

/**
 * Complete conflict blocks in order. `start` and `end` are UTF-16 offsets around the whole block;
 * `ours`, `base` (null without diff3 style) and `theirs` keep their line breaks.
 * Markers of nested conflicts in a diff3 base are longer, so only the exact size counts.
 */
export function parseConflicts(text, size = 7) {
  const [open, base, middle, close] = ["<", "[|]", "=", ">"].map(char => marker(char, size));
  const found = [];
  let block = null, side = null, at = 0, number = 0;
  for (const line of text.match(/[^\n]*\n|[^\n]+$/g) ?? []) {
    const body = line.replace(/\n$/, "");
    const start = at; at += line.length; number++;
    let m;
    if ((m = open.exec(body))) {
      block = { start, line: number, ours: "", base: null, theirs: "", oursLabel: m[1] ?? "", theirsLabel: "" };
      side = "ours";
    } else if (block && side === "ours" && base.test(body)) { block.base = ""; side = "base"; }
    else if (block && side !== "theirs" && middle.test(body)) side = "theirs";
    else if (block && side === "theirs" && (m = close.exec(body))) {
      block.theirsLabel = m[1] ?? ""; block.end = at; block.raw = text.slice(block.start, at);
      found.push(block); block = null; side = null;
    } else if (block) block[side] += line;
  }
  return found;
}

/** The same broad check as the script that stages the file, so the window can ask first. */
export function markersRemain(text, size = 7) {
  return new RegExp(`^[ \\t]*(?:<{${size},}|>{${size},}|={${size},}|[|]{${size},})`, "m").test(text);
}

/**
 * Put suggestions in place of the blocks they were made for, leaving everything edited since alone.
 * A null suggestion is a block left to the person. Identical blocks are only matched while all are still there.
 */
export function applySuggestions(text, requested, suggestions, size = 7) {
  const now = parseConflicts(text, size), all = (blocks, raw) => blocks.filter(c => c.raw === raw);
  const edits = [];
  let left = 0, stale = 0;
  requested.forEach((c, i) => {
    if (suggestions[i] === null) { left++; return; }
    const was = all(requested, c.raw), is = all(now, c.raw);
    if (was.length !== is.length) { stale++; return; }
    edits.push({ ...is[was.indexOf(c)], text: suggestions[i] });
  });
  if (!edits.length) return { edit: null, applied: 0, left, stale };
  edits.sort((a, b) => a.start - b.start);
  const start = edits[0].start, end = edits.at(-1).end;
  let out = "", at = start;
  for (const e of edits) { out += text.slice(at, e.start) + e.text; at = e.end; }
  // One range, so the editor undoes it as one step.
  return { edit: { start, end, text: out }, applied: edits.length, left, stale };
}
