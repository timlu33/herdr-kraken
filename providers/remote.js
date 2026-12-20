// Keep credentials and the raw remote URL out of view state and overlay props.
export function parseRemote(remote, url) {
  const ssh = url.match(/^ssh:\/\/(?:[^/@]+@)?([^/:]+)(?::\d+)?\/(.+)$/i);
  const web = url.match(/^https:\/\/(?:[^/@]+@)?([^/]+)\/(.+)$/i);
  const scp = !url.includes("://") && url.match(/^(?:[^/@]+@)?([^/:]+):(.+)$/);
  const match = ssh || web || scp;
  if (!match) return null;
  const host = match[1].toLowerCase();
  if (!/^[a-z0-9][a-z0-9.-]*(?::\d+)?$/.test(host)) return null;
  const parts = match[2].replace(/[?#].*$/, "").replace(/\/$/, "").replace(/\.git$/, "").split("/");
  if (parts.length < 2) return null;
  if (!scp) {
    try { for (let i = 0; i < parts.length; i++) parts[i] = decodeURIComponent(parts[i]); }
    catch { return null; }
  }
  if (parts.some(part => !part || part === "." || part === ".." || /[\x00-\x1f/\\]/.test(part))) return null;
  return { remote, host, project: parts.join("/") };
}

// Read only the hosting and tracking settings, alongside the regular graph refresh.
export const PROVIDER_CONFIG = ["config", "--get-regexp", "^(remote\\..*\\.url|branch\\..*\\.(remote|merge)|gittree\\..*\\.provider)$"];

export async function readProviders(config, exec, root, on) {
  const remotes = new Map(), upstreams = new Map(), hosts = new Map();
  for (const line of config.split("\n")) {
    const m = line.match(/^(remote|branch|gittree)\.(.+)\.(url|remote|merge|provider) (.+)$/);
    if (!m) continue;
    const [, section, name, key, value] = m;
    if (section === "remote") {
      const parsed = parseRemote(name, value);
      if (parsed && !remotes.has(name)) remotes.set(name, parsed);
    } else if (section === "branch") {
      if (!upstreams.has(name)) upstreams.set(name, {});
      upstreams.get(name)[key] = value;
    } else if (value === "gitlab" || value === "github") hosts.set(name.toLowerCase(), value);
  }
  hosts.set("github.com", "github");
  hosts.set("gitlab.com", "gitlab");
  // A self-managed GitLab may have no "gitlab" in its name. This is a local
  // config lookup, not `auth status` (which would make a network request).
  const unknown = new Set([...remotes.values()].map(r => r.host).filter(h => !hosts.has(h)));
  await Promise.all([...unknown].map(async host => {
    const result = await exec("env", ["GLAB_CHECK_UPDATE=false", "GLAB_SHOW_WHATS_NEW=false", "glab", "config", "get", "user", "--host", host],
      { cwd: root, on, timeout: 5000 }).catch(() => null);
    if ((result?.code === 0 && result.stdout.trim()) || /(^|[.-])gitlab[.:-]/.test(host)) hosts.set(host, "gitlab");
    else if (/(^|[.-])github[.:-]/.test(host)) hosts.set(host, "github");
  }));
  for (const [name, r] of remotes) {
    r.provider = hosts.get(r.host);
    if (!r.provider || (r.provider === "github" && r.project.split("/").length !== 2)) remotes.delete(name);
  }
  return { remotes, upstreams };
}

// Both a local and its remote-tracking label can sit on the same commit.
// A local with no upstream gets a choice, never an implicit push destination.
export function menuTargets({ remotes, upstreams }, refs) {
  const targets = new Map();
  const add = (remote, branch, local = null) => {
    const r = remotes.get(remote), key = `${remote}\0${branch}`;
    if (r && branch && !targets.has(key)) targets.set(key, { ...r, branch, local });
  };
  for (const ref of refs) {
    if (ref.kind === "remote") {
      const name = [...remotes.keys()].filter(n => ref.name.startsWith(n + "/")).sort((a, b) => b.length - a.length)[0];
      if (name) add(name, ref.name.slice(name.length + 1));
    } else {
      const upstream = upstreams.get(ref.name);
      if (upstream?.remote && upstream.remote !== ".") add(upstream.remote, upstream.merge?.replace(/^refs\/heads\//, "") || ref.name, ref.name);
      else for (const name of remotes.keys()) add(name, ref.name, ref.name);
    }
  }
  return refs.length ? [...targets.values()] : [...remotes.values()];
}

export const urlPath = path => path.split("/").map(encodeURIComponent).join("/");

export function webLink(target, action, hash) {
  const base = `https://${target.host}/${urlPath(target.project)}`;
  if (action === "repository") return base;
  const prefix = target.provider === "gitlab" ? `${base}/-` : base;
  if (action === "tag") return `${prefix}/${target.provider === "gitlab" ? "tags" : "releases/tag"}/${urlPath(target.tag)}`;
  return action === "branch" ? `${prefix}/tree/${urlPath(target.branch)}` : `${prefix}/commit/${hash}`;
}
