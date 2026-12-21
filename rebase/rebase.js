// Interactive rebase, in a window. Git Tree opens itself as a window with props
// { rebase: true, root, on, base, short, subject, branch } and hands init, render and close here.
// It lists the commits after `base` up to HEAD, newest first, each with an action: pick, reword,
// squash or drop. A row drags to a new place, as branches drag in the graph: past a few pixels it
// follows the pointer, a line marks where it lands, and the list scrolls at its edges.
// Start writes git's todo list in the order shown and runs `git rebase -i` without an editor.

import { div } from "gpui-kit";
import { v_flex, h_flex, Scrollbar, Popup, TextareaState, Textarea, ScrollHandle } from "gpui-base";
import { props, closeOverlay, openOverlay, exec, notify, theme, settings } from "herdr";
import { DEL } from "../diff/diff.js";

const READ = ["--no-optional-locks", "-c", "core.fsmonitor=false", "-c", "color.ui=never"];
const SEP = "\x1f";
// Drag auto-scroll: the band at each edge of the list, and how often it scrolls (as in the graph).
const EDGE = 28, EDGE_TICK = 70;

const ACTIONS = [
  { id: "pick", label: "Pick", hint: "Use the commit", color: "foreground" },
  { id: "reword", label: "Reword", hint: "Use the commit, edit its message", color: "ansi4" },
  { id: "squash", label: "Squash", hint: "Meld into the commit below", color: "ansi3" },
  { id: "drop", label: "Drop", hint: "Remove the commit", color: DEL },
];
const action = (id) => ACTIONS.find(a => a.id === id);
// An action's color: a theme color name, or a fixed hex color.
const tint = (t, c) => c.startsWith("#") ? c : t[c];

/** Opens the interactive rebase of `branch` onto commit `r`: the commits after it are rewritten. */
export function openRebase(root, on, r, branch) {
  openOverlay({
    mod: "git-tree", kind: "window", key: `git-tree-rebase:${root}`, width: 760, height: 540,
    props: { rebase: true, root, on, base: r.hash, short: r.short, subject: r.subject, branch },
  });
}

export function initRebase(v, cx) {
  v.commits = []; v.order = []; v.note = "Loading commits…"; v.blocked = null; v.menu = null; v.busy = false; v.confirm = false; v.drag = null; v.done = null;
  // Each row's height by hash, from layout: a reworded row is taller, so hit-testing can't assume one height.
  v.heights = new Map(); v.scroll = ScrollHandle.new();
  v.messages = new Map();
  v.handle = cx.focus_handle();
  v.handle.focus();
  load(v, cx);
}

// The commits after the base, newest first, each starting as pick. Rerun after a rebase: the base stays, HEAD moved.
function load(v, cx) {
  const p = props();
  cx.spawn(async (cx) => {
    try {
      const git = (args) => exec("git", [...READ, ...args], { cwd: p.root, on: p.on, timeout: 30000 });
      const [log, upstream] = await Promise.all([
        git(["log", "-z", `--format=%H${SEP}%h${SEP}%an${SEP}%ar${SEP}%P${SEP}%B`, `${p.base}..HEAD`]),
        git(["rev-parse", "--verify", "--quiet", "@{upstream}"]),
      ]);
      if (log.code !== 0) { v.note = (log.stderr || log.stdout).trim() || "Cannot read the commits"; return; }
      v.commits = log.stdout.split("\0").filter(Boolean).map((rec) => {
        const [hash, short, author, when, parents, ...body] = rec.replace(/^\n/, "").split(SEP);
        const message = body.join(SEP).trimEnd();
        return { hash, short, author, when, merge: parents.split(" ").length > 1, message, subject: message.split("\n")[0], action: "pick" };
      });
      // A rebase replays a straight line of commits: git would drop merges and flatten their branches.
      v.blocked = v.commits.some(c => c.merge) ? "These commits include a merge. Interactive rebase here only rewrites a straight line of commits."
        : !v.commits.length ? "No commits after this one on the current branch." : null;
      // Rewriting commits the upstream already has means a force push afterwards.
      const oldest = v.commits[v.commits.length - 1];
      v.pushed = false;
      if (oldest && upstream.code === 0) {
        const r = await git(["merge-base", "--is-ancestor", oldest.hash, upstream.stdout.trim()]);
        v.pushed = r.code === 0;
      }
      // Rows are drawn in this order however they're rearranged, so each keeps its element and slides.
      v.order = v.commits.map(c => c.hash);
      v.note = null;
    } catch (e) { v.note = String(e?.message ?? e); }
    finally { cx.notify(); }
  });
}

