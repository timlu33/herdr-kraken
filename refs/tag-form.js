import { div } from "gpui-kit";
import { h_flex, v_flex, Input, InputState, Textarea, TextareaState, Scrollbar, VirtualListScrollHandle, v_virtual_list } from "gpui-base";
import { checking, closeOverlay, exec, notify, openOverlay, props, setShared, theme } from "herdr";
import { listRevisions } from "../compare/compare-git.js";
import { changeTag, createTag } from "./tag-git.js";
import { HOLD_COLOR } from "./hold.js";
import { createHold, holdPreview, listHoldTargets, reviewHoldTarget } from "./hold-create.js";

export function openTagForm({ root, on }, hash = null) {
  return openOverlay({ mod: "git-tree", kind: "window", key: "git-tree-tag-form", width: 650, height: 500,
    props: { tagForm: true, root, on, hash } });
}

export function openHoldForm({ root, on }, hash = null) {
  return openOverlay({ mod: "git-tree", kind: "window", key: "git-tree-hold-form", width: 650, height: 500,
    props: { tagForm: true, hold: true, root, on, hash } });
}

async function git({ root, on }, args) {
  const result = await exec("git", args, { cwd: root, on, timeout: 60000 });
  if (result.code !== 0) throw new Error(result.stderr.trim() || `git ${args[0]} failed (exit ${result.code})`);
  return result.stdout.trimEnd();
}

// Resolve once, before the user reviews the target. Never pass a mutable ref
// to createTag, or let a hex-named branch win over a typed SHA prefix.
async function resolveTarget(ctx, { ref, sha }, hold) {
  if (ref) sha = await git(ctx, ["show-ref", "--verify", "--hash", "--", ref]);
  else {
    sha = await git(ctx, ["rev-parse", `--disambiguate=${sha}`]);
    if (!sha || sha.includes("\n")) throw new Error("Enter a unique commit SHA.");
  }
  if (hold) return reviewHoldTarget(ctx, sha);
  const output = await git(ctx, ["log", "-1", "--no-show-signature", "--no-notes", "--format=%H%x00%s", "--end-of-options", `${sha}^{commit}`, "--"]);
  const [hash, subject] = output.split("\0");
  if (!ref && hash !== sha) throw new Error("Enter a commit SHA, not a tag object SHA.");
  return { hash, subject };
}

const preview = (v, date) => holdPreview(v.name.value().trim(), date, v.names);

export function initTagForm(v, cx) {
  const { root, on, hash, overlay, hold = false } = props();
  v.ctx = { root, on }; v.overlay = overlay; v.initial = hash;
  v.handle = cx.focus_handle(); v.handle.focus();
  v.hold = hold; v.annotated = true; v.push = hold; v.remotes = []; v.names = [];
  v.name = InputState.new({ placeholder: hold ? "Jira ID or short name, e.g. JXDC-3801 or login_refactor" : "v1.2.3" });
  v.message = TextareaState.new(hold ? { rows: 3, value: "Waiting for UAT", placeholder: "Why is this merge on hold?" }
    : { rows: 4, placeholder: "Release summary and details" });
  v.search = InputState.new({ placeholder: hold ? "Search recent merges or enter a merge SHA" : "Search branches and tags, or enter a commit SHA" });
  v.scroll = VirtualListScrollHandle.new();
  v.name.on("change", (_, cx) => {
    if (hold) v.preview = preview(v);
    v.error = null; cx.notify();
  });
  v.message.on("change", (_, cx) => { v.error = null; cx.notify(); });
  v.name.on("submit", (_, cx) => submit(v, cx));
  v.search.on("change", (_, cx) => filter(v, cx));
  v.search.on("submit", (_, cx) => {
    if (v.picker?.sha || v.picker?.visible.length === 1) select(v, v.picker.sha ?? v.picker.visible[0], cx);
  });
  v.name.focus();
  if (checking()) return;
  cx.spawn(async cx => {
    try {
      const names = await git(v.ctx, ["remote"]);
      if (v.closed) return;
      v.remotes = names.split("\n").filter(name => hold ? name === "origin" : Boolean(name));
      v.remote = v.remotes.includes("origin") ? "origin" : v.remotes[0];
      if (hold && !v.remote) v.remoteError = "No origin configured.";
    } catch (e) { v.remoteError = hold ? "Cannot check for origin." : e.message; }
    if (!v.closed) cx.notify();
  });
  if (hold && !hash) pickTarget(v, cx);
  else select(v, hash ? { sha: hash } : { ref: "HEAD" }, cx);
}

