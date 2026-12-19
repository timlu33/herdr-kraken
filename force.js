// The force push dialog. When Push is rejected as non-fast-forward (the branch was amended or
// rebased after it was pushed), Git Tree opens itself as a dialog with props
// { forcePush: true, root, on, branch, upstream, ahead, behind, lost: [{ short, subject }] }
// and hands init and render here. Force push replaces the upstream branch; Cancel or Esc leaves it.

import { div } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { props, closeOverlay, openOverlay, exec, notify, theme } from "herdr";
import { DEL } from "./diff.js";
import { invalidateRequests } from "./providers/cache.js";

const READ = ["--no-optional-locks", "-c", "core.fsmonitor=false", "-c", "color.ui=never"];
const SEP = "\x1f";
// Commits listed by name; the rest are counted.
const SHOWN = 8;

/** After a rejected push: reads what a force push would remove from `upstream`, then asks. False if nothing would be. */
export async function openForcePush(root, on, branch, upstream) {
  const git = (args) => exec("git", [...READ, ...args], { cwd: root, on });
  const [count, log] = await Promise.all([
    git(["rev-list", "--left-right", "--count", "@{upstream}...HEAD"]),
    git(["log", `--format=%h${SEP}%s`, "-n", String(SHOWN), "HEAD..@{upstream}"]),
  ]);
  const [behind, ahead] = count.stdout.trim().split(/\s+/).map(Number);
  if (count.code !== 0 || !(behind > 0)) return false;
  const lost = log.stdout.split("\n").filter(Boolean).map(l => { const [short, subject] = l.split(SEP); return { short, subject }; });
  openOverlay({
    mod: "git-tree", kind: "dialog", width: 480, height: 196 + lost.length * 22 + (behind > SHOWN ? 22 : 0),
    props: { forcePush: true, root, on, branch, upstream, ahead: ahead || 0, behind, lost },
  });
  return true;
}

export function initForce(v, cx) {
  v.busy = false;
  v.handle = cx.focus_handle();
  v.handle.focus();
}

// --force-with-lease refuses if the upstream moved past what our last fetch saw: nobody's new work is lost unseen.
function forcePush(v, cx) {
  const p = props();
  if (v.busy) return;
  v.busy = true; cx.notify();
  cx.spawn(async (cx) => {
    try {
      const r = await exec("env", ["GIT_TERMINAL_PROMPT=0", "git", "push", "--force-with-lease"], { cwd: p.root, on: p.on, timeout: 180000 });
      if (r.code === 0) {
        invalidateRequests(p.root, p.on);
        notify({ title: `Force pushed ${p.branch} to ${p.upstream}`, level: "success", timeout: 4000 });
      } else {
        const out = (r.stderr || r.stdout).trim();
        const body = /stale info|remote ref updated since checkout/i.test(out)
          ? `${p.upstream} changed since your last fetch, so nothing was replaced. Fetch and look at the new commits first.`
          : out.split("\n").slice(-6).join("\n");
        notify({ title: "Force push failed", body, level: "error", timeout: 15000 });
      }
    } catch (e) {
      notify({ title: "Force push failed", body: String(e?.message ?? e), level: "error", timeout: 10000 });
    } finally { closeOverlay(p.overlay); }
  });
}

export function renderForce(v, _cx) {
  const t = theme(), p = props() ?? {}, remote = p.upstream?.split("/")[0] ?? "the remote";
  const plural = (n, w) => `${n} ${w}${n === 1 ? "" : "s"}`;
  const button = (id, label, danger, act) => h_flex().id(id).h(30).px(12).items_center().rounded(7).text_size(12)
    .when(danger, e => e.bg(v.busy ? t.raised : DEL).text_color(v.busy ? t.dim : t.solid_foreground))
    .when(!danger, e => e.border_1().border_color(t.input).text_color(t.foreground))
    .when(!v.busy, e => e.cursor_pointer().hover(s => s.opacity(0.85)).on_click((_e, cx) => act(cx)))
    .child(label);
  return v_flex().id("git-tree-force").track_focus(v.handle).size_full().min_h(0).p(16).gap(10).bg(t.popover).text_size(12.5).text_color(t.foreground)
    .on_key_down((e, cx) => { if (e.key === "escape" && !v.busy) { closeOverlay(p.overlay); cx.stop_propagation(); } })
    .child(div().text_size(14).font_semibold().child(`Push rejected: ${p.upstream} has diverged`))
    .child(div().text_color(t.muted).child(
      `${p.branch} is ${plural(p.ahead, "commit")} ahead and ${plural(p.behind, "commit")} behind ${p.upstream}. ` +
      `Force push replaces ${p.upstream} with ${p.branch}; ${p.behind === 1 ? "this commit is" : "these commits are"} removed from ${remote}:`))
    .child(v_flex().gap(0).children(p.lost?.map((c, i) => h_flex().id(`git-tree-force-${i}`).h(22).gap(8).items_center()
      .child(div().flex_none().text_color(DEL).child(c.short))
      .child(div().flex_1().min_w(0).truncate().child(c.subject ?? ""))) ?? [])
      .when(p.behind > SHOWN, e => e.child(div().h(22).text_color(t.dim).child(`and ${p.behind - SHOWN} more`))))
    .child(div().flex_1().min_h(0).text_size(11).text_color(t.dim)
      .child("Uses --force-with-lease: refused if anyone pushed to it since your last fetch."))
    .child(h_flex().justify_end().gap(8)
      .child(button("git-tree-force-cancel", "Cancel", false, () => closeOverlay(p.overlay)))
      .child(button("git-tree-force-push", v.busy ? "Force pushing…" : "Force push", true, cx => forcePush(v, cx))));
}
