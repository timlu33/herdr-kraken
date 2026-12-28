import { test } from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";

// The overlay routes import every view. Read their host imports from plain objects, so no list of names is needed here.
const handles = [], app = {};
const element = () => {
  const handlers = {}, el = new Proxy(handlers, { get: (_, name) => handlers[name] ?? ((...args) => {
    if (name.startsWith("on_")) handlers[name] = args.at(-1);
    return el;
  }) });
  return el;
};
// Herdr throws when a released handle is used again.
const State = { new() {
  const use = () => { if (handle.released) throw new Error("used after release"); return ""; };
  const handle = { released: false, release() { handle.released = true; }, value: use, focus: use, scroll_to_item: use,
    on(event, run) { use(); handle[event] = run; } };
  handles.push(handle);
  return handle;
} };
globalThis.menuHost = {
  "gpui-kit": { div: element },
  "gpui-base": { h_flex: element, v_flex: element, Input: { new: element }, Scrollbar: { vertical: element }, InputState: State, ScrollHandle: State },
  herdr: { props: () => app.props, exec: () => app.answer, theme: () => ({}), checking: () => false, agents: () => [] },
};
const hook = registerHooks({ load(url, context, next) {
  const result = next(url, context);
  if (!url.startsWith(new URL("..", import.meta.url).href)) return result;
  return { ...result, format: "module", source: String(result.source).replace(/^import\s*\{([^}]+)\}\s*from\s*["'](gpui-kit|gpui-base|herdr)["'];?/gm,
    (_, names, host) => `const {${names.replaceAll(" as ", ": ")}} = menuHost["${host}"];`) };
} });
const { overlayFor } = await import("../core/overlays.js");
const { checkBranch } = await import("../providers/provider-menu.js");
const { graphIntegration } = await import("../refs/integration.js");
hook.deregister();

// `late` answers the pending call and waits for the view's tasks, which can outlast the overlay by a moment.
function open(props) {
  handles.length = 0;
  app.props = props;
  const tasks = [], view = { redraws: 0 }, route = overlayFor(props);
  let answer;
  app.answer = new Promise((resolve, reject) => { answer = { resolve, reject }; });
  const cx = { focus_handle: () => ({ focus() {} }), stop_propagation() {}, notify() { view.redraws++; }, spawn(task) { tasks.push(task(cx)); } };
  route.init(view, cx);
  return { view, route, cx, late: async (kind, value) => { answer[kind](value); await Promise.all(tasks); } };
}

const commit = { menu: "commit", root: "/repo", on: null, hash: "a".repeat(40), short: "aaaaaaa", subject: "Subject", overlay: "o1" };

const enter = ({ view, route, cx }, match) => {
  view.at = view.list.findIndex(match);
  route.render(view, cx).on_key_down({ key: "enter" }, cx);
};

const graph = { branch: "feature/login", headHash: "b".repeat(40), checkedOut: new Set(["linked"]) };
const selected = (name, kind = "local") => graphIntegration(graph, { kind, name }, commit.hash);
const graphMenu = integration => open({ ...commit, integration });
const managerMenu = snapshot => open({ branchActions: true, mode: "menu", root: commit.root, ...snapshot });
const integrations = menu => menu.view.list.filter(item => item.op === "integrate");

test("only a non-current branch label offers graph integration; plain rows and drag keep their own actions", () => {
  for (const label of [null, { kind: "tag", name: "develop" }, { kind: "local", name: graph.branch }, { kind: "remote", name: "origin/HEAD" }]) {
    assert.deepEqual(integrations(graphMenu(graphIntegration(graph, label, commit.hash))), []);
  }
  assert.equal(graphIntegration({ ...graph, detached: true }, { kind: "local", name: "develop" }, commit.hash), null);
  const drop = open({ menu: "drop", src: "topic", target: { ref: "develop", label: "develop" } });
  assert.deepEqual(drop.view.list.map(it => it.label), ["Rebase topic on develop", "Merge develop into topic"]);
});

