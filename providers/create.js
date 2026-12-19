import { providerClient } from "./index.js";
import { urlPath } from "./remote.js";

const parentOf = (lab, source) => lab ? source.forked_from_project : source.parent;
const projectName = (lab, data) => lab ? data?.path_with_namespace : data?.full_name;
const validId = id => Number.isSafeInteger(id) && id > 0;

function checkCurrent(ctx) {
  if (ctx.isCurrent && !ctx.isCurrent()) throw new Error("The selection changed. Review the request again.");
}

async function readProject(client, project, expectedId) {
  const data = await client.api(client.repoPath(project));
  const name = projectName(client.lab, data);
  if (!validId(data?.id) || (expectedId != null && data.id !== expectedId) ||
      (name && name.toLowerCase() !== project.toLowerCase())) {
    throw new Error("Project changed or could not be identified. Refresh and reopen the form.");
  }
  return data;
}

export async function projectOptions(exec, ctx) {
  const client = providerClient(exec, ctx), { lab, repoPath, pages } = client;
  const project = ctx.target.project;
  await client.auth();
  const source = await readProject(client, project, ctx.sourceId);
  const parent = parentOf(lab, source), upstream = projectName(lab, parent);
  async function options(name, data) {
    const branches = [];
    const path = `${repoPath(name)}/${lab ? "repository/branches" : "branches"}`;
    for await (const rows of pages(path)) {
      checkCurrent(ctx);
      for (const row of rows) branches.push(row.name);
    }
    const policy = lab && data.squash_option;
    return { project: name, id: data.id, defaultBranch: data.default_branch ?? null, branches,
      squash: policy === "always" || policy === "default_on" ? true : policy === "never" || policy === "default_off" ? false : null,
      squashLocked: policy === "always" || policy === "never",
      removeSource: lab ? data.remove_source_branch_after_merge ?? null : null };
  }
  const projects = [options(project, source)];
  if (upstream) projects.push(readProject(client, upstream, parent.id).then(data => options(upstream, data)));
  return Promise.all(projects);
}

export async function metadataOptions(exec, ctx, field) {
  const { lab, repoPath, pages } = providerClient(exec, ctx);
  const endpoint = {
    assignees: lab ? "members/all" : "assignees",
    reviewers: lab ? "members/all" : "collaborators",
    labels: "labels",
    milestone: lab ? "milestones?state=active&include_ancestors=true" : "milestones?state=open",
  }[field];
  const options = [];
  for await (const rows of pages(`${repoPath(ctx.baseProject)}/${endpoint}`)) {
    checkCurrent(ctx);
    for (const row of rows) {
      if (field === "labels") options.push({ id: row.name, label: row.name });
      else if (field === "milestone") options.push({ id: lab ? row.id : row.number, label: row.title });
      else if (!lab) options.push({ id: row.login, label: `@${row.login}` });
      else if (row.state === "active" && !row.expired) {
        options.push({ id: row.id, label: row.name ? `${row.name} (@${row.username})` : `@${row.username}` });
      }
    }
  }
  return options;
}

// Re-read the fork relationship even if the form was opened from a cached menu.
async function selection(client, ctx) {
  const { target, baseProject, base } = ctx;
  const { project, branch, host } = target, fork = project !== baseProject;
  if (!base || !branch || (!fork && base === branch)) throw new Error("Select a different target branch.");
  const source = await readProject(client, project, ctx.sourceId);
  const destination = fork ? parentOf(client.lab, source) : source;
  if (fork && projectName(client.lab, destination) !== baseProject) {
    throw new Error("Target is no longer the fork parent. Refresh and reopen the form.");
  }
  const baseId = destination.id ?? (await readProject(client, baseProject)).id;
  if (!validId(baseId) || (ctx.baseId != null && ctx.baseId !== baseId)) {
    throw new Error("Target project changed. Refresh and reopen the form.");
  }
  if (ctx.baseProject !== baseProject || ctx.base !== base || ctx.target.project !== project ||
      ctx.target.branch !== branch || ctx.target.host !== host) {
    throw new Error("The selection changed. Review the request again.");
  }
  checkCurrent(ctx);
  return { fork, sourceId: source.id, baseId };
}

function requestLink(ctx, row) {
  const { target, baseProject } = ctx, lab = target.provider === "gitlab";
  const number = lab ? row?.iid : row?.number, url = lab ? row?.web_url : row?.html_url;
  const expected = `https://${target.host}/${urlPath(baseProject)}/${lab ? "-/merge_requests" : "pull"}/${number}`;
  if (!validId(number) || typeof url !== "string" || url.toLowerCase() !== expected.toLowerCase()) {
    throw new Error("Unexpected request link from the provider.");
  }
  return { url, number };
}

