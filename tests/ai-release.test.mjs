import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseReleaseDraft } from "../ai/ai-release.js";

const host = `import { spawnSync } from "node:child_process";
export async function exec(cmd, args, { cwd }) {
  const { status, stdout, stderr } = spawnSync(cmd, args, { cwd, encoding: "utf8" });
  return { code: status, stdout, stderr };
}
export const hc = args => exec("hc", args, {});`;
const hook = registerHooks({
  resolve(name, context, next) {
    return name === "herdr" ? { shortCircuit: true, url: `data:text/javascript,${encodeURIComponent(host)}` } : next(name, context);
  },
});
const { pollDraft, waitForDraft } = await import("../ai/ai-draft.js");
hook.deregister();

function job(t, kind = "release") {
  const dir = mkdtempSync(join(tmpdir(), "git-tree-test-draft-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return { kind, root: tmpdir(), dir, started: Date.now() };
}

test("release drafts reject ambiguous responses, empty notes and other draft types", () => {
  assert.deepEqual(parseReleaseDraft({ error: " missing history " }), { error: "missing history" });
  for (const value of [null, {}, { notes: "  \n" }, { notes: "truncated\0draft" }, { notes: "draft", error: "partial" },
    { message: "commit" }, { title: "title", description: "description" }]) assert.ok(parseReleaseDraft(value).error);
});

test("pending release results preserve Markdown whitespace on arrival and remove the temporary directory", async t => {
  const request = job(t), notes = "## 修正\n\n    example\nline break  \nnext\n";
  assert.equal(await pollDraft(request), null);
  writeFileSync(join(request.dir, "result.json"), JSON.stringify({ notes }));
  assert.deepEqual(await pollDraft(request), { notes });
  assert.equal(existsSync(request.dir), false);
});

test("timeout, oversized output and invalid JSON never replace an editable draft", async t => {
  for (const [data, expected] of [[null, /timed out/], ["x".repeat(65537), /64 KiB/], ["{", /not valid JSON/]]) {
    const request = job(t);
    if (data === null) request.started -= 600000;
    else writeFileSync(join(request.dir, "result.json"), data);
    assert.match((await pollDraft(request)).error, expected);
    assert.equal(existsSync(request.dir), false);
  }
});

test("closing before dispatch completes discards late release and MR drafts", async t => {
  for (const kind of ["release", "request"]) {
    const request = job(t, kind);
    writeFileSync(join(request.dir, "result.json"), JSON.stringify(kind === "release" ? { notes: "late" } : { title: "late", description: "late" }));
    assert.equal(await waitForDraft({ closed: true }, null, request), undefined);
    assert.equal(existsSync(request.dir), false);
  }
});
