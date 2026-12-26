import { div } from "gpui-kit";
import { h_flex, v_flex, Input, Scrollbar, v_virtual_list } from "gpui-base";
import { props, theme } from "herdr";
import { ADD, DEL, renderDiffBody } from "../diff/diff.js";
import { openFileMenu } from "../views/file-menu.js";
import { ROW, pathLabel, treeList } from "../diff/diff-tree.js";

const stop = (_e, cx) => cx.stop_propagation();
const line = () => h_flex().items_center().flex_none().gap(8);
const text = (value, color) => div().min_w(0).truncate().text_color(color).child(value);

function button(v, t, action, label, enabled = true, active = false) {
  return div().id(`compare-${action}`).flex_none().rounded(6).px(9).py(5).border_1()
    .border_color(active ? t.accent : t.border).text_color(active ? t.accent : enabled ? t.foreground : t.dim)
    .on_mouse_down("left", stop).when(enabled, el => el.cursor_pointer().hover(s => s.bg(t.hover))
      .on_click((_e, cx) => v.action(action, cx))).child(label);
}

function endpoint(v, t, side) {
  return h_flex().id(`compare-${side}`).flex_1().min_w(0).h(32).gap(8).items_center().px(10).rounded(6)
    .border_1().border_color(t.input).cursor_pointer().hover(s => s.bg(t.hover))
    .on_click((_e, cx) => v.action(side, cx))
    .child(text(side === "left" ? "From" : "To", t.muted))
    .child(text(v[side].label, t.foreground).font_semibold().flex_1()).child(text("⌄", t.muted));
}

function list(id, items, scroll, row, choose, secondary) {
  let list = v_virtual_list(id, items.length, ROW, i => String(i), range =>
    items.slice(range.start, range.end).map((item, j) => row(item, range.start + j)))
    .track_scroll(scroll).on_item_click((key, cx) => choose(Number(key), cx));
  if (secondary) list = list.on_item_secondary_click((key, _e, cx) => secondary(Number(key), cx));
  return div().relative().flex_1().min_h(0)
    .child(list.size_full())
    .child(Scrollbar.vertical(id).viewport_from_layout().absolute().inset_0());
}

function picker(v, t) {
  const p = v.picker, visible = p.visible;
  return v_flex().flex_1().min_h(0).p(14).gap(10)
    .child(line().child(div().font_semibold().child(p.side === "left" ? "Compare from" : "Compare to"))
      .child(text(`${p.side === "left" ? "To" : "From"} · ${v[p.side === "left" ? "right" : "left"].label}`, t.muted).flex_1()))
    .child(div().flex_none().px(10).py(6).rounded(6).border_1().border_color(t.input).bg(t.raised)
      .child(Input.new(v.search).h(22).w_full().text_color(t.foreground)))
    .child(!p.visible.length ? text(p.error || (p.loading ? "Loading revisions…" : "No matches"), p.error ? t.ansi1 : t.muted)
      : list("compare-refs", visible, v.refScroll, option => line().h(ROW).px(10).rounded(5).cursor_pointer()
        .hover(s => s.bg(t.hover)).child(text(option.label, option.ref === v[p.side].ref ? t.accent : t.foreground).flex_1())
        .child(text(option.ref ?? "Uncommitted changes", t.dim)), (i, cx) => {
          if (v.picker === p && p.visible === visible) v.action("choose", cx, visible[i]);
        }));
}

function fileDetails(row, label, f, t, directory) {
  const color = f.status === "A" ? ADD : f.status === "D" ? DEL : f.status === "R" ? t.accent : t.ansi3;
  return row.child(text(f.status, color).w(14).flex_none().font_semibold())
    .child(label.font_semibold())
    .when(directory != null, el => el.child(text(pathLabel(directory), t.dim).flex_1().text_size(10)))
    .when(f.added != null, el => el.child(text(`+${f.added}`, ADD).flex_none()).child(text(`−${f.deleted}`, DEL).flex_none()))
    .when(f.added == null, el => el.child(text(f.untracked ? "untracked" : "binary", t.dim).text_size(10)));
}

function fileList(v, t, s) {
  const onSelect = (i, cx) => {
    if (v.snapshot === s) v.action("file", cx, i);
  };
  const onMenu = i => {
    if (v.snapshot === s) fileMenu(s, s.files[i], v.left.ref);
  };
  if (v.compareTree) return treeList(v.compareTreeModel, v.index, t, {
    id: "compare-tree-files", scroll: v.fileScroll, onSelect, onMenu,
    renderFile: (row, label, i) => fileDetails(row, label, s.files[i], t),
  });
  return list("compare-files", s.files, v.fileScroll, (f, i) => {
    const slash = f.path.lastIndexOf("/");
    const row = line().h(ROW).px(10).cursor_pointer().when(i === v.index, el => el.bg(t.selected)).hover(s => s.bg(t.hover));
    return fileDetails(row, text(pathLabel(f.path.slice(slash + 1)), t.foreground), f, t, f.path.slice(0, slash + 1));
  }, onSelect, onMenu);
}

