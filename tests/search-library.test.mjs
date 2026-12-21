import test from 'node:test';
import assert from 'node:assert/strict';
import { libraryKey, remember, resolveSaved, saveEntry } from '../search/library.js';
import { parseQuery } from '../search/query.js';

const empty = { history: [], saved: [] };
const run = (library, query) => remember(library, parseQuery(query));

test('same checkout paths on different machines have separate search libraries', () => {
  const local = libraryKey({ root: '/code' });
  assert.equal(local, libraryKey({ root: '/code', on: null }));
  assert.notEqual(local, libraryKey({ root: '/code', on: 'builder' }));
  assert.notEqual(libraryKey({ root: 'b:c', on: 'a' }), libraryKey({ root: 'c', on: 'a:b' }));
});

test('history keeps 20 distinct successful queries and promotes a reordered repeat', () => {
  let library = empty;
  for (let i = 0; i < 21; ++i) library = run(library, `author:me subject:fix${i}`);
  library = run(library, 'subject:"fix1"  author:me');
  assert.equal(library.history.length, 20);
  assert.equal(library.history[0], 'author:me subject:fix1');
  assert.equal(library.history[1], 'author:me subject:fix20');
  assert.equal(library.history.at(-1), 'author:me subject:fix2');
});

test('private, negative pickaxe, empty and paused searches leave no history', () => {
  const library = run(empty, 'message:public');
  for (const q of ['code:secret', 'file:*.js -diff:secret', 'DIFF:"not public"', '-code:secret', '  ']) {
    assert.equal(run(library, q), library);
  }
  const paused = { ...library, paused: true };
  assert.equal(run(paused, 'another'), paused);
  assert.equal(saveEntry([], null, 'Explicit', 'code:secret', 0)[0].query, 'code:secret');
});

test('edits retain pins and refuse ambiguous names or invalid queries', () => {
  const previous = [{ name: 'Mine', pinned: true, query: 'author:me', days: 0 }];
  const saved = saveEntry(previous, 'Mine', ' This branch ', 'branch:current', 0);
  assert.deepEqual(saved, [{ name: 'This branch', pinned: true, query: 'branch:current', days: 0 }]);
  assert.throws(() => saveEntry(saved, null, 'this BRANCH', 'x', 0), /unique/);
  assert.throws(() => saveEntry(saved, null, ' ', 'x', 0), /name/);
  assert.throws(() => saveEntry(saved, null, 'Broken', 'author:', 0), /value/);
  assert.throws(() => saveEntry(saved, null, 'Empty', '', 0), /query/);
});

test('rolling windows replace fixed dates and follow local calendar days across leap day and New Year', () => {
  const query = 'author:me after:2026-01-01 before:2026-01-31';
  const [week] = saveEntry([], null, 'Week', query, 7);
  assert.equal(resolveSaved(week, new Date(2024, 2, 2)), 'author:me after:2024-02-25 before:2024-03-02');
  assert.equal(resolveSaved(week, new Date(2025, 0, 2)), 'author:me after:2024-12-27 before:2025-01-02');
  assert.equal(resolveSaved(saveEntry([], null, 'Month', '', 30)[0], new Date(2025, 2, 20)), 'after:2025-02-19 before:2025-03-20');
  assert.equal(resolveSaved(saveEntry([], null, 'Fixed', query, 0)[0]), query);
});
