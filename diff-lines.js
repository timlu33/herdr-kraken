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
