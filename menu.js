// Git Tree's popups. The view opens itself as a popup with props
// { menu: "commit" | "drop" | "stash" | "work", root, on, ... } and hands init and render here.
// ↑/↓ move, Enter runs, Esc closes. Branch creation uses an inline name field.

import { div } from "gpui-kit";
import { v_flex, h_flex, InputState, Input, ScrollHandle } from "gpui-base";
import { props, closeOverlay, openOverlay, exec, notify, theme, setShared, run, spaces, panes } from "herdr";
import { menuScroll } from "./views/menu-scroll.js";
import { openRebase } from "./rebase/rebase.js";
import { changeStash } from "./git/stash.js";
import { openStashes } from "./stash/manager.js";
import { DEL } from "./diff/diff.js";
import { commitPrompt, requestCommit, sendAgentPrompt } from "./ai/ai-commit.js";
import { providerItems, chooseProvider, checkBranch, trackCreation } from "./providers/provider-menu.js";
import { invalidateRequests } from "./providers/cache.js";
import { chooseCompare } from "./compare/compare.js";
import { tagItems, chooseTag, graphTagItems } from "./refs/tag-menu.js";
import { openHoldForm, openTagForm } from "./refs/tag-form.js";
import { openHoldManager } from "./refs/manager.js";
import { isHold } from "./refs/hold.js";
import { integrationItems, integrationRow, performIntegration } from "./refs/integration.js";
import { openCreate } from "./trees/create.js";

// `git switch` refused because another worktree has the branch checked out: show the tab whose
// pane is in that worktree instead. True when one was found and shown.
export function showWorktreeTab(out, on, branch) {
  const m = /already (?:used by worktree|checked out) at '([^']+)'/.exec(out);
  return m ? focusWorktree(m[1], on, branch) : false;
}

export function focusWorktree(dir, on, branch) {
  const inside = (c) => c === dir || Boolean(c?.startsWith(dir + "/"));
  const list = spaces().filter(s => (s.machine ?? null) === (on ?? null));
  const spaceOf = (tab) => list.find(s => s.tabs.some(t => t.id === tab));
  const candidates = panes().filter(p => p.terminal && inside(p.cwd) && spaceOf(p.tab));
  const pane = candidates.find(p => p.cwd === dir) ?? candidates[0];
  if (!pane) return false;
  const space = spaceOf(pane.tab), tab = space.tabs.find(t => t.id === pane.tab);
  run("space.select", { id: space.id });
  run("tab.select", { id: tab.id });
  run("pane.focus", { pane: pane.pane });
  notify({ title: `${branch} is open in ${space.name} · ${tab.name}`, body: `Its worktree: ${dir}`, level: "info", timeout: 4000 });
  return true;
}

// The tallest a menu gets; past it, its items scroll.
const MENU_MAX = 560;
const ABORT = {
  "cherry-pick": "use Continue for staged changes or Skip for an empty pick",
  rebase: "git rebase --continue, or git rebase --abort",
  merge: "git commit, or git merge --abort",
  revert: "git revert --continue, or git revert --abort",
  // Apply and pop leave conflicted files; a pop that conflicts keeps the stash.
  stash: "git add the files (a pop that conflicted keeps the stash)",
};

