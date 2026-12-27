import { div, svg } from "gpui-kit";
import { v_flex, h_flex, Scrollbar, TextView, Textarea } from "gpui-base";
import { settings } from "herdr";
import { ADD, DEL } from "../diff/diff.js";
import { openFileMenu } from "./file-menu.js";
import { onFileKey } from "../graph/keyboard.js";

// Text as one Markdown code block, shown verbatim: the fence is longer than any backtick run inside.
const fence = (s) => { const f = "`".repeat(Math.max(3, ...(s.match(/`+/g) ?? []).map(m => m.length + 1))); return `${f}\n${s}\n${f}`; };
const MIN_PANE = 40;

// Saved max heights of the message and files areas; the graph takes the rest.
function paneH(v, which) {
  const saved = Number(localStorage.getItem(`git-tree.h.${which}`));
  return saved > 0 ? saved : which === "msg" ? (v.files?.length ? 140 : 300) : 160;
}

// A 5px bar on the border; dragging it resizes the areas on either side.
function splitter(v, id, which, t) {
  const active = v.split?.which === which;
  return div().id(id).h(5).flex_none().relative().cursor_row_resize().hover(s => s.bg(t.hover))
    .on_mouse_down("left", (ev, cx) => {
      cx.stop_propagation();
      const z = settings().zoom ?? 1;
      v.split = { which, y: ev.position.y / z, msg: paneH(v, "msg"), files: paneH(v, "files"),
        room: Math.max(0, (v.listScroll.viewport_size().height || 0) - MIN_PANE) };
      cx.notify();
    })
    .child(div().absolute().left(0).right(0).top(2).h(1).bg(active ? t.accent : t.border));
}

export function splitMove(v, ev, cx) {
  const s = v.split;
  if (ev.pressed_button !== "left") { v.split = null; cx.notify(); return; }
  const dy = ev.position.y / (settings().zoom ?? 1) - s.y;
  if (s.which === "filesOnly") {
    const files = Math.max(MIN_PANE, Math.min(s.files - dy, s.files + s.room));
    localStorage.setItem("git-tree.h.files", String(Math.round(files)));
  } else if (s.which === "msg") {
    // Graph above grows/shrinks; keep it at least MIN_PANE tall.
    const msg = Math.max(MIN_PANE, Math.min(s.msg - dy, s.msg + s.room));
    localStorage.setItem("git-tree.h.msg", String(Math.round(msg)));
  } else {
    // Trade height between message and files.
    const d = Math.max(MIN_PANE - s.msg, Math.min(dy, s.files - MIN_PANE));
    localStorage.setItem("git-tree.h.msg", String(Math.round(s.msg + d)));
    localStorage.setItem("git-tree.h.files", String(Math.round(s.files - d)));
  }
  cx.notify();
}

// HEAD's or a stash's message as an editable field; ⌘Enter saves, Esc cancels.
function amendEditor(v, t) {
  const r = v.selectedRow(), isStash = Boolean(r?.stash);
  const button = (id, label, primary, action) => div().id(id).px(9).py(3).rounded(5).text_size(11).cursor_pointer()
    .when(primary, e => e.bg(v.amending ? t.dim : t.solid).text_color(t.solid_foreground))
    .when(!primary, e => e.border_1().border_color(t.border).text_color(t.foreground).hover(s => s.bg(t.hover)))
    .on_click((_e, cx) => action(cx)).child(label);
  return v_flex().id("git-tree-amend-edit").flex_none().p(10).gap(8)
    .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
    .on_key_down((e, cx) => {
      if (e.key === "escape") { v.cancelAmend(cx); cx.stop_propagation(); }
      else if (e.keystroke === "cmd-enter" || e.keystroke === "ctrl-enter") { v.saveAmend(cx); cx.stop_propagation(); }
    })
    .child(div().text_size(11).text_color(t.muted).child(isStash ? `Edit ${r.stash} (${v.editing.slice(0, 7)}): edit the message` : `Amend ${v.editing.slice(0, 7)}: edit the message`))
    .child(div().rounded(6).border_1().border_color(t.accent).px(8).py(6)
      .child(Textarea.new(v.amendText).w_full().font_family(settings().font_family ?? "JetBrains Mono").text_size(12).text_color(t.foreground)))
    .child(h_flex().gap(6).justify_end()
      .child(div().flex_1().text_size(10.5).text_color(t.dim).child(isStash ? "⌘Enter to save · Esc to cancel" : "⌘Enter to amend · Esc to cancel"))
      .child(button("git-tree-amend-cancel", "Cancel", false, cx => v.cancelAmend(cx)))
      .child(button("git-tree-amend-save", isStash ? (v.amending ? "Saving…" : "Save") : (v.amending ? "Amending…" : "Amend"), true, cx => v.saveAmend(cx))));
}

// A vertical scroll area exactly `h` px tall (the user drags it to size).
function scrollArea(v, id, h, content) {
  return div().relative().flex_none()
    .child(div().id(id).h(h).overflow_y_scroll().child(content))
    .child(Scrollbar.vertical(id).absolute().inset_0());
}

// The commit's (or worktree's) files: a click opens that file's diff in a window.
function fileList(v, t) {
  return v_flex().id("git-tree-detail-files").h(paneH(v, "files")).px(6).pb(8).text_size(11.5)
    .overflow_y_scroll().track_scroll(v.filesScroll)
    .children(v.files.map((f, i) => {
      const slash = f.path.lastIndexOf("/");
      return h_flex().id(`gt-file-${i}`).h(24).flex_none().px(6).gap(8).items_center().rounded(6).cursor_pointer()
        .when(i === v.selectedFile, e => e.bg(t.selected))
        .hover(s => s.bg(t.hover))
        .on_mouse_down("right", (_e, cx) => {
          cx.stop_propagation();
          const r = v.selectedRow();
          openFileMenu({ root: r.work ? r.dir : v.root, on: v.on, path: f.path, hash: r.work ? "HEAD" : r.hash,
            mayRename: f.added && v.files.some(file => file.deleted), conflict: f.conflict,
            work: Boolean(r.work), added: f.added, untracked: Boolean(f.untracked), deleted: f.deleted, subject: r.subject });
        })
        .on_click((_e, cx) => { v.selectedFile = i; v.fileFocus.focus(); v.openDiff(f, i); cx.notify(); })
        .child(h_flex().flex_1().min_w(0)
          .child(div().min_w(0).truncate().text_color(t.dim).child(slash < 0 ? "" : f.path.slice(0, slash + 1)))
          .child(div().flex_none().max_w(280).truncate().text_color(t.foreground).child(f.path.slice(slash + 1))))
        .child(f.untracked ? div().flex_none().text_color(ADD).child("untracked")
          : f.add == null ? div().flex_none().text_color(t.dim).child("binary")
          : h_flex().flex_none().gap(6).child(div().text_color(ADD).child(`+${f.add}`)).child(div().text_color(DEL).child(`−${f.del}`)));
    }));
}

const MESSAGE_OPEN = "git-tree.messageOpen";

function messageBar(v, t, open) {
  const row = v.selectedRow();
  const meta = [row?.stash || row?.short, row?.author, row?.when].filter(Boolean).join(" · ");
  const compact = v.width < 430;
  const label = row?.work ? "Changes" : compact ? "Message" : "Commit Message";
  return h_flex().h(30).flex_none().items_center().px(6).gap(4).text_size(11).bg(t.surface)
    .child(h_flex().id("git-tree-message-toggle").flex_1().min_w(0).h(26).px(5).gap(7).items_center()
      .rounded(4).cursor_pointer().hover(s => s.bg(t.hover)).tooltip(meta || label)
      .on_click((_, cx) => {
        localStorage.setItem(MESSAGE_OPEN, String(!open));
        cx.notify();
      })
      .child(div().flex_none().font_semibold().child(`${open ? "⌄" : "›"}  ${label}`))
      .child(div().flex_1().min_w(0).truncate().text_color(t.muted).child(meta))
      .when(Boolean(v.files && !v.filesFailed), e => {
        let added = 0, deleted = 0;
        for (const file of v.files) {
          added += file.add ?? 0;
          deleted += file.del ?? 0;
        }
        return e.child(div().flex_none().text_color(t.muted).child(`${v.files.length} file${v.files.length === 1 ? "" : "s"}`))
          .child(div().flex_none().text_color(ADD).child(`+${added}`))
          .child(div().flex_none().text_color(DEL).child(`−${deleted}`));
      })
      .when(Boolean(v.filesFailed), e => e.child(div().text_color(t.ansi1).child("Files unavailable")))
      .when(Boolean(v.detail != null && v.message == null && !row?.work), e => e.child(div().text_color(t.ansi1).child("Message error"))))
    .when(v.canAmend(), e => e.child(div().id("git-tree-amend").flex_none().p(4).rounded(5)
      .cursor_pointer().hover(s => s.bg(t.hover)).tooltip(row?.stash ? "Edit stash message" : "Amend commit message")
      .on_click((_e, cx) => v.startAmend(cx))
      .child(svg("mods/workspace-chrome/square-pen.svg").size(13).text_color(t.muted))));
}

export function details(v, t) {
  const open = localStorage.getItem(MESSAGE_OPEN) === "true";
  const files = Boolean(v.files?.length);
  return v_flex().id("git-tree-detail").flex_none().border_t(1).border_color(t.border)
        .when(!v.editing && (open || files), e => e.child(splitter(v, "git-tree-split-msg", open ? "msg" : "filesOnly", t)))
        .child(v.editing ? amendEditor(v, t) : messageBar(v, t, open))
        .when(open && !v.editing, e => e.child(scrollArea(v, "git-tree-detail-msg", paneH(v, "msg"),
          div().p(10).font_family(settings().font_family ?? "JetBrains Mono").text_size(11).text_color(t.muted)
            .child(TextView.markdown(`git-tree-detail-${v.selected}`, fence(v.detail ?? "Loading…")).selectable(true)))))
        .when(files, e => e
          .when(open && !v.editing, x => x.child(splitter(v, "git-tree-split-files", "files", t)))
          .child(div().relative().flex_none().pt(4)
            .track_focus(v.fileFocus)
            .on_mouse_down("left", () => v.fileFocus.focus())
            .on_key_down((e, cx) => onFileKey(v, e, cx))
            .child(fileList(v, t))
            .child(Scrollbar.vertical("git-tree-detail-files").absolute().inset_0())));
}
