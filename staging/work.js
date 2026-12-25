// The uncommitted-files window, shared by local, remote and linked worktrees.
import { div } from "gpui-kit";
import { h_flex, v_flex, Scrollbar, TextareaState, Textarea, InputState, Input } from "gpui-base";
import { props, openOverlay, closeOverlay, theme, checking, window, shared, setShared } from "herdr";
import { openFileMenu, openResolve } from "../views/file-menu.js";
import { readChanges, applyChange, commitStaged, stagedSnapshot, amendPreview, draftSource } from "./work-git.js";
import { openConflict } from "./conflict.js";
import { openDiff } from "../diff/diff.js";
import { repoAgent } from "../ai/ai-commit.js";
import { startDraft, pollDraft, cancelDraft, interruptDraft } from "../ai/ai-draft.js";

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
  v.selected = { staged: new Set(), unstaged: new Set() };
  v.anchor = {};
  v.filter = InputState.new({ placeholder: "Filter files by name or path…" });
  v.filter.on("change", (_, cx) => {
    clearSelection(v); v.confirmDiscard = null; cx.notify();
  });
  v.commitMessage.on("change", (_, cx) => { saveDraft(v); cx.notify(); });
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
  v.filter.release();
  v.commitMessage?.release();
  if (request) await cancelDraft(request);
}

function clearSelection(v) {
  v.selected.staged.clear(); v.selected.unstaged.clear(); v.anchor = {};
}

function saveDraft(v) {
  if (!v.draftKey || v.closed) return;
  const message = v.commitMessage.value();
  if (!message) v.draftId = null;
  else v.draftId ??= v.snapshot.id;
  const saved = shared(v.draftKey);
  if ((saved?.message ?? "") !== message || (saved?.id ?? null) !== v.draftId) {
    setShared(v.draftKey, message ? { message, id: v.draftId } : null);
  }
}

function setMessage(v, message, id = null) {
  v.draftId = id;
  v.commitMessage.set_value(message);
  saveDraft(v);
}

async function reload(v, p) {
  const [state, snapshot] = await Promise.all([readChanges(p.root, p.on), stagedSnapshot(p.root, p.on)]);
  if (v.closed) return;
  const key = JSON.stringify(["git-tree.commit", p.on ?? null, p.root, snapshot.ref || snapshot.head]);
  v.files = state.files; v.branch = state.branch; v.snapshot = snapshot;
  if (v.amend && v.amend.id !== snapshot.id) {
    v.amend = null; v.error = "HEAD or staged content changed. Review Amend again.";
  }
  if (v.draftKey !== key) {
    clearSelection(v); v.confirmDiscard = null;
    v.draftKey = key;
    const saved = shared(key);
    setMessage(v, saved?.message ?? "", saved?.id ?? null);
  }
  for (const scope of ["staged", "unstaged"]) {
    const selected = v.selected[scope];
    if (!selected.size) continue;
    const available = new Set(v.files.filter(f => eligible(f, scope)).map(f => f.path));
    for (const path of selected) if (!available.has(path)) selected.delete(path);
  }
}

function reviewAmend(v, cx) {
  const p = props();
  v.busy = true; v.error = null; v.confirmDiscard = null; cx.notify();
  cx.spawn(async cx => {
    try { v.amend = await amendPreview(p.root, p.on, v.snapshot); }
    catch (e) { v.error = e.message ?? String(e); }
    finally { v.busy = false; cx.notify(); }
  });
}

function commit(v, cx, mode = "commit") {
  if (v.busy || v.loading || !hasStaged(v)) return;
  const p = props(), expected = mode === "commit" ? v.snapshot : v.amend;
  if (!expected || (mode !== "keep" && !canCommit(v))) return;
  const message = v.commitMessage.value();
  v.busy = true; v.error = null; v.confirmDiscard = null; cx.notify();
  cx.spawn(async cx => {
    try {
      await commitStaged(p.root, p.on, message, expected, mode);
      setShared("git-tree.workChanged", {root:p.root,on:p.on,seq:v.workChanged = Date.now()});
      if (v.closed) return;
      v.amend = null;
      if (mode !== "keep") setMessage(v, "");
      await reload(v, p);
    } catch (e) { v.error = String(e?.message ?? e); }
    finally { v.busy = false; cx.notify(); }
  });
}

function hasStaged(v) {
  return v.files.some(f => !f.untracked && !f.conflict && f.index !== " ") && !v.files.some(f => f.conflict);
}

function stale(v) { return Boolean(v.draftId && v.draftId !== v.snapshot.id); }
function canCommit(v) { return hasStaged(v) && !stale(v) && Boolean(v.commitMessage.value().trim()); }

