import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const host = `import { spawnSync } from 'node:child_process';
export async function exec(cmd,args,{cwd,on}) {
  const r = spawnSync(cmd,args,{cwd,env:on,encoding:'utf8'});
  return {...r,code:r.status};
}`;
const hook = registerHooks({ resolve(id, ctx, next) {
  return id === 'herdr' ? {shortCircuit:true,url:'data:text/javascript,' + encodeURIComponent(host)} : next(id,ctx);
}});
const { readChanges, applyChange, commitStaged, stagedSnapshot, draftSource, amendPreview } = await import('../staging/work-git.js');
const { changeStash } = await import('../git/stash.js');
const { workState, skipEmptyPick } = await import('../git/worktree.js');
hook.deregister();

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(),'git-tree-work-'));
  t.after(() => rmSync(root,{recursive:true,force:true}));
  const env = { PATH:process.env.PATH, GIT_CONFIG_GLOBAL:'/dev/null', GIT_CONFIG_NOSYSTEM:'1',
    GIT_AUTHOR_NAME:'Test', GIT_COMMITTER_NAME:'Test', GIT_AUTHOR_EMAIL:'a@example.org', GIT_COMMITTER_EMAIL:'a@example.org' };
  const git = (...args) => execFileSync('git',args,{cwd:root,env,encoding:'utf8'}).trimEnd();
  const write = (name, text) => writeFileSync(join(root,name),text);
  git('init','-q','-b','main');
  return {root,git,write,ctx:[root,env], snapshot:()=>stagedSnapshot(root,env), files:async()=> (await readChanges(root,env)).files};
}

function stoppedPick(t, sequence = false) {
  const repo = fixture(t);
  const {root,git,write,ctx:[,env]} = repo;
  write('a','base'); git('add','a'); git('commit','-qm','base');
  git('switch','-qc','topic');
  write('a','theirs'); git('commit','-qam','theirs');
  const pick = git('rev-parse','HEAD');
  write('b','next'); git('add','b'); git('commit','-qm','next');
  git('switch','-q','main');
  write('a','ours'); git('commit','-qam','ours');
  const args = sequence ? [pick,'topic'] : [pick];
  assert.equal(spawnSync('git',['cherry-pick',...args],{cwd:root,env}).status,1);
  assert.equal(git('rev-parse','CHERRY_PICK_HEAD'),pick);
  return {...repo,pick,head:git('rev-parse','HEAD')};
}

test('resolving to HEAD offers skip, not another empty cherry-pick commit', async t => {
  const {root,git,write,ctx,head,pick} = stoppedPick(t);
  const conflict = await workState(...ctx);
  assert.equal(conflict.conflicts,1);
  assert.ok(!conflict.emptyPick);
  write('a','ours'); git('add','a');
  write('notes','untracked');
  const work = await workState(...ctx);
  assert.equal(work.op,'cherry-pick');
  assert.equal(work.emptyPick.oid,pick);
  assert.equal((await skipEmptyPick(...ctx,work.emptyPick)).code,0);
  assert.equal((await workState(...ctx)).op,null);
  assert.equal(git('rev-parse','HEAD'),head);
  assert.equal(git('show',':a'),'ours');
  assert.equal(readFileSync(join(root,'a'),'utf8'),'ours');
  assert.equal(readFileSync(join(root,'notes'),'utf8'),'untracked');
});

test('a stale skip cannot discard unstaged or newly staged resolutions or skip a different pick', async t => {
  const {root,git,write,ctx,head,pick} = stoppedPick(t);
  write('a','ours'); git('add','a');
  const {emptyPick} = await workState(...ctx);
  write('a','edited');
  for (const staged of [false,true]) {
    if (staged) git('add','a');
    const work = await workState(...ctx);
    assert.equal(work.staged,staged);
    assert.ok(!work.emptyPick);
    assert.notEqual((await skipEmptyPick(...ctx,emptyPick)).code,0);
    assert.equal(git('rev-parse','CHERRY_PICK_HEAD'),pick);
    assert.equal(git('show',':a'),staged ? 'edited' : 'ours');
    assert.equal(readFileSync(join(root,'a'),'utf8'),'edited');
  }
  write('a','ours'); git('add','a');
  git('update-ref','CHERRY_PICK_HEAD',git('rev-parse','topic'));
  assert.notEqual((await skipEmptyPick(...ctx,emptyPick)).code,0);
  assert.equal(git('rev-parse','CHERRY_PICK_HEAD'),git('rev-parse','topic'));
  assert.equal(git('rev-parse','HEAD'),head);
});

