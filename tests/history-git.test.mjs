import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

// Run the mod's host commands in real temporary repositories. The fixture's
// machine context supplies the isolated environment, including Git's config.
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
const { history, fullFile, fileDiff, blame, previousLine } = await import("../history/history-git.js");
hook.deregister();

function fixture(t, path = "file") {
  const root = mkdtempSync(join(tmpdir(), "git-tree-history-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const on = { PATH: process.env.PATH, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", GIT_ALLOW_PROTOCOL: "file",
    GIT_AUTHOR_NAME: "Test", GIT_AUTHOR_EMAIL: "test@example.org", GIT_COMMITTER_NAME: "Test", GIT_COMMITTER_EMAIL: "test@example.org" };
  const git = (...args) => execFileSync("git", args, { cwd: root, env: on, encoding: "utf8" }).trim();
  const write = (path, text) => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  };
  const commit = subject => {
    git("add", "-A");
    git("commit", "-qm", subject);
    return git("rev-parse", "HEAD");
  };
  git("init", "-q", "-b", "main");
  return { root, c: { root, on, hash: "HEAD", path }, git, write, commit };
}

const version = (hash, path = "file") => ({ hash, path });
const missing = { deleted: true, hash: null, path: "file" };

test("whitespace and context controls operate on both historical blobs and working files", async t => {
  const { c, write, commit } = fixture(t);
  const text = "one\ntwo\nthree\nfour\nfive\nsix\nseven\neight\nold value\n";
  write("file", text);
  const from = version(commit("original"));
  write("file", text.replace("old value", "old   value"));
  const spaces = version(commit("spacing"));
  assert.equal(await fileDiff(c, from, spaces, { ignoreSpace: true }), "");
  assert.match(await fileDiff(c, from, spaces), /\+old   value/);
  write("file", text.replace("old", "new"));
  for (const to of [version(commit("change")), version(null)]) {
    const collapsed = await fileDiff(c, from, to, { contextLines: 0 });
    assert.match(collapsed, /-old value\n\+new value/);
    assert.doesNotMatch(collapsed, /\n eight\n/);
    assert.match(await fileDiff(c, from, to, { contextLines: 13 }), /\n one\n/);
  }
});

test("follow keeps literal names through moves and the actual first parent, not just the previous file commit", async t => {
  const first = "old\tname\n", middle = "-middle", last = ":(glob)new\n*\t";
  const { root, c, git, write, commit } = fixture(t, last);
  const text = "one\ntwo\nthree\nfour\nfive\nsix\n";
  write(first, text);
  const initial = commit("initial");
  write("other", "unrelated\n");
  const parent = commit("unrelated");
  renameSync(join(root, first), join(root, middle));
  write(middle, text + "more\n");
  const moved = commit("moved\tfile");
  renameSync(join(root, middle), join(root, last));
  const tip = commit("renamed again");
  git("config", "log.follow", "true");
  const rows = await history(c, true);
  assert.deepEqual(rows.map(r => [r.hash, r.parent, r.status, r.path, r.oldPath, r.added, r.deleted]), [
    [tip, moved, "R", last, middle, 0, 0], [moved, parent, "R", middle, first, 1, 0], [initial, null, "A", first, undefined, 6, 0],
  ]);
  assert.equal(rows[1].subject, "moved\tfile");
  assert.equal(rows[1].author, "Test");
  assert.ok(moved.startsWith(rows[1].short));
  assert.equal(await fullFile(c, version(initial, first)), text);
  assert.deepEqual((await history(c, false)).map(r => [r.status, r.path, r.added]), [["A", last, 7]]);
  assert.deepEqual((await history({ ...c, hash: moved, path: middle }, true)).map(r => r.hash), [moved, initial]);
  assert.match(await fileDiff(c, version(initial, first), version(tip, last)), /rename from [\s\S]*rename to [\s\S]*\+more/);
  assert.match(await fileDiff(c, version(moved, middle), version(tip, last)), /similarity index 100%/);
});

test("root, deletion and missing HEAD or working file compare against an absent side in either direction", async t => {
  const { root, c, write, commit } = fixture(t);
  assert.deepEqual(await history(c, true), []);
  write("file", "initial\n");
  const initial = commit("initial");
  rmSync(join(root, "file"));
  const removed = commit("remove");
  const [row] = await history(c, true);
  assert.deepEqual([row.hash, row.status, row.deletedFile, row.deleted, row.added, row.parent], [removed, "D", true, 1, 0, initial]);
  const base = version(initial), gone = { ...version(removed), deleted: true };
  assert.match(await fileDiff(c, missing, base), /new file mode[\s\S]*--- \/dev\/null[\s\S]*\+initial/);
  const deletion = await fileDiff(c, base, gone);
  assert.match(deletion, /deleted file mode[\s\S]*\+\+\+ \/dev\/null[\s\S]*-initial/);
  assert.equal(await fileDiff(c, base, version("HEAD")), deletion);
  assert.equal(await fileDiff(c, base, version(null)), deletion);
  assert.equal(await fileDiff(c, gone, version(null)), "");
  await assert.rejects(fullFile(c, gone), /does not exist/);
  write("-", "untracked\n");
  assert.match(await fileDiff(c, gone, version(null, "-")), /\+untracked/);
  assert.match(await fileDiff(c, version(null, "-"), gone), /-untracked/);
});

