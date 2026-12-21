import { test } from 'node:test';
import assert from 'node:assert/strict';
import { alignRows } from '../diff/diff-lines.js';

const row = (kind, text) => ({ kind, text });
const note = () => row('', '\\ No newline at end of file');

test('unequal replacements preserve staging identity and stop at context and hunks', () => {
  const header = row('@', '@@'), context = row(' ', 'same');
  const a = row('-', 'a'), b = row('-', 'b'), c = row('+', 'c'), d = row('+', 'd');
  const split = alignRows([header, a, b, c, context, d]);
  const expected = [[header, header], [a, c], [b, null], [context, context], [null, d]];
  assert.equal(split.length, expected.length);
  expected.forEach(([left, right], i) => {
    assert.equal(split[i].left, left);
    assert.equal(split[i].right, right);
  });
});

test('newline notes follow their own line without consuming a replacement', () => {
  const a = row('-', 'a'), b = row('+', 'b'), c = row('+', 'c'), x = note(), y = note();
  assert.deepEqual(alignRows([a, x, b, c, y]), [
    { left: a, right: b }, { left: x, right: null }, { left: null, right: c }, { left: null, right: y },
  ]);
});

test('coalesces unchanged runs and preserves Unicode, punctuation and spaces', () => {
  const a = row('-', '名稱 = café(🚀)  '), b = row('+', '名稱 = 你好(🌙)  ');
  alignRows([a, b]);
  for (const [line, word, icon] of [[a, 'café', '🚀'], [b, '你好', '🌙']]) {
    assert.deepEqual(line.parts, ['名稱 = ', word, '(', icon, ')  '].map((text, i) => ({ text, changed: i % 2 === 1 })));
  }
});

test('oversized token grids fall back to intact lines', () => {
  const a = row('-', 'a.'.repeat(900)), b = row('+', 'b.'.repeat(900));
  alignRows([a, b]);
  for (const line of [a, b]) assert.deepEqual(line.parts, [{ text: line.text, changed: true }]);
});
