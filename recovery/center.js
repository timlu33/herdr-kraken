import { InputState, VirtualListScrollHandle } from "gpui-base";
import { checking, closeOverlay, notify, openOverlay, props, setShared } from "herdr";
import { openComparison } from "../compare/compare.js";
import { indexLog, logName, matchingEntries, suggestedBranch } from "./entries.js";
import { listLogs, readLog } from "./log.js";
import { checkoutRecovery, operationDetails, recoverBranch } from "./operation.js";
export { renderRecovery } from "./view.js";

const PAGE = 100;
const message = e => e?.message ?? String(e);
const revision = (commit, label) => ({ ref: commit.hash, label: `${label} · ${commit.hash.slice(0, 10)}` });

export function openRecovery(root, on, ref = "HEAD") {
  openOverlay({ mod: "git-tree", kind: "window", key: "git-tree-recovery", width: 1000, height: 690,
    props: { recovery: true, root, on, ref } });
}

export function initRecovery(v, cx) {
  const { root, on, ref } = props();
  v.ctx = { root, on }; v.ref = ref ?? "HEAD";
  v.handle = cx.focus_handle(); v.handle.focus();
  v.scroll = VirtualListScrollHandle.new(); v.refsScroll = VirtualListScrollHandle.new();
  v.search = InputState.new({ placeholder: "Search loaded entries by SHA, branch, actor or message" });
  v.findRef = InputState.new({ placeholder: "Search local branches" });
  v.name = InputState.new({ placeholder: "New local branch name" });
  v.rows = []; v.visible = []; v.filter = "All"; v.pageSize = PAGE;
  v.action = (op, cx, value) => act(v, op, cx, value);
  v.search.on("change", (_, cx) => filter(v, cx));
  v.findRef.on("change", (_, cx) => filterRefs(v, cx));
  v.findRef.on("submit", (_, cx) => { if (v.refs?.length === 1) act(v, "ref", cx, v.refs[0]); });
  v.name.on("change", (_, cx) => { if (v.form) { v.form.error = null; cx.notify(); } });
  if (!checking()) load(v, cx);
}

export function closeRecovery(v) {
  v.closed = true;
  for (const state of [v.search, v.findRef, v.name, v.scroll, v.refsScroll]) state.release();
}

function load(v, cx, more = false) {
  const limit = more ? v.rows.length + PAGE : PAGE;
  v.loading = true; v.error = null;
  if (!more) {
    v.rows = []; v.visible = []; v.more = false; v.row = null; v.details = null;
  }
  cx.notify();
  cx.spawn(async cx => {
    try {
      const page = await readLog(v.ctx, v.ref, limit);
      if (v.closed) return;
      indexLog(page.rows, v.ref);
      v.rows = page.rows; v.more = page.more;
      filter(v, cx, more ? v.row : null);
    } catch (e) { v.error = message(e); }
    finally { v.loading = false; if (!v.closed) cx.notify(); }
  });
}

function filter(v, cx, keep) {
  v.visible = matchingEntries(v.rows, v.search.value(), v.filter);
  // New reflog writes renumber selectors. Never reuse a position as an identity.
  const at = keep ? v.visible.findIndex(r => r.before === keep.before && r.after === keep.after &&
    r.time === keep.time && r.message === keep.message && r.actor === keep.actor) : -1;
  select(v, cx, Math.max(0, at));
  if (at < 0 && v.visible.length) v.scroll.scroll_to_item(0, "top");
}

