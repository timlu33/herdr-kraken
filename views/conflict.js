import { div } from "gpui-kit";
import { h_flex } from "gpui-base";
import { exec, notify } from "herdr";
import { ADD, DEL } from "../diff/diff.js";
import { refresh } from "../core/refresh.js";
import { skipEmptyPick } from "../git/worktree.js";

// A merge, rebase, cherry-pick or revert stopped on conflicts: what's left, and buttons to go on or back out.
export function opBanner(v, t) {
  const op = v.op, n = v.work?.conflicts ?? 0, busy = v.opBusy;
  const pick = v.work?.emptyPick;
  const needsStage = op === "cherry-pick" && !n && !v.work.staged && !pick;
  const hint = n ? `${n} conflicted file${n === 1 ? "" : "s"}: resolve, then Continue`
    : pick ? "No staged changes"
    : needsStage ? "Review and stage your changes first" : "Conflicts resolved: Continue to finish";
  const name = { merge: "Merge", rebase: "Rebase", "cherry-pick": "Cherry-pick", revert: "Revert" }[op] ?? op;
  const button = (id, label, color, enabled, onClick) => h_flex().id(id).h(24).px(9).flex_none().items_center().rounded(6).text_size(11)
    .border_1().border_color(enabled ? color : t.border).text_color(enabled ? color : t.dim)
    .when(enabled, e => e.cursor_pointer().hover(s => s.bg(color + "22")).on_click((_e, cx) => onClick(cx)))
    .child(busy === id ? `${label}…` : label);
  return h_flex().h(38).flex_none().px(12).gap(8).items_center().border_b(1).border_color(t.border).bg(t.blocked + "18").text_size(12)
    .child(div().flex_none().font_semibold().text_color(t.blocked).child(`${name} in progress`))
    .child(div().flex_1().min_w(0).truncate().text_size(11).text_color(t.muted).child(hint))
    .child(button("op-changes", "Open Changes", t.muted, true, () => v.openChanges()))
    .child(pick
      ? button("op-skip", `Skip ${pick.oid.slice(0, 7)}`, t.blocked, !busy, cx => runOp(v, "skip", cx, pick))
      : button("op-continue", "Continue", ADD, !busy && n === 0 && !needsStage, cx => runOp(v, "continue", cx)))
    .child(button("op-abort", "Abort", DEL, !busy, cx => runOp(v, "abort", cx)));
}

function runOp(v, action, cx, pick) {
  if (!v.op || v.opBusy || (pick && v.work?.emptyPick !== pick)) return;
  const { root, on, op } = v;
  v.opBusy = `op-${action}`; cx.notify();
  cx.spawn(async cx => {
    try {
      // A merge has no --continue before git 2.12, and every --continue would open an editor for the
      // message: GIT_EDITOR=true keeps the message git prepared.
      const args = op === "merge" && action === "continue" ? ["commit", "--no-edit"] : [op, `--${action}`];
      const r = action === "skip" ? await skipEmptyPick(root, on, pick)
        : await exec("env", ["GIT_EDITOR=true", "GIT_TERMINAL_PROMPT=0", "git", ...args], { cwd: root, on, timeout: 120000 });
      const out = (r.stderr || r.stdout).trim().split("\n").slice(-6).join("\n");
      const result = { abort: "aborted", continue: "continued", skip: "skipped" }[action];
      if (r.code === 0) notify({ title: `${op} ${result}`, level: "success", timeout: 3000 });
      // Skip can already have passed the reviewed commit and stopped at the next one.
      else notify({ title: action === "skip" ? "Check cherry-pick status" : `${op} --${action} failed`,
        body: out, level: /conflict/i.test(out) ? "warning" : "error", timeout: 15000 });
    } catch (e) {
      notify({ title: `${op} --${action} failed`, body: String(e?.message ?? e), level: "error" });
    } finally { v.opBusy = null; v.stamp = null; v.dirty = true; refresh(v, cx); }
  });
}
