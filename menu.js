// The right-click menu for a commit. Git Tree opens itself as a popup with
// props { menu: true, root, on, hash, short, subject, merge, overlay }, and the
// view hands init and render here. ↑/↓ move, Enter runs, Esc closes.

import { div, svg } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { props, closeOverlay, openOverlay, exec, notify, theme } from "herdr";

function items() {
  return [["Cherry pick commit", "cherry-pick", "mods/workspace-chrome/git-branch.svg"]];
}

/** Opens the menu for a commit row of the tree. */
export function openMenu(root, on, r) {
  const list = r.head ? [] : items();
  if (!list.length) return;
  openOverlay({
    mod: "git-tree", kind: "popup", width: 240, height: 34 + list.length * 31,
    props: { menu: true, root, on, hash: r.hash, short: r.short, subject: r.subject, merge: r.parents.length > 1 },
  });
}

export function initMenu(v, cx) {
  v.at = 0; v.busy = false;
  v.handle = cx.focus_handle();
  v.handle.focus();
}

function choose(v, i, cx) {
  const it = items()[i];
  if (!it || v.busy) return;
  if (it[1] === "cherry-pick") cherryPick(v, cx);
}

// Runs here, then closes: closing first would cancel the git call.
function cherryPick(v, cx) {
  const { root, on, hash, short, subject, merge, overlay } = props();
  v.busy = true;
  cx.spawn(async (cx) => {
    try {
      // A merge commit needs a mainline: its first parent, as GitKraken does.
      const r = await exec("git", ["cherry-pick", ...(merge ? ["-m", "1"] : []), hash], { cwd: root, on, timeout: 120000 });
      if (r.code === 0) notify({ title: `Cherry-picked ${short}`, body: subject, level: "success" });
      else {
        const out = (r.stderr || r.stdout).trim().split("\n").slice(0, 6).join("\n");
        const conflict = /conflict/i.test(out);
        notify({
          title: conflict ? `Cherry-pick ${short} has conflicts` : `Cherry-pick ${short} failed`,
          body: conflict ? `${out}\n\nResolve and run git cherry-pick --continue, or git cherry-pick --abort.` : out,
          level: conflict ? "warning" : "error", timeout: 15000,
        });
      }
    } catch (e) {
      notify({ title: `Cherry-pick ${short} failed`, body: String(e?.message ?? e), level: "error" });
    } finally { closeOverlay(overlay); }
  });
  cx.notify();
}

export function renderMenu(v, _cx) {
  const t = theme(), p = props() ?? {}, list = items();
  return v_flex().id("git-tree-menu").track_focus(v.handle).w_full().min_h(0).p(5).bg(t.popover).text_size(12.8)
    .on_key_down((e, cx) => {
      if (e.key === "down") v.at = (v.at + 1) % list.length;
      else if (e.key === "up") v.at = (v.at + list.length - 1) % list.length;
      else if (e.key === "enter") choose(v, v.at, cx);
      else if (e.key === "escape") closeOverlay(p.overlay);
      else return;
      cx.notify();
    })
    .child(div().px(8).pt(3).pb(5).text_size(11).text_color(t.dim).truncate().child(`${p.short} · ${p.subject ?? ""}`))
    .children(list.map((it, i) => h_flex().id(`gm-${i}`).h(31).px(8).gap(9).rounded(7).items_center()
      .text_color(v.busy ? t.dim : t.foreground)
      .when(i === v.at, el => el.bg(t.selected)).hover(s => s.bg(t.hover))
      .on_click((_e, cx) => choose(v, i, cx))
      .child(svg(it[2]).size(14).flex_none().text_color(t.muted))
      .child(div().flex_1().child(v.busy ? "Cherry-picking…" : it[0]))));
}
