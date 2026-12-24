import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { changeBranch, upstreamOptions } from "../refs/action-git.js";

const env = { PATH: process.env.PATH, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", GIT_ALLOW_PROTOCOL: "file",
  GIT_AUTHOR_NAME: "Test", GIT_AUTHOR_EMAIL: "test@example.org", GIT_COMMITTER_NAME: "Test", GIT_COMMITTER_EMAIL: "test@example.org" };

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), "git-tree-branches-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const root = join(dir, "local"), bare = join(dir, "bare.git"), remote = "team/review", branch = "topic/server";
  const ctx = { root, on: "test-machine" };
  const opts = { env, cwd: dir, encoding: "utf8" };
  const git = (...args) => execFileSync("git", args, opts).trim();
  const exec = async (command, args, { cwd, on }) => {
    assert.equal(cwd, root); assert.equal(on, ctx.on);
    const { status, stdout, stderr } = spawnSync(command, args, opts);
    return { code: status, stdout, stderr };
  };
  git("init", "-q", "--bare", bare);
  git("init", "-q", "-b", "main", root);
  opts.cwd = root;
  git("commit", "-qm", "base", "--allow-empty");
  const base = git("rev-parse", "HEAD");
  const server = git("commit-tree", "HEAD^{tree}", "-p", base, "-m", "server");
  git("remote", "add", remote, bare);
  git("push", "-q", remote, `${server}:refs/heads/${branch}`, `${base}:refs/heads/other`);
  const upstream = { branch, remote, name: `${remote}/${branch}`, ref: `refs/remotes/${remote}/${branch}`, hash: server };
  const local = name => ({ branch: name, name, remote: null, ref: `refs/heads/${name}`, hash: git("rev-parse", `refs/heads/${name}`) });
  const apply = (row, op, value, current = "main", head = base) => changeBranch(exec, ctx, { row, current, head }, op, value);
  return { apply, git, bare, base, root, local, upstream, options: () => upstreamOptions(exec, ctx) };
}

test("check out a remote as a tracking local, rename current and other branches without changing the server", async t => {
  const { apply, git, bare, base, local, upstream, options } = fixture(t);
  git("symbolic-ref", `refs/remotes/${upstream.remote}/HEAD`, upstream.ref);
  assert.deepEqual(await options(), [`refs/remotes/${upstream.remote}/other`, upstream.ref]);
  await apply(upstream, "track", "work");
  const work = local("work");
  for (const name of ["bad..name", "--help", "@{-1}", "main"]) await assert.rejects(apply(work, "rename", name));
  assert.equal(git("rev-parse", "main"), base);
  await apply(work, "rename", "feature/local");
  assert.equal(git("branch", "--show-current"), "feature/local");
  assert.equal(git("rev-parse", "--symbolic-full-name", "@{u}"), upstream.ref);
  assert.equal(git("-C", bare, "rev-parse", `refs/heads/${upstream.branch}`), upstream.hash);
  await apply(local("main"), "checkout");
  await apply(local("feature/local"), "rename", "renamed");
  await apply(local("renamed"), "unset");
  assert.equal(git("for-each-ref", "--format=%(upstream)", "refs/heads/renamed"), "");
  await apply(local("renamed"), "set", upstream.ref);
  assert.equal(git("rev-parse", "--symbolic-full-name", "renamed@{u}"), upstream.ref);
  await apply(upstream, "set-current");
  assert.equal(git("rev-parse", "--symbolic-full-name", "@{u}"), upstream.ref);
});

test("create at HEAD or a selected tip; never reset an existing branch or delete unmerged or checked-out work", async t => {
  const { apply, git, base, root, local, upstream } = fixture(t);
  await apply(null, "create", "from-head");
  assert.equal(git("rev-parse", "HEAD"), base);
  await assert.rejects(apply(upstream, "create", "from-head"));
  await apply(upstream, "create", "from-remote");
  assert.equal(git("rev-parse", "HEAD"), upstream.hash);
  assert.equal(git("for-each-ref", "--format=%(upstream)", "refs/heads/from-remote"), "");
  await apply(local("main"), "checkout");
  await assert.rejects(apply(local("from-remote"), "delete"), /not fully merged/);
  const old = local("from-head");
  git("worktree", "add", "-q", join(root, "..", "linked"), old.name);
  await assert.rejects(apply(old, "delete"), /worktree|checked out/);
  git("branch", "merged");
  await apply(local("merged"), "delete");
  assert.equal(git("branch", "--list", "merged"), "");
  assert.equal(local("from-remote").hash, upstream.hash);
});

