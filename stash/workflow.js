import { exec, setShared } from "herdr";
import { previewAction, performAction } from "./actions.js";
import { previewCreate, createStash, previewBranch, branchStash } from "./create.js";
import { previewRestore, restoreFiles } from "./restore.js";

export const titles = {
  apply: "Apply stash", pop: "Pop stash", rename: "Rename stash", drop: "Drop stash",
  create: "New stash", branch: "Create branch and apply", restore: "Restore files", cleanup: "Drop selected stashes",
};

export function startForm(v, op, cx) {
  const rows = op === "cleanup" ? v.visible.filter(row => v.selected.has(row)) : op === "create" ? [] : [v.row];
  const form = v.form = { op, rows, mode: "normal", include: "tracked" };
  v.handle.focus();
  if (op === "rename" || op === "create") {
    v.message.set_value(op === "rename" ? v.details.message.replace(/\n$/, "") : "");
    v.message.focus();
  } else if (op === "branch") {
    v.name.set_value(`stash/${v.row.oid.slice(0, 10)}`);
    v.name.focus();
  } else preview(v, cx, form);
  cx.notify();
}

function preview(v, cx, form) {
  const { ctx, row, kind } = v, { op, rows, mode, include } = form;
  const message = op === "create" || op === "rename" ? v.message.value() : "";
  const name = op === "branch" ? v.name.value() : "";
  const files = op === "restore" ? v.details.files.filter(f => v.files.has(f)) : null;
  const request = { message, name, mode, include };
  form.review = request; form.error = null; form.accepted = false;
  v.handle.focus();
  cx.spawn(async cx => {
    try {
      let plan;
      if (op === "create") plan = await previewCreate(exec, ctx, { message, mode, include });
      else if (op === "branch") plan = await previewBranch(exec, ctx, row, name);
      else if (op === "restore") plan = await previewRestore(exec, ctx, row, kind, files);
      else plan = await previewAction(exec, ctx, op, rows, message);
      if (v.closed || v.form !== form || form.review !== request) return;
      form.plan = plan;
      if (op === "drop" || op === "cleanup") form.warning = `Remove ${rows.length} ${rows.length === 1 ? "entry" : "entries"} for every linked worktree. There is no automatic undo.`;
      if (op === "create" && include === "all") form.warning = "Store ignored files too, including any secrets and build products, and remove them from this worktree.";
      if (op === "restore" && plan.items.some(item => item.action === "delete")) form.warning = "Delete the working files marked DELETE above.";
    } catch (e) {
      if (v.closed || v.form !== form || form.review !== request) return;
      form.error = e.message;
    }
    cx.notify();
  });
}

function write(v, cx, form, reload) {
  const { plan, op } = form;
  if (!plan || plan.blocked || (form.warning && !form.accepted) || v.stale) return;
  const { ctx } = v, { root, on, common } = ctx;
  const perform = { create: createStash, branch: branchStash, restore: restoreFiles }[op] ?? performAction;
  v.busy = true;
  cx.spawn(async cx => {
    let result;
    try {
      result = { message: await perform(exec, ctx, plan) };
    } catch (e) {
      result = { error: true, message: `${e.message}\nCheck git status and the stash list before retrying.` };
    }
    const change = { root, on, common, seq: Date.now() };
    setShared("git-tree.stashesChanged", change);
    if (!["drop", "cleanup", "rename"].includes(op)) setShared("git-tree.workChanged", change);
    if (op === "branch") setShared("git-tree.branchesChanged", change);
    if (v.closed) return;
    v.result = result; v.busy = false; v.handle.focus();
    reload(v, cx, ["apply", "restore", "branch"].includes(op) ? v.row : null);
  });
}

export function formAction(v, op, cx, value, reload) {
  const f = v.form;
  switch (op) {
    case "back":
      if (f.review && ["create", "branch", "rename"].includes(f.op)) {
        f.plan = null; f.review = null; f.warning = null; f.error = null;
      } else v.form = null;
      v.handle.focus();
      break;
    case "mode": f.mode = value; if (value === "staged") f.include = "tracked"; break;
    case "include": if (f.mode !== "staged") f.include = value; break;
    case "accept": f.accepted = !f.accepted; break;
    case "review": if (!f.review && !v.stale) preview(v, cx, f); break;
    case "confirm": write(v, cx, f, reload); break;
  }
  cx.notify();
}
