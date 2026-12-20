import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";

const host = `import { spawnSync } from "node:child_process";
export async function exec(command, args, { cwd, on, timeout }) {
  const { status, stdout, stderr } = spawnSync(command, args, { cwd, env: on, timeout, encoding: "utf8" });
  return { code: status, stdout, stderr };
}`;
const hook = registerHooks({
  resolve(name, context, next) {
    return name === "herdr" ? { shortCircuit: true, url: `data:text/javascript,${encodeURIComponent(host)}` } : next(name, context);
  },
});
const { operationDetails, recoverBranch, checkoutRecovery } = await import("../recovery/operation.js");
hook.deregister();

function fixture(t) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "git-tree-recovery-")));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const root = join(dir, "repo"), linked = join(dir, "linked\ntree");
  mkdirSync(root);
  const on = { PATH: process.env.PATH, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", GIT_ALLOW_PROTOCOL: "file",
    GIT_AUTHOR_NAME: "Author", GIT_AUTHOR_EMAIL: "author@example.org", GIT_COMMITTER_NAME: "Test", GIT_COMMITTER_EMAIL: "test@example.org",
    GIT_AUTHOR_DATE: "1700000000 +0000", GIT_COMMITTER_DATE: "1700000001 +0000" };
  const git = (...args) => execFileSync("git", args, { cwd: root, env: on, encoding: "utf8" }).trim();
  const write = (path, content) => writeFileSync(join(root, path), content);
  const commit = message => {
    git("add", "-A");
    git("commit", "--allow-empty", "-qm", message);
    return git("rev-parse", "HEAD");
  };
  git("init", "-q", "-b", "main");
  write("file", "base\n");
  const base = commit("base");
  return { ctx: { root, on }, linked, git, write, commit, base };
}

test("details read a lost commit, count both sides of divergent history and count a rename once", async t => {
  const { ctx, git, base, commit, write } = fixture(t);
  git("mv", "file", "old\nname");
  commit("rename");
  write("lost", "old side");
  const message = "lost subject\n\nFirst paragraph\n\nSecond\tparagraph.";
  const before = commit(message);
  git("reset", "--hard", "-q", base);
  write("new", "new side");
  const after = commit("new subject");
  git("config", "diff.renames", "false");
  assert.deepEqual(await operationDetails(ctx, { before, after }), {
    before: { hash: before, subject: "lost subject", author: "Author", time: 1700000001, body: message },
    after: { hash: after, subject: "new subject", author: "Author", time: 1700000001, body: "new subject" },
    removed: 2, added: 1, files: 3,
  });
  const reset = await operationDetails(ctx, { before, after: base });
  assert.deepEqual([reset.removed, reset.added, reset.files], [2, 0, 2]);
});

test("initial, expired and non-commit sides are unavailable, while equal live commits have zero changes", async t => {
  const { ctx, git, base } = fixture(t);
  const side = { hash: base, subject: "base", author: "Author", body: "base", time: 1700000001 };
  const unknown = { removed: null, added: null, files: null };
  const missing = "f".repeat(base.length);
  for (const before of [null, "0".repeat(base.length), missing, git("rev-parse", "HEAD:file")]) {
    assert.deepEqual(await operationDetails(ctx, { before, after: base }), { before: null, after: side, ...unknown });
  }
  assert.deepEqual(await operationDetails(ctx, { before: base, after: missing }), { before: side, after: null, ...unknown });
  assert.deepEqual(await operationDetails(ctx, { before: missing, after: missing }), { before: null, after: null, ...unknown });
  assert.deepEqual(await operationDetails(ctx, { before: base, after: base }),
    { before: side, after: side, removed: 0, added: 0, files: 0 });
});

