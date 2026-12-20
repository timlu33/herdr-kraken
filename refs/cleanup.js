import { div } from "gpui-kit";
import { h_flex, v_flex, InputState, Input, Scrollbar, v_virtual_list, VirtualListScrollHandle } from "gpui-base";
import { notify, shared, setShared, theme } from "herdr";
import { cleanupRows, DEFAULT_RULES, deleteMerged } from "./cleanup-git.js";

export function startCleanup(v, cx) {
  const prefs = shared(v.prefKey) ?? {};
  const c = v.cleanup = { selected:new Set(), scroll:VirtualListScrollHandle.new(),
    rules:InputState.new({placeholder:"Protected names or prefixes ending in *"}),
    base:v.state.rows.find(r => r.ref === v.state.base) };
  c.rules.set_value(prefs.cleanupRules ?? DEFAULT_RULES);
  const update = () => {
    const rules = c.rules.value();
    c.invalid = rules.split(/[\s,]+/).some(p => p.includes("*") && p.indexOf("*") !== p.length-1);
    c.rows = cleanupRows(v.state, v.favorites, rules);
    c.eligible = c.rows.filter(item => !item.reason);
    c.selected.clear();
    c.review = null;
  };
  update();
  c.rules.on("change", (_,cx) => {
    update();
    if (!c.invalid) setShared(v.prefKey, { ...shared(v.prefKey), cleanupRules:c.rules.value() });
    cx.notify();
  });
  v.handle.focus(); cx.notify();
}

export function endCleanup(v) {
  v.cleanup.rules.release(); v.cleanup.scroll.release(); v.cleanup = null;
}

function act(v, action, cx) {
  const c = v.cleanup;
  if (!c || c.busy) return;
  if (action === "back") {
    if (c.review) c.review = null;
    else { endCleanup(v); v.handle.focus(); cx.notify(); return; }
  } else if (c.invalid) return;
  else if (action === "all") {
    if (c.selected.size === c.eligible.length) c.selected.clear();
    else for (const {row} of c.eligible) c.selected.add(row.ref);
  } else if (action === "review" && c.selected.size) {
    c.review = c.eligible.filter(({row}) => c.selected.has(row.ref));
    v.handle.focus();
  } else if (action === "delete" && c.review?.length) {
    c.busy = true;
    cx.spawn(async cx => {
      let deleted = [], error;
      try {
        ({deleted,error} = await deleteMerged(v.ctx, v.state, c.review.map(item => item.row), () => shared(v.prefKey) ?? {}));
      } catch (e) { error = e.message ?? String(e); }
      const { root, on } = v.ctx;
      notify({title:`${deleted.length} of ${c.review.length} local deletions confirmed`,
        body:error || "Remote branches were not changed.", level:error ? "error" : "success", timeout:error ? 15000 : 4000});
      endCleanup(v);
      setShared("git-tree.branchesChanged", {root,on,deleted,seq:Date.now()});
      cx.notify();
    });
  }
  if (action !== "all") c.scroll.scroll_to_item(0,"top");
  cx.notify();
}

const line = () => h_flex().items_center().flex_none().gap(10);
const text = (s,color) => div().min_w(0).truncate().text_color(color).child(s);
const fixed = (s,color,w) => text(s,color).flex_none().w(w);
const stop = (_,cx) => cx.stop_propagation();

