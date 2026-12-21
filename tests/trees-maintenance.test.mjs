import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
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
const { listTrees } = await import("../trees/data.js");
const { lockTree, unlockTree, removeTree, prunePreview, pruneTrees } = await import("../trees/maintenance.js");
hook.deregister();

const idle = () => false;
function fixture(t) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "git-tree-maintenance-")));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const root = join(dir, "repo");
  const on = { PATH: process.env.PATH, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", GIT_ALLOW_PROTOCOL: "file",
    GIT_AUTHOR_NAME: "Author", GIT_AUTHOR_EMAIL: "author@example.org", GIT_COMMITTER_NAME: "Test", GIT_COMMITTER_EMAIL: "test@example.org" };
  const ctx = { root, on };
  const git = (...args) => execFileSync("git", args, { cwd: root, env: on, encoding: "utf8" }).trim();
  const add = (branch, folder = branch) => {
    const path = join(dir, folder);
    git("worktree", "add", "-q", "-b", branch, "--", path);
    return path;
  };
  const row = async path => (await listTrees(ctx)).find(r => r.path === path);
  mkdirSync(root);
  git("init", "-q", "-b", "main");
  writeFileSync(join(root, "file"), "base\n");
  writeFileSync(join(root, ".gitignore"), "*.private\n");
  git("add", ".");
  git("commit", "-qm", "base");
  return { ctx, git, add, row };
}

test("only a reviewed clean, unoccupied linked tree is removed and its branch survives", async t => {
  const { ctx, git, add, row } = fixture(t);
  const path = add("feature", "-linked\nfolder"), linked = { ...ctx, root: path };
  const selected = await row(path);
  await assert.rejects(removeTree(ctx, await row(ctx.root), idle), /main/);
  await assert.rejects(removeTree(linked, (await listTrees(linked)).find(r => r.current), idle), /different worktree|current/i);
  await assert.rejects(removeTree(ctx, selected, p => p === path), /terminal or agent/);
  git("-C", path, "switch", "-qc", "other");
  await assert.rejects(removeTree(ctx, selected, idle), /changed/);
  const changed = await row(path);
  git("-C", path, "commit", "-q", "--allow-empty", "-m", "moved");
  await assert.rejects(removeTree(ctx, changed, idle), /changed/);
  const reviewed = await row(path);
  await removeTree(ctx, reviewed, idle);
  assert.equal(existsSync(path), false);
  assert.equal(await row(path), undefined);
  assert.equal(git("rev-parse", "refs/heads/other"), reviewed.head);
});

test("removal rechecks local changes, including ignored files and index flags invisible in status", async t => {
  const { ctx, git, add, row } = fixture(t);
  const path = add("topic"), selected = await row(path), tracked = join(path, "file");
  const ignored = join(path, "credentials.private"), untracked = join(path, "notes");
  writeFileSync(ignored, "keep");
  await assert.rejects(removeTree(ctx, selected, idle), /ignored/);
  assert.equal(readFileSync(ignored, "utf8"), "keep");
  rmSync(ignored);
  writeFileSync(untracked, "keep");
  await assert.rejects(removeTree(ctx, selected, idle), /untracked/);
  rmSync(untracked);
  git("-C", path, "update-index", "--assume-unchanged", "file");
  writeFileSync(tracked, "changed");
  await assert.rejects(removeTree(ctx, selected, idle), /assume-unchanged/);
  git("-C", path, "update-index", "--no-assume-unchanged", "file");
  await assert.rejects(removeTree(ctx, selected, idle), /changes/);
  git("-C", path, "add", "file");
  await assert.rejects(removeTree(ctx, selected, idle), /changes/);
  assert.equal(git("-C", path, "show", ":file"), "changed");
});

test("a clean status cannot hide an unfinished operation or an unreferenced detached commit", async t => {
  const { ctx, git, add, row } = fixture(t);
  const path = add("topic"), selected = await row(path);
  const marker = join(git("-C", path, "rev-parse", "--absolute-git-dir"), "MERGE_HEAD");
  writeFileSync(marker, selected.head + "\n");
  await assert.rejects(removeTree(ctx, selected, idle), /merge/i);
  rmSync(marker);
  git("-C", path, "switch", "-q", "--detach");
  git("-C", path, "commit", "-q", "--allow-empty", "-m", "detached");
  const detached = await row(path);
  await assert.rejects(removeTree(ctx, detached, idle), /detached commit/);
  git("branch", "save", detached.head);
  await removeTree(ctx, detached, idle);
  assert.equal(git("rev-parse", "save"), detached.head);
});