function generateMessage(v, cx) {
  const p = props();
  if (v.busy || v.loading || !p.agent || !hasStaged(v)) return;
  const generation = ++v.aiGeneration;
  v.aiPreparing = true;
  v.busy = true; v.aiGenerating = true; v.error = null; v.confirmDiscard = null; cx.notify();
  cx.spawn(async cx => {
    try {
      const snapshot = v.snapshot;
      const source = await draftSource(p.root, p.on, snapshot);
      if (v.closed || generation !== v.aiGeneration) return;
      const request = await startDraft(p.root, p.on, p.agent, source);
      request.snapshot = snapshot;
      if (v.closed || generation !== v.aiGeneration) { await cancelDraft(request); return; }
      v.aiRequest = request; v.aiPreparing = false; cx.notify();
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
    v.aiRequest = null; v.aiGenerating = false;
    if (result.message) {
      setMessage(v, result.message, request.snapshot.id);
      try { await reload(v, request); }
      catch (e) { v.error = e.message ?? String(e); }
    } else v.error = result.error;
    v.busy = false;
    cx.notify();
  });
}

function cancelAi(v, cx) {
  if (!v.aiGenerating || v.aiCanceling || v.aiPreparing) return;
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
      await reload(v, p);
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
      setShared("git-tree.workChanged", {root:p.root,on:p.on,seq:v.workChanged = Date.now()});
      if (op !== "discard") {
        const selected = v.selected[op === "stage" ? "unstaged" : "staged"];
        for (const f of file) selected.delete(f.path);
      }
      await reload(v, p);
    } catch (e) { v.error = String(e?.message ?? e); }
    finally { v.busy = false; cx.notify(); }
  });
}

// One file, or every file listed when Discard All was pressed.
function discardPrompt(v, t) {
  const files = [v.confirmDiscard].flat(), n = files.length, untracked = files.filter(f => f.untracked).length;
  const single = !Array.isArray(v.confirmDiscard);
  const effect = single ? untracked ? "This untracked file will be permanently deleted."
    : "Unstaged changes will be lost. The staged version will be preserved."
    : [untracked && `${untracked} untracked will be permanently deleted.`, untracked < n && "Unstaged changes will be lost.",
      "Staged versions will be preserved."].filter(Boolean).join(" ");
  const count = `${n} file${n === 1 ? "" : "s"}`;
  return v_flex().flex_none().p(12).gap(8).bg(t.raised)
    .child(div().font_semibold().child(single ? `Discard ${files[0].path}?` : `Discard unstaged changes in ${count}?`))
    .child(div().text_color(t.muted).child(effect))
    .child(h_flex().gap(8)
      .child(button("gt-work-discard-confirm", single ? "Discard file" : `Discard ${count}`, t.ansi1, !v.busy,
        cx => change(v, "discard", v.confirmDiscard, cx), t))
      .child(button("gt-work-discard-cancel", "Cancel", t.foreground, !v.busy,
        cx => { v.confirmDiscard = null; cx.notify(); }, t)));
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
  const { root, on, agent } = props();
  const added = !f.conflict && f.index === "A";
  openFileMenu({ root, on, path: f.path, hash: "HEAD", work: true, untracked: f.untracked, conflict: f.conflict, agent,
    added, mayRename: added && v.files.some(file => file.index === "D"), deleted: f.index === "D" || f.worktree === "D" });
}

function eligible(f, scope) {
  return !f.conflict && !f.path.endsWith("/") && (scope === "staged"
    ? !f.untracked && f.index !== " " : f.untracked || f.worktree !== " ");
}

function toggleFile(v, scope, files, i, shift, cx) {
  if (v.busy || !eligible(files[i], scope)) return;
  const selected = v.selected[scope], path = files[i].path;
  const from = shift ? files.findIndex(f => f.path === v.anchor[scope]) : -1;
  if (from >= 0) {
    for (let n = Math.min(i, from); n <= Math.max(i, from); n++) {
      if (eligible(files[n], scope)) selected.add(files[n].path);
    }
  } else {
    v.anchor[scope] = path;
    if (!selected.delete(path)) selected.add(path);
  }
  cx.notify();
}

