import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readDetail } from "../search/detail-git.js";

async function exec(command, args, { cwd, on }) {
  const { status, stdout, stderr } = spawnSync(command, args, { cwd, env: on, encoding: "utf8" });
  return { code: status, stdout, stderr };
}

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), "git-tree-search-detail-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const on = { PATH: process.env.PATH, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", GIT_ALLOW_PROTOCOL: "file",
    GIT_AUTHOR_NAME: "Author", GIT_AUTHOR_EMAIL: "author@example.org", GIT_AUTHOR_DATE: "2025-04-01T09:00:00+0800",
    GIT_COMMITTER_NAME: "Reviewer", GIT_COMMITTER_EMAIL: "review@example.org", GIT_COMMITTER_DATE: "2025-04-02T12:00:00-0400" };
  const git = (...args) => execFileSync("git", args, { cwd: root, env: on, encoding: "utf8" }).trim();
  const write = (path, value) => writeFileSync(join(root, path), value);
  const commit = message => {
    git("add", "-A");
    git("commit", "-qm", message);
    return git("rev-parse", "HEAD");
  };
  git("init", "-q", "-b", "main");
  const detail = (hash, stash) => readDetail(exec, { root, on }, {
    hash, stash, parents: git("rev-list", "--parents", "-1", hash).split(" ").slice(1),
  });
  return { root, git, write, commit, detail };
}

test("root metadata and stats preserve binary, literal paths, rename, copy and deletion records", async t => {
  const { root, git, write, commit, detail } = fixture(t);
  const old = ":(glob)舊檔\t[*]", moved = "new\n name.kt", source = "original.txt", copy = "copy\t*.txt";
  write(old, "one\ntwo\n"); write("retired", "removed\n"); write(source, "keep\n"); write("binary", "a\0b");
  const initial = commit("initial");
  git("tag", "v1");
  renameSync(join(root, old), join(root, moved));
  rmSync(join(root, "retired"));
  write(copy, "keep\n");
  const next = commit("move, copy and delete");
  const result = await detail(initial);
  assert.equal(result.authored, "2025-04-01 09:00:00 +0800");
  assert.equal(result.committer, "Reviewer <review@example.org>");
  assert.equal(result.committed, "2025-04-02 12:00:00 -0400");
  assert.match(result.refs, /tag: v1/);
  assert.equal(result.added, 4);
  assert.equal(result.deleted, 0);
  assert.deepEqual(result.files.find(f => f.path === old), { path: old, status: "A", added: 2, deleted: 0 });
  assert.deepEqual(result.files.find(f => f.path === "binary"), { path: "binary", status: "A", added: null, deleted: null });
  const changes = await detail(next);
  assert.equal(changes.added, 0);
  assert.equal(changes.deleted, 1);
  assert.deepEqual(changes.files.find(f => f.path === moved), { path: moved, oldPath: old, status: "R", added: 0, deleted: 0 });
  assert.deepEqual(changes.files.find(f => f.path === copy), { path: copy, oldPath: source, status: "C", added: 0, deleted: 0 });
  assert.deepEqual(changes.files.find(f => f.path === "retired"), { path: "retired", status: "D", added: 0, deleted: 1 });
});

test("merge changes are relative to the first parent; an empty commit still has details", async t => {
  const { git, write, commit, detail } = fixture(t);
  write("base", "base\n"); commit("base");
  git("checkout", "-qb", "topic");
  write("feature", "from topic\n"); commit("topic");
  git("checkout", "-q", "main");
  write("base", "on main\n"); commit("main");
  git("merge", "--no-ff", "-qm", "merge topic", "topic");
  const merge = await detail(git("rev-parse", "HEAD"));
  assert.deepEqual(merge.files, [{ path: "feature", status: "A", added: 1, deleted: 0 }]);
  git("commit", "--allow-empty", "-qm", "empty");
  const empty = await detail(git("rev-parse", "HEAD"));
  assert.deepEqual(empty.files, []);
  assert.match(empty.refs, /HEAD -> main/);
});

test("stash includes the pinned untracked snapshot rather than live or newer files", async t => {
  const { git, write, commit, detail } = fixture(t);
  write("tracked", "before\n"); commit("base");
  write("tracked", "after\n"); write("untracked", "one\ntwo\n");
  git("stash", "push", "-qu", "-m", "snapshot");
  const hash = git("rev-parse", "stash"), sourceHash = git("rev-parse", "stash^3");
  write("untracked", "newer\n"); git("stash", "push", "-qu", "-m", "other");
  const result = await detail(hash, "stash@{0}");
  assert.equal(result.added, 3);
  assert.equal(result.deleted, 1);
  assert.deepEqual(result.files, [
    { path: "tracked", status: "M", added: 1, deleted: 1 },
    { path: "untracked", sourceHash, status: "A", added: 2, deleted: 0 },
  ]);
  assert.equal(git("show", `${result.files[1].sourceHash}:untracked`), "one\ntwo");
});
