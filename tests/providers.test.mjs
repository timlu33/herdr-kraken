import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { PROVIDER_CONFIG, readProviders, menuTargets, webLink } from "../providers/remote.js";
import { findRequests } from "../providers/index.js";
import { invalidateRequests, invalidateChangedRefs } from "../providers/cache.js";

const lab = { remote: "work", provider: "gitlab", host: "code.example.org", project: "a/b/c", branch: "issue/4+#3" };
const hub = { remote: "origin", provider: "github", host: "github.com", project: "me/repo", branch: "fix/login" };
const ok = data => ({ code: 0, stdout: JSON.stringify(data), stderr: "" });

test("Git config: a local alias tracks a differently named branch, not the other remote", async () => {
  const config = execFileSync("git", ["config", "--file", "-", ...PROVIDER_CONFIG.slice(1)], { encoding: "utf8", input: `
[remote "origin"]
  url = https://user%40example@github.com/me/repo.git
[remote "work"]
  url = ssh://git@code.example.org:2222/a/b/c.git
[branch "my.local"]
  remote = work
  merge = "refs/heads/issue/4+#3"
[gitTree "code.example.org"]
  provider = gitlab
` });
  const repo = await readProviders(config);
  const selected = menuTargets(repo, [{ kind: "local", name: "my.local" }, { kind: "remote", name: "work/issue/4+#3" }]);
  assert.deepEqual(selected, [{ ...lab, local: "my.local" }]);
  assert.equal(webLink(selected[0], "branch"), "https://code.example.org/a/b/c/-/tree/issue/4%2B%233");
  assert.equal(webLink(selected[0], "commit", "abc"), "https://code.example.org/a/b/c/-/commit/abc");
  assert.deepEqual(menuTargets(repo, [{ kind: "local", name: hub.branch }]), [{ ...hub, local: hub.branch }, { ...lab, branch: hub.branch, local: hub.branch }]);
  assert.deepEqual(menuTargets(repo, [{ kind: "remote", name: "origin/fix/login" }]), [{ ...hub, local: null }]);
  assert.equal(webLink(hub, "repository"), "https://github.com/me/repo");
  assert.equal(webLink(hub, "commit", "abc"), "https://github.com/me/repo/commit/abc");
  assert.equal(webLink({ ...hub, tag: "build/v1+2" }, "tag"), "https://github.com/me/repo/releases/tag/build/v1%2B2");
  assert.equal(webLink({ ...selected[0], tag: "v1#3" }, "tag"), "https://code.example.org/a/b/c/-/tags/v1%233");
});

test("custom GitLab hosts are recognized by the repo machine's CLI, not arbitrary local paths", async () => {
  const repo = await readProviders("remote.work.url git@code.example.org:a/b/c.git\nremote.other.url /tmp/repo", async (_, args, options) => {
    assert.equal(options.on, "builder");
    return { code: 0, stdout: args.includes(lab.host) ? "dev" : "" };
  }, "/repo", "builder");
  assert.deepEqual(menuTargets(repo, [{ kind: "local", name: lab.branch }]), [{ ...lab, local: lab.branch }]);
});

function replies(...responses) {
  return async (_, args, opts) => {
    assert.equal(opts.on, "builder");
    const r = responses.shift();
    return typeof r === "function" ? r(args) : ok(r);
  };
}
// Each response sequence describes a separate provider snapshot.
function lookup(target, ...responses) {
  invalidateRequests("/repo", "builder");
  return findRequests(replies(...responses), target, "/repo", "builder");
}

test("GitLab: keep multiple open targets and drafts, reject other forks and older requests", async () => {
  const mr = { source_project_id: 1, source_branch: lab.branch, web_url: "https://code.example.org/a/b/c/-/merge_requests/2", state: "opened", iid: 2, target_branch: "main" };
  const found = await lookup(lab, {}, { id: 1 }, args => {
    if (!args.some(arg => arg.includes("projects/a%2Fb%2Fc/merge_requests?state=opened&"))) return ok([]);
    return ok([{ ...mr, source_project_id: 9 }, { ...mr, state: "merged" }, mr, { ...mr, draft: true, iid: 3, target_branch: "release" }]);
  });
  assert.deepEqual(found.map(r => [r.number, r.target, r.state]), [[2, "main", "Open"], [3, "release", "Draft"]]);
});

test("GitHub: only open requests from the selected fork are visible", async () => {
  const pr = { state: "open", head: { repo: { id: 3 }, ref: hub.branch }, base: { ref: "main" }, html_url: "https://github.com/base/repo/pull/7", number: 7 };
  const found = await lookup(hub, {}, { id: 3, parent: { full_name: "base/repo" } }, [], [pr, { ...pr, number: 8, merged_at: "2026-01-01" }]);
  assert.deepEqual(found.map(r => [r.number, r.state, r.project]), [[7, "Open", "base/repo"]]);
  assert.deepEqual(await lookup(hub, {}, { id: 3 }, [{ ...pr, state: "closed" }, { ...pr, state: "closed", merged_at: "2026-01-01" }]), []);
  assert.deepEqual(await lookup(hub, {}, { id: 4 }, [pr]), []);
  await assert.rejects(lookup(hub, {}, { id: 3 }, [{ ...pr, html_url: "https://github.com.example.org/x" }]), /Unexpected request link/);
});