// Called immediately before a push and again before creation. Never use the
// menu's hour-long snapshot, even for a previous negative result.
export async function duplicate(exec, ctx) {
  const client = providerClient(exec, ctx), { lab, repoPath, pages } = client;
  await client.auth();
  const { sourceId, baseId } = await selection(client, ctx);
  const { target, baseProject, base } = ctx;
  const source = target.branch, owner = target.project.split("/")[0];
  const state = lab ? "opened" : "open";
  const path = lab
    ? `merge_requests?state=${state}&scope=all&source_branch=${encodeURIComponent(source)}&target_branch=${encodeURIComponent(base)}`
    : `pulls?state=${state}&head=${encodeURIComponent(`${owner}:${source}`)}&base=${encodeURIComponent(base)}`;
  for await (const rows of pages(`${repoPath(baseProject)}/${path}`)) {
    checkCurrent(ctx);
    for (const row of rows) {
      if (!row?.state) throw new Error("Cannot verify open requests. Refresh and try again.");
      if (row.state !== state || row.merged_at) continue;
      if (lab ? row.source_project_id === null : row.head?.repo === null) continue; // Deleted fork.
      const from = lab ? row.source_project_id : row.head?.repo?.id;
      const to = lab ? row.target_project_id : row.base?.repo?.id;
      const head = lab ? row.source_branch : row.head?.ref, targetBranch = lab ? row.target_branch : row.base?.ref;
      if (!validId(from) || !head || !targetBranch) throw new Error("Incomplete request identity. Refresh and try again.");
      if (from !== sourceId || (to != null && to !== baseId) || head !== source || targetBranch !== base) continue;
      return requestLink(ctx, row);
    }
  }
  return null;
}

function gitlabBody(ctx, form, baseId) {
  const { title, description, draft, assignees, reviewers, labels, milestone, squash, removeSource } = form;
  const prefix = draft && !/^(?:draft:|\[draft\]|\(draft\))/i.test(title) ? "Draft: " : "";
  const body = { source_branch: ctx.target.branch, target_branch: ctx.base, title: prefix + title };
  if (ctx.target.project !== ctx.baseProject) body.target_project_id = baseId;
  if (description != null) body.description = description;
  if (assignees?.length) body.assignee_ids = assignees;
  if (reviewers?.length) body.reviewer_ids = reviewers;
  if (labels?.length) body.labels = labels.join(",");
  if (milestone != null) body.milestone_id = milestone;
  if (squash != null) body.squash = squash;
  if (removeSource != null) body.remove_source_branch = removeSource;
  return body;
}

function githubBody(ctx, form, fork) {
  const { project, branch } = ctx.target, [owner, repo] = project.split("/");
  const body = { title: form.title, base: ctx.base, head: fork ? `${owner}:${branch}` : branch };
  if (fork) body.head_repo = repo;
  if (form.description != null) body.body = form.description;
  if (form.draft != null) body.draft = form.draft;
  return body;
}

// Add rather than replace labels/assignees populated by repository automation.
// GitHub may also silently drop metadata without write permission.
async function githubMetadata(api, path, result, { assignees, labels, milestone, reviewers }) {
  const issue = `${path}/issues/${result.number}`, failed = [];
  async function apply(field, endpoint, body, verify) {
    try {
      const data = await api(endpoint, field === "milestone" ? "PATCH" : "POST", body);
      if (verify(data)) return;
    } catch { /* The PR exists. Never turn a metadata failure into a creation retry. */ }
    failed.push(field);
  }
  if (assignees?.length) await apply("assignees", `${issue}/assignees`, { assignees },
    data => assignees.every(login => data.assignees.some(user => user.login === login)));
  if (labels?.length) await apply("labels", `${issue}/labels`, { labels },
    data => labels.every(name => data.some(label => label.name === name)));
  if (milestone != null) await apply("milestone", issue, { milestone }, data => data.milestone?.number === milestone);
  if (reviewers?.length) await apply("reviewers", `${path}/pulls/${result.number}/requested_reviewers`, { reviewers },
    data => reviewers.every(login => data.requested_reviewers.some(user => user.login === login)));
  if (failed.length) result.warning = `PR created. Check ${failed.join(", ")} on GitHub; changes could not be confirmed.`;
}

export async function createRequest(exec, ctx, form) {
  const client = providerClient(exec, ctx), { lab, api, repoPath } = client;
  const { fork, baseId } = await selection(client, ctx);
  // GitLab creates on the source project; GitHub creates on the destination.
  const path = repoPath(lab ? ctx.target.project : ctx.baseProject);
  const body = lab ? gitlabBody(ctx, form, baseId) : githubBody(ctx, form, fork);
  let result;
  try {
    const row = await api(`${path}/${lab ? "merge_requests" : "pulls"}`, "POST", body);
    result = requestLink(ctx, row);
  } catch (error) {
    error.message += ` Check ${lab ? "GitLab" : "GitHub"} for an existing request before resubmitting.`;
    throw error;
  }
  if (!lab) await githubMetadata(api, path, result, form);
  return result;
}
