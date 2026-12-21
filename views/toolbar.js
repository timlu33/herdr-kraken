import { div, svg } from "gpui-kit";
import { h_flex } from "gpui-base";
import { openManager } from "../refs/manager.js";
import { openRecovery } from "../recovery/center.js";
import { openTrees } from "../trees/manager.js";
import { invalidateRequests } from "../providers/cache.js";
import { openSearch, closeSearch } from "../graph/search.js";
import { refresh } from "../core/refresh.js";

function remoteButton(v, op, label, count, t) {
  const busy = v.remoteOp === op, idle = !v.remoteOp && v.root;
  return h_flex().id(`git-tree-${op}`).h(24).px(7).gap(4).flex_none().items_center().rounded(6).text_size(11)
    .border_1().border_color(t.border).text_color(idle ? t.foreground : t.dim)
    .when(Boolean(idle), e => e.cursor_pointer().hover(s => s.bg(t.hover)))
    .on_click((_e, cx) => v.remote(op, cx))
    .child(busy ? `${label}…` : label)
    .when(count > 0 && !busy, e => e.child(div().px(4).rounded(4).bg(t.accent + "33").text_color(t.accent).text_size(10).child(String(count))));
}

export function toolbar(v, t, rows) {
  const commits = rows.filter(r => !r.work).length;
  // Narrow panels drop the commit count so the branch name keeps its room.
  const wide = (v.width ?? 0) >= 510;
  return h_flex().h(42).flex_none().px(14).gap(6).items_center().border_b(1).border_color(t.border)
  .child(div().flex_none().font_semibold().child("Git Tree"))
  .when(Boolean(v.root) && wide, e => e.child(div().flex_none().px(5).py(1).rounded(4).border_1().border_color(t.border).text_size(10).text_color(t.muted).child(`${commits}${v.limited ? "+" : ""} commits`)))
  .child(h_flex().flex_1().min_w(0).justify_end()
    .when(Boolean(v.root), e => e.child(div().id("git-tree-branches").min_w(0).px(5).py(4).rounded(4).cursor_pointer().hover(s => s.bg(t.hover))
      .tooltip("Manage branches").on_click(() => openManager(v.root, v.on)).text_size(11).text_color(v.switching ? t.dim : t.ansi2)
      .truncate().child(v.switching ? `switching to ${v.switching}…` : `${v.branch || "Branches"} ⌄`))))
  .when(Boolean(v.root), e => e
    .child(div().id("git-tree-tags").flex_none().px(5).py(4).rounded(4).text_size(11).text_color(t.ansi3)
      .cursor_pointer().hover(s => s.bg(t.hover)).tooltip("Manage tags").on_click(() => openManager(v.root, v.on, "tags")).child("Tags"))
    .child(div().id("git-tree-trees").flex_none().px(4).py(4).rounded(4).text_size(11).cursor_pointer().hover(s => s.bg(t.hover))
      .tooltip("Worktree Manager").on_click(() => openTrees(v.root,v.on)).child(v.width >= 720 ? "Worktrees" : "WT"))
    .child(h_flex().id("git-tree-recovery").flex_none().items_center().gap(4).px(4).py(4).rounded(4).text_size(11).text_color(t.muted)
      .cursor_pointer().hover(s => s.bg(t.hover)).tooltip("Recovery Center · View reflog").on_click(() => openRecovery(v.root, v.on))
      .child(svg("mods/git-tree/recovery/history.svg").size(14)).when(v.width >= 620, el => el.child("Reflog")))
    .child(remoteButton(v, "fetch", "Fetch", 0, t))
    .child(remoteButton(v, "pull", "Pull ↓", v.behind, t))
    .child(remoteButton(v, "push", "Push ↑", v.ahead, t)))
  .when(Boolean(v.root), e => e.child(div().id("git-tree-search").px(6).py(4).rounded(4).cursor_pointer().hover(s => s.bg(t.hover))
    .on_click((_e, cx) => v.searching ? closeSearch(v, cx) : openSearch(v, cx))
    .child(svg("mods/workspace-chrome/search.svg").size(13).text_color(v.searching ? t.accent : t.muted))))
  .child(div().id("git-tree-reload").px(6).rounded(4).text_size(12).text_color(t.muted).cursor_pointer().hover(s => s.bg(t.hover))
    .on_click((_e, cx) => { invalidateRequests(v.root, v.on); v.stamp = null; refresh(v, cx); }).child(v.loading ? "…" : "↻"));
}
