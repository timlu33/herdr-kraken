import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { previewAction, performAction } from "../stash/actions.js";

const env = { PATH: process.env.PATH, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", GIT_ALLOW_PROTOCOL: "file",
  GIT_AUTHOR_NAME: "Test", GIT_AUTHOR_EMAIL: "test@example.org", GIT_COMMITTER_NAME: "Test", GIT_COMMITTER_EMAIL: "test@example.org" };

function fixture(t, ...items) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "stash-actions-")));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const main = join(dir, "main"), linked = join(dir, "linked");
  const gitAt = (cwd, args) => execFileSync("git", args, { cwd, encoding: "utf8", env });
  gitAt(dir, ["init", "-q", "-b", "main", main]);
  const git = (...args) => gitAt(main, args).trimEnd();
  const write = (path, text) => writeFileSync(join(main, path), text);
  const read = path => readFileSync(join(main, path), "utf8");
  const push = text => { write("file", text); git("stash", "push", "-qm", text); };
  write("file", "base");
  write("other", "initial");
  git("add", ".");
  git("commit", "-qm", "base");
  git("worktree", "add", "-q", "--detach", linked);
  items.forEach(push);
  function target(root = main) {
    const run = (...args) => gitAt(root, args);
    const ctx = { root, on: "repo-host", common: join(main, ".git"), branch: root === main ? "refs/heads/main" : "",
      head: run("rev-parse", "HEAD").trim(), stack: run("stash", "list", "-z", "--format=%gd%x00%H%x00%gs") };
    const rows = [], fields = ctx.stack.split("\0");
    for (let i = 0; i < fields.length - 1; i += 3) {
      const [slot, oid, message] = fields.slice(i, i + 3);
      const [base, index, extra = ""] = git("show", "-s", "--format=%P", oid).split(" ");
      rows.push({ slot, oid, message, base, index, extra });
    }
    async function exec(command, args, { cwd, on }) {
      assert.equal(cwd, root);
      assert.equal(on, ctx.on);
      const { status, stdout, stderr } = spawnSync(command, args, { cwd, encoding: "utf8", env });
      return { code: status, stdout, stderr };
    }
    const plan = (op, selected = [rows[0]], msg) => previewAction(exec, ctx, op, selected, msg);
    const perform = (action, execute = exec) => performAction(execute, ctx, action);
    const state = () => [run("rev-parse", "HEAD"), run("ls-files", "--stage", "-z"), run("diff", "--binary"), readFileSync(join(root, "file"), "utf8")];
    return { ctx, rows, exec, plan, perform, state };
  }
  return { main, linked, git, write, read, push, target, ...target() };
}

test("Apply refuses changed bytes with identical XY, restaged blobs and changed untracked content", async t => {
  const { git, write, read, plan, perform, state, ctx, target } = fixture(t, "snapshot");
  write("other", "staged");
  git("add", "other");
  write("other", "dirty");
  write("new", "before");
  const changes = [() => write("other", "later"), () => { git("add", "other"); write("other", "dirty"); }, () => write("new", "after")];
  for (const change of changes) {
    const action = await plan("apply");
    change();
    const before = state();
    await assert.rejects(perform(action), /changed/);
    assert.deepEqual(state(), before);
    assert.equal(target().ctx.stack, ctx.stack);
  }
  assert.equal(read("new"), "after");
});

test("Pop checks the shared stack before apply, and reports a later move without deleting or applying twice", async t => {
  const { linked, push, read, target } = fixture(t, "saved");
  const stale = target(linked), action = await stale.plan("pop"), before = stale.state();
  push("newer");
  await assert.rejects(stale.perform(action), /changed/);
  assert.deepEqual(stale.state(), before);
  const current = target(linked), pop = await current.plan("pop", [current.rows[1]]);
  let calls = 0;
  await assert.rejects(current.perform(pop, async (...args) => {
    if (++calls === 2) push("another");
    return current.exec(...args);
  }), /Applied.*Removal not performed.*Do not apply again/);
  assert.equal(current.state()[3], "saved");
  assert.equal(read("file"), "base");
  assert.deepEqual(target().rows.map(r => r.message), ["On main: another", "On main: newer", "On main: saved"]);
});

test("Pop retains a conflicting stash and names the unmerged file", async t => {
  const { git, write, target } = fixture(t, "theirs");
  write("file", "ours");
  git("commit", "-qam", "ours");
  const { ctx, plan, perform } = target();
  await assert.rejects(perform(await plan("pop")), /Apply failed.*No removal.*UU file/);
  assert.match(git("ls-files", "-u"), /file/);
  assert.equal(target().ctx.stack, ctx.stack);
  assert.equal(git("rev-parse", "HEAD"), ctx.head);
});

