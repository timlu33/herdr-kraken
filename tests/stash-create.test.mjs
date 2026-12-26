import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { branchStash, createStash, previewBranch, previewCreate } from "../stash/create.js";

const env = { PATH: process.env.PATH, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", GIT_ALLOW_PROTOCOL: "file",
  GIT_AUTHOR_NAME: "Test", GIT_AUTHOR_EMAIL: "test@example.org", GIT_COMMITTER_NAME: "Test", GIT_COMMITTER_EMAIL: "test@example.org" };
const normal = { mode: "normal", include: "tracked", message: "" };

function fixture(t) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "git-tree-stash-create-")));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const options = { cwd: root, env, encoding: "utf8" };
  const git = (...args) => execFileSync("git", args, options);
  const write = (path, text) => writeFileSync(join(root, path), text);
  const read = path => readFileSync(join(root, path), "utf8");
  const exec = async (command, args, { cwd, on }) => {
    assert.equal(cwd, root);
    assert.equal(on, "machine");
    const { status, stdout, stderr } = spawnSync(command, args, options);
    return { code: status, stdout, stderr };
  };
  git("init", "-q", "-b", "main");
  write("a", "base\n");
  write("b", "base\n");
  write(".gitignore", "secret\n");
  git("add", ".");
  const ctx = { root, on: "machine", common: join(root, ".git"), branch: "refs/heads/main", head: "", stack: "" };
  const commit = () => {
    git("commit", "-qam", "base");
    ctx.head = git("rev-parse", "HEAD").trim();
  };
  const stash = () => {
    write("a", "saved\n");
    git("stash", "push", "-qm", "saved");
    ctx.stack = git("stash", "list", "-z", "--format=%gd%x00%H%x00%gs");
    const [oid, base, index] = git("rev-list", "--parents", "-1", "refs/stash").trim().split(" ");
    return { oid, base, index, extra: "", slot: "stash@{0}" };
  };
  return { root, ctx, git, exec, write, read, commit, stash };
}

test("blocks unborn HEAD, empty scope, incompatible options and changed file content", async t => {
  const { ctx, git, exec, write, commit, read } = fixture(t);
  assert.match((await previewCreate(exec, ctx, normal)).blocked, /first commit/);
  commit();
  write("extra", "one");
  assert.match((await previewCreate(exec, ctx, normal)).blocked, /No changes/);
  assert.match((await previewCreate(exec, ctx, { ...normal, mode: "staged", include: "all" })).blocked, /cannot include/);
  const plan = await previewCreate(exec, ctx, { ...normal, include: "untracked" });
  write("extra", "two");
  await assert.rejects(createStash(exec, ctx, plan), /changed/);
  assert.equal(read("extra"), "two");
  assert.equal(git("stash", "list"), "");
});

test("normal stash saves overlapping changes and ignored files after matching --all preview", async t => {
  const { root, ctx, git, exec, write, read, commit, stash } = fixture(t);
  commit();
  const previous = stash();
  write("a", "index\n");
  git("add", "a");
  write("a", "work\n");
  write("secret", "ignored");
  write("中\nfile", "new");
  const options = { ...normal, include: "all", message: "--keep-index" };
  const stale = await previewCreate(exec, ctx, options);
  assert.deepEqual(stale.counts, { staged: 1, unstaged: 1, untracked: 1, ignored: 1, conflicts: 0 });
  write("secret", "updated");
  await assert.rejects(createStash(exec, ctx, stale), /changed/);
  const plan = await previewCreate(exec, ctx, options);
  assert.match(await createStash(exec, ctx, plan), /New stash/);
  assert.equal(git("show", "stash^2:a"), "index\n");
  assert.equal(git("show", "stash:a"), "work\n");
  assert.equal(git("show", "stash^3:secret"), "updated");
  assert.equal(git("show", "stash^3:中\nfile"), "new");
  assert.match(git("log", "-1", "--format=%s", "stash"), /--keep-index/);
  assert.equal(git("rev-parse", "stash@{1}").trim(), previous.oid);
  assert.equal(read("a"), "base\n");
  assert.equal(git("show", ":a"), "base\n");
  assert.equal(existsSync(join(root, "secret")), false);
});

