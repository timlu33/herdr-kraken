import { div } from "gpui-kit";
import { v_flex, Scrollbar, v_virtual_list } from "gpui-base";
import { theme } from "herdr";
import { snapshots } from "./list.js";
import { formView } from "./forms.js";
import { titles } from "./workflow.js";
import { line, text, button, input, stop, date, displayPath } from "./controls.js";

const cell = (s, color, w) => text(s, color).flex_none().w(w);
const ticker = checked => checked ? "☑" : "☐";

function list(v, id, items, scroll, row, click) {
  const viewport = (_, cx) => v.act("viewport", cx);
  return div().id(`${id}-body`).relative().min_h(0).flex_1()
    .when(id === "stash-stack", e => e.on_size_change(viewport).on_scroll_wheel(viewport)
      .on_window_mouse_up("left", viewport))
    .child(v_virtual_list(id, items.length, 34, i => String(i), range => items.slice(range.start, range.end).map(row))
      .size_full().track_scroll(scroll).on_item_click((key, cx) => click(items[Number(key)], cx)))
    .child(Scrollbar.vertical(id).viewport_from_layout().absolute().inset_0());
}

function entries(v, t) {
  const items = v.visible, cleanup = v.cleanup;
  const row = r => {
    const count = v.stats.get(r.oid), selected = cleanup ? v.selected.has(r) : v.row === r;
    return line().h(34).px(16).cursor_pointer().when(selected, el => el.bg(t.selected)).hover(s => s.bg(t.hover))
      .when(cleanup, e => e.child(cell(ticker(selected), t.accent, 20).text_size(16)))
      .child(cell(r.slot, selected ? t.accent : t.muted, 90))
      .child(cell(r.oid.slice(0, 10), t.accent, 88))
      .child(text(r.message || "No reflog message", t.foreground).flex_1().when(selected, e => e.font_semibold()))
      .child(cell(r.branch || "—", t.muted, 166))
      .child(cell(date(r.time), t.muted, 142))
      .when(!cleanup, e => e.child(cell(count === undefined ? "…" : count === null ? "—" : String(count), t.muted, 60)));
  };
  return v_flex().flex_1().min_h(0)
    .child(line().px(16).h(52).child(input(v.search, t)).child(div().w(200).child(input(v.branch, t)))
      .child(button(v, t, "order", { stack: "Stack order", new: "Newest first", old: "Oldest first" }[v.order]))
      .child(text(`${items.length} / ${v.rows.length}`, t.muted)))
    .when(cleanup, e => e.child(line().px(16).h(44).child(text("Stash commit age", t.muted))
      .children([0, 30, 60, 90].map(days => button(v, t, "age", days ? `Over ${days} days` : "Any age", true, days === v.days ? t.accent : null, days)))
      .when(!!v.cutoff, el => el.child(text(`Before ${date(v.cutoff)} UTC`, t.muted)))))
    .child(line().h(28).px(16).bg(t.chrome).text_size(11)
      .when(cleanup, e => e.child(cell("", t.dim, 20)))
      .child(cell("STASH", t.muted, 90)).child(cell("SHA", t.muted, 88)).child(text("MESSAGE", t.muted).flex_1())
      .child(cell("BRANCH HINT", t.muted, 166)).child(cell("COMMIT · UTC", t.muted, 142))
      .when(!cleanup, e => e.child(cell("TRACKED", t.muted, 60))))
    .when(!items.length, e => e.child(text(v.loading ? "Reading stashes…" : !v.ctx ? "" : v.rows.length ? "No matching stashes" :
      "No stashes yet. Use New Stash to save changes from this worktree.", t.muted).p(20).flex_1()))
    .when(!!items.length, e => e.child(list(v, "stash-stack", items, v.scroll, row, (item, cx) => {
      if (v.visible === items && cleanup === v.cleanup && !v.form) v.act("select", cx, item);
    })));
}

