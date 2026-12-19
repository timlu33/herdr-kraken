import { InputState, TextareaState, EditorState } from "gpui-base";
import { checking, closeOverlay, exec, props, shared, setShared } from "herdr";
import { repoAgent } from "./ai-commit.js";
import { startRequestDraft, pollDraft, cancelDraft, interruptDraft } from "./ai-draft.js";
import { metadataOptions, projectOptions } from "./providers/create.js";
import { inspectSource, previewDiff, remoteHead, templates } from "./providers/prepare.js";
import { submitRequest } from "./providers/submit.js";
import { initialOptions, parseRules, preferredBase, requestFields } from "./request-form.js";
export { renderRequest } from "./request-view.js";

const message = e => e?.message ?? String(e);
const fields = { assignees: "Assignees", reviewers: "Reviewers", labels: "Labels", milestone: "Milestone" };

export function initRequest(v, cx) {
  const { root, on, target, local } = props();
  v.ctx = { root, on, target, local, isCurrent: () => !v.closed };
  v.noun = target.provider === "gitlab" ? "Merge Request" : "Pull Request";
  v.agent = repoAgent(root, on);
  v.handle = cx.focus_handle(); v.handle.focus();
  v.title = InputState.new({ placeholder: "Request title" });
  v.description = TextareaState.new({ rows: 7, placeholder: "Describe the changes in Markdown" });
  v.search = InputState.new({ placeholder: "Search…" });
  v.rules = TextareaState.new({ rows: 9 });
  v.title.on("change", (_e, cx) => changed(v, cx));
  v.description.on("change", (_e, cx) => changed(v, cx));
  v.search.on("change", (_e, cx) => filter(v, cx));
  v.search.on("submit", (_e, cx) => { if (v.picker?.visible.length === 1) select(v, v.picker.visible[0], cx); });
  v.draftKey = JSON.stringify(["request", on, root, target.provider, target.host, target.project, target.remote, target.branch, local]);
  v.projects = []; v.options = initialOptions({}); v.templates = []; v.metadata = new Map();
  v.fields = fields;
  v.action = (name, cx, item) => action(v, name, cx, item);
  if (checking()) return;
  const saved = localStorage.getItem(v.draftKey);
  if (saved) {
    v.saved = JSON.parse(saved);
    v.title.set_value(v.saved.title); v.description.set_value(v.saved.description);
  }
  load(v, cx);
}

export async function closeRequest(v) {
  v.closed = true;
  for (const state of [v.title, v.description, v.rules, v.search, v.preview]) state?.release();
  if (v.aiRequest) await cancelDraft(v.aiRequest);
}

// The draft stays private to this mod. Only non-sensitive branch preferences
// need to cross views with different source-branch props.
function save(v) {
  if (v.closed || !v.project || v.result) return;
  const { base, baseProject } = v.ctx;
  v.saved = { base, baseProject, id: v.project.id, title: v.title.value(), description: v.description.value(),
    options: v.options, template: v.template, sourceSha: v.snapshot?.sourceSha, baseSha: v.snapshot?.baseSha };
  localStorage.setItem(v.draftKey, JSON.stringify(v.saved));
}

function changed(v, cx) {
  if (v.busy || v.closed || v.result) return;
  v.confirm = null; save(v); cx.notify();
}

function perform(v, cx, label, task) {
  if (v.busy || v.closed) return;
  v.busy = label; v.error = null; v.confirm = null; cx.notify();
  cx.spawn(async cx => {
    try { await task(cx); }
    catch (e) { v.error = message(e) + (e.command ? ` · ${e.command}` : ""); }
    finally {
      v.busy = null;
      if (!v.closed) cx.notify();
    }
  });
}

function preferenceKey(ctx, project) {
  const { target, root, on } = ctx;
  return "git-tree.targets." + JSON.stringify([on, root, target.provider, target.host, target.project, project.project]);
}

