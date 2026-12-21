import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, truncateSync, writeFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";

const host = `import { spawnSync } from "node:child_process";
export let home, beforeRead;
export function setup(dir, fn) { home = dir; beforeRead = fn; }
export function appHome() { return home; }
export async function exec(cmd, args, { cwd, on }) {
  if (beforeRead) await beforeRead();
  const {status, stdout, stderr} = spawnSync(cmd, args, {cwd, env: on, encoding: 'utf8'});
  return {code: status, stdout, stderr};
}`;
const modules = {
  herdr: host, "gpui-base": "export let h_flex, v_flex", "gpui-kit": "export let div, image",
};
const hook = registerHooks({ resolve(name, ctx, next) {
  return modules[name] ? { shortCircuit: true, url: `data:text/javascript,${encodeURIComponent(modules[name])}` } : next(name, ctx);
} });
const { loadImages, removePreviews } = await import("../diff/diff-images.js");
const { setup } = await import("herdr");
hook.deregister();

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), "git-tree-images-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  setup(root);
  const on = { PATH: process.env.PATH, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1",
    GIT_AUTHOR_NAME: "Test", GIT_AUTHOR_EMAIL: "test@example.org", GIT_COMMITTER_NAME: "Test", GIT_COMMITTER_EMAIL: "test@example.org" };
  const git = (...args) => execFileSync("git", args, {cwd: root, env: on, encoding: "utf8"}).trim();
  git("init", "-q", "-b", "main");
  const path = "-name\n'[*].png", file = join(root, path);
  const v = { imagePaths: new Set(), imageKey: "test", loadId: 0 };
  const read = () => v.images.map(i => [i.label, readFileSync(join(root, i.path), "latin1")]);
  async function load(cur = {}, snapshot, hash) {
    const id = ++v.loadId;
    if (v.imagePaths.size) await removePreviews(v);
    await loadImages(v, {root, on, hash, work: !hash}, {path, ...cur}, snapshot, id, cur.path ?? path);
    return read();
  }
  const previews = () => readdirSync(join(root, "data/git-tree-preview"));
  return { root, path, file, git, load, v, read, previews };
}

test("HEAD, index and working tree are distinct, including binary bytes and deletion", async t => {
  const { file, git, load, v, previews } = fixture(t);
  writeFileSync(file, Buffer.from([0, 255]));
  git("add", "-A");
  git("commit", "-qm", "root");
  writeFileSync(file, "index");
  git("add", "-A");
  writeFileSync(file, "work");
  assert.deepEqual(await load({scope: "staged"}), [["Before", "\x00ÿ"], ["After", "index"]]);
  assert.deepEqual(await load({scope: "unstaged"}), [["Before", "index"], ["After", "work"]]);
  assert.deepEqual(await load(), [["Before", "\x00ÿ"], ["After", "work"]]);
  rmSync(file);
  assert.deepEqual(await load({scope: "unstaged"}), [["Before", "index"]]);
  git("add", "-A");
  assert.deepEqual(await load({scope: "staged"}), [["Before", "\x00ÿ"]]);
  await removePreviews(v);
  assert.deepEqual(previews(), []);
});

test("first parent, single history version, rename and reverse working-tree comparison", async t => {
  const { root, path, file, git, load } = fixture(t);
  writeFileSync(file, "one");
  git("add", "-A");
  git("commit", "-qm", "root");
  const first = git("rev-parse", "HEAD");
  assert.deepEqual(await load({}, null, first), [["After", "one"]]);
  writeFileSync(file, "two");
  git("commit", "-qam", "change");
  assert.deepEqual(await load({}, null, "HEAD"), [["Before", "one"], ["After", "two"]]);
  assert.deepEqual(await load({}, {to: "HEAD"}), [["", "two"]]);
  const renamed = "renamed.png";
  git("mv", "--", path, renamed);
  writeFileSync(join(root, renamed), "three");
  assert.deepEqual(await load({path: renamed, oldPath: path, status: "R"}, {from: first, to: null}), [["Before", "one"], ["After", "three"]]);
  assert.deepEqual(await load({oldPath: renamed, status: "R"}, {from: null, to: first}), [["Before", "three"], ["After", "one"]]);
  writeFileSync(file, "new");
  assert.deepEqual(await load({untracked: true}), [["After", "new"]]);
  assert.deepEqual(await load({status: "D", untracked: true}, {from: null, to: first}), [["Before", "new"]]);
});

test("oversize and symbolic link errors leave a valid opposite side readable", async t => {
  const { root, path, file, git, load, v } = fixture(t);
  writeFileSync(file, "one");
  git("add", "-A");
  git("commit", "-qm", "root");
  truncateSync(file, 10485761);
  assert.deepEqual(await load(), [["Before", "one"]]);
  assert.match(v.note, /10 MiB/);
  symlinkSync(root, join(root, "link"));
  assert.deepEqual(await load({path: `link/${path}`, untracked: true}), []);
  assert.match(v.note, /symbolic link/);
});

test("a superseded second read retires only its own first preview", async t => {
  const { root, file, git, load, v, read, previews } = fixture(t);
  writeFileSync(file, "one");
  git("add", "-A");
  git("commit", "-qm", "root");
  writeFileSync(file, "two");
  let reads = 0;
  setup(root, async () => {
    if (++reads === 2) await load({untracked: true});
  });
  await load();
  assert.deepEqual(read(), [["After", "two"]]);
  assert.deepEqual(previews(), [v.imagePath.split("/").pop()]);
});
