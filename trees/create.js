import { div } from "gpui-kit";
import { h_flex, v_flex, Input, InputState, Scrollbar, VirtualListScrollHandle, v_virtual_list } from "gpui-base";
import { checking, closeOverlay, knownAgents, notify, openOverlay, props, setShared, theme } from "herdr";
import { createDefaults, createWorktree, creationRefs, localName, resolveSource, suggestedPath } from "./create-git.js";
import { openSpace } from "./spaces.js";

const modes = { new: "New Branch", existing: "Existing Local Branch", track: "Track Remote", detached: "Detached HEAD" };
const needsName = mode => mode === "new" || mode === "track";
const acceptsSHA = mode => mode === "new" || mode === "detached";

export function openCreate({ root, on }, source, releaseRequest) {
  return openOverlay({ mod: "git-tree", kind: "window", key: "git-tree-create-worktree", width: 660, height: 500,
    props: { treeCreate: true, root, on, source, releaseRequest } });
}

export function initCreate(v, cx) {
  const { root, on, source, overlay, releaseRequest } = props();
  v.ctx = { root, on }; v.overlay = overlay; v.releaseRequest = releaseRequest;
  v.open = releaseRequest == null;
  const initial = releaseRequest == null ? source ?? { ref: "HEAD" } : { hash: source?.hash };
  v.mode = initial.ref?.startsWith("refs/remotes/") ? "track" : "new";
  v.handle = cx.focus_handle(); v.handle.focus();
  v.scroll = VirtualListScrollHandle.new();
  v.search = InputState.new({ placeholder: "Search sources…" });
  v.name = InputState.new({ placeholder: "Local branch name" });
  v.path = InputState.new({ placeholder: "Absolute path to a new folder" });
  v.suggestion = "";
  for (const input of [v.name, v.path]) {
    input.on("change", (_, cx) => {
      if (input === v.name) suggest(v);
      v.error = null; cx.notify();
    });
    input.on("submit", (_, cx) => submit(v, cx));
  }
  v.search.on("change", (_, cx) => filter(v, cx));
  v.search.on("submit", (_, cx) => {
    const p = v.picker;
    if (p?.sha || p?.visible.length === 1) select(v, p.sha ?? p.visible[0], cx);
  });
  if (checking()) return;
  v.busy = "Loading repository…";
  cx.spawn(async cx => {
    const [defaults, target] = await Promise.allSettled([createDefaults(v.ctx), resolveSource(v.ctx, initial)]);
    if (v.closed) return;
    v.defaults = defaults.value;
    if (target.value) {
      const existing = target.value.ref.startsWith("refs/heads/") && !target.value.occupied;
      applySource(v, existing ? "existing" : v.mode, target.value);
    }
    v.error = target.reason?.message || defaults.reason?.message;
    v.busy = null;
    if (!v.closed) cx.notify();
  });
}

export function closeCreate(v) {
  v.closed = true;
  v.search.release(); v.name.release(); v.path.release(); v.scroll.release();
}

function suggest(v) {
  const branch = needsName(v.mode) ? v.name.value() : v.mode === "existing" ? v.source.ref.slice("refs/heads/".length) : `detached-${v.source.hash.slice(0, 12)}`;
  const update = v.path.value() === v.suggestion;
  v.suggestion = suggestedPath(v.defaults?.base, branch);
  if (update) v.path.set_value(v.suggestion);
}

function applySource(v, mode, source) {
  v.mode = mode; v.source = source; v.error = null; v.picker = null;
  if (mode === "track") v.name.set_value(localName(source.ref, v.defaults?.remotes ?? new Set()));
  suggest(v);
  (needsName(mode) ? v.name : v.path).focus();
}

function changeMode(v, mode, cx) {
  const source = v.source;
  if (!source || (mode === "existing" && (!source.ref.startsWith("refs/heads/") || source.occupied)) ||
      (mode === "track" && !source.ref.startsWith("refs/remotes/"))) return pick(v, mode, cx);
  applySource(v, mode, source); cx.notify();
}

function filter(v, cx) {
  const p = v.picker;
  if (!p) return;
  const q = v.search.value().toLowerCase();
  p.sha = acceptsSHA(p.mode) && /^[a-f0-9]{4,64}$/.test(q) ? { sha: q } : null;
  p.visible = q ? p.items.filter(it => it.label.toLowerCase().includes(q)) : p.items;
  v.scroll.scroll_to_item(0, "top"); v.error = null; cx.notify();
}

function pick(v, mode, cx) {
  const p = v.picker = { mode, items: [], loading: true };
  v.search.set_value(""); v.search.focus(); filter(v, cx);
  cx.spawn(async cx => {
    try {
      const refs = await creationRefs(v.ctx, mode);
      if (v.closed || p !== v.picker) return;
      p.items = refs; filter(v, cx);
    } catch (e) { p.error = e.message; }
    p.loading = false;
    if (!v.closed && p === v.picker) cx.notify();
  });
}

