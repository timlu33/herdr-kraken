// The uncommitted-files window, shared by local, remote and linked worktrees.
import { div } from "gpui-kit";
import { h_flex, v_flex, Scrollbar, TextareaState, Textarea } from "gpui-base";
import { props, openOverlay, closeOverlay, theme, checking, window, shared } from "herdr";
import { readChanges, applyChange, commitStaged } from "./work-git.js";
import { openDiff } from "./diff.js";
import { repoAgent, requestCommit } from "./ai-commit.js";

export function openWorkFiles(root, on) {
  const agent = repoAgent(root, on);
  openOverlay({ mod: "git-tree", kind: "window", key: "git-tree-work", width: 900, height: 780,
    props: { workFiles: true, root, on, agent } });
}

export function initWorkFiles(v, cx) {
  v.files = []; v.branch = ""; v.loading = false; v.busy = false; v.error = null; v.confirmDiscard = null;
  v.commitMessage = TextareaState.new({ rows: 3 });
  v.commitMessage.on("change", (_e, cx) => cx.notify());
  v.handle = cx.focus_handle(); v.handle.focus();
  if (checking()) return;
  refresh(v, cx);
  // Only the external Git state is polled; Herdr's live model needs no polling.
  cx.timer.every(3000, cx => { if (window()?.active !== false && !v.confirmDiscard) refresh(v, cx); });
}

export function closeWorkFiles(v) { v.commitMessage?.release(); }

function commit(v, cx, ai = false) {
  if (v.busy || v.loading) return;
  const p = props();
  if (ai ? !p.agent : !v.commitMessage.value().trim() || !v.files.some(f => !f.untracked && !f.conflict && f.index !== " ") || v.files.some(f => f.conflict)) return;
  const message = v.commitMessage.value();
  v.busy = true; v.error = null; v.confirmDiscard = null; cx.notify();
  cx.spawn(async cx => {
    let sent = false;
    try {
      if (ai) { await requestCommit(p.root, p.agent); sent = true; }
      else {
        await commitStaged(p.root, p.on, message);
        v.commitMessage.set_value("");
        const state = await readChanges(p.root, p.on);
        v.files = state.files; v.branch = state.branch;
      }
    } catch (e) { v.error = String(e?.message ?? e); }
    finally {
      v.busy = false;
      if (sent) closeOverlay(p.overlay);
      else cx.notify();
    }
  });
}

function refresh(v, cx) {
  if (v.loading || v.busy) return;
  v.loading = true;
  const p = props();
  cx.spawn(async cx => {
    try {
      const state = await readChanges(p.root, p.on);
      v.files = state.files; v.branch = state.branch;
    } catch (e) { v.error = String(e?.message ?? e); }
    finally { v.loading = false; cx.notify(); }
  });
}

function change(v, op, file, cx) {
  if (v.busy || v.loading) return;
  if (op === "discard" && v.confirmDiscard !== file) { v.confirmDiscard = file; cx.notify(); return; }
  const p = props();
  v.busy = true; v.error = null; v.confirmDiscard = null; cx.notify();
  cx.spawn(async cx => {
    try {
      await applyChange(p.root, p.on, op, file);
      const state = await readChanges(p.root, p.on);
      v.files = state.files; v.branch = state.branch;
    } catch (e) { v.error = String(e?.message ?? e); }
    finally { v.busy = false; cx.notify(); }
  });
}

function button(id, label, color, enabled, action, t) {
  return div().id(id).flex_none().px(9).py(4).rounded(5).border_1().border_color(t.border).text_size(11)
    .text_color(enabled ? color : t.dim)
    .when(enabled, e => e.cursor_pointer().hover(s => s.bg(t.hover)))
    .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
    .on_click((_e, cx) => { cx.stop_propagation(); if (enabled) action(cx); }).child(label);
}

function preview(files, file, scope) {
  const p = props(), index = files.indexOf(file);
  openDiff(p.root, p.on, { work: true, hash: `WORKTREE:${scope}`, scope, short: scope === "staged" ? "Staged" : "Unstaged" },
    file, files, index);
}

