import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { previewRestore, restoreFiles } from "../stash/restore.js";

function fixture(t) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "git-tree-stash-restore-")));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const root = join(dir, "main"), linked = join(dir, "linked");
  mkdirSync(root);
  const env = { PATH: process.env.PATH, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", GIT_ALLOW_PROTOCOL: "file",
    GIT_AUTHOR_NAME: "Test", GIT_AUTHOR_EMAIL: "test@example.org", GIT_COMMITTER_NAME: "Test", GIT_COMMITTER_EMAIL: "test@example.org" };
  const options = { cwd: root, env, encoding: "utf8" };
  const git = (...args) => execFileSync("git", args, options);
  const write = (path, data) => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), data);
  };
  const read = path => readFileSync(join(root, path), "utf8");
  const commit = () => { git("add", "-A"); git("commit", "-qm", "base"); };
  const stack = () => git("stash", "list", "-z", "--format=%gd%x00%H%x00%gs");
  function stash(detached = false) {
    git("stash", "push", "--all", "-qm", "saved");
    const [oid, base, index, extra = ""] = git("rev-list", "--parents", "-1", "refs/stash").trim().split(" ");
    const row = { oid, base, index, extra, slot: "stash@{0}" };
    if (detached) git("worktree", "add", "--detach", "-q", linked);
    const target = detached ? linked : root;
    const ctx = { root: target, on: "machine", common: join(root, ".git"), branch: detached ? "" : "refs/heads/main",
      head: git("rev-parse", "HEAD").trim(), stack: stack() };
    const exec = async (command, args, { cwd, on }) => {
      assert.equal(cwd, target);
      assert.equal(on, "machine");
      const { status, stdout, stderr } = spawnSync(command, args, { ...options, cwd });
      return { code: status, stdout, stderr };
    };
    const preview = (kind, ...files) => previewRestore(exec, ctx, row, kind, files);
    const restore = plan => restoreFiles(exec, ctx, plan);
    const state = () => ({ head: git("-C", target, "rev-parse", "HEAD"), stack: stack(),
      index: readFileSync(git("-C", target, "rev-parse", "--path-format=absolute", "--git-path", "index").trim()) });
    return { preview, restore, state, ctx, row };
  }
  git("init", "-q", "-b", "main");
  write("a", "base\n");
  return { root, linked, git, read, write, commit, stash };
}

test("staged and unstaged restore different full versions on a detached linked worktree only", async t => {
  const { git, linked, write, read, commit, stash } = fixture(t);
  commit();
  write("a", "index\n"); git("add", "a");
  const binary = Buffer.from([0, 255, 9, 11, 0]);
  write("a", binary);
  const { preview, restore, state } = stash(true), before = state();
  const file = { path: "a", status: "M" }, target = join(linked, "a");
  const staged = await preview("staged", file);
  const unstaged = await preview("unstaged", file);
  assert.deepEqual(staged.items, [{ path: "a", action: "replace" }]);
  assert.equal(readFileSync(target, "utf8"), "base\n");
  await restore(staged);
  assert.equal(readFileSync(target, "utf8"), "index\n");
  await assert.rejects(restore(unstaged), /changed/);
  assert.equal(readFileSync(target, "utf8"), "index\n");
  writeFileSync(target, "base\n");
  await restore(await preview("unstaged", file));
  assert.deepEqual(readFileSync(target), binary);
  assert.equal(read("a"), "base\n");
  assert.deepEqual(state(), before);
});

test("renames add only the new literal path, and only previewed deletions can remove a file", async t => {
  const { root, git, write, read, commit, stash } = fixture(t);
  const path = ":(glob)中\n*.txt", oldPath = "old\tname";
  write(oldPath, "old content\n"); write("other.txt", "keep"); commit();
  renameSync(join(root, oldPath), join(root, path));
  rmSync(join(root, "a")); git("add", "-A");
  const { preview, restore, state } = stash(), before = state();
  const rename = { status: "R", path, oldPath }, deleted = { status: "D", path: "a" };
  await assert.rejects(preview("all", { ...rename, oldPath: "other.txt" }), /changed/);
  const plan = await preview("all", rename, deleted);
  assert.deepEqual(plan.items, [{ path, action: "add" }, { path: "a", action: "delete" }]);
  await assert.rejects(restore({ ...plan, items: [plan.items[0]] }), /changed/);
  assert.equal(read("a"), "base\n");
  await restore(plan);
  assert.equal(read(path), "old content\n");
  assert.equal(read(oldPath), "old content\n");
  assert.equal(read("other.txt"), "keep");
  assert.equal(existsSync(join(root, "a")), false);
  assert.deepEqual(state(), before);
});

