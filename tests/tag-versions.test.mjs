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
const { previousTag, sortTags } = await import("../refs/tag-versions.js");
const { readTags, releaseRange } = await import("../refs/tag-git.js");
hook.deregister();

function fixture(t) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "git-tree-tag-versions-")));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const on = { PATH: process.env.PATH, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", GIT_ALLOW_PROTOCOL: "file",
    GIT_AUTHOR_NAME: "Author", GIT_AUTHOR_EMAIL: "author@example.org", GIT_COMMITTER_NAME: "Test", GIT_COMMITTER_EMAIL: "test@example.org" };
  const git = (...args) => execFileSync("git", args, { cwd: root, env: on, encoding: "utf8" }).trim();
  git("init", "-q", "-b", "main");
  let clock = 1700000000;
  const commit = subject => {
    on.GIT_COMMITTER_DATE = on.GIT_AUTHOR_DATE = `${++clock} +0000`;
    git("commit", "--allow-empty", "-qm", subject);
  };
  return { ctx: { root, on }, git, commit };
}

const names = rows => rows.map(row => row.name);

test("Version puts releases above prereleases, compares numeric identifiers exactly and keeps non-version names", () => {
  const expected = ["12", "v10.3", "app/v2.0.0", "v2.0.0-rc.10+build.1", "v2.0.0-rc.2+build.9",
    "v2.0.0-beta.x", "v2.0.0-beta.9007199254740993", "v2.0.0-beta.9007199254740992", "v2.0.0-beta", "v2.0.0-1",
    "1.11.0", "v1.9.0", "nightly", "stable"];
  const rows = Object.freeze(expected.map(name => Object.freeze({ name })).reverse());
  assert.deepEqual(names(sortTags(rows, "Version")), expected);
});

test("Name is ascending and Date sorts newest first, leaving undated remote tags last", () => {
  const rows = Object.freeze([{ name: "nightly", time: 20, commitTime: 5 }, { name: "beta", time: null },
    { name: "v2", time: 10 }, { name: "v11", commitTime: 15 }]);
  assert.deepEqual(names(sortTags(rows, "Name")), ["beta", "nightly", "v11", "v2"]);
  assert.deepEqual(names(sortTags(rows, "Date")), ["nightly", "v11", "v2", "beta"]);
});

test("release notes never use a Hold as the previous release", async t => {
  const { ctx, git, commit } = fixture(t);
  commit("baseline"); git("tag", "stable");
  commit("waiting for UAT"); git("tag", "hold/1222_JXDC-3801");
  commit("release"); git("tag", "production");
  const { rows } = await readTags(ctx);
  assert.equal((await previousTag(ctx, rows.find(r => r.name === "production"), rows)).name, "stable");
});

test("previous tag prefers the highest lower reachable version in the same series, independent of HEAD and list order", async t => {
  const { ctx, git, commit } = fixture(t);
  commit("first");
  git("tag", "app/v1.9.0");
  git("branch", "other");
  commit("release");
  git("tag", "-a", "app/v1.10.0", "-m", "release");
  commit("other releases");
  git("tag", "lib/v1.10.9");
  git("tag", "app/v1.11.0+repack");
  git("tag", "app/v2.0.0");
  commit("selected");
  git("tag", "app/v1.11.0-rc.8");
  git("tag", "-a", "app/v1.11.0", "-m", "selected");
  git("checkout", "-q", "other");
  commit("unrelated release candidate");
  git("tag", "app/v1.11.0-rc.7");
  const { rows } = await readTags(ctx);
  const selected = rows.find(r => r.name === "app/v1.11.0");
  assert.equal((await previousTag(ctx, selected, sortTags(rows, "Date"))).name, "app/v1.10.0");
  assert.equal(await previousTag(ctx, rows.find(r => r.name === "app/v1.9.0"), rows), null);
});

test("prerelease comparison skips newer releases and tags moved since the list was read", async t => {
  const { ctx, git, commit } = fixture(t);
  commit("early");
  git("tag", "v2.0.0-rc.2");
  git("tag", "v2.0.0");
  commit("later");
  git("tag", "v2.0.0-rc.9");
  commit("target");
  git("tag", "v2.0.0-rc.10");
  const { rows } = await readTags(ctx);
  git("tag", "-f", "v2.0.0-rc.9", "HEAD");
  const selected = rows.find(r => r.name === "v2.0.0-rc.10");
  assert.equal((await previousTag(ctx, selected, rows)).name, "v2.0.0-rc.2");
  assert.equal(await previousTag(ctx, { ...selected, oid: null, status: "remote" }, rows), null);
});

test("non-version tags prefer the most recent reachable commit in the same namespace", async t => {
  const { ctx, git, commit } = fixture(t);
  commit("initial");
  git("tag", "ios/alpha");
  commit("later");
  git("tag", "ios/beta");
  commit("different product");
  git("tag", "android/beta");
  commit("stable");
  git("tag", "ios/stable");
  const { rows } = await readTags(ctx);
  const selected = rows.find(r => r.name === "ios/stable");
  assert.equal((await previousTag(ctx, selected, rows)).name, "ios/beta");
});

test("release notes count target-only commits independently of HEAD and flag divergent history", async t => {
  const { ctx, git, commit } = fixture(t);
  commit("common"); git("tag", "v1"); git("branch", "side");
  commit("add feature"); commit("fix feature"); git("tag", "-a", "v2", "-m", "release");
  git("tag", "same"); git("switch", "-q", "side"); commit("unrelated"); git("tag", "side-tag");
  const { rows } = await readTags(ctx);
  const tag = name => rows.find(r => r.name === name);
  assert.deepEqual(await releaseRange(ctx, tag("v1"), tag("v2")), { commits: 2, diverged: false });
  assert.deepEqual(await releaseRange(ctx, tag("side-tag"), tag("v2")), { commits: 2, diverged: true });
  await assert.rejects(releaseRange(ctx, tag("v2"), tag("v1")), /No new commits/);
  await assert.rejects(releaseRange(ctx, tag("same"), tag("v2")), /same commit/);
  await assert.rejects(releaseRange(ctx, null, tag("v2")), /local commit tags/);
});

test("release preflight rejects a deleted base, a moved target and a rewritten annotation even on the same commit", async t => {
  const { ctx, git, commit } = fixture(t);
  commit("first"); git("tag", "v1"); commit("second"); git("tag", "-a", "v2", "-m", "original");
  const [from, to] = (await readTags(ctx)).rows;
  const check = () => assert.rejects(releaseRange(ctx, from, to), /tag changed/);
  git("tag", "-fa", "v2", "-m", "rewritten"); await check();
  git("tag", "-f", "v2", "HEAD^"); await check();
  git("update-ref", "refs/tags/v2", to.oid); git("tag", "-d", "v1"); await check();
});
