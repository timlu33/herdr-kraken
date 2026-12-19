import { createRequest, duplicate } from "./create.js";
import { verifyPublished, pushSource } from "./prepare.js";
import { invalidateRequests } from "./cache.js";

// Serialize attempts for the same remote head, including two views of one repo.
const submitting = new Set();

export async function submitRequest(exec, ctx, form, reviewed, pushConfirmed) {
  const { target, base, baseProject, root, on } = ctx;
  if (!form.title.trim() || /[\r\n\0]/.test(form.title)) throw new Error("Enter a single-line title.");
  if (target.project === baseProject && target.branch === base) throw new Error("Choose a different target branch.");
  if (reviewed.needsPush && !pushConfirmed) throw new Error("Confirm the push before creating a request.");
  const key = JSON.stringify([target.provider, target.host, target.project, target.branch]);
  if (submitting.has(key)) throw new Error("Another request for this branch is being submitted.");
  submitting.add(key);
  try {
    // Never rely on the one-hour menu snapshot for a write. Re-read both refs
    // and the exact source/target pair after a push, too (push rules can open an MR).
    let existing = await duplicate(exec, ctx);
    if (!existing && reviewed.needsPush) {
      await pushSource(exec, ctx, reviewed);
      invalidateRequests(root, on, target.remote);
      existing = await duplicate(exec, ctx);
    }
    if (existing) {
      invalidateRequests(root, on, target.remote);
      return { ...existing, existing: true };
    }
    await verifyPublished(exec, ctx, reviewed);
    try { return await createRequest(exec, ctx, form); }
    finally { invalidateRequests(root, on, target.remote); }
  } finally { submitting.delete(key); }
}
