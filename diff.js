// One file's diff in a commit or a worktree's uncommitted changes, in a window. Git Tree opens itself as a
// window with props { diff: true, root, on, hash, short, subject, path, work?, untracked? } and hands init and render here.
// The window is dragged by its title bar; Esc or × closes it.

import { div } from "gpui-kit";
import { v_flex, h_flex, Scrollbar, v_virtual_list } from "gpui-base";
import { props, closeOverlay, openOverlay, exec, theme, settings } from "herdr";

const READ = ["--no-optional-locks", "-c", "core.fsmonitor=false", "-c", "color.ui=never"];
// A diff longer than this is cut: a window is for reading, not for a generated lockfile.
const MAX_LINES = 5000, MAX_LINE = 2000;
// Diff colors (GitHub's): fixed, so added and removed lines stand out on any theme.
export const ADD = "#3fb950", DEL = "#f85149";

// Text draws a tab as nothing: pad each to the next 4-column stop.
const untab = (s) => s.replace(/[^\t]*\t/g, (m) => m.slice(0, -1).padEnd((m.length - 1) - (m.length - 1) % 4 + 4));

// Numbers each diff line once, so a frame only draws the rows on screen.
function diffRows(lines) {
  let old = 0, next = 0;
  return lines.map((line) => {
    const m = /^@@ -(\d+)(?:,\d+)? \+(\d+)/.exec(line);
    if (m) { old = +m[1]; next = +m[2]; return { kind: "@", text: line }; }
    const kind = line[0], text = untab(line.slice(1)) || " ";
    if (kind === "-") return { kind, old: old++, text };
    if (kind === "+") return { kind, next: next++, text };
    if (kind === " ") return { kind, old: old++, next: next++, text };
    return { kind: "", text: line };
  });
}

/** Opens the diff of `file` ({ path, untracked? }) in commit `r` (or WIP row, diffed in `root` against HEAD) as a window; one window, each file replaces the last. */
export function openDiff(root, on, r, file) {
  if (!r || !file) return;
  openOverlay({
    mod: "git-tree", kind: "window", key: "git-tree-diff", width: 820, height: 560,
    props: { diff: true, root, on, hash: r.hash, short: r.short, subject: r.subject, path: file.path, work: Boolean(r.work), untracked: Boolean(file.untracked) },
  });
}

export function initDiff(v, cx) {
  v.rows = []; v.longest = 0; v.note = "Loading diff…";
  v.handle = cx.focus_handle();
  v.handle.focus();
  const p = props();
  cx.spawn(async (cx) => {
    try {
      // Against the first parent, as the file list counted it; a root commit shows the file as added.
      // Uncommitted: the worktree against HEAD; an untracked file against nothing (exit 1 means "differs").
      const args = !p.work ? ["show", "--no-ext-diff", "--no-textconv", "--no-color", "--no-renames", "--diff-merges=first-parent", "--format=", p.hash, "--", p.path]
        : p.untracked ? ["diff", "--no-ext-diff", "--no-textconv", "--no-color", "--no-index", "--", "/dev/null", p.path]
        : ["diff", "--no-ext-diff", "--no-textconv", "--no-color", "--no-renames", "HEAD", "--", p.path];
      const r = await exec("git", [...READ, ...args], { cwd: p.root, on: p.on, timeout: 30000 });
      if (r.code !== 0 && !(p.work && p.untracked && r.code === 1)) { v.note = (r.stderr || r.stdout).trim() || "Cannot read this diff"; return; }
      const all = r.stdout.replace(/\n$/, "").split("\n"), first = all.findIndex(l => l.startsWith("@@"));
      if (first < 0) { v.note = /^Binary files/m.test(r.stdout) ? "Binary file · no text diff" : "No text changes"; return; }
      const lines = all.slice(first, first + MAX_LINES).map(l => l.length > MAX_LINE ? l.slice(0, MAX_LINE) + "… (line cut)" : l);
      v.rows = diffRows(lines);
      v.longest = v.rows.reduce((n, r) => Math.max(n, r.text.length), 0);
      v.gutter = String(v.rows.reduce((n, r) => Math.max(n, r.old ?? 0, r.next ?? 0), 0)).length;
      v.note = all.length - first > MAX_LINES ? `Showing the first ${MAX_LINES} lines` : null;
    } catch (e) { v.note = String(e?.message ?? e); }
    finally { cx.notify(); }
  });
}