function select(v, item, cx) {
  if (v.closed || v.busy || !v.picker) return;
  const mode = v.picker.mode;
  v.busy = "Resolving commit…"; v.error = null; cx.notify();
  cx.spawn(async cx => {
    try {
      const source = await resolveSource(v.ctx, item);
      if (v.closed) return;
      if (mode === "existing" && source.occupied) throw new Error("This branch is already checked out. Choose another branch.");
      applySource(v, mode, source);
    } catch (e) { v.error = e.message; }
    v.busy = null;
    if (!v.closed) cx.notify();
  });
}

function toggleAgent(v, cx) {
  v.start = !v.start; cx.notify();
  if (!v.start || v.agents || v.loadingAgents) return;
  v.loadingAgents = true; v.agentError = null;
  cx.spawn(async cx => {
    try {
      v.agents = (await knownAgents({ on: v.ctx.on })).filter(a => a.installed);
      v.agent = v.agents[0];
      if (!v.agent) v.agentError = "No installed agents on this machine.";
    } catch (e) { v.agentError = e.message; }
    v.loadingAgents = false;
    if (!v.closed) cx.notify();
  });
}

function ready(v) {
  return !v.busy && !!v.source && !!v.path.value() && (!needsName(v.mode) || !!v.name.value()) && (!v.start || !!v.agent);
}

function submit(v, cx) {
  if (v.closed || v.picker || !ready(v)) return;
  const request = { mode: v.mode, source: v.source, name: v.name.value(), path: v.path.value(), userHome: v.defaults?.userHome };
  const argv = v.start ? v.agent.run : undefined;
  v.error = null; v.busy = v.created ? "Opening…" : "Creating worktree…"; cx.notify();
  cx.spawn(async cx => {
    try {
      if (!v.created) {
        v.created = await createWorktree(v.ctx, request);
        setShared("git-tree.treesChanged", { ...v.ctx, seq: Date.now() });
        if (v.releaseRequest != null) setShared("git-tree.releaseCreated", {
          ...v.ctx, request: v.releaseRequest, ref: `refs/heads/${request.name}`, hash: request.source.hash,
        });
      }
      if (v.open) await openSpace(v.ctx, v.created, argv);
      notify({ title: "Worktree created", body: v.created, level: "success" });
      if (!v.closed) closeOverlay(v.overlay);
    } catch (e) {
      v.busy = null;
      v.error = v.created ? `Worktree created. Opening in Herdr failed: ${e.message}` : e.message;
      if (v.closed) notify({ title: v.error, level: "error" });
      else cx.notify();
    }
  });
}

const stop = (_, cx) => cx.stop_propagation();
const line = () => h_flex().flex_none().items_center().gap(8);
const text = (s, color) => div().min_w(0).truncate().text_color(color).child(s);
const field = (t, input, enabled) => div().flex_none().min_w(0).px(9).py(6).rounded(6).bg(t.raised).border_1().border_color(t.input)
  .child(Input.new(input).w_full().h(21).disabled(!enabled).text_color(t.foreground));

function button(t, id, label, enabled, action, active = false) {
  return div().id(`tree-create-${id}`).min_w(0).rounded(6).px(10).py(6).border_1().border_color(active && enabled ? t.accent : t.border)
    .on_mouse_down("left", stop).when(enabled, el => el.cursor_pointer().hover(s => s.bg(t.hover)).on_click((_, cx) => action(cx)))
    .child(text(label, !enabled ? t.dim : active ? t.accent : t.foreground));
}

function picker(v, t) {
  const p = v.picker, items = p.visible, id = "tree-create-refs";
  return v_flex().flex_1().min_h(0).p(16).gap(10)
    .child(line().child(field(t, v.search, !v.busy).flex_1())
      .when(acceptsSHA(p.mode), el => el.child(button(t, "sha", "Use SHA", !!p.sha && !v.busy, cx => select(v, p.sha, cx), true))))
    .when(!!p.error, el => el.child(text(p.error, t.ansi1)))
    .when(p.loading || !items.length, el => el.child(text(p.loading ? "Loading refs…" : "No matching refs", t.muted)))
    .when(items.length > 0, el => el.child(div().relative().flex_1().min_h(0)
      .child(v_virtual_list(id, items.length, 32, i => String(i), range => items.slice(range.start, range.end).map(item =>
        line().h(32).px(8).rounded(5).cursor_pointer().hover(s => s.bg(t.hover)).child(text(item.label, t.foreground).flex_1())
          .when(item.occupied, row => row.child(text("Checked out", t.muted)))))
        .track_scroll(v.scroll).size_full().on_item_click((key, cx) => {
          if (v.picker === p && p.visible === items) select(v, items[Number(key)], cx);
        }))
      .child(Scrollbar.vertical(id).viewport_from_layout().absolute().inset_0())));
}