// Each item: a label and the git steps it runs, in order, stopping at the first failure.
function items(p) {
  if (p.menu === "tag") return tagItems(p);
  if (p.menu === "drop") {
    const { src, target } = p;
    return [
      { label: `Rebase ${src} on ${target.label}`, op: "rebase", done: `Rebased ${src} on ${target.label}`,
        steps: [["rebase", target.ref, src]] },
      // --no-edit: there is no terminal for git to open an editor in.
      { label: `Merge ${target.label} into ${src}`, op: "merge", done: `Merged ${target.label} into ${src}`,
        steps: [["switch", src], ["merge", "--no-edit", target.ref]] },
    ];
  }
  if (p.menu === "stash") {
    // Apply by object ID; destructive actions also check the displayed slot.
    const s = p.stash;
    return [
      { label: "Apply stash", op: "stash", done: `Applied ${s}`, body: p.subject, steps: [["stash", "apply", p.hash]] },
      { label: "Pop stash", op: "stash", done: `Popped ${s}`, body: p.subject, stashAction: "pop" },
      { label: "Copy stash SHA", op: "copy", copy: p.hash, separator: true },
      { label: "Open in Stash Manager…", op: "stashes" },
      { label: "Drop stash", op: "stash", done: `Dropped ${s}`, body: p.subject, stashAction: "drop",
        danger: true, separator: true, confirm: "Click again: delete this stash" },
    ];
  }
  if (p.menu === "work") {
    // Untracked files count as changes here, so both actions take them too; ignored files are left alone.
    return [
      // Hands the commit to an agent working in this repo (main.js picks it): the prompt is typed into its terminal.
      { label: `Ask ${p.agent?.name} to commit`, op: "ai", hidden: !p.agent, ask: commitPrompt(p.root),
        sent: `It stages and commits ${p.root.split("/").pop()}; it won't push.` },
      { label: "Stash all changes", op: "stash", done: "Stashed uncommitted changes", body: "Pop it from the stash row to bring them back.",
        steps: [["stash", "push", "--include-untracked"]], separator: Boolean(p.agent) },
      { label: "Stash Manager…", op: "stashes" },
    ].filter(it => !it.hidden).concat([
      { label: "Discard all changes", op: "discard", done: "Discarded uncommitted changes", body: "Tracked files reset to HEAD; untracked files deleted.",
        steps: [["reset", "--hard", "HEAD"], ["clean", "-fd"]], danger: true, separator: true,
        confirm: "Click again: discard every change, untracked files too" },
    ]);
  }
  if (p.menu === "commit") {
    const on = p.branch ?? "HEAD", to = p.short;
    // A merge commit needs a mainline: its first parent, as GitKraken does.
    const mainline = p.merge ? ["-m", "1"] : [];
    const list = [{ label: "Copy commit SHA", op: "copy", copy: p.hash }];
    if (p.integration) list.push(...integrationItems(p.integration));
    const holdLabel = p.compareLabel?.kind === "tag" && isHold(p.compareLabel.name);
    if (holdLabel) for (const row of p.tags ?? []) list.push(...graphTagItems(row, p.remote));
    // Show only one branch's history (git log <branch>), or every branch again.
    for (const b of p.filterable ?? []) if (b !== p.only) list.push({ label: `Show only ${b}`, op: "filter", filter: b });
    if (p.only) list.push({ label: "Show all branches", op: "filter", filter: null });
    const pinned = p.compareBase?.ref === p.hash;
    list.push({ label: pinned ? "Clear compare selection" : "Select for compare", op: "compare", action: "select", separator: true });
    if (p.compareBase && !pinned) list.push({ label: `Compare with selected · ${p.compareBase.label}`, op: "compare", action: "selected" });
    list.push({ label: "Compare with HEAD", op: "compare", action: "head" },
      { label: "Compare with working tree", op: "compare", action: "work" },
      { label: "Compare with branch…", op: "compare", action: "pickBranch" });
    list.push(...providerItems(p.targets));
    // Hands a branch to an agent working in this repo: it finds the main branch itself and targets it.
    (p.requests ?? []).forEach((b, n) => {
      const kind = b.host === "github" ? "pull request" : "merge request";
      list.push({ label: `Ask ${p.agent.name} to create a ${kind}${p.requests.length > 1 ? ` for ${b.name}` : ""}`, op: "ai",
        separator: n === 0, remote: b.remote, ask: requestPrompt(p.root, b), sent: `It opens a ${kind} for ${b.name} on ${b.remote}.` });
    });
    if (!p.head) list.push({ label: "Cherry pick commit", op: "cherry-pick", done: `Cherry-picked ${p.short}`, body: p.subject, separator: true,
      steps: [["cherry-pick", ...mainline, p.hash]] });
    // --no-edit: there is no terminal for git to open an editor in.
    list.push({ label: "Revert commit", op: "revert", done: `Reverted ${p.short}`, body: p.subject, separator: Boolean(p.head),
      steps: [["revert", "--no-edit", ...mainline, p.hash]] });
    list.push({ label: "Create branch here", op: "branch", prompt: "branch", separator: !p.head });
    list.push({ label: "New Worktree…", op: "tree" });
    list.push({ label: "Create tag here…", op: "newTag" });
    if (p.holdTarget) list.push({ label: "Hold for Release…", op: "newHold" });
    // Rewrite the current branch's commits after this one: pick, reword, squash or drop each, in a window.
    if (p.rebase) list.push({ label: `Interactive rebase ${on} onto ${p.short}…`, op: "rebase-i", separator: true });
    // Leaves every branch where it is; a later commit here belongs to no branch until one is made.
    if (!p.head) list.push({ label: `Checkout ${p.short} (detached HEAD)`, op: "checkout", done: `HEAD is now at ${p.short}`,
      body: "Detached: create a branch here before committing to keep your work.",
      steps: [["switch", "--detach", p.hash]], confirm: `Click again: detach HEAD at ${p.short}` });
    if (!p.head) list.push(
      { label: `Reset ${on} to ${to} — soft`, op: "reset", done: `Reset ${on} to ${to} (soft)`,
        body: "Later commits' changes are kept, staged.", steps: [["reset", "--soft", p.hash]], separator: true },
      { label: `Reset ${on} to ${to} — mixed`, op: "reset", done: `Reset ${on} to ${to} (mixed)`,
        body: "Later commits' changes are kept, unstaged.", steps: [["reset", "--mixed", p.hash]] },
      // Hard throws away commits and uncommitted work: it asks once more.
      { label: `Reset ${on} to ${to} — hard`, op: "reset", done: `Reset ${on} to ${to} (hard)`,
        body: "Later commits and uncommitted changes were discarded.", steps: [["reset", "--hard", p.hash]],
        danger: true, confirm: "Click again: discard commits and changes" });
    // Deleting a branch that isn't checked out: -d refuses unmerged work, so it's the safe default;
    // the remote one is gone for everyone, so it asks once more.
    (p.deletable ?? []).forEach((b, n) => {
      list.push({ label: `Delete ${b.name}`, op: "delete", done: `Deleted ${b.name}`, steps: [["branch", "-d", b.name]],
        danger: true, separator: n === 0, unmerged: b.name });
      if (b.remote) list.push({ label: `Delete ${b.name} and ${b.remote}/${b.name}`, op: "delete",
        done: `Deleted ${b.name} and ${b.remote}/${b.name}`, remote: true,
        steps: [["branch", "-d", b.name], ["push", b.remote, "--delete", b.name]],
        danger: true, unmerged: b.name, confirm: `Click again: delete ${b.remote}/${b.name} for everyone` });
    });
    // A remote branch: check it out as a local branch tracking it, or delete it on the remote.
    (p.remotes ?? []).forEach((b, n) => {
      list.push(b.local
        ? { label: `Switch to ${b.name}`, op: "checkout", done: `Switched to ${b.name}`, steps: [["switch", b.name]], separator: n === 0 }
        : { label: `Checkout ${b.ref} as ${b.name}`, op: "checkout", done: `Switched to ${b.name}`, body: `Tracking ${b.ref}`,
          steps: [["switch", "--track", "-c", b.name, b.ref]], separator: n === 0 });
      list.push({ label: `Delete ${b.ref} on ${b.remote}`, op: "delete", done: `Deleted ${b.ref}`,
        steps: [["push", b.remote, "--delete", b.name]], danger: true, confirm: `Click again: delete ${b.ref} for everyone` });
    });
    if (!holdLabel) for (const row of p.tags ?? []) list.push(...graphTagItems(row, p.remote));
    return list.filter(it => !it.hidden);
  }
  return [];
}