function section(v, files, staged, t) {
  const scope = staged ? "staged" : "unstaged", idle = !v.busy && !v.loading && !v.amend;
  const label = staged ? "Staged Files" : "Unstaged Files", op = staged ? "unstage" : "stage";
  const verb = staged ? "Unstage" : "Stage", selected = v.selected[scope];
  const query = v.filter.value().trim().toLowerCase(), total = files.length;
  if (query) files = files.filter(f => f.path.toLowerCase().includes(query));
  const chosen = selected.size ? files.filter(f => selected.has(f.path)) : [];
  const all = idle && files.length > 0 && files.every(f => eligible(f, scope));
  return v_flex().flex_1().min_h(0)
    .child(h_flex().h(40).flex_none().px(12).gap(8).items_center().border_b(1).border_color(t.border)
      .child(div().flex_1().font_semibold().child(`${label} (${files.length}${query ? ` of ${total}` : ""})`))
      .when(chosen.length > 0, el => el.child(button(`gt-work-${scope}-selected`, `${verb} selected (${chosen.length})`, t.accent,
        idle, cx => change(v, op, chosen, cx), t)))
      .when(!staged, el => el.child(button("gt-work-discard-all", `Discard ${query ? "visible" : "All"}`, t.ansi1,
        all, cx => change(v, "discard", files, cx), t)))
      .child(button(`gt-work-${scope}-all`, `${verb} ${query ? "visible" : "All"}`, staged ? t.foreground : t.ansi2,
        all, cx => change(v, op, files, cx), t)))
    .child(div().flex_1().min_h(0).relative()
      .child(v_flex().id(`gt-work-${scope}-list`).size_full().overflow_y_scroll().px(8).py(4)
        .when(!files.length, e => e.child(div().p(10).text_size(12).text_color(t.dim).child(v.loading ? "Loading…" : "No files")))
        .children(files.map((f, i) => {
          const status = f.conflict ? "!" : f.untracked ? "?" : staged ? f.index : f.worktree;
          return h_flex().id(`gt-work-${scope}-${i}`).h(32).flex_none().px(6).gap(8).items_center().rounded(5)
            .when(selected.has(f.path), el => el.bg(t.selected))
            .cursor_pointer().hover(s => s.bg(t.hover))
            .on_mouse_down("right", (_e, cx) => fileMenu(v, f, cx))
            .on_click((e, cx) => {
              if (e.modifiers.shift || e.modifiers.control || e.modifiers.platform) toggleFile(v, scope, files, i, e.modifiers.shift, cx);
              else if (v.busy || v.loading) return;
              else if (f.conflict) openConflict(props(), f.path, props().agent);
              else preview(files, f, scope);
            })
            .child(div().id(`gt-work-${scope}-pick-${i}`).w(22).flex_none().text_center().text_size(16)
              .text_color(!eligible(f, scope) ? t.dim : selected.has(f.path) ? t.accent : t.muted)
              .on_mouse_down("left", (_, cx) => cx.stop_propagation())
              .on_click((e, cx) => { cx.stop_propagation(); toggleFile(v, scope, files, i, e.modifiers.shift, cx); })
              .child(selected.has(f.path) ? "☑" : "☐"))
            .child(div().w(16).flex_none().text_center().text_color(f.conflict ? t.ansi1 : t.ansi2).child(status))
            .child(div().flex_1().min_w(0).truncate().text_size(12).child(f.path))
            .when(f.conflict, el => el.child(button(`gt-work-conflict-${i}`, "Resolve…", t.accent, idle,
              () => openConflict(props(), f.path, props().agent), t))
              .child(button(`gt-work-resolve-${i}`, "Mark as Resolved…", t.ansi3, idle,
                () => openResolve(props(), f.path), t)))
            .when(!f.conflict, el => el.child(button(`gt-work-${scope}-stage-${i}`, staged ? "Unstage" : "Stage", staged ? t.muted : t.ansi2,
              idle && eligible(f, scope), cx => change(v, op, [f], cx), t)))
            .when(!staged && !f.conflict, e => e.child(button(`gt-work-discard-${i}`, "Discard", t.ansi1,
              idle, cx => change(v, "discard", f, cx), t)));
        })))
      .child(Scrollbar.vertical(`gt-work-${scope}-list`).absolute().inset_0()));
}

const CHILDREN = ["git-tree.diffOpen", "git-tree.fileMenuOpen", "git-tree.resolveOpen", "git-tree.conflictOpen", "git-tree.historyOpen", "git-tree.restoreOpen"];
function childOpen(p) {
  return CHILDREN.some(key => {
    const child = shared(key);
    return child?.root === p.root && (child.on ?? null) === (p.on ?? null);
  });
}