export function cleanupView(v) {
  const c = v.cleanup, t = theme(), items = c.review ?? c.rows, n = c.selected.size;
  const button = (id,label,enabled=true,color=t.foreground) => div().id(`cleanup-${id}`).px(10).py(6).rounded(6)
    .border_1().border_color(t.border).text_color(enabled && !c.busy ? color : t.dim).on_mouse_down("left",stop)
    .when(enabled && !c.busy, el => el.cursor_pointer().hover(s => s.bg(t.hover)).on_click((_,cx) => act(v,id,cx))).child(label);
  const rowView = ({row:r,reason}) => line().h(36).px(16)
    .when(!reason && !c.review && !c.invalid, el => el.cursor_pointer().hover(s => s.bg(t.hover)))
    .child(fixed(reason ? "—" : c.selected.has(r.ref) ? "☑" : "☐", reason ? t.dim : t.accent,20).text_size(16))
    .child(text(r.name,reason ? t.muted : t.foreground).flex_1().tooltip(r.name))
    .child(fixed(r.hash.slice(0,10),t.muted,100))
    .child(fixed(r.merged ? "Merged" : "Unmerged",t.muted,85))
    .child(fixed(r.gone ? "Gone" : !r.upstream ? "No upstream" : r.ahead ? `Ahead ${r.ahead}` : "Tracked",t.muted,105))
    .child(fixed(new Date(r.time*1000).toISOString().slice(0,10),r.groups.includes("Stale") ? t.ansi3 : t.muted,105))
    .child(fixed(reason ?? "Eligible",reason ? t.dim : t.ansi2,110));
  return v_flex().id("branch-cleanup").size_full().min_h(0).bg(t.background).text_color(t.foreground).text_size(12)
    .track_focus(v.handle).on_key_down((e,cx) => { if (e.key === "escape") { cx.stop_propagation(); act(v,"back",cx); } })
    .child(line().h(44).px(16).bg(t.chrome).child(div().font_semibold().text_size(14).child(c.review ? "Review local deletions" : "Clean Up Local Branches"))
      .child(text(v.ctx.root,t.muted).flex_1()))
    .child(line().px(16).h(38).child(text(`Merged into: ${c.base.ref} · ${c.base.hash.slice(0,10)}`,t.accent).flex_1())
      .when(!c.review, el => el.child(button("all",n && n === c.eligible.length ? "Clear selection" : `Select eligible (${c.eligible.length})`,!c.invalid && !!c.eligible.length))))
    .when(!c.review, el => el.child(line().px(16).h(44).child(text("Protect",t.muted))
      .child(div().flex_1().min_w(0).border_1().rounded(5).px(8).py(5).border_color(t.input).child(Input.new(c.rules).w_full().h(22).text_color(t.foreground)))
      .child(text(c.invalid ? "Use * only at the end" : "Space-separated · auto-saved",c.invalid ? t.ansi1 : t.muted))))
    .child(line().h(32).bg(t.chrome).px(16).text_size(11).child(fixed("",t.dim,20)).child(text("LOCAL BRANCH",t.muted).flex_1())
      .child(fixed("TIP",t.muted,100)).child(fixed("STATUS",t.muted,85)).child(fixed("UPSTREAM",t.muted,105))
      .child(fixed("COMMIT · UTC",t.muted,105)).child(fixed("ELIGIBILITY",t.muted,110)))
    .child(div().id("cleanup-body").relative().flex_1().min_h(0).on_mouse_down("left",stop)
      .child(v_virtual_list("cleanup-list",items.length,36,i => String(i),range => items.slice(range.start,range.end).map(rowView))
        .size_full().track_scroll(c.scroll).on_item_click((key,cx) => {
          if (v.cleanup !== c || c.review || c.invalid || items !== c.rows) return;
          const {row,reason} = items[Number(key)];
          if (reason) return;
          if (!c.selected.delete(row.ref)) c.selected.add(row.ref);
          cx.notify();
        }))
      .child(Scrollbar.vertical("cleanup-list").viewport_from_layout().absolute().inset_0()))
    .child(line().px(16).h(54).bg(t.chrome).child(text(`${n} selected · Local only. Git may refuse deletion based on HEAD or upstream.`,t.ansi3).flex_1())
      .when(!!c.review, el => el.child(button("delete",c.busy ? "Deleting…" : `Confirm delete (${n})`,true,t.ansi1)))
      .child(button("back",c.review ? "Back" : "Cancel"))
      .when(!c.review, el => el.child(button("review",`Review (${n})`,n > 0 && !c.invalid,t.accent))));
}
