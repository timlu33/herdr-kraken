import { div } from "gpui-kit";
import { h_flex } from "gpui-base";
import { exec, notify } from "herdr";
import { ADD, DEL } from "../diff/diff.js";
import { gitRead } from "../git/client.js";
import { BATCH_TIMEOUT, skipEmptyPick, treeWork } from "../git/worktree.js";

const files = n => `${n} conflicted file${n === 1 ? "" : "s"}`;
const commits = n => `${n} commit${n === 1 ? "" : "s"}`;

function advice({ op, work }) {
  const { conflicts: n, staged, emptyPick, sequence } = work;
  if (n) return `${files(n)}: resolve, then Continue`;
  if (emptyPick) return "No staged changes";
  if (sequence?.stage === "committed") return "This one is already committed: Continue with the rest, or Stop Here and keep the commits";
  if (sequence?.stage === "blocked") return staged ? "Applied but not committed: run git commit to go on, or Abort"
    : "Not applied. A local file may be in the way, or nothing is left to change. Stop Here, then run the rest again";
  if (op === "cherry-pick" && !staged) return "Review and stage your changes first";
  return "Conflicts resolved: Continue to finish";
}

/**
 * A merge, rebase, cherry-pick or revert that stopped: what's left, and buttons to go on or back out.
 * `v` holds `{ root, on, op, work }`, opens the changes and is told with `opDone(cx)` to read again.
 */
export function opBanner(v, t) {
  const { op, opBusy: busy } = v, work = v.work ?? {}, { emptyPick: pick, sequence: batch } = work;
  const hint = advice({ op, work }), blocked = batch?.stage === "blocked";
  const ready = !work.conflicts && (op !== "cherry-pick" || work.staged || batch?.stage === "committed");
  const name = { merge: "Merge", rebase: "Rebase", "cherry-pick": "Cherry-pick", revert: "Revert" }[op] ?? op;
  const button = (id, label, color, enabled, onClick) => h_flex().id(id).h(24).px(9).flex_none().items_center().rounded(6).text_size(11)
    .border_1().border_color(enabled ? color : t.border).text_color(enabled ? color : t.dim)
    .on_mouse_down("left", (_, cx) => cx.stop_propagation())
    .when(enabled, e => e.cursor_pointer().hover(s => s.bg(color + "22")).on_click((_e, cx) => onClick(cx)))
    .child(busy === id ? `${label}…` : label);
  return h_flex().h(38).flex_none().px(12).gap(8).items_center().border_b(1).border_color(t.border).bg(t.blocked + "18").text_size(12)
    .child(div().flex_none().font_semibold().text_color(t.blocked).child(batch ? `${name} stopped · ${batch.done} done, ${batch.left} left` : `${name} in progress`))
    .child(div().flex_1().min_w(0).truncate().text_size(11).text_color(t.muted).tooltip(hint).child(hint))
    .child(button("op-changes", "Open Changes", t.muted, true, () => v.openChanges()))
    .when(!blocked, e => e.child(pick
      ? button("op-skip", `Skip ${pick.oid.slice(0, 7)}`, t.blocked, !busy, cx => runOp(v, "skip", cx))
      : button("op-continue", "Continue", ADD, !busy && ready, cx => runOp(v, "continue", cx))))
    .when(Boolean(batch) && batch.stage !== "applying" && !(blocked && work.staged), e => e.child(button("op-quit", "Stop Here", t.muted, !busy, cx => runOp(v, "quit", cx))))
    // Git reports success but keeps the commits when HEAD moved during the pause.
    .child(button("op-abort", armed(v) ? `Remove ${commits(batch.done)}` : "Abort", DEL, !busy && !batch?.moved, cx => runOp(v, "abort", cx)));
}

// Aborting a batch also drops the commits it already made, so ask once more.
const armed = v => Boolean(v.work?.sequence?.done) && v.opArmed === v.work.sequence.head;

async function perform({ root, on, op }, action, { emptyPick, sequence }) {
  if (action === "skip") return skipEmptyPick(root, on, emptyPick);
  if (sequence) {
    const now = await treeWork(root, on);
    if (now?.op !== op || JSON.stringify(now.sequence) !== JSON.stringify(sequence)) throw new Error("The operation changed. Check it again before going on.");
  }
  // A merge has no --continue before git 2.12, and every --continue would open an editor for the
  // message: GIT_EDITOR=true keeps the message git prepared.
  const args = op === "merge" && action === "continue" ? ["commit", "--no-edit"] : [op, `--${action}`];
  const result = await exec("env", ["GIT_EDITOR=true", "GIT_TERMINAL_PROMPT=0", "git", ...args], { cwd: root, on, timeout: BATCH_TIMEOUT });
  if (action === "abort" && sequence && result.code === 0) {
    const head = (await gitRead(exec, { root, on }, ["rev-parse", "--verify", "HEAD"])).trim();
    if (head !== sequence.start) throw new Error(`HEAD is at ${head.slice(0, 9)}, not back at ${sequence.start.slice(0, 9)}. Check the branch.`);
  }
  return result;
}

function runOp(v, action, cx) {
  const { op, work } = v;
  if (!op || v.opBusy) return;
  if (action === "abort" && work?.sequence?.done && !armed(v)) { v.opArmed = work.sequence.head; cx.notify(); return; }
  v.opArmed = null; v.opBusy = `op-${action}`; cx.notify();
  cx.spawn(async cx => {
    try {
      const r = await perform(v, action, work ?? {});
      const out = (r.stderr || r.stdout).trim().split("\n").slice(-6).join("\n");
      const result = { abort: "aborted", continue: "continued", skip: "skipped", quit: "stopped" }[action];
      if (r.code === 0) notify({ title: `${op} ${result}`, level: "success", timeout: 3000 });
      // Skip can already have passed the reviewed commit and stopped at the next one.
      else notify({ title: action === "skip" ? "Check cherry-pick status" : `${op} --${action} failed`,
        body: out, level: /conflict/i.test(out) ? "warning" : "error", timeout: 15000 });
    } catch (e) {
      notify({ title: `${op} --${action} failed`, body: String(e?.message ?? e), level: "error" });
    } finally { v.opBusy = null; v.opDone(cx); }
  });
}
