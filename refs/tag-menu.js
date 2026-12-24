import { closeOverlay, exec, notify, setShared } from "herdr";
import { compareSelected, openComparison, selectBase } from "../compare/compare.js";
import { webLink } from "../providers/remote.js";
import { openTagDetails } from "./tag-details.js";
import { previousTag } from "./tag-versions.js";
import { openReleaseNotes } from "./release.js";
import { changeTag, readTags, remoteTags } from "./tag-git.js";
import { isHold } from "./hold.js";
import { previewUnhold, unhold } from "./unhold.js";
import { gitRead } from "../git/client.js";

const item = (action, label, extra) => ({ op: "tag", action, label, ...extra });
const remove = (action, label, confirm) => item(action, label, { danger: true, confirm });
const revision = r => ({ ref: r.hash, label: `tag: ${r.name}` });

export function graphTagItems(row, remote) {
  if (!row.oid) return [];
  if (isHold(row.name)) return [
    item("holdDetails", `View Hold Details · ${row.name}`, { row, separator: true }),
    item("changes", `View Changes · ${row.name}`, { row }),
    { op: "holds", label: `Open Hold Manager · ${row.name}`, name: row.name },
    item("unhold", `Unhold ${row.name}…`, { row, danger: true }),
  ];
  const list = [];
  if (remote) list.push(item("push", `Push tag ${row.name} to ${remote}`));
  list.push(remove("delete-local", `Delete tag ${row.name}`, `Confirm local deletion: ${row.name}`));
  if (remote) list.push(remove("delete-both", `Delete tag ${row.name} and on ${remote}`, `Delete here and on ${remote}: ${row.name}`));
  return list.map((it,i) => ({ ...it, row, separator: i === 0 }));
}

export function tagItems({ row:r, remote, provider, compareBase, holds }) {
  const hold = isHold(r.name);
  const list = [item("details", hold ? "View Hold Details" : "View Tag Details")];
  if (hold && r.oid && r.hash) list.push(item("changes", "View Changes"));
  if (holds && r.oid && r.hash) list.push(item("jump", "Show in Graph"));
  if (!holds && r.oid && r.hash) {
    const pinned = compareBase?.ref === r.hash && compareBase.label === revision(r).label;
    list.push(item("jump", "Show in Graph"), item("head", "Compare with HEAD", {separator:true}),
      item("previous", "Compare with Previous Tag"), item("select", pinned ? "Clear Compare Selection" : "Select for Compare"));
    if (compareBase && !pinned) list.push(item("selected", `Compare with ${compareBase.label}`));
    list.push(item("release", "Generate Release Notes…", {separator:true}));
    list.push({ op:"branch", prompt:"branch", label:"Create Branch from Tag…", separator:true },
      item("detach", "Checkout Detached HEAD…", {confirm:`Detach at ${r.hash.slice(0,10)}? Click again`}));
  }
  list.push({op:"copy",label:"Copy Tag Name",copy:r.name,separator:true});
  if (r.hash) list.push({op:"copy",label:"Copy Commit SHA",copy:r.hash});
  if (r.oid) list.push({op:"copy",label:"Copy Tag SHA",copy:r.oid});
  if (r.remoteOid && r.remoteOid !== r.oid) list.push({op:"copy",label:"Copy Remote Tag SHA",copy:r.remoteOid});
  if (provider && r.status !== "local") list.push(item("web",`Open Tag on ${provider.provider === "gitlab" ? "GitLab" : "GitHub"}`));
  if (remote && r.oid && !r.remoteOid) list.push(item("push",`Push Tag to ${remote}`,{separator:true}));
  if (!r.oid && r.remoteOid) list.push(item("fetch",`Fetch Tag from ${remote}`,{separator:true}));
  if (hold && (!remote || remote === "origin")) list.push(item("unhold", `Unhold ${r.name}…`, { separator:true, danger:true }));
  if (holds) return list;
  if (r.oid) list.push(remove("delete-local","Delete Local Tag…",`Confirm local deletion: ${r.name}`));
  if (r.remoteOid) list.push(remove("delete-remote",`Delete Remote Tag on ${remote}…`,`Delete ${r.remoteOid.slice(0,10)} on ${remote} for everyone`));
  if (r.status === "synced") list.push(remove("delete-both",`Delete Here and on ${remote}…`,`Delete ${r.name} here and on ${remote}`));
  return list;
}

