import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseConflictDraft } from "../ai/ai-conflict.js";

const host = `import { spawnSync } from "node:child_process";
export async function exec(cmd, args, { cwd }) {
  const { status, stdout, stderr } = spawnSync(cmd, args, { cwd, encoding: "utf8" });
  return { code: status, stdout, stderr };
}
export const sent = [];
export const hc = async args => { sent.push(args); return globalThis.refuse ? { code: 1, stdout: "", stderr: "gone" } : { code: 0, stdout: "", stderr: "" }; };`;
const url = `data:text/javascript,${encodeURIComponent(host)}`;
const hook = registerHooks({
  resolve(name, context, next) { return name === "herdr" ? { shortCircuit: true, url } : next(name, context); },
});
const { sent } = await import(url);
const { startConflictDraft, pollDraft } = await import("../ai/ai-draft.js");
hook.deregister();

test("a draft must answer every conflict with text or null, without markers", () => {
  assert.deepEqual(parseConflictDraft({ resolutions: ["  a", null, ""], notes: " why " }, 3), { resolutions: ["  a\n", null, ""], notes: "why" });
  assert.deepEqual(parseConflictDraft({ error: " missing objects " }, 1), { error: "missing objects" });
  for (const value of [null, {}, [], { resolutions: ["a"] }, { resolutions: ["a"], notes: "", error: "partial" }, { resolutions: "a", notes: "" },
    { resolutions: [1], notes: "" }, { resolutions: ["a\0"], notes: "" }, { resolutions: [], notes: "" }, { resolutions: ["a", "b"], notes: "" },
    { resolutions: ["<<<<<<< a\nx\n=======\ny\n>>>>>>> b\n"], notes: "" }]) assert.ok(parseConflictDraft(value, 1).error, JSON.stringify(value));
});

test("the agent gets the unsaved text as a file, and its result is checked against that request", async () => {
  const text = `${"衝突 % \\n $HOME `x`\n".repeat(2000)}<<<<<<< HEAD\na\n=======\nb\n>>>>>>> x\n`;
  const conflict = { op: "rebase", sides: { current: "base side", incoming: "commit side" }, stages: { 1: "", 2: "2222", 3: "3333" }, size: 7 };
  const ctx = { root: tmpdir(), on: null, path: 'a "b".txt' };
  const request = await startConflictDraft(ctx, { address: "t1" }, conflict, text, 1);
  assert.equal(readFileSync(join(request.dir, "input"), "utf8"), text);
  const [, address, prompt] = sent.at(-1);
  assert.equal(address, "t1");
  for (const part of [JSON.stringify(ctx.path), JSON.stringify(join(request.dir, "input")), "stopped rebase", "current 2222, incoming 3333"]) assert.ok(prompt.includes(part), part);
  assert.equal(await pollDraft(request), null);
  writeFileSync(join(request.dir, "result.json"), JSON.stringify({ resolutions: ["a\nb\n"], notes: "" }));
  assert.deepEqual(await pollDraft(request), { resolutions: ["a\nb\n"], notes: "" });
  assert.equal(existsSync(request.dir), false);
});

test("a failed send removes the captured text", async () => {
  globalThis.refuse = true;
  const conflict = { op: null, sides: {}, stages: { 1: "", 2: "2", 3: "3" }, size: 7 };
  await assert.rejects(startConflictDraft({ root: tmpdir(), path: "a" }, { address: "t1" }, conflict, "x", 1), /gone/);
  delete globalThis.refuse;
  const dir = /Result directory \(JSON-quoted path\): "([^"]+)"/.exec(sent.at(-1)[2])[1];
  assert.equal(existsSync(dir), false);
});
