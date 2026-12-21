import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { applyResolve, previewResolve } from "../staging/resolve-git.js";

function conflict(t, { path = "file.txt", deletion = false, link = false } = {}) {
  const root = mkdtempSync(join(tmpdir(), "git-tree-resolve-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const env = { PATH: process.env.PATH, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", GIT_ALLOW_PROTOCOL: "file",
    GIT_AUTHOR_NAME: "Test", GIT_AUTHOR_EMAIL: "test@example.org", GIT_COMMITTER_NAME: "Test", GIT_COMMITTER_EMAIL: "test@example.org" };
  const options = { cwd: root, env, encoding: "utf8" };
  const git = (...args) => execFileSync("git", ["--literal-pathspecs", ...args], options).trim();
  const ctx = { root, path, on: "remote" };
  const exec = async (command, args, { cwd, on }) => {
    assert.equal(cwd, root);
    assert.equal(on, ctx.on);
    const { status, stdout, stderr } = spawnSync(command, args, options);
    return { code: status, stdout, stderr };
  };
  const file = join(root, path);
  mkdirSync(dirname(file), { recursive: true });
  const write = value => writeFileSync(file, value);
  const commit = value => {
    if (link) { rmSync(file, { force: true }); symlinkSync(value, file); }
    else if (value === "deleted") rmSync(file);
    else write(`${value}\n`);
    git("add", "-A"); git("commit", "-qm", value);
  };
  git("init", "-q", "-b", "main");
  commit("original");
  git("branch", "other");
  commit("ours");
  git("checkout", "-q", "other");
  commit(deletion ? "deleted" : "theirs");
  git("checkout", "-q", "main");
  assert.equal(spawnSync("git", ["merge", "other"], options).status, 1);
  const unresolved = () => git("ls-files", "--unmerged", "--", path);
  assert.ok(unresolved());
  const preview = () => previewResolve(exec, ctx);
  const apply = (snapshot, confirm) => applyResolve(exec, ctx, snapshot, confirm);
  const updateIndex = input => execFileSync("git", ["update-index", "--index-info"], { ...options, input });
  return { root, file, ctx, git, write, unresolved, preview, apply, updateIndex };
}

test("resolve only the literal file, preserving unrelated index and worktree edits and the merge in progress", async t => {
  const path = ":(glob)*.txt";
  const { root, git, write, preview, apply, unresolved } = conflict(t, { path });
  const head = git("rev-parse", "HEAD"), merge = git("rev-parse", "MERGE_HEAD");
  writeFileSync(join(root, "other.txt"), "staged\n");
  git("add", "other.txt");
  writeFileSync(join(root, "other.txt"), "pending\n");
  write("resolved\n");
  const before = readFileSync(join(root, ".git/index")), snapshot = await preview();
  assert.equal(snapshot.markers, false);
  assert.equal(snapshot.deleted, false);
  assert.deepEqual(readFileSync(join(root, ".git/index")), before);
  await apply(snapshot);
  assert.equal(unresolved(), "");
  assert.equal(git("show", `:${path}`), "resolved");
  assert.equal(git("show", ":other.txt"), "staged");
  assert.equal(readFileSync(join(root, "other.txt"), "utf8"), "pending\n");
  assert.equal(git("rev-parse", "HEAD"), head);
  assert.equal(git("rev-parse", "MERGE_HEAD"), merge);
  await assert.rejects(apply(snapshot), /no longer conflicted/);
  await assert.rejects(preview(), /no longer conflicted/);
});

test("reject real conflict markers without the separate approval, even if UI metadata is stale", async t => {
  const { file, git, preview, apply, unresolved } = conflict(t);
  const stages = unresolved(), snapshot = await preview();
  assert.equal(snapshot.markers, true);
  await assert.rejects(apply({ ...snapshot, markers: false }), /Confirm.*markers/);
  assert.equal(unresolved(), stages);
  await apply(snapshot, true);
  assert.equal(unresolved(), "");
  assert.equal(git("show", ":file.txt"), readFileSync(file, "utf8").trim());
});

test("detect isolated diff3, separator, end and custom-sized markers beyond the start of the file", async t => {
  const { root, write, preview } = conflict(t);
  for (const marker of ["||||||| base", "=======", "  >>>>>>> theirs"]) {
    write("line\n".repeat(2000) + marker + "\r\n");
    assert.equal((await preview()).markers, true);
  }
  writeFileSync(join(root, ".gitattributes"), "*.txt conflict-marker-size=4\n");
  write("<<<< ours\n");
  assert.equal((await preview()).markers, true);
});

test("a modify/delete conflict can retain a file or stage deletion, but approval cannot cross that boundary", async t => {
  const { file, write, git, preview, apply, unresolved } = conflict(t, { path: "dir/file", deletion: true });
  const keep = await preview();
  assert.equal(keep.deleted, false);
  rmSync(file);
  await assert.rejects(apply(keep), /changed/);
  const remove = await preview();
  assert.equal(remove.deleted, true);
  write("not deleted\n");
  await assert.rejects(apply(remove), /changed/);
  assert.ok(unresolved());
  rmSync(dirname(file), { recursive: true });
  await apply(remove);
  assert.equal(git("ls-files", "--", "dir/file"), "");
  assert.equal(git("diff", "--cached", "--name-status"), "D\tdir/file");
  assert.equal(existsSync(file), false);
});

test("bind approval to raw file bytes, executable mode and every unmerged stage", async t => {
  const { root, file, git, write, preview, apply, unresolved, updateIndex } = conflict(t);
  writeFileSync(join(root, ".gitattributes"), "*.txt text eol=lf\n");
  write("resolution\r\n");
  const snapshot = await preview();
  write("resolution\n");
  await assert.rejects(apply(snapshot), /changed/);
  write("resolution\r\n");
  const mode = statSync(file).mode & 0o777;
  chmodSync(file, mode ^ 0o100);
  await assert.rejects(apply(snapshot), /changed/);
  chmodSync(file, mode);
  const before = unresolved();
  const blob = git("rev-parse", ":3:file.txt");
  updateIndex(`100644 ${blob} 2\tfile.txt\n`);
  assert.ok(unresolved());
  assert.notEqual(unresolved(), before);
  await assert.rejects(apply(snapshot), /changed/);
  await apply(await preview());
  assert.equal(git("show", ":file.txt"), "resolution");
  assert.equal(readFileSync(file, "utf8"), "resolution\r\n");
});

test("a concurrent writer's index lock is never removed or overwritten", async t => {
  const { root, write, preview, apply, unresolved } = conflict(t);
  write("fixed\n");
  const snapshot = await preview(), stages = unresolved(), lock = join(root, ".git/index.lock");
  writeFileSync(lock, "other writer");
  await assert.rejects(apply(snapshot), /Cannot lock/);
  assert.equal(readFileSync(lock, "utf8"), "other writer");
  assert.equal(unresolved(), stages);
});

test("reject binary, directory, symlink, embedded repository and unsafe paths without changing the conflict", async t => {
  const { root, file, ctx, write, preview, apply, unresolved } = conflict(t, { path: "dir/file" });
  write("ok\n");
  const snapshot = await preview(), stages = unresolved();
  write(Buffer.from([65, 0, 66]));
  await assert.rejects(preview(), /Binary/);
  rmSync(file); mkdirSync(file);
  await assert.rejects(preview(), /regular files/);
  rmSync(file, { recursive: true }); symlinkSync("missing", file);
  await assert.rejects(apply(snapshot), /symbolic link/);
  rmSync(dirname(file), { recursive: true }); symlinkSync("absent", dirname(file));
  await assert.rejects(preview(), /symbolic link/);
  rmSync(dirname(file)); mkdirSync(join(root, "dir/.git"), { recursive: true });
  await assert.rejects(preview(), /nested repository/);
  for (const path of ["", "./file", "a/../file", "/abs", ".Git/index", "a//file", "dir/", "a\0b"]) {
    ctx.path = path;
    await assert.rejects(preview(), /Invalid file path/);
  }
  assert.equal(unresolved(), stages);
});

test("a regular working file cannot disguise an unmerged symbolic link", async t => {
  const { file, write, preview } = conflict(t, { link: true });
  rmSync(file); write("ordinary text\n");
  await assert.rejects(preview(), /symbolic link/);
});