export async function closeRebase(v) {
  v.drag?.scroller?.cancel();
  for (const s of v.messages.values()) s.release();
  v.messages.clear();
  v.scroll.release();
}

// Why Start can't run yet, or null. Commits are newest first; git's todo is oldest first.
function problem(v) {
  if (v.blocked) return v.blocked;
  let kept = false;
  for (const c of [...v.commits].reverse()) {
    if (c.action === "squash" && !kept) return `${c.short} can't be squashed: no kept commit below it.`;
    if (c.action === "reword" && !v.messages.get(c.hash)?.value().trim()) return `${c.short} needs a message.`;
    if (c.action !== "drop") kept = true;
  }
  return null;
}

function setAction(v, c, id, cx) {
  c.action = id; v.menu = null; v.confirm = false; v.done = null;
  if (id === "reword" && !v.messages.has(c.hash)) {
    const s = TextareaState.new({ value: c.message, rows: 4 });
    s.set_auto_grow(2, 10);
    s.on("change", (_e, cx) => cx.notify());
    v.messages.set(c.hash, s);
  }
  if (id === "reword") v.messages.get(c.hash).focus(); else v.handle.focus();
  cx.notify();
}

function start(v, cx) {
  const p = props();
  if (v.busy || problem(v)) return;
  const drops = v.commits.filter(c => c.action === "drop").length;
  if (drops && !v.confirm) { v.confirm = true; cx.notify(); return; }
  v.busy = true; cx.notify();
  const run = (cmd, args, extra = {}) => exec(cmd, args, { cwd: p.root, on: p.on, timeout: 60000, ...extra });
  cx.spawn(async (cx) => {
    let dir = null;
    try {
      const reword = v.commits.filter(c => c.action === "reword");
      // New messages go to files on the repo's machine; an `exec` line amends each commit once it's picked.
      if (reword.length) {
        const d = await run("mktemp", ["-d"]);
        if (d.code !== 0) throw new Error(d.stderr.trim() || "mktemp failed");
        dir = d.stdout.trim();
        for (const c of reword) {
          const w = await run("env", [`GT_MSG=${v.messages.get(c.hash).value().trim()}`, "sh", "-c", 'printf "%s\\n" "$GT_MSG" > "$1"', "-", `${dir}/${c.hash}`]);
          if (w.code !== 0) throw new Error(w.stderr.trim() || "Cannot write the new message");
        }
      }
      const todo = [...v.commits].reverse().flatMap(c =>
        c.action === "reword" ? [`pick ${c.hash}`, `exec git commit --amend --allow-empty --quiet -F '${dir}/${c.hash}'`] : [`${c.action} ${c.hash}`]);
      // The sequence editor writes the todo; GIT_EDITOR=true keeps the messages git prepares for squashes.
      const r = await run("env", [`GT_TODO=${todo.join("\n")}`, `GIT_SEQUENCE_EDITOR=sh -c 'printf "%s\\n" "$GT_TODO" > "$1"' -`, "GIT_EDITOR=true",
        "git", "rebase", "-i", "--autostash", p.base], { timeout: 180000 });
      const out = (r.stderr || r.stdout).trim().split("\n").slice(-6).join("\n");
      if (r.code === 0) {
        // The window stays: it shows the result and the rewritten commits, ready for another pass.
        const n = v.commits.filter(c => c.action !== "drop").length;
        v.done = `Rebased ${p.branch}: ${n} commit${n === 1 ? "" : "s"} after ${p.short}.${v.pushed ? " Some were already pushed: Push offers a force push (--force-with-lease)." : ""}`;
        for (const s of v.messages.values()) s.release();
        v.messages.clear(); v.heights.clear(); v.menu = null;
        v.note = "Loading commits…"; load(v, cx);
      } else {
        // Stopped on a conflict: the banner in Git Tree continues or aborts it; the message files are still needed.
        const conflict = /conflict/i.test(out);
        if (conflict) dir = null;
        notify({ title: conflict ? "Rebase stopped on conflicts" : "Rebase failed", level: conflict ? "warning" : "error", timeout: 15000,
          body: conflict ? `${out}\n\nResolve them, then Continue or Abort in Git Tree.` : out });
        if (conflict) closeOverlay(p.overlay);
      }
    } catch (e) {
      notify({ title: "Rebase failed", body: String(e?.message ?? e), level: "error", timeout: 10000 });
    } finally {
      if (dir) await run("rm", ["-rf", dir]).catch(() => null);
      v.busy = false; v.confirm = false; cx.notify();
    }
  });
}

