import { openComparison } from "../compare/compare.js";
import { openDiff } from "../diff/diff.js";
import { stashSnapshot } from "./stash-git.js";
import { snapshots } from "./list.js";
const short = oid => oid.slice(0, 8);

export function openStashDiff(ctx, row, kind, files, index) {
  const snapshot = stashSnapshot(row, kind);
  const from = snapshot.from ? short(snapshot.from) : "Empty";
  const title = `${row.slot} · ${snapshots[kind].label} · ${from} → ${short(snapshot.to)}`;
  openDiff(ctx.root, ctx.on, { hash: snapshot.to, short: title, subject: row.message }, files[index], files, index,
    { syncGraph: false, snapshot });
}

function revision(row, kind) {
  const { to } = stashSnapshot(row, kind);
  return { ref: to, label: `${row.slot} · ${snapshots[kind].source} · ${short(to)}`, exact: true, sparse: kind === "extra" };
}

export function openStashCompare(ctx, row, kind, target) {
  const left = revision(row, kind);
  let right;
  if (target === "work") right = { ref: null, label: "Working Tree · live" };
  else if (target === "head" || target === "branch") {
    if (!ctx.head && target === "head") throw new Error("This working tree has no HEAD commit.");
    right = ctx.head ? { ref: ctx.head, label: `HEAD · ${short(ctx.head)}` } : { ref: "HEAD", label: "HEAD" };
  } else right = revision(target, kind);
  openComparison(ctx.root, ctx.on, left, right, target === "branch");
}
