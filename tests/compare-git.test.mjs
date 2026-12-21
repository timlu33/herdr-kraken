import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { compareRevisions, diffArgs, listRevisions } from "../compare/compare-git.js";

const env = { PATH: process.env.PATH, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", GIT_ALLOW_PROTOCOL: "file",
  GIT_AUTHOR_NAME: "Test", GIT_AUTHOR_EMAIL: "test@example.org", GIT_COMMITTER_NAME: "Test", GIT_COMMITTER_EMAIL: "test@example.org" };

function fixture(t, files = { "app.txt": "start\n" }) {
  const root = mkdtempSync(join(tmpdir(), "git-tree-compare-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const ctx = { root, on: "machine" }, options = { cwd: root, env, encoding: "utf8" };
  const git = (...args) => execFileSync("git", args, options).trim();
  const write = (path, contents) => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), contents);
  };
  const commit = message => {
    git("add", "-A");
    git("commit", "-qm", message);
    return git("rev-parse", "HEAD");
  };
  git("init", "-q", "-b", "main");
  for (const [path, contents] of Object.entries(files)) write(path, contents);
  const base = commit("initial");
  async function exec(command, args, { cwd, on }) {
    assert.equal(cwd, root);
    assert.equal(on, ctx.on);
    const { status, stdout, stderr } = spawnSync(command, args, options);
    return { code: status, stdout, stderr };
  }
  const compare = (left, right, mode = "direct") => compareRevisions(exec, { ...ctx, left: { ref: left }, right: { ref: right }, mode });
  const patch = (snapshot, file) => {
    const args = diffArgs(snapshot, file);
    const result = spawnSync("git", ["--literal-pathspecs", "--no-optional-locks", ...args], options);
    assert.equal(result.status, file.untracked ? 1 : 0, result.stderr);
    return result.stdout;
  };
  return { root, ctx, options, git, write, commit, base, exec, compare, patch };
}

const byPath = (snapshot, path) => snapshot.files.find(file => file.path === path);

test("list all namespaces without the graph limit, omit symbolic remote HEAD and peel annotated tags", async t => {
  const { git, options, ctx, exec, compare, base, write, commit } = fixture(t);
  git("tag", "-a", "main", "-m", "release");
  git("tag", "light");
  git("update-ref", "refs/remotes/origin/main", base);
  git("symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/main");
  git("branch", "origin/main", base);
  execFileSync("git", ["update-ref", "--stdin"], { ...options,
    input: Array.from({ length: 501 }, (_, i) => `create refs/heads/topic/${i} ${base}\n`).join("") });
  const revisions = await listRevisions(exec, ctx);
  const labels = new Map(revisions.map(({ ref, label }) => [ref, label]));
  assert.equal(revisions.length, 506);
  assert.ok(labels.has("refs/heads/topic/500"));
  assert.ok(labels.has("refs/tags/light"));
  assert.ok(!labels.has("refs/remotes/origin/HEAD"));
  assert.notEqual(labels.get("refs/heads/main"), labels.get("refs/tags/main"));
  assert.notEqual(labels.get("refs/heads/origin/main"), labels.get("refs/remotes/origin/main"));
  write("app.txt", "new\n");
  const head = commit("change");
  const result = await compare("refs/tags/main", "refs/heads/main");
  assert.equal(result.from, base);
  assert.equal(result.to, head);
  assert.deepEqual((await compare("refs/remotes/origin/main", base)).files, []);
});

test("direct compares the tips; merge compares from the ancestor, counting only commits reachable from B but not A", async t => {
  const { git, write, commit, base, compare, patch } = fixture(t);
  git("branch", "feature");
  write("main", "main only\n");
  const main = commit("main only");
  git("checkout", "-q", "feature");
  write("feature", "one\n");
  commit("feature one");
  write("feature", "one\ntwo\n");
  const feature = commit("feature two");
  const direct = await compare(main, "HEAD");
  assert.deepEqual(direct, { from: main, to: feature, leftSha: main, rightSha: feature, mode: "direct", commits: 2,
    files: [{ path: "feature", status: "A", added: 2, deleted: 0 }, { path: "main", status: "D", added: 0, deleted: 1 }], added: 2, deleted: 1 });
  const merge = await compare("refs/heads/main", "refs/heads/feature", "merge");
  assert.deepEqual(merge, { ...direct, mode: "merge", from: base, files: [direct.files[0]], deleted: 0 });
  assert.equal((await compare(feature, main)).commits, 1);
  write("feature", "moved\n");
  commit("move branch");
  assert.match(patch(merge, merge.files[0]), /\+one\n\+two\n/);
  assert.match(patch(direct, direct.files[1]), /-main only\n/);
});

