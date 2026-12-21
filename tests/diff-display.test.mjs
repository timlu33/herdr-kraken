import { test } from "node:test";
import assert from "node:assert/strict";
import { alignRows, patchRows } from "../diff/diff-lines.js";
import { layoutPairs, cellAt, pairAt, findLines } from "../diff/diff-display.js";

test("wrapped sides preserve source identity and never select an adjacent line in padding", () => {
  const rows = [{ kind: "@", text: "@@ -1 +1 @@" }, { kind: "-", text: "123中🚀456" },
    { kind: "+", text: "new" }, { kind: "+", text: "only" }, { kind: " ", text: "end" }];
  const pairs = alignRows(rows);
  assert.equal(layoutPairs(pairs, 4), 6);
  const cell = (i, right) => cellAt(pairAt(pairs, i), i, right);
  assert.deepEqual([1, 2, 3].map(i => {
    const { row, start, end } = cell(i, false);
    assert.equal(row, rows[1]);
    return row.text.slice(start, end);
  }), ["123", "中🚀", "456"]);
  assert.equal(cell(2, true), null);
  assert.equal(cell(4, false), null);
  assert.equal(cell(4, true).row, rows[3]);
  assert.equal(cell(5, true).row, rows[4]);
  assert.equal(layoutPairs(pairs, 30), 4);
  assert.equal(cell(2, true).row, rows[3]);
});

test("literal case-insensitive search follows split order and counts shared context once", () => {
  const rows = [{ kind: "@", text: "@@ old [A]." }, { kind: "-", text: "abcd[a]." },
    { kind: "-", text: "[A]." }, { kind: "+", text: "[a]." }, { kind: " ", text: "[A].[a]." }];
  const pairs = alignRows(rows);
  layoutPairs(pairs, 4);
  const hits = findLines(rows, pairs, "[a].");
  assert.deepEqual(hits.map(h => h.row), [rows[3], rows[1], rows[2], rows[4]]);
  assert.deepEqual(hits.map(h => h.index), [1, 2, 3, 4]);
  assert.deepEqual(findLines(rows, null, "[a].").map(h => h.index), [1, 2, 3, 4]);
  assert.deepEqual(findLines(rows, pairs, ""), []);
});

test("late literal hits retain patch coordinates, ignore context and survive split-view wrapping", () => {
  const patch = "@@ -10,5202 +20,5202 @@\n" + " same\n".repeat(5200) + " needle\n-NEEDLE\n+\tneedle\n";
  const { rows, cut } = patchRows(patch, [{ key: "code", value: "\tneedle" }]);
  assert.equal(cut, true);
  const pairs = alignRows(rows);
  layoutPairs(pairs, 4);
  const hits = findLines(rows, pairs, null, true);
  assert.deepEqual(hits.map(h => [h.row.kind, h.row.next, h.row.text]), [["+", 5221, "    needle"]]);
  assert.equal(pairAt(pairs, hits[0].index).right, hits[0].row);
});
