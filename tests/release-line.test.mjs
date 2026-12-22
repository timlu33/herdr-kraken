import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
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
const { readLine } = await import("../release/line-git.js");
const { groupLine, lineReport } = await import("../release/report.js");
hook.deregister();

// Each feature adds one file, so the files on a branch show what it really ships.
function fixture(t) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "git-tree-line-")));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  let clock = 1700000000;
  const env = () => ({ PATH: process.env.PATH, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null", GIT_EDITOR: "true",
    GIT_AUTHOR_NAME: "Test", GIT_AUTHOR_EMAIL: "test@example.org", GIT_COMMITTER_NAME: "Test", GIT_COMMITTER_EMAIL: "test@example.org",
    GIT_AUTHOR_DATE: `${clock += 60} +0000`, GIT_COMMITTER_DATE: `${clock} +0000` });
  const ctx = { root, on: env() };
  const git = (...args) => execFileSync("git", args, { cwd: root, env: env(), encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  const write = (name, text = name) => { writeFileSync(join(root, name), `${text}\n`); git("add", name); };
  const merge = (name, work = () => { write(name); git("commit", "-qm", `Add ${name}`); }, title = `Merge branch 'feature/${name}' into 'trunk'`) => {
    git("switch", "-qc", `feature/${name}`, "trunk"); work();
    git("switch", "-q", "trunk"); git("merge", "-q", "--no-ff", "-m", title, `feature/${name}`);
    return git("rev-parse", "HEAD");
  };
  const revert = (...args) => git("revert", "--no-edit", ...args);
  const cut = (name, from = "trunk") => git("switch", "-qc", name, from);
  git("init", "-q", "-b", "trunk"); write("base"); git("commit", "-qm", "Base");
  const read = async (line, base, limit) => readLine(ctx, { trunk: "refs/heads/trunk", line, base }, limit);
  // Feature name → state, after checking that a certain state agrees with the files.
  const states = async (line, base) => {
    const { merges } = await read(line, base), files = new Set(git("ls-tree", "--name-only", line).split("\n"));
    return Object.fromEntries(merges.map(m => {
      const name = /feature\/([^']+)/.exec(m.subject)[1];
      if (m.state !== "review") assert.equal(["included", "restored"].includes(m.state), files.has(name), `${name} is ${m.state}`);
      return [name, m.state];
    }));
  };
  return { root, git, write, merge, revert, cut, read, states };
}

test("follow excludes, restores and later picks on a release line", async t => {
  const { git, merge, revert, cut, states } = fixture(t);
  const A = merge("APP-1"), B = merge("APP-2"), C = merge("APP-3");
  cut("v1"); revert("-m", "1", C, B, A);
  assert.deepEqual(await states("v1"), { "APP-1": "excluded", "APP-2": "excluded", "APP-3": "excluded" });
  git("switch", "-q", "trunk"); const D = merge("APP-4"); merge("APP-5");
  cut("v1.1", "v1"); revert("v1"); // Undo the revert of APP-1.
  git("cherry-pick", "-x", "-m", "1", B, D);
  assert.deepEqual(await states("v1.1"), { "APP-1": "restored", "APP-2": "restored", "APP-3": "excluded", "APP-4": "restored", "APP-5": "absent" });
  revert("HEAD"); revert("-m", "1", B);
  assert.deepEqual(await states("v1.1"), { "APP-1": "restored", "APP-2": "excluded", "APP-3": "excluded", "APP-4": "excluded", "APP-5": "absent" });
});

test("a revert on the trunk counts only when the line contains it", async t => {
  const { git, merge, revert, cut, states } = fixture(t);
  const A = merge("APP-1");
  git("branch", "before"); revert("-m", "1", A); merge("APP-2"); cut("after");
  assert.deepEqual(await states("before"), { "APP-1": "included", "APP-2": "absent" });
  assert.deepEqual(await states("after"), { "APP-1": "excluded", "APP-2": "included" });
  git("switch", "-q", "trunk"); git("cherry-pick", "-x", "-m", "1", A);
  assert.deepEqual(await states("trunk"), { "APP-1": "restored", "APP-2": "included" });
});

test("ask for review when a changed merge carries another change", async t => {
  const { git, write, merge, revert, cut, states } = fixture(t);
  const A = merge("APP-1"), B = merge("APP-2", () => { revert("-m", "1", A); write("APP-2"); git("commit", "-qm", "Add APP-2"); });
  cut("v1");
  const files = git("ls-tree", "--name-only", "v1");
  assert.ok(!files.includes("APP-1"));
  revert("-m", "1", B); // APP-1 comes back without a record of its own.
  assert.ok(git("ls-tree", "--name-only", "v1").includes("APP-1"));
  const merges = async line => Object.fromEntries(Object.entries(await states(line)).filter(([name]) => name === "APP-1"));
  assert.deepEqual(await merges("v1"), { "APP-1": "review" });
  revert("-m", "1", A); // A later record settles it.
  assert.deepEqual(await merges("v1"), { "APP-1": "excluded" });
  cut("v0", A); git("cherry-pick", "-x", "-m", "1", B); // The carried revert is not in this line.
  assert.deepEqual(await merges("v0"), { "APP-1": "review" });
});

test("match a pick without a source by author, time and title; a title alone needs review", async t => {
  const { git, merge, revert, cut, read, states } = fixture(t);
  const A = merge("APP-1"), B = merge("APP-2"), C = merge("APP-3");
  cut("v1"); revert("-m", "1", C, B, A);
  git("cherry-pick", "-m", "1", A);
  git("cherry-pick", "-m", "1", B); git("commit", "-q", "--amend", "--reset-author", "--no-edit");
  assert.deepEqual(await states("v1"), { "APP-1": "restored", "APP-2": "review", "APP-3": "excluded" });
  assert.deepEqual((await read("v1")).merges.map(m => Boolean(m.inferred)), [false, false, true]);
  git("-c", "revert.reference=true", "revert", "--no-edit", "-m", "1", A); // Only a short ID.
  assert.equal((await states("v1"))["APP-1"], "review");
  // A rewritten message leaves nothing to match, so the commit itself is listed.
  git("cherry-pick", "-x", "-m", "1", C); git("commit", "-q", "--amend", "-m", "Bring back the third feature");
  const { merges, others } = await read("v1");
  assert.equal(merges[0].state, "excluded");
  assert.deepEqual(others.map(c => c.subject), ["Bring back the third feature"]);
});

test("a title-only revert or an ambiguous origin needs review", async t => {
  const { git, write, merge, cut, read } = fixture(t);
  const A = merge("APP-1"); cut("v1");
  git("rm", "-q", "APP-1"); git("commit", "-qm", `Revert "Merge branch 'feature/APP-1' into 'trunk'"`);
  assert.equal((await read("v1")).merges[0].state, "review");
  // Two merges share author, time and title, so neither can be chosen for certain.
  git("switch", "-q", "trunk");
  const tree = git("rev-parse", "trunk^{tree}"), date = git("log", "-1", "--format=%ad", "--date=raw", A);
  const twin = git("-c", "user.name=Test", "commit-tree", tree, "-p", "trunk", "-p", "feature/APP-1", "-m", "Merge branch 'feature/APP-1' into 'trunk'");
  git("reset", "-q", "--hard", twin); git("commit", "-q", "--amend", "--no-edit", `--date=${date}`);
  cut("v2", A + "^1"); write("APP-1"); git("commit", "-qm", "Merge branch 'feature/APP-1' into 'trunk'", `--date=${date}`);
  assert.deepEqual((await read("v2")).merges.map(m => m.state), ["review", "review"]);
});

test("compare with the previous version and sort out Holds", async t => {
  const { git, write, merge, revert, cut, read } = fixture(t);
  const hold = (name, hash) => git("tag", "-am", `Waiting for ${name}`, `hold/1222_${name}`, hash);
  const A = merge("APP-1"), B = merge("APP-2");
  cut("v1"); revert("-m", "1", A); write("version"); git("commit", "-qm", "Bump version");
  git("switch", "-q", "trunk"); const C = merge("APP-3"); merge("APP-1_fix"); const E = merge("plain"); cut("v2"); revert("-m", "1", E);
  hold("APP-1", A); hold("APP-2", B); hold("base", "trunk~5");
  git("switch", "-q", "trunk"); merge("APP-6");
  const data = await read("v2", "v1"), group = (data, key) => groupLine(data).find(g => g.key === key)?.rows.map(r => r.subject.match(/feature\/([^']+)/)?.[1] ?? r.subject);
  assert.equal(data.cut, git("rev-parse", "trunk~1"));
  assert.deepEqual(data.holds.outside, ["hold/1222_base"]);
  assert.deepEqual(group(data, "held"), ["APP-1"]);
  assert.deepEqual(group(data, "stale"), ["APP-2"]);
  assert.deepEqual(group(data, "new"), ["APP-1_fix", "APP-3"]);
  assert.deepEqual(group(data, "excluded"), ["plain"]);
  assert.deepEqual(group(data, "absent"), ["APP-6"]);
  assert.equal(data.merges.find(m => m.hash === A).related, 1);
  const report = lineReport(data, new Date(2026, 11, 22, 9, 5));
  assert.match(report, /^# Release report: v2\n/);
  assert.match(report, /## New since v1 · 3\n\n(?:- .*\n){2}- .*APP-1' into 'trunk'/); // Also ships the held APP-1.
  assert.match(report, /## Warnings\n[^]*hold\/1222_APP-1: Waiting for APP-1[^]*1 more merge of the same issue has no Hold/);
  assert.match(report, /Already shipped in v1, still on Hold[^]*APP-2/);
  assert.match(report, /hold\/1222_base/);
  const back = await read("v1", "v2");
  assert.deepEqual(group(back, "removed"), ["APP-1_fix", "APP-3", "APP-1"]);
  assert.deepEqual(group(back, "others"), ["Bump version"]);
  assert.match(lineReport(back), /## No longer shipped since v2 · 3\n/);
  assert.match(lineReport(await read("v2")), /No comparison selected/);
});

test("limit the listed trunk merges and reject unusable refs", async t => {
  const { git, merge, revert, cut, read } = fixture(t);
  git("branch", "empty"); const A = merge("APP-1"); merge("APP-2"); cut("v1"); revert("-m", "1", A);
  const data = await read("v1", undefined, 1);
  assert.deepEqual([data.truncated, data.merges.length, data.others.length], [true, 1, 1]);
  assert.equal((await read("v1", undefined, 2)).truncated, false);
  await assert.rejects(read("refs/heads/missing"), /no longer exists/);
  await assert.rejects(read("--all"), /no longer exists/);
  git("branch", "-f", "trunk", "empty");
  await assert.rejects(read("v1"), /no two-parent merges/);
});