test("extra files stay untracked or ignored and an intervening collision stops a batch with precise progress", async t => {
  const { root, git, write, read, commit, stash } = fixture(t);
  write(".gitignore", "secret\n"); commit();
  write("new/first", "one"); write("secret", "two"); write("third", "three");
  const { preview, restore, state } = stash(), before = state();
  const files = ["new/first", "secret", "third"].map(path => ({ path, status: "A" }));
  const plan = await preview("extra", ...files);
  write("secret", "local");
  await assert.rejects(restore(plan), /Completed: "new\/first"\nNot restored: "secret", "third"/);
  assert.equal(read("new/first"), "one");
  assert.equal(read("secret"), "local");
  assert.equal(existsSync(join(root, "third")), false);
  await assert.rejects(preview("extra", files[1]), /already exists/);
  rmSync(join(root, "secret"));
  await restore(await preview("extra", files[1]));
  assert.equal(read("secret"), "two");
  assert.deepEqual(state(), before);
  assert.equal(git("status", "--porcelain", "--ignored", "-uall"), "?? new/first\n!! secret\n");
});

test("clean checkout bytes, permissions, staged content, index lock and original stash position are required", async t => {
  const { root, git, write, read, commit, stash } = fixture(t);
  commit(); write("a", "saved\n");
  const { preview, restore } = stash(), file = { path: "a", status: "M" };
  const plan = await preview("all", file), target = join(root, "a"), mode = statSync(target).mode & 0o777;
  chmodSync(target, mode ^ 0o040);
  await assert.rejects(restore(plan), /changed/);
  chmodSync(target, mode);
  write(".git/index.lock", "occupied");
  await assert.rejects(restore(plan), /index.lock/);
  assert.equal(read(".git/index.lock"), "occupied");
  rmSync(join(root, ".git/index.lock"));
  write("a", "mine\n");
  await assert.rejects(preview("all", file), /Local changes/);
  git("add", "a"); write("a", "base\n");
  await assert.rejects(restore(plan), /Staged changes/);
  assert.equal(git("show", ":a"), "mine\n");
  git("restore", "--staged", "a");
  git("update-index", "--assume-unchanged", "a");
  await assert.rejects(preview("all", file), /hidden index/);
  git("update-index", "--no-assume-unchanged", "a");
  write("other", "change"); git("stash", "push", "-qum", "another");
  await assert.rejects(restore(plan), /changed/);
  assert.equal(read("a"), "base\n");
});

test("reject symlinks, unsafe paths, a swapped parent and a nested repository", async t => {
  const { root, git, write, read, commit, stash } = fixture(t);
  commit(); write("dir/file", "saved"); symlinkSync("a", join(root, "alias"));
  const { preview, restore } = stash(), file = { path: "dir/file", status: "A" };
  for (const path of ["../a", ".Git/config", "dir//a", "/a", "a\0b"]) {
    await assert.rejects(preview("extra", { ...file, path }), /Invalid restore path/);
  }
  await assert.rejects(preview("extra", { ...file, path: "alias" }), /symbolic link/);
  const plan = await preview("extra", file);
  write("outside/file", "keep"); symlinkSync("outside", join(root, "dir"));
  await assert.rejects(restore(plan), /symbolic link/);
  assert.equal(read("outside/file"), "keep");
  rmSync(join(root, "dir")); git("init", "-q", "dir");
  await assert.rejects(preview("extra", file), /another repository/);
  assert.equal(existsSync(join(root, "dir/file")), false);
});

test("checkout rules are bound to approval, and executable mode preserves private access", async t => {
  const { root, write, read, commit, stash } = fixture(t);
  const target = join(root, "a");
  write(".gitattributes", "a text eol=crlf\n");
  write("a", "base\r\n");
  commit(); write("a", "saved\r\n"); chmodSync(target, 0o755);
  const { preview, restore, state } = stash();
  chmodSync(target, 0o600);
  const before = state(), file = { path: "a", status: "M" };
  const plan = await preview("all", file);
  write(".gitattributes", "a text eol=lf\n");
  await assert.rejects(restore(plan), /changed/);
  assert.equal(read("a"), "base\r\n");
  write(".gitattributes", "a text eol=crlf\n");
  await restore(await preview("all", file));
  assert.equal(read("a"), "saved\r\n");
  assert.equal(statSync(target).mode & 0o777, 0o700);
  assert.deepEqual(state(), before);
});
