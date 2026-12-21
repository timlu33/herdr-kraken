import { gitResult } from "../git/client.js";
import { LITERAL_READ } from "../git/options.js";

// Run EREs on the repository machine, not in the UI's JavaScript regex engine.
// Remove the patch sign before testing anchors. Preserve patch line numbers so
// headers and context can be discarded while parsing the actual hunks.
const REGEX_PATCH = `set -eu -o pipefail
patterns=()
while [ "$1" = -e ]; do patterns+=(-e "$2"); shift 2; done
patch=$("$@")
printf '%s\\n\\0' "$patch"
sed 's/^[+-]//' <<< "$patch" | { grep -aEn "\${patterns[@]}" || test $? = 1; } | cut -d: -f1`;

export async function readPatch(exec, ctx, args, terms) {
  const options = { prefix: LITERAL_READ, timeout: 30000 };
  if (!terms?.some(t => t.key === "diff")) return gitResult(exec, ctx, args, options);
  const patterns = [];
  for (const term of terms) if (term.key === "diff") patterns.push("-e", term.value);
  const run = (cmd, argv, opts) => exec("bash", ["-c", REGEX_PATCH, "git-tree-patch", ...patterns, cmd, ...argv], opts);
  const result = await gitResult(run, ctx, args, options);
  if (result.code) return result;
  const end = result.stdout.indexOf("\0");
  if (end < 0) throw new Error("The diff was truncated before its matching lines could be read.");
  const hits = new Set();
  for (const number of result.stdout.slice(end + 1).split("\n")) if (number) hits.add(Number(number) - 1);
  return { ...result, stdout: result.stdout.slice(0, end), hits };
}