function open(p) {
  const list = items(p), seps = list.filter(it => it.separator).length;
  const extra = p.targets?.length === 1 && p.targets[0].branch ? 2 : 0;
  if (list.length) openOverlay({ mod: "git-tree", kind: "popup", width: p.integration ? 408 : 340,
    height: p.integration ? MENU_MAX : Math.min(MENU_MAX, 34 + (list.length + extra) * 31 + seps * 9), props: p });
}

export function openTagMenu(ctx, row, remote, provider, compareBase) {
  open({ ...ctx, menu: "tag", row, remote, provider, compareBase, hash: row.hash, short: row.name, subject: row.subject });
}

/** The right-click menu for a commit row. */
export function openCommitMenu(root, on, r, options) {
  open({ menu: "commit", root, on, ...options,
    hash: r.hash, short: r.short, subject: r.subject, head: r.head, merge: r.parents.length > 1, holdTarget: r.parents.length === 2 });
}

/** The menu after dropping branch `src` on `target` ({ ref, label }). */
export function openDropMenu(root, on, src, target) {
  open({ menu: "drop", root, on, src, target });
}

/** The right-click menu for a stash row. */
export function openStashMenu(root, on, r, common) {
  open({ menu: "stash", root, on, common, stash: r.stash, hash: r.hash, short: r.short, subject: r.subject });
}

/** The right-click menu for the uncommitted-changes row; `agent` ({ address, name }) can be asked to commit. */
export function openWorkMenu(root, on, counts, agent, common) {
  open({ menu: "work", root, on, common, counts, agent });
}

