import { div } from "gpui-kit";
import { Editor, h_flex, v_flex } from "gpui-base";
import { theme } from "herdr";

const stop = (_e, cx) => cx.stop_propagation();
const pathLabel = path => /[\r\n\t]/.test(path) ? JSON.stringify(path) : path;
const text = (value, color) => div().min_w(0).truncate().text_color(color).child(value);
const count = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

function button(v, t, id, label, enabled, name, value, color = t.foreground) {
  return div().id(`gt-conflict-${id}`).flex_none().px(9).py(4).rounded(5).border_1().border_color(t.border).text_size(11)
    .text_color(enabled ? color : t.dim).on_mouse_down("left", stop)
    .when(enabled, e => e.cursor_pointer().hover(s => s.bg(t.hover)).on_click((_e, cx) => { cx.stop_propagation(); v.action(name, cx, value); }))
    .child(label);
}

function side(v, t, id, title, label, hint, state, color) {
  return v_flex().flex_1().h_full().min_w(0).min_h(0)
    .child(h_flex().h(28).flex_none().px(10).gap(8).items_center().bg(color + "18")
      .child(div().flex_none().font_semibold().text_color(color).child(title))
      .child(text([label, hint].filter(Boolean).join(" · "), t.muted).flex_1().text_size(11)))
    .child(div().flex_1().min_h(0).child(Editor.new(state).size_full()));
}

function picker(v, t) {
  const c = v.conflicts[v.at], n = v.conflicts.length, idle = !v.busy;
  return v_flex().h(236).flex_none().border_b(1).border_color(t.border).on_mouse_down("left", stop)
    .child(h_flex().flex_1().min_h(0)
      .child(side(v, t, "current", "Current", c.oursLabel, v.sides.current, v.current, t.ansi4))
      .child(div().w(1).h_full().flex_none().bg(t.border))
      .child(side(v, t, "incoming", "Incoming", c.theirsLabel, v.sides.incoming, v.incoming, t.ansi2)))
    .child(h_flex().h(38).flex_none().px(12).gap(8).items_center().border_t(1).border_color(t.border)
      .child(button(v, t, "current", "Accept Current", idle, "accept", "current", t.ansi4))
      .child(button(v, t, "incoming", "Accept Incoming", idle, "accept", "incoming", t.ansi2))
      .child(button(v, t, "both", "Accept Both", idle, "accept", "both"))
      .child(div().flex_1())
      .child(text(`Conflict ${v.at + 1} of ${n} · line ${c.line}`, t.ansi3).flex_none())
      .child(button(v, t, "previous", "Previous", idle && n > 1, "step", -1))
      .child(button(v, t, "next", "Next", idle && n > 1, "step", 1)));
}

// Without conflict blocks: one side deleted or renamed the file, or everything is resolved.
function wholeFile(v, t) {
  const { 1: base, 2: current, 3: incoming } = v.file.stages, oneSided = !current || !incoming;
  const [kept, gone] = current ? ["current", "incoming"] : ["incoming", "current"];
  const note = !oneSided ? "No conflict blocks left. Review the result, then mark it as resolved."
    : `${base ? `Deleted on the ${gone} side (${v.sides[gone]}), changed on the ${kept} side.` : `Only the ${kept} side has this path.`} ` +
      "Keep the file below, or delete it.";
  return h_flex().flex_none().px(12).py(8).gap(8).items_center().border_b(1).border_color(t.border)
    .child(div().flex_1().min_w(0).text_color(oneSided ? t.ansi3 : t.ansi2).child(note))
    .when(oneSided, e => e.child(button(v, t, "delete", v.confirm === "delete" ? "Confirm: delete and stage" : "Delete File…",
      !v.busy, "delete", undefined, t.ansi1)));
}

