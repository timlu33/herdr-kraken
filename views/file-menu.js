import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { checking, closeOverlay, exec, notify, openOverlay, props, setShared, shared, theme } from "herdr";
import { openHistory } from "../history/history.js";
import { openAdvanced } from "../search/open.js";
import { openRestore } from "../history/restore.js";
import { applyResolve, previewResolve } from "../staging/resolve-git.js";
import { openConflict } from "../staging/conflict.js";

const OPEN = "git-tree.fileMenuOpen";
const RESOLVE_OPEN = "git-tree.resolveOpen";
export const absolute = (root, path) => `${root.endsWith("/") ? root : root + "/"}${path}`;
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
    add("search", "Search in History");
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
  if (c.work && c.conflict) {
    add("conflict", "Resolve Conflicts…", true);
    add("resolve", "Mark as Resolved…");
  }
  if (version && !c.conflict && (c.work || !c.deleted)) {
    add("restore", c.work ? `Restore ${c.hash.slice(0, 8)} version…` : "Restore this version…", true);
  }
  const height = items.reduce((h, item) => h + (item.separator ? 40 : 31), 34);
  openOverlay({ mod: "git-tree", kind: "popup", width: 282, height, props: { fileMenu: true, c, items } });
}

export function openResolve({ root, on, path }, target = path) {
  openOverlay({ mod: "git-tree", kind: "window", key: "git-tree-resolve", width: 560, height: 240,
    props: { fileMenu: true, resolve: true, c: { root, on, path: target } } });
}

export function initFileMenu(v, cx) {
  const { c, items, overlay, resolve } = props();
  v.openKey = resolve ? RESOLVE_OPEN : OPEN;
  v.file = c; v.items = items; v.menuOverlay = overlay; v.at = 0;
  v.filename = name(c.path);
  v.handle = cx.focus_handle(); v.handle.focus();
  if (checking()) return;
  setShared(v.openKey, { root: c.root, on: c.on ?? null, overlay });
  if (resolve) {
    cx.spawn(async cx => {
      try { v.preview = await previewResolve(exec, c); }
      catch (e) { v.error = e.message ?? String(e); }
      if (!v.closed) cx.notify();
    });
    return;
  }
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
  v.closed = true;
  if (v.menuOverlay != null && shared(v.openKey)?.overlay === v.menuOverlay) setShared(v.openKey, null);
}

// Launch the macOS text editor, never execute a file via its default association.
export async function openLocalFile(c, label, reveal = false) {
  try {
    const path = absolute(c.root, c.workPath ?? c.path);
    const result = await exec("/usr/bin/open", [reveal ? "-R" : "-t", path], { on: null, timeout: 10000 });
    if (result.code !== 0) throw new Error(result.stderr.trim() || `Cannot open ${path}`);
  } catch (e) {
    notify({ title: `${label} failed`, body: String(e?.message ?? e), level: "error" });
  }
}

function choose(v, item, cx) {
  if (v.busy || !enabled(v, item)) return;
  const c = v.file, { action, label } = item;
  if (action === "edit" || action === "reveal") {
    v.busy = item; cx.notify();
    cx.spawn(async () => {
      await openLocalFile(c, label, action === "reveal");
      closeOverlay(v.menuOverlay);
    });
    return;
  }
  if (action === "search") {
    openAdvanced(c, c.path);
  } else if (action === "conflict") {
    openConflict(c, c.path, c.agent);
  } else if (action === "resolve") {
    openResolve(c);
  } else if (action === "restore") {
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

function resolve(v, preview, confirmMarkers, cx) {
  if (v.closed || v.busy || v.preview !== preview || v.confirmMarkers !== confirmMarkers) return;
  if (preview.markers && !confirmMarkers) { v.confirmMarkers = true; cx.notify(); return; }
  const c = v.file;
  v.busy = true; cx.notify();
  cx.spawn(async cx => {
    try {
      await applyResolve(exec, c, preview, confirmMarkers);
    } catch (e) {
      v.busy = false; v.preview = null; v.error = e.message ?? String(e);
      if (!v.closed) cx.notify();
      return;
    }
    setShared("git-tree.workChanged", { root: c.root, on: c.on ?? null, seq: Date.now() });
    notify({ title: preview.deleted ? "Deletion marked as resolved" : "File marked as resolved", body: c.path, level: "success" });
    if (!v.closed) closeOverlay(v.menuOverlay);
  });
}

function renderResolve(v) {
  const t = theme(), { root, path } = v.file, { preview, confirmMarkers } = v;
  const cancel = () => { if (!v.busy) closeOverlay(v.menuOverlay); };
  const button = (id, label, color, action) => div().id(`gt-resolve-${id}`).flex_none().px(10).py(6).rounded(6)
    .border_1().border_color(t.border).text_color(v.busy ? t.dim : color)
    .when(!v.busy, el => el.cursor_pointer().hover(s => s.bg(t.hover)).on_click((_e, cx) => action(cx))).child(label);
  return v_flex().id("git-tree-resolve").size_full().bg(t.background).text_color(t.foreground).text_size(12)
    .track_focus(v.handle).on_key_down((e, cx) => {
      if (e.key === "escape") { cancel(); cx.stop_propagation(); }
    })
    .child(h_flex().h(42).flex_none().items_center().gap(12).px(14).bg(t.chrome)
      .child(div().font_semibold().text_size(14).child("Mark as Resolved"))
      .child(div().flex_1().min_w(0).truncate().text_color(t.muted).child(root)))
    .child(v_flex().flex_1().min_h(0).gap(8).p(14).on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .child(div().font_semibold().truncate().child(/[\r\n\t]/.test(path) ? JSON.stringify(path) : path))
      .when(!preview, el => el.child(div().text_color(v.error ? t.ansi1 : t.muted).child(v.error || "Checking conflict and working file…")))
      .when(Boolean(preview), el => el.child(div().child(preview.deleted
        ? "The file is missing. Stage its deletion as the resolution?"
        : "Stage the entire working file as the resolution?"))
        .child(div().text_color(t.muted).child("Only this path will be staged. No commit or merge continuation."))
        .when(preview.markers, row => row.child(div().text_color(confirmMarkers ? t.ansi1 : t.ansi3)
          .child(confirmMarkers ? "Conflict markers may remain. Are you sure you want to stage them?"
            : "Possible conflict markers found. An additional confirmation is required.")))))
    .child(h_flex().h(52).flex_none().items_center().gap(8).px(14).border_t(1).border_color(t.border)
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .when(Boolean(preview && confirmMarkers), el => el.child(button("markers", v.busy ? "Staging…" : "Stage with Markers",
        t.ansi1, cx => resolve(v, preview, confirmMarkers, cx))))
      .child(div().flex_1())
      .child(button("cancel", v.error ? "Close" : "Cancel", t.foreground, cancel))
      .when(Boolean(preview && !confirmMarkers), el => el.child(button("confirm",
        v.busy ? "Staging…" : preview.deleted ? "Confirm Deletion" : "Mark as Resolved", t.ansi3,
        cx => resolve(v, preview, confirmMarkers, cx)))));
}

export function renderFileMenu(v) {
  if (v.openKey === RESOLVE_OPEN) return renderResolve(v);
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