test("only the selected versions are compared when a retired name gets reused or content is rewritten", async t => {
  const { c, git, write, commit } = fixture(t);
  write("old", "before\n");
  const base = commit("initial");
  write("old", "unrelated reuse\n");
  write("file", "after\n");
  const tip = commit("rewrite elsewhere");
  git("config", "diff.external", "false");
  const patch = await fileDiff(c, version(base, "old"), version(tip));
  assert.match(patch, /-before\n\+after/);
  assert.doesNotMatch(patch, /unrelated reuse/);
  assert.match(await fileDiff(c, version(tip), version(base, "old")), /-after\n\+before/);
});

test("staged rename follows its source but worktree comparisons read the live destination without changing the index", async t => {
  const { root, c, git, write, commit } = fixture(t);
  write("old", "original\n");
  const base = commit("initial");
  git("mv", "old", "file");
  write("file", "  working\nno newline");
  const index = join(root, ".git/index"), before = readFileSync(index);
  const staged = { ...c, historyPath: "old" };
  assert.deepEqual((await history(staged, true)).map(r => r.hash), [base]);
  assert.deepEqual(await history(staged, false), []);
  assert.equal(await fullFile(c, version(null)), "  working\nno newline");
  const patch = await fileDiff(c, version(base, "old"), version(null));
  assert.match(patch, /-original\n\+  working\n\+no newline\n\\ No newline at end of file/);
  assert.deepEqual(readFileSync(index), before);
});

test("binary versions have numeric counts and a Git binary indication, never editor text", async t => {
  const { c, write, commit } = fixture(t);
  write("file", Buffer.from([0, 1, 2]));
  const initial = commit("binary");
  write("file", Buffer.from([0, 3, 4]));
  const tip = commit("changed");
  const [row] = await history(c, true);
  assert.deepEqual([row.status, row.added, row.deleted, row.deletedFile], ["M", 0, 0, false]);
  assert.match(await fileDiff(c, version(initial), version(tip)), /Binary files .* differ/);
  await assert.rejects(fullFile(c, version(tip)), /Binary file/);
});

test("working files do not follow symlinks through a replaced directory", async t => {
  const { root, c, write, commit } = fixture(t);
  write("dir/file", "tracked\n");
  const initial = commit("initial");
  renameSync(join(root, "dir"), join(root, "other"));
  symlinkSync("other", join(root, "dir"));
  assert.equal(await fullFile(c, version(null, "dir")), "other");
  await assert.rejects(fullFile(c, version(null, "dir/file")), /symbolic link/);
  await assert.rejects(fileDiff(c, version(initial, "dir/file"), version(null, "dir/file")), /symbolic link/);
});

test("blame follows quoted paths, groups adjacent lines and maps a replacement to its parent", async t => {
  const path = '-新\t"file', old = 'old\n\\name';
  const { root, c, write, commit } = fixture(t, path);
  write(old, "alpha\nbeta\ngamma\ndelta\nlast\n");
  const base = commit("original");
  renameSync(join(root, old), join(root, path));
  write(path, "alpha\nbeta\nchanged\ndelta\nlast\n");
  const tip = commit("move and edit");
  write(path, "alpha\n  beta\nchanged\ndelta\nlast\n");
  const format = commit("indent");
  const { rows } = await blame(c, c);
  assert.deepEqual(rows.map(r => r.commit.hash), [base, format, tip, base, base]);
  assert.equal(rows[1].text, "  beta");
  assert.equal(rows[2].commit.subject, "move and edit");
  assert.deepEqual(rows[2].commit.previous, { hash: base, path: old });
  assert.equal(await previousLine(c, rows[2]), 3);
  const ignored = await blame(c, c, true);
  assert.deepEqual(ignored.rows.map(r => r.start), [true, false, true, true, false]);
  assert.equal(ignored.rows[1].commit.path, old);
  assert.equal((await blame(c, rows[2].commit.previous)).rows[2].text, "gamma");
});

test("blame distinguishes empty, binary and root files and keeps the selected revision", async t => {
  const { c, write, commit } = fixture(t);
  write("file", ""); const empty = commit("empty");
  write("file", "no newline"); const text = commit("text");
  write("file", "bin\0ary"); commit("binary");
  assert.deepEqual((await blame(c, version(empty))).rows, []);
  assert.equal((await blame(c, version(text))).rows[0].text, "no newline");
  await assert.rejects(blame(c, c), /Binary/);
});
