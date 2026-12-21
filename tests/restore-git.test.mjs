import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { applyRestore, previewRestore } from "../history/restore-git.js";

function fixture(t, path = "file.txt", contents = "initial\n") {
  const root = mkdtempSync(join(tmpdir(), "git-tree-restore-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const env = { PATH: process.env.PATH, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", GIT_ALLOW_PROTOCOL: "file",
    GIT_AUTHOR_NAME: "Test", GIT_AUTHOR_EMAIL: "test@example.org", GIT_COMMITTER_NAME: "Test", GIT_COMMITTER_EMAIL: "test@example.org" };
  const options = { cwd: root, env, encoding: "utf8" };
  const git = (...args) => execFileSync("git", args, options).trim();
  const ctx = { root, path, on: "remote" };
  const exec = async (command, args, { cwd, on }) => {
    assert.equal(cwd, root);
    assert.equal(on, ctx.on);
    const { status, stdout, stderr } = spawnSync(command, args, options);
    return { code: status, stdout, stderr };
  };
  const write = (value, name = ctx.path) => {
    mkdirSync(dirname(join(root, name)), { recursive: true });
    writeFileSync(join(root, name), value);
  };
  const read = (name = ctx.path) => readFileSync(join(root, name));
  const commit = message => {
    git("add", "-A"); git("commit", "-qm", message);
    return git("rev-parse", "HEAD");
  };
  git("init", "-q", "-b", "main");
  write(contents);
  const version = { path, hash: commit("first") };
  const preview = () => previewRestore(exec, ctx, version);
  const apply = snapshot => applyRestore(exec, ctx, version, snapshot);
  return { root, ctx, version, git, read, write, commit, preview, apply };
}

test("preview and restore a renamed file at its literal current path without staging or committing", async t => {
  const old = "old\tname\n", current = ":(glob)app\n*.txt";
  const { root, ctx, version, git, read, write, commit, preview, apply } = fixture(t, old);
  renameSync(join(root, old), join(root, current));
  ctx.path = current;
  write("committed\n");
  write("other\n", "app.txt");
  const head = commit("rename");
  write("staged\n"); git("add", "-A");
  write("unsaved\n"); write("unrelated\n", "app.txt");
  const index = read(".git/index"), snapshot = await preview();
  assert.equal(snapshot.commit, version.hash);
  assert.equal(snapshot.subject, "first");
  assert.equal(snapshot.author, "Test");
  assert.equal(snapshot.dirty, true);
  assert.match(snapshot.patch, /-unsaved\n\+initial\n/);
  assert.equal(read().toString(), "unsaved\n");
  await apply(snapshot);
  assert.equal(read().toString(), "initial\n");
  assert.equal(existsSync(join(root, old)), false);
  assert.equal(read("app.txt").toString(), "unrelated\n");
  assert.deepEqual(read(".git/index"), index);
  assert.equal(git("rev-parse", "HEAD"), head);
});

test("recheck file bytes, permissions, and staged bytes even when Git status stays the same", async t => {
  const { root, ctx, git, read, write, preview, apply } = fixture(t);
  write("staged\n"); git("add", "-A"); write("pending\n");
  const snapshot = await preview();
  write("changed\n");
  await assert.rejects(apply(snapshot), /changed/);
  assert.equal(read().toString(), "changed\n");
  write("pending\n");
  const file = join(root, ctx.path), mode = statSync(file).mode & 0o777;
  chmodSync(file, mode ^ 0o100);
  await assert.rejects(apply(snapshot), /changed/);
  chmodSync(file, mode);
  write("staged again\n"); git("add", "-A"); write("pending\n");
  await assert.rejects(apply(snapshot), /changed/);
  assert.equal(read().toString(), "pending\n");
  assert.equal(git("show", `:${ctx.path}`), "staged again");
});

test("a deleted binary can be recreated, but an intervening untracked replacement requires a fresh preview", async t => {
  const bytes = Buffer.from([0, 255, 128, 0, 1]);
  const { root, git, read, write, preview, apply } = fixture(t, "nested/file", bytes);
  rmSync(join(root, "nested"), { recursive: true });
  const deletion = await preview();
  assert.equal(deletion.dirty, true);
  assert.equal(deletion.oldMode, "missing");
  assert.match(deletion.patch, /Binary files/);
  await apply(deletion);
  assert.deepEqual(read(), bytes);
  git("rm", "-q", "nested/file");
  const stagedDeletion = await preview();
  write("untracked");
  await assert.rejects(apply(stagedDeletion), /changed/);
  assert.equal(read().toString(), "untracked");
  const replacement = await preview();
  assert.equal(replacement.dirty, true);
  await apply(replacement);
  assert.deepEqual(read(), bytes);
  assert.equal(git("ls-files"), "");
});

test("a clean mode-only restore honors the historical executable bit and preserves private access", async t => {
  const { root, version, commit, preview, apply } = fixture(t, "-");
  const file = join(root, "-");
  chmodSync(file, 0o700);
  version.hash = commit("executable");
  chmodSync(file, 0o600);
  commit("not executable");
  const snapshot = await preview();
  assert.equal(snapshot.changed, true);
  assert.equal(snapshot.dirty, false);
  assert.equal(snapshot.mode, "100755");
  await apply(snapshot);
  assert.equal(statSync(file).mode & 0o777, 0o700);
  assert.equal((await preview()).changed, false);
});

test("conflicts introduced after preview and unresolved index stages both block restore", async t => {
  const { git, commit, read, write, preview, apply } = fixture(t);
  git("branch", "other");
  write("main\n"); commit("main");
  git("checkout", "-q", "other");
  write("other\n"); commit("other");
  const snapshot = await preview();
  assert.throws(() => git("merge", "main"));
  const conflict = read();
  await assert.rejects(apply(snapshot), /conflict/);
  await assert.rejects(preview(), /conflict/);
  assert.deepEqual(read(), conflict);
});

test("refuse non-regular versions, unsafe paths, nested repositories, and symlink swaps", async t => {
  const { root, ctx, version, git, read, write, commit, preview, apply } = fixture(t, "dir/file");
  write("pending\n"); write("keep\n", "target/file");
  const snapshot = await preview();
  rmSync(join(root, "dir"), { recursive: true });
  symlinkSync("target", join(root, "dir"));
  await assert.rejects(apply(snapshot), /symbolic link/);
  assert.equal(read("target/file").toString(), "keep\n");
  rmSync(join(root, "dir")); mkdirSync(join(root, "dir"));
  symlinkSync("../target/file", join(root, "dir/file"));
  await assert.rejects(preview(), /symbolic link/);
  const linked = commit("link");
  rmSync(join(root, "dir/file")); write("regular\n");
  await assert.rejects(preview(), /symbolic link/);
  version.hash = linked;
  await assert.rejects(preview(), /regular file/);
  version.hash = "HEAD~1";
  await assert.rejects(preview(), /historical/);
  version.hash = git("rev-parse", "HEAD~1");
  for (const path of ["", "../escape", "/absolute", "dir//file", "./file", ".GiT/config", "dir/../file", "bad\0name"]) {
    ctx.path = path;
    await assert.rejects(preview(), /Invalid file path/);
  }
  ctx.path = "target/file";
  git("init", "-q", "target");
  await assert.rejects(preview(), /another repository/);
  assert.equal(read("target/file").toString(), "keep\n");
});

test("HEAD uses checkout line endings and a later commit invalidates approval", async t => {
  const { version, git, read, write, commit, preview, apply } = fixture(t);
  write("file.txt text eol=crlf\n", ".gitattributes");
  const head = commit("checkout attributes");
  version.hash = "HEAD";
  write("working\r\n");
  const snapshot = await preview();
  assert.equal(snapshot.commit, head);
  git("commit", "--allow-empty", "-qm", "moved HEAD");
  await assert.rejects(apply(snapshot), /changed/);
  assert.equal(read().toString(), "working\r\n");
  await apply(await preview());
  assert.equal(read().toString(), "initial\r\n");
});
