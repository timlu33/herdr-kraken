import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { parseQuery } from "../search/query.js";
import { readDetail } from "../search/detail-git.js";
import { readPatch } from "../diff/pickaxe.js";
import { patchRows } from "../diff/diff-lines.js";
import { findLines } from "../diff/diff-display.js";

const host = `import { spawnSync } from "node:child_process";
export async function exec(command, args, { cwd, on }) {
  const { status, stdout, stderr, error } = spawnSync(command, args, { cwd, env: on, encoding: "utf8" });
  if (error) throw error;
  return { code: status, stdout, stderr };
}`;
const hook = registerHooks({
  resolve(name, context, next) {
    return name === "herdr" ? { shortCircuit: true, url: `data:text/javascript,${encodeURIComponent(host)}` } : next(name, context);
  },
});
const { searchPage } = await import("../search/search-git.js");
const { exec } = await import("herdr");
hook.deregister();

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), "git-tree-search-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const on = { PATH: process.env.PATH, HOME: root, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1",
    GIT_ALLOW_PROTOCOL: "file", GIT_AUTHOR_NAME: "Alice", GIT_AUTHOR_EMAIL: "alice@example.org",
    GIT_COMMITTER_NAME: "Bob", GIT_COMMITTER_EMAIL: "bob@example.org" };
  const ctx = { root, on };
  const git = (...args) => execFileSync("git", args, { cwd: root, env: on, encoding: "utf8" }).trim();
  const write = (path, text) => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  };
  const commit = subject => {
    git("add", "-A");
    git("commit", "-qm", subject, "--allow-empty");
    return git("rev-parse", "HEAD");
  };
  git("init", "-q", "-b", "main");
  const hashes = async query => (await searchPage(ctx, parseQuery(query))).rows.map(row => row.hash);
  return { ctx, git, write, commit, hashes };
}

// One fast-import process, without relying on hundreds of tiny filesystem commits.
function history(ctx, count) {
  const stream = [];
  for (let i = 1; i <= count; i++) {
    const message = i === 1 ? "earliest\n\nAn ancient ticket" : `row ${i}`;
    stream.push(`commit refs/heads/main\ncommitter A <a@example.org> ${1700000000 + i} +0000\ndata ${message.length}\n${message}\n\n`);
  }
  execFileSync("git", ["fast-import", "--quiet"], { cwd: ctx.root, env: ctx.on, input: stream.join("") });
}

test("walks past 500, cancels sparse searches, and pins every page to the original tips", async t => {
  const { ctx, git, commit, hashes } = fixture(t);
  history(ctx, 621);
  const before = git("rev-list", "HEAD").split("\n");
  assert.deepEqual(await hashes('"ancient ticket"'), [before.at(-1)]);
  const scanned = [];
  await assert.rejects(searchPage(ctx, parseQuery("missing"), null, () => scanned.length > 0, n => scanned.push(n)), /cancel/i);
  assert.ok(scanned[0] > 0 && scanned[0] < before.length);
  const first = await searchPage(ctx, []);
  assert.deepEqual(first.rows.map(r => r.hash), before.slice(0, 100));
  commit("new tip");
  git("branch", "added-after-page");
  const found = first.rows.map(r => r.hash);
  let cursor = first.cursor;
  while (cursor) {
    const page = await searchPage(ctx, [], cursor);
    assert.ok(page.rows.length <= 100);
    found.push(...page.rows.map(r => r.hash));
    cursor = page.cursor;
  }
  assert.deepEqual(found, before);
});

test("empty history, detached HEAD, remote-only and annotated-tag-only commits", async t => {
  const { git, hashes, commit } = fixture(t);
  assert.deepEqual(await hashes(""), []);
  assert.deepEqual(await hashes("branch:current"), []);
  const base = commit("base");
  git("checkout", "-q", "--detach");
  const remote = commit("remote");
  git("update-ref", "refs/remotes/origin/topic", remote);
  git("checkout", "-q", "--detach", base);
  const tag = commit("release");
  git("tag", "-a", "release", "-m", "release");
  git("checkout", "-q", "--detach", base);
  const head = commit("detached");
  assert.deepEqual(new Set(await hashes("")), new Set([head, remote, tag, base]));
  assert.deepEqual(await hashes("branch:current"), [head, base]);
  assert.deepEqual(await hashes("branch:origin/topic"), [remote, base]);
  assert.deepEqual(await hashes("branch:current branch:origin/topic -branch:refs/remotes/origin/topic"), [head]);
  assert.deepEqual(await hashes("range:main..release"), [tag]);
  await assert.rejects(hashes("is:unpublished"), /upstream/i);
});