export function initMenu(v, cx) {
  v.at = 0; v.busy = null; v.confirming = -1; v.scroll = ScrollHandle.new();
  v.handle = cx.focus_handle();
  v.handle.focus();
  const p = props();
  v.list = items(p);
  if (p.targets?.length === 1 && p.targets[0].branch) checkBranch(v, p, p.targets[0], cx);
}

export function closeMenu(v) {
  v.closed = true;
  v.input?.release(); v.scroll.release();
}

// Runs here, then closes: closing first would cancel the git calls.
function choose(v, i, cx) {
  if (v.busy || v.closed) return;
  if (v.confirming !== i) { v.force = null; v.confirming = -1; }
  const p = props(), it = v.force ?? (v.page?.items ?? v.list)[i];
  if (!it || it.disabled) return;
  if (it.op === "stashes") {
    openStashes(p.root, p.on, p.hash, p.stash);
    return closeOverlay(p.overlay);
  }
  if (it.op === "provider") return chooseProvider(v, p, it, cx);
  if (it.op === "compare") return chooseCompare(p, it.action);
  if (it.op === "back") {
    v.page = null; v.at = 0; v.scroll.scroll_to_item(0); cx.notify();
    return;
  }
  if (it.op === "tree") {
    const label = p.compareLabel;
    const ref = label?.kind === "local" ? `refs/heads/${label.name}` : label?.kind === "remote" ? `refs/remotes/${label.name}` : undefined;
    openCreate({root:p.root,on:p.on},{ref,hash:p.hash});
    return closeOverlay(p.overlay);
  }
  if (it.op === "newHold" || it.op === "holds") {
    if (it.op === "newHold") openHoldForm(p, p.hash);
    else openHoldManager(p, it.name);
    return closeOverlay(p.overlay);
  }
  if (it.op === "newTag") {
    openTagForm({ root: p.root, on: p.on }, p.hash);
    return closeOverlay(p.overlay);
  }
  if (it.op === "tag") return chooseTag(v, p, it, i, cx);
  if (it.confirm && v.confirming !== i) { v.confirming = i; v.at = i; cx.notify(); return; }
  if (it.op === "integrate") return performIntegration(v, p, it, cx);
  if (it.prompt) return askName(v, cx);
  if (it.copy) {
    cx.write_to_clipboard(it.copy);
    notify({ title: v.page ? "Copied command" : p.menu === "tag" ? "Copied" : "Copied SHA", body: it.copy, level: "success", timeout: 2500 });
    return closeOverlay(p.overlay);
  }
  if (it.op === "filter") {
    setShared("git-tree.only", it.filter ? { root: p.root, on: p.on, ref: it.filter } : null);
    return closeOverlay(p.overlay);
  }
  if (it.op === "rebase-i") {
    openRebase(p.root, p.on, { hash: p.hash, short: p.short, subject: p.subject }, p.branch);
    return closeOverlay(p.overlay);
  }
  if (it.op === "ai") return askAgent(v, p, it, cx);
  // The shipped worktree dialog removes it (closing its space, warning about uncommitted work); Delete runs again after.
  // It closes the space it's given: only one that is that worktree's (its first terminal is there).
  if (it.worktree) {
    const dir = it.worktree, all = panes();
    const space = spaces().find(s => (s.machine ?? null) === (p.on ?? null) && (c => c === dir || Boolean(c?.startsWith(dir + "/")))(
      all.find(q => q.terminal && s.tabs.some(t => t.id === q.tab))?.cwd));
    openOverlay({ mod: "worktree", kind: "dialog", width: 440, height: 260,
      props: { space: space?.id, folder: dir, machine: p.on ?? null, action: "remove" } });
    return closeOverlay(p.overlay);
  }
  v.busy = it.label; v.force = null;
  cx.spawn(async (cx) => {
    try {
      if (it.stashAction) await changeStash(p, it.stashAction);
      else for (const args of it.steps) {
        // Pushes never prompt: a credential prompt would hang with no terminal to answer it.
        const r = await exec("env", ["GIT_TERMINAL_PROMPT=0", "git", ...args], { cwd: p.root, on: p.on, timeout: 120000 });
        if (r.code === 0) {
          if (it.op === "delete" && args[0] === "push") invalidateRequests(p.root, p.on, args[1]);
          continue;
        }
        const out = (r.stderr || r.stdout).trim().split("\n").slice(0, 6).join("\n");
        // -d refused: the branch has commits no other branch has. Offer -D, asked once more.
        if (it.unmerged && args[1] === "-d" && /not fully merged/i.test(out)) {
          v.force = { ...it, steps: it.steps.map(s => s[1] === "-d" ? ["branch", "-D", s[2]] : s),
            confirm: `Not merged — click again to delete ${it.unmerged} anyway` };
          v.confirming = i; v.keepOpen = true;
          return;
        }
        // The branch is checked out in another worktree: offer to remove that worktree first.
        const used = /(?:used by worktree|checked out) at '([^']+)'/.exec(out);
        if (it.unmerged && args[0] === "branch" && used) {
          v.force = { ...it, worktree: used[1], confirm: `Checked out in ${used[1].split("/").pop()} — click again to remove that worktree` };
          v.confirming = i; v.keepOpen = true;
          return;
        }
        if (args[0] === "switch" && showWorktreeTab(out, p.on, args[args.length - 1])) return;
        // Git also suggests --skip on unresolved conflicts. Only an empty result suggests both.
        if (it.op === "cherry-pick" && r.stderr.includes("--allow-empty") && r.stderr.includes("cherry-pick --skip")) {
          notify({ title: "Empty cherry-pick", body: "Review your changes in Git Tree. Skip this commit if no changes are needed.", level: "warning" });
          return;
        }
        const conflict = /conflict/i.test(out);
        notify({
          title: conflict ? `${it.label}: conflicts` : `${it.label} failed`,
          body: conflict ? `${out}\n\nResolve, then ${ABORT[it.op]}.` : out,
          level: conflict ? "warning" : "error", timeout: 15000,
        });
        return;
      }
      notify({ title: it.done, body: it.body, level: "success" });
    } catch (e) {
      notify({ title: `${it.label} failed`, body: String(e?.message ?? e), level: "error" });
    } finally {
      if (it.op === "stash") setShared("git-tree.stashesChanged", { root: p.root, on: p.on, common: p.common, seq: Date.now() });
      v.busy = null;
      if (v.keepOpen) { v.keepOpen = false; if (!v.closed) cx.notify(); } else closeOverlay(p.overlay);
    }
  });
  cx.notify();
}