function files(v, t) {
  const data = v.details, restore = v.restoring;
  if (!data || !data.files.length) return text(v.detailError || (data ? "No files in this snapshot difference" : "Reading files…"),
    v.detailError ? t.ansi1 : t.muted).flex_1().p(16);
  const row = f => line().h(34).px(16).cursor_pointer().hover(s => s.bg(t.hover))
    .when(restore, e => e.child(cell(ticker(v.files.has(f)), t.accent, 20).text_size(16)))
    .child(cell(f.status, f.status === "D" ? t.ansi1 : f.status === "A" ? t.ansi2 : t.ansi3, 22).font_semibold())
    .child(text((f.oldPath ? `${displayPath(f.oldPath)} → ` : "") + displayPath(f.path), t.foreground).flex_1())
    .when(f.binary, e => e.child(text("Binary", t.muted)))
    .when(!f.binary, e => e.child(text(`+${f.add}`, t.ansi2)).child(text(`−${f.del}`, t.ansi1)))
    .when(!restore, e => e.child(text("View diff  ›", t.muted).pl(12)));
  return list(v, "stash-files", data.files, v.fileScroll, row, (file, cx) => {
    if (v.details === data && restore === v.restoring && !v.form) v.act("file", cx, file);
  });
}

function details(v, t) {
  const r = v.row, d = v.details, writable = !!d && !v.stale;
  return v_flex().h(326).flex_none().border_t(1).border_color(t.border)
    .child(line().px(16).h(44).child(text(`${r.slot}  ·  ${r.oid.slice(0, 12)}`, t.accent).font_semibold())
      .child(text(`Base  ${r.base?.slice(0, 12) || "unavailable"}`, t.muted).flex_1())
      .child(button(v, t, "graph", "Show base in Graph", !!d))
      .child(button(v, t, "copy", "Copy SHA", true, null, r.oid))
      .child(button(v, t, "copy", "Copy message", !!d, null, d?.message)))
    .child(div().id("stash-message").mx(16).h(40).flex_none().overflow_y_scrollbar().text_color(t.muted).child(d?.message || r.message))
    .child(line().px(16).h(42).gap(5).bg(t.chrome)
      .children(Object.entries(snapshots).filter(([key]) => key !== "extra" || r.extra).map(([key, tab]) =>
        button(v, t, "kind", tab.label + (key === v.kind && d ? `  ${d.files.length}` : ""), !v.restoring, key === v.kind ? t.accent : null, key)))
      .child(div().flex_1()).child(text(snapshots[v.kind].change, t.muted)))
    .child(files(v, t))
    .child(line().h(52).px(16).border_t(1).border_color(t.border)
      .when(v.restoring, e => e.child(text(`${snapshots[v.kind].source}  ·  Select full files, not patches. Index stays unchanged.`, t.muted).flex_1())
        .child(button(v, t, "restoreMode", "Cancel")).child(button(v, t, "restore", `Review ${v.files.size} files`, writable && !!v.files.size, t.accent)))
      .when(!v.restoring, e => e.child(button(v, t, "apply", "Apply…", writable, t.accent))
        .child(button(v, t, "pop", "Pop…", writable)).child(button(v, t, "rename", "Rename…", writable))
        .child(button(v, t, "restoreMode", "Restore Files…", writable && !!d.files.length))
        .child(button(v, t, "branch", "Create Branch…", writable)).child(button(v, t, "compareMode", "Compare…", !!d))
        .child(div().flex_1()).child(button(v, t, "drop", "Drop…", writable, t.ansi1))));
}

function compare(v, t) {
  const { row, rows, kind } = v;
  const enabled = r => r !== row && r.base && r.index && (kind !== "extra" || r.extra);
  const render = r => line().px(16).h(34).when(!!enabled(r), e => e.hover(s => s.bg(t.hover)).cursor_pointer())
    .child(cell(r.slot, t.muted, 90)).child(cell(r.oid.slice(0, 10), t.accent, 90))
    .child(text(r.message, enabled(r) ? t.foreground : t.dim).flex_1())
    .child(text(r === row ? "Left side" : !enabled(r) ? "Snapshot unavailable" : date(r.time), t.muted));
  return v_flex().flex_1().min_h(0)
    .child(line().h(48).px(16).child(text(`From ${row.slot} · ${snapshots[kind].source}  →`, t.accent).font_semibold())
      .child(button(v, t, "compare", "HEAD", !!v.ctx.head, null, "head"))
      .child(button(v, t, "compare", "Branch…", true, null, "branch"))
      .child(button(v, t, "compare", "Working Tree · live", true, null, "work"))
      .child(div().flex_1()).child(button(v, t, "compareMode", "Back")))
    .child(text(kind === "extra" ? "Or select another extra-files snapshot. Only extra paths are compared." :
      "Or select another stash below. Direct comparisons include differences between base commits.", t.muted).px(16).py(8))
    .child(list(v, "stash-compare", rows, v.fileScroll, render, (r, cx) => {
      if (v.comparing && rows === v.rows && enabled(r)) v.act("compare", cx, r);
    }));
}