function load(v, cx) {
  v.snapshot = null; v.existing = null; v.metadata.clear();
  perform(v, cx, "Loading branches…", async () => {
    const projects = await projectOptions(exec, v.ctx);
    if (v.closed) return;
    v.projects = projects;
    v.ctx.sourceId = projects[0].id;
    const saved = v.saved;
    const project = projects.find(p => p.project === saved?.baseProject && p.id === saved.id) ?? projects[0];
    const prefs = shared(preferenceKey(v.ctx, project)) ?? {};
    const head = !project.defaultBranch && project === projects[0] ? await remoteHead(exec, v.ctx) : null;
    if (v.closed) return;
    const base = saved ? (project.id === saved.id && project.branches.includes(saved.base) ? saved.base : "")
      : preferredBase(project, v.ctx.target, prefs, head);
    if (saved && project.id === saved.id) {
      v.options = saved.options; v.template = saved.template;
    } else v.options = initialOptions(project);
    await compare(v, project, base);
  });
}

async function compare(v, project, base) {
  const { target } = v.ctx;
  v.snapshot = null; v.existing = null; v.templates = []; v.note = null;
  if (v.project && v.project.id !== project.id) {
    v.metadata.clear(); v.options = initialOptions(project); v.template = null;
  }
  if (project.squashLocked) v.options.squash = project.squash;
  v.project = project;
  Object.assign(v.ctx, { baseProject: project.project, baseId: project.id, base });
  if (!base || (target.project === project.project && target.branch === base)) throw new Error("Select a different target branch.");
  const snapshot = await inspectSource(exec, v.ctx);
  if (v.closed) return;
  const choices = await templates(exec, v.ctx, snapshot);
  if (v.closed) return;
  const previous = v.saved;
  v.snapshot = snapshot; v.templates = choices;
  if (!previous && !v.title.value() && snapshot.commitCount === 1) v.title.set_value(snapshot.subject);
  if (!previous && !v.description.value()) {
    const defaultTemplate = choices.find(t => /^(default|pull_request_template)(\.md)?$/i.test(t.name)) ?? (choices.length === 1 ? choices[0] : null);
    if (defaultTemplate) { v.template = defaultTemplate.name; v.description.set_value(defaultTemplate.body); }
  }
  if (previous && (previous.sourceSha !== snapshot.sourceSha || previous.baseSha !== snapshot.baseSha)) {
    v.note = "Comparison changed. Review the draft against the new diff.";
  }
}

function picker(v, field, title, items, cx) {
  v.picker = { field, title, items, visible: items, selected: v.options[field]?.slice() ?? [] };
  v.search.set_value(""); v.search.focus(); cx.notify();
}

function filter(v, cx) {
  if (!v.picker) return;
  const q = v.search.value().trim().toLowerCase();
  v.picker.visible = q ? v.picker.items.filter(it => it.label.toLowerCase().includes(q)) : v.picker.items;
  cx.notify();
}

function back(v, cx) {
  v.preview?.release(); v.preview = null;
  v.picker = null; v.editRules = false; v.confirm = null; v.error = null;
  v.handle.focus(); cx.notify();
}

function select(v, item, cx) {
  const { field, selected } = v.picker;
  if (field === "base") {
    back(v, cx);
    return perform(v, cx, "Comparing branches…", async () => {
      await compare(v, item.project, item.base);
      if (v.closed) return;
      const key = preferenceKey(v.ctx, item.project);
      setShared(key, { ...shared(key), last: item.base });
      save(v);
    });
  }
  if (field === "template") {
    if (v.description.value() && v.confirm !== item) { v.confirm = item; cx.notify(); return; }
    v.template = item.name; v.description.set_value(item.body);
    back(v, cx); save(v); return;
  }
  const i = selected.findIndex(x => x.id === item.id);
  if (i >= 0) selected.splice(i, 1);
  else {
    if (field === "milestone") selected.length = 0;
    selected.push(item);
  }
  cx.notify();
}