export function closeTagForm(v) {
  v.closed = true;
  v.name.release(); v.message.release(); v.search.release(); v.scroll.release();
}

function filter(v, cx) {
  const p = v.picker;
  if (!p) return;
  const q = v.search.value().trim().toLowerCase();
  p.sha = /^[0-9a-f]{4,64}$/.test(q) ? { sha: q } : null;
  p.visible = q ? p.items.filter(item => item.label.toLowerCase().includes(q)) : p.items;
  v.scroll.scroll_to_item(0, "top"); v.error = null; cx.notify();
}

function pickTarget(v, cx) {
  const p = v.picker = { items: v.hold ? [] : [{ ref: "HEAD", label: "HEAD" }], loading: true };
  if (v.initial && !v.hold) p.items.push({ sha: v.initial, label: `Graph commit · ${v.initial}` });
  v.search.set_value(""); v.search.focus(); filter(v, cx);
  cx.spawn(async cx => {
    try {
      const refs = await (v.hold ? listHoldTargets(v.ctx) : listRevisions(exec, v.ctx));
      if (v.closed || v.picker !== p) return;
      p.items = v.hold ? refs : p.items.concat(refs);
      filter(v, cx);
    } catch (e) { p.error = e.message; }
    p.loading = false;
    if (!v.closed && v.picker === p) cx.notify();
  });
}

function back(v, cx) {
  v.picker = null; v.error = null; v.name.focus(); cx.notify();
}

function select(v, item, cx) {
  if (v.busy || v.closed) return;
  v.busy = "Resolving commit…"; v.error = null; cx.notify();
  cx.spawn(async cx => {
    try {
      const target = await resolveTarget(v.ctx, item, v.hold);
      if (v.closed) return;
      v.target = target;
      if (v.hold) {
        v.names = target.names;
        v.name.set_value(target.label);
        v.preview = preview(v);
      }
      if (v.picker) back(v, cx);
    } catch (e) { v.error = e.message; }
    v.busy = null;
    if (!v.closed) cx.notify();
  });
}

function ready(v) {
  const name = v.hold ? v.preview : v.name.value().trim();
  return Boolean(v.target && name && (!v.annotated || v.message.value().trim()) && (!v.push || v.remote));
}

function submit(v, cx) {
  if (v.closed || v.busy || v.picker || !ready(v)) return;
  const { root, on } = v.ctx, remote = v.push && v.remote;
  const changed = () => setShared("git-tree.tagsChanged", { root, on, seq: Date.now() });
  const name = v.name.value().trim();
  const date = v.hold ? new Date() : null;
  if (v.hold && !v.created) {
    const current = preview(v, date);
    if (current !== v.preview) {
      v.preview = current; v.error = "The date changed. Review the updated tag name."; cx.notify(); return;
    }
  }
  const tag = v.hold ? { name: v.preview, hash: v.target.hash, message: v.message.value(), date }
    : { name, hash: v.target.hash, annotated: v.annotated, message: v.annotated ? v.message.value() : "" };
  v.error = null; v.busy = v.created ? "Pushing…" : "Creating…"; cx.notify();
  cx.spawn(async cx => {
    try {
      if (!v.created) {
        v.created = await (v.hold ? createHold(v.ctx, tag, v.push) : createTag(v.ctx, tag));
        changed();
      }
      if (remote) {
        v.busy = `Pushing to ${remote}…`;
        if (!v.closed) cx.notify();
        try { await changeTag(v.ctx, "push", v.created, remote); }
        finally { changed(); }
      }
      notify({ title: `Created ${tag.name}${remote ? ` and pushed to ${remote}` : " locally"}`, level: "success" });
      if (!v.closed) closeOverlay(v.overlay);
    } catch (e) {
      v.busy = null;
      v.error = v.created ? `Created ${tag.name} locally. Push to ${remote} failed: ${e.message}` : e.message;
      if (e.names && !v.closed) {
        v.names = v.names.concat(e.names); v.preview = preview(v, date);
        v.error += " Review the updated tag name.";
      }
      if (v.closed) notify({ title: v.error, level: "error" });
      else cx.notify();
    }
  });
}