function assistant(v, t) {
  const n = v.conflicts.length, { ai, agent } = v;
  const spinner = () => div().frames(["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"], 90);
  const result = ai && [ai.applied ? `AI filled in ${count(ai.applied, "conflict")}. Review before saving.` : "AI filled in nothing.",
    ai.left && `${ai.left} left for you to decide.`, ai.stale && `${ai.stale} skipped because you changed them.`].filter(Boolean).join(" ");
  return v_flex().flex_none().px(12).py(7).gap(6).border_t(1).border_color(t.border).on_mouse_down("left", stop)
    .child(h_flex().gap(8).items_center()
      .child(button(v, t, "ask", v.asking ? h_flex().gap(6).child(spinner()).child(v.stopping ? "Stopping AI…" : `Waiting for ${agent.name}…`)
        : agent ? `Ask ${agent.name} to resolve ${n ? count(n, "conflict") : "conflicts"}` : "AI unavailable · no running repository agent",
      !v.busy && !v.asking && Boolean(agent) && n > 0, "ask", undefined, t.accent))
      .when(v.asking, e => e.child(button(v, t, "cancel-ai", "Cancel", Boolean(v.aiRequest) && !v.stopping, "cancel-ai", undefined, t.muted)))
      .child(text(result || "Suggestions only fill in the editor. Nothing is saved or staged until you do it.", ai?.applied ? t.ansi3 : t.muted).flex_1())
      .when(Boolean(ai?.applied) && ai.after === v.text, e => e.child(button(v, t, "undo-ai", "Undo AI", !v.busy, "undo-ai"))))
    .when(Boolean(ai?.notes), e => e.child(div().id("gt-conflict-notes").max_h(84).overflow_y_scroll().p(8).rounded(6).bg(t.raised)
      .text_size(11).child(ai.notes)));
}

function footer(v, t) {
  const n = v.conflicts.length, edited = v.dirty(), { confirm, busy } = v;
  const status = busy || { close: "Discard unsaved edits and close?", reload: "Discard unsaved edits and read the file again?",
    markers: "Conflict markers may remain in the text. Stage it anyway?", delete: "The working file will be deleted." }[confirm] ||
    (n ? `${count(n, "conflict")} left` : "Only this path will be staged. No commit or continuation.");
  return h_flex().h(48).flex_none().px(12).gap(8).items_center().border_t(1).border_color(t.border).on_mouse_down("left", stop)
    .child(button(v, t, "reload", confirm === "reload" ? "Discard and reload" : "Reload", !busy, "reload", undefined, confirm === "reload" ? t.ansi1 : t.muted))
    .child(text(status, confirm ? t.ansi3 : t.muted).flex_1())
    .when(Boolean(confirm), e => e.child(button(v, t, "back", "Back", !busy, "back")))
    .child(button(v, t, "close", confirm === "close" ? "Discard and close" : "Close", !busy, "close", undefined, confirm === "close" ? t.ansi1 : t.foreground))
    .child(button(v, t, "save", "Save", !busy && Boolean(v.file) && edited, "save"))
    .child(button(v, t, "resolve", confirm === "markers" ? "Stage with Markers" : "Save & Mark as Resolved",
      !busy && Boolean(v.file) && !n, "resolve", undefined, confirm === "markers" ? t.ansi1 : t.ansi2));
}

export function renderConflict(v) {
  const t = theme(), { root, path } = v.ctx;
  return v_flex().id("git-tree-conflict").size_full().min_h(0).bg(t.background).text_color(t.foreground).text_size(12)
    .track_focus(v.handle).on_key_down((e, cx) => {
      if (e.key !== "escape") return;
      cx.stop_propagation();
      v.action(v.confirm ? "back" : "close", cx);
    })
    .child(h_flex().h(40).flex_none().px(12).gap(10).items_center().bg(t.chrome).border_b(1).border_color(t.border)
      .child(div().flex_none().font_semibold().child(v.op ? `Resolve Conflicts · ${v.op}` : "Resolve Conflicts"))
      .child(text(pathLabel(path), t.foreground).flex_none().max_w(560))
      .child(text(root, t.muted).flex_1())
      .when(v.dirty(), e => e.child(text("Unsaved", t.ansi3).flex_none())))
    .when(Boolean(v.error), e => e.child(div().flex_none().px(12).py(8).text_color(t.ansi1).child(v.error)))
    .when(Boolean(v.file), e => e
      .child(v.conflicts.length ? picker(v, t) : wholeFile(v, t))
      .child(h_flex().h(26).flex_none().px(12).gap(8).items_center().bg(t.surface)
        .child(div().font_semibold().child("Result")).child(text("Editable", t.muted)))
      .child(div().flex_1().min_h(0).on_mouse_down("left", stop).child(Editor.new(v.editor).size_full()))
      .child(assistant(v, t)))
    .when(!v.file, e => e.child(div().flex_1().p(14).text_color(t.muted).child(v.busy || "")))
    .child(footer(v, t));
}