test("creating a recovery branch preserves HEAD, staged, unstaged and untracked work; unsafe checkout leaves it intact", async t => {
  const { ctx, git, write, commit, base } = fixture(t);
  write("file", "lost\n");
  const lost = commit("lost");
  git("reset", "--hard", "-q", base);
  git("config", "branch.autoSetupMerge", "always");
  write("file", "staged\n");
  git("add", "file");
  write("file", "unstaged\n");
  write("untracked", "local\n");
  const name = "recovery/$lost";
  const verify = () => {
    assert.equal(git("symbolic-ref", "HEAD"), "refs/heads/main");
    assert.equal(git("rev-parse", "HEAD"), base);
    assert.equal(git("rev-parse", `refs/heads/${name}`), lost);
    assert.equal(git("for-each-ref", "--format=%(upstream)", `refs/heads/${name}`), "");
    assert.equal(git("show", ":file"), "staged");
    assert.equal(readFileSync(join(ctx.root, "file"), "utf8"), "unstaged\n");
    assert.equal(readFileSync(join(ctx.root, "untracked"), "utf8"), "local\n");
  };
  await recoverBranch(ctx, name, lost);
  verify();
  await assert.rejects(checkoutRecovery(ctx, name, lost), /overwritten|local changes/i);
  verify();
  git("stash", "push", "-q");
  await checkoutRecovery(ctx, name, lost);
  assert.equal(git("symbolic-ref", "HEAD"), `refs/heads/${name}`);
  assert.equal(git("rev-parse", "HEAD"), lost);
  assert.equal(readFileSync(join(ctx.root, "file"), "utf8"), "lost\n");
});

test("checkout refuses to overwrite an ignored local file", async t => {
  const { ctx, git, write, commit, base } = fixture(t);
  write("ignored", "in commit");
  const lost = commit("track ignored");
  git("reset", "--hard", "-q", base);
  write(".gitignore", "ignored\n");
  write("ignored", "local");
  await recoverBranch(ctx, "recover", lost);
  await assert.rejects(checkoutRecovery(ctx, "recover", lost), /overwritten/i);
  assert.equal(readFileSync(join(ctx.root, "ignored"), "utf8"), "local");
  assert.equal(git("branch", "--show-current"), "main");
});

test("creation requires an exact commit object and a literal new local branch name", async t => {
  const { ctx, git, base, commit } = fixture(t);
  git("switch", "-qc", "other");
  const tip = commit("tip");
  git("switch", "-q", "main");
  git("tag", "-a", "annotated", "-m", "annotation");
  for (const name of ["", "a\0b", "bad..name", "--help", "@{-1}", "HEAD", "trailing ", "a\nb"]) {
    await assert.rejects(recoverBranch(ctx, name, base), /Invalid branch name/);
  }
  for (const hash of ["HEAD", "f".repeat(base.length), git("rev-parse", "HEAD:file"), git("rev-parse", "annotated")]) {
    await assert.rejects(recoverBranch(ctx, "recover", hash), /commit/i);
  }
  await assert.rejects(recoverBranch(ctx, "other", base), /already exists/);
  assert.equal(git("rev-parse", "other"), tip);
  assert.equal(git("branch", "--list", "recover"), "");
  git("symbolic-ref", "refs/heads/dangling", "refs/heads/unborn");
  await assert.rejects(recoverBranch(ctx, "dangling", base), /already exists/);
  assert.equal(git("symbolic-ref", "refs/heads/dangling"), "refs/heads/unborn");
  assert.equal(git("branch", "--list", "unborn"), "");
});

test("recovery never populates an unborn branch in this or another worktree", async t => {
  const { ctx, git, base, linked } = fixture(t);
  git("worktree", "add", "-q", "--detach", linked, base);
  git("-C", linked, "switch", "-q", "--orphan", "there");
  git("switch", "-q", "--orphan", "here");
  for (const name of ["here", "there"]) {
    await assert.rejects(recoverBranch(ctx, name, base), /worktree/i);
    assert.equal(git("branch", "--list", name), "");
  }
  await recoverBranch(ctx, "another", base);
  assert.equal(git("symbolic-ref", "HEAD"), "refs/heads/here");
  assert.equal(git("-C", linked, "symbolic-ref", "HEAD"), "refs/heads/there");
});

test("checkout rejects moved, deleted and symbolic replacements, even with a matching tag", async t => {
  const { ctx, git, base, commit } = fixture(t);
  const tip = commit("tip");
  const check = async () => {
    await assert.rejects(checkoutRecovery(ctx, "recover", base), /changed|deleted/);
    assert.equal(git("branch", "--show-current"), "main");
  };
  await recoverBranch(ctx, "recover", base);
  git("tag", "recover", base);
  git("update-ref", "refs/heads/recover", tip);
  await check();
  git("update-ref", "-d", "refs/heads/recover");
  await check();
  git("branch", "other", base);
  git("symbolic-ref", "refs/heads/recover", "refs/heads/other");
  await check();
});
