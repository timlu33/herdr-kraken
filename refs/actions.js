import { InputState, ScrollHandle, VirtualListScrollHandle } from "gpui-base";
import { checking, closeOverlay, exec, notify, openOverlay, props, setShared } from "herdr";
import { chooseCompare } from "../compare/compare.js";
import { focusWorktree } from "../menu.js";
import { chooseProvider, providerItems } from "../providers/provider-menu.js";
import { invalidateRequests } from "../providers/cache.js";
import { menuTargets, PROVIDER_CONFIG, readProviders } from "../providers/remote.js";
import { changeBranch, upstreamOptions } from "./action-git.js";
import { openRecovery } from "../recovery/center.js";
import { openCreate } from "../trees/create.js";
import { openReleaseLine } from "../release/manager.js";
export { renderBranchActions } from "./actions-view.js";

function snapshot({ ref, name, branch, remote, hash, upstream, worktree, isDefault }) {
  return { ref, name, branch, remote, hash, upstream, worktree, isDefault };
}

// Don't serialize the manager's full list, search keys or commit metadata into a popup.
export function openBranchActions(ctx, state, row, mode = "menu") {
  const { current, rows, remotes } = state;
  const p = { ...ctx, branchActions: true, mode, current, row: row && snapshot(row) };
  if (row) {
    p.configured = row.remote ? remotes.includes(row.remote) : remotes.length > 0;
    p.published = [];
    for (const r of rows) {
      if (!r.remote && r.name === current) p.head = r.hash;
      if (row.remote && !r.remote && r.name === row.branch) {
        if (r.upstream === row.ref) p.local = snapshot(r);
        else p.taken = true;
      }
      if (!row.remote && r.remote && (r.ref === row.upstream || r.branch === row.branch)) p.published.push(r.name);
    }
  }
  openOverlay({ mod: "git-tree", kind: "popup", width: 408, height: mode === "menu" ? 548 : 192, props: p });
}

function items(p) {
  const { row: r, current, head, local, configured, on } = p;
  const list = [];
  const add = (op, label, extra) => list.push({ op, label, ...extra });
  const active = !r.remote && r.branch === current;
  const checkout = r.remote ? local : r;
  if (checkout?.worktree && checkout.branch !== current) {
    add("go", "Go to Worktree", { detail: checkout.worktree });
  } else if (checkout && checkout.branch !== current) {
    add("checkout", `Checkout ${checkout.name}`);
  }
  if (checkout?.worktree) {
    add("copy", "Copy Worktree Path", { copy: checkout.worktree });
    if (!on) add("reveal", "Reveal in Finder");
  }
  if (r.remote && configured) add("track", "Checkout as Local Branch…");
  add("jump", "Show in Graph");
  add("only", "Show Only This Branch");
  if (!r.remote) add("reflog", "View Branch Reflog…");
  add("release", "Release Line…");
  add("create", "Create Branch From Here…", { separator: true });
  add("tree", "New Worktree…");
  if (!r.remote) {
    add("rename", "Rename Branch…");
    if (configured) add("set", "Set Upstream…");
    if (r.upstream) add("unset", "Unset Upstream", { detail: r.upstream, confirm: "Confirm: stop tracking this upstream" });
  } else if (configured) {
    if (current && head) add("set-current", `Set as Upstream of ${current}`, { confirm: `Confirm: ${current} will track ${r.name}` });
    add("fetch", "Fetch Branch");
  }
  if (!active) {
    add("compare", current ? "Compare with Current Branch" : "Compare with HEAD", { separator: true });
    if (current && head) {
      add("merge", `Merge into ${current}…`, { confirm: `Confirm: merge ${r.name} into ${current}` });
      add("rebase", `Rebase ${current} onto This Branch…`, { confirm: `Confirm: rewrite ${current} onto ${r.name}` });
    }
  }
  add("copy", "Copy Branch Name", { copy: r.name });
  if (!active && !r.isDefault && !r.worktree && (!r.remote || configured)) {
    add("delete", r.remote ? "Delete Remote Branch…" : "Delete Local Branch…", { separator: true, danger: true,
      confirm: r.remote ? `Delete for everyone: ${r.name}` : `Confirm local deletion: ${r.name}` });
  }
  return list;
}

// Discover providers locally. Only an explicit request selection queries the
// existing cached PR/MR index; opening the manager never queries the server.
async function loadProviders(v, cx) {
  const { root, on, row, published } = v.p;
  const result = await exec("git", PROVIDER_CONFIG, { cwd: root, on });
  if (v.closed || result.code !== 0) return;
  const hosting = await readProviders(result.stdout, exec, root, on);
  if (v.closed) return;
  const targets = menuTargets(hosting, [{ kind: row.remote ? "remote" : "local", name: row.name }]);
  if (!targets.length) return;
  for (const target of targets) {
    if (target.local) target.unpublished = !published.includes(`${target.remote}/${target.branch}`);
  }
  const provider = targets[0].provider;
  const kind = targets.some(t => t.provider !== provider) ? "MR / PR" : provider === "gitlab" ? "Merge Request" : "Pull Request";
  v.list.push({ op: "provider", action: "select", label: `View / Create ${kind}…`, targets, separator: true },
    ...providerItems(targets).filter(it => it.action === "branch"));
  cx.notify();
}