// Drag to reorder. A long press, or moving 5px with the button down, lifts the row: a copy follows the
// pointer and the rows reorder live underneath it, each sliding to its new place. Esc or a release
// outside the window puts them back.
const LIFT_MS = 250, SLIDE = { duration: 170, easing: "ease-out" };

const zoom = () => settings().zoom ?? 1;
const rowHeight = (v, c) => v.heights.get(c.hash) ?? 38;

// Each row's top in the current order, and the list's total height.
function layout(v) {
  const tops = new Map();
  let y = 0;
  for (const c of v.commits) { tops.set(c.hash, y); y += rowHeight(v, c); }
  return { tops, total: y };
}

// Controls in the row (the action menu, the message box) stop their own presses.
function press(v, c, e, cx) {
  if (v.busy || e.click_count > 1 || v.commits.length < 2) return;
  const d = { hash: c.hash, x0: e.position.x, y0: e.position.y, grab: (e.local_position?.y ?? 0) / zoom(), y: null, lifted: false };
  v.drag = d; v.menu = null;
  d.timer = cx.timer.after(LIFT_MS, cx => { if (v.drag === d && !d.lifted) { lift(v, d); cx.notify(); } });
  cx.notify();
}

function lift(v, d) {
  d.lifted = true; d.timer?.cancel(); d.timer = null;
  d.orig = v.commits.slice();
  // Lifted by holding still: the copy starts exactly over the row.
  if (d.y == null) d.y = (layout(v).tops.get(d.hash) ?? 0) - (v.scroll.offset().y ?? 0) + d.grab;
}

// Puts the dragged commit where its copy's middle is, among the other rows.
function reorder(v, d) {
  const from = v.commits.findIndex(c => c.hash === d.hash);
  if (from < 0) return;
  const dragged = v.commits[from];
  const middle = d.y + (v.scroll.offset().y ?? 0) - d.grab + rowHeight(v, dragged) / 2;
  let y = 0, to = 0;
  for (const c of v.commits) {
    if (c === dragged) continue;
    const h = rowHeight(v, c);
    if (middle > y + h / 2) to++;
    y += h;
  }
  if (to === from) return;
  v.commits.splice(from, 1);
  v.commits.splice(to, 0, dragged);
  v.confirm = false; v.done = null;
}

// -1 above, +1 below, 0 inside; with how deep into the edge band the pointer is (0..1).
function edge(v) {
  const d = v.drag, height = v.scroll.viewport_size().height;
  if (!d?.lifted || !height) return 0;
  if (d.y < EDGE) return -Math.min(1, (EDGE - d.y) / EDGE);
  if (d.y > height - EDGE) return Math.min(1, (d.y - (height - EDGE)) / EDGE);
  return 0;
}

function dragMove(v, e, cx) {
  const d = v.drag;
  if (!d) return;
  if (e.pressed_button !== "left") { cancelDrag(v); cx.notify(); return; } // Released outside the window.
  d.y = e.local_position.y / zoom();
  if (!d.lifted) {
    if (Math.hypot(e.position.x - d.x0, e.position.y - d.y0) < 5 * zoom()) return;
    lift(v, d);
  }
  reorder(v, d);
  // Near the top or bottom edge, keep scrolling while the pointer stays there.
  if (edge(v) && !d.scroller) d.scroller = cx.timer.every(EDGE_TICK, cx => edgeScroll(v, cx));
  cx.notify();
}

// Reveals the rows just past the visible ones: deeper into the band moves more rows per tick.
function edgeScroll(v, cx) {
  const d = v.drag, dir = edge(v);
  if (!d?.lifted || !dir) { d?.scroller?.cancel(); if (d) d.scroller = null; return; }
  const off = v.scroll.offset().y ?? 0, height = v.scroll.viewport_size().height, step = Math.max(1, Math.round(Math.abs(dir) * 3));
  const { tops } = layout(v);
  const shown = v.commits.filter(c => tops.get(c.hash) + rowHeight(v, c) > off && tops.get(c.hash) < off + height);
  if (!shown.length) return;
  const at = v.commits.indexOf(dir < 0 ? shown[0] : shown[shown.length - 1]);
  const target = v.commits[Math.max(0, Math.min(v.commits.length - 1, at + (dir < 0 ? -step : step)))];
  // scroll_to_item counts the list's children: the spacer first, then the rows as last drawn.
  v.scroll.scroll_to_item((v.drawn ?? []).indexOf(target.hash) + 1);
  // The rows moved under a still pointer: re-aim once the scroll has landed.
  cx.timer.after(EDGE_TICK / 2, cx => { if (v.drag === d) { reorder(v, d); cx.notify(); } });
}

