import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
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
const { listTrees, treeStatus } = await import("../trees/data.js");
hook.deregister();

function fixture(t) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "git-tree-list-")));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const root = join(dir, "main repo"), linked = join(dir, "linked\ntree");
  mkdirSync(root);
  const on = { PATH: process.env.PATH, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", GIT_ALLOW_PROTOCOL: "file",
    GIT_AUTHOR_NAME: "Author", GIT_AUTHOR_EMAIL: "author@example.org", GIT_COMMITTER_NAME: "Test", GIT_COMMITTER_EMAIL: "test@example.org",
    GIT_AUTHOR_DATE: "1700000000 +0000", GIT_COMMITTER_DATE: "1700000001 +0000", GIT_EDITOR: "true" };
  const git = (...args) => execFileSync("git", args, { cwd: root, env: on, encoding: "utf8", stdio: "pipe" }).trim();
  const write = (path, text) => writeFileSync(join(root, path), text);
  const commit = (message, path = root) => {
    git("-C", path, "add", "-A");
    git("-C", path, "commit", "-qm", message);
    return git("-C", path, "rev-parse", "HEAD");
  };
  git("init", "-q", "-b", "main");
  write("file", "base\n");
  return { ctx: { root, on }, dir, linked, git, write, commit };
}

test("linked current checkout, detached commits, multiline lock reasons and stale registrations stay distinct", async t => {
  const { ctx, dir, linked, git, commit } = fixture(t);
  const base = commit("tip\n\nfull body\nsecond line"), stale = join(dir, "missing");
  git("worktree", "add", "-q", "--detach", linked, base);
  git("worktree", "lock", "--reason", "external\nbackup drive", linked);
  git("worktree", "add", "-q", "-b", "topic/stale", stale, base);
  rmSync(stale, { recursive: true });
  writeFileSync(join(linked, "file"), "detached change");
  const head = commit("detached", linked);
  const here = { ...ctx, root: linked };
  const rows = await listTrees(here), main = rows[0], current = rows.find(r => r.current), missing = rows.find(r => r.prunable);
  assert.equal(rows.length, 3);
  assert.equal(main.path, ctx.root);
  assert.equal(main.main, true);
  assert.equal(main.current, false);
  assert.equal(main.subject, "tip");
  assert.equal(main.body, "tip\n\nfull body\nsecond line");
  assert.equal(main.time, 1700000001);
  assert.equal(current.path, linked);
  assert.equal(current.main, false);
  assert.equal(current.detached, true);
  assert.equal(current.branch, null);
  assert.equal(current.head, head);
  assert.equal(current.subject, "detached");
  assert.equal(current.locked, true);
  assert.equal(current.lockReason, "external\nbackup drive");
  assert.equal(missing.path, stale);
  assert.equal(missing.ref, "refs/heads/topic/stale");
  assert.equal(missing.branch, "topic/stale");
  assert.equal(missing.head, base);
  assert.ok(missing.pruneReason);
  await assert.rejects(treeStatus(here, missing));
  assert.equal((await treeStatus(here, current)).dirty, false);
  assert.equal((await treeStatus(here, main)).dirty, false);
});

test("unborn checkouts have branch names and scannable files without any commit", async t => {
  const { ctx, linked, git, commit } = fixture(t);
  const [main] = await listTrees(ctx);
  assert.equal(main.head, null);
  assert.equal(main.branch, "main");
  assert.equal(main.detached, false);
  assert.equal((await treeStatus(ctx, main)).added, 1);
  commit("initial");
  git("worktree", "add", "-q", "--detach", linked);
  git("-C", linked, "switch", "-q", "--orphan", "next");
  const [, orphan] = await listTrees(ctx);
  assert.equal(orphan.head, null);
  assert.equal(orphan.branch, "next");
  assert.equal((await treeStatus(ctx, orphan)).dirty, false);
});