function row(v, r, t, size) {
  const h = Math.ceil(size * 1.7), cw = size * 0.62, gw = Math.ceil(v.gutter * cw) + 8;
  if (r.kind === "@") return div().w_full().h(h).flex_none().px(10).flex().items_center().bg(t.raised).text_color(t.dim).truncate().child(r.text);
  return h_flex().w_full().h(h).flex_none().items_center()
    .when(r.kind === "+", e => e.bg(ADD + "42")).when(r.kind === "-", e => e.bg(DEL + "42"))
    .child(div().w(gw).flex_none().px(4).text_right().text_color(t.dim).child(r.old == null ? "" : String(r.old)))
    .child(div().w(gw).flex_none().px(4).text_right().text_color(t.dim).child(r.next == null ? "" : String(r.next)))
    .child(div().w(16).flex_none().text_center().font_weight(700).text_color(r.kind === "+" ? ADD : r.kind === "-" ? DEL : t.dim).child(r.kind.trim()))
    .child(div().flex_1().whitespace_nowrap().child(r.text));
}

export function renderDiff(v, _cx) {
  const t = theme(), p = props() ?? {}, size = Math.max(11, (settings().font_size ?? 13) - 1), font = settings().font_family ?? "JetBrains Mono";
  const slash = p.path?.lastIndexOf("/") ?? -1;
  const width = Math.max(600, v.longest * size * 0.62 + 2 * (Math.ceil((v.gutter ?? 3) * size * 0.62) + 8) + 40);
  return v_flex().id("git-tree-diff").track_focus(v.handle).size_full().min_h(0).bg(t.background).text_color(t.foreground).text_size(12)
    .on_key_down((e, cx) => { if (e.key === "escape") { closeOverlay(p.overlay); cx.stop_propagation(); } })
    // The title bar: a press anywhere else in it drags the window.
    .child(h_flex().h(36).flex_none().px(12).gap(8).items_center().border_b(1).border_color(t.border).bg(t.chrome)
      .child(div().flex_none().text_color(t.dim).child(p.short))
      .child(h_flex().flex_1().min_w(0)
        .child(div().min_w(0).truncate().text_color(t.dim).child(slash < 0 ? "" : p.path.slice(0, slash + 1)))
        .child(div().flex_none().max_w(360).truncate().font_semibold().child(slash < 0 ? p.path : p.path.slice(slash + 1))))
      .child(div().id("git-tree-diff-close").flex_none().px(7).py(2).rounded(5).text_color(t.muted).cursor_pointer().hover(s => s.bg(t.hover))
        .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
        .on_click(() => closeOverlay(p.overlay)).child("×")))
    .when(Boolean(v.note), e => e.child(div().px(12).py(6).flex_none().text_size(11).text_color(t.dim).child(v.note)))
    .child(div().flex_1().min_h(0).relative().font_family(font).text_size(size)
      // Reading and scrolling the diff must not drag the window.
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .when(v.rows.length > 0, e => e
        .child(div().id("git-tree-diff-x").size_full().overflow_x_scrollbar()
          .child(div().w_full().min_w(width).h_full().child(v_virtual_list("git-tree-diff-list", v.rows.length, Math.ceil(size * 1.7), i => String(i),
            range => v.rows.slice(range.start, range.end).map(r => row(v, r, t, size))).size_full())))
        .child(Scrollbar.vertical("git-tree-diff-list").viewport_from_layout().absolute().inset_0())));
}