function amendBar(v, t, count) {
  const a = v.amend, ready = !v.busy && !v.loading && hasStaged(v);
  return v_flex().gap(6).p(8).bg(t.raised).rounded(6)
    .child(div().font_semibold().truncate().child(`Rewrite ${a.head.slice(0, 9)} · ${a.message.split("\n")[0]} · all ${count} staged files`))
    .child(div().text_color(t.ansi3).child(a.remote ? `Reachable from ${a.remote}. Rewriting history may require a force push.`
      : "If already published, rewriting history may require a force push."))
    .child(h_flex().items_center().gap(8)
      .child(button("gt-amend-keep", "Confirm · keep original message", t.ansi3, ready, cx => commit(v, cx, "keep"), t))
      .child(button("gt-amend-edit", "Confirm · use draft", t.ansi3, ready && canCommit(v), cx => commit(v, cx, "amend"), t))
      .child(button("gt-amend-load", "Load original", t.foreground, !v.busy && !v.commitMessage.value(), cx => { setMessage(v, a.message); cx.notify(); }, t))
      .child(button("gt-amend-back", "Cancel", t.muted, !v.busy, cx => { v.amend = null; cx.notify(); }, t)));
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
      if (e.key === "f" && (e.modifiers.platform || e.modifiers.control)) { v.filter.focus(); cx.stop_propagation(); }
      if (e.key === "escape") {
        if (v.confirmDiscard) { v.confirmDiscard = null; cx.notify(); }
        else if (v.amend && !v.busy) { v.amend = null; cx.notify(); }
        else if (v.selected.staged.size || v.selected.unstaged.size) { clearSelection(v); cx.notify(); }
        else if (v.filter.value()) { v.filter.set_value(""); cx.notify(); }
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
      .child(h_flex().flex_none().mx(12).mt(6).px(8).h(32).items_center().rounded(6).border_1().border_color(t.input).bg(t.raised)
        .on_mouse_down("left", (_, cx) => cx.stop_propagation())
        .child(Input.new(v.filter).flex_1().h(22).text_color(t.foreground))
        .when(!!v.filter.value(), el => el.child(button("gt-clear-filter", "Clear", t.muted, true, cx => {
          v.filter.set_value(""); clearSelection(v); cx.notify();
        }, t))))
      .when(Boolean(v.error), e => e.child(div().px(12).py(8).text_color(t.ansi1).child(v.error)))
      .when(Boolean(v.confirmDiscard), e => e.child(discardPrompt(v, t)))
      .child(section(v, unstaged, false, t))
      .child(div().h(1).flex_none().bg(t.border))
      .child(section(v, staged, true, t)))
    .child(v_flex().flex_none().p(12).gap(8).border_t(1).border_color(t.border)
      .child(h_flex().gap(8).items_center().child(div().flex_1().font_semibold().child("Commit message · summary and optional body"))
        .when(!!v.draftId, el => el.child(div().text_color(t.muted).child("Draft saved"))
          .child(button("gt-clear-draft", "Clear draft", t.muted, !v.busy, cx => { setMessage(v, ""); cx.notify(); }, t))))
      .when(stale(v), el => el.child(h_flex().gap(8).items_center()
        .child(div().flex_1().text_color(t.ansi3).child("HEAD or staged content changed. Regenerate or review the draft before using it."))
        .child(button("gt-review-draft", "Reviewed · use draft", t.ansi3, !v.busy && !v.loading && hasStaged(v), cx => {
          v.draftId = v.snapshot.id; saveDraft(v); cx.notify();
        }, t))))
      .child(div().rounded(6).border_1().border_color(t.input).bg(t.raised).px(8).py(6)
        .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
        .child(Textarea.new(v.commitMessage).w_full().disabled(v.busy || !v.snapshot).text_size(12).text_color(t.foreground)))
      .when(!!v.amend, el => el.child(amendBar(v, t, staged.length)))
      .child(h_flex().gap(8).items_center()
        .when(!v.amend, el => el.child(button("gt-work-commit", `Commit all staged (${staged.length})`, t.ansi2,
          !v.busy && !v.loading && canCommit(v), cx => commit(v, cx), t))
          .child(button("gt-work-amend", "Amend previous commit…", t.foreground,
            !v.busy && !v.loading && !!v.snapshot?.head && hasStaged(v), cx => reviewAmend(v, cx), t)))
        .child(button("gt-work-ai-commit", v.aiGenerating
          ? h_flex().gap(6).items_center().child(div().frames(["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"], 90)).child(v.aiCanceling ? "Stopping AI…" : "Generating message…")
          : p.agent ? `Ask ${p.agent.name} for commit message` : "AI unavailable · no running repository agent", t.foreground,
          !v.amend && !v.busy && !v.loading && Boolean(p.agent) && hasStaged(v), cx => generateMessage(v, cx), t))
        .when(v.aiGenerating, e => e.child(button("gt-work-ai-cancel", v.aiPreparing ? "Preparing…" : v.aiCanceling ? "Stopping…" : "Cancel",
          t.muted, !v.aiPreparing && !v.aiCanceling, cx => cancelAi(v, cx), t)))))
    .child(div().h(28).flex_none().px(12).text_size(10).text_color(t.dim)
      .child("Shift: range · Cmd/Ctrl: toggle · Filtering never limits Commit or Amend · No automatic push"));
}
