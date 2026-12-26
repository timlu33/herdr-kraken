import { test } from "node:test";
import assert from "node:assert/strict";
import { applySuggestions, markersRemain, parseConflicts } from "../staging/conflict-text.js";

const block = (ours, theirs, base) => `<<<<<<< HEAD\n${ours}${base === undefined ? "" : `||||||| parent\n${base}`}=======\n${theirs}>>>>>>> abc123 (登入)\n`;

test("blocks keep both sides, labels, offsets and line numbers, with or without a diff3 base", () => {
  const first = block("a\n", ""), second = block("b\n", "c\n\n", "o\n"), text = `top\n${first}mid\n${second}end`;
  const [x, y, ...rest] = parseConflicts(text);
  assert.equal(rest.length, 0);
  assert.deepEqual([x.ours, x.base, x.theirs, x.oursLabel, x.theirsLabel, x.line], ["a\n", null, "", "HEAD", "abc123 (登入)", 2]);
  assert.deepEqual([y.ours, y.base, y.theirs, y.line], ["b\n", "o\n", "c\n\n", 7]);
  assert.equal(text.slice(y.start, y.end), second);
});

test("incomplete blocks and markers of another size are not offered as conflicts, but still need confirmation", () => {
  for (const text of ["<<<<<<< HEAD\na\n", "a\n=======\nb\n", "<<<<<<< HEAD\na\n>>>>>>> x\n"]) {
    assert.deepEqual(parseConflicts(text), []);
    assert.ok(markersRemain(text));
  }
  assert.equal(parseConflicts("<<<< a\nx\n====\ny\n>>>> b\n", 4).length, 1);
  // A nested conflict in the base has longer markers.
  const nested = block("a\n", "b\n", "<<<<<<<<< x\n1\n=========\n2\n>>>>>>>>> y\n");
  assert.equal(parseConflicts(nested).length, 1);
  assert.equal(parseConflicts(nested)[0].theirs, "b\n");
  assert.equal(markersRemain("a <<<<<<< b\n"), false);
});

test("suggestions replace only blocks that are still unchanged and leave null ones to the person", () => {
  const a = block("a\n", "A\n"), b = block("b\n", "B\n"), c = block("c\n", "C\n"), text = `1\n${a}2\n${b}3\n${c}4\n`;
  const requested = parseConflicts(text);
  const apply = (now, list) => {
    const { edit, ...counts } = applySuggestions(now, requested, list);
    return [edit ? now.slice(0, edit.start) + edit.text + now.slice(edit.end) : now, counts];
  };
  assert.deepEqual(apply(text, ["x\n", null, ""]), [`1\nx\n2\n${b}3\n4\n`, { applied: 2, left: 1, stale: 0 }]);
  // Resolved by hand and typed above while the agent was working.
  const now = `new\n1\nmine\n2\n${b}3\n${c}4\n`;
  assert.deepEqual(apply(now, ["x\n", "y\n", null]), [`new\n1\nmine\n2\ny\n3\n${c}4\n`, { applied: 1, left: 1, stale: 1 }]);
  assert.deepEqual(apply("gone\n", ["x\n", "y\n", "z\n"]), ["gone\n", { applied: 0, left: 0, stale: 3 }]);
});

test("identical blocks are matched in order, and skipped once one of them is gone", () => {
  const a = block("a\n", "A\n"), text = `1\n${a}2\n${a}`, requested = parseConflicts(text);
  const { edit } = applySuggestions(text, requested, ["x\n", "y\n"]);
  assert.equal(text.slice(0, edit.start) + edit.text + text.slice(edit.end), "1\nx\n2\ny\n");
  assert.deepEqual(applySuggestions(`1\nmine\n2\n${a}`, requested, ["x\n", "y\n"]), { edit: null, applied: 0, left: 0, stale: 2 });
});
