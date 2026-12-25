import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";

const elements = `export const el = () => { const n = { kids: [], on: {} }, p = new Proxy(n, { get(_, k) {
  if (k in n) return n[k];
  if (k === "child") return c => (n.kids.push(c), p);
  if (k === "when") return (c, f) => (c && f(p), p);
  if (k === "id") return id => (n.name = id, p);
  if (String(k).startsWith("on_")) return f => (n.on[k] = f, p);
  return () => p;
} }); return p; };
export const div = el, h_flex = el, v_flex = el;`;
const host = `import { spawnSync } from "node:child_process";
export async function exec(command, args, { cwd, on }) {
  if (globalThis.offline) throw new Error("timed out");
  const { status, stdout, stderr } = spawnSync(command, args, { cwd, env: on, encoding: "utf8" });
  return { code: status, stdout, stderr };
}
export const notes = [], notify = note => notes.push(note);`;
const url = text => `data:text/javascript,${encodeURIComponent(text)}`;
const stubs = { herdr: url(host), "gpui-kit": url(elements), "gpui-base": url(elements) };
const hook = registerHooks({
  resolve(name, context, next) {
    if (name === "../diff/diff.js") return { shortCircuit: true, url: url(`export const ADD = "add", DEL = "del";`) };
    return stubs[name] ? { shortCircuit: true, url: stubs[name] } : next(name, context);
  },
});
const { notes } = await import(stubs.herdr);
const { checkExclusion, readLine, tryExclude, tryRestore } = await import("../release/line-git.js");
const { batchBlock, canExclude, canRestore, excludeMerges, restoreMerges, suggested, suggestedExclude } = await import("../release/batch.js");
const { treeWork } = await import("../git/worktree.js");
const { listTrees, treeStatus } = await import("../trees/data.js");
const { opBanner } = await import("../views/conflict.js");
hook.deregister();

