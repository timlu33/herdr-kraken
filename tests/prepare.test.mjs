import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { inspectSource, previewDiff, pushSource, remoteHead, templates } from "../providers/prepare.js";
import { submitRequest } from "../providers/submit.js";

const env = { PATH: process.env.PATH, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", GIT_ALLOW_PROTOCOL: "file",
  GIT_AUTHOR_NAME: "Test", GIT_AUTHOR_EMAIL: "test@example.org", GIT_COMMITTER_NAME: "Test", GIT_COMMITTER_EMAIL: "test@example.org" };
const hub = { provider: "github", remote: "origin", host: "github.com", project: "me/repo", branch: "fix/login" };
const url = target => `https://${target.host}/${target.project}.git`;

function fixture(t, target = hub, files = {}) {
  const dir = mkdtempSync(join(tmpdir(), "git-tree-prepare-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const root = join(dir, "local"), upstream = join(dir, "source");
  const run = cwd => (...args) => execFileSync("git", args, { cwd, env, encoding: "utf8" }).trim();
  const git = run(root), source = run(upstream);
  const write = (path, contents, cwd = root) => {
    mkdirSync(dirname(join(cwd, path)), { recursive: true });
    writeFileSync(join(cwd, path), contents);
  };
  run(dir)("init", "-q", "-b", "main", upstream);
  for (const [path, contents] of Object.entries({ "app.txt": "start\n", ...files })) write(path, contents, upstream);
  source("add", ".");
  source("commit", "-qm", "Initial");
  run(dir)("clone", "-q", "--no-local", upstream, root);
  git("remote", "set-url", "origin", url(target));
  const ctx = { root, on: "machine", target, local: "local-alias", baseProject: target.project, base: "main" };
  const pushes = [], repos = new Map([[url(target), upstream]]);
  async function exec(command, args, { cwd, on }) {
    assert.equal(on, ctx.on);
    assert.equal(cwd, root);
    if (args.includes("push")) {
      pushes.push(args);
      return { code: 1, stderr: "https://secret@github.com/me/repo" };
    }
    // Keep Git's real get-url checks. Redirect only transport to isolated repos.
    if (args.includes("fetch") || args.includes("ls-remote")) {
      const redirects = [...repos].flatMap(([from, to]) => ["-c", `url.${to}.insteadOf=${from}`]);
      args = [...args.slice(0, args.indexOf("git") + 1), ...redirects, ...args.slice(args.indexOf("git") + 1)];
    }
    const { status, stdout, stderr } = spawnSync(command, args, { cwd, env, encoding: "utf8" });
    return { code: status, stdout, stderr };
  }
  return { git, source, upstream, write, ctx, exec, repos, pushes };
}

test("compare the selected alias, not another tracking alias, staged files, HEAD, or stale refs", async t => {
  const { git, write, ctx, exec, pushes } = fixture(t);
  const initial = git("rev-parse", "HEAD");
  git("checkout", "-qb", ctx.local);
  write("app.txt", "new\nline\n");
  write("binary", Buffer.from([0, 255]));
  git("add", ".");
  git("commit", "-qm", "New login");
  const sha = git("rev-parse", "HEAD");
  git("checkout", "-q", "main");
  git("branch", "second-alias");
  git("update-ref", `refs/remotes/origin/${hub.branch}`, initial);
  for (const local of [ctx.local, "second-alias"]) git("branch", "-q", "--set-upstream-to=origin/" + hub.branch, local);
  write("app.txt", "staged\n");
  git("add", ".");
  write("app.txt", "dirty\n");
  assert.equal(await remoteHead(exec, ctx), "main");
  const snapshot = await inspectSource(exec, ctx);
  assert.deepEqual(snapshot, { sourceSha: sha, baseSha: initial, mergeBase: initial, remoteSha: null, needsPush: true,
    commitCount: 1, subject: "New login", files: 2, added: 2, deleted: 1 });
  const diff = await previewDiff(exec, ctx, snapshot);
  assert.match(diff, /-start\n\+new\n\+line\n/);
  assert.doesNotMatch(diff, /staged|dirty/);
  assert.equal(pushes.length, 0);
  await assert.rejects(pushSource(exec, ctx, snapshot), /^Error: Push failed(?!.*secret)/);
  assert.equal(pushes.length, 1);
  assert.deepEqual(pushes[0].slice(-2), ["origin", `${sha}:refs/heads/fix/login`]);
  assert.equal(pushes[0].some(arg => arg.startsWith("--force")), false);
});

test("remote-only fork with equal branch names fetches missing tips without ref updates or worktree changes", async t => {
  const parentTemplate = ".github/pull_request_template.md";
  const { git, source, write, upstream, ctx, exec, repos } = fixture(t, { ...hub, branch: "main" });
  ctx.local = null;
  ctx.baseProject = "team/repo";
  assert.equal(await remoteHead(exec, ctx), null);
  await assert.rejects(inspectSource(exec, ctx), /Add a Git remote/);
  const parent = join(dirname(upstream), "parent");
  source("clone", "-q", "--no-local", upstream, parent);
  const parentUrl = "https://github.com/team/repo.git";
  repos.set(parentUrl, parent);
  git("remote", "add", "upstream", parentUrl);
  write(parentTemplate, "Target template\n", parent);
  write("docs/PULL_REQUEST_TEMPLATE/Feature.md", "Feature", parent);
  write("PULL_REQUEST_TEMPLATE/Fix.txt", "Fix", parent);
  write("docs/PULL_REQUEST_TEMPLATE/Fix.txt", "Docs fix", parent);
  source("-C", parent, "add", ".");
  source("-C", parent, "commit", "-qm", "Parent only");
  write("app.txt", "remote\n", upstream);
  source("commit", "-qam", "Source only");
  write(parentTemplate, "Dirty template");
  const refs = git("show-ref"), status = git("status", "--porcelain");
  const snapshot = await inspectSource(exec, ctx);
  assert.equal(snapshot.sourceSha, source("rev-parse", "HEAD"));
  assert.equal(snapshot.baseSha, source("-C", parent, "rev-parse", "HEAD"));
  assert.equal(snapshot.needsPush, false);
  assert.equal(snapshot.files, 1);
  assert.doesNotMatch(await previewDiff(exec, ctx, snapshot), /template/i);
  assert.deepEqual(await templates(exec, ctx, snapshot), [
    { name: "pull_request_template.md", body: "Target template\n" },
    { name: "Fix.txt", body: "Fix" }, { name: "Feature.md", body: "Feature" },
    { name: "docs/PULL_REQUEST_TEMPLATE/Fix.txt", body: "Docs fix" },
  ]);
  assert.equal(git("show-ref"), refs);
  assert.equal(git("status", "--porcelain"), status);
  assert.equal(existsSync(join(ctx.root, ".git/FETCH_HEAD")), false);
});

test("reject stale, cancelled and redirected pushes even when the local branch was ahead", async t => {
  const { git, source, write, ctx, exec, pushes } = fixture(t);
  source("branch", hub.branch);
  git("checkout", "-qb", ctx.local);
  write("app.txt", "local");
  git("commit", "-qam", "Local");
  const reviewed = await inspectSource(exec, ctx);
  await assert.rejects(pushSource(exec, { ...ctx, isCurrent: () => false }, reviewed), /cancelled/);
  source("branch", "other");
  await assert.rejects(pushSource(exec, { ...ctx, target: { ...hub, branch: "other" } }, reviewed), /changed since review/);
  git("remote", "set-url", "--push", "origin", "https://secret@github.com/other/repo.git");
  await assert.rejects(pushSource(exec, ctx, reviewed), /^Error: Check.*push URL(?!.*secret)/);
  git("remote", "set-url", "--add", "--push", "origin", url(hub));
  await assert.rejects(pushSource(exec, ctx, reviewed), /push URL/);
  git("config", "--unset-all", "remote.origin.pushurl");
  git("commit", "--allow-empty", "-qm", "Moved");
  await assert.rejects(pushSource(exec, ctx, reviewed), /changed since review/);
  const current = await inspectSource(exec, ctx);
  source("branch", "-D", hub.branch);
  await assert.rejects(pushSource(exec, ctx, current), /changed since review/);
  await assert.rejects(inspectSource(exec, { ...ctx, local: null }), /no longer exists/);
  git("remote", "set-url", "origin", "https://secret@github.com/other/repo.git");
  await assert.rejects(inspectSource(exec, ctx), /^Error: The source remote changed(?!.*secret)/);
  assert.deepEqual(pushes, []);
});

test("reject the same branch, empty changes, non-fast-forward and behind sources", async t => {
  const { git, source, write, upstream, ctx, exec } = fixture(t);
  git("checkout", "-qb", ctx.local);
  await assert.rejects(inspectSource(exec, { ...ctx, base: hub.branch }), /different from the source/);
  await assert.rejects(inspectSource(exec, ctx), /No committed changes/);
  source("checkout", "-qb", hub.branch);
  write("app.txt", "upstream", upstream);
  source("commit", "-qam", "Another change");
  await assert.rejects(inspectSource(exec, ctx), /ahead/);
  write("app.txt", "ours");
  git("commit", "-qam", "Local change");
  await assert.rejects(inspectSource(exec, ctx), /diverged/);
});

test("GitLab reads only direct Markdown templates from the base, with Default first", async t => {
  const dir = ".gitlab/merge_request_templates";
  const { git, write, ctx, exec } = fixture(t, { ...hub, provider: "gitlab", host: "gitlab.com", project: "org/sub/repo" }, {
    [`${dir}/Bug.md`]: "Bug", [`${dir}/Default.md`]: "Default", [`${dir}/extra.txt`]: "Text", [`${dir}/nested/Other.md`]: "Nested",
  });
  git("checkout", "-qb", ctx.local);
  write(`${dir}/Default.md`, "Not yet merged");
  git("commit", "-qam", "Edit template");
  assert.deepEqual(await templates(exec, ctx, await inspectSource(exec, ctx)), [
    { name: "Default.md", body: "Default" }, { name: "Bug.md", body: "Bug" },
  ]);
});

for (const lab of [false, true]) test(`${lab ? "GitLab" : "GitHub"}: push only after confirmation and check again for a duplicate`, async t => {
  const target = lab ? { ...hub, host: "gitlab.com", provider: "gitlab" } : hub;
  const { git, source, write, ctx, exec, upstream } = fixture(t, target);
  git("checkout", "-qb", ctx.local);
  write("app.txt", "ready");
  git("commit", "-qam", "Ready");
  const reviewed = await inspectSource(exec, ctx);
  const form = { title: "Ready", draft: true };
  let pushes = 0, posts = 0, openOnPush = lab;
  const existing = lab
    ? { iid: 7, state: "opened", source_project_id: 5, target_project_id: 5, source_branch: hub.branch, target_branch: "main",
        web_url: "https://gitlab.com/me/repo/-/merge_requests/7" }
    : { number: 7, state: "open", head: { repo: { id: 5 }, ref: hub.branch }, base: { ref: "main" }, html_url: "https://github.com/me/repo/pull/7" };
  async function transport(cmd, args, opts) {
    if (args.includes("push")) {
      pushes++;
      const i = args.indexOf("git") + 1;
      const redirected = [...args.slice(0, i), "-c", `url.${upstream}.insteadOf=${url(target)}`, ...args.slice(i)];
      const r = spawnSync(cmd, redirected, { env, cwd: ctx.root, encoding: "utf8" });
      return { code: r.status, stdout: r.stdout, stderr: r.stderr };
    }
    if (args.includes("git")) return exec(cmd, args, opts);
    const path = args[args.indexOf("api") + 1];
    let data = { id: 5 };
    if (path.includes("?")) data = openOnPush && pushes ? [existing] : [];
    if (args.includes("--input")) { posts++; data = existing; }
    return { code: 0, stdout: JSON.stringify(data), stderr: "" };
  }
  await assert.rejects(submitRequest(transport, ctx, form, reviewed, false), /Confirm the push/);
  assert.equal(pushes, 0);
  const result = await submitRequest(transport, ctx, form, reviewed, true);
  assert.equal(source("rev-parse", `refs/heads/${hub.branch}`), reviewed.sourceSha);
  assert.equal(pushes, 1);
  assert.equal(result.number, 7);
  assert.equal(Boolean(result.existing), lab);
  assert.equal(posts, lab ? 0 : 1);
  openOnPush = false;
  const synced = await inspectSource(exec, ctx);
  git("commit", "--allow-empty", "-qm", "New tip");
  await assert.rejects(submitRequest(transport, ctx, form, synced, false), /Branches changed/);
  assert.equal(posts, lab ? 0 : 1);
});