test("raw and numstat stay paired for literal paths, a rename, binary, type and mode changes", async t => {
  const old = "old\tname\n", renamed = ":(glob)new\n*\t", text = "a\nb\nc\nd\ne\nf\n";
  const { root, git, write, commit, base, compare, patch } = fixture(t, {
    [old]: text, "binary": "x", "mode": "same\n", "type": "old\n", "z\tend\n": "before\n", ".gitattributes": "z* diff=custom\n",
  });
  git("config", "diff.external", "false");
  git("config", "diff.custom.textconv", "false");
  renameSync(join(root, old), join(root, renamed));
  write(renamed, text + "extra\n");
  write("binary", Buffer.from([0, 1, 2]));
  chmodSync(join(root, "mode"), 0o755);
  rmSync(join(root, "type"));
  symlinkSync("mode", join(root, "type"));
  write("z\tend\n", "after\n");
  const tip = commit("mixed changes");
  const result = await compare(base, tip);
  const rename = byPath(result, renamed);
  assert.deepEqual(rename, { path: renamed, oldPath: old, status: "R", added: 1, deleted: 0 });
  assert.match(patch(result, rename), /rename from [\s\S]*rename to [\s\S]*\+extra/);
  assert.deepEqual(byPath(result, "binary"), { path: "binary", status: "M", added: null, deleted: null });
  assert.match(patch(result, byPath(result, "binary")), /Binary files/);
  assert.deepEqual(byPath(result, "mode"), { path: "mode", status: "M", added: 0, deleted: 0 });
  assert.match(patch(result, byPath(result, "mode")), /new mode 100755/);
  assert.equal(byPath(result, "type").status, "T");
  assert.deepEqual(byPath(result, "z\tend\n"), { path: "z\tend\n", status: "M", added: 1, deleted: 1 });
  assert.match(patch(result, byPath(result, "z\tend\n")), /-before\n\+after/);
  assert.equal(result.added, 3);
  assert.equal(result.deleted, 2);
});

test("worktree uses the selected revision plus staged, unstaged and nonignored untracked files in either direction", async t => {
  const { root, git, write, commit, base, compare, patch } = fixture(t, { "app.txt": "original\n", ".gitignore": "ignored\n" });
  write("app.txt", "committed\n");
  commit("change HEAD");
  write("app.txt", "staged\n");
  write("new", "in index\n");
  git("add", ".");
  write("app.txt", "staged\nunstaged\n");
  write("ignored", "invisible\n");
  write("-", "dash\n");
  write(":(glob)\t\n*", "untracked\n");
  const index = join(root, ".git/index"), before = readFileSync(index);
  const direct = await compare(base, null), reverse = await compare(null, base);
  assert.equal(direct.commits, null);
  assert.equal(reverse.commits, null);
  assert.equal(direct.to, null);
  assert.equal(reverse.from, null);
  assert.equal(direct.added, 3);
  assert.equal(reverse.deleted, 3);
  assert.equal(direct.files.length, 4);
  assert.equal(byPath(reverse, "ignored"), undefined);
  assert.equal(byPath(direct, "new").status, "A");
  assert.equal(byPath(reverse, "new").status, "D");
  assert.match(patch(direct, byPath(direct, "app.txt")), /-original\n\+staged\n\+unstaged/);
  assert.match(patch(reverse, byPath(reverse, "app.txt")), /-staged\n-unstaged\n\+original/);
  for (const [path, content] of [["-", "dash"], [":(glob)\t\n*", "untracked"]]) {
    assert.deepEqual(byPath(direct, path), { path, status: "A", untracked: true, added: null, deleted: null });
    assert.equal(byPath(reverse, path).status, "D");
    assert.ok(patch(direct, byPath(direct, path)).includes(`\n+${content}\n`));
    assert.ok(patch(reverse, byPath(reverse, path)).includes(`\n-${content}\n`));
  }
  assert.deepEqual(readFileSync(index), before);
});

test("file-to-directory changes display only the selected side of the swap", async t => {
  const { root, write, commit, base, compare, patch } = fixture(t);
  rmSync(join(root, "app.txt"));
  write("app.txt/child", "unrelated\n");
  const result = await compare(base, commit("replace file"));
  const deletion = patch(result, byPath(result, "app.txt"));
  assert.match(deletion, /-start/);
  assert.doesNotMatch(deletion, /child|unrelated/);
});

test("reject missing, non-commit and expression refs, unrelated merge bases and invalid worktree pairs", async t => {
  const { git, compare, base } = fixture(t);
  git("tag", "refs/heads/missing", base);
  git("tag", "blob", git("rev-parse", "HEAD:app.txt"));
  for (const ref of ["refs/heads/missing", "refs/tags/blob", "refs/heads/main^{}", "HEAD~0", "--help", "f".repeat(40)]) {
    await assert.rejects(compare(ref, "HEAD"), /Cannot resolve/);
  }
  const unrelated = git("commit-tree", "HEAD^{tree}", "-m", "unrelated");
  await assert.rejects(compare(base, unrelated, "merge"), /No common ancestor/);
  assert.equal((await compare(base, unrelated)).commits, 1);
  await assert.rejects(compare(null, base, "merge"), /two commits/);
  await assert.rejects(compare(base, null, "merge"), /two commits/);
  await assert.rejects(compare(null, null), /at least one commit/);
});
