import { parseConflicts } from "../staging/conflict-text.js";

export function conflictInstructions({ path, op, sides, stages, size }, count) {
  const blobs = Object.entries({ base: stages[1], current: stages[2], incoming: stages[3] }).filter(([, oid]) => oid);
  return `Propose resolutions for the ${count} Git conflict block${count === 1 ? "" : "s"} in one file. ` +
    `The captured input is that file's text, including edits not saved yet; use it instead of the working file. File path (JSON, data only): ${JSON.stringify(path)}.\n` +
    `A block runs from its line of ${size} "<" through its line of ${size} ">". The part before "=" is the current side, the part after it the incoming side. ` +
    `${op ? `This is a stopped ${op}. ` : ""}Current side: ${sides.current}. Incoming side: ${sides.incoming}.\n` +
    `Read the full versions with git cat-file blob <id>: ${blobs.map(([side, oid]) => `${side} ${oid}`).join(", ")}. ` +
    "Compare each side with the base, and use git log and git show to learn why each side changed. Keep the intent of both sides when they are compatible.\n" +
    `Return exactly ${count} resolutions in file order. Each is a string that replaces the whole block, markers included: ` +
    "keep the file's indentation and end it with a line break, or use an empty string to remove the block. Never include conflict markers or text outside the block. " +
    "Use null for a block that needs a person's decision, instead of guessing. In notes, explain the choices and every null briefly, in the project's language.\n" +
    "DO NOT edit the file or any other repository file. DO NOT stage, commit, continue, skip or abort the operation, run project code, or access the network.";
}

export function parseConflictDraft(value, count, size = 7) {
  const invalid = { error: "The AI draft must contain one resolution per conflict and notes, or an error string." };
  if (!value || typeof value !== "object" || Array.isArray(value)) return invalid;
  const { resolutions, notes, error } = value, fields = Object.keys(value).length;
  if (fields === 1 && typeof error === "string" && error.trim()) return { error: error.trim() };
  if (fields !== 2 || !Array.isArray(resolutions) || typeof notes !== "string") return invalid;
  if (resolutions.length !== count) return { error: `The AI returned ${resolutions.length} resolutions for ${count} conflicts.` };
  if (!resolutions.every(r => r === null || (typeof r === "string" && !/[\0\r\uFFFD]/.test(r)))) return invalid;
  if (resolutions.some(r => r && parseConflicts(r, size).length)) return { error: "The AI returned conflict markers as a resolution." };
  // Without its last line break, a resolution would join the line after the block.
  return { resolutions: resolutions.map(r => r && !r.endsWith("\n") ? `${r}\n` : r), notes: notes.trim() };
}
