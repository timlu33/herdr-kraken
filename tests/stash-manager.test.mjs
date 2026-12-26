import test from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { locate, visibleRows } from "../stash/list.js";

const stash = (n, hash, time, branch, message) => ({ slot: `stash@{${n}}`, oid: hash.repeat(40), time, branch, message });
const a = stash(0, "a", 100, "feature/sync", "On feature/sync: write cache");
const b = stash(1, "b", 200, "main", "On main: write response");
const c = stash(2, "c", 150, "", "cache");

test("commit time can differ from stack order; stacked filters keep the original slot and exclude the cutoff", () => {
  const rows = [a, b, c];
  assert.deepEqual(visibleRows(rows, "", "", "new"), [b, c, a]);
  assert.deepEqual(visibleRows(rows, "CACHE", "SYNC", "old", 150), [a]);
  assert.deepEqual(visibleRows(rows, "BB", "", "stack"), [b]);
  assert.deepEqual(visibleRows(rows, "", "", "stack"), [a, b, c]);
});

test("refresh will not transfer selection to a replacement slot or another copy of the same object", () => {
  const copy = { ...a, slot: "stash@{2}" };
  assert.equal(locate([a, b, copy], copy, true), copy);
  assert.equal(locate([a, b, copy], copy, false), undefined);
  assert.equal(locate([b, c], copy, false), undefined);
  assert.equal(locate([b, copy], a, false), copy);
});

// Exercise the real controller, including out-of-order responses. Each callback
// gets its own task context; a late response may not touch disposed controls.
const target = { root: "/checkout", on: "test", common: "/repo/.git", head: "d".repeat(40), branch: "refs/heads/main", stack: "original" };
let pending, change, writes;
const state = { new() {
  let value = "", released = false;
  const check = () => assert.equal(released, false);
  return { release() { released = true; }, on(k, fn) { this[k] = fn; }, value() { check(); return value; },
    set_value(s) { check(); value = s; }, focus: check, scroll_to_item: check, offset: () => ({ y: 0 }), viewport_size: () => ({ height: 0 }) };
} };
const modules = {
  "gpui-base": { InputState: state, TextareaState: state, VirtualListScrollHandle: state },
  herdr: { props: () => target, checking: () => false, shared: () => change, exec: () => {}, setShared() {}, notify() {}, closeOverlay() {}, openOverlay() {} },
  "./stash-git.js": { readStashes: async () => ({ ctx: target, rows: [a, b, c] }),
    readDetails: (_, ctx, row) => new Promise(resolve => pending.set(row, resolve)), readStats: async () => [] },
  "./view.js": { managerView: v => v.stale },
  "./compare.js": { openStashCompare() {}, openStashDiff() {} },
  "./actions.js": { previewAction: async (_, ctx, op, rows) => ({ rows, op }), performAction: async () => { writes++; } },
};
globalThis.stashHost = modules;
const hook = registerHooks({ resolve(name, ctx, next) {
  if (!Object.hasOwn(modules, name)) return next(name, ctx);
  const body = `export const {${Object.keys(modules[name])}} = stashHost[${JSON.stringify(name)}];`;
  return { shortCircuit: true, url: `data:text/javascript,${encodeURIComponent(body)}` };
} });
const { initStashes, closeStashes, renderStashes } = await import("../stash/manager.js");
hook.deregister();
delete globalThis.stashHost;

async function manager() {
  const v = {}, tasks = [];
  pending = new Map(); change = null; writes = 0;
  const cx = { focus_handle: () => ({ focus() {} }), sleep: async () => {}, notify: () => assert.ok(!v.closed),
    spawn: fn => tasks.push(fn({ ...cx })) };
  initStashes(v, cx);
  await tasks[0];
  const act = (op, value) => v.act(op, cx, value);
  return { v, act, cx, tasks };
}

test("detail response from an earlier selection or after close cannot replace the selected files", async () => {
  const { v, act, tasks } = await manager();
  act("select", b);
  await Promise.resolve();
  pending.get(b)({ files: [{ path: "right" }] });
  await tasks.at(-1);
  pending.get(a)({ files: [{ path: "wrong" }] });
  await Promise.all(tasks);
  assert.equal(v.details.files[0].path, "right");
  act("select", c);
  await Promise.resolve();
  closeStashes(v);
  pending.get(c)({ files: [{ path: "late" }] });
  await Promise.all(tasks);
  assert.equal(v.details, null);
});

test("cleanup requires explicit selection and consent, and a linked worktree invalidates an approved preview", async () => {
  const { v, act, cx, tasks } = await manager();
  pending.get(a)({ files: [] });
  await Promise.all(tasks);
  act("cleanupMode"); act("select", a);
  v.search.set_value("write"); v.search.change({}, cx);
  assert.equal(v.selected.size, 0);
  act("select", b); act("cleanup"); await tasks.at(-1);
  assert.deepEqual(v.form.plan.rows, [b]);
  act("confirm"); assert.equal(writes, 0);
  act("accept"); act("back"); assert.equal(writes, 0);
  act("cleanup"); await tasks.at(-1);
  assert.equal(v.form.accepted, false);
  act("accept");
  change = { seq: 1, common: target.common, root: "/other", on: "different machine" };
  assert.equal(renderStashes(v), false);
  change = { ...change, on: target.on, seq: 2 };
  assert.equal(renderStashes(v), true);
  act("confirm"); await Promise.all(tasks);
  assert.equal(writes, 0);
  closeStashes(v);
});
