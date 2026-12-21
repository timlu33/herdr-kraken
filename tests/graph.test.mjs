import test from 'node:test';
import assert from 'node:assert/strict';
import { parse, parseNumstat, parseStashes } from '../git/log.js';
import { layoutGraph, markWork, withStashes, withWork } from '../graph/layout.js';
import { labelWidth } from '../graph/geometry.js';

const commit = (hash, parents = '', refs = '') => parse([hash, parents, refs, 'subject', 'author', 'now'].join('\x1f'));

test('a merge separates its parents and rejoins the common ancestor', () => {
  const rows = [commit('m', 'a b'), commit('a', 'c'), commit('b', 'c'), commit('c')];
  assert.equal(layoutGraph(rows), 2);
  assert.deepEqual(rows[0].graph.out, [0, 1]);
  assert.deepEqual(rows[1].graph.through, [1]);
  assert.deepEqual(rows[2].graph.out, [0]);
  assert.deepEqual(rows[3].graph.into, [0]);
});

test('linked changes sharing HEAD stay distinct and filtered tips stay hidden', () => {
  const counts = { added: 1, modified: 0, deleted: 0, conflicts: 0 };
  const trees = [{ path: '/other', head: 'a', counts }, { path: '/hidden', head: 'b', counts }];
  const rows = withWork([commit('a')], 'a', { ...counts, trees }, '/main');
  layoutGraph(rows);
  markWork(rows);
  assert.deepEqual(rows.map(r => r.hash), ['WORKTREE', 'WORKTREE:/other', 'a']);
  assert.deepEqual(rows[1].graph.dashed, [0]);
  assert.deepEqual(rows[1].graph.out, rows[2].graph.into);
});

test('stashes use the first parent and preserve the base lane', () => {
  const rows = [commit('a')];
  const stash = parseStashes(['stash@{0}', 's', 'a index', 'On main: draft', 'today'].join('\x1f'));
  const graph = withStashes(rows, stash, layoutGraph(rows));
  assert.deepEqual(graph.rows.map(r => r.subject), ['draft', 'subject']);
  assert.deepEqual(graph.rows[1].graph.into, [1]);
  assert.equal(graph.rows[1].graph.col, 0);
});

test('decorated HEAD, remote and tag stay distinct; wide labels occupy two columns', () => {
  const { refs } = commit('a', '', 'HEAD -> refs/heads/main, refs/remotes/origin/main, tag: refs/tags/v1');
  assert.deepEqual(refs.map(r => r.kind), ['local', 'remote', 'tag']);
  assert.equal(refs[0].head, true);
  assert.equal(labelWidth({ name: '中' }), labelWidth({ name: 'ab' }));
});

test('binary deletion keeps tabs in the filename', () => {
  assert.deepEqual(parseNumstat(':100644 000000 a b D\0a\tb\0-\t-\ta\tb\0'),
    [{ path: 'a\tb', deleted: true, add: null, del: null }]);
});