test("GitLab: a branch with only closed or merged MRs has no available requests", async () => {
  const mr = { source_project_id: 1, source_branch: lab.branch, web_url: "https://code.example.org/a/b/c/-/merge_requests/1" };
  assert.deepEqual(await lookup(lab, {}, { id: 1 }, [{ ...mr, state: "closed" }, { ...mr, state: "merged" }]), []);
});

test("an empty branch lookup is distinct from installation, login, authorization and network errors", async () => {
  assert.deepEqual(await lookup(lab, {}, { id: 1 }, []), []);
  const fail = (stderr, code = 1) => () => ({ code, stderr, stdout: "" });
  await assert.rejects(lookup(lab, fail("", 127), () => ({ stdout: "brew\n" })), { command: "brew install glab" });
  await assert.rejects(lookup(hub, fail("not logged in")), { command: "gh auth login --hostname github.com" });
  await assert.rejects(lookup(lab, fail("HTTP 401")), { command: "glab auth login --hostname code.example.org" });
  await assert.rejects(lookup(lab, {}, fail("HTTP 403")), /Access denied/);
  await assert.rejects(lookup(lab, fail("DNS failed")), /network/);
});

test("one paginated snapshot serves concurrent branches and misses for exactly an hour", async t => {
  let now = 0, calls = 0;
  t.mock.method(Date, "now", () => now);
  const pr = { state: "open", head: { repo: { id: 3 }, ref: hub.branch }, html_url: "https://github.com/me/repo/pull/1", number: 1 };
  const other = { ...pr, head: { repo: { id: 3 }, ref: "release" }, number: 2 };
  const responses = replies({}, { id: 3 }, [pr, ...Array(49).fill({ state: "closed" })], args =>
    ok(args.some(a => a.includes("pulls?state=open&per_page=50&page=2")) ? [other] : []), {}, { id: 3 }, []);
  const exec = (...args) => { calls++; return responses(...args); };
  const get = branch => findRequests(exec, { ...hub, branch }, "/ttl", "builder");
  const [first, second] = await Promise.all([get(hub.branch), get("release")]);
  assert.deepEqual([first[0].number, second[0].number], [1, 2]);
  now = 3599999;
  assert.deepEqual(await get("missing"), []);
  assert.deepEqual(await get(hub.branch), first);
  assert.equal(calls, 4);
  now++;
  assert.deepEqual(await get(hub.branch), []);
  assert.deepEqual(await get("release"), []);
  assert.equal(calls, 7);
});

test("remote changes and refresh invalidate only the relevant checkout and machine", async () => {
  const mr = { source_project_id: 1, source_branch: lab.branch, state: "opened", web_url: "https://code.example.org/a/b/c/-/merge_requests/1" };
  let open = true;
  const exec = async (_, args) => ok(args.some(a => a.includes("merge_requests?")) ? (open ? [mr] : []) : { id: 1 });
  const get = (remote = lab.remote, on = null, root = "/work") => findRequests(exec, { ...lab, remote }, root, on);
  await get(); await get("other"); await get("work", "builder"); await get("work", null, "/separate");
  open = false;
  const before = new Map([["work/topic", "a"]]), after = new Map([["work/topic", "b"]]);
  invalidateChangedRefs("/work", null, before, before);
  assert.equal((await get()).length, 1);
  invalidateChangedRefs("/work", null, before, after);
  assert.deepEqual(await get(), []);
  assert.equal((await get("other")).length, 1);
  invalidateRequests("/work", null);
  assert.deepEqual(await get("other"), []);
  assert.equal((await get("work", "builder")).length, 1);
  assert.equal((await get("work", null, "/separate")).length, 1);
  open = true;
  invalidateChangedRefs("/work", null, after, new Map());
  assert.equal((await get()).length, 1);
});

test("a failed lookup can retry; an expired login clears other projects on the same host", async () => {
  const get = (target, ...responses) => findRequests(replies(...responses), target, "/auth", "builder");
  const fail = stderr => () => ({ code: 1, stderr, stdout: "" });
  await assert.rejects(get(lab, fail("DNS failed")), /network/);
  assert.deepEqual(await get(lab, {}, { id: 1 }, []), []);
  await assert.rejects(get({ ...lab, project: "a/other" }, fail("HTTP 401")), { command: "glab auth login --hostname code.example.org" });
  await assert.rejects(get(lab, fail("not logged in")), { command: "glab auth login --hostname code.example.org" });
});

test("refresh during an in-flight lookup cannot resurrect stale results", async () => {
  const get = (...responses) => findRequests(replies(...responses), hub, "/race", "builder");
  let release;
  const pending = new Promise(resolve => { release = resolve; });
  const old = get(() => pending, { id: 3 }, []);
  invalidateRequests("/race", "builder");
  const pr = { state: "open", head: { repo: { id: 3 }, ref: hub.branch }, html_url: "https://github.com/me/repo/pull/1", number: 1 };
  await get({}, { id: 3 }, [pr]);
  release(ok({}));
  await old;
  assert.equal((await get())[0].number, 1);
});
