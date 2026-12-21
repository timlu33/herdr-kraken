import { div } from "gpui-kit";
import { h_flex, v_flex, Scrollbar, v_virtual_list } from "gpui-base";
import { FileTree } from "./diff-tree-model.js";

export const ROW = 32;
export const pathLabel = path => /[\n\r\t]/.test(path) ? JSON.stringify(path) : path;

export function revealFile(scroll, index) {
  const top = scroll.offset().y;
  if (index * ROW < top || (index + 1) * ROW > top + scroll.viewport_size().height) scroll.scroll_to_item(index, "center");
}

export function treeList(tree, index, t, { id, scroll, onSelect, onMenu, renderFile }) {
  if (tree.index !== index) revealFile(scroll, tree.select(index));
  const selected = tree.selectedRow(), rows = tree.rows;
  const row = node => {
    const line = h_flex().h(ROW).items_center().gap(8).pl(10 + Math.min(8, node.depth) * 12).pr(10)
      .cursor_pointer().when(node === selected, el => el.bg(t.selected)).hover(s => s.bg(t.hover));
    const label = div().min_w(0).flex_1().truncate().child(pathLabel(node.name));
    if (node.children) return line.child(div().w(14).flex_none().text_color(t.muted).child(node.collapsed ? "▸" : "▾"))
      .child(label.font_semibold()).child(div().flex_none().text_color(t.dim).text_size(10).child(String(node.count)));
    return renderFile ? renderFile(line, label, node.key) : line.child(label);
  };
  let list = v_virtual_list(id, rows.length, ROW, i => String(rows[i].key), range =>
    rows.slice(range.start, range.end).map(row)).track_scroll(scroll).on_item_click((key, cx) => {
      const i = Number(key);
      if (i >= 0) return onSelect(i, cx);
      tree.toggle(i);
      cx.notify();
    });
  if (onMenu) list = list.on_item_secondary_click((key, _e, cx) => {
    const i = Number(key);
    if (i >= 0) onMenu(i, cx);
  });
  return div().relative().flex_1().min_h(0).child(list.size_full())
    .child(Scrollbar.vertical(id).viewport_from_layout().absolute().inset_0());
}

export function fileTree(v, files, index, onSelect, t) {
  if (v.diffTreeModel?.files !== files) v.diffTreeModel = new FileTree(files);
  return v_flex().w(210).h_full().flex_none().min_h(0).border_r(1).border_color(t.border)
    .child(h_flex().h(34).items_center().flex_none().px(12).bg(t.surface).child(div().font_semibold().child("Changed files")))
    .child(treeList(v.diffTreeModel, index, t, { id: "diff-tree-files", scroll: v.diffTreeScroll, onSelect }));
}
