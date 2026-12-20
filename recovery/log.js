import { exec } from "herdr";

async function run({ root, on }, command, args) {
  const result = await exec(command, args, { cwd: root, on, timeout: 60000 });
  if (result.code !== 0) throw new Error(result.stderr.trim() || `Cannot read reflog (exit ${result.code}).`);
  return result.stdout;
}

export async function listLogs(ctx) {
  const refs = await run(ctx, "git", ["for-each-ref", "--sort=refname",
    "--format=%(if)%(symref)%(then)%(else)%(refname)%(end)", "refs/heads/"]);
  return refs.split("\n").filter(Boolean);
}

// Only the files backend exposes both sides of each update. Git's reflog walk
// has the new ID only; the adjacent entry need not be its predecessor.
const READ = `set -eu -o pipefail
export GIT_NO_LAZY_FETCH=1 GIT_TERMINAL_PROMPT=0
if [[ $1 != HEAD ]]; then
  git check-ref-format "$1" || { echo 'Invalid branch ref.' >&2; exit 1; }
fi
format=$(git rev-parse --show-ref-format)
# Older Git echoes the unrecognized flag and supports only files.
if [[ $format = files || $format = --show-ref-format ]]; then
  if [[ $1 = HEAD ]]; then dir=$(git rev-parse --git-dir)
  else dir=$(git rev-parse --git-common-dir); fi
  path=logs/$1
  while :; do
    if [[ -L $dir/$path ]]; then echo 'Cannot read a symlinked reflog.' >&2; exit 1; fi
    [[ $path = */* ]] || break
    path=\${path%/*}
  done
  log=$dir/logs/$1
  if [[ -f $log ]]; then tail -n "$2" < "$log"; fi
else
  git reflog exists "$1" || { test $? = 1; exit; }
  printf '\\0'
  git --no-replace-objects log -g --date=unix --no-show-signature --no-notes --no-color --no-patch \
    --format='%H%x00%gD%x00%gn <%ge>%x00%gs%x00%s%x00%B' --encoding=UTF-8 -z -n "$2" "$1" --
fi`;

// A recorded ID may no longer exist. Keep that row, but ask log for messages
// only for commits still present, without walking any of their parents.
const MESSAGES = `set -eu -o pipefail
export GIT_NO_LAZY_FETCH=1 GIT_TERMINAL_PROMPT=0
ids=$(git --no-replace-objects cat-file --batch-check='%(objectname) %(objecttype)' <<< "$1" | awk '$2 == "commit" {print $1}')
if [[ -n $ids ]]; then
  git --no-replace-objects log --no-walk=unsorted --no-show-signature --no-notes --no-color --no-patch \
    --format='%H%x00%s%x00%B' --encoding=UTF-8 -z --stdin <<< "$ids"
fi`;

async function messages(ctx, rows) {
  const commits = new Map();
  for (const row of rows) if (row.after) commits.set(row.after, null);
  const ids = [...commits.keys()];
  for (let i = 0; i < ids.length; i += 1024) {
    const output = await run(ctx, "bash", ["-c", MESSAGES, "git-tree-messages", ids.slice(i, i + 1024).join("\n")]);
    const fields = output.split("\0");
    for (let j = 0; j + 2 < fields.length; j += 3) {
      commits.set(fields[j], { subject: fields[j + 1], body: fields[j + 2] });
    }
  }
  for (const row of rows) Object.assign(row, commits.get(row.after));
}

function walkedLog(output, limit) {
  const fields = output.split("\0"), rows = [];
  for (let i = 1; i + 5 < fields.length; i += 6) {
    if (rows.length === limit) return { rows, more: true };
    const time = Number(/@\{(\d+)\}$/.exec(fields[i + 1])[1]);
    rows.push({ before: null, after: fields[i], time, actor: fields[i + 2], message: fields[i + 3],
      subject: fields[i + 4], body: fields[i + 5] });
  }
  return { rows, more: false };
}

const ENTRY = /^([0-9a-f]{40}|[0-9a-f]{64}) ([0-9a-f]{40}|[0-9a-f]{64}) (.*? <[^>]*>) (\d+) [+-]\d{4}(?:\t(.*))?$/;

export async function readLog(ctx, ref, limit) {
  if (ref !== "HEAD" && (typeof ref !== "string" || !ref.startsWith("refs/heads/") || ref.includes("\0"))) {
    throw new Error("Invalid branch ref.");
  }
  if (!Number.isSafeInteger(limit) || limit < 0) throw new Error("Invalid reflog limit.");
  const output = await run(ctx, "bash", ["-c", READ, "git-tree-reflog", ref, String(limit + 1)]);
  if (output.startsWith("\0")) return walkedLog(output, limit);
  const lines = output.split("\n"), rows = [];
  let more = false;
  for (let i = lines.length - 1; i >= 0; i--) {
    const entry = ENTRY.exec(lines[i]);
    if (!entry || entry[1].length !== entry[2].length) continue;
    if (rows.length === limit) { more = true; break; }
    const [, old, next, actor, time, message = ""] = entry;
    rows.push({ before: /^0+$/.test(old) ? null : old, after: /^0+$/.test(next) ? null : next,
      time: Number(time), actor, message, subject: "", body: "" });
  }
  await messages(ctx, rows);
  return { rows, more };
}