export function chooseTag(v,p,it,i,cx) {
  const { root,on,remote,overlay } = p, r = it.row ?? p.row, action = it.action;
  const done = () => closeOverlay(overlay);
  switch (action) {
    case "details": openTagDetails(p,r,remote); return done();
    case "release": openReleaseNotes(p, r); return done();
    case "web": cx.open_url(webLink({...p.provider,tag:r.name},"tag")); return done();
    case "jump":
      setShared("git-tree.jump", {root,on,hash:r.hash,seq:Date.now()});
      done(); return closeOverlay(p.manager);
    case "select":
      selectBase(root,on,p.compareBase?.ref === r.hash && p.compareBase.label === revision(r).label ? null :
        {hash:r.hash,short:revision(r).label,subject:r.subject});
      return done();
    case "selected": compareSelected(root,on,p.compareBase,revision(r)); return done();
    case "head": openComparison(root,on,revision(r),{ref:"HEAD",label:"HEAD"}); return done();
  }
  const arm = () => { v.confirming = i; v.at = i; };
  const preflight = (action === "unhold" || (it.row && action === "delete-both")) && v.confirming !== i;
  if (it.confirm && v.confirming !== i && !preflight) { arm(); cx.notify(); return; }
  v.busy = it.label; cx.notify();
  cx.spawn(async cx => {
    let keep = false;
    try {
      if (action === "unhold") {
        if (preflight) {
          it.preview = await previewUnhold(p, r);
          it.confirm = `Delete ${it.preview.scope}: ${r.name}`;
          arm(); keep = true;
        } else {
          try { await unhold(p, it.preview); }
          finally { setShared("git-tree.tagsChanged", { root, on, seq:Date.now() }); }
          notify({ title:`Hold removed (${it.preview.scope})`, body:r.name, level:"success" });
        }
      } else if (action === "holdDetails") {
        const local = (await readTags(p)).rows.find(t => t.name === r.name && t.oid === r.oid);
        if (!local) throw new Error("Hold changed. Refresh the graph.");
        openTagDetails(p, { ...local, status:"unknown" }, "origin");
      } else if (action === "changes") {
        const parent = (await gitRead(exec, p, ["rev-parse", "--verify", "--end-of-options", `${r.hash}^1`],
          { message:"Cannot read the first parent of this Hold." })).trim();
        openComparison(root, on, { ref:parent, label:`First parent · ${parent.slice(0,7)}` }, revision(r));
      } else if (preflight) {
        // The graph doesn't have a remote snapshot. Never delete a different
        // remote annotation just because it points at the same commit.
        const snapshot = await remoteTags(p,remote,true);
        const peer = snapshot.rows.find(row => row.name === r.name);
        if (peer?.remoteOid !== r.oid) throw new Error("Remote tag differs or is missing. Check remote in Tags before deleting.");
        it.row = { ...r, endpoint:snapshot.endpoint, remoteOid:peer.remoteOid };
        arm(); keep = true;
      } else if (action === "previous") {
        const previous = await previousTag(p,r,(await readTags(p)).rows);
        if (!previous) throw new Error("No earlier reachable tag. Use Select for Compare to choose a base.");
        openComparison(root,on,revision(previous),revision(r));
      } else if (action === "detach") {
        const result = await exec("git",["switch","--detach",r.hash],{cwd:root,on,timeout:60000});
        if (result.code !== 0) throw new Error(result.stderr.trim() || "Checkout failed");
        setShared("git-tree.branchesChanged",{root,on,seq:Date.now()});
        notify({title:`Detached at ${r.name}`,body:"Create a branch before committing to keep your work.",level:"info"});
      } else {
        try { await changeTag(p,action,r,remote); }
        finally { setShared("git-tree.tagsChanged",{root,on,seq:Date.now()}); }
        const labels = { push:`Pushed to ${remote}`,fetch:`Fetched from ${remote}`,"delete-local":"Deleted locally",
          "delete-remote":`Deleted on ${remote}`,"delete-both":`Deleted locally and on ${remote}` };
        notify({title:labels[action],body:r.name,level:"success"});
      }
    } catch (e) { notify({title:`${it.label} failed`,body:e.message ?? String(e),level:"error",timeout:12000}); }
    finally { if (keep) { v.busy = null; if (!v.closed) cx.notify(); } else done(); }
  });
}
