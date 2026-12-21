// Display options must never change the patch used for staging or discarding.
export function displayFlags({ ignoreSpace, contextLines }) {
  const flags = [];
  if (ignoreSpace) flags.push("--ignore-all-space");
  if (contextLines != null) flags.push(`--unified=${contextLines}`);
  return flags;
}

// Preserve offsets in the original row, even when a wide glyph straddles the wrap.
const wide = /[\p{Ideographic}\p{Emoji_Presentation}\u1100-\u115f\u3000-\u30ff\uac00-\ud7a3\uff01-\uff60]/u;
function breaks(row, columns) {
  if (!row || row.text.length * 2 <= columns) return null;
  let starts = null, used = 0, offset = 0;
  for (const ch of row.text) {
    const n = wide.test(ch) ? 2 : 1;
    if (used + n > columns) {
      starts ??= [0]; starts.push(offset); used = 0;
    }
    used += n;
    offset += ch.length;
  }
  return starts;
}

// Only store one slot per aligned pair, not one object per wrapped fragment.
export function layoutPairs(pairs, columns) {
  let length = 0;
  for (const pair of pairs) {
    pair.start = length;
    const header = pair.left?.kind === "@";
    pair.a = header ? null : breaks(pair.left, columns);
    pair.b = pair.right === pair.left ? pair.a : breaks(pair.right, columns);
    length += Math.max(pair.a?.length ?? 1, pair.b?.length ?? 1);
  }
  return length;
}

export function pairAt(pairs, index) {
  let lo = 0, hi = pairs.length;
  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1;
    if (pairs[mid].start <= index) lo = mid;
    else hi = mid;
  }
  return pairs[lo];
}

export function cellAt(pair, index, right) {
  const row = right ? pair.right : pair.left, starts = right ? pair.b : pair.a;
  const part = index - pair.start;
  if (!row || part >= (starts?.length ?? 1)) return null;
  return { row, start: starts?.[part] ?? 0, end: starts?.[part + 1] ?? row.text.length };
}

// One result per matching source line. Context appears on both sides but is counted once.
export function findLines(rows, pairs, query, pickaxe = false) {
  if (!query && !pickaxe) return [];
  const pattern = query && new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "iu");
  const hits = [];
  function check(row, index, starts) {
    if (!row || row.kind === "@") return;
    const at = pattern ? row.text.search(pattern) : row.pickaxe ? 0 : -1;
    if (at < 0) return;
    let part = 0;
    while (starts && starts[part + 1] <= at) part++;
    hits.push({ row, index: index + part, at });
  }
  if (pairs) {
    for (const pair of pairs) {
      check(pair.left, pair.start, pair.a);
      if (pair.right !== pair.left) check(pair.right, pair.start, pair.b);
    }
    hits.sort((a, b) => a.index - b.index);
  } else rows.forEach((row, i) => check(row, i));
  return hits;
}
