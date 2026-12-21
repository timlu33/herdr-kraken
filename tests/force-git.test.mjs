import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { previewForcePush, applyForcePush } from "../remote/force-git.js";

const env = { PATH: process.env.PATH, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", GIT_ALLOW_PROTOCOL: "file",
  GIT_AUTHOR_NAME: "Test", GIT_AUTHOR_EMAIL: "test@example.org", GIT_COMMITTER_NAME: "Test", GIT_COMMITTER_EMAIL: "test@example.org" };

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), "git-tree-force-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const root = join(dir, "work"), bare = join(dir, "private destination.git"), other = join(dir, "second.git");
  const branch = "topic/local", remote = "team/origin", target = "refs/heads/review/server", upstream = "alias/review/server";
  const ctx = { root, on: "machine", branch, upstream };
  const options = { cwd: dir, env, encoding: "utf8" };
  const git = (...args) => execFileSync("git", args, options).trim();
  git("init", "-q", "--bare", bare);
  git("init", "-q", "-b", branch, root);
  options.cwd = root;
  git("remote", "add", remote, bare);
  git("config", `remote.${remote}.fetch`, "+refs/heads/*:refs/remotes/alias/*");
  git("config", `branch.${branch}.remote`, remote);
  git("config", `branch.${branch}.merge`, target);
  git("commit", "-q", "--allow-empty", "-m", "base");
  const base = git("rev-parse", "HEAD");
  const remoteSha = git("commit-tree", "HEAD^{tree}", "-p", base, "-m", "server only");
  git("push", "-q", remote, `${remoteSha}:${target}`, `${base}:refs/heads/untouched`);
  git("commit", "-q", "--allow-empty", "-m", "local only");
  const localSha = git("rev-parse", "HEAD");
  const exec = async (command, args, { cwd, on }) => {
    assert.equal(on, ctx.on);
    const { status, stdout, stderr } = spawnSync(command, args, { ...options, cwd, env: { ...env, FIXTURE_WORK: root } });
    return { code: status, stdout, stderr };
  };
  const preview = () => previewForcePush(exec, ctx);
  const apply = snapshot => applyForcePush(exec, ctx, snapshot);
  const tip = (repo = bare, ref = target) => git("-C", repo, "rev-parse", "--verify", ref);
  return { git, branch, remote, target, upstream, bare, other, base, localSha, remoteSha, preview, apply, tip };
}

test("push only the reviewed SHA to the configured remote branch, not the tracking label or default refspecs", async t => {
  const { git, remote, target, bare, base, localSha, remoteSha, preview, apply, tip } = fixture(t);
  git("config", "remote.pushDefault", "wrong");
  git("config", `remote.${remote}.push`, "+HEAD:refs/heads/untouched");
  git("config", `remote.${remote}.mirror`, "true");
  git("config", "push.followTags", "true");
  git("tag", "-a", "private", "-m", "private");
  const snapshot = await preview();
  assert.equal(snapshot.localSha, localSha);
  assert.equal(snapshot.remoteSha, remoteSha);
  assert.equal(snapshot.remote, remote);
  assert.equal(snapshot.target, target);
  assert.equal(snapshot.ahead, 1);
  assert.equal(snapshot.behind, 1);
  assert.deepEqual(snapshot.lost, [{ short: git("rev-parse", "--short", remoteSha), subject: "server only" }]);
  assert.ok(!JSON.stringify(snapshot).includes(bare));
  await apply(snapshot);
  assert.equal(tip(), localSha);
  assert.equal(tip(bare, "refs/heads/untouched"), base);
  assert.equal(git("-C", bare, "tag"), "");
  assert.equal(await preview(), null);
});

test("switching branches at the same SHA, replacing HEAD or retargeting upstream invalidates approval", async t => {
  const { git, branch, remoteSha, preview, apply, tip } = fixture(t);
  const snapshot = await preview();
  git("switch", "-qc", "another");
  await assert.rejects(apply(snapshot), /changed/);
  git("switch", "-q", branch);
  git("config", `branch.${branch}.merge`, "refs/heads/untouched");
  await assert.rejects(apply(snapshot), /changed/);
  git("config", `branch.${branch}.merge`, snapshot.target);
  git("commit", "--allow-empty", "-qm", "new local work");
  await assert.rejects(apply(snapshot), /changed/);
  assert.equal(tip(), remoteSha);
});

test("a background fetch cannot advance the reviewed lease and an unfetched change is rejected by the server", async t => {
  const { git, remote, target, bare, base, preview, apply, tip } = fixture(t);
  const snapshot = await preview();
  git("-C", bare, "update-ref", target, base);
  await assert.rejects(apply(snapshot), /changed/);
  assert.equal(tip(), base);
  git("fetch", "-q", remote);
  await assert.rejects(apply(snapshot), /changed/);
  assert.equal(tip(), base);
});

test("a fetch racing the actual push cannot change the explicit lease", async t => {
  const { git, remote, upstream, target, bare, base, preview, apply, tip } = fixture(t);
  const snapshot = await preview();
  git("-C", bare, "update-ref", target, base);
  // Local transport starts receive-pack after preflight, before advertising refs.
  git("config", `remote.${remote}.receivepack`,
    `git -C "$FIXTURE_WORK" update-ref refs/remotes/${upstream} ${base} && git-receive-pack`);
  await assert.rejects(apply(snapshot), /changed/);
  assert.equal(git("rev-parse", "@{upstream}"), base);
  assert.equal(tip(), base);
});

test("reject changed, mismatched or multiple endpoints even if both bare repositories have identical tips", async t => {
  const { git, remote, bare, other, remoteSha, preview, apply, tip } = fixture(t);
  const snapshot = await preview();
  git("clone", "-q", "--bare", bare, other);
  git("remote", "set-url", remote, other);
  await assert.rejects(apply(snapshot), /changed/);
  git("remote", "set-url", "--push", remote, bare);
  await assert.rejects(preview(), /matching fetch and push URL/);
  git("remote", "set-url", "--add", "--push", remote, other);
  await assert.rejects(apply(snapshot), /matching fetch and push URL/);
  assert.equal(tip(), remoteSha);
  assert.equal(tip(other), remoteSha);
});

test("transport failures never disclose the destination in the preview or user-facing error", async t => {
  const { git, remote, bare, preview, apply } = fixture(t);
  git("remote", "set-url", remote, bare + "-missing");
  const snapshot = await preview();
  assert.ok(!JSON.stringify(snapshot).includes("private destination"));
  await assert.rejects(apply(snapshot), error => /failed/.test(error.message) && !error.message.includes("private destination"));
});