test("rejects unknown, ambiguous and expression-like revisions; full ref namespaces disambiguate", async t => {
  const { git, hashes, commit } = fixture(t);
  const base = commit("base");
  git("tag", "main");
  const tip = commit("tip");
  await assert.rejects(hashes("branch:main"), /ambiguous/i);
  await assert.rejects(hashes("range:main..HEAD"), /ambiguous/i);
  await assert.rejects(hashes("branch:HEAD~1"), /unknown/i);
  await assert.rejects(hashes("range:no-such-ref..HEAD"), /unknown/i);
  await assert.rejects(hashes(`sha:${"f".repeat(40)}`), /sha/i);
  await assert.rejects(hashes(`sha:${git("rev-parse", "HEAD^{tree}")}`), /sha/i);
  assert.deepEqual(await hashes("range:refs/tags/main..refs/heads/main"), [tip]);
  assert.deepEqual(await hashes(`range:${base.slice(0, 12)}..${tip}`), [tip]);
  assert.deepEqual(await hashes(`sha:${base.slice(0, 12).toUpperCase()}`), [base]);
});

test("identity alternatives and exclusions, full message, local committer-day boundaries and revert", async t => {
  const { ctx, git, hashes, commit } = fixture(t);
  git("config", "user.email", "ALICE@example.org");
  const date = day => `${Math.floor(new Date(2025, 6, day).getTime() / 1000)} +0000`;
  ctx.on.GIT_AUTHOR_DATE = date(1);
  ctx.on.GIT_COMMITTER_DATE = date(2);
  const root = commit("A subject\n\nBody line\nTicket: 中文\x1ftext");
  ctx.on.GIT_AUTHOR_NAME = "Another";
  ctx.on.GIT_AUTHOR_EMAIL = "another@example.org";
  ctx.on.GIT_COMMITTER_DATE = date(3);
  const revert = commit('Revert "A subject"');
  const { rows } = await searchPage(ctx, parseQuery('author:other author:me committer:bo email:alice after:2025-07-02 before:2025-07-02 message:"Ticket: 中文"'));
  assert.deepEqual(rows.map(r => r.hash), [root]);
  assert.equal(rows[0].body, "A subject\n\nBody line\nTicket: 中文\x1ftext\n");
  assert.deepEqual(await hashes("subject:ticket"), []);
  assert.deepEqual(await hashes("author:ali author:anoth -email:alice"), [revert]);
  assert.deepEqual(await hashes("is:root is:revert -author:me"), [revert]);
  assert.deepEqual(await hashes("is:root"), [root]);
});

test("first-parent traversal, merge exclusion, and unpublished against the selected branch's tracking ref", async t => {
  const { hashes, git, commit } = fixture(t);
  const root = commit("root");
  git("checkout", "-qb", "topic");
  const topic = commit("topic change");
  git("checkout", "-q", "main");
  const main = commit("main change");
  git("merge", "-q", "--no-ff", "topic", "-m", "merge");
  const merge = git("rev-parse", "HEAD");
  assert.deepEqual(await hashes("branch:current first-parent:true"), [merge, main, root]);
  assert.deepEqual(await hashes("branch:current is:merge"), [merge]);
  assert.deepEqual(new Set(await hashes("-is:merge")), new Set([topic, main, root]));
  await assert.rejects(hashes("is:unpublished"), /upstream/i);
  git("remote", "add", "origin", "file:///nonexistent");
  git("update-ref", "refs/remotes/origin/main", main);
  git("update-ref", "refs/remotes/origin/topic", root);
  git("branch", "--set-upstream-to=origin/main", "main");
  git("branch", "--set-upstream-to=origin/topic", "topic");
  assert.deepEqual(await hashes("is:unpublished"), [merge, topic]);
  assert.deepEqual(await hashes("branch:topic is:unpublished"), [topic]);
  assert.deepEqual(await hashes("branch:main -is:unpublished"), [main, root]);
  assert.deepEqual(await hashes("branch:topic is:root is:unpublished"), [topic, root]);
});

