// Interactive rebase, in a window. Git Tree opens itself as a window with props
// { rebase: true, root, on, base, short, subject, branch } and hands init, render and close here.
// It lists the commits after `base` up to HEAD, newest first, each with an action: pick, reword,
// squash or drop. Start writes git's todo list and runs `git rebase -i` without an editor.

import { div } from "gpui-kit";
import { v_flex, h_flex, Scrollbar, Popup, TextareaState, Textarea } from "gpui-base";
import { props, closeOverlay, openOverlay, exec, notify, theme, settings } from "herdr";

const READ = ["--no-optional-locks", "-c", "core.fsmonitor=false", "-c", "color.ui=never"];
const SEP = "\x1f";

const ACTIONS = [
  { id: "pick", label: "Pick", hint: "Use the commit", color: "foreground" },
  { id: "reword", label: "Reword", hint: "Use the commit, edit its message", color: "ansi4" },
  { id: "squash", label: "Squash", hint: "Meld into the commit below", color: "ansi3" },
  { id: "drop", label: "Drop", hint: "Remove the commit", color: "ansi1" },
];
const action = (id) => ACTIONS.find(a => a.id === id);

/** Opens the interactive rebase of `branch` onto commit `r`: the commits after it are rewritten. */
export function openRebase(root, on, r, branch) {
  openOverlay({
    mod: "git-tree", kind: "window", key: `git-tree-rebase:${root}`, width: 760, height: 540,
    props: { rebase: true, root, on, base: r.hash, short: r.short, subject: r.subject, branch },
  });
}

export function initRebase(v, cx) {
  v.commits = []; v.note = "Loading commits…"; v.blocked = null; v.menu = null; v.busy = false; v.confirm = false;
  v.messages = new Map();
  v.handle = cx.focus_handle();
  v.handle.focus();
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
      if (v.commits.some(c => c.merge)) v.blocked = "These commits include a merge. Interactive rebase here only rewrites a straight line of commits.";
      else if (!v.commits.length) v.blocked = "No commits after this one on the current branch.";
      // Rewriting commits the upstream already has means a force push afterwards.
      const oldest = v.commits[v.commits.length - 1];
      if (oldest && upstream.code === 0) {
        const r = await git(["merge-base", "--is-ancestor", oldest.hash, upstream.stdout.trim()]);
        v.pushed = r.code === 0;
      }
      v.note = null;
    } catch (e) { v.note = String(e?.message ?? e); }
    finally { cx.notify(); }
  });
}

