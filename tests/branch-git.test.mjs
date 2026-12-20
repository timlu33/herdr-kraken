import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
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
const { readBranches } = await import("../refs/branch-git.js");
const { cleanupRows, DEFAULT_RULES, deleteMerged } = await import("../refs/cleanup-git.js");
hook.deregister();

function fixture(t) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "git-tree-branches-")));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const on = { PATH: process.env.PATH, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", GIT_ALLOW_PROTOCOL: "file",
    GIT_AUTHOR_NAME: "Author", GIT_AUTHOR_EMAIL: "author@example.org", GIT_COMMITTER_NAME: "Test", GIT_COMMITTER_EMAIL: "test@example.org" };
  const root = join(dir, "repo");
  execFileSync("git", ["init", "-q", "-b", "main", root], { env: on });
  const git = (...args) => execFileSync("git", args, { cwd: root, env: on, encoding: "utf8" }).trim();
  const commit = subject => git("commit", "--allow-empty", "-qm", subject);
  return { dir, ctx: { root, on }, git, commit };
}

const row = (state, ref) => state.rows.find(r => r.ref === ref);

test("unborn and detached checkouts never fabricate a branch row or current worktree", async t => {
  const { ctx, git, commit } = fixture(t);
  assert.deepEqual(await readBranches(ctx), { rows: [], current: "main", base: null, common: join(ctx.root, ".git"), remotes: [] });
  commit("first");
  git("checkout", "-q", "--detach");
  const detached = await readBranches(ctx);
  assert.equal(detached.current, null);
  assert.equal(detached.base, "refs/heads/main");
  assert.equal(detached.rows[0].worktree, null);
});

test("divergence, gone and local-only stay distinct, including same-named remote and local branches", async t => {
  const { ctx, git, commit } = fixture(t);
  git("remote", "add", "origin", ".");
  commit("fork");
  git("branch", "origin/main");
  commit("upstream");
  git("update-ref", "refs/remotes/origin/main", "HEAD");
  git("update-ref", "refs/remotes/origin/old", "HEAD");
  git("branch", "--track", "old", "refs/remotes/origin/old");
  git("update-ref", "-d", "refs/remotes/origin/old");
  git("branch", "--set-upstream-to=refs/remotes/origin/main", "main");
  git("reset", "-q", "HEAD^");
  commit("local");
  commit("本機\tsecond");
  const state = await readBranches(ctx);
  const main = row(state, "refs/heads/main");
  assert.deepEqual([main.upstream, main.ahead, main.behind, main.gone], ["refs/remotes/origin/main", 2, 1, false]);
  assert.deepEqual([main.hash, main.subject, main.author, main.time],
    [git("rev-parse", "HEAD"), "本機\tsecond", "Author", Number(git("log", "-1", "--format=%ct"))]);
  const old = row(state, "refs/heads/old"), local = row(state, "refs/heads/origin/main");
  assert.deepEqual([old.upstream, old.gone], ["refs/remotes/origin/old", true]);
  assert.deepEqual([local.name, local.remote, local.upstream, local.gone], ["origin/main", null, null, false]);
});

test("remote HEAD fallback, slash remotes and a worktree's saved merge base use full refs", async t => {
  const { ctx, git, dir, commit } = fixture(t);
  commit("shared");
  git("branch", "topic");
  // New Git refuses to add nested names interactively, but reads existing configs.
  for (const remote of ["company", "company/team", "origin"]) git("config", `remote.${remote}.url`, ".");
  const origin = "refs/remotes/origin/trunk", team = "refs/remotes/company/team/stable/v1";
  git("update-ref", origin, "HEAD");
  git("symbolic-ref", "refs/remotes/origin/HEAD", origin);
  git("symbolic-ref", "refs/heads/alias", "refs/heads/main");
  commit("not on trunk");
  git("update-ref", team, "HEAD");
  git("symbolic-ref", "refs/remotes/company/team/HEAD", team);
  const linked = join(dir, "other\ntree");
  git("worktree", "add", "-q", linked, "topic");
  const state = await readBranches(ctx, "refs/heads/deleted");
  assert.deepEqual(state.remotes, ["company", "company/team", "origin"]);
  assert.deepEqual(state.rows.map(r => r.ref).sort(), ["refs/heads/main", "refs/heads/topic", team, origin]);
  assert.equal(state.base, origin);
  assert.equal(row(state, origin).isDefault, true);
  const stable = row(state, team);
  assert.deepEqual([stable.remote, stable.branch, stable.isDefault], ["company/team", "stable/v1", true]);
  assert.equal(row(state, "refs/heads/main").merged, false);
  assert.equal(row(state, "refs/heads/topic").merged, true);
  assert.equal(row(state, "refs/heads/topic").worktree, linked);
  const saved = await readBranches({ ...ctx, root: linked }, common => common === state.common ? team : null);
  assert.equal(saved.current, "topic");
  assert.equal(saved.base, team);
  assert.equal(row(saved, "refs/heads/main").worktree, ctx.root);
  assert.equal(row(saved, "refs/heads/main").merged, true);
});

