import { div } from "gpui-kit";
import { h_flex, v_flex, Input, Textarea, Editor, Scrollbar, v_virtual_list } from "gpui-base";
import { theme } from "herdr";
import { providers } from "./providers/index.js";

const stop = (_e, cx) => cx.stop_propagation();
const line = () => h_flex().flex_none().items_center().gap(9);
const label = (text, color) => div().min_w(0).truncate().text_color(color).child(text);
const spacer = () => div().flex_1();
const box = t => div().flex_none().rounded(6).border_1().border_color(t.input).bg(t.raised).px(9).py(6).on_mouse_down("left", stop);

function button(v, t, name, text, enabled = true, color = t.foreground, item) {
  const active = enabled && (name === "cancelAI" || (!v.busy && !v.stopping));
  return div().id(`request-${name}-${item ?? ""}`).min_w(0).px(10).py(6).rounded(6).border_1()
    .border_color(active && color === t.accent ? t.accent : t.border).text_color(active ? color : t.dim)
    .when(active, e => e.cursor_pointer().hover(s => s.bg(t.hover)))
    .on_mouse_down("left", stop).on_click((_e, cx) => { cx.stop_propagation(); if (active) v.action(name, cx, item); })
    .child(div().truncate().child(text));
}

function selectField(v, t, name, title, value) {
  return v_flex().flex_1().min_w(0).gap(4).child(label(title, t.muted))
    .child(line().id(`request-${name}`).rounded(6).border_1().border_color(t.input).px(9).h(32)
      .when(!v.busy && Boolean(v.project), e => e.cursor_pointer().hover(s => s.bg(t.hover))
        .on_click((_e, cx) => v.action(name, cx)))
      .child(label(value || "Select…", value ? t.foreground : t.dim).flex_1()).child(label("⌄", t.muted)));
}

function form(v, t) {
  const { target, local, base, baseProject } = v.ctx, s = v.snapshot;
  const source = local && local !== target.branch ? `${local} → ${target.remote}/${target.branch}` : `${target.remote}/${target.branch}`;
  const metadata = name => selectField(v, t, name, v.fields[name], v.options[name].map(it => it.label).join(", "));
  const check = (name, text, enabled = true) => button(v, t, "toggle", `${v.options[name] ? "✓" : "○"}  ${text}`, enabled,
    v.options[name] ? t.accent : t.muted, name);
  return v_flex().id("request-form").flex_1().min_h(0).overflow_y_scrollbar().p(16).gap(12)
    .child(line().child(v_flex().flex_1().min_w(0).gap(4).child(label("Source branch", t.muted))
      .child(line().h(32).child(label(source, t.ansi2).font_semibold())))
      .child(label("→", t.dim))
      .child(selectField(v, t, "base", "Target branch", base ? (v.projects.length > 1 ? `${baseProject} : ${base}` : base) : ""))
      .child(button(v, t, "rules", "Rules…", Boolean(v.project), t.muted)))
    .child(line().bg(t.surface).rounded(7).px(10).h(42)
      .child(label(s ? `${s.commitCount} commit${s.commitCount === 1 ? "" : "s"}  ·  ${s.files} files` : "Committed changes only", t.muted))
      .when(Boolean(s), e => e.child(label(`+${s.added}`, t.ansi2)).child(label(`−${s.deleted}`, t.ansi1)))
      .child(spacer()).child(button(v, t, "diff", "View changes", Boolean(s), t.accent)))
    .child(v_flex().flex_none().gap(5).child(label("Title", t.muted))
      .child(box(t).child(Input.new(v.title).w_full().h(21).text_size(13).disabled(Boolean(v.busy)).text_color(t.foreground))))
    .child(v_flex().flex_none().gap(5)
      .child(line().child(label("Description · Markdown", t.muted)).child(spacer())
        .when(v.templates.length > 0, e => e.child(button(v, t, "template", v.template ?? "Template…")))
        .when(Boolean(v.undo), e => e.child(button(v, t, "undo", "Undo AI")))
        .child(button(v, t, "ai", v.agent ? `Ask ${v.agent.name} to draft` : "No repository agent", Boolean(v.agent && s), t.accent)))
      .child(box(t).child(Textarea.new(v.description).w_full().text_size(12).disabled(Boolean(v.busy)).text_color(t.foreground))))
    .child(line().child(metadata("assignees")).child(metadata("reviewers")))
    .child(line().child(metadata("labels")).child(metadata("milestone")))
    .child(line().child(check("draft", "Create as draft"))
      .when(v.options.squash != null, e => e.child(check("squash", "Squash commits", !v.project?.squashLocked)))
      .when(v.options.removeSource != null, e => e.child(check("removeSource", "Delete source branch after merge"))))
    .when(Boolean(v.note), e => e.child(div().text_color(t.ansi3).child(v.note)));
}