function select(v, cx, index) {
  const row = v.visible[index];
  v.index = index;
  if (v.row !== row) {
    v.row = row; v.details = null; v.detailError = null;
    if (row && !v.inspecting) {
      v.inspecting = true;
      cx.spawn(async cx => {
        // Only one diff in flight. Skip intermediate rows during arrow navigation.
        while (v.row && !v.closed) {
          const current = v.row;
          await cx.sleep(80);
          if (v.closed || current !== v.row) continue;
          try {
            const details = await operationDetails(v.ctx, current);
            if (v.closed || current !== v.row) continue;
            v.details = details;
            v.side = details.before && (!details.after || ["Reset", "Rebase", "Amend"].includes(current.type)) ? "before" : "after";
          } catch (e) {
            if (current !== v.row) continue;
            v.detailError = message(e);
          }
          break;
        }
        v.inspecting = false;
        if (!v.closed) cx.notify();
      });
    }
  }
  cx.notify();
}

function filterRefs(v, cx) {
  const q = v.findRef.value().trim().toLowerCase();
  v.refs = v.logs.filter(ref => logName(ref).toLowerCase().includes(q));
  if (v.refs.length) v.refsScroll.scroll_to_item(0, "top");
  cx.notify();
}

function pickLog(v, cx) {
  v.logs = ["HEAD"]; v.picking = true; v.error = null; v.findRef.set_value("");
  v.findRef.focus(); filterRefs(v, cx);
  const logs = v.logs;
  cx.spawn(async cx => {
    try {
      const branches = await listLogs(v.ctx);
      if (v.closed || !v.picking || v.logs !== logs) return;
      v.logs = logs.concat(branches); filterRefs(v, cx);
    } catch (e) {
      if (!v.closed && v.picking && v.logs === logs) { v.error = message(e); cx.notify(); }
    }
  });
}

function save(v, cx, checkout) {
  const form = v.form, name = checkout ? form.created : v.name.value();
  if (!name || checkout !== Boolean(form.created)) return;
  v.busy = true; form.error = null; cx.notify();
  cx.spawn(async cx => {
    try {
      if (checkout) await checkoutRecovery(v.ctx, name, form.commit.hash);
      else await recoverBranch(v.ctx, name, form.commit.hash);
      setShared("git-tree.branchesChanged", { ...v.ctx, seq: Date.now() });
      if (v.closed) return;
      if (checkout) {
        notify({ title: `Switched to ${name}`, level: "success" });
        v.form = null; v.handle.focus(); load(v, cx);
      } else {
        form.created = name; v.handle.focus();
      }
    } catch (e) { form.error = message(e); }
    finally { v.busy = false; if (!v.closed) cx.notify(); }
  });
}

function act(v, op, cx, value) {
  if (v.closed || v.busy) return;
  if (op === "close") return closeOverlay(props().overlay);
  if (op === "back") {
    v.form = null; v.picking = false; v.error = null; v.handle.focus(); cx.notify(); return;
  }
  if (v.loading) return;
  const { root, on } = v.ctx, d = v.details, commit = d?.[v.side];
  switch (op) {
    case "logs": return pickLog(v, cx);
    case "ref":
      v.ref = value; v.picking = false; v.handle.focus(); v.filter = "All"; v.search.set_value("");
      return load(v, cx);
    case "refresh": case "more": return load(v, cx, op === "more");
    case "filter": v.filter = value; v.handle.focus(); return filter(v, cx);
    case "select": v.handle.focus(); return select(v, cx, value);
    case "side": v.side = value; cx.notify(); return;
    case "compare": return openComparison(root, on, revision(d.before, "Before"), revision(d.after, "After"));
    case "head": return openComparison(root, on, revision(commit, v.side), { ref: "HEAD", label: "HEAD" });
    case "copy":
      cx.write_to_clipboard(commit.hash);
      return notify({ title: "Copied SHA", body: commit.hash, level: "success", timeout: 2500 });
    case "graph":
      setShared("git-tree.jump", { root, on, hash: commit.hash, recovery: true, seq: Date.now() });
      return closeOverlay(props().overlay);
    case "recover":
      v.form = { commit, side: v.side };
      v.name.set_value(suggestedBranch(v.ref, v.row, commit.hash)); v.name.focus(); cx.notify(); return;
    case "create": case "checkout": return save(v, cx, op === "checkout");
  }
}
