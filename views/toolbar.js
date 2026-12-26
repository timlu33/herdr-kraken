import { div, svg } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { closeOverlay, openOverlay, props, theme } from "herdr";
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
  return h_flex().id(`git-tree-${op}`).h(24).px(7).gap(4).flex_none().items_center().text_size(11)
    .text_color(idle ? t.foreground : t.dim).tooltip(`${label} · ${v.branch || "HEAD"}`)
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

const tools = [
  ["tags", "Tags", (root, on) => openManager(root, on, "tags")],
  ["stashes", "Stashes", openStashes],
  ["trees", "Worktrees", openTrees],
  ["recovery", "Reflog", openRecovery],
];

function toolButton([id, label, open], target, t, popup) {
  return h_flex().id(`git-tree-${id}`).flex_none().items_center().gap(5).px(6).h(popup ? 30 : 26)
    .rounded(5).text_size(popup ? 12 : 11).text_color(id === "tags" ? t.ansi3 : id === "recovery" ? t.muted : t.foreground)
    .cursor_pointer().hover(s => s.bg(t.hover)).tooltip(id === "recovery" ? "Recovery Center · View reflog" : `Manage ${label}`)
    .when(popup || id === "recovery", e => e.child(svg(id === "recovery" ? "mods/git-tree/recovery/history.svg" : `mods/git-tree/views/${id}.svg`).size(14)))
    .child(label).on_click(() => {
      if (popup) closeOverlay(target.overlay);
      open(target.root, target.on);
    });
}

export function initTools(v) {
  v.target = props();
}

export function renderTools(v) {
  const t = theme();
  return v_flex().size_full().p(6).bg(t.popover)
    .child(div().px(6).h(22).text_size(10).font_semibold().text_color(t.muted).child("REPOSITORY"))
    .children(tools.filter(([id]) => id !== "stashes" || v.target.includeStashes)
      .map(tool => toolButton(tool, v.target, t, true)));
}

export function toolbar(v, t) {
  const active = Object.keys(v.quick);
  const wide = v.width >= 800, medium = v.width >= 600;
  const divider = () => div().flex_none().w(1).h(18).bg(t.border);
  const icon = (id, tip, selected, click) => h_flex().id(`git-tree-${id}`).flex_none().size(26)
    .items_center().justify_center().rounded(5).cursor_pointer().tooltip(tip).on_click(click)
    .text_color(selected ? t.accent : t.muted).hover(s => s.bg(t.hover));
  return h_flex().id("git-tree-toolbar").h(42).flex_none().px(medium ? 12 : 6).gap(medium ? 6 : 3)
    .items_center().overflow_x_scroll().border_b(1).border_color(t.border)
    .when(!v.root, e => e.child(div().flex_1()))
    .when(Boolean(v.root), e => e
      .child(h_flex().flex_1().min_w(40).child(h_flex().id("git-tree-branches").min_w(0).items_center().gap(5)
        .px(4).h(26).rounded(5).cursor_pointer().hover(s => s.bg(t.hover))
        .tooltip(v.branch ? `Manage branches · ${v.branch}` : "Manage branches")
        .on_click(() => openManager(v.root, v.on)).text_size(12).font_semibold().text_color(v.switching ? t.dim : t.ansi2)
        .child(svg("mods/git-tree/views/branch.svg").size(15).flex_none())
        .child(div().min_w(0).truncate().child(v.switching ? `switching to ${v.switching}…` : v.branch || "Branches"))
        .child(div().flex_none().child("⌄"))))
      .child(divider())
      .when(wide, x => x.children(tools.map(tool => toolButton(tool, v, t, false))))
      .when(!wide, x => x
        .when(medium, y => y.child(toolButton(tools[1], v, t, false)))
        .child(div().id("git-tree-tools").flex_none().px(6).py(5).rounded(5).text_size(11)
          .cursor_pointer().hover(s => s.bg(t.hover)).tooltip("Repository tools").child("Tools ⌄")
          .on_click(() => openOverlay({ mod: "git-tree", kind: "popup", width: 170, height: medium ? 134 : 164,
            props: { repositoryTools: true, root: v.root, on: v.on, includeStashes: !medium } }))))
      .child(divider())
      .child(h_flex().flex_none().items_center().border_1().border_color(t.border).rounded(6).overflow_hidden()
        .child(remoteButton(v, "fetch", "Fetch", 0, t)).child(divider().h(24))
        .child(remoteButton(v, "pull", "Pull ↓", v.behind, t)).child(divider().h(24))
        .child(remoteButton(v, "push", "Push ↑", v.ahead, t)))
      .child(divider())
      .child(icon("quick", active.length ? `Quick Filters · ${active.map(k => quickLabels[k]).join(" · ")}` : "Quick Filters",
        v.quickOpen || active.length, (_, cx) => { v.quickOpen = !v.quickOpen; cx.notify(); })
        .relative().when(v.quickOpen || active.length > 0, x => x.bg(t.selected))
        .child(svg("mods/git-tree/views/filter.svg").size(14))
        .when(active.length > 0, x => x.child(div().absolute().top(-4).right(-3).rounded(7).px(4)
          .text_size(10).bg(t.accent).text_color(t.accent_foreground).child(String(active.length)))))
      .child(icon("search", "Search (/)", v.searching, (_, cx) => v.searching ? closeSearch(v, cx) : openSearch(v, cx))
        .child(svg("mods/workspace-chrome/search.svg").size(14))))
    .child(icon("reload", "Refresh graph", v.loading, (_, cx) => {
      invalidateRequests(v.root, v.on); v.stamp = null; refresh(v, cx);
    }).child(svg("mods/git-tree/views/refresh.svg").size(14).when(v.loading, x => x.spin(900))));
}
