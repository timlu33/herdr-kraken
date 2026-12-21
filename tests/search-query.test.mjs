import { test } from "node:test";
import assert from "node:assert/strict";
import { parseQuery, formatQuery } from "../search/query.js";

test("prose, conventional subjects and literal operators remain searchable", () => {
  assert.deepEqual(parseQuery("  \t"), []);
  for (const value of ["fix: don't drop cache", "feat(ui)!: update layout", "use new parser"]) {
    assert.deepEqual(parseQuery(value), [{ key: "text", value, not: false }]);
  }
  assert.deepEqual(parseQuery('"author:me" -"skip ci"'), [
    { key: "text", value: "author:me", not: false },
    { key: "text", value: "skip ci", not: true },
  ]);
});

test("repeated filters retain order, polarity and quoted values", () => {
  const parsed = parseQuery(`author:'Ada Lovelace' author:me -author:Bob branch:current -branch:origin/main is:root -is:merge change:added change:modified`);
  assert.deepEqual(parsed.map(({ key, value, not }) => [key, value, not]), [
    ["author", "Ada Lovelace", false], ["author", "me", false], ["author", "Bob", true],
    ["branch", "current", false], ["branch", "origin/main", true], ["is", "root", false],
    ["is", "merge", true], ["change", "added", false], ["change", "modified", false],
  ]);
});

test("canonical formatting round trips quotes, backslashes, adjacent phrases and glob paths", () => {
  const input = String.raw`"-fix" "branch:main" -subject:"say \"hello\"" path:"a\\b c" file:**/*ViewModel.kt ext:kt`;
  const parsed = parseQuery(input);
  assert.equal(parsed[2].value, 'say "hello"');
  assert.equal(parsed[3].value, "a\\b c");
  assert.equal(formatQuery(parsed), input);
  assert.deepEqual(parseQuery(formatQuery(parsed)), parsed);
});

test("pickaxe filters preserve literal punctuation, spaces and POSIX escapes through formatting", () => {
  const query = parseQuery(String.raw`code:"--flag [x]" diff:'^func\([[:digit:]]+\)$' -code:obsolete`);
  assert.deepEqual(query.map(c => c.value), ["--flag [x]", String.raw`^func\([[:digit:]]+\)$`, "obsolete"]);
  assert.deepEqual(parseQuery(formatQuery(query)), query);
  assert.throws(() => parseQuery("code:"), /value/);
  assert.throws(() => parseQuery('diff:""'), /value/);
});

test("inclusive bounds accept a single leap day and reject rollover and conflicting constraints", () => {
  const valid = "after:2024-02-29 before:2024-02-29 range:origin/main..HEAD sha:ABcd first-parent:true";
  assert.equal(formatQuery(parseQuery(valid)), valid);
  for (const query of ["after:2023-02-29", "before:2024-04-31", "after:2024-1-02", "before:2024-03-01 after:2024-03-02",
    "after:2024-01-01 after:2024-01-02", "before:2024-01-01 before:2024-01-02", "range:a..b branch:main",
    "-branch:main range:a..b", "range:a..b range:c..d", "-range:a..b", "-after:2024-01-01", "-first-parent:true"]) {
    assert.throws(() => parseQuery(query), Error, query);
  }
});

test("reports malformed filters instead of silently broadening the search", () => {
  for (const query of ["auther:me", "file:", 'path:"  "', 'subject:"open', 'author:"A"B', "-", "a\0b",
    "is:merged", "change:edited", "first-parent:false", "sha:abc", "sha:xyz123", `sha:${"a".repeat(65)}`,
    "range:a...b", "range:..b", "range:a..", "range:a..b..c", "range:a..--all", "branch:--all"]) {
    assert.throws(() => parseQuery(query), Error, query);
  }
});

test("stash and upstream filters require compatible revision scopes", () => {
  for (const query of ["range:a..b is:stash", "branch:main is:stash is:merge", "range:a..b is:unpublished", "-is:unpublished range:a..b"]) {
    assert.throws(() => parseQuery(query), /branch|range/);
  }
  assert.equal(formatQuery(parseQuery("branch:main -is:stash")), "branch:main -is:stash");
});