// A trunk with one merge per feature, and a release branch in its own worktree.
function fixture(t) {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "git-tree-batch-"))), root = join(base, "repo"), path = join(base, "release");
  t.after(() => rmSync(base, { recursive: true, force: true }));
  let clock = 1700000000;
  const env = { PATH: process.env.PATH, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null", GIT_EDITOR: "true",
    GIT_AUTHOR_NAME: "Test", GIT_AUTHOR_EMAIL: "test@example.org", GIT_COMMITTER_NAME: "Test", GIT_COMMITTER_EMAIL: "test@example.org" };
  const at = cwd => (...args) => {
    clock += 60;
    return execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], env: { ...env, GIT_AUTHOR_DATE: `${clock} +0000`, GIT_COMMITTER_DATE: `${clock} +0000` } }).trimEnd();
  };
  execFileSync("git", ["init", "-q", "-b", "trunk", root], { env });
  const git = at(root), release = at(path);
  const commit = (name, text, file = name) => { writeFileSync(join(root, file), `${text}\n`); git("add", file); git("commit", "-qm", `Add ${name}`); };
  const merge = (name, text = name, file = name) => {
    git("switch", "-qc", `feature/${name}`, "trunk"); commit(name, text, file);
    git("switch", "-q", "trunk"); git("merge", "-q", "--no-ff", "-m", `Merge branch 'feature/${name}' into 'trunk'`, `feature/${name}`);
    return git("rev-parse", "HEAD");
  };
  commit("shared", "base"); commit("base", "base"); merge("APP-0");
  const cut = () => git("worktree", "add", "-q", "-b", "release/1", path, "trunk");
  const read = () => readLine({ root, on: env }, { trunk: "refs/heads/trunk", line: "refs/heads/release/1", base: null });
  const states = async () => Object.fromEntries((await read()).merges.map(m => [/feature\/([^']+)/.exec(m.subject)[1], m.state]));
  const target = () => ({ path, ref: "refs/heads/release/1", head: release("rev-parse", "HEAD") });
  const restore = (merges, to = target()) => restoreMerges(env, to, merges.map(hash => ({ hash })));
  const work = () => treeWork(path, env);
  const snapshot = () => [release("rev-parse", "HEAD"), release("symbolic-ref", "HEAD"), release("status", "--porcelain")];
  const edit = (name, text) => writeFileSync(join(path, name), `${text}\n`);
  return { env, path, git, release, merge, cut, read, states, target, restore, work, snapshot, edit };
}

const words = n => typeof n === "string" ? [n] : (n?.kids ?? []).flatMap(words);
const find = (n, id) => typeof n === "string" ? null : n.name === id ? n : (n.kids ?? []).map(k => find(k, id)).find(Boolean);
// The bar as the Graph and the Release Line window use it.
async function bar({ path, env, work }) {
  const now = await work();
  const v = { root: path, on: env, op: now.op, work: now, opDone() { v.told = true; } }, pending = [];
  const cx = { notify() {}, spawn: f => pending.push(f(cx)) };
  const theme = new Proxy({}, { get: (_, k) => `#${String(k)}` }), draw = () => opBanner(v, theme);
  const actions = () => ["continue", "skip", "quit", "abort"].filter(id => find(draw(), `op-${id}`)?.on.on_click);
  const press = async id => { find(draw(), `op-${id}`).on.on_click({}, cx); await Promise.all(pending.splice(0)); };
  return { v, actions, press, text: () => words(draw()).join(" | ") };
}

test("restore a batch oldest first, only on the reviewed branch, commit and clean files", async t => {
  const f = fixture(t), { git, release, merge, cut, read, states, restore, target, snapshot, edit, path } = f;
  const A = merge("APP-1"); cut(); release("revert", "--no-edit", "-m", "1", A);
  const B = merge("APP-2", "two", "shared"), C = merge("APP-3", "three", "shared"); merge("APP-4");
  git("tag", "-am", "Waiting", "hold/1222_APP-4", "trunk"); const D = merge("APP-5"); git("revert", "--no-edit", "-m", "1", D);
  const data = await read(), names = keep => data.merges.filter(keep).map(m => /feature\/([^']+)/.exec(m.subject)[1]);
  assert.deepEqual(names(canRestore), ["APP-5", "APP-4", "APP-3", "APP-2", "APP-1"]);
  assert.deepEqual(names(suggested), ["APP-3", "APP-2", "APP-1"]); // Not held, and not withdrawn from the trunk.
  assert.deepEqual(await tryRestore({ root: path, on: f.env }, data.line, data.merges.filter(suggested).reverse()), []);

  const reviewed = target(), before = snapshot();
  const refuse = async (reason, to = reviewed) => { const now = snapshot(); await assert.rejects(restore([A, B, C], to), reason); assert.deepEqual(snapshot(), now); };
  edit("base", "edited"); await refuse(/Commit or stash/); release("add", "base"); await refuse(/Commit or stash/); release("restore", "--staged", "--worktree", "base");
  await refuse(/branch changed/, { ...reviewed, head: A });
  release("switch", "-qc", "other"); await refuse(/branch changed/); release("switch", "-q", "release/1"); // Same commit, different branch.
  release("cherry-pick", "-m", "1", A);
  await refuse(/branch changed/);
  edit("notes", "untracked"); // Unrelated new files stay out of the way.
  assert.equal((await restore([B, C])).done, true);
  assert.deepEqual(await states(), { "APP-0": "included", "APP-1": "restored", "APP-2": "restored", "APP-3": "restored", "APP-4": "absent", "APP-5": "absent" });
  assert.equal(readFileSync(join(path, "shared"), "utf8"), "three\n");
  assert.equal(release("log", "-2", "--format=%b").match(/cherry picked from commit [0-9a-f]{40}\b/g).length, 2);
  assert.equal(release("rev-parse", "HEAD~3"), before[0]);
});

test("suggest only held merges that ship now and were not shipped or uncertain before", () => {
  for (const state of ["included", "restored"]) {
    const row = { state, holds: ["hold"] };
    assert.equal(canExclude(row), true);
    assert.equal(suggestedExclude({ ...row, holds: [] }), false);
    for (const was of [null, "absent", "excluded"]) assert.equal(suggestedExclude({ ...row, was }), true);
    for (const was of ["included", "restored", "review"]) assert.equal(suggestedExclude({ ...row, was }), false);
  }
  for (const state of ["absent", "excluded", "review"]) {
    const row = { state, holds: ["hold"], was: null };
    assert.equal(canExclude(row), false);
    assert.equal(suggestedExclude(row), false);
  }
});

test("exclude newest first using the original merges, including one restored after the cut", async t => {
  const { git, release, merge, cut, read, states, restore, target, snapshot, env, path } = fixture(t);
  const first = git("rev-parse", "HEAD"), A = merge("APP-1", "one", "shared");
  cut();
  const B = merge("APP-2", "two", "shared");
  git("tag", "-am", "Waiting", "hold/1222_APP-1", A);
  git("tag", "-am", "Waiting", "hold/1222_APP-2", B);
  git("config", "revert.reference", "true");
  git("replace", A, first);
  assert.equal((await restore([B])).done, true);
  const data = await read(), rows = data.merges.filter(suggestedExclude), before = snapshot();
  assert.deepEqual(rows.map(m => [m.hash, m.state]), [[B, "restored"], [A, "included"]]);
  assert.deepEqual(await tryExclude({ root: path, on: env }, data.line, rows), []);
  assert.deepEqual(snapshot(), before);
  assert.equal((await excludeMerges(env, target(), rows)).done, true);
  assert.equal(release("rev-parse", "HEAD~2"), before[0]);
  assert.deepEqual(release("log", "-2", "--format=%b").match(/This reverts commit [0-9a-f]+/g),
    [`This reverts commit ${A}`, `This reverts commit ${B}`]);
  assert.deepEqual(await states(), { "APP-0": "included", "APP-1": "excluded", "APP-2": "excluded" });
  assert.equal(readFileSync(join(path, "shared"), "utf8"), "base\n");
  assert.equal(git("rev-parse", "HEAD"), B);
});

test("a replaced Hold on the same commit invalidates the exclusion preview", async t => {
  const { git, merge, cut, read, env, path, snapshot } = fixture(t);
  const A = merge("APP-1"), tag = "hold/1222_APP-1";
  git("tag", "-am", "Waiting", tag, A); cut();
  const data = await read(), rows = data.merges.filter(suggestedExclude), before = snapshot();
  await checkExclusion({ root: path, on: env }, data, rows);
  git("tag", "-fam", "Reassess", tag, A);
  await assert.rejects(checkExclusion({ root: path, on: env }, data, rows), /Holds changed/);
  assert.deepEqual(snapshot(), before);
});

test("exclude refuses a stale review, changed files or a stopped batch, and preserves a conflict for recovery", async t => {
  const f = fixture(t), { release, merge, cut, read, target, snapshot, edit, env, path, work } = f;
  merge("APP-1", "one", "shared"); merge("APP-2"); cut();
  const reviewed = target(), rows = (await read()).merges.filter(canExclude);
  const refuse = async (reason, to = reviewed) => {
    const before = snapshot();
    await assert.rejects(excludeMerges(env, to, rows), reason);
    assert.deepEqual(snapshot(), before);
  };
  release("switch", "-qc", "other"); await refuse(/branch changed/); release("switch", "-q", "release/1");
  edit("shared", "ours"); await refuse(/Commit or stash/); release("add", "shared"); await refuse(/Commit or stash/);
  release("commit", "-qm", "Local change"); await refuse(/branch changed/);
  const data = await read(), batch = data.merges.filter(canExclude), start = target(), before = snapshot();
  assert.deepEqual(await tryExclude({ root: path, on: env }, data.line, batch), [{ m: batch[1], files: ["shared"] }]);
  assert.deepEqual(snapshot(), before);
  assert.equal((await excludeMerges(env, start, batch)).done, false);
  assert.equal(release("rev-parse", "REVERT_HEAD"), batch[1].hash);
  assert.equal(release("diff", "--name-only", "--diff-filter=U"), "shared");
  assert.equal((await work()).sequence.done, 1);
  await refuse(/Finish the Git operation/, target());
  const b = await bar(f);
  assert.deepEqual(b.actions(), ["abort"]);
  await b.press("abort");
  assert.match(b.text(), /Remove 1 commit/);
  await b.press("abort");
  assert.deepEqual(snapshot(), before);
  globalThis.offline = true;
  try { assert.deepEqual(await excludeMerges(env, start, batch), { unknown: true, output: "timed out" }); } finally { globalThis.offline = false; }
});

test("a stopped batch refuses another one, and a lost connection is not a failure", async t => {
  const f = fixture(t), { release, merge, cut, restore, snapshot, edit } = f;
  cut(); const A = merge("APP-1"), B = merge("APP-2", "two", "shared"), C = merge("APP-3");
  edit("shared", "ours"); release("commit", "-qam", "Local change");
  const stopped = await restore([A, B, C]);
  assert.equal(stopped.done, false); assert.match(stopped.output, /could not apply/); assert.doesNotMatch(stopped.output, /hint:/);
  const now = snapshot(); await assert.rejects(restore([C]), /Finish the Git operation/); assert.deepEqual(snapshot(), now);
  release("cherry-pick", "--abort");
  globalThis.offline = true;
  try { assert.deepEqual(await restore([A]), { unknown: true, output: "timed out" }); } finally { globalThis.offline = false; }
});

test("say why a line cannot take merges", async t => {
  const f = fixture(t), clean = { op: null, conflicts: 0, staged: false, unstaged: false };
  const data = (line, trunk = "refs/heads/trunk") => ({ trunk: { ref: trunk }, line: { ref: line, name: line.split("/").slice(2).join("/") } });
  const why = (...args) => batchBlock(...args)?.reason, line = data("refs/heads/release/1"), tree = { path: "/r" };
  assert.match(why(data("refs/heads/trunk"), tree, clean), /choose a release branch/);
  assert.match(why(data("refs/heads/develop", "refs/remotes/origin/develop"), tree, clean), /choose a release branch/);
  assert.match(why(data("refs/tags/v1"), null, null), /local branch/);
  assert.equal(batchBlock(line, null, null).checkout, true);
  assert.match(why(line, tree, { ...clean, op: "revert" }), /Finish the revert/);
  assert.match(why(line, tree, { ...clean, unstaged: true }), /Commit or stash/);
  assert.equal(batchBlock(line, tree, clean), null);
  assert.equal((await (f.cut(), f.work())).op, null);
});

// One conflict in the middle: APP-1 is done, APP-2 conflicts, APP-3 waits.
async function stopped(t) {
  const f = fixture(t), { release, merge, cut, restore, edit } = f;
  cut(); const hashes = [merge("APP-1"), merge("APP-2", "two", "shared"), merge("APP-3")];
  edit("shared", "ours"); release("commit", "-qam", "Local change");
  const start = release("rev-parse", "HEAD");
  assert.equal((await restore(hashes)).done, false);
  return { ...f, start, hashes };
}

test("resolve and continue a batch, from a bar that was opened later", async t => {
  const f = await stopped(t), { release, edit, work, states, start } = f;
  let b = await bar(f);
  assert.deepEqual((await work()).sequence, { start, head: release("rev-parse", "HEAD"), done: 1, left: 2, moved: false, stage: "applying" });
  assert.deepEqual(b.actions(), ["abort"]); assert.match(b.text(), /1 done, 2 left.*1 conflicted file/);
  edit("shared", "both"); release("add", "shared");
  b = await bar(f); assert.deepEqual(b.actions(), ["continue", "abort"]);
  await b.press("continue"); assert.ok(b.v.told); assert.equal((await work()).op, null);
  assert.deepEqual(await states(), { "APP-0": "included", "APP-1": "restored", "APP-2": "restored", "APP-3": "restored" });
});

test("abort asks once more when commits would go, and checks where HEAD ends", async t => {
  const f = await stopped(t), { release, work, start } = f, b = await bar(f), head = release("rev-parse", "HEAD");
  await b.press("abort"); assert.equal(release("rev-parse", "HEAD"), head); assert.match(b.text(), /Remove 1 commit/);
  await b.press("abort"); assert.equal(release("rev-parse", "HEAD"), start); assert.equal((await work()).op, null);
});

test("a commit made during the pause can continue or stay, but not abort", async t => {
  const f = await stopped(t), { release, edit, work, states } = f, old = await bar(f);
  edit("shared", "both"); release("add", "shared"); release("commit", "-q", "--no-edit");
  assert.equal(existsSync(join(release("rev-parse", "--absolute-git-dir"), "CHERRY_PICK_HEAD")), false);
  await old.press("abort"); await old.press("abort"); // The bar still shows the state before the commit.
  assert.match(notes.at(-1).body, /operation changed/); assert.equal((await work()).sequence.stage, "committed");
  let b = await bar(f);
  assert.deepEqual(b.actions(), ["continue", "quit"]); assert.match(b.text(), /2 done, 1 left/);
  await b.press("quit"); assert.equal((await work()).op, null);
  assert.deepEqual(await states(), { "APP-0": "included", "APP-1": "restored", "APP-2": "restored", "APP-3": "absent" });
});

test("never offer Continue when Git would silently leave a change out", async t => {
  const f = fixture(t), { release, merge, cut, restore, edit, work, states, path } = f;
  cut(); const hashes = [merge("APP-1"), merge("APP-2"), merge("APP-3")];
  edit("APP-2", "mine");
  assert.match((await restore(hashes)).output, /untracked/);
  let b = await bar(f);
  assert.equal((await work()).sequence.stage, "blocked"); assert.deepEqual(b.actions(), ["quit", "abort"]); assert.match(b.text(), /file may be in the way/);
  const trees = await listTrees({ root: path, on: f.env }), linked = trees.find(tree => tree.path === path);
  assert.equal((await treeStatus({ root: path, on: f.env }, linked)).operation, "cherry-pick"); // Worktrees shows it too.
  await b.press("quit"); assert.equal(readFileSync(join(path, "APP-2"), "utf8"), "mine\n");
  assert.deepEqual(await states(), { "APP-0": "included", "APP-1": "restored", "APP-2": "absent", "APP-3": "absent" });
  renameSync(join(path, "APP-2"), join(path, "notes"));
  assert.equal((await restore(hashes.slice(1))).done, true); // The history says what is left.
  // This is what the bar prevents.
  release("switch", "-qc", "plain", "release/1~3"); edit("APP-2", "mine");
  const run = (...args) => spawnSync("git", args, { cwd: path, env: f.env }).status;
  assert.equal(run("cherry-pick", "-x", "-m", "1", ...hashes), 128); assert.equal(run("cherry-pick", "--continue"), 0);
  assert.equal(release("ls-files", "APP-2", "APP-3"), "APP-3");
});

test("a revert batch without a marker shows the same choices", async t => {
  const f = fixture(t), { release, merge, cut, work, path, env } = f;
  const A = merge("APP-1"), B = merge("APP-2"); cut();
  const hooks = join(release("rev-parse", "--path-format=absolute", "--git-common-dir"), "hooks"), hookFile = join(hooks, "prepare-commit-msg");
  const run = (...args) => spawnSync("git", args, { cwd: path, env }).status;
  release("revert", "--no-edit", "-m", "1", B);
  assert.notEqual(run("revert", "--no-edit", "-m", "1", B, A), 0); // Nothing is left to revert.
  let b = await bar(f); assert.equal(b.v.op, "revert"); assert.deepEqual(b.actions(), ["quit", "abort"]);
  await b.press("abort"); assert.equal((await work()).op, null);
  writeFileSync(hookFile, "#!/bin/sh\nexit 1\n"); chmodSync(hookFile, 0o755);
  assert.notEqual(run("revert", "--no-edit", "-m", "1", A, B), 0);
  b = await bar(f); assert.deepEqual(b.actions(), ["abort"]); assert.match(b.text(), /Applied but not committed/);
  await b.press("abort"); assert.deepEqual([(await work()).op, (await work()).staged], [null, false]);
});