test('skip continues the reviewed sequence, but not an edited todo list', async t => {
  const {root,git,write,ctx,head} = stoppedPick(t,true);
  write('a','ours'); git('add','a');
  const {emptyPick} = await workState(...ctx);
  const todo = readFileSync(join(root,'.git/sequencer/todo'),'utf8');
  write('.git/sequencer/todo',todo.split('\n')[0] + '\n');
  assert.notEqual((await skipEmptyPick(...ctx,emptyPick)).code,0);
  assert.equal(git('rev-parse','HEAD'),head);
  write('.git/sequencer/todo',todo);
  assert.equal((await skipEmptyPick(...ctx,emptyPick)).code,0);
  assert.equal(git('rev-parse','HEAD^'),head);
  assert.equal(git('show',':b'),'next');
  assert.equal(git('status','--porcelain'),'');
});

test('stash rename preserves neighbours and parents; stale pop and drop refuse moved entries', async t => {
  const {root,git,write,ctx:[,on]} = fixture(t);
  write('a','base'); git('add','a'); git('commit','-qm','base');
  const push = text => { write('a',text); git('stash','push','-qm',text); };
  const stack = () => git('stash','list','--format=%H %gs');
  push('one'); push('two');
  const hash = git('rev-parse','stash@{1}'), p = {root,on,hash,stash:'stash@{1}'}, before = stack();
  push('three');
  for (const op of ['pop','drop','rename']) await assert.rejects(changeStash(p,op,before,'wrong'),/changed/);
  assert.equal(readFileSync(join(root,'a'),'utf8'),'base');
  const original = stack(), renamed = await changeStash(p,'rename',original,'new\n\nbody');
  assert.equal(stack(),original.replace(`${hash} On main: one`,`${renamed} new`));
  assert.equal(git('show','-s','--format=%T %P',renamed),git('show','-s','--format=%T %P',hash));
  await changeStash({...p,hash:git('rev-parse',p.stash)},'drop');
  await changeStash({...p,hash:renamed},'pop');
  assert.equal(readFileSync(join(root,'a'),'utf8'),'one');
  await changeStash({...p,stash:'stash@{0}',hash:git('rev-parse','stash')},'drop');
  assert.equal(stack(),'');
});

test('literal batch selection leaves hidden paths alone, including before first commit', async t => {
  const {ctx,git,write,files,snapshot} = fixture(t);
  for (const path of ['a*','a1','-b']) write(path,path);
  await applyChange(...ctx,'stage',(await files()).filter(f=>f.path !== 'a1'));
  assert.equal(git('ls-files'),'-b\na*');
  const snap = await snapshot();
  const source = await draftSource(...ctx,snap);
  assert.equal(git('diff','--name-only',source.base,source.tree),'-b\na*');
  await assert.rejects(amendPreview(...ctx,snap),/No commit/);
  await applyChange(...ctx,'unstage',(await files()).filter(f=>!f.untracked));
  assert.equal(git('ls-files'),'');
  assert.equal((await files()).filter(f=>f.untracked).length,3);
});

test('fixed AI source and approval reject re-staging the same path or switching branches', async t => {
  const {ctx,git,write,snapshot} = fixture(t);
  write('a','base'); git('add','.'); await commitStaged(...ctx,'base',await snapshot());
  write('a','one'); git('add','.'); const snap = await snapshot(), source = await draftSource(...ctx,snap);
  write('a','two'); assert.equal((await snapshot()).id,snap.id);
  git('add','.'); assert.equal(git('show',source.tree+':a'),'one');
  await assert.rejects(commitStaged(...ctx,'wrong',snap),/changed/);
  await assert.rejects(draftSource(...ctx,snap),/changed/);
  const updated = await snapshot(); git('switch','-qc','other');
  await assert.rejects(commitStaged(...ctx,'wrong',updated,'keep'),/changed/);
  assert.equal(git('show','HEAD:a'),'base');
});

