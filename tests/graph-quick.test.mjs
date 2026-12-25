import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { registerHooks } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parse, parseStashes, SEP } from "../git/log.js";
import { graphLog, graphRows, toggleFilter } from "../graph/quick.js";

function repository(t) {
  const cwd = mkdtempSync(join(tmpdir(), "git-tree-quick-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const env = { PATH: process.env.PATH, HOME: cwd, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1",
    GIT_AUTHOR_NAME: "Sam", GIT_AUTHOR_EMAIL: "Sam+git@example.org", GIT_COMMITTER_NAME: "Sam", GIT_COMMITTER_EMAIL: "Sam+git@example.org" };
  const run = args => {
    const { status, stdout, stderr } = spawnSync("git", args, { cwd, env, encoding: "utf8" });
    return { code: status, stdout, stderr };
  };
  function git(...args) {
    const result = run(args);
    assert.equal(result.code, 0, result.stderr);
    return result.stdout.trim();
  }
  git("init", "-q", "-b", "main");
  git("commit", "--allow-empty", "-qm", "published");
  const subjects = async (filters, only = null, limit = 20) => {
    const log = await graphLog(run, only, filters, limit);
    assert.equal(log.code, 0, log.stderr);
    return log.stdout.split("\n").filter(Boolean).map(line => parse(line).subject);
  };
  return { run, git, subjects };
}

test("My Commits matches the complete literal email, not the name or a recent page", async t => {
  const { run, git, subjects } = repository(t);
  assert.match((await graphLog(run, null, { mine: true }, 1)).stderr, /user.email/);
  git("config", "user.email", "sam+git@example.org");
  git("commit", "--allow-empty", "-qm", "same name", "--author=Sam <other@example.org>");
  git("commit", "--allow-empty", "-qm", "substring", "--author=Sam <asAm+git@example.org>");
  assert.deepEqual(await subjects({ mine: true }, null, 1), ["published"]);
});

test("Unpublished respects the selected upstream; First Parent and Exclude Merge compose on HEAD", async t => {
  const { run, git, subjects } = repository(t);
  assert.match((await graphLog(run, null, { unpublished: true }, 20)).stderr, /upstream/);
  git("branch", "published");
  git("branch", "--set-upstream-to=published", "main");
  git("switch", "-qc", "feature");
  git("branch", "--set-upstream-to=published", "feature");
  git("commit", "--allow-empty", "-qm", "feature work");
  git("switch", "-q", "main");
  git("commit", "--allow-empty", "-qm", "main work");
  git("merge", "-q", "--no-ff", "feature", "-m", "merged");
  git("switch", "-qc", "other");
  git("commit", "--allow-empty", "-qm", "other branch");
  git("switch", "-q", "main");
  assert.ok((await subjects({})).includes("other branch"));
  assert.deepEqual(await subjects({ current: true, noMerges: true, firstParent: true }), ["main work", "published"]);
  assert.deepEqual(await subjects({ unpublished: true, firstParent: true }), ["merged", "main work"]);
  assert.deepEqual(await subjects({ unpublished: true }, "refs/heads/feature"), ["feature work"]);
});

test("the graph starts from branches, remotes, tags and worktree HEADs, not refs kept by other tools", async t => {
  const { git, subjects } = repository(t);
  const save = (ref, subject) => git("update-ref", ref, git("commit-tree", "-p", "main", "-m", subject, "main^{tree}"));
  save("refs/heads/topic", "branch"); save("refs/remotes/origin/gone", "remote"); save("refs/tags/v1", "tag");
  for (const ref of ["refs/orca/checkpoints/a/turn-1", "refs/pull/1/head", "refs/notes/commits", "refs/stash"]) save(ref, `hidden ${ref}`);
  const linked = `${git("rev-parse", "--show-toplevel")}/linked`;
  git("worktree", "add", "-q", "--detach", linked);
  git("-C", linked, "commit", "--allow-empty", "-qm", "other worktree");
  git("switch", "-q", "--detach");
  git("commit", "--allow-empty", "-qm", "this worktree");
  assert.deepEqual((await subjects({})).sort(), ["branch", "other worktree", "published", "remote", "tag", "this worktree"]);
});

const commit = (hash, parents = "", refs = "") => parse([hash, parents, refs, "subject", "author", "now"].join(SEP));
const project = (commits, filters) => graphRows({ commits, stashes: [] }, "m", null, "/main", filters);

test("omitted parents don't create phantom lanes or silently reparent the visible history", () => {
  const gap = project([commit("m", "excluded"), commit("base")], {});
  assert.deepEqual(gap.rows[0].parents, ["excluded"]);
  assert.deepEqual(gap.rows[0].graph.out, []);
  assert.deepEqual(gap.rows[1].graph.through, []);
  assert.deepEqual(gap.rows[1].graph.into, []);
  const merge = project([commit("m", "a b"), commit("a"), commit("b")], { firstParent: true });
  assert.deepEqual(merge.rows[0].parents, ["a", "b"]);
  assert.deepEqual(merge.rows[0].graph.out, merge.rows[1].graph.into);
  assert.deepEqual(merge.rows[2].graph.into, []);
});

test("hiding labels, stashes and linked worktrees leaves HEAD and local changes intact; Reset restores the same page", () => {
  const commits = [commit("m", "", "HEAD -> refs/heads/main, refs/remotes/origin/main, tag: refs/tags/v1")];
  const stashes = parseStashes(["stash@{0}", "s", "m index", "On main: draft", "now"].join(SEP));
  const counts = { added: 1, modified: 0, deleted: 0, conflicts: 0 };
  const work = { ...counts, trees: [{ path: "/linked", head: "m", counts }] };
  const render = filters => graphRows({ commits, stashes }, "m", work, "/main", filters);
  const hidden = { hideRemote: true, hideTags: true, hideStashes: true, hideTrees: true };
  const page = render(hidden);
  assert.deepEqual(page.rows.map(r => r.hash), ["WORKTREE", "m"]);
  assert.deepEqual(page.rows.at(-1).refs, [{ kind: "local", name: "main", head: true }]);
  assert.equal(page.stashLane, -1);
  const full = render(toggleFilter(hidden, "reset"));
  assert.deepEqual(full.rows.map(r => r.hash), ["WORKTREE", "WORKTREE:/linked", "s", "m"]);
  assert.deepEqual(full.rows.at(-1).refs.map(r => r.kind), ["local", "remote", "tag"]);
});

test("nested visits to hidden results return to the original filters, selection, page and scroll anchor", async () => {
  const host = `let state;
    export const settings = () => ({ font_size: 10 });
    export const shared = () => state;
    export const setShared = (_, value) => { state = structuredClone(value); };`;
  const hook = registerHooks({ resolve(name, context, next) {
    return name === "herdr" ? { shortCircuit: true, url: `data:text/javascript,${encodeURIComponent(host)}` } : next(name, context);
  } });
  let visit;
  try { visit = await import("../graph/visit.js"); } finally { hook.deregister(); }
  const quick = { mine: true, hideStashes: true };
  const v = { root: "/main", quick, limit: 1500, selected: "old", rows: [commit("a"), commit("old")],
    listScroll: { offset: () => ({ y: 18 }), scroll_to_item: index => { v.scroll = index; } },
    focus: { focus() {} }, pick: hash => { v.selected = hash; } };
  visit.visitResult(v, "target");
  assert.deepEqual(v.quick, {});
  v.shownOnly = "target"; v.selected = "target";
  visit.visitResult(v, "other");
  visit.leaveResult(v, { notify() {} });
  assert.deepEqual(v.quick, quick);
  assert.equal(v.limit, 1500);
  v.rows.unshift(commit("new"));
  visit.restoreGraph(v, {});
  assert.equal(v.selected, "old");
  assert.equal(v.scroll, 2);
});
