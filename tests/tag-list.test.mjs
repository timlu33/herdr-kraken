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

test('Holds scopes both sides before counting statuses and filters MMDD independently of Jira and SHA digits', () => {
  const local = [
    {name:'v1',oid:'release'},
    {name:'hold/0320_APP-123',oid:'a',hash:'abc123',message:'UAT\n\n待驗收'},
    {name:'hold/0401_APP-0320',oid:'b',hash:'0320abcd'},
    {name:'hold/legacy-branch',oid:'c'},
  ];
  const snapshot = {rows:[
    {name:'other/hold/0320',remoteOid:'release'},
    {name:'hold/0320_APP-123',remoteOid:'d'},
    {name:'hold/0320_APP-456',remoteOid:'e'},
  ]};
  const rows = mergeTags(local,snapshot,false,true);
  const search = q => filterTags(rows,q,'all',true);
  assert.deepEqual(search('').counts,{all:4,conflict:1,local:2,remote:1});
  assert.deepEqual(search('0320').counts,{all:2,conflict:1,remote:1});
  assert.equal(search('app-456').visible[0].remoteOid,'e');
  assert.equal(search('ABC123').visible[0].name,'hold/0320_APP-123');
  assert.equal(search('待驗收').visible[0].status,'conflict');
  assert.equal(search('legacy').visible[0].status,'local');
  assert.equal(filterTags(mergeTags(local,snapshot),'0320','all').counts.all,4);
});
