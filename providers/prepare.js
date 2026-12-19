import { parseRemote } from "./remote.js";

// Git errors (including transport exceptions) can contain credential-bearing URLs.
async function git(exec, { root, on }, args, message, missing) {
  let result;
  try {
    result = await exec("env", ["GIT_TERMINAL_PROMPT=0", "GIT_ASKPASS=false", "SSH_ASKPASS=false", "git",
      "--no-replace-objects", "-c", "credential.interactive=false", ...args], { cwd: root, on, timeout: 120000 });
  } catch { throw new Error(message); }
  if (result.code === 0) return result.stdout;
  if (missing !== undefined && result.code === missing) return null;
  throw new Error(message);
}

const sameProject = (a, b) => a.toLowerCase() === b.toLowerCase();

export async function remoteHead(exec, ctx) {
  if (ctx.baseProject && !sameProject(ctx.baseProject, ctx.target.project)) return null;
  const prefix = `refs/remotes/${ctx.target.remote}/`;
  const ref = await git(exec, ctx, ["symbolic-ref", "--quiet", prefix + "HEAD"], "Cannot read remote HEAD.", 1);
  return ref?.startsWith(prefix) ? ref.trim().slice(prefix.length) : null;
}

async function matches(exec, ctx, remote, project, push = false) {
  const urls = await git(exec, ctx, ["remote", "get-url", ...(push ? ["--push", "--all"] : []), "--", remote],
    "Cannot read the Git remote. Refresh Git Tree and reselect the branch.");
  // Never fan out a single confirmation to multiple push destinations.
  const url = urls.replace(/\n$/, "");
  if (/[\r\n]/.test(url)) return false;
  const repo = parseRemote(remote, url);
  return repo?.host === ctx.target.host && sameProject(repo.project, project);
}

async function parentRemote(exec, ctx) {
  const names = await git(exec, ctx, ["remote"], "Cannot list Git remotes. Check your repository.");
  for (const name of names.trim().split("\n")) {
    if (name !== ctx.target.remote && await matches(exec, ctx, name, ctx.baseProject)) return name;
  }
  throw new Error(`Add a Git remote for ${ctx.target.host}/${ctx.baseProject} to compare with the parent project.`);
}

async function remoteRefs(exec, ctx, remote, ...refs) {
  const output = await git(exec, ctx, ["ls-remote", "--refs", "--", remote, ...refs],
    "Cannot read remote branches. Check Git access and your network.");
  const found = new Map();
  for (const line of output.trimEnd().split("\n")) {
    const [sha, ref] = line.split("\t");
    if (refs.includes(ref)) found.set(ref, sha);
  }
  return found;
}

// Only the selected local alias is relevant. Tracking refs can be stale or absent.
async function heads(exec, ctx) {
  const { target, local, baseProject, base } = ctx, { remote, branch } = target;
  const fork = !sameProject(baseProject, target.project);
  if (!fork && branch === base) throw new Error("Choose a target branch different from the source.");
  if (!await matches(exec, ctx, remote, target.project)) throw new Error("The source remote changed. Refresh Git Tree and reselect the branch.");
  const baseRemote = fork ? await parentRemote(exec, ctx) : remote;
  const src = `refs/heads/${branch}`, dst = `refs/heads/${base}`;
  const [sourceRefs, baseRefs] = fork ? await Promise.all([
    remoteRefs(exec, ctx, remote, src), remoteRefs(exec, ctx, baseRemote, dst),
  ]) : [await remoteRefs(exec, ctx, remote, src, dst)];
  const baseSha = (baseRefs ?? sourceRefs).get(dst), remoteSha = sourceRefs.get(src) ?? null;
  if (!baseSha) throw new Error("Target branch not found. Refresh and choose another branch.");
  if (!remoteSha && !local) throw new Error("Remote source branch no longer exists. Refresh Git Tree.");
  if (!remoteSha) await git(exec, ctx, ["check-ref-format", src], "Invalid destination branch. Check Git tracking settings.");
  const sourceSha = local ? (await git(exec, ctx, ["show-ref", "--verify", "--hash", `refs/heads/${local}`],
    "Local source branch no longer exists. Refresh Git Tree.")).trim() : remoteSha;
  return { baseRemote, sourceSha, remoteSha, baseSha };
}

async function ensureCommit(exec, ctx, remote, sha) {
  const message = "Missing commit. Fetch the remote branch and try again.";
  if (await git(exec, ctx, ["cat-file", "-e", sha + "^{commit}"], message, 128) !== null) return;
  // Empty refmap disables configured remote-tracking updates. Fetch only the
  // advertised object, without tags, pruning, submodule updates or FETCH_HEAD.
  await git(exec, ctx, ["fetch", "--refmap=", "--no-write-fetch-head", "--no-tags", "--no-prune", "--no-prune-tags",
    "--no-recurse-submodules", "--no-auto-maintenance", "--", remote, sha], message);
}

const DIFF = ["diff", "--no-ext-diff", "--no-textconv", "--no-color", "--find-renames", "--ignore-submodules=none"];
const HISTORY = "Cannot compare commits. Fetch the full branch history and try again.";
const EMPTY = "No committed changes to merge. Choose another target or commit your changes first.";

// Different aliases and destinations can have identical tips (or no remote
// tip yet). A confirmation must not be transferable between them.
const reviewedTargets = new WeakMap();
function identity({ root, on, target, local, baseProject, base }) {
  return JSON.stringify([root, on, target.host, target.project, target.remote, target.branch, local, baseProject, base]);
}