test("NUL-safe literal paths and globbing; name and change must match the same file across moves and deletions", async t => {
  const { ctx, git, hashes, write, commit } = fixture(t);
  const old = ":(glob)[特殊]\t日本語\n $x.kt", dest = "app/Login ViewModel.kt";
  write(old, "distinct content\n");
  write("remove.txt", "other\n");
  const added = commit("added");
  mkdirSync(join(ctx.root, "app"));
  renameSync(join(ctx.root, old), join(ctx.root, dest));
  const moved = commit("moved");
  write(dest, "different content\n");
  git("rm", "-q", "remove.txt");
  const modified = commit("modified");
  write("CopyViewModel.kt", "different content\n");
  const copied = commit("copied");
  git("rm", "-q", dest);
  const deleted = commit("deleted");
  rmSync(join(ctx.root, "CopyViewModel.kt"));
  symlinkSync("target", join(ctx.root, "CopyViewModel.kt"));
  const type = commit("type");
  assert.deepEqual(await hashes(`file:"${old}"`), [moved, added]);
  assert.deepEqual(await hashes(`file:"${dest}" change:renamed`), [moved]);
  assert.deepEqual(await hashes('file:"Login ViewModel.kt" change:deleted'), [deleted]);
  assert.deepEqual(await hashes("file:**/*ViewModel.kt path:app/ ext:kt change:modified"), [modified]);
  assert.deepEqual(await hashes("file:**/*ViewModel.kt change:copied"), [copied]);
  assert.deepEqual(await hashes("change:type"), [type]);
  assert.deepEqual(await hashes("change:added -ext:txt"), []);
  assert.deepEqual(await hashes("path:ap"), []);
  assert.deepEqual(await hashes("ext:kt change:deleted"), [deleted]);
});

test("stash search includes earlier entries and untracked files but not synthetic parents", async t => {
  const { ctx, git, hashes, write, commit } = fixture(t);
  write("tracked", "base");
  const base = commit("base");
  write("tracked", "edit");
  write("new file", "extra");
  git("stash", "push", "-qu", "-m", "first");
  const first = git("rev-parse", "refs/stash");
  write("tracked", "edit again");
  git("stash", "push", "-q", "-m", "second");
  const second = git("rev-parse", "refs/stash");
  assert.deepEqual(await hashes(""), [base]);
  assert.deepEqual(await hashes("is:merge"), []);
  const { rows } = await searchPage(ctx, parseQuery("is:stash"));
  assert.deepEqual(rows.map(r => [r.hash, r.stash, r.parents[0]]), [[second, "stash@{0}", base], [first, "stash@{1}", base]]);
  assert.deepEqual(await hashes('is:stash file:"new file" change:added'), [first]);
  assert.deepEqual(await hashes("is:stash file:tracked change:modified"), [second, first]);
  const page = await searchPage(ctx, parseQuery('is:stash file:"new file" code:extra'));
  assert.deepEqual(page.rows.map(r => r.hash), [first]);
  const info = await readDetail(exec, ctx, page.rows[0]);
  assert.deepEqual(info.files.filter(f => f.terms).map(f => [f.path, f.sourceHash]), [["new file", git("rev-parse", `${first}^3`)]]);
  assert.deepEqual(await hashes('is:stash code:extra file:tracked'), []);
});

test("shallow boundaries are not mistaken for actual root commits", async t => {
  const { ctx, git, commit } = fixture(t);
  commit("base");
  const head = commit("latest");
  git("clone", "-q", "--depth=1", `file://${ctx.root}`, "shallow");
  const clone = { ...ctx, root: join(ctx.root, "shallow") };
  const page = await searchPage(clone, []);
  assert.equal(page.shallow, true);
  assert.deepEqual(page.rows.map(row => row.hash), [head]);
  assert.deepEqual((await searchPage(clone, parseQuery("is:root"))).rows, []);
});

