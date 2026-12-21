import { InputState, VirtualListScrollHandle } from 'gpui-base';
import { checking, closeOverlay, openOverlay, props, shared, setShared, notify, run, exec } from 'herdr';
import { listTrees, treeStatus } from './data.js';
import { openCreate } from './create.js';
import { locations, openSpace } from './spaces.js';
import { removeTree, prunePreview, pruneTrees, lockTree, unlockTree } from './maintenance.js';
import { managerView } from './view.js';
import { forms } from './forms.js';
import { openWorkFiles } from '../staging/work.js';
import { openComparison } from '../compare/compare.js';

const changed = 'git-tree.treesChanged';
const work = 'git-tree.workChanged';
export function openTrees(root,on) {
  openOverlay({mod:'git-tree',kind:'window',key:'git-tree-trees',width:1050,height:690,props:{trees:true,root,on}});
}
export function initTrees(v,cx) {
  const {root,on} = props();
  v.ctx = {root,on}; v.rows = []; v.visible = []; v.index = 0; v.pending = 0;
  v.handle = cx.focus_handle(); v.handle.focus(); v.scroll = VirtualListScrollHandle.new();
  v.filters = ['All','Current','Dirty','Clean','Active','Locked','Detached','Prunable','Conflict'];
  v.sorts = ['Last Commit','Branch','Folder','Changes','Agent Status'];
  v.filter = 'All'; v.sort = v.sorts[0];
  v.search = InputState.new({placeholder:'Search branch, path, SHA, commit or agent'});
  v.reason = InputState.new({placeholder:'Optional lock reason'});
  v.search.on('change',(_,cx) => { v.index = 0; v.scroll.scroll_to_item(0); cx.notify(); });
  v.action = (op,cx,value) => action(v,op,cx,value);
  v.treeSeq = shared(changed)?.seq; v.workSeq = shared(work)?.seq;
  if (!checking()) load(v,cx);
}
export function closeTrees(v) {
  v.closed = true; v.search.release(); v.reason.release(); v.scroll.release();
}
function load(v,cx,path) {
  v.loading = true; v.error = null;
  cx.spawn(async cx => {
    try {
      const rows = await listTrees(v.ctx);
      if (v.closed) return;
      const previous = new Map(v.rows.map(r => [r.path,r]));
      v.rows = rows;
      const queue = [];
      for (const r of rows) {
        r.folder = r.path.split('/').pop();
        r.query = [r.path,r.branch,r.head,r.upstream,r.subject,r.body].join('\n').toLowerCase();
        const old = previous.get(r.path);
        if (r.bare || r.prunable) continue;
        if (path && r.path !== path && old?.status && old.head === r.head) r.status = old.status;
        else queue.push(r);
      }
      v.pending = queue.length; v.loading = false; cx.notify();
      async function scan() {
        while (queue.length && !v.closed) {
          const row = queue.pop();
          try { row.status = await treeStatus(v.ctx,row); }
          catch (e) { row.error = e.message ?? String(e); }
          v.pending--; if (!v.closed) cx.notify();
        }
      }
      await Promise.all([scan(),scan()]);
    } catch (e) { v.error = e.message ?? String(e); }
    finally { v.loading = false; if (!v.closed) cx.notify(); }
  });
}
const priority = {blocked:4,done:3,working:2,idle:1};
function filter(v) {
  const selected = v.visible[v.index]?.path, q = v.search.value().trim().toLowerCase();
  const live = locations(v.ctx, v.rows);
  v.counts = Object.fromEntries(v.filters.map(f => [f,0]));
  v.visible = v.rows.filter(r => {
    r.agents = live.agentsFor(r.path).sort((a,b) => priority[b.status]-priority[a.status]);
    r.occupied = live.occupied(r.path);
    const s = r.status;
    r.changes = s ? s.added+s.modified+s.deleted+s.conflicts : -1;
    const flags = {All:true,Current:r.current,Dirty:s?.dirty,Clean:s && !s.dirty,Active:r.agents.length,Locked:r.locked,Detached:r.detached,Prunable:r.prunable,Conflict:s?.conflicts};
    for (const f of v.filters) if (flags[f]) v.counts[f]++;
    return flags[v.filter] && (!q || r.query.includes(q) || r.agents.some(a => a.name.toLowerCase().includes(q)));
  });
  v.visible.sort((a,b) => {
    switch(v.sort) {
      case 'Branch': return (a.branch ?? '').localeCompare(b.branch ?? '');
      case 'Folder': return a.folder.localeCompare(b.folder);
      case 'Changes': return b.changes-a.changes;
      case 'Agent Status': return (priority[b.agents[0]?.status] ?? 0)-(priority[a.agents[0]?.status] ?? 0);
      default: return (b.time ?? 0)-(a.time ?? 0);
    }
  });
  v.index = Math.max(0,v.visible.findIndex(r => r.path === selected));
}
export function renderTrees(v,cx) {
  if (!v.busy && !v.form && !v.loading && !v.pending) {
    const trees = shared(changed), file = shared(work);
    const same = e => (e.on ?? null) === (v.ctx.on ?? null);
    if (trees && trees.seq !== v.treeSeq && same(trees) && trees.root === v.ctx.root) {
      v.treeSeq = trees.seq; load(v,cx);
    } else if (file && file.seq !== v.workSeq && same(file) && v.rows.some(r => r.path === file.root)) {
      v.workSeq = file.seq; load(v,cx,file.root);
    }
  }
  filter(v);
  return v.form ? forms(v) : managerView(v);
}
function execute(v,cx,task) {
  v.busy = true; cx.notify();
  cx.spawn(async cx => {
    try { await task(); }
    catch (e) { v.error = e.message ?? String(e); }
    finally { v.busy = false; if (!v.closed) cx.notify(); }
  });
}
function action(v,op,cx,value) {
  if (v.busy) return;
  if (op === 'select' || op === 'menu') v.index = value ?? v.index;
  const row = v.form?.row ?? v.visible[v.index], ctx = v.ctx;
  const close = () => closeOverlay(props().overlay);
  v.error = null;
  switch(op) {
    case 'close': return close();
    case 'refresh': if (!v.loading && !v.pending) load(v,cx); break;
    case 'filter': v.filter = value; v.visible = []; v.scroll.scroll_to_item(0); break;
    case 'sort': v.sort = v.sorts[(v.sorts.indexOf(v.sort)+1)%v.sorts.length]; break;
    case 'select': break;
    case 'create': return openCreate(ctx);
    case 'back': v.form = null; v.handle.focus(); break;
    case 'prune': return execute(v,cx,async () => {
      const rows = await prunePreview(ctx);
      if (!rows.length) return notify({title:'No stale worktree records to prune',level:'info'});
      v.form = {op,rows};
    });
    case 'menu': case 'remove': case 'lock': case 'unlock':
      if (!row) return;
      v.form = {op,row}; v.handle.focus();
      if (op === 'lock') { v.reason.set_value(''); v.reason.focus(); }
      break;
    case 'confirm': return execute(v,cx,async () => {
      const occupied = path => locations(ctx).occupied(path);
      const {op,rows} = v.form;
      if (op === 'prune') await pruneTrees(ctx,rows,occupied);
      else if (op === 'remove') await removeTree(ctx,row,occupied);
      else if (op === 'lock') await lockTree(ctx,row,v.reason.value());
      else if (op === 'unlock') await unlockTree(ctx,row);
      else return;
      notify({title:op === 'prune' ? `Pruned ${rows.length} worktree records` : `Worktree ${op === 'remove' ? 'removed' : op+'ed'}`,body:row?.path,level:'success'});
      v.form = null; v.handle.focus(); setShared(changed,{...ctx,seq:Date.now()});
    });
    case 'copy': case 'branch':
      cx.write_to_clipboard(op === 'copy' ? row.path : row.branch);
      notify({title:'Copied',level:'success'}); v.form = null; break;
    case 'changes': openWorkFiles(row.path,ctx.on); v.form = null; break;
    case 'graph': setShared('git-tree.jump',{...ctx,hash:row.head,recovery:true,seq:Date.now()}); return close();
    case 'compare': openComparison(ctx.root,ctx.on,{ref:row.head,label:row.branch || row.head.slice(0,10)},{ref:'HEAD',label:'HEAD'}); v.form = null; break;
    case 'agent': run('agent.focus',{terminal:row.agents[0].address}); return close();
    case 'open': case 'terminal': return execute(v,cx,async () => { await openSpace(ctx,row.path,null,v.rows,op === 'terminal'); close(); });
    case 'reveal': return execute(v,cx,async () => {
      const r = await exec('open',['-R',row.path]);
      if (r.code) throw new Error(r.stderr || 'Cannot reveal worktree');
      v.form = null;
    });
  }
  cx.notify();
}
