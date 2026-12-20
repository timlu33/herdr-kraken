import { test } from 'node:test';
import assert from 'node:assert/strict';
import { indexBranches, visibleBranches, preferenceKey } from '../refs/branches.js';

test('current and exact-ref favorites stay pinned; search and filters distinguish same-named branches', () => {
  const make = (name, remote, time, ahead, behind) => ({ name, remote, time, ahead, behind,
    ref: `refs/${remote ? 'remotes' : 'heads'}/${name}`, hash:'abcd123', author:'陳', subject:'Add Login' });
  const current = make('main', null, 1, 0, 0), local = make('origin/x', null, 2, 3, 1);
  const remote = make('origin/x', 'origin', 3, 0, 0), other = make('topic', null, 9e6, 1, 2);
  Object.assign(local, {upstream:'refs/remotes/dev/login', merged:true, worktree:'/other'});
  Object.assign(other, {upstream:'refs/remotes/origin/old', gone:true});
  const state = {rows:[other, local, remote, current],current:'main',base:current.ref};
  const favorites = new Set([remote.ref]);
  const counts = indexBranches(state, favorites, 'Updated', 10e9);
  assert.deepEqual(state.rows,[current,remote,other,local]);
  assert.equal(counts.Stale,3);
  const find = (f,q='') => visibleBranches(state.rows,f,q);
  assert.deepEqual(find('Local','ORIGIN/X'),[local]);
  assert.deepEqual(find('Favorites','add login'),[remote]);
  assert.deepEqual(find('No upstream'),[current]);
  assert.deepEqual(find('Worktrees','陳'),[local]);
  assert.deepEqual(find('Merged','DEV/LOGIN'),[local]);
  assert.deepEqual(find('Unmerged'),[remote,other]);
  assert.deepEqual(find('Gone','ABCD'),[other]);
  for (const sort of ['Name','Ahead','Behind']) {
    indexBranches(state,favorites,sort);
    assert.deepEqual(state.rows.slice(2),sort === 'Behind' ? [other,local] : [local,other]);
  }
  assert.notEqual(preferenceKey(null,'/repo'),preferenceKey('other','/repo'));
  assert.notEqual(preferenceKey(null,'/repo'),preferenceKey(null,'/repo2'));
});