export function initBranchActions(v, cx) {
  const p = v.p = props();
  v.handle = cx.focus_handle(); v.handle.focus();
  v.scroll = ScrollHandle.new(); v.at = 0; v.confirming = -1;
  v.choose = (item, cx) => choose(v, item, cx);
  v.submit = cx => submit(v, cx);
  v.list = p.mode === "menu" ? items(p) : [];
  if (p.mode === "create") return form(v, "create", cx);
  if (checking()) return;
  if (p.mode === "checkout") {
    if (p.row.remote && !p.local) {
      if (!p.configured) {
        notify({ title: "This remote is no longer configured", level: "warning" });
        return closeOverlay(p.overlay);
      }
      if (p.taken) return form(v, "track", cx);
      return perform(v, "track", "Checking out", cx, p.row.branch);
    }
    return checkout(v, cx);
  }
  if (p.configured) cx.spawn(async cx => {
    try { await loadProviders(v, cx); }
    catch (e) { if (!v.closed) notify({ title: "Cannot load hosting settings", body: e.message, level: "error" }); }
  });
}

export function closeBranchActions(v) {
  v.closed = true;
  v.input?.release(); v.optionsScroll?.release(); v.scroll.release();
}

function form(v, op, cx) {
  const { row } = v.p;
  const upstream = op === "set";
  v.form = op;
  const input = v.input = InputState.new({ placeholder: upstream ? "Search remote branches…" : "Local branch name" });
  if (op === "track" || op === "rename") input.set_value(row.branch);
  input.on("submit", (_e, cx) => submit(v, cx));
  input.on("change", (_e, cx) => {
    v.error = null;
    if (v.options) filter(v);
    cx.notify();
  });
  if (upstream) {
    v.optionsScroll = VirtualListScrollHandle.new();
    cx.spawn(async cx => {
      try {
        const options = await upstreamOptions(exec, v.p);
        if (v.closed) return;
        v.options = options; filter(v);
      } catch (e) { v.error = e.message; }
      if (!v.closed) cx.notify();
    });
  }
  input.focus(); cx.notify();
}

function filter(v) {
  const q = v.input.value().trim().toLowerCase();
  v.visible = q ? v.options.filter(ref => ref.slice("refs/remotes/".length).toLowerCase().includes(q)) : v.options;
  v.at = 0; v.optionsScroll.scroll_to_item(0, "top");
}

function submit(v, cx) {
  if (v.closed || v.busy) return;
  const value = v.form === "set" ? v.visible?.[v.at] : v.input.value();
  if (value) perform(v, v.form, "Applying", cx, value);
}

function navigate({ overlay, manager }) {
  closeOverlay(overlay);
  if (manager != null) closeOverlay(manager);
}

function checkout(v, cx) {
  const p = v.p, row = p.local ?? p.row;
  if (row.branch === p.current) return closeOverlay(p.overlay);
  if (row.worktree) {
    if (focusWorktree(row.worktree, p.on, row.name)) return navigate(p);
    notify({ title: "No open Herdr tab in this worktree", body: row.worktree, level: "info" });
    return closeOverlay(p.overlay);
  }
  perform(v, "checkout", "Checking out", cx);
}

function choose(v, item, cx) {
  if (!item || v.busy || v.closed) return;
  const p = v.p, { root, on, row } = p;
  const i = (v.page?.items ?? v.list).indexOf(item);
  if (i < 0) return;
  if (item.confirm && v.confirming !== i) { v.at = v.confirming = i; cx.notify(); return; }
  v.confirming = -1;
  if (item.copy) {
    cx.write_to_clipboard(item.copy);
    notify({ title: "Copied", body: item.copy, level: "success", timeout: 2500 });
    return closeOverlay(p.overlay);
  }
  switch (item.op) {
    case "go": case "checkout": return checkout(v, cx);
    case "tree": openCreate({root,on},{ref:row.ref,hash:row.hash}); return navigate(p);
    case "reflog": openRecovery(root, on, row.ref); return navigate(p);
    case "release": openReleaseLine({root,on}, row.ref); return navigate(p);
    case "create": case "track": case "rename": case "set": return form(v, item.op, cx);
    case "jump":
      setShared("git-tree.jump", { root, on, hash: row.hash, branchRef: row.ref, seq: Date.now() });
      return navigate(p);
    case "only":
      setShared("git-tree.only", { root, on, ref: row.ref, seq: Date.now() });
      return navigate(p);
    case "compare": return chooseCompare({ ...p, compareLabel: { name: row.name, kind: row.remote ? "remote" : "local" } }, "head");
    case "provider": return chooseProvider(v, { ...p, hash: row.hash }, item, cx);
    case "back": v.page = null; v.at = 0; v.scroll.scroll_to_item(0); cx.notify(); return;
    default: perform(v, item.op, item.label, cx);
  }
}

function perform(v, op, label, cx, value) {
  const p = v.p, { root, on, overlay } = p;
  const row = op === "checkout" ? p.local ?? p.row : p.row;
  v.busy = label; v.error = null; cx.notify();
  cx.spawn(async cx => {
    try {
      if (op === "reveal") {
        const result = await exec("/usr/bin/open", ["-R", (p.local ?? row).worktree], { on, timeout: 10000 });
        if (result.code !== 0) throw new Error(result.stderr.trim() || "Cannot reveal worktree");
      } else {
        const title = await changeBranch(exec, p, { row, current: p.current, head: p.head }, op, value);
        const event = { root, on, seq: Date.now() };
        if (op === "rename" || op === "delete") event.oldRef = row.ref;
        if (op === "rename") event.newRef = `refs/heads/${value}`;
        if (row?.remote && (op === "fetch" || op === "delete")) invalidateRequests(root, on, row.remote);
        setShared("git-tree.branchesChanged", event);
        notify({ title, level: "success" });
      }
    } catch (e) {
      const body = e.message ?? String(e);
      if (v.form && !v.closed) { v.busy = null; v.error = body; cx.notify(); return; }
      if (op === "merge" || op === "rebase") setShared("git-tree.branchesChanged", { root, on, seq: Date.now() });
      notify({ title: `${label} failed`, body, level: "error", timeout: 15000 });
    }
    if (!v.closed) closeOverlay(overlay);
  });
}
