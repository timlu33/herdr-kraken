import { test } from "node:test";
import assert from "node:assert/strict";
import { parseRequestDraft } from "../ai/ai-request.js";

test("request drafts keep Markdown indentation and line breaks while trimming the title", () => {
  const description = "    git status\n\n確認結果  \n- [ ] 測試\n";
  assert.deepEqual(parseRequestDraft({ title: " 更新說明 ", description }), { title: "更新說明", description });
});

test("a commit response or ambiguous failure must not replace a request draft", () => {
  assert.deepEqual(parseRequestDraft({ error: " Missing source commit. " }), { error: "Missing source commit." });
  for (const value of [{ message: "commit" }, { title: "Fix", description: "Details", error: "incomplete" },
    { title: "First\r\nSecond", description: "Details" }, { title: "Fix", description: "  \n" },
    { title: "Fix", description: "partial\0text" }, { title: "Fix" }, null]) {
    assert.ok(parseRequestDraft(value).error);
  }
});
