import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { applyResolve, deleteConflict, previewResolve, readConflict, writeConflict } from "../staging/resolve-git.js";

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
  return { root, file, ctx, exec, git, write, unresolved, preview, apply, updateIndex };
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

test("read a conflict with its versions, save it unresolved, then save and stage the result", async t => {
  const { root, file, ctx, exec, git, unresolved } = conflict(t, { path: "dir/檔 案.txt" });
  chmodSync(file, 0o755);
  const read = await readConflict(exec, ctx), index = readFileSync(join(root, ".git/index"));
  assert.equal(read.text, readFileSync(file, "utf8"));
  assert.deepEqual([1, 2, 3].map(n => git("cat-file", "blob", read.stages[n])), ["original", "ours", "theirs"]);
  assert.equal(read.size, 7);
  const text = `${"登入 %s \\n $HOME\n".repeat(1500)}${read.text}`;
  await writeConflict(exec, ctx, read, text);
  assert.equal(readFileSync(file, "utf8"), text);
  assert.ok(unresolved());
  assert.deepEqual(readFileSync(join(root, ".git/index")), index);
  // The version read before saving no longer matches.
  await assert.rejects(writeConflict(exec, ctx, read, "late\n"), /changed/);
  const again = await readConflict(exec, ctx);
  await assert.rejects(writeConflict(exec, ctx, again, text, { stage: true }), /remaining conflict markers/);
  assert.equal(readFileSync(file, "utf8"), text);
  await writeConflict(exec, ctx, again, "both\n", { stage: true });
  assert.equal(readFileSync(file, "utf8"), "both\n");
  assert.equal(unresolved(), "");
  assert.equal(git("show", ":dir/檔 案.txt"), "both");
  assert.equal(statSync(file).mode & 0o777, 0o755);
  assert.deepEqual(readdirSync(join(root, "dir")), ["檔 案.txt"]);
});

test("an edit, a staged version or another writer's lock since reading keeps the file as it is", async t => {
  const { root, file, ctx, exec, git, write, unresolved } = conflict(t);
  const read = await readConflict(exec, ctx), stage = { stage: true };
  write("edited elsewhere\n");
  await assert.rejects(writeConflict(exec, ctx, read, "mine\n", stage), /changed/);
  await assert.rejects(deleteConflict(exec, ctx, read), /changed/);
  assert.equal(readFileSync(file, "utf8"), "edited elsewhere\n");
  const again = await readConflict(exec, ctx), lock = join(root, ".git/index.lock");
  writeFileSync(lock, "other");
  await assert.rejects(writeConflict(exec, ctx, again, "mine\n", stage), /lock/);
  assert.equal(readFileSync(lock, "utf8"), "other");
  assert.equal(readFileSync(file, "utf8"), "edited elsewhere\n");
  rmSync(lock);
  assert.ok(unresolved());
  git("add", "file.txt");
  await assert.rejects(writeConflict(exec, ctx, again, "mine\n", stage), /no longer conflicted/);
  assert.equal(readFileSync(file, "utf8"), "edited elsewhere\n");
  assert.deepEqual(readdirSync(root).sort(), [".git", "file.txt"]);
});

test("CRLF files stay CRLF; mixed line endings and other encodings are refused before editing", async t => {
  const { file, ctx, exec, git, write } = conflict(t);
  write("a\r\nb\r\n");
  const read = await readConflict(exec, ctx);
  assert.equal(read.text, "a\nb\n");
  write("a\r\nb\n");
  await assert.rejects(readConflict(exec, ctx), /mixes line endings/);
  write(Buffer.from([0x61, 0xff, 0x0a]));
  await assert.rejects(readConflict(exec, ctx), /not valid UTF-8/);
  write("a\r\nb\r\n");
  await writeConflict(exec, ctx, read, "b\nc", { stage: true });
  assert.equal(readFileSync(file, "utf8"), "b\r\nc");
  assert.equal(git("ls-files", "--unmerged"), "");
});

test("a modify/delete conflict can be deleted after review, and a missing file is reported", async t => {
  const { file, ctx, exec, git, unresolved } = conflict(t, { deletion: true });
  const read = await readConflict(exec, ctx);
  assert.deepEqual([read.text, Boolean(read.stages[1]), Boolean(read.stages[2]), read.stages[3]], ["ours\n", true, true, ""]);
  await deleteConflict(exec, ctx, read);
  assert.equal(existsSync(file), false);
  assert.equal(unresolved(), "");
  assert.equal(git("ls-files"), "");

  const other = conflict(t);
  rmSync(other.file);
  const missing = await readConflict(other.exec, other.ctx);
  assert.equal(missing.text, null);
  await assert.rejects(writeConflict(other.exec, other.ctx, missing, "x\n"), /Review the file/);
});