test("an abbreviated object name must resolve uniquely, and range endpoints cannot silently shadow a SHA", async t => {
  const { ctx, git, hashes } = fixture(t);
  history(ctx, 1200);
  const longer = git("rev-list", "--abbrev=4", "--abbrev-commit", "HEAD").split("\n").find(name => name.length > 4);
  assert.ok(longer, "the fixture should contain a commit needing a longer abbreviation");
  await assert.rejects(hashes(`sha:${longer.slice(0, 4)}`), /ambiguous/i);
  const tip = git("rev-parse", "HEAD");
  const name = tip.slice(0, 12);
  git("branch", name, "HEAD^");
  await assert.rejects(hashes(`range:${name}..HEAD`), /ambiguous/i);
  assert.deepEqual(await hashes(`range:refs/heads/${name}..HEAD`), [tip]);
  assert.deepEqual(await hashes(`sha:${name}`), [tip]);
});

test("pickaxe joins path predicates per file, distinguishes occurrence counts from line edits and excludes whole commits", async t => {
  const { ctx, git, write, commit, hashes } = fixture(t);
  const path = "src/old name.kt", next = "src/renamed.kt";
  write(path, "API.v1()\nkeep\nmore\nunchanged tail of the file\n");
  const root = commit("base");
  write(path, "API.v1() + 1\nkeep\nmore\nunchanged tail of the file\n");
  write("notes.md", "release\n");
  const edit = commit("edit");
  renameSync(join(ctx.root, path), join(ctx.root, next));
  write(next, "API.v1() + 1\nAPI.v1()\nkeep\nmore\nunchanged tail of the file\n");
  write("notes.md", "release notes\n");
  const more = commit("two occurrences");
  git("rm", "-q", next);
  const deleted = commit("remove API");
  assert.deepEqual(await hashes("code:API.v1()"), [deleted, more, root]);
  assert.deepEqual(await hashes("code:api.v1()"), []);
  assert.deepEqual(await hashes("diff:^API[.]v[[:digit:]]"), [deleted, more, edit, root]);
  assert.deepEqual(await hashes("code:API.v1() change:deleted subject:remove"), [deleted]);
  assert.deepEqual(await hashes("branch:main path:src diff:API author:Alice -ext:md"), [deleted, root]);
  assert.deepEqual(await hashes(`range:${root}..HEAD code:API.v1() -diff:release`), [deleted]);
  assert.deepEqual(await hashes("code:API.v1() ext:md"), []);
  assert.deepEqual(await hashes("code:API.v1() diff:release"), []);
  assert.deepEqual(await hashes("-code:API.v1()"), [edit]);
  assert.deepEqual(await hashes("file:notes.md -code:API.v1()"), [edit]);
  const page = await searchPage(ctx, parseQuery('file:"old name.kt" change:renamed code:missing code:API.v1() diff:^API'));
  assert.deepEqual(page.rows.map(r => r.hash), [more]);
  const info = await readDetail(exec, ctx, page.rows[0]);
  assert.deepEqual(info.files.filter(f => f.terms).map(f => [f.path, f.terms.map(t => t.value)]), [[next, ["API.v1()", "^API"]]]);
  await assert.rejects(hashes("diff:["), /regex|regular expression|bracket|invalid/i);
});

test("a Git ERE targets actual changed lines, ignoring matching context, file headers and unrelated files", async t => {
  const { ctx, git, write, commit } = fixture(t);
  const path = "-row[2]\nfile";
  write(path, "row1\nrow2\nrow3\n"); commit("base");
  write(path, "row1\nrow22\nrow3\n"); write("aaa", "unrelated\n");
  const hash = commit("modify");
  const { rows } = await searchPage(ctx, parseQuery('diff:"^row[[:digit:]]+$" change:modified'));
  assert.deepEqual(rows.map(r => r.hash), [hash]);
  const { files } = await readDetail(exec, ctx, rows[0]);
  assert.deepEqual(files.filter(f => f.terms).map(f => f.path), [path]);
  const file = files.find(f => f.terms);
  const patch = await readPatch(exec, ctx, ["show", "--format=", "--no-color", hash, "--", file.path], file.terms);
  assert.equal(patch.code, 0, patch.stderr);
  const result = patchRows(patch.stdout, file.terms, patch.hits);
  assert.deepEqual(findLines(result.rows, null, null, true).map(h => [h.row.kind, h.row.text, h.index]),
    [["-", "row2", 2], ["+", "row22", 3]]);
});
