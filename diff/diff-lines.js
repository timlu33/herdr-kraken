// Keep the bounded viewer usable for generated files, including matches past
// its normal cutoff. Skipped lines still advance the original patch coordinates.
const MAX_LINES = 5000, MAX_LINE = 2000;
const untab = s => s.replace(/[^\t]*\t/g, m => m.slice(0, -1).padEnd(m.length - 1 - (m.length - 1) % 4 + 4));

export function patchRows(raw, terms, regexHits) {
  const all = raw.replace(/\n$/, "").split("\n"), first = all.findIndex(l => l.startsWith("@@"));
  if (first < 0) return null;
  let start = first, old = 0, next = 0, hunk = -1, lineIndex = -1, cut = false;
  const rows = [], hits = terms && new Set();
  if (terms) {
    const literals = terms.filter(t => t.key === "code");
    let inHunk = false;
    for (let i = first; i < all.length && (!hits.size || i < start + MAX_LINES); i++) {
      const line = all[i];
      if (line.startsWith("@@")) inHunk = true;
      if (line.startsWith("diff --git ")) inHunk = false;
      if (!inHunk || (line[0] !== "+" && line[0] !== "-")) continue;
      if (!regexHits?.has(i) && !literals.some(t => line.includes(t.value, 1))) continue;
      if (!hits.size && i >= first + MAX_LINES) start = Math.min(i - 25, all.length - MAX_LINES);
      hits.add(i);
    }
  }
  const end = Math.min(start + MAX_LINES, all.length);
  for (let i = first; i < end; i++) {
    let line = all[i];
    const m = /^@@ -(\d+)(?:,\d+)? \+(\d+)/.exec(line);
    if (m) { old = +m[1]; next = +m[2]; hunk++; lineIndex = -1; }
    else lineIndex++;
    const kind = line[0];
    if (i < start) {
      if (kind === "-" || kind === " ") old++;
      if (kind === "+" || kind === " ") next++;
      continue;
    }
    if (line.length > MAX_LINE) { line = line.slice(0, MAX_LINE) + "… (line cut)"; cut = true; }
    const row = { kind, text: line, hunk, lineIndex, index: rows.length };
    if (kind === "-" || kind === "+" || kind === " ") {
      if (kind !== "+") row.old = old++;
      if (kind !== "-") row.next = next++;
      row.text = untab(line.slice(1)) || " ";
      if (hits?.has(i)) row.pickaxe = true;
    } else if (!m) row.kind = "";
    rows.push(row);
  }
  const note = start > first ? `Showing ${MAX_LINES} lines around the match` : end < all.length ? `Showing the first ${MAX_LINES} lines` : null;
  return { rows, note, cut: cut || Boolean(note) };
}

// Limit both the LCS table per pair and total work on generated patches.
const MAX_CELLS = 16384, PATCH_CELLS = 1000000;
const tokens = text => text.match(/[\p{L}\p{M}\p{N}_]+|\s+|[^\s]\p{M}*/gu) || [];

function append(parts, text, changed) {
  const last = parts[parts.length - 1];
  if (last && last.changed === changed) last.text += text;
  else parts.push({ text, changed });
}

function highlight(left, right, budget) {
  const same = left.text === right.text;
  if (!same && budget > 0) {
    const a = tokens(left.text), b = tokens(right.text), width = b.length + 1;
    const cells = (a.length + 1) * width;
    if (cells <= Math.min(MAX_CELLS, budget)) {
      const lengths = new Uint16Array(cells);
      for (let i = a.length - 1; i >= 0; i--) {
        for (let j = b.length - 1; j >= 0; j--) {
          const k = i * width + j;
          lengths[k] = a[i] === b[j] ? 1 + lengths[k + width + 1] : Math.max(lengths[k + width], lengths[k + 1]);
        }
      }
      left.parts = [];
      right.parts = [];
      let i = 0, j = 0;
      while (i < a.length || j < b.length) {
        const k = i * width + j;
        if (a[i] === b[j]) {
          append(left.parts, a[i++], false);
          append(right.parts, b[j++], false);
        } else if (j === b.length || (i < a.length && lengths[k + width] >= lengths[k + 1])) {
          append(left.parts, a[i++], true);
        } else append(right.parts, b[j++], true);
      }
      return budget - cells;
    }
  }
  left.parts = [{ text: left.text, changed: !same }];
  right.parts = [{ text: right.text, changed: !same }];
  return budget;
}

// Keep original objects for partial staging. A missing-newline note belongs to
// the preceding side and must not break a replacement into two separate runs.
export function alignRows(rows) {
  const result = [];
  let budget = PATCH_CELLS;
  for (let i = 0; i < rows.length;) {
    const row = rows[i];
    if (row.kind !== '-' && row.kind !== '+') {
      result.push({ left: row, right: row });
      i++;
      continue;
    }
    const old = [], next = [];
    while (i < rows.length && (rows[i].kind === '-' || rows[i].kind === '+')) {
      const side = rows[i].kind === '-' ? old : next;
      side.push(rows[i++]);
      if (rows[i]?.kind === '' && rows[i].text.startsWith('\\ ')) side.push(rows[i++]);
    }
    let l = 0, r = 0;
    while (l < old.length || r < next.length) {
      const left = old[l++] || null, right = next[r++] || null;
      if (left && right) budget = highlight(left, right, budget);
      result.push({ left, right });
      const oldNote = old[l]?.kind === '' ? old[l++] : null;
      const newNote = next[r]?.kind === '' ? next[r++] : null;
      if (oldNote || newNote) result.push({ left: oldNote, right: newNote });
    }
  }
  return result;
}