export async function closeRebase(v) {
  for (const s of v.messages.values()) s.release();
  v.messages.clear();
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
  c.action = id; v.menu = null; v.confirm = false;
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
        notify({ title: `Rebased ${p.branch}`, level: "success", timeout: v.pushed ? 8000 : 3000,
          body: v.pushed ? "Some of these commits were already pushed: push with --force-with-lease to replace them." : undefined });
        closeOverlay(p.overlay);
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

function actionPicker(v, c, i, t) {
  const a = action(c.action), open = v.menu === c.hash;
  const trigger = h_flex().id(`gr-act-${i}`).w(96).h(24).px(8).gap(6).flex_none().items_center().justify_between().rounded(6)
    .border_1().border_color(open ? t.accent : t.border).bg(t.surface).text_size(11.5).cursor_pointer().hover(s => s.bg(t.hover))
    .on_click((_e, cx) => { v.menu = open ? null : c.hash; cx.notify(); })
    .child(div().text_color(t[a.color]).child(a.label))
    .child(div().text_color(t.dim).text_size(9).child("▾"));
  return Popup.new(`gr-pop-${i}`, trigger).anchor("top_left")
    .when(open, el => el.content(v_flex().id(`gr-opts-${i}`).w(250).p(4).mt(26).rounded(8).bg(t.popover).border_1().border_color(t.border).shadow_md()
      .on_mouse_down_out((_e, cx) => { if (v.menu === c.hash) { v.menu = null; cx.notify(); } })
      .children(ACTIONS.map(o => {
        const off = o.id === "squash" && i === v.commits.length - 1;
        return v_flex().id(`gr-opt-${i}-${o.id}`).px(8).py(5).rounded(6)
          .when(o.id === c.action, e => e.bg(t.selected))
          .when(!off, e => e.cursor_pointer().hover(s => s.bg(t.hover)).on_click((_e, cx) => setAction(v, c, o.id, cx)))
          .child(div().text_size(12).text_color(off ? t.dim : t[o.color]).child(o.label))
          .child(div().text_size(10.5).text_color(t.dim).child(off ? "The oldest commit has nothing below it" : o.hint));
      }))));
}

function commitRow(v, c, i, t) {
  const dropped = c.action === "drop", reword = c.action === "reword" ? v.messages.get(c.hash) : null;
  return v_flex().flex_none().px(12).py(6).gap(6).border_b(1).border_color(t.border)
    .when(c.action === "squash", e => e.bg(t.ansi3 + "12")).when(dropped, e => e.bg(t.ansi1 + "10"))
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
    .when(primary, e => e.bg(enabled ? (v.confirm ? t.ansi1 : t.solid) : t.raised).text_color(enabled ? t.solid_foreground : t.dim))
    .when(!primary, e => e.border_1().border_color(t.border).text_color(t.foreground))
    .when(enabled, e => e.cursor_pointer().hover(s => s.opacity(0.85)).on_click((_e, cx) => act(cx)))
    .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
    .child(label);
  return v_flex().id("git-tree-rebase").track_focus(v.handle).size_full().min_h(0).bg(t.background).text_color(t.foreground).text_size(12)
    .on_key_down((e, cx) => {
      if (e.key !== "escape" || v.busy) return;
      if (v.menu) { v.menu = null; cx.notify(); } else closeOverlay(p.overlay);
      cx.stop_propagation();
    })
    // The title bar: a press anywhere else in it drags the window.
    .child(h_flex().h(38).flex_none().px(12).gap(8).items_center().border_b(1).border_color(t.border).bg(t.chrome)
      .child(div().flex_none().font_semibold().child("Interactive Rebase"))
      .child(div().flex_1().min_w(0).truncate().text_color(t.muted).child(`${p.branch} onto ${p.short} · ${p.subject ?? ""}`))
      .child(div().id("git-tree-rebase-close").flex_none().px(7).py(2).rounded(5).text_color(t.muted).cursor_pointer().hover(s => s.bg(t.hover))
        .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
        .on_click(() => closeOverlay(p.overlay)).child("×")))
    .child(div().flex_none().px(12).py(7).border_b(1).border_color(t.border).text_size(11).text_color(t.dim)
      .child(v.note ?? `${v.commits.length} commit${v.commits.length === 1 ? "" : "s"} after ${p.short}, newest first. Squash melds a commit into the one below it.`))
    .child(div().flex_1().min_h(0).relative()
      // Choosing actions and editing messages must not drag the window.
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .child(div().id("git-tree-rebase-list").size_full().overflow_y_scroll()
        .child(v_flex().children(v.commits.map((c, i) => commitRow(v, c, i, t)))))
      .child(Scrollbar.vertical("git-tree-rebase-list").absolute().inset_0()))
    .child(h_flex().h(48).flex_none().px(12).gap(8).items_center().border_t(1).border_color(t.border)
      .child(div().flex_1().min_w(0).truncate().text_size(11).text_color(why ? t.ansi3 : t.dim)
        .child(why ?? (v.pushed ? "Some of these commits are already pushed: you'll need to force push." : `Changes you haven't committed are stashed and restored.`)))
      .child(button("git-tree-rebase-cancel", "Cancel", false, !v.busy, () => closeOverlay(p.overlay)))
      .child(button("git-tree-rebase-start", v.busy ? "Rebasing…" : v.confirm ? `Click again: drop ${drops} commit${drops === 1 ? "" : "s"}` : "Start rebase",
        true, !v.busy && !v.note && !why, cx => start(v, cx))));
}
