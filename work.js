// The uncommitted-files window, shared by local, remote and linked worktrees.
import { div } from "gpui-kit";
import { h_flex, v_flex, Scrollbar, TextareaState, Textarea } from "gpui-base";
import { props, openOverlay, closeOverlay, theme, checking, window, shared } from "herdr";
import { openFileMenu } from "./file-menu.js";
import { readChanges, applyChange, commitStaged } from "./work-git.js";
import { openDiff } from "./diff.js";
import { repoAgent } from "./ai-commit.js";
import { startDraft, pollDraft, cancelDraft, interruptDraft } from "./ai-draft.js";

export function openWorkFiles(root, on) {
  const agent = repoAgent(root, on);
  openOverlay({ mod: "git-tree", kind: "window", key: "git-tree-work", width: 900, height: 780,
    props: { workFiles: true, root, on, agent } });
}

export function initWorkFiles(v, cx) {
  v.files = []; v.branch = ""; v.loading = false; v.busy = false; v.error = null; v.confirmDiscard = null;
  v.aiGenerating = false; v.aiRequest = null; v.aiPolling = false; v.aiGeneration = 0; v.closed = false;
  v.aiCanceling = false;
  v.commitMessage = TextareaState.new({ rows: 3 });
  v.commitMessage.on("change", (_e, cx) => cx.notify());
  v.handle = cx.focus_handle(); v.handle.focus();
  if (checking()) return;
  refresh(v, cx);
  // Only the external Git state is polled; Herdr's live model needs no polling.
  cx.timer.every(3000, cx => { if (window()?.active !== false && !v.confirmDiscard) refresh(v, cx); });
  cx.timer.every(1000, cx => pollAi(v, cx));
}

export async function closeWorkFiles(v) {
  v.closed = true; v.aiGeneration++;
  const request = v.aiRequest; v.aiRequest = null;
  v.commitMessage?.release();
  if (request) await cancelDraft(request);
}

function commit(v, cx) {
  if (v.busy || v.loading) return;
  const p = props();
  if (!canCommit(v)) return;
  const message = v.commitMessage.value();
  v.busy = true; v.error = null; v.confirmDiscard = null; cx.notify();
  cx.spawn(async cx => {
    try {
      await commitStaged(p.root, p.on, message);
      v.commitMessage.set_value("");
      const state = await readChanges(p.root, p.on);
      v.files = state.files; v.branch = state.branch;
    } catch (e) { v.error = String(e?.message ?? e); }
    finally { v.busy = false; cx.notify(); }
  });
}

function hasStaged(v) {
  return v.files.some(f => !f.untracked && !f.conflict && f.index !== " ") && !v.files.some(f => f.conflict);
}

function canCommit(v) { return hasStaged(v) && Boolean(v.commitMessage.value().trim()); }

function generateMessage(v, cx) {
  const p = props();
  if (v.busy || v.loading || !p.agent || !hasStaged(v)) return;
  const generation = ++v.aiGeneration;
  v.busy = true; v.aiGenerating = true; v.error = null; v.confirmDiscard = null; cx.notify();
  cx.spawn(async cx => {
    try {
      const request = await startDraft(p.root, p.on, p.agent);
      if (v.closed || generation !== v.aiGeneration) { await cancelDraft(request); return; }
      v.aiRequest = request;
    } catch (e) {
      if (v.closed || generation !== v.aiGeneration) return;
      v.error = String(e?.message ?? e); v.aiGenerating = false; v.busy = false; cx.notify();
    }
  });
}

function pollAi(v, cx) {
  const request = v.aiRequest;
  if (!request || v.aiPolling || v.closed) return;
  v.aiPolling = true;
  cx.spawn(async cx => {
    let result;
    try { result = await pollDraft(request); }
    catch (e) {
      result = { error: String(e?.message ?? e) };
      try { await cancelDraft(request); }
      catch (cleanup) { result.error += ` · ${String(cleanup?.message ?? cleanup)}`; }
    } finally { v.aiPolling = false; }
    if (!result || v.closed || v.aiRequest !== request) return;
    v.aiRequest = null; v.aiGenerating = false; v.busy = false;
    if (result.message) v.commitMessage.set_value(result.message);
    else v.error = result.error;
    cx.notify();
  });
}