test('amend detects published tip, preserves unstaged edits and supports both message modes', async t => {
  const {ctx,git,write,root,snapshot} = fixture(t);
  write('a','base'); git('add','.'); git('commit','-qm','summary\n\nbody');
  git('update-ref','refs/remotes/origin/main','HEAD');
  write('a','staged'); git('add','.'); write('a','working');
  const preview = await amendPreview(...ctx,await snapshot());
  assert.equal(preview.remote,'origin/main');
  await commitStaged(...ctx,'',preview,'keep');
  assert.equal(git('log','-1','--format=%B'),'summary\n\nbody');
  assert.equal(git('show','HEAD:a'),'staged');
  assert.equal(readFileSync(join(root,'a'),'utf8'),'working');
  git('add','.'); await commitStaged(...ctx,'replacement',await snapshot(),'amend');
  assert.equal(git('log','-1','--format=%B'),'replacement');
  assert.equal(git('rev-list','--count','HEAD'),'1');
});

test('discarding all keeps staged versions, ignored files and paths left out', async t => {
  const {root,git,write,ctx,files} = fixture(t);
  const read = name => readFileSync(join(root,name),'utf8');
  mkdirSync(join(root,'dir')); mkdirSync(join(root,'swap'));
  for (const name of ['a','gone','dir/deep','swap/file','hidden']) write(name,'base');
  write('.gitignore','ignored'); git('add','.'); git('commit','-qm','base');
  write('a','staged'); git('add','a'); write('a','working');
  write('only-staged','kept'); git('add','only-staged');
  rmSync(join(root,'gone')); rmSync(join(root,'dir'),{recursive:true});
  rmSync(join(root,'swap'),{recursive:true}); write('swap','now a file');
  mkdirSync(join(root,'new dir')); write('new dir/*','x'); write('-n','x'); write('ignored','x'); write('hidden','edited');
  const index = git('ls-files','--stage'), list = (await files()).filter(f => (f.untracked || f.worktree !== ' ') && f.path !== 'hidden');
  await applyChange(...ctx,'discard',list);
  assert.equal(git('ls-files','--stage'),index);
  assert.deepEqual(['a','only-staged','gone','dir/deep','swap/file','hidden','ignored'].map(read),['staged','kept','base','base','base','edited','x']);
  assert.ok(!existsSync(join(root,'new dir/*')) && !existsSync(join(root,'-n')));
});

test('one stale, conflicted or nested file stops the whole discard before it writes', async t => {
  const {root,git,write,ctx,files} = fixture(t);
  write('a','base'); write('b','base'); mkdirSync(join(root,'sub')); write('sub/c','base');
  git('add','.'); git('commit','-qm','base');
  write('a','edited'); write('b','edited'); write('new','x'); write('sub/c','edited');
  const refused = async (list, reason) => {
    await assert.rejects(applyChange(...ctx,'discard',list),reason);
    assert.equal(readFileSync(join(root,'a'),'utf8'),'edited');
    assert.ok(existsSync(join(root,'new')));
  };
  const list = await files();
  git('add','b');
  await refused(list,/status changed.*b/);
  git('restore','--staged','b');
  await refused([...list,{path:'z',index:'U',worktree:'U',conflict:true}],/conflicted/);
  await refused([],/No files/);
  execFileSync('git',['init','-q'],{cwd:join(root,'sub')});
  await refused([...list.filter(f => f.path !== 'sub/c'),{path:'sub/c',index:' ',worktree:'M',untracked:false,conflict:false}],/nested|status changed/);
});

test('a modified submodule stops the whole discard', async t => {
  const {root,git,write,ctx,files} = fixture(t), other = fixture(t);
  other.write('x','1'); other.git('add','.'); other.git('commit','-qm','one');
  git('-c','protocol.file.allow=always','submodule','--quiet','add',other.root,'lib');
  write('a','base'); git('add','.'); git('commit','-qm','base');
  write('a','edited'); writeFileSync(join(root,'lib/x'),'2');
  await assert.rejects(applyChange(...ctx,'discard',await files()),/submodule.*lib/);
  assert.equal(readFileSync(join(root,'a'),'utf8'),'edited');
});
