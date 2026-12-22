import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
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
const { createHold, holdPreview, listHoldTargets, readHoldTarget } = await import("../refs/hold-create.js");
const { changeTag, invalidateTags, remoteTags } = await import("../refs/tag-git.js");
hook.deregister();

function fixture(t) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "git-tree-holds-")));
  const root = join(dir, "work"), bare = join(dir, "origin.git");
  const on = { PATH: process.env.PATH, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null", GIT_ALLOW_PROTOCOL: "file",
    GIT_AUTHOR_NAME: "Test", GIT_AUTHOR_EMAIL: "test@example.org", GIT_COMMITTER_NAME: "Test", GIT_COMMITTER_EMAIL: "test@example.org",
    GIT_AUTHOR_DATE: "1700000000 +0000", GIT_COMMITTER_DATE: "1700000000 +0000" };
  const ctx = { root, on };
  t.after(() => { invalidateTags(ctx); rmSync(dir, { recursive: true, force: true }); });
  execFileSync("git", ["init", "-q", "-b", "main", root], { env: on });
  const git = (...args) => execFileSync("git", args, { cwd: root, env: on, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  const tree = git("mktree");
  const commit = (subject, ...parents) => git("commit-tree", tree, "-m", subject, ...parents.flatMap(p => ["-p", p]));
  const base = commit("Root"), left = commit("Trunk", base), right = commit("Feature", base);
  const hash = commit("Merge branch 'feature/jxdc-3801_login' into 'release/APP-42'", left, right);
  git("update-ref", "refs/heads/main", hash);
  const tag = { name: "hold/1222_JXDC-3801", date: new Date(2026, 11, 22), hash, message: "Waiting for UAT" };
  return { ctx, git, bare, commit, base, left, right, tag };
}

test("pick a real merge and suggest only the source issue; ambiguous and invalid IDs need manual input", async t => {
  const { ctx, left, right, tag, commit } = fixture(t);
  const choices = await listHoldTargets(ctx);
  assert.deepEqual(choices.map(item => item.sha), [tag.hash]);
  const target = await readHoldTarget(ctx, choices[0].sha);
  assert.equal(target.id, "JXDC-3801");
  assert.equal(holdPreview(target.id, new Date(2026, 11, 22)), tag.name);
  const github = commit("Merge pull request #3 from team-42/feature/JXDC-7", left, right);
  assert.equal((await readHoldTarget(ctx, github)).id, "JXDC-7");
  for (const subject of ["Merge feature/plain into release/JXDC-23", "Merge feature/JXDC-12_APP-34 into trunk"]) {
    assert.equal((await readHoldTarget(ctx, commit(subject, left, right))).id, "");
  }
  for (const bad of ["feature/JXDC-123", "JXDC-1 other", "APP-0", "APP-012", "42-12", ""]) assert.equal(holdPreview(bad), "");
  assert.equal(holdPreview("app2-7", new Date(2026, 0, 2)), "hold/0102_APP2-7");
});

test("reject roots, linear commits, replacement merges, octopus merges, stash snapshots and tag objects", async t => {
  const { ctx, git, commit, base, left, right, tag } = fixture(t);
  git("tag", "-am", "Label", "label", tag.hash);
  writeFileSync(join(ctx.root, "pending"), "pending\n");
  git("add", "pending");
  const stash = git("stash", "create", "custom title");
  const plain = commit("Merge branch 'feature/JXDC-3801'", base);
  git("replace", plain, tag.hash);
  for (const sha of [base, left, plain, commit("Octopus", left, right, base), stash, git("rev-parse", "refs/tags/label")]) {
    await assert.rejects(readHoldTarget(ctx, sha), /two-parent merge/);
    await assert.rejects(createHold(ctx, { ...tag, hash: sha }, false), /two-parent merge/);
  }
});

test("a differently named remote never substitutes for origin; explicit local holds are annotated and create-only", async t => {
  const { ctx, git, bare, tag } = fixture(t);
  git("init", "-q", "--bare", bare);
  git("remote", "add", "upstream", bare);
  await assert.rejects(createHold(ctx, tag, true), /No origin/);
  await assert.rejects(createHold(ctx, { ...tag, message: "  \n" }, false), /reason/);
  for (const name of ["release/1222_JXDC-3801", "hold/1222_feature/JXDC-3801", "hold/1221_JXDC-3801", "hold/1222_APP-0"]) {
    await assert.rejects(createHold(ctx, { ...tag, name }, false), /Invalid hold tag/);
  }
  assert.equal(git("tag"), "");
  const row = await createHold(ctx, tag, false);
  assert.equal(row.type, "annotated");
  assert.equal(row.message, tag.message);
  assert.equal(row.hash, tag.hash);
  await assert.rejects(createHold(ctx, { ...tag, message: "replacement" }, false), /already exists locally/);
  assert.equal(git("rev-parse", `refs/tags/${tag.name}`), row.oid);
  assert.equal(git("-C", bare, "tag"), "");
});

test("recheck origin even after a clean cache and block duplicate names before creating a local ref", async t => {
  const { ctx, git, bare, tag } = fixture(t);
  git("init", "-q", "--bare", bare);
  git("remote", "add", "origin", bare);
  await remoteTags(ctx, "origin", true);
  git("push", "-q", "origin", `${tag.hash}:refs/tags/${tag.name}`);
  for (const push of [true, false]) await assert.rejects(createHold(ctx, tag, push), /already exists on origin/);
  assert.equal(git("tag"), "");
  assert.equal(git("-C", bare, "rev-parse", `refs/tags/${tag.name}`), tag.hash);
});

test("retry uses the original endpoint and annotated object after a failed push", async t => {
  const { ctx, git, bare, tag } = fixture(t);
  git("init", "-q", "--bare", bare);
  git("remote", "add", "origin", bare);
  const row = await createHold(ctx, tag, true);
  const other = `${bare}-other`;
  git("init", "-q", "--bare", other);
  git("remote", "set-url", "origin", other);
  await assert.rejects(changeTag(ctx, "push", row, "origin"), /remote changed/);
  assert.equal(git("-C", other, "tag"), "");
  assert.equal(git("rev-parse", `refs/tags/${tag.name}`), row.oid);
  git("remote", "set-url", "origin", bare);
  await changeTag(ctx, "push", row, "origin");
  assert.equal(git("-C", bare, "rev-parse", `refs/tags/${tag.name}`), row.oid);
});
