import { settings } from "herdr";
import { openSearch, nextHit, prevHit } from "./search.js";

// Keyboard: ↑/↓ (j/k) move, Home/End jump, Enter switches like a double-click,
// m opens the commit menu, / or ⌘F searches, n/N step through matches, Esc clears the selection.
export function onKey(v, e, cx) {
  const rows = v.rows, k = e.keystroke;
  if ((k === "/" || k === "cmd-f") && v.root) { openSearch(v, cx); cx.stop_propagation(); return; }
  if (!rows.length || v.drag) return;
  const at = rows.findIndex(r => r.hash === v.selected);
  const go = (i) => {
    i = Math.max(0, Math.min(rows.length - 1, i));
    v.pick(rows[i].hash, cx);
    v.listScroll.scroll_to_item(i);
  };
  const page = Math.max(1, Math.floor((v.listScroll.viewport_size().height || 300) / Math.ceil((settings().font_size ?? 13) * 1.8)) - 1);
  if (k === "n" && v.query) nextHit(v, 1, cx);
  else if (k === "shift-n" && v.query) prevHit(v, cx);
  else if (k === "down" || k === "j") go(at < 0 ? 0 : at + 1);
  else if (k === "up" || k === "k") go(at < 0 ? 0 : at - 1);
  else if (k === "pagedown") go(at + page);
  else if (k === "pageup") go(at - page);
  else if (k === "home") go(0);
  else if (k === "end") go(rows.length - 1);
  else if (k === "enter" && at >= 0) v.switchTo(rows[at], cx);
  else if ((k === "m" || k === "shift-f10") && at >= 0) v.menu(rows[at], null, cx);
  else if (k === "escape" && at >= 0) v.unselect(cx);
  else return;
  cx.stop_propagation();
}

export function onFileKey(v, e, cx) {
  const files = v.files ?? [], k = e.keystroke;
  if (!files.length) return;
  const go = (i) => {
    i = Math.max(0, Math.min(files.length - 1, i));
    v.selectedFile = i;
    v.filesScroll.scroll_to_item(i);
    cx.notify();
  };
  if (k === "down" || k === "j") go(v.selectedFile < 0 ? 0 : v.selectedFile + 1);
  else if (k === "up" || k === "k") go(v.selectedFile < 0 ? 0 : v.selectedFile - 1);
  else if (k === "home") go(0);
  else if (k === "end") go(files.length - 1);
  else if (k === "enter" && v.selectedFile >= 0 && files[v.selectedFile]) v.openDiff(files[v.selectedFile], v.selectedFile);
  else if (k === "escape") { v.focus.focus(); cx.notify(); }
  else return;
  cx.stop_propagation();
}