test("lock reasons and lock changes are respected, including offline linked trees", async t => {
  const { ctx, git, add, row } = fixture(t);
  const path = add("offline"), selected = await row(path);
  await assert.rejects(lockTree(ctx, await row(ctx.root)), /main/);
  await lockTree(ctx, selected, "--reason=external drive\nkeep safe");
  const locked = await row(path);
  assert.equal(locked.lockReason, "--reason=external drive\nkeep safe");
  await assert.rejects(removeTree(ctx, selected, idle), /changed/);
  await assert.rejects(removeTree(ctx, locked, idle), /locked/);
  git("worktree", "unlock", path);
  git("worktree", "lock", "--reason", "different", path);
  await assert.rejects(unlockTree(ctx, locked), /changed/);
  rmSync(path, { recursive: true });
  assert.deepEqual(await prunePreview(ctx), []);
  await unlockTree(ctx, await row(path));
  const [missing] = await prunePreview(ctx);
  await lockTree(ctx, missing);
  await assert.rejects(pruneTrees(ctx, [missing], idle), /changed/);
  assert.equal((await row(path)).locked, true);
});

test("prune checks the complete reviewed set before touching any record and preserves unlisted metadata", async t => {
  const { ctx, git, add, row } = fixture(t);
  const a = add("one", "first\nentry"), b = add("two", "other/first\nentry"), c = add("three");
  const broken = join(ctx.root, ".git/worktrees/unlisted");
  mkdirSync(broken);
  writeFileSync(join(broken, "keep"), "not in worktree list");
  git("worktree", "lock", c);
  rmSync(a, { recursive: true });
  const first = await prunePreview(ctx);
  for (const path of [b, c]) rmSync(path, { recursive: true });
  await assert.rejects(pruneTrees(ctx, first, idle), /changed/);
  const both = await prunePreview(ctx);
  assert.deepEqual(both.map(r => r.path), [a, b]);
  await assert.rejects(pruneTrees(ctx, [both[0], both[0]], idle), /changed/);
  await assert.rejects(pruneTrees(ctx, both, p => p === b), /terminal or agent/);
  mkdirSync(b);
  writeFileSync(join(b, "keep"), "new directory");
  await assert.rejects(pruneTrees(ctx, both, idle), /still exists|changed/);
  assert.equal(readFileSync(join(b, "keep"), "utf8"), "new directory");
  rmSync(b, { recursive: true });
  assert.equal(await pruneTrees(ctx, both, idle), 2);
  assert.equal(await row(a), undefined);
  assert.equal(await row(b), undefined);
  assert.equal((await row(c)).locked, true);
  assert.equal(readFileSync(join(broken, "keep"), "utf8"), "not in worktree list");
  assert.equal(git("rev-parse", "refs/heads/one"), both[0].head);
});

test("missing directories do not imply disposable indexes or operation state", async t => {
  const { ctx, git, add, row } = fixture(t);
  const a = add("first"), b = add("second");
  const admin = git("-C", b, "rev-parse", "--absolute-git-dir");
  writeFileSync(join(b, "file"), "keep");
  git("-C", b, "add", "file");
  for (const path of [a, b]) rmSync(path, { recursive: true });
  await assert.rejects(prunePreview(ctx), /staged changes/);
  assert.equal(git(`--git-dir=${admin}`, "show", ":file"), "keep");
  git(`--git-dir=${admin}`, "read-tree", "HEAD");
  const reviewed = await prunePreview(ctx);
  writeFileSync(join(admin, "CHERRY_PICK_HEAD"), reviewed[1].head + "\n");
  await assert.rejects(pruneTrees(ctx, reviewed, idle), /operation/);
  assert.equal((await row(a)).prunable, true);
  assert.equal((await row(b)).prunable, true);
});