// A pull request (GitHub, gh) or merge request (GitLab, glab) for branch `name`: the agent picks the main branch as its target.
function requestPrompt(root, { remote, name, host }) {
  const gh = host === "github", kind = gh ? "pull request" : "merge request", base = gh ? "base" : "target";
  return `Create a ${kind} on ${gh ? "GitHub" : "GitLab"} for branch ${name} in ${root}. ` +
    `Work out the repository's main branch yourself (the default branch of ${remote}, e.g. from ${gh ? "gh" : "glab"} repo view ` +
    `or git symbolic-ref refs/remotes/${remote}/HEAD) and use it as the ${base} branch; if ${name} is that main branch, stop and say so. ` +
    `Push ${name} to ${remote} first if ${remote} doesn't have its latest commits. ` +
    `Write the title and description from its commits and diff against the ${base} branch, in the language of git log, ` +
    `and create it with ${gh ? "gh pr create" : "glab mr create"}. If one is already open for ${name}, give its link instead. Do not merge it.`;
}

// Typed into the agent's terminal and submitted; hc send waits for a draft someone is still typing there.
function askAgent(v, p, it, cx) {
  const a = p.agent;
  v.busy = it.label;
  cx.spawn(async (cx) => {
    try {
      if (p.menu === "work") await requestCommit(p.root, a);
      else {
        await sendAgentPrompt(a, it.ask);
        trackCreation(p.root, p.on, it.remote, a.address);
      }
      notify({ title: `Sent to ${a.name}`, body: it.sent, level: "success" });
    } catch (e) {
      notify({ title: `Couldn't reach ${a.name}`, body: String(e?.message ?? e), level: "error" });
    } finally { v.busy = null; closeOverlay(p.overlay); }
  });
  cx.notify();
}

function askName(v, cx) {
  v.naming = true; v.error = null;
  v.input = InputState.new({ placeholder: "new-branch-name" });
  v.input.on("submit", (_e, cx) => createNamed(v, cx));
  v.input.on("change", (_e, cx) => { if (v.error) { v.error = null; cx.notify(); } });
  v.input.focus();
  cx.notify();
}

