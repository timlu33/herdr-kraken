// A rejected push opens this dialog with an immutable pair of commit IDs.

import { div } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { props, closeOverlay, openOverlay, exec, notify, theme } from "herdr";
import { DEL } from "../diff/diff.js";
import { invalidateRequests } from "../providers/cache.js";
import { previewForcePush, applyForcePush } from "./force-git.js";

const destination = ({ remote, target }) => `${remote}/${target.slice("refs/heads/".length)}`;

/** After a rejected push: reads what a force push would remove from `upstream`, then asks. False if nothing would be. */
export async function openForcePush(root, on, branch, upstream) {
  const preview = await previewForcePush(exec, { root, on, branch, upstream });
  if (!preview) return false;
  const { behind, lost } = preview;
  openOverlay({
    mod: "git-tree", kind: "dialog", width: 580, height: 254 + lost.length * 22 + (behind > lost.length ? 22 : 0),
    props: { forcePush: true, root, on, branch, upstream, preview },
  });
  return true;
}

export function initForce(v, cx) {
  v.busy = false;
  v.handle = cx.focus_handle();
  v.handle.focus();
}

function forcePush(v, cx) {
  const p = props();
  if (v.busy) return;
  v.busy = true; cx.notify();
  cx.spawn(async (cx) => {
    try {
      await applyForcePush(exec, p, p.preview);
      invalidateRequests(p.root, p.on);
      notify({ title: `Force pushed ${p.branch} to ${destination(p.preview)}`, level: "success", timeout: 4000 });
    } catch (e) {
      notify({ title: "Force push failed", body: String(e?.message ?? e), level: "error", timeout: 10000 });
    } finally { closeOverlay(p.overlay); }
  });
}

export function renderForce(v, _cx) {
  const t = theme(), p = props(), { localSha, remoteSha, ahead, behind, lost } = p.preview;
  const upstream = destination(p.preview);
  const plural = (n, w) => `${n} ${w}${n === 1 ? "" : "s"}`;
  const button = (id, label, danger, act) => h_flex().id(id).h(30).px(12).items_center().rounded(7).text_size(12)
    .when(danger, e => e.bg(v.busy ? t.raised : DEL).text_color(v.busy ? t.dim : t.solid_foreground))
    .when(!danger, e => e.border_1().border_color(t.input).text_color(t.foreground))
    .when(!v.busy, e => e.cursor_pointer().hover(s => s.opacity(0.85)).on_click((_e, cx) => act(cx)))
    .child(label);
  return v_flex().id("git-tree-force").track_focus(v.handle).size_full().min_h(0).p(16).gap(10).bg(t.popover).text_size(12.5).text_color(t.foreground)
    .on_key_down((e, cx) => { if (e.key === "escape" && !v.busy) { closeOverlay(p.overlay); cx.stop_propagation(); } })
    .child(div().text_size(14).font_semibold().child(`Push rejected: ${upstream} has diverged`))
    .child(v_flex().text_size(11).gap(4)
      .child(div().child(`Remote: ${remoteSha}`))
      .child(div().child(`Local:     ${localSha}`)))
    .child(div().text_color(t.muted).child(
      `${p.branch} is ${plural(ahead, "commit")} ahead and ${plural(behind, "commit")} behind ${upstream}. ` +
      `Force push replaces ${upstream} with ${p.branch}, removing ${behind === 1 ? "this commit" : "these commits"}:`))
    .child(v_flex().gap(0).children(lost.map((c, i) => h_flex().id(`git-tree-force-${i}`).h(22).gap(8).items_center()
      .child(div().flex_none().text_color(DEL).child(c.short))
      .child(div().flex_1().min_w(0).truncate().child(c.subject ?? ""))))
      .when(behind > lost.length, e => e.child(div().h(22).text_color(t.dim).child(`and ${behind - lost.length} more`))))
    .child(div().flex_1().min_h(0).text_size(11).text_color(t.dim)
      .child("Uses --force-with-lease. If either branch changes, fetch and review a new preview."))
    .child(h_flex().justify_end().gap(8)
      .child(button("git-tree-force-cancel", "Cancel", false, () => closeOverlay(p.overlay)))
      .child(button("git-tree-force-push", v.busy ? "Force pushing…" : "Force push", true, cx => forcePush(v, cx))));
}
