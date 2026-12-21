import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { checking, closeOverlay, exec, notify, openOverlay, props, setShared, shared, theme } from "herdr";
import { clearDiffBody, closeDiff, initDiffBody, renderDiffBody, showPatch } from "../diff/diff.js";
import { applyRestore, previewRestore } from "./restore-git.js";

export function openRestore({ root, on, path }, version) {
  openOverlay({ mod: "git-tree", kind: "window", key: "git-tree-restore", width: 820, height: 600,
    props: { restore: true, root, on, path, version } });
}

export function initRestore(v, cx) {
  const { root, on, overlay } = props();
  initDiffBody(v);
  v.handle = cx.focus_handle(); v.handle.focus();
  if (checking()) return;
  v.restoreOverlay = overlay;
  setShared("git-tree.restoreOpen", { root, on: on ?? null, overlay });
  refresh(v, cx);
}

export function closeRestore(v) {
  if (v.restoreOverlay != null && shared("git-tree.restoreOpen")?.overlay === v.restoreOverlay) setShared("git-tree.restoreOpen", null);
  return closeDiff(v);
}

function refresh(v, cx) {
  if (v.busy) return;
  clearDiffBody(v);
  const p = props(), id = v.loadId;
  v.preview = null; v.error = null; v.confirm = false;
  v.note = "Preparing restore preview…";
  cx.notify();
  cx.spawn(async cx => {
    try {
      const preview = await previewRestore(exec, p, p.version);
      if (v.loadId !== id) return;
      showPatch(v, preview.patch);
      preview.patch = null;
      if (!preview.changed) v.note = "The working file already matches this version.";
      v.preview = preview;
    } catch (e) {
      if (v.loadId !== id) return;
      v.note = null; v.error = e.message ?? String(e);
    }
    cx.notify();
  });
}

function cancel(v, cx) {
  if (v.busy) return;
  if (v.confirm) { v.confirm = false; cx.notify(); }
  else closeOverlay(props().overlay);
}

function restore(v, preview, cx) {
  if (v.busy || !preview?.changed || v.preview !== preview) return;
  if (preview.dirty && !v.confirm) { v.confirm = true; cx.notify(); return; }
  const p = props(), id = v.loadId;
  v.busy = true; v.confirm = false; cx.notify();
  cx.spawn(async cx => {
    if (v.loadId !== id) return;
    try {
      await applyRestore(exec, p, p.version, preview);
    } catch (e) {
      if (v.loadId !== id) return;
      v.busy = false; v.preview = null; v.error = e.message ?? String(e);
      clearDiffBody(v); cx.notify(); return;
    }
    setShared("git-tree.workChanged", { root: p.root, on: p.on ?? null, seq: Date.now() });
    notify({ title: "File restored to the working tree", body: p.path, level: "success" });
    if (v.loadId === id) closeOverlay(p.overlay);
  });
}

const stop = (_e, cx) => cx.stop_propagation();
const pathLabel = path => /[\r\n\t]/.test(path) ? JSON.stringify(path) : path;
const row = () => h_flex().items_center().gap(8).px(14).flex_none();
const text = (value, color) => div().min_w(0).truncate().text_color(color).child(value);

function button(t, id, label, enabled, action, color = t.foreground) {
  return div().id(`restore-${id}`).flex_none().rounded(6).px(9).py(5).border_1().border_color(t.border)
    .text_color(enabled ? color : t.dim).on_mouse_down("left", stop)
    .when(enabled, el => el.cursor_pointer().hover(s => s.bg(t.hover)).on_click((_e, cx) => action(cx))).child(label);
}

export function renderRestore(v) {
  const t = theme(), { root, path, version } = props(), preview = v.preview;
  const commit = preview?.commit ?? version.hash;
  const author = [version.author || preview?.author, version.date || preview?.date].filter(Boolean).join(" · ");
  const creating = preview?.oldMode === "missing";
  const mode = preview && preview.oldMode !== preview.mode ? `${creating ? "New file" : preview.oldMode} → ${preview.mode}` : "";
  return v_flex().id("git-tree-restore").size_full().min_h(0).bg(t.background).text_color(t.foreground).text_size(12)
    .track_focus(v.handle).on_key_down((e, cx) => {
      if (e.key === "escape") { cancel(v, cx); cx.stop_propagation(); }
    })
    .child(row().h(43).bg(t.chrome).border_b(1).border_color(t.border)
      .child(div().font_semibold().text_size(14).child("Restore File Version"))
      .child(text(root, t.muted).flex_1())
      .child(button(t, "close", "×", !v.busy, () => closeOverlay(props().overlay))))
    .child(v_flex().flex_none().py(10).gap(6).on_mouse_down("left", stop)
      .child(row().child(text("File", t.muted).w(64)).child(text(pathLabel(path), t.foreground).flex_1().font_semibold()))
      .when(version.path !== path, el => el.child(row().child(text("From", t.muted).w(64)).child(text(pathLabel(version.path), t.foreground).flex_1())))
      .child(row().child(text("Version", t.muted).w(64)).child(text(commit?.slice(0, 10) ?? "", t.accent))
        .child(text(version.subject || preview?.subject || "", t.foreground).flex_1()))
      .when(Boolean(author), el => el.child(row().child(text("Author", t.muted).w(64)).child(text(author, t.foreground).flex_1()))))
    .when(Boolean(v.error), el => el.child(div().px(14).py(8).text_color(t.ansi1).child(v.error)))
    .when(Boolean(preview?.dirty && preview.changed), el => el.child(div().flex_none().px(14).py(9).bg(t.raised).text_color(t.ansi3)
      .child(creating ? "This file has uncommitted changes. Restoring will recreate it in the working tree."
        : "This file has uncommitted changes. Restoring will overwrite its working tree content.")))
    .child(row().h(32).bg(t.surface).border_t(1).border_b(1).border_color(t.border)
      .child(text(`Diff Preview · Working Tree → ${commit?.slice(0, 10) ?? ""}`, t.foreground).flex_1())
      .child(text(mode, t.muted)))
    .child(renderDiffBody(v))
    .child(row().h(52).border_t(1).border_color(t.border).on_mouse_down("left", stop)
      .child(button(t, "refresh", "Refresh", !v.busy, cx => refresh(v, cx)))
      .child(text(v.confirm ? "Restore despite uncommitted changes?" : "Staged changes and other files are preserved. No commit.",
        v.confirm ? t.ansi3 : t.muted).flex_1().text_size(11))
      .child(button(t, "cancel", v.confirm ? "Back" : "Cancel", !v.busy, cx => cancel(v, cx)))
      .child(button(t, "apply", v.busy ? "Restoring…" : v.confirm ? "Confirm Restore" : "Restore File",
        Boolean(preview?.changed && !v.busy), cx => restore(v, preview, cx), t.ansi3)));
}