const stop = (_, cx) => cx.stop_propagation();
const line = () => h_flex().flex_none().items_center().gap(8);
const text = (s, color) => div().min_w(0).truncate().text_color(color).child(s);
const box = t => div().flex_none().px(9).py(6).rounded(6).bg(t.raised).border_1().border_color(t.input);

function button(t, id, label, enabled, action, active = false) {
  return div().id(`tag-form-${id}`).min_w(0).rounded(6).px(10).py(6).border_1().border_color(active && enabled ? t.accent : t.border)
    .on_mouse_down("left", stop).when(enabled, el => el.cursor_pointer().hover(s => s.bg(t.hover)).on_click((_, cx) => action(cx)))
    .child(text(label, !enabled ? t.dim : active ? t.accent : t.foreground));
}

function picker(v, t) {
  const p = v.picker, items = p.visible, id = "tag-form-targets";
  return v_flex().flex_1().min_h(0).p(16).gap(10)
    .child(line().child(box(t).flex_1().min_w(0).child(Input.new(v.search).w_full().h(21).disabled(Boolean(v.busy)).text_color(t.foreground)))
      .child(button(t, "sha", "Use SHA", Boolean(p.sha && !v.busy), cx => select(v, p.sha, cx), true)))
    .when(Boolean(p.error), el => el.child(text(p.error, t.ansi1)))
    .when(p.loading || !items.length, el => el.child(text(`${p.loading ? "Loading" : "No matching"} ${v.hold ? "merges" : "refs"}${p.loading ? "…" : ""}`, t.muted)))
    .when(items.length > 0, el => el.child(div().relative().flex_1().min_h(0)
      .child(v_virtual_list(id, items.length, 32, i => String(i), range => items.slice(range.start, range.end).map(item =>
        line().h(32).px(8).rounded(5).cursor_pointer().hover(s => s.bg(t.hover)).child(text(item.label, t.foreground))))
        .track_scroll(v.scroll).size_full().on_item_click((key, cx) => {
          if (v.picker === p && p.visible === items) select(v, items[Number(key)], cx);
        }))
      .child(Scrollbar.vertical(id).viewport_from_layout().absolute().inset_0())));
}

function pushOption(v, t, editable) {
  if (!v.hold && !v.remote) return text(v.remoteError || "No remote configured · Local only", v.remoteError ? t.ansi1 : t.muted);
  const label = v.hold ? "Push tag to origin" : "Push after creation";
  const option = line().child(button(t, "push", `${v.push ? "✓" : "○"}  ${label}`, editable, cx => {
    v.push = !v.push; v.error = null; cx.notify();
  }, v.push));
  if (!v.hold) return option.when(v.remotes.length === 1, row => row.child(text(v.remote, t.muted)));
  const hint = v.remoteError ? `${v.remoteError} ${v.push ? "Uncheck to create locally." : "Local only."}`
    : "Checks origin for duplicate tags even when not pushing.";
  return option.child(text(hint, v.remoteError && v.push ? t.ansi1 : t.muted));
}

