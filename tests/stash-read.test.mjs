import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { readStashes, readDetails, readStats, stashSnapshot } from "../stash/stash-git.js";
import { compareRevisions, comparisonExec, diffArgs } from "../compare/compare-git.js";
import { readPatch } from "../diff/pickaxe.js";

const env = { PATH: process.env.PATH, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", GIT_ALLOW_PROTOCOL: "file",
  GIT_AUTHOR_NAME: "Test", GIT_AUTHOR_EMAIL: "test@example.org", GIT_COMMITTER_NAME: "Test", GIT_COMMITTER_EMAIL: "test@example.org" };

function fixture(t) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "git-tree-stash-read-")));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const root = join(dir, "repo"), linked = join(dir, "linked");
  mkdirSync(root);
  const target = { root, on: "machine" }, options = { cwd: root, env, encoding: "utf8" };
  const git = (...args) => execFileSync("git", args, options);
  const write = (path, contents) => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), contents);
  };
  const commit = () => {
    git("add", "-A");
    git("commit", "-qm", "base");
    return git("rev-parse", "HEAD").trim();
  };
  const exec = async (command, args, { cwd, on }) => {
    assert.equal(cwd, target.root);
    assert.equal(on, target.on);
    const { status, stdout, stderr } = spawnSync(command, args, { ...options, cwd });
    return { code: status, stdout, stderr };
  };
  const compare = (left, right) => compareRevisions(exec, { ...target, left, right });
  const patch = async (snapshot, file) => {
    const r = await readPatch(comparisonExec(exec, snapshot), target, diffArgs(snapshot, file));
    assert.equal(r.code, 0, r.stderr);
    return r.stdout;
  };
  git("init", "-q", "-b", "main");
  write("a", "base\n");
  return { target, root, linked, git, write, commit, exec, compare, patch };
}

const byPath = (snapshot, path) => snapshot.files.find(file => file.path === path);
const extra = row => ({ ref: row.extra, sparse: true, exact: true });

test("unborn, duplicate stores and detached linked targets preserve the exact shared reflog", async t => {
  const { target, root, linked, git, write, commit, exec } = fixture(t);
  const initial = await readStashes(exec, target);
  assert.deepEqual(initial.rows, []);
  assert.deepEqual(initial.ctx, { ...target, common: join(root, ".git"), head: "", branch: "refs/heads/main", stack: "" });
  const base = commit();
  write("a", "saved\n");
  git("stash", "push", "-qm", "first\n\nfull message");
  const oid = git("rev-parse", "refs/stash").trim();
  write("extra", "only extra\n");
  git("stash", "push", "-qu");
  git("stash", "store", "-m", "replay", oid);
  git("worktree", "add", "-q", "--detach", linked, base);
  target.root = linked;
  const { ctx, rows } = await readStashes(exec, target);
  assert.deepEqual(ctx, { ...target, common: join(root, ".git"), head: base, branch: "",
    stack: git("--no-replace-objects", "stash", "list", "-z", "--format=%gd%x00%H%x00%gs") });
  assert.equal(rows[0].oid, oid);
  assert.equal(rows[2].oid, oid);
  assert.deepEqual(rows.map(r => [r.slot, r.branch]), [["stash@{0}", ""], ["stash@{1}", "main"], ["stash@{2}", "main"]]);
  assert.equal(rows[0].time, Number(git("show", "-s", "--format=%ct", oid)));
  assert.equal(rows[0].base, base);
  assert.equal(rows[0].index, git("rev-parse", `${oid}^2`).trim());
  assert.equal((await readDetails(exec, ctx, rows[0], "all")).message, git("cat-file", "commit", oid).split("\n\n").slice(1).join("\n\n"));
  assert.deepEqual(await readStats(exec, ctx, [rows[0], { ...rows[1], oid: "f".repeat(40) }, rows[1], rows[2]]), [1, null, 0, 1]);
  await assert.rejects(readDetails(exec, ctx, rows[0], "extra"), /no extra/);
  await assert.rejects(readStashes(async () => { throw new Error("offline"); }, target), /offline/);
});

test("a non-stash commit in the reflog cannot masquerade as a root file snapshot", async t => {
  const { target, git, commit, exec } = fixture(t);
  const head = commit();
  git("update-ref", "--create-reflog", "-m", "invalid entry", "refs/stash", head);
  const { ctx, rows: [row] } = await readStashes(exec, target);
  assert.equal(row.oid, head);
  assert.deepEqual(await readStats(exec, ctx, [row]), [null]);
  await assert.rejects(readDetails(exec, ctx, row, "all"), /parents/);
});

