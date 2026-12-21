import { test } from "node:test";
import assert from "node:assert/strict";
import { FileTree } from "../diff/diff-tree-model.js";

const treeOf = (...paths) => new FileTree(paths.map(path => ({ path })));
const visible = tree => tree.rows.map(node => node.name);

test("non-contiguous changes group by directory without losing original file or menu indices", () => {
  const files = [{ path: "src/app.js" }, { path: "app.js" }, { path: "src/app.js", untracked: true },
    { path: "src/lib/next.js", oldPath: "outside/old.js" }];
  const tree = new FileTree(files);
  assert.deepEqual(visible(tree), ["src", "app.js", "app.js", "lib", "next.js", "app.js"]);
  assert.deepEqual(tree.rows.filter(n => !n.children).map(n => n.key), [0, 2, 3, 1]);
  assert.equal(tree.rows[0].count, 3);
  for (const [i, file] of files.entries()) assert.equal(files[tree.rows[tree.select(i)].key], file);
});

test("a collapsed selection stays marked and navigation reveals only its new ancestors", () => {
  const tree = treeOf("src/a/file", "src/b/file", "root");
  const [src, a, , b] = tree.rows;
  tree.select(0);
  tree.toggle(a.key);
  tree.toggle(b.key);
  tree.toggle(src.key);
  assert.deepEqual(visible(tree), ["src", "root"]);
  assert.equal(tree.selectedRow(), src);
  assert.equal(tree.select(2), 1);
  assert.equal(tree.select(1), 3);
  assert.deepEqual(visible(tree), ["src", "a", "b", "file", "root"]);
  assert.equal(tree.selectedRow().key, 1);
  tree.toggle(a.key);
  assert.equal(tree.selectedRow().row, 4);
});

test("file-to-directory replacements, trailing slashes and unusual Git names stay distinct", () => {
  const tree = treeOf("x", "x/file", "x/", "__proto__/a\tb\nc", "a\\b");
  const folder = tree.rows[1];
  tree.toggle(folder.key);
  assert.deepEqual(visible(tree), ["x", "x", "x/", "__proto__", "a\tb\nc", "a\\b"]);
  assert.equal(tree.select(0), 0);
  assert.equal(tree.select(1), 2);
  assert.equal(tree.rows[2].name, "file");
});