function form(v, t) {
  const editable = !v.busy && !v.created, target = v.target;
  const type = (label, annotated) => button(t, label, label, editable, cx => {
    v.annotated = annotated; v.error = null; cx.notify();
  }, v.annotated === annotated);
  return v_flex().id("tag-fields").flex_1().min_h(0).overflow_y_scrollbar().p(16).gap(9)
    .child(text(v.hold ? "Hold label · required" : "Tag name", t.muted))
    .child(box(t).child(Input.new(v.name).w_full().h(21).disabled(!editable).text_color(t.foreground)))
    .when(v.hold, el => el.child(line().child(text("Annotated tag", t.muted))
      .child(text(v.preview || "Use letters, digits, dots, _ and - to preview the tag.", v.preview ? HOLD_COLOR : t.muted))))
    .child(text(v.hold ? "Merge commit" : "Target commit", t.muted))
    .child(line().id("tag-target").h(34).px(9).rounded(6).border_1().border_color(t.input)
      .when(editable, el => el.cursor_pointer().hover(s => s.bg(t.hover)).on_click((_, cx) => pickTarget(v, cx)))
      .when(Boolean(target), el => el.tooltip(v.hold ? `${target.hash} · ${target.subject}` : target.hash).child(text(target.hash.slice(0, 12), t.ansi2).flex_none()))
      .child(text(target ? target.subject : "Choose a commit…", t.foreground).flex_1()).child(text("⌄", t.muted)))
    .when(!v.hold, el => el.child(line().child(text("Tag type", t.muted)).child(type("Lightweight", false)).child(type("Annotated", true))))
    .when(v.annotated, el => el.child(text(v.hold ? "Reason · required" : "Tag message · required", t.muted))
      .child(box(t).child(Textarea.new(v.message).w_full().disabled(!editable).text_color(t.foreground))))
    .child(pushOption(v, t, editable))
    .when(v.remotes.length > 1, el => el.child(h_flex().flex_none().flex_wrap().gap(6)
      .children(v.remotes.map(remote => button(t, `remote-${remote}`, remote, !v.busy, cx => {
        v.remote = remote; cx.notify();
      }, remote === v.remote)))))
    .when(Boolean(v.error), el => el.child(div().flex_none().text_color(t.ansi1).child(v.error)));
}

export function renderTagForm(v, cx) {
  const t = theme(), close = cx => v.picker ? back(v, cx) : closeOverlay(v.overlay);
  const title = v.hold ? "Hold for Release" : "Create Tag";
  const choose = v.hold ? "Choose merge commit" : "Choose target commit";
  const hint = v.hold ? "Choose a recent merge or enter its unique SHA." : "Select a ref or enter a unique commit SHA.";
  const status = v.picker ? v.error || hint : v.created ? "Tag created locally." : "No existing tag will be overwritten.";
  const action = v.created ? "Retry Push" : v.push ? "Create & Push" : v.hold ? "Create Local Hold" : "Create Tag";
  return v_flex().id("tag-form").size_full().min_h(0).bg(t.background).text_color(t.foreground).text_size(12)
    .track_focus(v.handle).on_key_down((e, cx) => {
      if (e.key === "escape" && !v.busy) { cx.stop_propagation(); close(cx); }
    })
    .child(line().h(44).px(14).bg(t.chrome).border_b(1).border_color(t.border)
      .child(div().font_semibold().text_size(14).child(v.picker ? choose : title))
      .child(text(v.ctx.root, t.muted).flex_1()).child(button(t, "close", v.picker ? "Back" : "×", !v.busy, close)))
    .child(v_flex().flex_1().min_h(0).on_mouse_down("left", stop)
      .child(v.picker ? picker(v, t) : form(v, t))
      .child(line().h(52).px(14).border_t(1).border_color(t.border)
        .child(text(v.busy || status, v.picker && v.error ? t.ansi1 : t.muted).flex_1())
        .when(!v.picker, el => el.child(button(t, "cancel", v.created ? "Close" : "Cancel", !v.busy, close))
          .child(button(t, "create", action, !v.busy && ready(v), cx => submit(v, cx), true)))));
}
