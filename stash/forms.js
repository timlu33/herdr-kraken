import { div } from "gpui-kit";
import { v_flex, Textarea } from "gpui-base";
import { line, text, input, button, displayPath } from "./controls.js";
import { snapshots } from "./list.js";
import { titles } from "./workflow.js";

const modes = { normal: "Default", keep: "Keep index", staged: "Staged only" };
const scopes = { tracked: "Tracked only", untracked: "Include untracked", all: "All files, including ignored" };
const description = {
  normal: "Save tracked changes and clean them from this worktree.",
  keep: "Save tracked changes, leaving staged content in the index and working files.",
  staged: "Save only staged changes. Overlapping unstaged edits may prevent cleanup.",
};
const paragraph = (s, color) => div().flex_none().text_color(color).child(s);

function edit(v, t) {
  const { op, mode, include } = v.form;
  if (op === "branch") return v_flex().gap(12)
    .child(text("New local branch name", t.muted)).child(line().child(input(v.name, t)))
    .child(paragraph(`Start at the original base ${v.row.base}. Switch to the new branch, then apply the stash without --index. The source is kept.`, t.muted));
  return v_flex().gap(12)
    .child(text(op === "rename" ? "New stash message" : "Message · optional", t.muted))
    .child(div().rounded(6).border_1().border_color(t.input).bg(t.raised).p(10)
      .child(Textarea.new(v.message).w_full().text_size(13).text_color(t.foreground)))
    .when(op === "create", e => e.child(text("Mode", t.muted))
      .child(line().children(Object.entries(modes).map(([key, label]) => button(v, t, "mode", label, true, mode === key ? t.accent : null, key))))
      .child(paragraph(description[mode], t.foreground))
      .child(text("Files to include", t.muted))
      .child(line().children(Object.entries(scopes).map(([key, label]) =>
        button(v, t, "include", label, mode !== "staged" || key === "tracked", include === key ? t.accent : null, key))))
      .when(include === "all", box => box.child(paragraph("Ignored files can include secrets. Review the file counts before continuing.", t.ansi3))))
    .when(op === "rename", e => e.child(paragraph("This replaces the stash commit for every linked worktree, keeping its tree and parents.", t.muted)));
}

function review(v, t) {
  const { plan, op, review, error } = v.form;
  if (!plan) return paragraph(error || "Verifying the stack and target…", error ? t.ansi1 : t.muted);
  const box = v_flex().gap(12).flex_none();
  if (op === "create") return box.child(paragraph(`${modes[review.mode]}   ·   ${scopes[review.include]}`, t.accent).font_semibold())
    .child(paragraph(description[review.mode], t.muted))
    .child(paragraph(review.message || "Use Git’s default message", t.foreground))
    .child(line().gap(18).children(Object.entries(plan.counts).map(([key, count]) => v_flex().gap(4).child(text(key, t.muted))
      .child(text(String(count), key === "conflicts" && count ? t.ansi1 : t.foreground).font_semibold().text_size(18)))))
    .child(paragraph("A path with both staged and unstaged edits appears in both counts.", t.muted));
  if (op === "restore") return box
    .child(paragraph(`${snapshots[v.kind].source}  ·  Replace full working files, not patches. Keep the index and stash. Renames leave the old path in place.`, t.muted))
    .children(plan.items.map(item => line().items_start().child(text(item.action.toUpperCase(), item.action === "delete" ? t.ansi1 : t.accent).w(92))
      .child(div().flex_1().child(displayPath(item.path)))));
  return box.child(paragraph(plan.summary, t.foreground))
    .when(op === "rename", e => e.child(text("New message", t.muted)).child(paragraph(review.message, t.accent)));
}

export function formView(v, t) {
  const f = v.form, { op, plan } = f;
  const ready = !!plan && !plan.blocked && (!f.warning || f.accepted);
  const canReview = op === "create" || !!(op === "rename" ? v.message : v.name).value().trim();
  return v_flex().flex_1().min_h(0).p(18).gap(14)
    .child(v_flex().id(`stash-plan-${op}-${!!f.review}`).flex_1().min_h(0).gap(12).overflow_y_scrollbar()
      .child(paragraph(`Target  ·  ${v.ctx.branch || "detached HEAD"}  ·  ${v.ctx.head || "No HEAD"}`, t.muted))
      .children(f.rows.map(r => v_flex().flex_none().gap(3).p(10).rounded(6).bg(t.surface)
        .child(paragraph(`${r.slot}   ${r.oid}`, t.accent)).child(paragraph(r.message, t.foreground))))
      .child(f.review ? review(v, t) : edit(v, t))
      .when(!!plan?.blocked, e => e.child(paragraph(plan.blocked, t.ansi1))))
    .when(!!f.warning && !plan?.blocked, e => e.child(line().child(button(v, t, "accept", f.accepted ? "☑  Confirm" : "☐  Confirm", true, t.ansi3))
      .child(div().flex_1().text_color(t.ansi3).child(f.warning))))
    .child(line().justify_end().child(button(v, t, "back", f.review ? "Back" : "Cancel"))
      .when(!f.review, e => e.child(button(v, t, "review", "Review", canReview && !v.stale, t.accent)))
      .when(!!f.review, e => e.child(button(v, t, "confirm", v.busy ? "Working…" : op === "create" ? "Create stash" : titles[op],
        ready && !v.stale, f.warning ? t.ansi1 : t.accent))));
}