export function managerView(v) {
  const t = theme(), ctx = v.ctx, browsing = !v.form && !v.comparing && !v.cleanup;
  const title = v.form ? titles[v.form.op] : v.cleanup ? "Stash Cleanup" : v.comparing ? "Compare Stash" : "Stash Manager";
  const branch = ctx?.branch?.replace(/^refs\/heads\//, "") || "detached HEAD";
  const target = `${v.target.on ?? "Local"}  ·  ${v.target.root}`;
  return v_flex().id("stash-manager").size_full().min_h(0).bg(t.background).text_color(t.foreground).text_size(12)
    .track_focus(v.handle).on_key_down((e, cx) => {
      if (e.key === "escape") v.act(v.form ? "back" : v.comparing ? "compareMode" : v.restoring ? "restoreMode" : v.cleanup ? "cleanupMode" : "close", cx);
      else if (!v.form && !v.comparing && ["cmd-f", "ctrl-f"].includes(e.keystroke)) v.search.focus();
      else if (browsing && !v.restoring && ["up", "down"].includes(e.key)) {
        const i = v.visible.indexOf(v.row) + (e.key === "up" ? -1 : 1);
        if (v.visible[i]) { v.act("select", cx, v.visible[i]); v.scroll.scroll_to_item(i, "center"); }
      } else return;
      cx.stop_propagation();
    })
    .child(line().h(46).px(16).bg(t.chrome).child(div().font_semibold().text_size(15).child(title))
      .child(text(ctx ? `${branch}  ·  ${ctx.head.slice(0, 10) || "No HEAD"}` : "", t.muted).flex_1())
      .when(browsing, e => e.child(button(v, t, "create", "New Stash…", !!ctx && !v.loading && !v.stale, t.accent))
        .child(button(v, t, "cleanupMode", "Clean Up…", !!v.rows.length && !v.stale)))
      .when(browsing || v.stale, e => e.child(button(v, t, "refresh", "Refresh", !v.loading)))
      .child(button(v, t, "close", "×")))
    .child(v_flex().min_h(0).flex_1().on_mouse_down("left", stop)
      .child(div().px(16).pt(8).flex_none().text_color(t.muted).child(target))
      .when(v.stale || !!v.error, e => e.child(div().px(16).py(6).flex_none().text_color(t.ansi3)
        .child(v.stale ? "Stashes changed in another worktree. Refresh before continuing." : v.error)))
      .when(!!v.result && browsing, e => e.child(line().px(16).py(5)
        .child(div().id("stash-result").flex_1().max_h(70).overflow_y_scrollbar().text_color(v.result.error ? t.ansi1 : t.ansi2).child(v.result.message))
        .child(button(v, t, "dismiss", "Dismiss"))))
      .when(!!v.form, e => e.child(formView(v, t)))
      .when(!v.form && v.comparing, e => e.child(compare(v, t)))
      .when(!v.form && !v.comparing, e => e.child(entries(v, t))
        .when(browsing && !!v.row, box => box.child(details(v, t)))
        .when(v.cleanup, box => box.child(line().px(16).h(54).bg(t.chrome)
          .child(text("Select entries to remove from every linked worktree. Changing filters clears the selection.", t.muted).flex_1())
          .child(button(v, t, "cleanupMode", "Cancel")).child(button(v, t, "cleanup", `Review (${v.selected.size})`, !!v.selected.size && !v.stale, t.ansi1))))));
}
