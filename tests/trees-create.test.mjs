import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";

const host = `import { spawnSync } from "node:child_process";
export const appHome = () => process.cwd();
export const home = () => "/local";
export const readTextFile = path => path === process.cwd() + "/settings.json" ? globalThis.treeSettings ?? null : null;
export async function exec(command, args, { cwd, on, timeout }) {
  const { status, stdout, stderr } = spawnSync(command, args, { cwd, env: on, timeout, encoding: "utf8" });
  return { code: status, stdout, stderr };
}`;
const hook = registerHooks({
  resolve(name, context, next) {
    return name === "herdr" ? { shortCircuit: true, url: `data:text/javascript,${encodeURIComponent(host)}` } : next(name, context);
  },
});
const { createDefaults, creationRefs, localName, suggestedPath, resolveSource, createWorktree } = await import("../trees/create-git.js");
hook.deregister();

function fixture(t) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "git-tree-create-")));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const root = join(dir, "repo"), path = join(dir, "trees", "topic with $ & ' (spaces)");
  mkdirSync(root);
  const on = { PATH: process.env.PATH, HOME: dir, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", GIT_ALLOW_PROTOCOL: "file",
    GIT_AUTHOR_NAME: "Author", GIT_AUTHOR_EMAIL: "author@example.org", GIT_COMMITTER_NAME: "Test", GIT_COMMITTER_EMAIL: "test@example.org" };
  const git = (...args) => execFileSync("git", args, { cwd: root, env: on, encoding: "utf8" }).trim();
  git("init", "-q", "-b", "main");
  const commit = content => {
    writeFileSync(join(root, "file"), content);
    git("add", "file"); git("commit", "-qm", content);
    return git("rev-parse", "HEAD");
  };
  const base = commit("base"), head = commit("head");
  const ctx = { root, on };
  const create = (source, options = {}) => createWorktree(ctx, { source, path, mode: "new", name: "topic", ...options });
  return { root, dir, ctx, git, base, head, path, create };
}

test("Herdr paths use the machine home and main repository name, even from a linked worktree", async t => {
  const { ctx, create, dir, path, head } = fixture(t);
  await create({ hash: head }, { mode: "detached" });
  const linked = { ...ctx, root: path };
  const { base } = await createDefaults(linked);
  assert.equal(suggestedPath(base, "feat/開發+x"), join(dir, ".herdr/worktrees/repo/feat-開發-x"));
  t.after(() => { delete globalThis.treeSettings; });
  globalThis.treeSettings = JSON.stringify({ worktrees: { directory: "~/custom worktrees/" } });
  assert.equal((await createDefaults(linked)).base, join(dir, "custom worktrees/repo"));
  globalThis.treeSettings = JSON.stringify({ worktrees: { directory: "relative" } });
  await assert.rejects(createDefaults(linked), /absolute/);
});

test("existing local branch wins over a same-name tag, preserving the original checkout", async t => {
  const { ctx, git, base, head, create, path, root } = fixture(t);
  git("branch", "topic", base); git("tag", "topic", head);
  writeFileSync(join(root, "file"), "edited");
  const items = await creationRefs(ctx, "existing");
  assert.deepEqual(items.map(i => [i.ref, i.occupied]), [["refs/heads/main", true], ["refs/heads/topic", false]]);
  const source = await resolveSource(ctx, items[1]);
  await create(source, { mode: "existing" });
  assert.equal(git("-C", path, "symbolic-ref", "HEAD"), "refs/heads/topic");
  assert.equal(readFileSync(join(path, "file"), "utf8"), "base");
  assert.equal(readFileSync(join(root, "file"), "utf8"), "edited");
  assert.equal(git("rev-parse", "HEAD"), head);
  await assert.rejects(create(source, { mode: "existing", path: `${path}-next` }), /checked out/);
});

test("annotated tags peel to commits, and a new branch does not inherit an upstream", async t => {
  const { ctx, git, base, create, path } = fixture(t);
  git("tag", "-a", "release", "-m", "v1", base);
  git("config", "branch.autoSetupMerge", "always");
  const item = (await creationRefs(ctx, "new")).find(i => i.ref === "refs/tags/release");
  const source = await resolveSource(ctx, item);
  assert.equal(source.hash, base);
  await create(source, { name: "feature/one" });
  assert.equal(git("-C", path, "symbolic-ref", "HEAD"), "refs/heads/feature/one");
  assert.equal(git("-C", path, "rev-parse", "HEAD"), base);
  assert.equal(git("for-each-ref", "--format=%(upstream)", "refs/heads/feature/one"), "");
  assert.equal(readFileSync(join(path, "file"), "utf8"), "base");
});

