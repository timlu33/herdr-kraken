import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { closeOverlay, exec, notify, setShared } from "herdr";
import { changeBranch } from "./action-git.js";

// A commit can carry several labels. Never infer the selected branch from the row.
export function graphIntegration(v, label, hash) {
  if (v.detached || !v.branch || !v.headHash || !label) return null;
  const { kind, name } = label;
  if (kind !== "local" && kind !== "remote") return null;
  if (kind === "local" ? label.head || name === v.branch : name.endsWith("/HEAD")) return null;
  const ref = (kind === "local" ? "refs/heads/" : "refs/remotes/") + name;
  return { current: v.branch, head: v.headHash, row: { ref, name, hash, worktree: kind === "local" && v.checkedOut.has(name) } };
}

export function integrationItems({ current, head, row }) {
  if (!current || !head || !row.hash || row.ref === `refs/heads/${current}`) return [];
  const items = [];
  function group(reverse, update, other) {
    const disabled = reverse && Boolean(row.worktree);
    const base = { op: "integrate", reverse, disabled };
    const prefix = reverse ? `Switch to ${update}, then ` : "";
    items.push({ ...base, action: "merge", label: `Merge ${other} into ${update}`,
      confirm: `${prefix}merge ${other} into ${update}`, separator: true,
      group: reverse ? "Update selected branch" : "Update current branch",
      hint: disabled ? "In another worktree" : reverse ? "Auto switch" : "" },
    { ...base, action: "rebase", label: `Rebase ${update} onto ${other}`,
      confirm: `${prefix}rewrite ${update} onto ${other}` });
  }
  group(false, current, row.name);
  if (row.ref.startsWith("refs/heads/")) group(true, row.name, current);
  return items;
}

// The heading belongs to the first scroll target, never a separate keyboard action.
export function integrationRow(v, t, it, i, choose) {
  const armed = v.confirming === i;
  return v_flex().flex_none()
    .when(Boolean(it.group), el => el.child(div().mx(7).my(4).h(1).bg(t.border))
      .child(h_flex().h(21).px(8).items_center().justify_between().text_size(11).font_semibold()
        .child(div().text_color(t.muted).child(it.group))
        .child(div().text_color(it.disabled ? t.dim : t.blocked).child(it.hint))))
    .child(v_flex().id(`integration-${i}`).px(8).py(6).min_h(31).justify_center().rounded(7)
      .text_color(v.busy || it.disabled ? t.dim : t.foreground)
      .when(i === v.at, el => el.bg(armed ? t.blocked + "33" : t.selected))
      .when(!it.disabled, el => el.cursor_pointer().hover(s => s.bg(t.hover)).on_click((_e, cx) => choose(cx)))
      .child(div().when(armed, el => el.font_semibold()).child(armed ? `Confirm: ${it.confirm}` : it.label)));
}

export function performIntegration(v, p, item, cx) {
  const { root, on, overlay } = p;
  const { current, head, row } = p.integration ?? p;
  v.busy = item.label; v.confirming = -1; cx.notify();
  cx.spawn(async () => {
    try {
      const title = await changeBranch(exec, p, { current, head, row, reverse: item.reverse }, item.action);
      notify({ title, level: "success" });
    } catch (e) {
      notify({ title: `${item.label} failed`, body: e.message, level: "error", timeout: 15000 });
    } finally {
      // A switch may have succeeded even when Git stopped before or during integration.
      setShared("git-tree.branchesChanged", { root, on, seq: Date.now() });
      if (!v.closed) closeOverlay(overlay);
    }
  });
}
