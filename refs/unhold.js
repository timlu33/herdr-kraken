import { isHold } from "./hold.js";
import { changeTag, readTags, remoteTags } from "./tag-git.js";

// The graph knows only the local object. A manager row can also have a
// previously reviewed remote object (including a known absence).
export async function previewUnhold(ctx, selected) {
  const { name } = selected;
  if (!isHold(name)) throw new Error("Select a Hold tag.");
  const local = await readTags(ctx);
  const oid = local.rows.find(r => r.name === name)?.oid ?? null;
  const snapshot = local.remotes.includes("origin") ? await remoteTags(ctx, "origin", true) : null;
  const remoteOid = snapshot?.rows.find(r => r.name === name)?.remoteOid ?? null;
  const endpoint = snapshot?.endpoint ?? null;
  const reviewedRemote = selected.scope || selected.endpoint;
  if ((!oid && !remoteOid) || oid !== selected.oid ||
      (reviewedRemote && (endpoint !== selected.endpoint || remoteOid !== selected.remoteOid))) {
    throw new Error("Hold changed. Refresh Holds and review both sides again.");
  }
  if (oid && remoteOid && oid !== remoteOid) throw new Error("Hold differs on origin. Review both tag objects before deleting.");
  const scope = !oid ? "origin only" : remoteOid ? "local + origin" : "local only";
  return { name, oid, remoteOid, endpoint, scope };
}

export async function unhold(ctx, preview) {
  await previewUnhold(ctx, preview);
  const action = !preview.oid ? "delete-remote" : preview.remoteOid ? "delete-both" : "delete-local";
  await changeTag(ctx, action, preview, "origin");
}
