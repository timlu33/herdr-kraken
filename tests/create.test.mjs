import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { projectOptions, metadataOptions, duplicate, createRequest } from "../providers/create.js";

const lab = { root: "/repo", on: "builder", local: "alias", base: "release/2", baseProject: "group/sub/repo",
  target: { provider: "gitlab", host: "code.example.org:8443", project: "dev/fork", remote: "work", branch: "fix/+&3#" } };
const hub = { ...lab, baseProject: "org/repo", target: { ...lab.target, provider: "github", host: "github.com", project: "org/fork" } };
const gitlab = { id: 1, forked_from_project: { id: 2, path_with_namespace: lab.baseProject } };
const github = { id: 1, parent: { id: 2, full_name: hub.baseProject } };
const mr = { state: "opened", iid: 7, source_project_id: 1, target_project_id: 2, source_branch: lab.target.branch,
  target_branch: lab.base, web_url: "https://code.example.org:8443/group/sub/repo/-/merge_requests/7" };
const pr = { state: "open", number: 8, head: { repo: { id: 1 }, ref: hub.target.branch }, base: { ref: hub.base },
  html_url: "https://github.com/org/repo/pull/8" };
const ok = data => ({ code: 0, stdout: JSON.stringify(data), stderr: "" });

function provider(reply) {
  const writes = [];
  async function exec(_, args) {
    if (args.includes("auth")) return ok({});
    const i = args.indexOf("api"), path = args[i + 1];
    if (args.includes("--input")) {
      // Run only the fixed stdin bridge, replacing the CLI with cat. No network.
      const script = args.slice(args.indexOf("sh") + 1, i - 1);
      const body = JSON.parse(execFileSync("sh", [...script, "cat"], { encoding: "utf8" }));
      writes.push({ path, method: args[args.indexOf("--method") + 1], body });
    }
    return reply(path);
  }
  return { exec, writes };
}

test("GitLab fork loads parent policy and all branches, including a second page", async () => {
  const { exec } = provider(path => {
    if (path === "projects/dev%2Ffork") return ok({ ...gitlab, squash_option: "never", default_branch: "main" });
    if (path === "projects/group%2Fsub%2Frepo") return ok({ id: 2, squash_option: "default_on", remove_source_branch_after_merge: false, default_branch: lab.base });
    if (path.startsWith("projects/dev%2Ffork/repository/branches?")) return ok([{ name: "main" }]);
    return ok(path.endsWith("&page=1") ? Array.from({ length: 50 }, (_, i) => ({ name: `b${i}` })) : [{ name: lab.base }]);
  });
  const [source, parent] = await projectOptions(exec, lab);
  assert.equal(source.squashLocked, true);
  assert.equal(source.squash, false);
  assert.equal(source.removeSource, null);
  assert.equal(parent.project, lab.baseProject);
  assert.equal(parent.defaultBranch, lab.base);
  assert.equal(parent.branches[50], lab.base);
  assert.equal(parent.squashLocked, false);
  assert.equal(parent.squash, true);
  assert.equal(parent.removeSource, false);
});

test("metadata uses the destination project, provider-specific milestone IDs and inherited active members", async () => {
  const { exec } = provider(path => {
    if (path.startsWith("projects/group%2Fsub%2Frepo/members/all?")) return ok([
      { id: 5, username: "dev", state: "active" }, { id: 6, username: "other", state: "blocked" },
    ]);
    if (path.startsWith("repos/org/repo/collaborators?")) return ok([{ login: "person", id: 17 }]);
    return ok([{ id: 89, iid: 2, number: 4, title: "Release" }]);
  });
  assert.deepEqual(await metadataOptions(exec, lab, "reviewers"), [{ id: 5, label: "@dev" }]);
  assert.equal((await metadataOptions(exec, hub, "reviewers"))[0].id, "person");
  assert.equal((await metadataOptions(exec, lab, "milestone"))[0].id, 89);
  assert.equal((await metadataOptions(exec, hub, "milestone"))[0].id, 4);
});

test("duplicate rechecks after a miss and matches the exact source fork and target, even for a draft on page two", async () => {
  let published = false;
  const { exec } = provider(path => {
    if (path === "projects/dev%2Ffork") return ok(gitlab);
    if (!path.startsWith("projects/group%2Fsub%2Frepo/merge_requests?") || !path.includes("source_branch=fix%2F%2B%263%23")) return ok([]);
    if (path.endsWith("&page=1")) return ok(Array(50).fill({ ...mr, source_project_id: 3 }));
    const rows = [{ ...mr, target_project_id: 4 }, { ...mr, target_branch: "main" }, { ...mr, state: "closed" }];
    if (published) rows.push({ ...mr, draft: true });
    return ok(rows);
  });
  assert.equal(await duplicate(exec, lab), null);
  published = true;
  assert.deepEqual(await duplicate(exec, lab), { number: 7, url: mr.web_url });
});