test("cleanup excludes remote, current, target, default, protected, favorite and checked-out branches", async t => {
  const { ctx, git, dir, commit } = fixture(t);
  commit("shared");
  for (const name of ["target", "topic", "saved", "develop", "release/v1", "hotfix/a", "other", "keep/a", "keeper", "ready"]) git("branch", name);
  git("switch", "-q", "topic");
  git("worktree", "add", "-q", join(dir, "linked"), "other");
  git("update-ref", "refs/remotes/origin/ready", "HEAD");
  const state = await readBranches(ctx, "refs/heads/target");
  const items = cleanupRows(state, new Set(["refs/heads/saved"]), DEFAULT_RULES + ",keep/*");
  assert.deepEqual(Object.fromEntries(items.map(({row, reason}) => [row.name, reason])), {
    main: "Default", topic: "Current", target: "Merge target", saved: "Favorite", other: "In worktree",
    develop: "Protected", "release/v1": "Protected", "hotfix/a": "Protected", "keep/a": "Protected", keeper: null, ready: null,
  });
});

test("gone upstream is not a merge; cleanup deletes only selected merged locals and preserves same-name refs", async t => {
  const { ctx, git, commit } = fixture(t);
  commit("base");
  git("remote", "add", "origin", ".");
  git("update-ref", "refs/remotes/origin/old", "HEAD");
  for (const name of ["merged", "unique"]) git("branch", "--track", name, "origin/old");
  git("update-ref", "-d", "refs/remotes/origin/old");
  git("switch", "-q", "unique"); commit("not merged"); git("switch", "-q", "main");
  git("branch", "local"); git("branch", "untouched"); git("tag", "merged");
  git("update-ref", "refs/remotes/origin/merged", "HEAD");
  const state = await readBranches(ctx);
  const merged = row(state, "refs/heads/merged"), unique = row(state, "refs/heads/unique");
  assert.ok(merged.gone && unique.gone);
  await assert.rejects(deleteMerged(ctx, state, [merged, unique], () => ({})), /review again/);
  const selected = [merged, row(state, "refs/heads/local")];
  assert.deepEqual(await deleteMerged(ctx, state, selected, () => ({})), { deleted: selected.map(r => r.ref) });
  assert.equal(git("for-each-ref", "--format=%(refname)"),
    "refs/heads/main\nrefs/heads/unique\nrefs/heads/untouched\nrefs/remotes/origin/merged\nrefs/tags/merged");
});

test("cleanup aborts the whole selection on changed protections, worktree, branch tip or target", async t => {
  const { ctx, dir, git, commit } = fixture(t);
  commit("base"); git("branch", "one"); git("branch", "two"); commit("newer");
  const state = await readBranches(ctx);
  const selected = [row(state, "refs/heads/one"), row(state, "refs/heads/two")];
  const refuse = prefs => assert.rejects(deleteMerged(ctx, state, selected, () => prefs), /review again/);
  await refuse({ favorites: ["refs/heads/two"] });
  await refuse({ cleanupRules: "tw*" });
  const linked = join(dir, "linked");
  git("worktree", "add", "-q", linked, "two"); await refuse({}); git("worktree", "remove", linked);
  git("branch", "-f", "two", "HEAD"); await refuse({});
  git("branch", "-f", "two", "HEAD^"); commit("moved target"); await refuse({});
  for (const r of selected) assert.equal(git("rev-parse", r.ref), r.hash);
});

test("cleanup respects branch -d refusal even when merged into a different target and reports prior deletions", async t => {
  const { ctx, git, commit } = fixture(t);
  commit("base"); git("branch", "first"); git("branch", "last");
  git("switch", "-qc", "target"); commit("only on target"); git("branch", "second"); git("switch", "-q", "main");
  const state = await readBranches(ctx, "refs/heads/target");
  const selected = ["first", "second", "last"].map(name => row(state, `refs/heads/${name}`));
  const result = await deleteMerged(ctx, state, selected, () => ({}));
  assert.deepEqual(result.deleted, ["refs/heads/first"]);
  assert.match(result.error, /Git refused second/);
  assert.equal(git("for-each-ref", "--format=%(refname:short)", "refs/heads"), "last\nmain\nsecond\ntarget");
});