function section(v, files, staged, t) {
  const scope = staged ? "staged" : "unstaged", idle = !v.busy && !v.loading;
  const label = staged ? "Staged Files" : "Unstaged Files";
  return v_flex().flex_1().min_h(0)
    .child(h_flex().h(40).flex_none().px(12).gap(8).items_center().border_b(1).border_color(t.border)
      .child(div().flex_1().font_semibold().child(`${label} (${files.length})`))
      .child(button(`gt-work-${scope}-all`, staged ? "Unstage All" : "Stage All", staged ? t.foreground : t.ansi2,
        idle && files.length > 0, cx => change(v, staged ? "unstageAll" : "stageAll", null, cx), t)))
    .child(div().flex_1().min_h(0).relative()
      .child(v_flex().id(`gt-work-${scope}-list`).size_full().overflow_y_scroll().px(8).py(4)
        .when(!files.length, e => e.child(div().p(10).text_size(12).text_color(t.dim).child(v.loading ? "Loading…" : "No files")))
        .children(files.map((f, i) => {
          const status = f.conflict ? "!" : f.untracked ? "?" : staged ? f.index : f.worktree;
          return h_flex().id(`gt-work-${scope}-${i}`).h(32).flex_none().px(6).gap(8).items_center().rounded(5)
            .cursor_pointer().hover(s => s.bg(t.hover))
            .on_click(() => { if (!v.busy && !v.loading) preview(files, f, scope); })
            .child(div().w(16).flex_none().text_center().text_color(f.conflict ? t.ansi1 : t.ansi2).child(status))
            .child(div().flex_1().min_w(0).truncate().text_size(12).child(f.path))
            .when(f.conflict, e => e.child(div().text_size(10).text_color(t.ansi1).child("conflict")))
            .child(button(`gt-work-${scope}-stage-${i}`, staged ? "Unstage" : "Stage", staged ? t.muted : t.ansi2,
              idle, cx => change(v, staged ? "unstage" : "stage", f, cx), t))
            .when(!staged, e => e.child(button(`gt-work-discard-${i}`, "Discard", t.ansi1,
              idle && !f.conflict, cx => change(v, "discard", f, cx), t)));
        })))
      .child(Scrollbar.vertical(`gt-work-${scope}-list`).absolute().inset_0()));
}

export function renderWorkFiles(v, _cx) {
  const p = props(), t = theme(), unstaged = v.files.filter(f => f.untracked || f.worktree !== " " || f.conflict);
  const changed = shared("git-tree.workChanged");
  if (!v.busy && !v.loading && changed && changed.root === p.root && (changed.on ?? null) === (p.on ?? null) && changed.seq !== v.workChanged) {
    refresh(v, _cx);
    v.workChanged = changed.seq;
  }
  const staged = v.files.filter(f => !f.untracked && !f.conflict && f.index !== " ");
  return v_flex().id("git-tree-work").size_full().min_h(0).bg(t.background).text_color(t.foreground).text_size(12)
    .track_focus(v.handle)
    .on_key_down((e, cx) => {
      if (e.key === "escape") {
        if (v.confirmDiscard) { v.confirmDiscard = null; cx.notify(); }
        else if (!v.busy) closeOverlay(p.overlay);
        cx.stop_propagation();
      }
    })
    .child(h_flex().h(40).flex_none().px(12).gap(8).items_center().bg(t.chrome).border_b(1).border_color(t.border)
      .child(div().font_semibold().child("Uncommitted changes"))
      .child(div().flex_1().min_w(0).truncate().text_color(t.muted).child(`${v.files.length} files · ${v.branch || p.root}`))
      .child(button("gt-work-refresh", v.busy ? "Working…" : "Refresh", t.muted, !v.busy && !v.loading,
        cx => { refresh(v, cx); cx.notify(); }, t))
      .child(button("gt-work-close", "×", t.muted, !v.busy, () => closeOverlay(p.overlay), t)))
    // Only the title bar drags the window. File actions and scrollbars keep their presses.
    .child(v_flex().flex_1().min_h(0)
      .on_mouse_down("left", (_e, cx) => { v.handle.focus(); cx.stop_propagation(); })
      .when(Boolean(v.error), e => e.child(div().px(12).py(8).text_color(t.ansi1).child(v.error)))
      .when(Boolean(v.confirmDiscard), e => e.child(v_flex().flex_none().p(12).gap(8).bg(t.raised)
        .child(div().font_semibold().child(`Discard ${v.confirmDiscard.path}?`))
        .child(div().text_color(t.muted).child(v.confirmDiscard.untracked
          ? "This untracked file will be permanently deleted."
          : "Unstaged changes will be lost. The staged version will be preserved."))
        .child(h_flex().gap(8)
          .child(button("gt-work-discard-confirm", "Discard file", t.ansi1, !v.busy,
            cx => change(v, "discard", v.confirmDiscard, cx), t))
          .child(button("gt-work-discard-cancel", "Cancel", t.foreground, !v.busy,
            cx => { v.confirmDiscard = null; cx.notify(); }, t)))))
      .child(section(v, unstaged, false, t))
      .child(div().h(1).flex_none().bg(t.border))
      .child(section(v, staged, true, t)))
    .child(v_flex().flex_none().p(12).gap(8).border_t(1).border_color(t.border)
      .child(div().font_semibold().child("Commit message · summary and optional body"))
      .child(div().rounded(6).border_1().border_color(t.input).bg(t.raised).px(8).py(6)
        .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
        .child(Textarea.new(v.commitMessage).w_full().text_size(12).text_color(t.foreground)))
      .child(h_flex().gap(8).items_center()
        .child(button("gt-work-commit", "Commit staged", t.ansi2,
          !v.busy && !v.loading && staged.length > 0 && !v.files.some(f => f.conflict) && Boolean(v.commitMessage.value().trim()),
          cx => commit(v, cx), t))
        .child(button("gt-work-ai-commit", p.agent ? `Ask ${p.agent.name} to commit` : "AI commit unavailable · no running repository agent", t.foreground,
          !v.busy && !v.loading && Boolean(p.agent), cx => commit(v, cx, true), t))))
    .child(div().h(28).flex_none().px(12).text_size(10).text_color(t.dim)
      .child("Click a file to preview · Commit staged never stages or pushes · AI follows the Ask to commit workflow"));
}
