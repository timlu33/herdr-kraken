import { div } from "gpui-kit";
import { h_flex, v_flex, Scrollbar, VirtualListScrollHandle, v_virtual_list } from "gpui-base";
import { exec, theme } from "herdr";
import { compareSelected, openComparison, selectBase, selectedBase } from "../compare/compare.js";
import { ADD, DEL, openDiff } from "../diff/diff.js";
import { pathLabel } from "../diff/diff-tree.js";
import { openHistory } from "../history/history.js";
import { absolute, openFileMenu, openLocalFile } from "../views/file-menu.js";
import { readDetail } from "./detail-git.js";

export function initDetails(v, _cx) {
  v.details = { current: null, scroll: VirtualListScrollHandle.new() };
}

export function closeDetails(v) {
  v.details.current = null;
  v.details.scroll.release();
}

const active = (v, d) => !v.closed && v.details.current === d && v.selected === d.row;

export function selectDetail(v, row, cx) {
  if (!row) { v.details.current = null; return; }
  if (v.details.current?.row === row && !v.details.current.error) return;
  const d = v.details.current = { row, index: 0 };
  cx.spawn(async cx => {
    if (!active(v, d)) return;
    try {
      const info = await readDetail(exec, v.ctx, row);
      if (!active(v, d)) return;
      d.info = info;
      if (row.matches) d.index = Math.max(0, info.files.findIndex(f => f.terms));
      if (info.files.length) v.details.scroll.scroll_to_item(d.index, "top");
    } catch (e) {
      if (!active(v, d)) return;
      d.error = e.message ?? String(e);
    }
    cx.notify();
  });
}

const line = () => h_flex().items_center().flex_none().gap(6).px(10);
const text = (s, color) => div().min_w(0).truncate().text_color(color).child(s);
const stop = (_, cx) => cx.stop_propagation();

function metadata(d, t) {
  const { row, info } = d, id = `advanced-message-${row.hash}`;
  const field = s => div().flex_none().text_color(t.muted).child(s);
  return div().relative().flex_1().min_h(0)
    .child(div().id(id).size_full().overflow_y_scroll()
      .child(v_flex().gap(4).p(12).text_size(11.5)
        .child(div().flex_none().child(row.body || "(no message)"))
        .child(field(row.hash).mt(6))
        .child(field(`Author: ${row.author} <${row.email}>`))
        .when(Boolean(info), el => el.child(field(`Authored: ${info.authored}`))
          .child(field(`Committer: ${info.committer}`)).child(field(`Committed: ${info.committed}`))
          .when(Boolean(info.refs), x => x.child(field(`Refs: ${info.refs}`))))
        .when(row.parents.length > 0, el => el.child(field(`Parents:\n${row.parents.join("\n")}`)))))
    .child(Scrollbar.vertical(id).absolute().inset_0());
}

function context(v, row, f) {
  return { ...v.ctx, path: f.path, hash: f.sourceHash ?? row.hash, subject: row.subject,
    added: f.status === "A", deleted: f.status === "D" };
}

function diff(v, d, tree) {
  const { files } = d.info;
  openDiff(v.ctx.root, v.ctx.on, d.row, files[d.index], files, d.index, { tree, syncGraph: false });
}

const ROW = 27;
function fileRow(d, f, index, t) {
  const label = f.oldPath ? `${pathLabel(f.oldPath)} → ${pathLabel(f.path)}` : pathLabel(f.path);
  return line().h(ROW).pr(18).cursor_pointer().when(index === d.index, el => el.bg(t.selected)).hover(s => s.bg(t.hover))
    .child(text(f.status, f.status === "D" ? DEL : f.status === "A" ? ADD : t.accent).w(15).flex_none())
    .child(text(label, t.foreground).flex_1().tooltip(label))
    .when(Boolean(f.terms), el => el.child(text("match", t.accent)))
    .when(Boolean(f.sourceHash), el => el.child(text("untracked", t.muted)))
    .when(f.added === null, el => el.child(text("binary", t.dim)))
    .when(f.added !== null, el => el.child(text(`+${f.added}`, ADD)).child(text(`−${f.deleted}`, DEL)));
}