function fileMenu(s, f, leftRef) {
  const { root, on } = props();
  // An untracked row is always a working file, even when reversing the diff makes it a D.
  const work = s.to === null || Boolean(f.untracked);
  const hash = work ? (f.status === "A" || f.untracked ? "HEAD" : s.from) : s.to;
  const c = { root, on, hash, path: f.path, work, untracked: f.untracked,
    deleted: !f.untracked && f.status === "D", oldPath: f.oldPath };
  if (work && f.status === "A" && leftRef === "HEAD") c.added = true;
  if (s.from === null) c.workMissing = f.status === "A";
  if (f.status === "R") {
    if (work) {
      c.historyPath = f.oldPath;
      if (leftRef === "HEAD") c.headPath = f.oldPath;
    } else if (s.from === null) c.workPath = f.oldPath;
  }
  openFileMenu(c);
}

function changes(v, t, s) {
  const file = s.files[v.index], name = file.oldPath ? `${pathLabel(file.oldPath)} → ${pathLabel(file.path)}` : pathLabel(file.path);
  return h_flex().flex_1().min_h(0).border_t(1).border_color(t.border)
    .child(v_flex().w(310).h_full().flex_none().min_h(0).border_r(1).border_color(t.border)
      .child(line().h(34).px(12).bg(t.surface).child(div().flex_1().font_semibold().child("Changed files"))
        .child(button(v, t, "flat", "Flat", v.compareTree, !v.compareTree))
        .child(button(v, t, "tree", "Tree", !v.compareTree, v.compareTree)))
      .child(fileList(v, t, s)))
    .child(v_flex().flex_1().h_full().min_w(0).min_h(0).overflow_hidden()
      .child(line().h(34).px(12).bg(t.surface).child(text(name, t.foreground).flex_1().font_semibold()))
      .child(renderDiffBody(v))
      .child(line().h(29).px(12).border_t(1).border_color(t.border).text_size(11)
        .child(text(`File ${v.index + 1} of ${s.files.length}`, t.muted).flex_1())
        .child(text("↑ ↓  Navigate files", t.muted))));
}

function comparison(v, t) {
  const s = v.snapshot, merge = v.mode === "merge", working = !v.left.ref || !v.right.ref;
  const sparse = v.left.sparse || v.right.sparse;
  const short = sha => sha ? sha.slice(0, 8) : "Working Tree · live";
  return v_flex().flex_1().min_h(0)
    .child(line().h(54).px(14).child(endpoint(v, t, "left")).child(button(v, t, "swap", "⇄"))
      .child(endpoint(v, t, "right")).child(button(v, t, "direct", "Direct", merge, !merge))
      .child(button(v, t, "merge", "Since merge base", !working && !sparse && !merge, merge)))
    .when(Boolean(s), el => el.child(line().h(40).px(14)
      .child(text(`${merge ? "Base " : ""}${short(s.from)} → ${short(s.to)}`, t.dim))
      .when(s.commits != null, row => row.child(text(`·  ${s.commits} commit${s.commits === 1 ? "" : "s"} on right only`, t.muted)))
      .child(text(`·  ${s.files.length} file${s.files.length === 1 ? "" : "s"} changed`, t.foreground))
      .child(text(`+${s.added}`, ADD)).child(text(`−${s.deleted}`, DEL))
      .when(sparse, row => row.child(text("Extra paths only · A missing on left · D missing on right", t.dim)))
      .when(working && !sparse, row => row.child(text("tracked lines only", t.dim)))
      .child(div().flex_1())
      .when(Boolean(v.agent && !sparse && s.files.length), row => row.child(button(v, t, "review", v.sending ? "Sending…" : `Ask ${v.agent.name} to review`, !v.sending)))))
    .child(s?.files.length ? changes(v, t, s) : div().flex_1().p(18).text_color(v.error ? t.ansi1 : t.muted)
      .child(v.error || (s ? "No changes between these versions." : "Comparing…")));
}

export function renderCompare(v) {
  const t = theme();
  return v_flex().id("git-tree-compare").size_full().min_h(0).bg(t.background).text_color(t.foreground).text_size(12)
    .track_focus(v.handle).on_key_down((e, cx) => {
      if (v.diffKey?.(e, cx)) return;
      if (e.key === "escape") v.action("close", cx);
      else if (v.picker || !v.snapshot?.files.length) return;
      else if (e.key === "down" || e.key === "j") v.action("file", cx, v.index + 1);
      else if (e.key === "up" || e.key === "k") v.action("file", cx, v.index - 1);
      else if (e.key === "home") v.action("file", cx, 0);
      else if (e.key === "end") v.action("file", cx, v.snapshot.files.length - 1);
      else return;
      cx.stop_propagation();
    })
    .child(line().h(43).px(14).bg(t.chrome).border_b(1).border_color(t.border)
      .child(div().font_semibold().text_size(14).child("Compare Changes"))
      .child(text(props().root, t.muted).flex_1())
      .when(!v.picker, el => el.child(button(v, t, "refresh", "Refresh")))
      .child(button(v, t, "close", v.picker && v.generation ? "Back" : "×")))
    .child(v_flex().flex_1().min_h(0).on_mouse_down("left", stop).child(v.picker ? picker(v, t) : comparison(v, t)));
}
