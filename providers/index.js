import { urlPath } from "./remote.js";
import { requestIndex } from "./cache.js";

export const providers = {
  gitlab: { name: "GitLab", cli: "glab", kind: "MR", prefix: "!" },
  github: { name: "GitHub", cli: "gh", kind: "PR", prefix: "#" },
};

// Return actionable diagnostics, never CLI output (which may contain account data).
async function installHelp(exec, cli, options) {
  const managers = await exec("sh", ["-c", "for p in brew apt-get dnf pacman winget; do if command -v $p >/dev/null; then echo $p; break; fi; done"], options);
  const command = {
    brew: `brew install ${cli}`, "apt-get": `sudo apt-get install ${cli}`, dnf: `sudo dnf install ${cli}`,
    pacman: `sudo pacman -S ${cli}`, winget: `winget install ${cli === "gh" ? "GitHub.cli" : "GLab.GLab"}`,
  }[managers.stdout.trim()];
  const url = cli === "gh" ? "https://cli.github.com/" : "https://gitlab.com/gitlab-org/cli#installation";
  return { message: `${cli} is not installed`, command, url: command ? null : url };
}

async function run(exec, target, options, args) {
  const { cli } = providers[target.provider], host = target.host;
  // glab api rejects host:port in --hostname, unlike glab auth status.
  const useHostEnv = cli === "glab" && args[0] === "api";
  const env = ["GH_PROMPT_DISABLED=1", "GH_NO_UPDATE_NOTIFIER=1", "GLAB_CHECK_UPDATE=false", "GLAB_SHOW_WHATS_NEW=false", "NO_COLOR=1"];
  if (useHostEnv) env.push(`GITLAB_HOST=${host}`);
  const r = await exec("env", [...env, cli, ...args, ...(useHostEnv ? [] : ["--hostname", host])], options).catch(() => null);
  if (!r) throw new Error("CLI timed out or the machine is unreachable.");
  if (r.code === 0) return r.stdout;
  if (r.code === 127) throw await installHelp(exec, cli, options);
  const output = r.stderr + "\n" + r.stdout;
  if (/\b401\b|unauthorized|not (?:logged in|authenticated)|invalid token|auth login|authentication failed/i.test(output)) {
    throw { auth: true, message: `Sign in with ${cli} or renew your login`, command: `${cli} auth login --hostname ${host}` };
  }
  if (/\b403\b|forbidden/i.test(output)) throw new Error("Access denied. Check project permissions or rate limits.");
  if (/\b404\b|not found/i.test(output)) throw new Error("Project not found or access denied.");
  if (/\b429\b|rate limit/i.test(output)) throw new Error("Rate limit reached. Retry later.");
  throw new Error(`${cli} could not reach the API. Check the host, network and login.`);
}

// The source project identifies the branch. Requests can target either the
// same project or its parent fork; a branch name alone is not an identity.
export async function findRequests(exec, target, root, on) {
  const index = await requestIndex(target, root, on, () => loadRequests(exec, target, root, on));
  return index.get(target.branch) ?? [];
}

async function loadRequests(exec, target, root, on) {
  const { provider, host, project } = target;
  const lab = provider === "gitlab", options = { cwd: root, on, timeout: 30000 };
  const call = args => run(exec, target, options, args);
  const repoPath = name => lab ? `projects/${encodeURIComponent(name)}` : `repos/${urlPath(name)}`;
  const api = async path => {
    const data = await call(["api", path]);
    try { return JSON.parse(data); }
    catch { throw new Error("Invalid JSON from the provider CLI."); }
  };
  await call(["auth", "status"]);
  const source = await api(repoPath(project));
  if (!source?.id) throw new Error("Missing project identity in the API response.");
  const parent = lab ? source.forked_from_project?.path_with_namespace : source.parent?.full_name;
  const endpoint = lab ? "merge_requests" : "pulls";
  const index = new Map();
  const state = lab ? "opened" : "open";
  for (const name of parent ? [project, parent] : [project]) {
    for (let page = 1; ; page++) {
      const rows = await api(`${repoPath(name)}/${endpoint}?state=${state}&per_page=50&page=${page}`);
      if (!Array.isArray(rows)) throw new Error("Invalid request list from the provider CLI.");
      for (const row of rows) {
        if (row.state !== state || row.merged_at) continue;
        const id = lab ? row.source_project_id : row.head?.repo?.id;
        const branch = lab ? row.source_branch : row.head?.ref;
        if (id !== source.id || !branch) continue;
        const url = lab ? row.web_url : row.html_url;
        if (!url?.startsWith(`https://${host}/`) || /[\s\\]/.test(url)) throw new Error("Unexpected request link from the provider.");
        if (!index.has(branch)) index.set(branch, []);
        index.get(branch).push({ url, state: row.draft || row.work_in_progress ? "Draft" : "Open",
          number: lab ? row.iid : row.number, title: row.title,
          target: lab ? row.target_branch : row.base?.ref, project: name });
      }
      if (rows.length < 50) break;
    }
  }
  return index;
}
