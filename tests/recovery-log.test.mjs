import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, realpathSync, rmSync, symlinkSync } from "node:fs";
import { registerHooks } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";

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
const { listLogs, readLog } = await import("../recovery/log.js");
hook.deregister();

function fixture(t, format) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "git-tree-recovery-log-")));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const on = { PATH: process.env.PATH, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", GIT_ALLOW_PROTOCOL: "file",
    GIT_AUTHOR_NAME: "Author", GIT_AUTHOR_EMAIL: "author@example.org", GIT_COMMITTER_NAME: "Test User", GIT_COMMITTER_EMAIL: "user@example.org" };
  const git = (...args) => execFileSync("git", args, { cwd: root, env: on, encoding: "utf8" }).trim();
  const init = ["init", "-q", "-b", "main"];
  if (format && spawnSync("git", [...init, format], { cwd: root, env: on }).status !== 0) {
    t.skip(`Git does not support ${format}`);
    return;
  }
  if (!format) git(...init);
  let clock = 1700000000;
  const commit = (message, ...args) => {
    on.GIT_COMMITTER_DATE = on.GIT_AUTHOR_DATE = `${++clock} +0800`;
    git("commit", "--allow-empty", "-qm", message, ...args);
    return git("rev-parse", "HEAD");
  };
  return { ctx: { root, on }, git, commit };
}

const main = "refs/heads/main";

test("unborn HEAD and branches without a log are empty; symbolic refs are not local choices", async t => {
  const { ctx, git, commit } = fixture(t);
  assert.deepEqual(await listLogs(ctx), []);
  assert.deepEqual(await readLog(ctx, "HEAD", 10), { rows: [], more: false });
  commit("base");
  git("symbolic-ref", "refs/heads/alias", main);
  git("-c", "core.logAllRefUpdates=false", "branch", "no-log");
  git("update-ref", "refs/remotes/origin/topic", "HEAD");
  assert.deepEqual(await listLogs(ctx), [main, "refs/heads/no-log"]);
  assert.deepEqual(await readLog(ctx, "refs/heads/no-log", 10), { rows: [], more: false });
});

test("reset and amend retain both endpoints, reflog time and full messages across page sizes", async t => {
  const { ctx, git, commit } = fixture(t);
  const base = commit("base\n\nsearchable body\nsecond line"), old = commit("original"), amended = commit("revised", "--amend");
  ctx.on.GIT_COMMITTER_DATE = "1700000200 -0430";
  git("reset", "-q", "--hard", base);
  const page = await readLog(ctx, "HEAD", 2);
  assert.equal(page.more, true);
  assert.deepEqual(page.rows[0], { before: amended, after: base, time: 1700000200, actor: "Test User <user@example.org>",
    message: `reset: moving to ${base}`, subject: "base", body: "base\n\nsearchable body\nsecond line\n" });
  assert.equal(page.rows[1].before, old);
  assert.equal(page.rows[1].after, amended);
  assert.match(page.rows[1].message, /commit \(amend\): revised/);
  const full = await readLog(ctx, main, 4);
  assert.equal(full.more, false);
  assert.deepEqual(full.rows.slice(0, 2), page.rows);
  assert.deepEqual(full.rows.map(r => [r.before, r.after]), [[amended, base], [old, amended], [base, old], [null, base]]);
});

test("a gap and a pruned commit do not shift, fabricate or suppress updates", async t => {
  const { ctx, git, commit } = fixture(t);
  const base = commit("base"), old = commit("gone"), replacement = commit("replacement", "--amend");
  git("reflog", "delete", "HEAD@{1}");
  const gap = await readLog(ctx, "HEAD", 10);
  assert.deepEqual(gap.rows.map(r => [r.before, r.after]), [[old, replacement], [null, base]]);
  git("reset", "-q", "--hard", base);
  rmSync(join(ctx.root, ".git/objects", replacement.slice(0, 2), replacement.slice(2)));
  const { rows } = await readLog(ctx, "HEAD", 10);
  assert.deepEqual(rows.map(r => [r.before, r.after, r.subject]), [[replacement, base, "base"], [old, replacement, ""], [null, base, "base"]]);
  assert.match(rows[1].message, /replacement/);
});

test("linked detached HEAD has a private log while a renamed branch shares its log despite a tag collision", async t => {
  const { ctx, git, commit } = fixture(t);
  const base = commit("base"), tip = commit("tip");
  git("branch", "-m", "new/name");
  git("tag", "--create-reflog", "new/name", base);
  const linked = { ...ctx, root: join(ctx.root, "linked") };
  git("worktree", "add", "-q", "--detach", linked.root, base);
  git("-C", linked.root, "checkout", "-q", "--detach", tip);
  assert.deepEqual(await listLogs(linked), ["refs/heads/new/name"]);
  const head = await readLog(linked, "HEAD", 1);
  assert.deepEqual([head.rows[0].before, head.rows[0].after], [base, tip]);
  assert.match(head.rows[0].message, /checkout:/);
  const branch = await readLog(linked, "refs/heads/new/name", 10);
  assert.deepEqual(branch.rows.map(r => r.after), [tip, tip, base]);
  assert.match(branch.rows[0].message, /renamed/i);
  assert.deepEqual(branch, await readLog(ctx, "refs/heads/new/name", 10));
});

test("restricts reads to HEAD or valid literal local branch paths", async t => {
  const { ctx, git, commit } = fixture(t);
  const base = commit("base");
  for (const ref of ["--all", "refs/tags/main", "refs/heads/../../HEAD", "refs/heads/main@{1}", "refs/heads/main\0"]) {
    await assert.rejects(readLog(ctx, ref, 5), /Invalid branch/);
  }
  await assert.rejects(readLog(ctx, main, "1;touch sentinel"), /Invalid reflog limit/);
  const literal = "refs/heads/$(touch${IFS}sentinel)";
  git("update-ref", literal, base);
  assert.equal((await readLog(ctx, literal, 1)).rows[0].after, base);
  assert.equal(existsSync(join(ctx.root, "sentinel")), false);
  symlinkSync("..", join(ctx.root, ".git/logs/refs/heads/link"));
  await assert.rejects(readLog(ctx, "refs/heads/link/heads/main", 2), /symlinked/);
});

test("SHA-256 logs preserve full IDs", async t => {
  const repo = fixture(t, "--object-format=sha256");
  if (!repo) return;
  const base = repo.commit("base"), tip = repo.commit("tip");
  const { rows } = await readLog(repo.ctx, main, 5);
  assert.deepEqual(rows.map(r => [r.before, r.after, r.subject]), [[base, tip, "tip"], [null, base, "base"]]);
});

test("non-file logs report only known endpoints and preserve reflog dates", async t => {
  const repo = fixture(t, "--ref-format=reftable");
  if (!repo) return;
  assert.deepEqual(await readLog(repo.ctx, "HEAD", 10), { rows: [], more: false });
  const base = repo.commit("base\n\nbody"), tip = repo.commit("tip");
  repo.ctx.on.GIT_COMMITTER_DATE = "1700000200 +0000";
  repo.git("reset", "-q", "--hard", base);
  const { rows, more } = await readLog(repo.ctx, main, 2);
  assert.equal(more, true);
  assert.deepEqual(rows.map(r => [r.before, r.after, r.time]), [[null, base, 1700000200], [null, tip, 1700000002]]);
  assert.equal(rows[0].body, "base\n\nbody\n");
});