test("GitHub duplicate uses the remote head (not local alias) and rejects mismatched links", async () => {
  const { exec } = provider(path => path === "repos/org/fork" ? ok(github) : ok([
    { ...pr, head: { repo: { id: 3 }, ref: hub.target.branch } },
    { ...pr, base: { ref: "other" } }, { ...pr, html_url: "https://github.com/other/repo/pull/8" },
  ]));
  await assert.rejects(duplicate(exec, hub), /Unexpected request link/);
});

test("an incomplete open request does not count as a confirmed absence", async () => {
  const { exec } = provider(path => path === "repos/org/fork" ? ok(github) : ok([{ ...pr, head: { ref: hub.target.branch } }]));
  await assert.rejects(duplicate(exec, hub), /Incomplete request identity/);
});

test("an in-flight project lookup cannot redirect creation to an unverified repository", async () => {
  const ctx = { ...hub };
  const { exec, writes } = provider(() => { ctx.baseProject = "unrelated/repo"; return ok(github); });
  await assert.rejects(createRequest(exec, ctx, { title: "Fix" }), /selection changed/);
  assert.deepEqual(writes, []);
});

test("GitLab writes typed fork MR data without interpreting filenames, shell or CLI placeholders", async () => {
  const { exec, writes } = provider(path => ok(path === "projects/dev%2Ffork" ? gitlab : mr));
  const title = "Draft: $HOME '$(printf changed)'", description = "@/not/a/file\n:branch {owner} `printf changed` %s\\n";
  assert.deepEqual(await createRequest(exec, lab, { title, description, draft: true, assignees: [5], reviewers: [6, 7], labels: ["one", "two"],
    milestone: 19, squash: false, removeSource: null }), { url: mr.web_url, number: 7 });
  assert.deepEqual(writes, [{ path: "projects/dev%2Ffork/merge_requests", method: "POST", body: { title, description,
    source_branch: lab.target.branch, target_branch: lab.base, target_project_id: 2,
    assignee_ids: [5], reviewer_ids: [6, 7], labels: "one,two", milestone_id: 19, squash: false } }]);
});

test("GitHub same-org fork creates once and warns on both silent metadata loss and a failed review request", async () => {
  const { exec, writes } = provider(path => {
    if (path === "repos/org/fork") return ok(github);
    if (path === "repos/org/repo/pulls") return ok(pr);
    if (path.endsWith("/assignees")) return ok({ assignees: [] });
    if (path.endsWith("/labels")) return ok([{ name: "bug" }]);
    if (path.endsWith("/issues/8")) return ok({ milestone: { number: 12 } });
    return { code: 1, stderr: "403 secret", stdout: "" };
  });
  const result = await createRequest(exec, hub, { title: "Fix", draft: true, labels: ["bug"], milestone: 12, assignees: ["me"], reviewers: ["dev"] });
  assert.equal(result.url, pr.html_url);
  assert.match(result.warning, /assignees.*reviewers/);
  assert.doesNotMatch(result.warning, /secret|milestone|labels/);
  assert.deepEqual(writes.filter(write => write.path.endsWith("/pulls")), [{ path: "repos/org/repo/pulls", method: "POST",
    body: { head: `org:${hub.target.branch}`, head_repo: "fork", base: hub.base, title: "Fix", draft: true } }]);
});

test("refuse a stale target, replaced project or dismissed form before any write", async () => {
  let active = true;
  const { exec, writes } = provider(() => { active = false; return ok(github); });
  for (const change of [{ baseProject: "unrelated/repo" }, { sourceId: 6 }, { baseId: 7 }, { isCurrent: () => active }]) {
    active = true;
    await assert.rejects(createRequest(exec, { ...hub, ...change }, { title: "Fix" }), /changed|parent/i);
  }
  assert.deepEqual(writes, []);
});

test("unconfirmed writes never retry or echo credentials from the CLI or a malicious result URL", async () => {
  for (const response of [() => { throw new Error("timeout: secret"); }, () => ok({ ...pr, html_url: "https://secret@github.com/org/repo/pull/8" })]) {
    const { exec, writes } = provider(path => path === "repos/org/fork" ? ok(github) : response());
    await assert.rejects(createRequest(exec, hub, { title: "Fix" }), error => /before resubmitting/.test(error.message) && !error.message.includes("secret"));
    assert.equal(writes.length, 1);
  }
});