for (const [name, show] of [["Graph", graphMenu], ["Branch Manager", managerMenu]]) {
  test(`${name}: explicit directions, switch confirmation and keyboard cancellation`, () => {
    const snapshot = selected("develop");
    snapshot.row.branch = "develop";
    const menu = show(snapshot);
    assert.deepEqual(integrations(menu).map(it => it.label), [
      "Merge develop into feature/login", "Rebase feature/login onto develop",
      "Merge feature/login into develop", "Rebase develop onto feature/login",
    ]);
    const reverse = it => it.reverse && it.action === "rebase";
    enter(menu, reverse);
    assert.equal(menu.view.list[menu.view.confirming].confirm, "Switch to develop, then rewrite develop onto feature/login");
    assert.ok(!menu.view.busy);
    menu.route.render(menu.view, menu.cx).on_key_down({ key: "up" }, menu.cx);
    assert.equal(menu.view.confirming, -1);
    assert.ok(!menu.view.busy);
  });

  test(`${name}: remote is one-way, checked-out local cannot auto switch even via keyboard`, () => {
    const remote = selected("origin/topic", "remote");
    remote.row.remote = "origin"; remote.row.branch = "topic";
    assert.deepEqual(integrations(show(remote)).map(it => it.label), [
      "Merge origin/topic into feature/login", "Rebase feature/login onto origin/topic",
    ]);
    const linked = selected("linked");
    linked.row.branch = "linked";
    const menu = show(linked);
    assert.deepEqual(integrations(menu).map(it => it.disabled), [false, false, true, true]);
    enter(menu, it => it.reverse);
    assert.equal(menu.view.confirming, -1);
    assert.ok(!menu.view.busy);
  });
}

test("closing a commit menu releases its scroll handle and the branch name field", () => {
  const menu = open(commit), { view, route } = menu;
  enter(menu, item => item.op === "branch");
  assert.ok(view.naming);
  route.close(view);
  assert.deepEqual(handles.map(handle => handle.released), [true, true]);
});

test("a hosting answer that arrives after the menu closed leaves its released handles alone", async () => {
  const { view, route, cx, late } = open(commit);
  checkBranch(view, commit, { provider: "github", host: "github.com", project: "team/app", remote: "origin", branch: "topic" }, cx, true);
  route.close(view);
  await late("reject", new Error("offline"));
  assert.equal(view.page, undefined);
  assert.equal(view.redraws, 0);
});

test("an answer that would keep the menu open does not redraw it once it is closed", async () => {
  const oid = "b".repeat(40), remoteOid = "c".repeat(40);
  const cases = [
    [{ deletable: [{ name: "topic" }] }, menu => enter(menu, item => item.op === "delete"),
      { code: 1, stdout: "", stderr: "error: the branch 'topic' is not fully merged" }],
    [{ tags: [{ name: "v1", oid, hash: commit.hash }], remote: "origin" }, menu => enter(menu, item => item.action === "delete-both"),
      { code: 0, stdout: `${remoteOid}\0${oid}\trefs/tags/v1\n`, stderr: "" }],
    [{}, menu => {
      enter(menu, item => item.op === "branch");
      menu.view.input.value = () => "topic";
      menu.view.input.submit({}, menu.cx);
    }, { code: 128, stdout: "", stderr: "fatal: a branch named 'topic' already exists" }],
  ];
  for (const [props, start, answer] of cases) {
    const menu = open({ ...commit, ...props }), { view, route } = menu;
    start(menu);
    route.close(view);
    const { redraws } = view;
    await menu.late("resolve", answer);
    assert.ok(view.confirming >= 0 || view.error);
    assert.equal(view.redraws, redraws);
  }
});

test("a tag message that arrives after its window closed does not redraw it", async () => {
  const { view, route, late } = open({ tagDetails: true, root: "/repo", on: null, row: { name: "v1", oid: "b".repeat(40) }, overlay: "o2" });
  route.close(view);
  await late("resolve", { code: 0, stdout: "object\n\nMessage\n", stderr: "" });
  assert.equal(view.redraws, 0);
});