function changedFiles(v, d, t) {
  if (!d.info) return div().flex_1().p(12).text_color(d.error ? t.ansi1 : t.muted).child(d.error || "Loading changes…");
  const { files, added, deleted } = d.info, id = "advanced-changes";
  return v_flex().flex_1().min_h(0)
    .child(line().h(30).text_size(11.5)
      .child(text(`${files.length} ${files.length === 1 ? "file" : "files"} changed`, t.foreground).font_semibold())
      .when(Boolean(d.row.matches), el => el.child(text(`${d.row.matches?.length} matched`, t.accent)))
      .child(text(`+${added}`, ADD)).child(text(`−${deleted}`, DEL))
      .when(d.row.parents.length > 1, el => el.child(text(`vs ${d.row.parents[0].slice(0, 8)} · first parent`, t.muted)))
      .child(div().flex_1()).when(files.length > 0, el => el.child(text("Double-click for diff", t.dim))))
    .when(files.length > 0, el => el.child(div().relative().flex_1().min_h(0)
      .on_mouse_down("left", (e, cx) => { cx.stop_propagation(); v.handle.focus(); d.double = e.click_count === 2; })
      .child(v_virtual_list(id, files.length, ROW, i => String(i), range =>
        files.slice(range.start, range.end).map((f, i) => fileRow(d, f, range.start + i, t)))
        .size_full().track_scroll(v.details.scroll)
        .on_item_click((key, cx) => {
          if (!active(v, d)) return;
          d.index = Number(key);
          if (d.double) diff(v, d, false);
          cx.notify();
        })
        .on_item_secondary_click((key, _, cx) => {
          if (!active(v, d)) return;
          d.index = Number(key);
          openFileMenu(context(v, d.row, files[d.index]));
          cx.notify();
        }))
      .child(Scrollbar.vertical(id).viewport_from_layout().absolute().inset_0())));
}

function fileActions(v, d, button) {
  const f = d.info.files[d.index], c = context(v, d.row, f);
  return line().h(38).text_size(11.5)
    .child(button("View Diff", () => diff(v, d, false)))
    .child(button("File History", () => openHistory(c)))
    .child(button(c.deleted ? "Blame Parent" : "Blame", () => openHistory(c.deleted ? { ...c, hash: d.row.parents[0] } : c, "blame")))
    .child(button("Compare File with HEAD", () => openHistory(c, "head")))
    .child(button("Copy Path", cx => cx.write_to_clipboard(absolute(c.root, c.path))))
    .child(button("Open File", cx => cx.spawn(async () => openLocalFile(c, "Open File")), !c.on && !c.deleted)
      .tooltip(c.on ? "Only available on a local machine" : "Open the working tree file in a text editor"));
}

export function renderDetails(v, _cx) {
  const t = theme(), d = v.details.current, { row } = d, { root, on } = v.ctx;
  const base = selectedBase(root, on), pinned = base?.ref === row.hash;
  const current = { ref: row.hash, label: row.short }, files = Boolean(d.info?.files.length);
  const button = (label, run, enabled = true) => div().id(`advanced-detail-${label}`).flex_none().rounded(5).px(6).py(5)
    .text_color(enabled ? t.foreground : t.dim).on_mouse_down("left", stop)
    .when(enabled, el => el.cursor_pointer().hover(s => s.bg(t.hover)).on_click((_, cx) => {
      if (active(v, d)) run(cx);
    })).child(label);
  return v_flex().w_full().h(265).flex_none().border_t(1).border_color(t.border)
    .child(line().h(39).bg(t.chrome)
      .child(text(row.stash || row.short, t.accent).flex_none())
      .child(text(row.subject || "(no subject)", t.foreground).font_semibold().flex_1())
      .child(button("Show in Graph", cx => v.showGraph(row, cx)))
      .child(button("View Changes", () => diff(v, d, true), files))
      .child(button("Compare with HEAD", () => openComparison(root, on, current, { ref: "HEAD", label: "HEAD" })))
      .child(button(pinned ? "Clear Selection" : "Select for Compare", cx => {
        selectBase(root, on, pinned ? null : row); cx.notify();
      }))
      .child(button("Compare with Selected", cx => {
        compareSelected(root, on, base, current); cx.notify();
      }, Boolean(base && !pinned)).tooltip(base ? `${base.label} · ${base.subject}` : "Select another commit for comparison first")))
    .child(h_flex().flex_1().min_h(0)
      .child(v_flex().w(420).h_full().flex_none().border_r(1).border_color(t.border)
        .child(metadata(d, t))
        .child(line().h(38)
          .child(button("Copy SHA", cx => cx.write_to_clipboard(row.hash)))
          .child(button("Copy Short SHA", cx => cx.write_to_clipboard(row.short)))
          .child(button("Copy Message", cx => cx.write_to_clipboard(row.body)))))
      .child(v_flex().flex_1().min_w(0).h_full().child(changedFiles(v, d, t))
        .when(files, el => el.child(fileActions(v, d, button)))));
}