for (const mode of ["keep", "staged"]) test(`${mode} preserves only the requested changes`, async t => {
  const { ctx, git, exec, write, read, commit } = fixture(t);
  commit();
  write("a", "stage\n");
  git("add", "a");
  write("b", "work\n");
  const options = { ...normal, mode };
  const stale = await previewCreate(exec, ctx, options);
  write("b", "later\n");
  await assert.rejects(createStash(exec, ctx, stale), /changed/);
  await createStash(exec, ctx, await previewCreate(exec, ctx, options));
  assert.equal(git("show", "stash^2:a"), "stage\n");
  assert.equal(git("show", "stash:b"), mode === "keep" ? "later\n" : "base\n");
  assert.equal(read("a"), mode === "keep" ? "stage\n" : "base\n");
  assert.equal(git("show", ":a"), read("a"));
  assert.equal(read("b"), mode === "keep" ? "base\n" : "later\n");
});

test("staged cleanup failure reports the new OID and surviving edits", async t => {
  const { ctx, git, exec, write, read, commit } = fixture(t);
  commit();
  write("a", "index\n");
  git("add", "a");
  write("a", "overlap\n");
  const plan = await previewCreate(exec, ctx, { ...normal, mode: "staged" });
  await assert.rejects(createStash(exec, ctx, plan), error => {
    assert.ok(error.message.includes(git("rev-parse", "refs/stash").trim()));
    assert.match(error.message, /Remaining:.*unstaged/);
    return true;
  });
  assert.equal(read("a"), "overlap\n");
  assert.equal(git("stash", "list", "--format=%H").trim().split("\n").length, 1);
});

test("creates from the first parent, not current HEAD or stash; never drops the source", async t => {
  const { ctx, git, exec, write, read, commit, stash } = fixture(t);
  commit();
  const row = stash();
  write("b", "later\n");
  commit();
  await assert.rejects(previewBranch(exec, ctx, row, "main"), /exists/);
  await assert.rejects(previewBranch(exec, ctx, { ...row, base: ctx.head }, "recover"), /parents/);
  const plan = await previewBranch(exec, ctx, row, "recover");
  await branchStash(exec, ctx, plan);
  assert.equal(git("symbolic-ref", "HEAD").trim(), "refs/heads/recover");
  assert.equal(git("rev-parse", "HEAD").trim(), row.base);
  assert.equal(read("a"), "saved\n");
  assert.equal(read("b"), "base\n");
  assert.equal(git("show", ":a"), "base\n");
  assert.equal(git("rev-parse", "stash").trim(), row.oid);
});

test("rejects a now dirty target and a colliding ref before creating the branch", async t => {
  const { ctx, git, exec, write, read, commit, stash } = fixture(t);
  commit();
  const plan = await previewBranch(exec, ctx, stash(), "rescue");
  write("a", "later\n");
  await assert.rejects(branchStash(exec, ctx, plan), /clean/);
  assert.equal(git("branch", "--list", "rescue"), "");
  git("branch", "rescue");
  await assert.rejects(branchStash(exec, ctx, plan), /exists/);
  assert.equal(git("symbolic-ref", "HEAD").trim(), ctx.branch);
  assert.equal(read("a"), "later\n");
});

test("failed checkout hook reports current branch without applying or removing the stash", async t => {
  const { root, ctx, git, exec, read, commit, stash } = fixture(t);
  commit();
  const row = stash();
  const plan = await previewBranch(exec, ctx, row, "rescue");
  writeFileSync(join(root, ".git/hooks/post-checkout"), "#!/bin/sh\nexit 1\n", { mode: 0o755 });
  await assert.rejects(branchStash(exec, ctx, plan), /Created rescue.*apply not attempted.*refs\/heads\/rescue/);
  assert.equal(read("a"), "base\n");
  assert.equal(git("rev-parse", "stash").trim(), row.oid);
});