test("release worktrees use the reviewed trunk or previous tip without switching the focused branch", async t => {
  const { ctx, git, root, path, base, head, create } = fixture(t);
  git("branch", "release/previous", base);
  const trunk = await resolveSource(ctx, { hash: head });
  const previous = await resolveSource(ctx, { hash: base });
  git("commit", "--allow-empty", "-qm", "advance trunk");
  const focused = git("rev-parse", "HEAD");
  git("branch", "-f", "release/previous", head);
  writeFileSync(join(root, "file"), "local edits");
  await assert.rejects(create(previous, { name: "release/previous" }), /already exists/);
  assert.equal(git("rev-parse", "release/previous"), head);
  assert.equal(existsSync(path), false);
  for (const [name, source, expected, folder] of [
    ["release/recut", trunk, head, path],
    ["release/next", previous, base, `${path}-next`],
  ]) {
    await create(source, { name, path: folder });
    assert.equal(git("-C", folder, "symbolic-ref", "HEAD"), `refs/heads/${name}`);
    assert.equal(git("-C", folder, "rev-parse", "HEAD"), expected);
  }
  assert.equal(git("symbolic-ref", "HEAD"), "refs/heads/main");
  assert.equal(git("rev-parse", "HEAD"), focused);
  assert.equal(readFileSync(join(root, "file"), "utf8"), "local edits");
});

test("a hook moving the newly created branch is not reported as a successful pinned checkout", async t => {
  const { git, root, path, base, head, create } = fixture(t);
  writeFileSync(join(root, ".git/hooks/post-checkout"), `#!/bin/sh
if git symbolic-ref -q HEAD >/dev/null; then git update-ref HEAD ${head}; fi
`, { mode: 0o755 });
  await assert.rejects(create({ hash: base }, { name: "release/next" }), /changed during checkout/);
  assert.equal(git("-C", path, "rev-parse", "HEAD"), head);
  assert.equal(readFileSync(join(path, "file"), "utf8"), "base");
});

test("tracking uses the chosen remote branch, not its symbolic default or local namesake", async t => {
  const { ctx, git, base, head, create, path } = fixture(t);
  const ref = "refs/remotes/team/origin/feature/x";
  git("remote", "add", "team/origin", "../unavailable");
  git("update-ref", ref, base); git("symbolic-ref", "refs/remotes/team/origin/HEAD", ref);
  git("branch", "feature/x", head);
  const refs = await creationRefs(ctx, "track");
  assert.deepEqual(refs.map(item => item.ref), [ref]);
  assert.equal(localName(ref, (await createDefaults(ctx)).remotes), "feature/x");
  const source = await resolveSource(ctx, refs[0]);
  await create(source, { mode: "track", name: "review" });
  assert.equal(git("-C", path, "symbolic-ref", "HEAD"), "refs/heads/review");
  assert.equal(git("-C", path, "rev-parse", "HEAD"), base);
  assert.equal(git("-C", path, "rev-parse", "--symbolic-full-name", "@{u}"), ref);
});

test("typed SHA identifies the actual commit even with a hex branch; detached checkout creates no branch", async t => {
  const { ctx, git, base, head, create, dir } = fixture(t);
  const sha = base.slice(0, 12);
  git("branch", sha, head);
  const source = await resolveSource(ctx, { sha });
  const path = await create(source, { path: "~/detached", userHome: dir, mode: "detached" });
  assert.equal(path, join(dir, "detached"));
  assert.equal(git("-C", path, "branch", "--show-current"), "");
  assert.equal(git("-C", path, "rev-parse", "HEAD"), base);
  assert.equal(git("branch", "--list", "topic"), "");
});

test("rejects shorthand names, noncommits, existing refs, and occupied unborn branches", async t => {
  const { ctx, git, base, head, create, path } = fixture(t);
  git("tag", "-a", "annotated", "-m", "v1");
  for (const hash of ["HEAD", "@{-1}", head.slice(0, 7), "0".repeat(40), git("rev-parse", "HEAD:file"), git("rev-parse", "annotated")]) {
    await assert.rejects(create({ hash }), /commit/);
  }
  for (const name of ["", "-b", "@", "@{-1}", "HEAD", "a..b", "topic ", "a\0b", "a\nb"]) {
    await assert.rejects(create({ hash: head }, { name }), /Invalid branch/);
  }
  git("branch", "other", base); git("symbolic-ref", "refs/heads/alias", "refs/heads/unborn");
  for (const name of ["alias", "other"]) await assert.rejects(create({ hash: head }, { name }), /already exists/);
  assert.equal(git("rev-parse", "other"), base);
  git("switch", "-q", "--orphan", "unborn");
  await assert.rejects(create({ hash: head }, { name: "unborn" }), /checked out/);
  assert.equal(git("branch", "--list", "unborn"), "");
  assert.equal(existsSync(path), false);
  await assert.rejects(resolveSource(ctx, { sha: "HEAD~1" }), /commit/);
});