export async function inspectSource(exec, ctx) {
  const key = identity(ctx);
  const { baseRemote, sourceSha, remoteSha, baseSha } = await heads(exec, ctx);
  const needsPush = sourceSha !== remoteSha;
  await Promise.all([
    ensureCommit(exec, ctx, baseRemote, baseSha),
    remoteSha && remoteSha !== baseSha && (!ctx.local || needsPush) && ensureCommit(exec, ctx, ctx.target.remote, remoteSha),
  ]);
  if (needsPush && remoteSha) {
    const ancestor = (await git(exec, ctx, ["merge-base", remoteSha, sourceSha], HISTORY)).trim();
    if (ancestor === sourceSha) throw new Error("Remote source is ahead. Sync your local branch first.");
    if (ancestor !== remoteSha) throw new Error("Local and remote source have diverged. Reconcile them before pushing.");
  }
  const mergeBase = (await git(exec, ctx, ["merge-base", baseSha, sourceSha], HISTORY)).trim();
  if (sourceSha === mergeBase) throw new Error(EMPTY);
  const [count, subject, stats] = await Promise.all([
    git(exec, ctx, ["rev-list", "--count", `${baseSha}..${sourceSha}`, "--"], HISTORY),
    git(exec, ctx, ["log", "-1", "--format=%s", sourceSha, "--"], HISTORY),
    git(exec, ctx, [...DIFF, "--numstat", mergeBase, sourceSha, "--"], HISTORY),
  ]);
  // Without -z Git quotes tabs/newlines, including those in renamed paths.
  let files = 0, added = 0, deleted = 0;
  for (const line of stats.split("\n")) {
    if (!line) continue;
    const [plus, minus] = line.split("\t", 2);
    files++;
    if (plus !== "-") added += Number(plus);
    if (minus !== "-") deleted += Number(minus);
  }
  if (!files) throw new Error(EMPTY);
  const snapshot = { sourceSha, baseSha, mergeBase, remoteSha, needsPush, commitCount: Number(count), subject: subject.trim(), files, added, deleted };
  reviewedTargets.set(snapshot, key);
  return Object.freeze(snapshot);
}

// Re-check identities and tips only. Immutable commits need no second diff.
export async function verifyPublished(exec, ctx, snapshot) {
  const { sourceSha, remoteSha, baseSha } = await heads(exec, ctx);
  if (reviewedTargets.get(snapshot) !== identity(ctx) || sourceSha !== snapshot.sourceSha ||
      remoteSha !== sourceSha || baseSha !== snapshot.baseSha) {
    throw new Error("Branches changed. Refresh and review the new comparison before submitting.");
  }
}

// Called only after confirmation. Pin the reviewed object even if another
// process moves the local ref between the final check and git push.
export async function pushSource(exec, ctx, snapshot) {
  if (!ctx.local || !snapshot.needsPush) throw new Error("No local changes to push. Refresh the comparison.");
  const { sourceSha, remoteSha, baseSha } = await heads(exec, ctx);
  if (sourceSha !== snapshot.sourceSha || remoteSha !== snapshot.remoteSha || baseSha !== snapshot.baseSha) {
    throw new Error("Branch changed since review. Refresh the comparison before pushing.");
  }
  const { remote, project, branch } = ctx.target;
  if (!await matches(exec, ctx, remote, project, true)) throw new Error("Check the remote's push URL. It must point only to the source project.");
  if (reviewedTargets.get(snapshot) !== identity(ctx)) throw new Error("Destination changed since review. Refresh the comparison.");
  if (ctx.isCurrent?.() === false) throw new Error("Push cancelled. Refresh the comparison.");
  await git(exec, ctx, ["-c", `remote.${remote}.mirror=false`, "-c", "push.pushOption=", "push", "--no-follow-tags",
    "--recurse-submodules=no", "--", remote, `${sourceSha}:refs/heads/${branch}`],
    "Push failed or could not be confirmed. Check remote permissions and refresh before retrying.");
}

export function previewDiff(exec, ctx, { mergeBase, sourceSha }) {
  return git(exec, ctx, [...DIFF, "--patch", mergeBase, sourceSha, "--"], HISTORY);
}

export async function templates(exec, ctx, { baseSha }) {
  const message = "Cannot read templates from the target branch. Fetch the branch and retry.";
  // List only the immediate children of template locations, not the entire repo.
  async function entries(...paths) {
    const output = await git(exec, ctx, ["ls-tree", "-z", baseSha, "--", ...paths], message);
    return output.split("\0").filter(Boolean).map(line => {
      const tab = line.indexOf("\t"), [mode, , sha] = line.slice(0, tab).split(" ");
      return { mode, sha, path: line.slice(tab + 1) };
    });
  }
  const list = [];
  if (ctx.target.provider === "gitlab") {
    for (const file of await entries(".gitlab/merge_request_templates/")) {
      if (/\.md$/i.test(file.path)) list.push(file);
    }
  } else {
    const dirs = [];
    for (const files of await Promise.all([entries(), entries(".github/", "docs/")])) {
      for (const file of files) {
        if (/(^|\/)pull_request_template\.(md|txt)$/i.test(file.path)) list.push(file);
        if (file.mode === "040000" && /(^|\/)pull_request_template$/i.test(file.path)) dirs.push(file.path + "/");
      }
    }
    if (dirs.length) for (const file of await entries(...dirs)) {
      if (/\.(md|txt)$/i.test(file.path)) list.push(file);
    }
  }
  const regular = list.filter(file => file.mode.startsWith("100"));
  const priority = path => /(^|\/)(default|pull_request_template)\.(md|txt)$/i.test(path) ? 0 : 1;
  regular.sort((a, b) => priority(a.path) - priority(b.path));
  const names = new Set();
  return Promise.all(regular.map(async file => {
    const basename = file.path.split("/").pop();
    const name = names.has(basename) ? file.path : basename;
    names.add(basename);
    return { name, body: await git(exec, ctx, ["cat-file", "blob", file.sha], message) };
  }));
}