function endDrag(v) { v.drag?.timer?.cancel(); v.drag?.scroller?.cancel(); v.drag = null; }

function cancelDrag(v) {
  if (v.drag?.orig) v.commits = v.drag.orig;
  endDrag(v);
}

function actionPicker(v, c, i, t) {
  const a = action(c.action), open = v.menu === c.hash, id = c.short;
  const trigger = h_flex().id(`gr-act-${id}`).w(96).h(24).px(8).gap(6).flex_none().items_center().justify_between().rounded(6)
    .border_1().border_color(open ? t.accent : t.border).bg(t.surface).text_size(11.5).cursor_pointer().hover(s => s.bg(t.hover))
    // A press on the menu opens it; it never starts a row drag.
    .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
    .on_click((_e, cx) => { v.menu = open ? null : c.hash; cx.notify(); })
    .child(div().text_color(tint(t, a.color)).child(a.label))
    .child(div().text_color(t.dim).text_size(9).child("▾"));
  return Popup.new(`gr-pop-${id}`, trigger).anchor("top_left")
    .when(open, el => el.content(v_flex().id(`gr-opts-${id}`).w(250).p(4).mt(26).rounded(8).bg(t.popover).border_1().border_color(t.border).shadow_md()
      .on_mouse_down_out((_e, cx) => { if (v.menu === c.hash) { v.menu = null; cx.notify(); } })
      .children(ACTIONS.map(o => {
        const off = o.id === "squash" && i === v.commits.length - 1;
        return v_flex().id(`gr-opt-${id}-${o.id}`).px(8).py(5).rounded(6)
          .when(o.id === c.action, e => e.bg(t.selected))
          .when(!off, e => e.cursor_pointer().hover(s => s.bg(t.hover)).on_click((_e, cx) => setAction(v, c, o.id, cx)))
          .child(div().text_size(12).text_color(off ? t.dim : tint(t, o.color)).child(o.label))
          .child(div().text_size(10.5).text_color(t.dim).child(off ? "The oldest commit has nothing below it" : o.hint));
      }))));
}

// Rows are drawn in load order, each placed at its slot in the current order, so a reorder only moves
// their `top` and the transition slides them there. The lifted row follows the pointer instead.
function commitRow(v, c, i, top, t) {
  const dropped = c.action === "drop", reword = c.action === "reword" ? v.messages.get(c.hash) : null;
  const d = v.drag, held = d?.hash === c.hash, lifted = held && d.lifted;
  const y = lifted ? d.y + (v.scroll.offset().y ?? 0) - d.grab : top;
  return v_flex().id(`gr-row-${c.hash}`).absolute().left(0).right(0).top(y).px(12).py(6).gap(6).border_b(1).border_color(t.border).bg(t.background)
    .when(!lifted, e => e.transition("top", SLIDE))
    .when(c.action === "squash", e => e.bg(t.ansi3 + "12")).when(dropped, e => e.bg(DEL + "10"))
    // Held long enough, or moved: the row is picked up, raised above the others.
    .when(lifted, e => e.bg(t.raised).border_1().border_color(t.accent).rounded(6).shadow_lg().cursor_grabbing())
    .when(!v.busy && !lifted, e => e.cursor_grab())
    .on_mouse_down("left", (e, cx) => press(v, c, e, cx))
    .on_size_change((s, cx) => { const h = s.height / zoom(); if (v.heights.get(c.hash) !== h) { v.heights.set(c.hash, h); cx.notify(); } })
    .child(h_flex().gap(10).items_center()
      .child(actionPicker(v, c, i, t))
      .child(div().flex_none().w(62).font_family(settings().font_family ?? "JetBrains Mono").text_size(11).text_color(t.dim).child(c.short))
      .child(div().flex_1().min_w(0).truncate().text_size(12.5)
        .text_color(dropped ? t.dim : t.foreground).when(dropped, e => e.line_through())
        .child(reword ? reword.value().split("\n")[0] : c.subject))
      .child(div().flex_none().text_size(11).text_color(t.dim).child(`${c.author} · ${c.when}`)))
    .when(Boolean(reword), e => e.child(div().ml(106).rounded(6).border_1().border_color(t.accent).px(8).py(5)
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .child(Textarea.new(reword).w_full().font_family(settings().font_family ?? "JetBrains Mono").text_size(12).text_color(t.foreground))));
}

