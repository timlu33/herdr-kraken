import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { registerHooks } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";

const host = `import { spawnSync } from "node:child_process";
export async function exec(command, args, { cwd, on }) {
  const { status, stdout, stderr } = spawnSync(command, args, { cwd, env: on, encoding: "utf8" });
  return { code: status, stdout, stderr };
}`;
const hook = registerHooks({
  resolve(name, context, next) {
    return name === "herdr" ? { shortCircuit: true, url: `data:text/javascript,${encodeURIComponent(host)}` } : next(name, context);
  },
});
const { readTags, readTagDetail, createTag, remoteTags, invalidateTags, changeTag } = await import("../refs/tag-git.js");
const { previewUnhold, unhold } = await import("../refs/unhold.js");
const { holdLabel, holdName } = await import("../refs/hold.js");
hook.deregister();

const remote = "team/origin";
const tag = (state, name) => state.rows.find(row => row.name === name);

function fixture(t) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "git-tree-tags-")));
  const root = join(dir, "work"), bare = join(dir, "private destination.git");
  const on = { PATH: process.env.PATH, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", GIT_ALLOW_PROTOCOL: "file",
    GIT_AUTHOR_NAME: "Author", GIT_AUTHOR_EMAIL: "author@example.org", GIT_COMMITTER_NAME: "Test", GIT_COMMITTER_EMAIL: "test@example.org",
    GIT_AUTHOR_DATE: "1700000000 +0000", GIT_COMMITTER_DATE: "1700000000 +0000", FIXTURE_WORK: root, FIXTURE_BARE: bare };
  const ctx = { root, on };
  t.after(() => { invalidateTags(ctx); rmSync(dir, { recursive: true, force: true }); });
  execFileSync("git", ["init", "-q", "-b", "main", root], { env: on });
  const git = (...args) => execFileSync("git", args, { cwd: root, env: on, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  const server = (...args) => git("-C", bare, ...args);
  const init = () => {
    git("init", "-q", "--bare", bare);
    git("remote", "add", remote, bare);
    git("commit", "-qm", "First\n\nCommit body", "--allow-empty");
    const base = git("rev-parse", "HEAD");
    on.GIT_COMMITTER_DATE = "1700001000 +0000";
    git("commit", "-qm", "Second", "--allow-empty");
    return { base, head: git("rev-parse", "HEAD") };
  };
  const list = () => remoteTags(ctx, remote, true);
  const change = (op, row) => changeTag(ctx, op, row, remote);
  return { dir, ctx, bare, git, server, init, list, change };
}

test("Hold names use normalized Jira IDs, or the branch name without one, and the local first-hold date", () => {
  for (const branch of ["feature/JXDC-3801_login_fix", "bugfix/jxdc-3801", "feature/JXDC-3801"]) {
    assert.equal(holdName(holdLabel(branch), new Date(2026, 11, 22)), "hold/1222_JXDC-3801");
  }
  assert.equal(holdName("APP-7", new Date(2027, 0, 5)), "hold/0105_APP-7");
  assert.equal(holdName("jxdc-3801_login", new Date(2027, 0, 5)), "hold/0105_JXDC-3801_login");
  for (const [branch, label] of [["JXDC-3801_jxdc-3802_refactor", "JXDC-3801_JXDC-3802"], ["JXDC-3801_JXDC-3801", "JXDC-3801"],
    ["refactor/core_sharedViewModel", "core_sharedViewModel"], ["baseline-profile/2.1.85", "baseline-profile-2.1.85"], ["feature/登入", ""]]) {
    assert.equal(holdLabel(branch), label);
  }
});

test("Unhold removes only the reviewed annotation on both sides without changing the release", async t => {
  const { ctx, git, server, init } = fixture(t);
  const { base, head } = init();
  git("remote", "rename", remote, "origin");
  git("switch", "-qc", "release/1222");
  const name = "hold/1222_JXDC-3801";
  const row = await createTag(ctx, { name, hash: base, message: "Waiting for UAT", annotated: true });
  git("push", "origin", `refs/tags/${name}`);
  git("tag", "v1");
  const plan = await previewUnhold(ctx, row);
  assert.equal(plan.oid, row.oid);
  assert.equal(plan.remoteOid, row.oid);
  assert.equal(server("rev-parse", `refs/tags/${name}`), row.oid);
  await unhold(ctx, plan);
  assert.equal(git("tag"), "v1");
  assert.equal(server("tag"), "");
  assert.equal(git("branch", "--show-current"), "release/1222");
  assert.equal(git("rev-parse", "HEAD"), head);
  assert.equal(git("status", "--porcelain"), "");
});

test("Unhold cannot expand a local-only preview or delete a replacement annotation", async t => {
  const { ctx, git, server, init } = fixture(t);
  const { head } = init();
  git("remote", "rename", remote, "origin");
  const name = "hold/1222_JXDC-3802";
  const row = await createTag(ctx, { name, hash: head, message: "Pending", annotated: true });
  const local = await previewUnhold(ctx, row);
  git("push", "origin", `refs/tags/${name}`);
  await assert.rejects(unhold(ctx, local), /changed/);
  const both = await previewUnhold(ctx, row);
  server("tag", "-fam", "New reason", name, head);
  const newer = server("rev-parse", `refs/tags/${name}`);
  await assert.rejects(unhold(ctx, both), /changed/);
  await assert.rejects(previewUnhold(ctx, row), /differs/);
  assert.equal(server("rev-parse", `refs/tags/${name}`), newer);
  assert.equal(git("rev-parse", `refs/tags/${name}`), row.oid);
});

test("Unhold respects one-sided scope, including a repo without origin", async t => {
  const { ctx, git, server, init } = fixture(t);
  const { head } = init();
  const name = "hold/0105_APP-7";
  const row = await createTag(ctx, { name, hash: head, message: "Pending", annotated: true });
  git("push", remote, `refs/tags/${name}`);
  await unhold(ctx, await previewUnhold(ctx, row));
  assert.equal(git("tag"), "");
  assert.equal(server("tag"), name);
  git("remote", "rename", remote, "origin");
  const peer = tag(await remoteTags(ctx, "origin", true), name);
  await unhold(ctx, await previewUnhold(ctx, peer));
  assert.equal(server("tag"), "");
});

test("unborn checkout, tag chains, commit dates and non-commit targets stay distinct", async t => {
  const { ctx, git, init } = fixture(t);
  assert.deepEqual(await readTags(ctx), { rows: [], remotes: [], head: null });
  const { base, head } = init();
  git("tag", "main", base);
  git("tag", "-am", "Inner", "inner", base);
  git("tag", "-am", "Outer\t中文\n\nBody", "outer", "refs/tags/inner");
  git("tag", "-d", "inner");
  git("tag", "tree", "HEAD^{tree}");
  git("tag", "-am", "Tree", "annotated-tree", "HEAD^{tree}");
  const state = await readTags(ctx);
  assert.equal(state.head, head);
  assert.deepEqual(state.remotes, [remote]);
  const light = tag(state, "main"), outer = tag(state, "outer");
  assert.equal(light.hash, base);
  assert.equal(light.oid, base);
  assert.equal(light.commitTime, 1700000000);
  assert.equal(light.time, null);
  assert.equal(light.tagger, "");
  assert.equal(await readTagDetail(ctx, light), "First\n\nCommit body");
  assert.equal(outer.oid, git("rev-parse", "refs/tags/outer"));
  assert.equal(outer.hash, base);
  assert.equal(outer.commitTime, 1700000000);
  assert.equal(outer.time, 1700001000);
  assert.equal(outer.tagger, "Test");
  assert.equal(outer.subject, "Outer\t中文");
  assert.equal(outer.message, "Outer\t中文\n\nBody");
  assert.equal(await readTagDetail(ctx, { oid: outer.oid }), outer.message);
  for (const name of ["tree", "annotated-tree"]) {
    assert.equal(tag(state, name).hash, null);
    assert.equal(tag(state, name).commitTime, null);
  }
});

test("create pinned unsigned tags with literal names and messages even when signing is configured", async t => {
  const { ctx, git, init, change } = fixture(t);
  const { base, head } = init();
  git("config", "tag.gpgSign", "true");
  git("config", "tag.forceSignAnnotated", "true");
  git("config", "gpg.program", "false");
  const name = "release/中文'$(false);$HOME", message = "--sign\n\n# Keep this\n$HOME `false`";
  const annotated = await createTag(ctx, { name, hash: base, annotated: true, message });
  assert.equal(annotated.type, "annotated");
  assert.equal(annotated.oid, git("rev-parse", `refs/tags/${name}`));
  assert.notEqual(annotated.oid, base);
  assert.equal(annotated.hash, base);
  assert.equal(annotated.commitTime, 1700000000);
  assert.equal(annotated.time, 1700001000);
  assert.equal(await readTagDetail(ctx, annotated), message);
  const light = await createTag(ctx, { name: "also", hash: base, annotated: false, message });
  assert.equal(light.type, "lightweight");
  assert.equal(light.oid, base);
  await assert.rejects(createTag(ctx, { name, hash: head }), /already exists/);
  await assert.rejects(createTag(ctx, { name: "empty", hash: base, annotated: true, message: " " }), /message/);
  for (const bad of ["", "-n", "a..b", "a:b", "@{-1}", "not valid", "a\nb"]) {
    await assert.rejects(createTag(ctx, { name: bad, hash: head }), /Invalid tag/);
  }
  for (const hash of ["HEAD", base.slice(0, 9), annotated.oid, git("rev-parse", "HEAD^{tree}")]) {
    await assert.rejects(createTag(ctx, { name: "bad", hash }), /valid commit/);
  }
  await change("delete-local", annotated);
  assert.equal(git("tag"), "also");
});

test("remote lookup is opt-in, caches by checkout, machine and remote for one hour, and never resurrects invalidated loads", async t => {
  const { ctx, git, init, list } = fixture(t);
  const { base } = init();
  let now = 1700000000000;
  t.mock.method(Date, "now", () => now);
  assert.equal(await remoteTags(ctx, remote), null);
  const empty = await list();
  assert.deepEqual(empty.rows, []);
  git("push", "-q", remote, `${base}:refs/tags/new`);
  now += 3599999;
  assert.equal(await remoteTags(ctx, remote), empty);
  assert.equal(await remoteTags(ctx, "other"), null);
  assert.equal(await remoteTags({ ...ctx, root: "elsewhere" }, remote), null);
  assert.equal(await remoteTags({ ...ctx, on: "other" }, remote), null);
  now++;
  assert.equal(await remoteTags(ctx, remote), null);
  const fresh = await list();
  assert.equal(fresh.checkedAt, now);
  assert.equal(tag(fresh, "new").hash, base);
  git("push", "-q", remote, `${base}:refs/tags/newer`);
  assert.equal(tag(await list(), "newer").remoteOid, base);
  const pending = list();
  invalidateTags(ctx, remote);
  await pending;
  assert.equal(await remoteTags(ctx, remote), null);
});

test("push a single immutable tag, never overwrite a different annotation on the same commit", async t => {
  const { ctx, git, server, init, list, change } = fixture(t);
  const { base } = init();
  const name = "v/1.0.0+build", ref = `refs/tags/${name}`;
  const local = await createTag(ctx, { name, hash: base, annotated: true, message: "Approved" });
  git("tag", "-am", "Private", "private", base);
  git("config", "push.followTags", "true");
  git("config", `remote.${remote}.mirror`, "true");
  git("config", `remote.${remote}.push`, "+HEAD:refs/heads/unintended");
  await list();
  await change("push", local);
  assert.equal(await remoteTags(ctx, remote), null);
  assert.equal(server("for-each-ref", "--format=%(refname)"), ref);
  const published = tag(await list(), name);
  assert.equal(published.oid, null);
  assert.equal(published.remoteOid, local.oid);
  assert.equal(published.type, "annotated");
  assert.equal(published.hash, base);
  git("tag", "-fam", "Changed", name, base);
  const changed = tag(await readTags(ctx), name);
  assert.notEqual(changed.oid, published.remoteOid);
  await assert.rejects(change("push", local), /changed/);
  await assert.rejects(change("delete-local", local), /changed/);
  await assert.rejects(change("push", changed), /not be overwritten/);
  assert.equal(server("rev-parse", ref), local.oid);
  assert.equal(git("rev-parse", ref), changed.oid);
});

test("fetch installs only the reviewed raw object without clobbering local refs or accepting a moved tag", async t => {
  const { ctx, git, server, init, list, change } = fixture(t);
  const { base, head } = init();
  git("push", "-q", remote, `${head}:refs/heads/server`, `${base}:refs/tags/other`);
  server("tag", "-am", "Release", "rel", head);
  const oid = server("rev-parse", "refs/tags/rel");
  git("tag", "local-only", base);
  git("config", "fetch.prune", "true");
  git("config", "fetch.pruneTags", "true");
  git("config", `remote.${remote}.tagOpt`, "--tags");
  const before = await list();
  const row = tag(before, "rel");
  server("update-ref", "refs/tags/rel", base);
  await assert.rejects(change("fetch", row), /changed/);
  assert.equal(git("tag"), "local-only");
  server("update-ref", "refs/tags/rel", oid);
  await list();
  await change("fetch", row);
  assert.equal(await remoteTags(ctx, remote), null);
  assert.equal(git("tag"), "local-only\nrel");
  assert.equal(git("rev-parse", "refs/tags/rel"), oid);
  git("tag", "other", head);
  await assert.rejects(change("fetch", tag(before, "other")), /already exists/);
  assert.equal(git("rev-parse", "refs/tags/other"), head);
});

test("delete leases the advertised tag object, not its commit, and removes remote before local", async t => {
  const { ctx, git, server, init, list, change } = fixture(t);
  const { base, head } = init();
  const local = await createTag(ctx, { name: "v1", hash: base, annotated: true, message: "Approved" });
  await change("push", local);
  const observed = tag(await list(), "v1");
  const both = { ...local, remoteOid: observed.remoteOid, endpoint: observed.endpoint };
  git("update-ref", "refs/tags/v1", head);
  await assert.rejects(change("delete-both", both), /changed/);
  assert.equal(server("rev-parse", "refs/tags/v1"), local.oid);
  git("update-ref", "refs/tags/v1", local.oid);
  server("tag", "-fam", "Rewritten", "v1", base);
  const rewritten = server("rev-parse", "refs/tags/v1");
  await assert.rejects(change("delete-both", both), /local tag was kept/);
  assert.equal(git("rev-parse", "refs/tags/v1"), local.oid);
  assert.equal(server("rev-parse", "refs/tags/v1"), rewritten);
  await change("delete-remote", tag(await list(), "v1"));
  assert.equal(await remoteTags(ctx, remote), null);
  assert.equal(server("tag"), "");
  assert.equal(git("rev-parse", "refs/tags/v1"), local.oid);
  await change("push", local);
  await change("delete-both", both);
  assert.equal(git("tag"), "");
  assert.equal(server("tag"), "");
});

test("a local change during remote deletion is preserved and reported as partial success", async t => {
  const { ctx, git, server, init, list, change } = fixture(t);
  const { base, head } = init();
  const local = await createTag(ctx, { name: "race", hash: base });
  await change("push", local);
  const row = tag(await list(), "race");
  git("config", `remote.${remote}.receivepack`, `git -C "$FIXTURE_WORK" update-ref refs/tags/race ${head} && git-receive-pack`);
  await assert.rejects(change("delete-both", { ...row, oid: base }), error => error.partial && /remote tag was deleted/.test(error.message));
  assert.equal(server("tag"), "");
  assert.equal(git("rev-parse", "refs/tags/race"), head);
  assert.equal(await remoteTags(ctx, remote), null);
});

test("reject retargeted, mismatched, multiple and mirrored endpoints without exposing destinations", async t => {
  const { dir, ctx, bare, git, server, init, list, change } = fixture(t);
  const { base } = init();
  const local = await createTag(ctx, { name: "v1", hash: base });
  await change("push", local);
  const snapshot = await list(), row = tag(snapshot, "v1");
  assert.ok(!JSON.stringify(snapshot).includes("private destination"));
  const other = join(dir, "second.git");
  git("clone", "-q", "--bare", bare, other);
  git("remote", "set-url", remote, other);
  await assert.rejects(change("delete-remote", row), /remote changed/);
  assert.equal(git("-C", other, "tag"), "v1");
  git("remote", "set-url", remote, bare);
  git("remote", "set-url", "--push", remote, other);
  await assert.rejects(change("delete-remote", row), /matching fetch and push URL/);
  await assert.rejects(change("push", local), /matching fetch and push URL/);
  git("remote", "set-url", "--add", "--push", remote, bare);
  await assert.rejects(change("delete-remote", row), /matching fetch and push URL/);
  git("config", "--unset-all", `remote.${remote}.pushurl`);
  git("config", `remote.${remote}.fetch`, "+refs/*:refs/*");
  await assert.rejects(change("delete-remote", row), /fetch refspec/);
  assert.equal(server("tag"), "v1");
  assert.equal(git("tag"), "v1");
  git("config", "--unset-all", `remote.${remote}.fetch`);
  git("remote", "set-url", remote, bare + "-missing");
  await assert.rejects(list(), error => /Cannot list/.test(error.message) && !error.message.includes("private destination"));
  await assert.rejects(change("push", local), error => /Cannot push/.test(error.message) && !error.message.includes("private destination"));
  assert.equal(await remoteTags(ctx, remote), null);
});