test("neither stale refs nor replaced tag objects can silently redirect a checkout", async t => {
  const { ctx, git, base, head, create, path } = fixture(t);
  const ref = "refs/heads/old";
  git("branch", "old", base); git("tag", "old", base);
  const source = await resolveSource(ctx, { ref, hash: base });
  git("update-ref", ref, head);
  await assert.rejects(resolveSource(ctx, { ref, hash: base }), /changed/);
  await assert.rejects(create(source), /changed/);
  git("update-ref", "-d", ref);
  await assert.rejects(create(source, { mode: "existing" }), /changed/);
  git("branch", "other", base); git("symbolic-ref", ref, "refs/heads/other");
  await assert.rejects(create(source, { mode: "existing" }), /changed/);
  git("tag", "-a", "release", "-m", "v1");
  const tag = await resolveSource(ctx, { ref: "refs/tags/release" });
  git("tag", "-d", "release"); git("tag", "-a", "release", "-m", "v2");
  await assert.rejects(create(tag, { mode: "detached" }), /changed/);
  assert.equal(existsSync(path), false);
});

test("existing paths, dangling links, relative paths and Git metadata are not used", async t => {
  const { git, root, dir, head, create } = fixture(t);
  const empty = join(dir, "empty"), link = join(dir, "link");
  mkdirSync(empty); symlinkSync(join(dir, "missing"), link);
  const alias = join(dir, "metadata");
  symlinkSync(join(root, ".git"), alias);
  for (const path of [empty, `${empty}/`, link, root, join(root, "file")]) await assert.rejects(create({ hash: head }, { path }), /already exists/);
  for (const path of ["", "relative", "--help", "~/missing-home", `${root}/../new`, `${dir}/a\0b`, `${dir}/a\nb`, join(root, ".git", "checkout"), join(alias, "checkout")]) {
    await assert.rejects(create({ hash: head }, { path }), /absolute path/);
  }
  assert.equal(existsSync(join(empty, ".git")), false);
  assert.equal(git("branch", "--list", "topic"), "");
});

test("failed checkout or invalid tracking leaves no new branch or usable checkout", async t => {
  const { ctx, git, dir, path, head, create } = fixture(t);
  writeFileSync(join(dir, "blocked"), "file");
  await assert.rejects(create({ hash: head }, { path: join(dir, "blocked", "subfolder") }));
  assert.equal(git("branch", "--list", "topic"), "");
  const ref = "refs/remotes/missing/topic";
  git("update-ref", ref, head);
  await assert.rejects(create(await resolveSource(ctx, { ref }), { mode: "track" }));
  assert.equal(git("branch", "--list", "topic"), "");
  assert.equal(existsSync(path), false);
  assert.equal(git("worktree", "list", "--porcelain").split("worktree ").length, 2);
});

test("a remote move during checkout cannot redirect the new branch", async t => {
  const { ctx, git, root, path, head, base, create } = fixture(t);
  const ref = "refs/remotes/origin/topic";
  git("remote", "add", "origin", "../unavailable");
  git("update-ref", ref, base);
  writeFileSync(join(root, ".git/hooks/post-checkout"), `#!/bin/sh\ngit update-ref ${ref} ${head}\n`, { mode: 0o755 });
  await assert.rejects(create(await resolveSource(ctx, { ref }), { mode: "track" }), /changed/);
  assert.equal(git("branch", "--list", "topic"), "");
  assert.equal(existsSync(path), false);
});

test("default HEAD is pinned, and a failed checkout filter never leaves a branch", async t => {
  const { ctx, git, root, create, head, path } = fixture(t);
  const source = await resolveSource(ctx, { ref: "HEAD" });
  assert.equal(source.hash, head);
  writeFileSync(join(root, ".git/info/attributes"), "file filter=unavailable\n");
  git("config", "filter.unavailable.smudge", "false");
  git("config", "filter.unavailable.required", "true");
  await assert.rejects(create(source), /filter/);
  assert.equal(git("branch", "--list", "topic"), "");
  assert.equal(existsSync(path), false);
});