function createNamed(v, cx) {
  const p = props(), name = v.input.value().trim();
  if (!name || v.busy) return;
  v.busy = name; cx.notify();
  cx.spawn(async (cx) => {
    try {
      const r = await exec("git", ["switch", "-c", name, p.hash], { cwd: p.root, on: p.on });
      if (r.code !== 0) { v.error = (r.stderr || r.stdout).trim().split("\n")[0]; return; }
      setShared("git-tree.branchesChanged", { root: p.root, on: p.on, seq: Date.now() });
      notify({ title: `Created and switched to ${name}`, body: `At ${p.short} · now checked out`, level: "success" });
      closeOverlay(p.overlay);
    } catch (e) { v.error = String(e?.message ?? e); }
    finally { v.busy = null; if (!v.closed) cx.notify(); }
  });
}

function renderName(v, t, p) {
  return v_flex().id("git-tree-menu").track_focus(v.handle).w_full().min_h(0).p(8).gap(6).bg(t.popover).text_size(12.8)
    .on_key_down((e, cx) => { if (e.key === "escape") { closeOverlay(p.overlay); cx.stop_propagation(); } })
    .child(div().text_size(11).text_color(t.dim).truncate().child(`New branch at ${p.short} · ${p.subject ?? ""}`))
    .child(div().h(30).px(9).flex().items_center().rounded(7).border_1().border_color(v.error ? DEL : t.accent)
      .child(Input.new(v.input).w_full().h_full().text_size(12.8).text_color(t.foreground)))
    .child(div().text_size(11).truncate().text_color(v.error ? DEL : t.dim)
      .child(v.error ?? (v.busy ? `Creating ${v.busy}…` : "Enter creates & switches · Esc cancels")));
}

export function renderMenu(v, _cx) {
  const t = theme(), p = props() ?? {}, list = v.page?.items ?? v.list;
  if (v.naming) return renderName(v, t, p);
  const c = p.counts ?? {}, work = [["! ", c.conflicts], ["+", c.added], ["~", c.modified], ["−", c.deleted]].filter(([, n]) => n > 0).map(([s, n]) => s + n).join(" ");
  const title = p.menu === "drop" ? `${p.src} → ${p.target?.label}` : p.menu === "stash" ? `${p.stash} · ${p.subject ?? ""}`
    : p.menu === "work" ? `Uncommitted changes · ${work}` : `${p.short} · ${p.subject ?? ""}`;
  return v_flex().id("git-tree-menu").track_focus(v.handle).w_full().min_h(0).p(5).bg(t.popover).text_size(12.8)
    .on_key_down((e, cx) => {
      if (!list.length) return;
      // Moving away disarms a pending hard reset.
      if (e.key === "down") { v.at = (v.at + 1) % list.length; v.confirming = -1; v.force = null; v.scroll.scroll_to_item(v.at); }
      else if (e.key === "up") { v.at = (v.at + list.length - 1) % list.length; v.confirming = -1; v.force = null; v.scroll.scroll_to_item(v.at); }
      else if (e.key === "enter") choose(v, v.at, cx);
      else if (e.key === "escape") closeOverlay(p.overlay);
      else return;
      cx.notify();
    })
    .child(div().flex_none().px(8).pt(3).pb(5).text_size(11).text_color(t.dim).truncate()
      .child(v.checkingHost ? `Checking ${v.checkingHost}…` : v.page?.title ?? title))
    .child(menuScroll("git-tree-menu-items", v.scroll, MENU_MAX - 34, list.map((it, i) => it.op === "integrate"
      ? integrationRow(v, t, it, i, cx => choose(v, i, cx))
      : v_flex().flex_none()
      .when(Boolean(it.separator), el => el.child(div().mx(7).my(4).h(1).bg(t.border)))
      .child(h_flex().id(`gm-${i}-${it.op}-${it.action ?? ""}`).h(it.detail ? 48 : 31).flex_none().px(8).gap(9).rounded(7).items_center()
        .text_color(v.busy ? t.dim : it.danger ? DEL : t.foreground)
        .when(i === v.at, el => el.bg(v.confirming === i ? DEL + "33" : t.selected)).hover(s => s.bg(t.hover))
        .on_click((_e, cx) => choose(v, list.indexOf(it), cx))
        .child(v_flex().flex_1().min_w(0).gap(2)
          .child(div().truncate().when(v.confirming === i, el => el.font_semibold())
            .child(v.busy === it.label ? `${it.label}…` : v.confirming === i ? (v.force?.confirm ?? it.confirm) : it.label))
          .when(Boolean(it.detail), el => el.child(div().text_size(11).text_color(t.muted).truncate().child(it.detail))))))));
}