async function generate(v, cx) {
  const request = await startRequestDraft(v.ctx, v.agent, v.snapshot, v.description.value());
  if (v.closed) return cancelDraft(request);
  v.aiRequest = request; cx.notify();
  try {
    while (!v.closed && v.aiRequest === request) {
      await cx.sleep(1000);
      if (v.closed || v.aiRequest !== request) return;
      const result = await pollDraft(request);
      if (v.closed || v.aiRequest !== request) return;
      if (!result) continue;
      v.aiRequest = null;
      if (result.error) throw new Error(result.error);
      v.undo = { title: v.title.value(), description: v.description.value() };
      v.title.set_value(result.title); v.description.set_value(result.description); save(v);
      return;
    }
  } finally {
    if (v.aiRequest === request) { v.aiRequest = null; await cancelDraft(request); }
  }
}

function submit(v, cx) {
  const snapshot = v.snapshot;
  if (!snapshot || !v.title.value().trim()) return;
  if (snapshot.needsPush && v.confirm !== "push") { v.confirm = "push"; cx.notify(); return; }
  const form = requestFields(v.title.value(), v.description.value(), v.options);
  const confirmed = v.confirm === "push";
  save(v);
  perform(v, cx, "Checking branches and submitting…", async () => {
    const result = await submitRequest(exec, v.ctx, form, snapshot, confirmed);
    if (v.closed) return;
    if (result.existing) { v.existing = result; v.error = "A request for this source and target is already open."; return; }
    v.result = result; localStorage.removeItem(v.draftKey);
  });
}

function action(v, name, cx, item) {
  if (v.closed) return;
  if (name === "cancelAI" && v.aiRequest && !v.stopping) {
    const request = v.aiRequest;
    v.stopping = true; cx.notify();
    cx.spawn(async cx => {
      try {
        await interruptDraft(v.agent);
        if (v.aiRequest === request) { v.aiRequest = null; await cancelDraft(request); }
      } catch (e) { v.error = message(e); }
      finally { v.stopping = false; if (!v.closed) cx.notify(); }
    });
    return;
  }
  if (v.busy || v.stopping) return;
  switch (name) {
    case "close": return closeOverlay(props().overlay);
    case "back": return back(v, cx);
    case "refresh": return load(v, cx);
    case "submit": return submit(v, cx);
    case "ai": return perform(v, cx, "Generating draft…", cx => generate(v, cx));
    case "undo":
      v.title.set_value(v.undo.title); v.description.set_value(v.undo.description); v.undo = null;
      return changed(v, cx);
    case "diff": return perform(v, cx, "Loading changes…", async () => {
      const value = await previewDiff(exec, v.ctx, v.snapshot);
      if (!v.closed) v.preview = EditorState.new({ value, language: "diff", readonly: true, folding: false, line_numbers: false });
    });
    case "rules":
      v.rules.set_value(shared(preferenceKey(v.ctx, v.project))?.rules ?? "");
      v.editRules = true; v.rules.focus(); cx.notify(); return;
    case "saveRules": {
      const rules = v.rules.value().trim(), key = preferenceKey(v.ctx, v.project);
      try {
        for (const rule of parseRules(rules)) if (!v.project.branches.includes(rule.base)) throw new Error(`Unknown target: ${rule.base}`);
        setShared(key, { ...shared(key), rules }); back(v, cx);
      } catch (e) { v.error = message(e); cx.notify(); }
      return;
    }
    case "base": return picker(v, name, "Target branch", v.projects.flatMap(project => project.branches
      .filter(base => project.project !== v.ctx.target.project || base !== v.ctx.target.branch)
      .map(base => ({ project, base, label: `${project.project}  →  ${base}` }))), cx);
    case "template": return picker(v, name, "Description template", v.templates.map(t => ({ ...t, label: t.name })), cx);
    case "select": return select(v, item, cx);
    case "apply":
      v.options[v.picker.field] = v.picker.selected; back(v, cx); save(v); return;
    case "toggle":
      v.options[item] = !v.options[item]; return changed(v, cx);
    default:
      if (v.metadata.has(name)) return picker(v, name, fields[name], v.metadata.get(name), cx);
      perform(v, cx, `Loading ${fields[name]}…`, async cx => {
        const choices = await metadataOptions(exec, v.ctx, name);
        if (v.closed) return;
        v.metadata.set(name, choices); picker(v, name, fields[name], choices, cx);
      });
  }
}
