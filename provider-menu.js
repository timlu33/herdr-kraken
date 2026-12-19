import { agents, exec, closeOverlay, openOverlay, notify } from "herdr";
import { providers, findRequests } from "./providers/index.js";
import { webLink } from "./providers/remote.js";
import { invalidateRequests } from "./providers/cache.js";

// Sending a prompt isn't proof of creation. Discard any snapshot taken while
// the agent was working once it settles, without polling the provider.
const creations = new Map();
export function trackCreation(root, on, remote, address) {
  invalidateRequests(root, on, remote);
  creations.set(JSON.stringify([root, on, remote, address]), { root, on, remote, address });
}

function settleCreations() {
  if (!creations.size) return;
  const active = agents();
  for (const [key, job] of creations) {
    const agent = active.find(a => a.address === job.address);
    if (agent?.status === "working" || agent?.status === "blocked") continue;
    invalidateRequests(job.root, job.on, job.remote);
    creations.delete(key);
  }
}

export function providerItems(targets) {
  if (!targets?.length) return [];
  const single = targets.every(t => t.provider === targets[0].provider);
  const name = single ? providers[targets[0].provider].name : "GitLab / GitHub";
  const items = [];
  const add = (action, label, choices) => items.push({ op: "provider", action, targets: choices,
    label: choices.length > 1 ? `${label}…` : label, separator: !items.length });
  if (targets[0].branch) {
    if (targets.length > 1) add("select", "Choose branch / remote", targets);
    add("branch", `Open Branch on ${name}`, targets);
  }
  const repos = [...new Map(targets.map(t => [t.remote, t])).values()];
  add("commit", `Open Commit on ${name}`, repos);
  add("repository", `Open Repository on ${name}`, repos);
  return items;
}

function page(v, title, items, cx) {
  v.page = { title, items: [...items, { op: "back", label: "Back to commit menu", separator: true }] };
  v.at = 0; v.confirming = -1; v.force = null;
  v.scroll.scroll_to_item(0); cx.notify();
}

function finish(p, action, url, cx) {
  if (action === "copy") {
    cx.write_to_clipboard(url);
    notify({ title: "Copied request URL", level: "success", timeout: 2500 });
  } else cx.open_url(url);
  closeOverlay(p.overlay);
}

// Resolve once per popup. Never send an ambiguous local branch to every remote.
export function checkBranch(v, p, target, cx, submenu = false) {
  settleCreations();
  const { name, prefix, kind } = providers[target.provider];
  v.checkingHost = name;
  cx.spawn(async cx => {
    let actions = [];
    try {
      const matches = await findRequests(exec, target, p.root, p.on);
      if (matches.length) {
        const choices = matches.map(r => ({ op: "provider", url: r.url, label: `${prefix}${r.number} · ${r.state} · ${r.title}`,
          detail: `→ ${r.target} · ${r.project}` }));
        const request = (action, label) => ({ op: "provider", action, label: choices.length > 1 ? `${label}…` : label,
          url: choices.length === 1 ? choices[0].url : null, choices });
        actions = [request("view", `View ${kind} on ${name}`), request("copy", `Copy ${kind} URL`)];
      } else {
        const noun = kind === "MR" ? "Merge Request" : "Pull Request";
        actions = [{ op: "provider", action: "create", target,
          label: `${target.unpublished ? "Push & " : ""}Create ${noun}…` }];
      }
    } catch (e) {
      actions.push({ op: "provider", label: `${name} connection help…`, error: e, target });
    }
    v.checkingHost = null;
    if (submenu) {
      v.busy = null;
      page(v, target.branch, actions, cx);
    } else {
      // Keep keyboard selection and any armed confirmation on the same command.
      const i = v.list.findIndex(it => it.action === "branch");
      actions[0].separator = true;
      v.list[i].separator = false;
      v.list.splice(i, 0, ...actions);
      if (v.at >= i) v.at += actions.length;
      if (v.confirming >= i) v.confirming += actions.length;
    }
    cx.notify();
  });
}

export function chooseProvider(v, p, item, cx) {
  const { action, targets } = item;
  if (action === "create") {
    const { local, unpublished, ...source } = item.target;
    closeOverlay(p.overlay);
    return openOverlay({ mod: "git-tree", kind: "window", width: 760, height: 680,
      key: "git-tree-create", props: { createRequest: true, root: p.root, on: p.on ?? null, target: source, local } });
  }
  if (item.url) return finish(p, action, item.url, cx);
  if (item.choices) return page(v, item.label, item.choices.map(choice => ({ ...choice, action })), cx);
  if (item.error) {
    const { error, target } = item, items = [];
    if (error.command) items.push({ label: "Copy command", copy: error.command, detail: error.command });
    if (error.url) items.push({ op: "provider", label: "Open installation guide", url: error.url });
    items.push({ op: "provider", action: "select", targets: [target], label: "Retry", detail: `${p.on || "This computer"} · ${target.host}` });
    return page(v, error.message, items, cx);
  }
  if (targets.length > 1) {
    return page(v, item.label, targets.map(t => ({ op: "provider", action, targets: [t],
      label: t.branch && action !== "commit" && action !== "repository" ? `${t.remote}/${t.branch}` : t.remote,
      detail: `${t.host}/${t.project}` })), cx);
  }
  const target = targets[0];
  if (action !== "select") return finish(p, action, webLink(target, action, p.hash), cx);
  v.busy = item.label;
  checkBranch(v, p, target, cx, true);
  cx.notify();
}
