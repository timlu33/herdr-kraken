import { div, image } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { appHome, exec } from "herdr";
import { Buffer } from "buffer";
import { mkdir, unlink, writeFile } from "fs/promises";

// A missing side (exit 3) is normal for additions, deletions and root commits.
// Pin the blob before measuring it: HEAD or the index can change during a load.
const READ_IMAGE = `
set -e -o pipefail
path=$1
source=$2
if [ "$3" = exact ]; then export GIT_NO_REPLACE_OBJECTS=1; fi
if [ "$source" = worktree ]; then
  rest=$path
  prefix=
  while :; do
    prefix=$prefix\${rest%%/*}
    [ ! -L "$prefix" ] || { echo "Cannot preview a symbolic link" >&2; exit 1; }
    [[ "$rest" = */* ]] || break
    rest=\${rest#*/}
    prefix=$prefix/
  done
  [ -f "$path" ] || exit 3
  exec 4< "$path"
  size=$(wc -c < "$path")
else
  oid=$(git rev-parse --verify --quiet --end-of-options "$source:$path") || exit 3
  [ "$(git cat-file -t "$oid")" = blob ] || exit 3
  size=$(git cat-file -s "$oid")
fi
[ "$size" -le 10485760 ] || { echo "Image preview is limited to 10 MiB" >&2; exit 1; }
printf '%d\\n' "$size"
if [ "$source" = worktree ]; then
  head -c 10485761 <&4 | base64
else
  git cat-file blob "$oid" | base64
fi
`;

function sources(p, cur, snapshot) {
  if (snapshot) {
    // File history asks for one exact version, not its parent.
    if (!("from" in snapshot)) return [["", snapshot.to]];
    const sides = [];
    if (cur.status !== "A") sides.push(["Before", snapshot.from ?? "worktree"]);
    if (cur.status !== "D") sides.push(["After", snapshot.to ?? "worktree"]);
    return sides;
  }
  if (!p.work) return [["Before", `${p.hash}^1`], ["After", p.hash]];
  if (cur.untracked) return [["After", "worktree"]];
  const before = cur.scope === "unstaged" ? ":0" : "HEAD";
  const after = cur.scope === "staged" ? ":0" : "worktree";
  return [["Before", before], ["After", after]];
}

const DIR = "data/git-tree-preview";
const remove = path => unlink(`${appHome()}/${path}`);

export function removePreviews(v) {
  const pending = Array.from(v.imagePaths, remove);
  v.imagePaths.clear();
  return Promise.all(pending);
}

export async function loadImages(v, p, cur, snapshot, id, path) {
  const images = [], notes = [];
  let published = false;
  // Keep each load's files private until both sides are ready. A superseded load
  // must clean up only its own files, never those of the current selection.
  try {
    for (const [label, source] of sources(p, cur, snapshot)) {
      if (v.loadId !== id) return;
      const name = label === "Before" ? cur.oldPath ?? path : path;
      if (name.startsWith("/") || name.split("/").includes("..")) throw new Error("Invalid image path");
      const r = await exec("bash", ["-c", READ_IMAGE, "git-tree-image", name, source, snapshot?.exact ? "exact" : ""],
        { cwd: p.root, on: p.on, timeout: 30000 });
      if (v.loadId !== id) return;
      if (r.code === 3) continue;
      if (r.code !== 0) {
        notes.push((label ? `${label}: ` : "") + (r.stderr.trim() || "Cannot read this image"));
        continue;
      }
      const end = r.stdout.indexOf("\n");
      const data = Buffer.from(r.stdout.slice(end + 1).replace(/\s/g, ""), "base64");
      if (!data.length || data.length !== Number(r.stdout.slice(0, end))) {
        notes.push(label ? `${label}: Cannot read this image` : "Cannot read this image");
        continue;
      }
      // Native image() resolves paths relative to the app home, even for remote repositories.
      if (!images.length) await mkdir(`${appHome()}/${DIR}`, { recursive: true });
      if (v.loadId !== id) return;
      const ext = /\.(png|jpe?g|gif|webp|bmp|ico|tiff?|svg)$/i.exec(name)?.[1] ?? path.slice(path.lastIndexOf(".") + 1);
      const preview = `${DIR}/${v.imageKey}-${id}-${images.length}.${ext.toLowerCase()}`;
      await writeFile(`${appHome()}/${preview}`, data);
      images.push({ label, path: preview });
    }
    if (v.loadId !== id) return;
    for (const item of images) v.imagePaths.add(item.path);
    v.images = images;
    v.note = notes.join(" · ") || (images.length ? null : "Cannot read this image");
    v.imagePath = images[0]?.path ?? null;
    published = true;
  } finally {
    if (!published) await Promise.all(images.map(item => remove(item.path)));
  }
}

export function renderImages(v, t) {
  const width = v.imageWidth, height = v.imageHeight;
  const box = h_flex().p(12).gap(12).overflow_hidden();
  const column = v.images.length === 2 ? Math.max(1, Math.floor((width - 12) / 2)) : width;
  if (!v.images[0].label) return box.child(image(v.imagePath).w(width).h(height).flex_none());
  return box.children(v.images.map(({ label, path }) => v_flex().w(column).h(height).flex_none().items_center()
    .child(div().h(24).flex_none().text_color(t.muted).child(label))
    .child(image(path).w(column).h(Math.max(1, height - 24)).flex_none())));
}
