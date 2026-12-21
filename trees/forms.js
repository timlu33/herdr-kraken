import { div } from "gpui-kit";
import { h_flex, v_flex, Input } from "gpui-base";
import { theme, window } from "herdr";

const titles = { menu: "Worktree Actions", remove: "Remove Worktree", prune: "Prune Worktrees", lock: "Lock Worktree", unlock: "Unlock Worktree" };
const line = () => h_flex().flex_none().items_center().gap(8);
const info = (label, color) => div().flex_none().text_color(color).child(label);

function button(v, t, op, label, enabled = true) {
  const can = enabled && !v.busy;
  const danger = op === "remove" || (op === "confirm" && ["remove", "prune"].includes(v.form.op));
  return div().id(`trees-form-${op}`).flex_none().px(12).py(8).rounded(6).border_1().border_color(t.border)
    .text_color(!can ? t.dim : danger ? t.ansi1 : op === "confirm" ? t.accent : t.foreground)
    .on_mouse_down("left", (_, cx) => cx.stop_propagation())
    .when(can, el => el.cursor_pointer().hover(s => s.bg(t.hover)).on_click((_, cx) => v.action(op, cx))).child(label);
}

function menu(v, t, r) {
  const available = !r.bare && !r.prunable;
  return v_flex().flex_none().gap(12)
    .child(line().child(button(v, t, "open", "Open", available))
      .child(button(v, t, "terminal", "Open Terminal", available))
      .child(button(v, t, "agent", "Focus Agent", !!r.agents?.length))
      .when(!v.ctx.on && window()?.platform === "macos", x => x.child(button(v, t, "reveal", "Reveal in Finder", !r.prunable))))
    .child(line().child(button(v, t, "changes", "View Changes", available))
      .child(button(v, t, "graph", "Show in Graph", !!r.head))
      .child(button(v, t, "compare", "Compare", !!r.head)))
    .child(line().child(button(v, t, "copy", "Copy Path"))
      .child(button(v, t, "branch", "Copy Branch", !!r.branch)))
    .child(line().child(button(v, t, r.locked ? "unlock" : "lock", r.locked ? "Unlock…" : "Lock…", available && !r.main))
      .child(button(v, t, "remove", "Remove…", canRemove(r))));
}

export function canRemove(r) {
  return !r.main && !r.current && !r.bare && !r.prunable && !r.locked && !r.occupied && !r.error &&
    !!r.status && !r.status.dirty && !r.status.operation;
}

function review(v, t) {
  const { op, row, rows } = v.form;
  if (op === "menu") return menu(v, t, row);
  if (op === "prune") return v_flex().flex_none().gap(10)
    .child(info(rows.length ? `Remove stale Git metadata for ${rows.length} missing worktrees. Branches are kept.` : "No stale worktrees to prune.", t.muted))
    .children(rows.map(r => v_flex().flex_none().gap(4).p(10).bg(t.surface).rounded(6)
      .child(info(r.path, t.foreground)).child(info(r.pruneReason || "No reason given", t.muted))));
  if (op === "remove") return info("Delete this clean checkout directory and keep its branch. Ignored files block removal.", t.ansi3);
  if (op === "unlock") return info(`Unlocking allows removal or pruning. Lock reason: ${row.lockReason || "None"}`, t.ansi3);
  return v_flex().flex_none().gap(10)
    .child(info("Prevent Git from removing or pruning this worktree.", t.muted))
    .child(info("Lock reason (optional)", t.foreground))
    .child(div().border_1().border_color(t.input).rounded(6).px(9).py(5).bg(t.raised)
      .child(v.busy ? info(v.reason.value(), t.dim) : Input.new(v.reason).w_full().h(22).text_color(t.foreground)));
}

export function forms(v) {
  const t = theme(), { op, row, rows } = v.form;
  const enabled = op === "prune" ? !!rows.length : op !== "remove" || canRemove(row);
  return v_flex().id(`trees-form-${op}-screen`).size_full().min_h(0).bg(t.background).text_color(t.foreground).text_size(12)
    .track_focus(v.handle).on_key_down((e, cx) => {
      if (e.key !== "escape") return;
      if (!v.busy) v.action("back", cx);
      cx.stop_propagation();
    })
    .child(line().px(16).h(46).bg(t.chrome).child(div().font_semibold().text_size(15).child(titles[op])))
    .child(v_flex().id(`trees-review-${op}`).flex_1().min_h(0).overflow_y_scrollbar().p(18).gap(14)
      .when(op !== "prune", el => el.child(info(row.path, t.foreground).font_semibold())
        .child(info([row.branch || (row.bare ? "Bare repository" : "Detached HEAD"), row.head, row.subject].filter(Boolean).join(" · "), t.muted)))
      .child(review(v, t))
      .when(Boolean(v.error), el => el.child(info(v.error, t.ansi1))))
    .child(line().h(56).px(16).justify_end().child(button(v, t, "back", op === "menu" ? "Back" : "Cancel"))
      .when(op !== "menu", el => el.child(button(v, t, "confirm", v.busy ? "Working…" : titles[op], enabled))));
}