test("Removal refuses duplicate OIDs, existing locks, and ignored or extra-file collisions before Pop", async t => {
  const { git, state, rows, write, read, plan, target } = fixture(t, "older", "newer");
  const before = state();
  git("stash", "store", "-m", "duplicate", rows[1].oid);
  for (const op of ["pop", "drop", "rename", "cleanup"]) await assert.rejects(target().plan(op, undefined, "renamed"), /Duplicate/);
  git("stash", "drop", "-q");
  write(".git/refs/stash.lock", "other process");
  await assert.rejects(plan("pop"), /stash.lock/);
  assert.equal(read(".git/refs/stash.lock"), "other process");
  assert.deepEqual(state(), before);
  const extra = fixture(t);
  extra.write("literal[1]", "saved");
  extra.git("stash", "push", "-uqm", "extra");
  extra.write(".git/info/exclude", "literal*\n");
  extra.write("literal[1]", "local");
  await assert.rejects(extra.target().plan("pop"), /Extra file already exists/);
  assert.equal(extra.read("literal[1]"), "local");
});

test("Rename replaces only the chosen message, preserves parents, and cleanup recalculates nonadjacent slots", async t => {
  const { git, rows, plan, perform, state, target, ctx } = fixture(t, "one", "two", "three");
  const before = state(), original = rows[1].oid;
  await perform(await plan("rename", [rows[1]], "new subject\n\n中文 body"));
  const renamed = target(), oid = renamed.rows[1].oid;
  assert.notEqual(oid, original);
  assert.equal(git("show", "-s", "--format=%T %P", oid), git("show", "-s", "--format=%T %P", original));
  assert.equal(git("show", "-s", "--format=%B", oid), "new subject\n\n中文 body");
  assert.deepEqual(renamed.rows.map(r => r.oid), [rows[0].oid, oid, rows[2].oid]);
  await renamed.perform(await renamed.plan("cleanup", [renamed.rows[0], renamed.rows[2]]));
  assert.equal(git("rev-parse", "refs/stash"), oid);
  assert.deepEqual(target().rows.map(r => r.message), ["new subject"]);
  assert.deepEqual(state(), before);
  assert.ok(!readdirSync(ctx.common).some(name => name.startsWith("git-tree-backup-")));
});

test("Cleanup stops on a concurrent insertion and separates confirmed, unknown and pending entries", async t => {
  const { rows, plan, perform, exec, push, target } = fixture(t, "old", "middle", "recent");
  let calls = 0;
  await assert.rejects(perform(await plan("cleanup", [rows[0], rows[2]]), async (...args) => {
    if (++calls === 2) push("other worktree");
    return exec(...args);
  }), /Removed: stash@\{0\}.*Unknown: none.*Not processed: stash@\{2\}/);
  const now = target();
  assert.deepEqual(now.rows.slice(1).map(r => r.oid), [rows[1].oid, rows[2].oid]);
  await assert.rejects(now.perform(await now.plan("cleanup", now.rows), async (...args) => {
    await now.exec(...args);
    throw new Error("connection closed");
  }), /Removed: none.*Unknown: stash@\{0\}.*Not processed: stash@\{1\}.*stash@\{2\}/);
  assert.deepEqual(target().rows.map(r => r.oid), [rows[1].oid, rows[2].oid]);
});

test("Final deletion checks the reflog inside Git's prepared transaction, even for an identical recreated entry", async t => {
  const { ctx, plan, perform, target, state } = fixture(t, "last");
  const before = state(), action = await plan("drop");
  writeFileSync(join(ctx.common, "hooks/reference-transaction"), `#!/bin/sh
if test "$1" = prepared; then
  cp .git/logs/refs/stash .git/recreated && mv .git/recreated .git/logs/refs/stash
fi
`, { mode: 0o755 });
  await assert.rejects(perform(action), /reflog changed/);
  assert.equal(target().ctx.stack, ctx.stack);
  assert.deepEqual(state(), before);
  assert.ok(!existsSync(join(ctx.common, "refs/stash.lock")));
});

test("Pop of a packed final entry applies only to the chosen detached worktree and removes the shared ref", async t => {
  const { linked, read, git, target, ctx } = fixture(t, "last");
  git("pack-refs", "--all", "--prune");
  const { plan, perform, state } = target(linked), before = state();
  assert.match(await perform(await plan("pop")), /Applied.*Removed/);
  assert.deepEqual(state().slice(0, 2), before.slice(0, 2));
  assert.equal(state()[3], "last");
  assert.equal(read("file"), "base");
  assert.equal(target().ctx.stack, "");
  assert.equal(git("for-each-ref", "refs/stash"), "");
  assert.ok(!existsSync(join(ctx.common, "logs/refs/stash")));
});
