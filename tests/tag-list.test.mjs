import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mergeTags, filterTags } from '../refs/tag-list.js';

test('different objects sharing a commit conflict; unchecked and failed lookups are never local-only', () => {
  const local = [{name:'v2',oid:'a',hash:'commit',tagger:'Tim',message:'release\n\n支援登入'},
    {name:'v1',oid:'b',hash:'commit'}, {name:'dev',oid:'c',hash:'older'}];
  const snapshot = {endpoint:'server',rows:[{name:'v2',remoteOid:'d',hash:'commit',endpoint:'server'},
    {name:'v1',remoteOid:'b',hash:'commit'}, {name:'one/two',remoteOid:'xyz',hash:'earlier'}]};
  const rows = mergeTags(local,snapshot);
  assert.deepEqual(rows.map(r=>r.status),['conflict','synced','local','remote']);
  assert.deepEqual(filterTags(rows,'登入','conflict').visible.map(r=>r.name),['v2']);
  assert.deepEqual(filterTags(rows,'XYZ','remote').visible.map(r=>r.name),['one/two']);
  assert.equal(filterTags(rows,'tim','synced').visible.length,0);
  assert.equal(filterTags(rows,'v2','all').visible[0].remoteOid,'d');
  assert.equal(rows[2].endpoint,'server');
  assert.deepEqual(mergeTags(local,null).map(r=>r.status),['unknown','unknown','unknown']);
  assert.equal(mergeTags(local,null,true)[0].status,'unavailable');
  assert.equal(mergeTags(local,{rows:[]})[0].status,'local');
});
