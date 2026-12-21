import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const host = `import {spawnSync} from 'node:child_process';
export async function exec(cmd,args,{cwd,on}) {
  const r = spawnSync(cmd,args,{cwd,env:on,encoding:'utf8'});
  return {...r,code:r.status};
}`;
const hook = registerHooks({resolve(id, ctx, next) {
  return id === 'herdr' ? {shortCircuit:true,url:'data:text/javascript,' + encodeURIComponent(host)} : next(id,ctx);
}});
const { applyPartial, parsePatch } = await import('../staging/partial.js');
hook.deregister();

function fixture(t, initial) {
  const root = mkdtempSync(join(tmpdir(),'partial-')), path = 'demo.txt', file = join(root,path);
  t.after(() => rmSync(root,{recursive:true,force:true}));
  const env = { PATH:process.env.PATH, GIT_CONFIG_GLOBAL:'/dev/null', GIT_CONFIG_NOSYSTEM:'1' };
  const git = (...args) => execFileSync('git',args,{cwd:root,env,encoding:'utf8'});
  const write = text => writeFileSync(file,text), index = () => git('show',':demo.txt');
  git('init','-q','-b','main');
  if (initial != null) {
    write(initial); git('add','.'); git('-c','user.name=Test','-c','user.email=test@example.org','commit','-qm','base');
  }
  const diff = staged => git('diff','--no-renames',...(staged ? ['--cached'] : []),'--',path);
  function apply(op, selected, raw = diff(op === 'unstage')) {
    const selection = typeof selected === 'number' ? [{hunk:selected}] : parsePatch(raw).hunks.flatMap((block,hunk) =>
      block.lines.flatMap((line,lineIndex) => selected.includes(line) ? [{hunk,lineIndex}] : []));
    return applyPartial(root,env,{path,scope:op === 'unstage' ? 'staged' : 'unstaged'},raw,selection,op);
  }
  return {file,git,write,index,diff,apply,work:() => readFileSync(file,'utf8')};
}

test('cross-hunk stage, single-line and whole-hunk unstage preserve independent work', async t => {
  const gap = Array.from({length:15},(_,i)=>`${i}\n`).join('');
  const f = fixture(t,gap), work = 'a\nb\n'+gap+'c\nd\n';
  f.write(work);
  await f.apply('stage',['+a','+c']);
  assert.equal(f.index(),'a\n'+gap+'c\n');
  await f.apply('unstage',['+c','+a']);
  assert.equal(f.index(),gap);
  f.git('add','.'); f.write(work+'extra\n');
  await f.apply('unstage',['+b']);
  assert.equal(f.index(),'a\n'+gap+'c\nd\n');
  await f.apply('unstage',1);
  assert.equal(f.index(),'a\n'+gap);
  assert.equal(f.work(),work+'extra\n');
  await f.apply('discard',['+b','+d']);
  assert.equal(f.work(),'a\n'+gap+'c\nextra\n');
  await f.apply('discard',['+extra']);
  assert.equal(f.work(),'a\n'+gap+'c\n');
  assert.equal(f.index(),'a\n'+gap);
});

test('partial creation and deletion preserve CRLF and missing final newline', async t => {
  const f = fixture(t,null);
  f.write('a\r\nb\r\nc'); f.git('add','.');
  await f.apply('unstage',['+b\r']);
  assert.equal(f.index(),'a\r\nc');
  assert.equal(f.work(),'a\r\nb\r\nc');
  const d = fixture(t,'a\nb\nc');
  d.git('rm','-q','demo.txt');
  await d.apply('unstage',['-b']);
  assert.equal(d.index(),'b\n');
  assert.throws(d.work,/ENOENT/);
});

test('stale index or working changes, symlinks and binary diffs cannot be applied', async t => {
  const f = fixture(t,'old\n');
  f.write('new\n'); const raw = f.diff(false);
  f.write('other\n');
  await assert.rejects(f.apply('discard',0,raw),/changed/);
  f.git('add','.');
  await assert.rejects(f.apply('unstage',0,raw),/changed/);
  assert.equal(f.index(),'other\n'); assert.equal(f.work(),'other\n');
  f.write('bin\0ary'); assert.throws(()=>parsePatch(f.diff(false)));
  rmSync(f.file); symlinkSync('elsewhere',f.file);
  await assert.rejects(f.apply('unstage',0),/symlink/);
});

test('selecting one side of a replacement leaves other changes alone; conflicts block writes', async t => {
  const f = fixture(t,'old\nend\n');
  f.write('new\nend\n'); const raw = f.diff(false);
  await f.apply('stage',['-old']); assert.equal(f.index(),'end\n');
  f.git('add','.'); await f.apply('unstage',['+new']); assert.equal(f.index(),'end\n');
  f.git('switch','-qc','side'); f.git('add','.');
  f.git('-c','user.name=T','-c','user.email=t@example.org','commit','-qm','side');
  f.git('switch','-q','main'); f.write('main\nend\n');
  f.git('-c','user.name=T','-c','user.email=t@example.org','commit','-qam','main');
  assert.throws(()=>f.git('-c','user.name=T','-c','user.email=t@example.org','merge','side'));
  await assert.rejects(f.apply('discard',0,raw),/conflicts/);
});
