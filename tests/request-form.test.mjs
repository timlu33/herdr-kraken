import { test } from "node:test";
import assert from "node:assert/strict";
import { parseRules, preferredBase } from "../providers/request-form.js";

const repo = { project: "team/app", branches: ["feature/login", "develop", "main", "release"], defaultBranch: "main" };
const source = { project: repo.project, branch: "feature/login" };

test("source rules, repo default and last target fall back past deleted or identical branches", () => {
  const select = (rules, last = "release") => preferredBase(repo, source, { rules, last }, "develop");
  assert.equal(select("* -> main\nfeature/* -> develop"), "develop");
  assert.equal(select("fix/* -> develop\n* -> main"), "main");
  assert.equal(select("feature/login -> release\nfeature/* -> develop"), "release");
  assert.equal(select("feature/* -> removed"), "release");
  assert.equal(select("", "feature/login"), "main");
  assert.equal(select("", "removed"), "main");
  assert.throws(() => parseRules("bad*pattern -> main"), /Expected a rule/);
});

test("same-name source and target are valid only across projects; remote HEAD is the final fallback", () => {
  const main = { project: repo.project, branch: "main" };
  assert.equal(preferredBase(repo, main, {}, null), "");
  assert.equal(preferredBase(repo, { ...main, project: "fork/app" }, {}, null), "main");
  assert.equal(preferredBase({ ...repo, defaultBranch: null }, source, {}, "release"), "release");
});
