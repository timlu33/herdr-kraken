import { div, svg } from "gpui-kit";
import { h_flex } from "gpui-base";
import { openManager } from "../refs/manager.js";
import { openRecovery } from "../recovery/center.js";
import { openStashes } from "../stash/manager.js";
import { openTrees } from "../trees/manager.js";
import { invalidateRequests } from "../providers/cache.js";
import { openSearch, closeSearch } from "../graph/search.js";
import { changeQuick, refresh } from "../core/refresh.js";
import { quickLabels } from "../graph/quick.js";

function remoteButton(v, op, label, count, t) {
  const busy = v.remoteOp === op, idle = !v.remoteOp && v.root;
  return h_flex().id(`git-tree-${op}`).h(24).px(7).gap(4).flex_none().items_center().rounded(6).text_size(11)
    .border_1().border_color(t.border).text_color(idle ? t.foreground : t.dim)
    .when(Boolean(idle), e => e.cursor_pointer().hover(s => s.bg(t.hover)))
    .on_click((_e, cx) => v.remote(op, cx))
    .child(busy ? `${label}…` : label)
    .when(count > 0 && !busy, e => e.child(div().px(4).rounded(4).bg(t.accent + "33").text_color(t.accent).text_size(10).child(String(count))));
}

export function quickBar(v, t) {
  const chip = (name, label) => {
    const active = Boolean(v.quick[name]);
    return div().id(`git-tree-quick-${name}`).flex_none().px(7).py(4).rounded(5).border_1()
      .border_color(active ? t.accent : t.border).text_color(active || name === "reset" ? t.accent : t.foreground)
      .when(active, e => e.bg(t.selected).font_semibold()).cursor_pointer().hover(s => s.bg(t.hover))
      .on_click((_, cx) => changeQuick(v, name, cx)).child(label);
  };
  return h_flex().flex_none().flex_wrap().px(12).py(6).gap(5).text_size(11).border_b(1).border_color(t.border)
    .children(Object.entries(quickLabels).map(([name, label]) => chip(name, label)))
    .child(chip("reset", "Reset"));
}

export function toolbar(v, t) {
  const commits = v.graphPage?.commits.length ?? 0;
  const active = Object.keys(v.quick);
  // Narrow panels drop the commit count so the branch name keeps its room.
  const wide = (v.width ?? 0) >= 640;
  return h_flex().id("git-tree-toolbar").h(42).flex_none().px(14).gap(6).items_center().overflow_x_scroll().border_b(1).border_color(t.border)
  .when(!v.root || v.width >= 510, e => e.child(div().flex_none().font_semibold().child("Git Tree")))
  .when(Boolean(v.root) && wide, e => e.child(div().flex_none().px(5).py(1).rounded(4).border_1().border_color(t.border).text_size(10).text_color(t.muted).child(`${commits}${v.limited ? "+" : ""} commits`)))
  .child(h_flex().flex_1().min_w(60).justify_end()
    .when(Boolean(v.root), e => e.child(div().id("git-tree-branches").min_w(0).px(5).py(4).rounded(4).cursor_pointer().hover(s => s.bg(t.hover))
      .tooltip("Manage branches").on_click(() => openManager(v.root, v.on)).text_size(11).text_color(v.switching ? t.dim : t.ansi2)
      .truncate().child(v.switching ? `switching to ${v.switching}…` : `${v.branch || "Branches"} ⌄`))))
  .when(Boolean(v.root), e => e
    .child(div().id("git-tree-tags").flex_none().px(5).py(4).rounded(4).text_size(11).text_color(t.ansi3)
      .cursor_pointer().hover(s => s.bg(t.hover)).tooltip("Manage tags").on_click(() => openManager(v.root, v.on, "tags")).child("Tags"))
    .child(div().id("git-tree-stashes").flex_none().px(4).py(4).rounded(4).text_size(11).cursor_pointer().hover(s => s.bg(t.hover))
      .tooltip("Stash Manager").on_click(() => openStashes(v.root, v.on)).child("Stashes"))
    .child(div().id("git-tree-trees").flex_none().px(4).py(4).rounded(4).text_size(11).cursor_pointer().hover(s => s.bg(t.hover))
      .tooltip("Worktree Manager").on_click(() => openTrees(v.root,v.on)).child(v.width >= 720 ? "Worktrees" : "WT"))
    .child(h_flex().id("git-tree-recovery").flex_none().items_center().gap(4).px(4).py(4).rounded(4).text_size(11).text_color(t.muted)
      .cursor_pointer().hover(s => s.bg(t.hover)).tooltip("Recovery Center · View reflog").on_click(() => openRecovery(v.root, v.on))
      .child(svg("mods/git-tree/recovery/history.svg").size(14)).when(v.width >= 620, el => el.child("Reflog")))
    .child(remoteButton(v, "fetch", "Fetch", 0, t))
    .child(remoteButton(v, "pull", "Pull ↓", v.behind, t))
    .child(remoteButton(v, "push", "Push ↑", v.ahead, t)))
  .when(Boolean(v.root), e => e.child(div().id("git-tree-quick").flex_none().px(5).py(4).rounded(4).text_size(11)
    .text_color(v.quickOpen || active.length ? t.accent : t.foreground).when(v.quickOpen, x => x.bg(t.selected))
    .cursor_pointer().hover(s => s.bg(t.hover)).tooltip(active.length ? active.map(k => quickLabels[k]).join(" · ") : "Quick Filters")
    .on_click((_, cx) => { v.quickOpen = !v.quickOpen; cx.notify(); })
    .child(`${v.width >= 710 ? "Quick Filters" : "Filters"}${active.length ? ` (${active.length})` : ""}`)))
  .when(Boolean(v.root), e => e.child(div().id("git-tree-search").px(6).py(4).rounded(4).cursor_pointer().hover(s => s.bg(t.hover))
    .on_click((_e, cx) => v.searching ? closeSearch(v, cx) : openSearch(v, cx))
    .child(svg("mods/workspace-chrome/search.svg").size(13).text_color(v.searching ? t.accent : t.muted))))
  .child(div().id("git-tree-reload").px(6).rounded(4).text_size(12).text_color(t.muted).cursor_pointer().hover(s => s.bg(t.hover))
    .on_click((_e, cx) => { invalidateRequests(v.root, v.on); v.stamp = null; refresh(v, cx); }).child(v.loading ? "…" : "↻"));
}