export function renderRebase(v, _cx) {
  const t = theme(), p = props() ?? {}, why = v.note ? null : problem(v), drops = v.commits.filter(c => c.action === "drop").length;
  const button = (id, label, primary, enabled, act) => div().id(id).px(12).py(5).rounded(6).text_size(12)
    .when(primary, e => e.bg(enabled ? (v.confirm ? DEL : t.solid) : t.raised).text_color(enabled ? t.solid_foreground : t.dim))
    .when(!primary, e => e.border_1().border_color(t.border).text_color(t.foreground))
    .when(enabled, e => e.cursor_pointer().hover(s => s.opacity(0.85)).on_click((_e, cx) => act(cx)))
    .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
    .child(label);
  return v_flex().id("git-tree-rebase").track_focus(v.handle).size_full().min_h(0).bg(t.background).text_color(t.foreground).text_size(12)
    .on_key_down((e, cx) => {
      if (e.key !== "escape" || v.busy) return;
      if (v.drag) cancelDrag(v); else if (v.menu) v.menu = null; else closeOverlay(p.overlay);
      cx.notify(); cx.stop_propagation();
    })
    // The title bar: a press anywhere else in it drags the window.
    .child(h_flex().h(38).flex_none().px(12).gap(8).items_center().border_b(1).border_color(t.border).bg(t.chrome)
      .child(div().flex_none().font_semibold().child("Interactive Rebase"))
      .child(div().flex_1().min_w(0).truncate().text_color(t.muted).child(`${p.branch} onto ${p.short} · ${p.subject ?? ""}`))
      .child(div().id("git-tree-rebase-close").flex_none().px(7).py(2).rounded(5).text_color(t.muted).cursor_pointer().hover(s => s.bg(t.hover))
        .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
        .on_click(() => closeOverlay(p.overlay)).child("×")))
    .when(Boolean(v.done), e => e.child(div().flex_none().px(12).py(7).border_b(1).border_color(t.border).bg(t.done + "1f").text_size(11.5).text_color(t.done)
      .child(`✓ ${v.done}`)))
    .child(div().flex_none().px(12).py(7).border_b(1).border_color(t.border).text_size(11).text_color(t.dim)
      .child(v.note ?? `${v.commits.length} commit${v.commits.length === 1 ? "" : "s"} after ${p.short}, newest first. Hold a row, or drag it, to move it; squash melds a commit into the one below it.`))
    .child(div().flex_1().min_h(0).relative()
      // Choosing actions, editing messages and dragging rows must not drag the window.
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .when(Boolean(v.drag), e => e
        .on_window_mouse_move((e, cx) => dragMove(v, e, cx))
        .on_window_mouse_up("left", (_e, cx) => { endDrag(v); cx.notify(); }))
      .child(rowList(v, t))
      .child(Scrollbar.vertical("git-tree-rebase-list").absolute().inset_0()))
    .child(h_flex().h(48).flex_none().px(12).gap(8).items_center().border_t(1).border_color(t.border)
      .child(div().flex_1().min_w(0).truncate().text_size(11).text_color(why ? t.ansi3 : t.dim)
        .child(why ?? (v.pushed ? "Some of these commits are already pushed: you'll need to force push." : `Changes you haven't committed are stashed and restored.`)))
      .child(button("git-tree-rebase-cancel", v.done ? "Close" : "Cancel", false, !v.busy, () => closeOverlay(p.overlay)))
      .child(button("git-tree-rebase-start", v.busy ? "Rebasing…" : v.confirm ? `Click again: drop ${drops} commit${drops === 1 ? "" : "s"}` : "Start rebase",
        true, !v.busy && !v.note && !why, cx => start(v, cx))));
}

// A spacer as tall as every row, then the rows; the lifted one is drawn last so it stays on top.
function rowList(v, t) {
  const { tops, total } = layout(v), index = new Map(v.commits.map((c, i) => [c.hash, i]));
  const byHash = new Map(v.commits.map(c => [c.hash, c]));
  const held = v.drag?.lifted ? v.drag.hash : null;
  const order = v.order.filter(h => byHash.has(h));
  const rows = order.filter(h => h !== held).concat(held ? [held] : []);
  v.drawn = rows;
  return div().id("git-tree-rebase-list").size_full().relative().overflow_y_scroll().track_scroll(v.scroll)
    .child(div().w_full().h(total))
    .children(rows.map(h => commitRow(v, byHash.get(h), index.get(h), tops.get(h), t)));
}