function cancelAi(v, cx) {
  if (!v.aiGenerating || v.aiCanceling) return;
  const request = v.aiRequest, agent = props().agent;
  v.aiGeneration++; v.aiRequest = null; v.aiCanceling = true;
  v.busy = true; v.error = null; cx.notify();
  cx.spawn(async cx => {
    const errors = [];
    let stopped = false;
    try { await interruptDraft(agent); stopped = true; }
    catch (e) { errors.push(String(e?.message ?? e)); }
    if (request) {
      try { await cancelDraft(request); }
      catch (e) { errors.push(String(e?.message ?? e)); }
    }
    if (!v.closed) {
      v.aiCanceling = false; v.aiGenerating = !stopped; v.busy = !stopped;
      v.error = errors.length ? errors.join(" · ") : null;
      cx.notify();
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

function fileMenu(v, f, cx) {
  cx.stop_propagation();
  if (v.busy) return;
  const { root, on } = props();
  const added = !f.conflict && f.index === "A";
  openFileMenu({ root, on, path: f.path, hash: "HEAD", work: true, untracked: f.untracked, conflict: f.conflict,
    added, mayRename: added && v.files.some(file => file.index === "D"), deleted: f.index === "D" || f.worktree === "D" });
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
            .on_mouse_down("right", (_e, cx) => fileMenu(v, f, cx))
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

const CHILDREN = ["git-tree.diffOpen", "git-tree.fileMenuOpen", "git-tree.historyOpen", "git-tree.restoreOpen"];
function childOpen(p) {
  return CHILDREN.some(key => {
    const child = shared(key);
    return child?.root === p.root && (child.on ?? null) === (p.on ?? null);
  });
}

export function renderWorkFiles(v, _cx) {
  const p = props(), t = theme(), unstaged = v.files.filter(f => f.untracked || f.worktree !== " " || f.conflict);
  const changed = shared("git-tree.workChanged");
  if (!v.busy && !v.loading && changed && changed.root === p.root && (changed.on ?? null) === (p.on ?? null) && changed.seq !== v.workChanged) {
    refresh(v, _cx);
    v.workChanged = changed.seq;
  }
  const staged = v.files.filter(f => !f.untracked && !f.conflict && f.index !== " ");
  const inside = pos => Boolean(v.size && pos && pos.x >= 0 && pos.y >= 0 && pos.x <= v.size.width && pos.y <= v.size.height);
  const hasChild = childOpen(p);
  if (v.hadChild && !hasChild) {
    // GPUI forbids focus changes during render and layout.
    _cx.timer.after(0, () => {
      if (!v.closed && !childOpen(p)) v.handle.focus();
    });
  }
  v.hadChild = hasChild;
  return v_flex().id("git-tree-work").size_full().min_h(0).bg(t.background).text_color(t.foreground).text_size(12)
    .on_size_change((s) => { v.size = s; })
    // A press that began inside (dragging, selecting) never dismisses on release.
    .on_window_mouse_move((e) => {
      if (e.pressed_button === "left") { if (v.dragFrom == null) v.dragFrom = inside(e.local_position); }
      else v.dragFrom = null;
    })
    .on_window_mouse_up("left", (e) => {
      const startedInside = v.dragFrom; v.dragFrom = null;
      if (startedInside || inside(e.local_position) || v.busy) return;
      if (hasChild || childOpen(p)) return;
      closeOverlay(p.overlay);
    })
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
        .child(Textarea.new(v.commitMessage).w_full().disabled(v.busy).text_size(12).text_color(t.foreground)))
      .child(h_flex().gap(8).items_center()
        .child(button("gt-work-commit", "Commit staged", t.ansi2,
          !v.busy && !v.loading && canCommit(v),
          cx => commit(v, cx), t))
        .child(button("gt-work-ai-commit", v.aiGenerating
          ? h_flex().gap(6).items_center().child(div().frames(["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"], 90)).child(v.aiCanceling ? "Stopping AI…" : "Generating message…")
          : p.agent ? `Ask ${p.agent.name} for commit message` : "AI unavailable · no running repository agent", t.foreground,
          !v.busy && !v.loading && Boolean(p.agent) && hasStaged(v), cx => generateMessage(v, cx), t))
        .when(v.aiGenerating, e => e.child(button("gt-work-ai-cancel", v.aiCanceling ? "Stopping…" : "Cancel", t.muted, !v.aiCanceling, cx => cancelAi(v, cx), t)))))
    .child(div().h(28).flex_none().px(12).text_size(10).text_color(t.dim)
      .child("AI drafts a message from staged changes only · Review it, then Commit staged · No automatic stage, commit or push"));
}