test("bare primary is not a checkout, including when viewed from a linked worktree", async t => {
  const { ctx, dir, linked, git, commit } = fixture(t);
  const head = commit("base"), bare = join(dir, "bare.git");
  git("clone", "-q", "--bare", ctx.root, bare);
  git("-C", bare, "worktree", "add", "-q", "--detach", linked, head);
  const fromBare = { ...ctx, root: bare };
  const [primary, checkout] = await listTrees(fromBare);
  assert.equal(primary.bare, true);
  assert.equal(primary.main, true);
  assert.equal(primary.current, true);
  assert.equal(primary.head, null);
  await assert.rejects(treeStatus(fromBare, primary));
  assert.equal(checkout.head, head);
  assert.equal((await treeStatus(fromBare, checkout)).dirty, false);
  const [other, here] = await listTrees({ ...ctx, root: linked });
  assert.equal(other.bare, true);
  assert.equal(other.current, false);
  assert.equal(here.current, true);
});

test("divergence uses the local tracking ref, distinguishes gone from synced and never refreshes it", async t => {
  const { ctx, linked, git, write, commit } = fixture(t);
  commit("base");
  git("worktree", "add", "-q", "-b", "side", linked);
  writeFileSync(join(linked, "file"), "side");
  const other = commit("side", linked);
  git("remote", "add", "origin", linked);
  git("update-ref", "refs/remotes/origin/side", other);
  git("branch", "--set-upstream-to=origin/side", "main");
  write("file", "main");
  commit("first");
  write("file", "main again");
  commit("second");
  const [local, side] = await listTrees(ctx);
  assert.equal(local.upstream, "origin/side");
  assert.equal(local.ahead, 2);
  assert.equal(local.behind, 1);
  assert.equal(side.upstream, null);
  git("update-ref", "-d", "refs/remotes/origin/side");
  const [gone] = await listTrees(ctx);
  assert.equal(gone.upstream, "origin/side");
  assert.equal(gone.gone, true);
  assert.equal(git("branch", "-r"), "");
});

test("counts both staging areas but each modified path only once, including newline and nested names", async t => {
  const { ctx, git, write, commit } = fixture(t);
  write("delete", "old");
  commit("base");
  write("file", "staged");
  write("new\nfile", "new");
  git("add", "-A");
  write("file", "unstaged");
  rmSync(join(ctx.root, "delete"));
  mkdirSync(join(ctx.root, "dir"));
  write("dir/a", "a");
  write("dir/b", "b");
  const [main] = await listTrees(ctx);
  assert.deepEqual(await treeStatus(ctx, main), { added: 3, modified: 1, deleted: 1, conflicts: 0,
    staged: 2, unstaged: 4, dirty: true, operation: null });
});

test("operation markers and unmerged paths are worktree-local", async t => {
  const { ctx, linked, git, write, commit } = fixture(t);
  commit("base");
  git("worktree", "add", "-q", "-b", "side", linked);
  writeFileSync(join(linked, "file"), "side\n");
  commit("side", linked);
  write("file", "main\n");
  const mainTip = commit("main");
  const [main, side] = await listTrees(ctx);
  for (const operation of ["merge", "cherry-pick", "revert", "rebase"]) {
    assert.throws(() => git("-C", linked, operation, mainTip));
    assert.deepEqual(await treeStatus(ctx, side), { added: 0, modified: 0, deleted: 0, conflicts: 1,
      staged: 0, unstaged: 1, dirty: true, operation });
    assert.equal((await treeStatus(ctx, main)).operation, null);
    git("-C", linked, operation, "--abort");
  }
});

test("rejects a path that falls through to its parent, changes repository or borrows another checkout's .git", async t => {
  const { ctx, linked, git, commit } = fixture(t);
  const nested = join(ctx.root, "nested");
  commit("base");
  git("worktree", "add", "-q", "--detach", nested);
  git("worktree", "add", "-q", "--detach", linked);
  const row = (await listTrees(ctx)).find(r => r.path === nested);
  rmSync(join(nested, ".git"));
  await assert.rejects(treeStatus(ctx, row), /no longer a worktree/);
  git("-C", nested, "init", "-q", "-b", "main");
  await assert.rejects(treeStatus(ctx, row), /no longer a worktree/);
  rmSync(join(nested, ".git"), { recursive: true });
  copyFileSync(join(linked, ".git"), join(nested, ".git"));
  await assert.rejects(treeStatus(ctx, row), /no longer a worktree/);
  rmSync(nested, { recursive: true });
  symlinkSync(linked, nested);
  await assert.rejects(treeStatus(ctx, row), /no longer a worktree/);
});
