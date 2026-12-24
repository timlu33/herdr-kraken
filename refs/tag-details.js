import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { checking, closeOverlay, openOverlay, props, theme } from "herdr";
import { readTagDetail } from "./tag-git.js";
import { statuses } from "./tag-list.js";

// Only send the selected ref metadata to overlays. The message may be large.
export function tagMetadata({ name, oid, hash, type, subject, tagger, time, commitTime, remoteOid, endpoint, status }) {
  return { name, oid, hash, type, subject, tagger, time, commitTime, remoteOid, endpoint, status };
}

export function openTagDetails({ root, on }, row, remote) {
  openOverlay({ mod: "git-tree", kind: "window", key: "git-tree-tag-details", width: 720, height: 480,
    props: { tagDetails: true, root, on, row: tagMetadata(row), remote } });
}

export function initTagDetails(v,cx) {
  const p = props();
  v.handle = cx.focus_handle(); v.handle.focus();
  if (checking() || !p.row.oid) return;
  cx.spawn(async cx => {
    try { v.message = await readTagDetail(p, p.row); }
    catch (e) { v.error = e.message; }
    if (!v.closed) cx.notify();
  });
}

export function closeTagDetails(v) { v.closed = true; }

const date = time => time == null ? null : new Date(time*1000).toISOString();
export function renderTagDetails(v) {
  const { row:r, remote, overlay } = props(), t = theme();
  const fields = [["Type", r.type], ["Status", statuses[r.status]], ["Tagger", r.tagger],
    ["Tag date", date(r.time)], ["Commit date", date(r.commitTime)], ["Commit SHA", r.hash],
    ["Local object", r.oid], [remote || "Remote object", r.remoteOid]];
  return v_flex().id("tag-details").size_full().min_h(0).bg(t.background).text_color(t.foreground).text_size(12)
    .track_focus(v.handle).on_key_down((e,cx) => { if (e.key === "escape") { cx.stop_propagation(); closeOverlay(overlay); } })
    .child(h_flex().items_center().flex_none().bg(t.chrome).px(15).h(44)
      .child(div().truncate().flex_1().font_semibold().text_size(14).child(r.name))
      .child(div().id("tag-close").p(6).cursor_pointer().on_mouse_down("left",(_,cx) => cx.stop_propagation())
        .on_click(() => closeOverlay(overlay)).child("×")))
    .child(v_flex().id("tag-info").flex_1().min_h(0).p(16).gap(8).overflow_y_scrollbar()
      .children(fields.filter(([,value]) => value).map(([label,value]) => h_flex().flex_none()
        .child(div().w(116).truncate().text_color(t.muted).child(label)).child(div().flex_1().min_w(0).child(value))))
      .child(div().flex_none().mt(8).text_color(t.muted).child(r.type === "annotated" ? "Tag message" : "Commit message"))
      .child(div().flex_none().text_color(v.error ? t.ansi1 : t.foreground)
        .child(!r.oid ? "Fetch this tag to read its local metadata and message." : v.error || (v.message ?? "Loading…"))));
}