test("merge/rebase bind both tips and the checked-out name, including same-named tags", async t => {
  const { apply, git, base, local, upstream } = fixture(t);
  git("branch", "source", upstream.hash);
  const row = local("source");
  git("tag", "source", base);
  git("switch", "-qc", "same-sha");
  await assert.rejects(apply(row, "merge"), /changed/);
  await assert.rejects(apply(upstream, "set-current"), /changed/);
  git("switch", "-q", "main");
  git("update-ref", row.ref, base);
  await assert.rejects(apply(row, "rebase"), /changed/);
  await apply(upstream, "merge");
  assert.equal(local("main").hash, upstream.hash);
  await assert.rejects(apply(local("source"), "rebase"), /changed/);
});

test("rebase only current onto the selected remote tip and report conflicts with recovery instructions", async t => {
  const { git, root, upstream, local, apply, base } = fixture(t);
  git("config", "rebase.updateRefs", "true");
  const file = join(root, "file");
  git("switch", "-qc", "topic");
  writeFileSync(file, "topic"); git("add", "file"); git("commit", "-qm", "topic");
  const topic = local("topic");
  git("branch", "same-tip");
  await apply(upstream, "rebase", null, topic.name, topic.hash);
  assert.equal(git("rev-parse", "HEAD^"), upstream.hash);
  assert.equal(local("same-tip").hash, topic.hash);
  const rebased = local("topic");
  git("switch", "-qc", "conflicting", base);
  writeFileSync(file, "other"); git("add", "file"); git("commit", "-qm", "other");
  const conflict = local("conflicting");
  await assert.rejects(apply(rebased, "rebase", null, conflict.name, conflict.hash), /git rebase --abort/);
  assert.equal(local("topic").hash, rebased.hash);
});

test("single-branch fetch and leased remote deletion leave unrelated branches and tags untouched", async t => {
  const { git, upstream, base, bare, apply } = fixture(t);
  const { remote, branch, hash, ref } = upstream;
  const server = name => git("-C", bare, "rev-parse", `refs/heads/${name}`);
  git("-C", bare, "update-ref", `refs/heads/${branch}`, base);
  git("-C", bare, "update-ref", "refs/heads/other", hash);
  await assert.rejects(apply(upstream, "delete"), /Cannot confirm deletion/);
  assert.equal(server(branch), base);
  await apply(upstream, "fetch");
  assert.equal(git("rev-parse", ref), base);
  assert.equal(git("rev-parse", `refs/remotes/${remote}/other`), base);
  await assert.rejects(apply(upstream, "delete"), /changed/);
  git("config", `remote.${remote}.mirror`, "true");
  git("config", "push.followTags", "true");
  git("tag", "-a", "private", "-m", "private");
  await apply({ ...upstream, hash: base }, "delete");
  assert.equal(server("other"), hash);
  assert.equal(git("-C", bare, "branch", "--list", branch), "");
  assert.equal(git("-C", bare, "tag"), "");
});

test("reject ambiguous or remapped remote deletion", async t => {
  const { apply, bare, git, upstream } = fixture(t);
  git("remote", "set-url", "--push", upstream.remote, bare + "-other");
  await assert.rejects(apply(upstream, "delete"), /matching fetch and push URL/);
  git("config", `remote.${upstream.remote}.fetch`, `+refs/heads/hotfix/*:refs/remotes/${upstream.remote}/*`);
  await assert.rejects(apply(upstream, "delete"), /refspec/);
  assert.equal(git("-C", bare, "rev-parse", `refs/heads/${upstream.branch}`), upstream.hash);
});

test("a lost connection never discloses the destination, and a deletion is reported as unconfirmed", async t => {
  const { root, base, upstream } = fixture(t);
  const lost = async (command, args) => {
    if (args.includes("fetch") || args.includes("bash")) throw new Error("timed out: https://user:secret@example.org/app.git");
    const { status, stdout, stderr } = spawnSync(command, args, { env, cwd: root, encoding: "utf8" });
    return { code: status, stdout, stderr };
  };
  for (const [op, message] of [["fetch", /^Cannot fetch team\/review\/topic\/server/], ["delete", /^Cannot confirm/]]) {
    await assert.rejects(changeBranch(lost, { root }, { row: upstream, current: "main", head: base }, op),
      error => message.test(error.message) && !error.message.includes("secret"));
  }
});