function choices(v, t) {
  const p = v.picker, { visible, selected, field } = p;
  const multi = Boolean(v.fields[field]);
  const key = item => String(item.id ?? item.label);
  return v_flex().flex_1().min_h(0).p(16).gap(10)
    .child(line().child(div().font_semibold().child(p.title)).child(spacer())
      .child(label(multi ? `${selected.length} selected` : `${visible.length} choices`, t.muted))
      .when(multi, e => e.child(button(v, t, "apply", "Apply", true, t.accent))))
    .child(box(t).child(Input.new(v.search).w_full().h(21).text_size(13).text_color(t.foreground)))
    .when(!visible.length, e => e.child(label("No matches", t.muted)))
    .when(visible.length > 0, e => e.child(div().relative().flex_1().min_h(0)
      .child(v_virtual_list("request-options", visible.length, 32, i => key(visible[i]), range =>
        visible.slice(range.start, range.end).map(item => {
          const checked = multi && selected.some(s => s.id === item.id);
          const confirm = v.confirm === item;
          return line().h(32).px(8).rounded(5).cursor_pointer().hover(s => s.bg(t.hover))
            .when(multi, row => row.child(label(checked ? "✓" : "○", checked ? t.accent : t.dim)))
            .child(label(confirm ? `Replace description with ${item.label}? Click again to confirm` : item.label,
              confirm ? t.ansi3 : checked ? t.accent : t.foreground));
        })).on_item_click((id, cx) => {
          const item = p.visible.find(it => key(it) === id);
          if (v.picker === p && item) v.action("select", cx, item);
        }).size_full())
      .child(Scrollbar.vertical("request-options").viewport_from_layout().absolute().inset_0())));
}

function rules(v, t) {
  return v_flex().flex_1().min_h(0).p(16).gap(14)
    .child(div().font_semibold().child(`Target rules · ${v.project.project}`))
    .child(div().text_color(t.muted).child("One rule per line. Use an exact source or a prefix ending in *. The first match wins. Use * alone for the default."))
    .child(div().text_color(t.accent).child("feature/* -> develop\nhotfix/* -> main\n* -> develop"))
    .child(box(t).child(Textarea.new(v.rules).w_full().text_size(13).text_color(t.foreground)))
    .child(div().text_color(t.muted).child("Applies to new drafts. Without a rule, use the last target or the repository default."))
    .child(line().child(button(v, t, "saveRules", "Save rules", true, t.accent)));
}

export function renderRequest(v) {
  const t = theme(), { target, base } = v.ctx, { name, prefix } = providers[target.provider];
  const nested = Boolean(v.picker || v.preview || v.editRules), s = v.snapshot;
  const result = v.result ?? v.existing;
  const close = nested || v.confirm === "push" ? "back" : "close";
  const status = v.busy || (s?.needsPush ? "Push required" : s ? "Source is up to date" : "");
  return v_flex().id("request-root").size_full().min_h(0).bg(t.background).text_color(t.foreground).text_size(12)
    .track_focus(v.handle).on_key_down((e, cx) => {
      if (e.key === "escape") { cx.stop_propagation(); v.action(close, cx); }
    })
    .child(line().h(43).px(14).bg(t.chrome).border_b(1).border_color(t.border)
      .child(div().font_semibold().text_size(14).child(`${v.result ? "Created" : "Create"} ${v.noun}`))
      .child(label(`${target.host}/${target.project}`, t.muted).flex_1())
      .when(!nested && !v.result, e => e.child(button(v, t, "refresh", "Refresh", true, t.muted)))
      .child(button(v, t, close, close === "back" ? "Back" : "×", true, t.muted)))
    .child(v_flex().flex_1().min_h(0).on_mouse_down("left", stop)
      .child(v.result ? v_flex().flex_1().p(20).gap(12)
        .child(div().text_size(16).font_semibold().child(`${prefix}${result.number} · ${v.title.value()}`))
        .child(label(`${target.branch} → ${v.ctx.baseProject}:${base}`, t.muted))
        .when(Boolean(result.warning), e => e.child(div().text_color(t.ansi3).child(result.warning)))
        : v.preview ? v_flex().flex_1().min_h(0).p(12).gap(8)
          .child(label(`${base}…${target.branch} · ${s.mergeBase.slice(0, 8)} → ${s.sourceSha.slice(0, 8)}`, t.muted))
          .child(Editor.new(v.preview).flex_1().min_h(0).w_full())
        : v.picker ? choices(v, t) : v.editRules ? rules(v, t) : form(v, t))
      .when(Boolean(v.error), e => e.child(div().flex_none().px(16).py(7).text_color(t.ansi1).child(v.error)))
      .when(v.confirm === "push", e => e.child(div().flex_none().px(16).py(7).text_color(t.ansi3)
        .child(`Push ${v.ctx.local} (${s.sourceSha.slice(0, 8)}) to ${target.remote}/${target.branch}, then create the request against ${v.ctx.baseProject}:${base}?`)))
      .when(!nested, e => e.child(line().px(14).h(53).border_t(1).border_color(t.border)
        .child(label(v.result ? "Created successfully" : status, v.result ? t.ansi2 : t.muted).flex_1())
        .when(Boolean(result), row => row.child(div().id("request-link").px(10).py(6).cursor_pointer().text_color(t.accent)
          .on_click((_e, cx) => cx.open_url(result.url)).child(`Open ${prefix}${result.number} on ${name} ↗`)))
        .when(Boolean(v.aiRequest), row => row.child(button(v, t, "cancelAI", v.stopping ? "Stopping…" : "Cancel AI", !v.stopping)))
        .child(button(v, t, v.confirm === "push" ? "back" : "close", v.confirm === "push" ? "Cancel" : "Close"))
        .when(!result, row => row.child(button(v, t, "submit", v.confirm === "push" ? "Confirm push & create" : `${s?.needsPush ? "Push & " : ""}Create ${v.noun}`,
          Boolean(s && v.title.value().trim()), t.accent))))));
}