test("full, index, unstaged and extra snapshots use exact parents, modes and literal paths", async t => {
  const { target, git, write, commit, exec, patch } = fixture(t);
  const old = "old\tpath\n", renamed = ":(glob)新\n*", path = "額外\n\t";
  write(old, "one\ntwo\nthree\nfour\n");
  write("deleted", "gone\n");
  const base = commit();
  git("--literal-pathspecs", "mv", "--", old, renamed);
  git("rm", "-q", "deleted");
  write("a", "index\n");
  git("add", "a");
  write("a", "work\n");
  write(path, "new\n");
  write("binary", Buffer.from([0, 1]));
  git("stash", "push", "-qum", "mixed");
  const { ctx, rows: [row] } = await readStashes(exec, target);
  git("replace", row.oid, base);
  const details = kind => readDetails(exec, ctx, row, kind);
  const all = await details("all");
  const rename = byPath(all, renamed);
  assert.equal(rename.status, "R");
  assert.equal(rename.oldPath, old);
  assert.equal(rename.newMode, "100644");
  assert.equal(byPath(all, "deleted").newMode, "000000");
  assert.equal(byPath(all, "deleted").del, 1);
  assert.equal(byPath(all, "a").add, 1);
  assert.deepEqual(await readStats(exec, ctx, [row]), [3]);
  assert.match(await patch(stashSnapshot(row, "all"), rename), /rename from/);
  assert.match(await patch(stashSnapshot(row, "all"), byPath(all, "a")), /-base\n\+work/);
  assert.match(await patch(stashSnapshot(row, "staged"), byPath(await details("staged"), "a")), /-base\n\+index/);
  const unstaged = await details("unstaged");
  assert.deepEqual(unstaged.files.map(f => f.path), ["a"]);
  assert.match(await patch(stashSnapshot(row, "unstaged"), unstaged.files[0]), /-index\n\+work/);
  const extras = await details("extra");
  assert.equal(byPath(extras, "binary").binary, true);
  assert.equal(byPath(extras, path).status, "A");
  assert.match(await patch(stashSnapshot(row, "extra"), byPath(extras, path)), /\+new/);
  await assert.rejects(readDetails(exec, ctx, { ...row, index: row.extra }, "all"), /parents/);
});

test("two stashes include base differences, while U compares only extra paths in either direction", async t => {
  const { target, git, write, commit, exec, compare, patch } = fixture(t);
  commit();
  write("a", "first\n");
  write("missing", "only in stash\n");
  write("dir", "a file\n");
  write(":(glob)*", "before\n");
  git("stash", "push", "-qu");
  write("other", "project file\n");
  write("dir/child", "not in stash\n");
  write(":(glob)*", "after\n");
  const head = commit();
  write("new", "second extra\n");
  git("stash", "push", "-qu");
  const { rows: [second, first] } = await readStashes(exec, target);
  const both = await compare({ ref: first.oid, exact: true }, { ref: second.oid, exact: true });
  assert.equal(byPath(both, "other").status, "A");
  const sparse = await compare(extra(first), { ref: "refs/heads/main" });
  const reverse = await compare({ ref: head }, extra(first));
  assert.deepEqual(sparse.files.map(f => [f.path, f.status]), [[":(glob)*", "M"], ["dir", "D"], ["missing", "D"]]);
  assert.deepEqual(reverse.files.map(f => [f.path, f.status]), [[":(glob)*", "M"], ["dir", "A"], ["missing", "A"]]);
  write(":(glob)*", "later\n");
  commit();
  assert.match(await patch(sparse, sparse.files[0]), /-before\n\+after/);
  assert.doesNotMatch(await patch(reverse, byPath(reverse, "dir")), /child/);
  const union = await compare(extra(first), extra(second));
  assert.equal(byPath(union, "new").status, "A");
  assert.equal(byPath(union, "missing").status, "D");
  assert.equal(byPath(union, "other"), undefined);
});

test("live extra diff sees ignored, untracked, missing and unchanged files without changing the real index", async t => {
  const { target, root, git, write, commit, exec, compare, patch } = fixture(t);
  write(".gitignore", "ignored\n");
  commit();
  write("ignored", "ignored before\n");
  write("untracked", "before\n");
  write("unchanged", "same\n");
  write("missing", "saved\n");
  write("link/child", "inside\n");
  git("stash", "push", "-qa");
  const { rows: [row] } = await readStashes(exec, target);
  write("ignored", "ignored after\n");
  write("untracked", "after\n");
  write("unchanged", "same\n");
  write("unrelated", "unrelated\n");
  write("other/child", "outside\n");
  symlinkSync("other", join(root, "link"));
  write("a", "different\n");
  git("add", "a");
  const index = join(root, ".git/index"), before = readFileSync(index);
  const forward = await compare(extra(row), { ref: null });
  const reverse = await compare({ ref: null }, extra(row));
  assert.deepEqual(forward.files.map(f => [f.path, f.status]), [["ignored", "M"], ["link/child", "D"], ["missing", "D"], ["untracked", "M"]]);
  assert.equal(byPath(reverse, "missing").status, "A");
  assert.match(await patch(forward, byPath(forward, "untracked")), /-before\n\+after/);
  assert.match(await patch(reverse, byPath(reverse, "ignored")), /-ignored after\n\+ignored before/);
  assert.doesNotMatch(await patch(forward, byPath(forward, "link/child")), /outside/);
  assert.deepEqual(readFileSync(index), before);
});
