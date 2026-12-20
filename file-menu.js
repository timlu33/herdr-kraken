import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { checking, closeOverlay, exec, notify, openOverlay, props, setShared, shared, theme } from "herdr";
import { openHistory } from "./history.js";
import { openRestore } from "./restore.js";

const OPEN = "git-tree.fileMenuOpen";
const absolute = (root, path) => `${root.endsWith("/") ? root : root + "/"}${path}`;
function name(path) {
  const end = path.endsWith("/") ? path.length - 1 : path.length;
  return path.slice(path.lastIndexOf("/", end - 1) + 1, end);
}

export function openFileMenu(c) {
  const items = [];
  const version = !c.untracked && (!c.work || !c.added || c.mayRename);
  const add = (action, label, separator = false) => items.push({ action, label, separator: separator && items.length > 0 });
  if (!c.untracked) {
    if (version) add("history", "File History");
    if (version && (c.work || !c.deleted)) add("blame", c.work ? `Blame ${c.hash.slice(0, 8)}` : "Blame");
    add("head", "Compare with HEAD");
    if (!c.work) add("work", "Compare with Working Tree");
  }
  if (!c.on && !(c.workMissing ?? c.deleted)) {
    add("edit", "Open in Editor", true);
    add("reveal", "Reveal in Finder");
  }
  add("absolute", "Copy File Path", true);
  add("relative", "Copy Relative Path");
  add("name", "Copy File Name");
  if (version && !c.conflict && (c.work || !c.deleted)) {
    add("restore", c.work ? `Restore ${c.hash.slice(0, 8)} version…` : "Restore this version…", true);
  }
  const height = items.reduce((h, item) => h + (item.separator ? 40 : 31), 34);
  openOverlay({ mod: "git-tree", kind: "popup", width: 282, height, props: { fileMenu: true, c, items } });
}

export function initFileMenu(v, cx) {
  const { c, items, overlay } = props();
  v.file = c; v.items = items; v.menuOverlay = overlay; v.at = 0;
  v.filename = name(c.path);
  v.handle = cx.focus_handle(); v.handle.focus();
  if (checking()) return;
  setShared(OPEN, { root: c.root, on: c.on ?? null, overlay });
  if (c.mayRename && !c.conflict) {
    v.detecting = true;
    cx.spawn(async cx => {
      try {
        const oldPath = await stagedSource(c);
        if (oldPath) v.file = { ...c, added: false, oldPath, historyPath: oldPath };
      } catch (e) {
        notify({ title: "Cannot check staged renames", body: String(e?.message ?? e), level: "error" });
      } finally {
        v.detecting = false;
        if (!enabled(v, items[v.at])) v.at = items.findIndex(item => enabled(v, item));
        cx.notify();
      }
    });
  }
}

// Staging and the WIP detail deliberately show independent A/D rows. Ask Git to
// pair them only for an added destination, without changing staging semantics.
async function stagedSource(c) {
  const result = await exec("git", ["--no-optional-locks", "-c", "core.fsmonitor=false", "diff", "--cached",
    "--no-ext-diff", "--no-textconv", "--find-renames", "--diff-filter=R", "--name-status", "-z", "--"],
    { cwd: c.root, on: c.on, timeout: 60000 });
  if (result.code !== 0) throw new Error(result.stderr.trim() || `git diff failed (exit ${result.code})`);
  const records = result.stdout.split("\0");
  for (let i = 0; i + 2 < records.length; i += 3) {
    if (records[i + 2] === c.path) return records[i + 1];
  }
}

function enabled(v, { action }) {
  if (["history", "blame", "restore"].includes(action)) return !v.file.work || !v.file.added;
  return action !== "head" || !v.detecting;
}

export function closeFileMenu(v) {
  if (v.menuOverlay != null && shared(OPEN)?.overlay === v.menuOverlay) setShared(OPEN, null);
}

function choose(v, item, cx) {
  if (v.busy || !enabled(v, item)) return;
  const c = v.file, { action, label } = item;
  if (action === "edit" || action === "reveal") {
    // Launch the macOS text editor, never execute a file via its default association.
    v.busy = item; cx.notify();
    cx.spawn(async () => {
      try {
        const path = absolute(c.root, c.workPath ?? c.path);
        const result = await exec("/usr/bin/open", [action === "edit" ? "-t" : "-R", path], { on: c.on ?? null, timeout: 10000 });
        if (result.code !== 0) throw new Error(result.stderr.trim() || `Cannot open ${path}`);
      } catch (e) {
        notify({ title: `${label} failed`, body: String(e?.message ?? e), level: "error" });
      } finally { closeOverlay(v.menuOverlay); }
    });
    return;
  }
  if (action === "restore") {
    const target = c.workPath ? { ...c, path: c.workPath } : c;
    openRestore(target, { hash: c.hash, path: c.historyPath ?? c.path, subject: c.subject });
  } else if (["history", "blame", "head", "work"].includes(action)) {
    // A comparison can start from an arbitrary pinned commit, not necessarily HEAD.
    const head = action === "head" && c.work && c.hash !== "HEAD";
    openHistory(head ? { ...c, hash: "HEAD", historyPath: c.headPath } : c, action);
  } else {
    cx.write_to_clipboard(action === "absolute" ? absolute(c.root, c.path) : action === "name" ? v.filename : c.path);
  }
  closeOverlay(v.menuOverlay);
}

export function renderFileMenu(v) {
  const t = theme(), { items } = v;
  const title = v.detecting ? "Checking staged rename…" : v.filename;
  return v_flex().id("git-tree-file-menu").track_focus(v.handle).w_full().p(5).bg(t.popover).text_size(12.8)
    .on_key_down((e, cx) => {
      if (e.key === "escape") closeOverlay(v.menuOverlay);
      else if (e.key === "enter") choose(v, items[v.at], cx);
      else if (e.key === "up" || e.key === "down") {
        const step = e.key === "up" ? -1 : 1;
        do { v.at = (v.at + items.length + step) % items.length; } while (!enabled(v, items[v.at]));
        cx.notify();
      } else return;
      cx.stop_propagation();
    })
    .child(div().flex_none().px(8).pt(3).pb(5).text_size(11).text_color(t.dim).truncate()
      .child(/[\r\n\t]/.test(title) ? JSON.stringify(title) : title))
    .children(items.map((item, i) => v_flex()
      .when(item.separator, el => el.child(div().mx(7).my(4).h(1).bg(t.border)))
      .child(h_flex().id(`file-menu-${item.action}`).h(31).flex_none().px(8).rounded(7).items_center()
        .text_color(v.busy || !enabled(v, item) ? t.dim : t.foreground).when(i === v.at, el => el.bg(t.selected))
        .when(enabled(v, item), el => el.hover(s => s.bg(t.hover)).on_click((_e, cx) => choose(v, item, cx)))
        .child(v.busy === item ? `${item.label}…` : item.label))));
}