function form(v, t) {
  const editable = !v.busy && !v.created, source = v.source;
  const label = source?.ref.replace(/^refs\/(heads|remotes|tags)\//, (_, kind) => ({ heads: "Local", remotes: "Remote", tags: "Tag" })[kind] + " · ");
  return v_flex().id("tree-create-fields").flex_1().min_h(0).overflow_y_scrollbar().p(16).gap(9)
    .when(v.releaseRequest == null, el => el
      .child(line().children(Object.keys(modes).map(mode => button(t, mode, modes[mode], editable, cx => changeMode(v, mode, cx), mode === v.mode))))
      .child(text(v.mode === "existing" ? "Local branch" : v.mode === "track" ? "Remote branch" : "Create from", t.muted))
      .child(line().id("tree-create-source").h(34).px(9).rounded(6).border_1().border_color(t.input)
        .when(editable, el => el.cursor_pointer().hover(s => s.bg(t.hover)).on_click((_, cx) => pick(v, v.mode, cx)))
        .child(text(source ? label || "Commit" : "Choose a source…", t.foreground).flex_1())
        .when(!!source, el => el.tooltip(source.hash).child(text(source.hash.slice(0, 12), t.ansi2)))
        .child(text("⌄", t.muted))))
    .when(v.releaseRequest != null, el => el.child(text("Release starting commit", t.muted))
      .child(text(source?.hash ?? "—", t.ansi2)))
    .when(needsName(v.mode), el => el.child(text("New branch name", t.muted)).child(field(t, v.name, editable)))
    .child(text("Worktree path", t.muted))
    .child(line().child(field(t, v.path, editable).flex_1())
      .when(!!v.suggestion && v.path.value() !== v.suggestion, row => row.child(button(t, "reset", "Use Default", editable, cx => {
        v.path.set_value(v.suggestion); v.error = null; cx.notify();
      }))))
    .child(line().child(button(t, "open", `${v.open ? "✓" : "○"}  Open in Herdr Space`, editable, cx => {
      v.open = !v.open; if (!v.open) v.start = false; cx.notify();
    }, v.open)).child(button(t, "start", `${v.start ? "✓" : "○"}  Start AI Agent`, editable && v.open, cx => toggleAgent(v, cx), v.start)))
    .when(!!v.start, el => el.when(v.loadingAgents || !!v.agentError, box => box.child(text(v.agentError || "Finding agents…", v.agentError ? t.ansi1 : t.muted)))
      .when(!!v.agents?.length, box => box.child(h_flex().flex_none().flex_wrap().gap(6).children(v.agents.map(a =>
        button(t, `agent-${a.key}`, a.name, editable, cx => { v.agent = a; cx.notify(); }, a === v.agent))))))
    .when(!!v.error, el => el.child(div().flex_none().text_color(t.ansi1).child(v.error)));
}

export function renderCreate(v) {
  const t = theme(), p = v.picker;
  const close = cx => {
    if (!p) return closeOverlay(v.overlay);
    v.picker = null; v.error = null; v.handle.focus(); cx.notify();
  };
  const hint = p ? (acceptsSHA(p.mode) ? "Select a ref or enter a unique commit SHA." : "Select a branch.") :
    v.created ? "Worktree created." : "The destination folder must not exist.";
  return v_flex().id("tree-create").size_full().min_h(0).bg(t.background).text_color(t.foreground).text_size(12)
    .track_focus(v.handle).on_key_down((e, cx) => {
      if (e.key === "escape" && !v.busy) { cx.stop_propagation(); close(cx); }
    })
    .child(line().h(44).px(14).bg(t.chrome).border_b(1).border_color(t.border)
      .child(div().font_semibold().text_size(14).child(p ? `Choose Source · ${modes[p.mode]}` : v.releaseRequest != null ? "New Release Worktree" : "New Worktree"))
      .child(text(v.ctx.root, t.muted).flex_1()).child(button(t, "close", p ? "Back" : "×", !v.busy, close)))
    .child(v_flex().flex_1().min_h(0).on_mouse_down("left", stop)
      .child(p ? picker(v, t) : form(v, t))
      .child(line().h(52).px(14).border_t(1).border_color(t.border)
        .child(text(v.busy || (p && v.error) || hint, p && v.error ? t.ansi1 : t.muted).flex_1())
        .when(!p, el => el.child(button(t, "cancel", v.created ? "Close" : "Cancel", !v.busy, close))
          .child(button(t, "submit", v.created ? "Retry Open" : "Create Worktree", ready(v), cx => submit(v, cx), true)))));
}
