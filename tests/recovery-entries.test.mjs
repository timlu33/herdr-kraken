import { test } from "node:test";
import assert from "node:assert/strict";
import { indexLog, matchingEntries, operation } from "../recovery/entries.js";

test("action prefixes distinguish Git variants without interpreting subjects as operations", () => {
  for (const [message, type] of [
    ["commit (initial): revert: reset", "Commit"], ["commit (amend): rebase parser", "Amend"],
    ["checkout: moving from main to test", "Checkout"], ["reset: moving to HEAD~3", "Reset"],
    ["rebase (finish): returning to refs/heads/main", "Rebase"], ["rebase -i (pick): fix", "Rebase"],
    ["merge feature: Fast-forward", "Merge"], ["cherry-pick: fix", "Cherry-pick"], ["revert: Revert change", "Revert"],
    ["pull --rebase origin main (start): checkout abc", "Pull"], ["custom: reset: unrelated", "Other"], ["", "Other"]
  ]) assert.equal(operation(message), type, message);
});

test("filtering retains reflog ordinals and distinguishes repeated updates on the same commit", () => {
  const tip = "a".repeat(40), old = "b".repeat(40);
  const rows = [
    { before: tip, after: tip, message: "checkout: moving from feature/One to main", actor: "Sam", subject: "old" },
    { before: old, after: tip, message: "reset: moving to HEAD~2", actor: "Tim <tim@example.org>", body: "fix\n\n修復 JIRA-123" },
    { before: null, after: old, message: "commit (initial): initial", actor: "Sam", subject: "initial" },
  ];
  indexLog(rows, "refs/heads/platform/Android");
  const find = (q, f = "All") => matchingEntries(rows, q, f).map(r => r.selector);
  for (const q of ["BBBBBBBB", "aaaaaaa", "TIM@", "  jira-123 ", "head~2", "platform/android", "@{1}"])
    assert.deepEqual(find(q, "Reset"), ["platform/Android@{1}"]);
  assert.deepEqual(find("feature/one"), ["platform/Android@{0}"]);
  assert.deepEqual(find("Tim", "Checkout"), []);
  assert.deepEqual(find("bbbbbbbb"), ["platform/Android@{1}", "platform/Android@{2}"]);
});
