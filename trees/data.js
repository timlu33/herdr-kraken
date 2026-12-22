import { exec } from "herdr";

async function run({ root, on }, script, ...args) {
  const result = await exec("bash", ["-c", `set -eu
export LC_ALL=C GIT_NO_LAZY_FETCH=1 GIT_ALLOW_PROTOCOL= GIT_TERMINAL_PROMPT=0
${script}`, "git-tree-worktrees", ...args], { cwd: root, on, timeout: 60000 });
  if (result.code !== 0) throw new Error(result.stderr.trim() || `Cannot read worktree (exit ${result.code}).`);
  return result.stdout;
}

const LIST = `if [[ $(git rev-parse --is-bare-repository) = true ]]; then
  git rev-parse --absolute-git-dir
else
  git rev-parse --show-toplevel
fi
printf '\\0'
git worktree list --porcelain -z`;

// Read only the listed tips, including detached commits outside the graph.
// The second part is separate: several branches can point at the same commit.
const TIPS = `count=$1; shift
git log --no-walk=unsorted --ignore-missing --no-show-signature --no-notes -z \\
  --format='%H%x00%ct%x00%s%x00%B' "\${@:1:count}" --
printf '\\0'
shift "$count"
if (( $# )); then
  git for-each-ref --format='%(refname)%00%(upstream:short)%00%(upstream:track,nobracket)%00' -- "$@"
fi`;

export async function listTrees(ctx) {
  const output = await run(ctx, LIST), end = output.indexOf("\0");
  const current = output.slice(0, end - 1); // Remove only rev-parse's final LF.
  const rows = [], heads = new Set(), refs = new Set();
  for (const record of output.slice(end + 1).split("\0\0")) {
    if (!record) continue;
    const fields = Object.create(null);
    for (const field of record.split("\0")) {
      const space = field.indexOf(" ");
      if (space < 0) fields[field] = "";
      else fields[field.slice(0, space)] = field.slice(space + 1);
    }
    const path = fields.worktree, ref = fields.branch || null;
    const head = fields.HEAD && !/^0+$/.test(fields.HEAD) ? fields.HEAD : null;
    rows.push({ path, head, ref, branch: ref?.replace(/^refs\/heads\//, "") ?? null,
      main: !rows.length, current: path === current, bare: "bare" in fields, detached: "detached" in fields,
      locked: "locked" in fields, lockReason: fields.locked || "", prunable: "prunable" in fields, pruneReason: fields.prunable || "",
      subject: "", body: "", time: 0, upstream: null, gone: false, ahead: 0, behind: 0, status: null, error: null });
    if (head) {
      heads.add(head);
      if (ref) refs.add(ref);
    }
  }
  if (!heads.size) return rows;
  const fields = (await run(ctx, TIPS, String(heads.size), ...heads, ...refs)).split("\0");
  const commits = new Map(), branches = new Map();
  let i = 0;
  while (fields[i]) {
    const hash = fields[i++], time = Number(fields[i++]), subject = fields[i++], body = fields[i++].trimEnd();
    commits.set(hash, { time, subject, body });
  }
  for (i++; i < fields.length - 1;) {
    const ref = fields[i++].trim(), upstream = fields[i++] || null, track = fields[i++];
    branches.set(ref, { upstream, gone: track === "gone", ahead: Number(/ahead (\d+)/.exec(track)?.[1] || 0),
      behind: Number(/behind (\d+)/.exec(track)?.[1] || 0) });
  }
  for (const row of rows) Object.assign(row, commits.get(row.head), branches.get(row.ref));
  return rows;
}

// A missing checkout may now be a plain subdirectory of another worktree,
// or an unrelated clone. Also check the linked admin directory's backlink:
// a copied .git file can otherwise look like a checkout of this repository.
const STATUS = `common=$(git rev-parse --path-format=absolute --git-common-dir && printf .)
cd -P -- "$1"
fail() { echo 'This path is no longer a worktree of this repository.' >&2; exit 1; }
[[ $PWD = "$1" && -e .git ]] || fail
top=$(git rev-parse --show-toplevel && printf .)
actual=$(git rev-parse --path-format=absolute --git-common-dir && printf .)
[[ $top = "$1"$'\\n.' && $actual = "$common" ]] || fail
g=$(git rev-parse --absolute-git-dir)
if [[ $2 = linked ]]; then
  [[ -f $g/gitdir ]] || fail
  back=$(<"$g/gitdir")
  [[ $back = /* ]] || back=$g/$back
  [[ $back -ef .git ]] || fail
else
  [[ $g$'\\n.' = "$common" ]] || fail
fi
op=
if [[ -d $g/rebase-merge || -d $g/rebase-apply ]]; then op=rebase
elif [[ -f $g/MERGE_HEAD ]]; then op=merge
elif [[ -f $g/CHERRY_PICK_HEAD ]]; then op=cherry-pick
elif [[ -f $g/REVERT_HEAD ]]; then op=revert
elif [[ -f $g/sequencer/todo ]]; then
  read -r verb rest < "$g/sequencer/todo"
  if [[ $verb = pick ]]; then op=cherry-pick; elif [[ $verb = revert ]]; then op=revert; fi
fi
printf '%s\\0' "$op"
git --no-optional-locks -c core.fsmonitor=false status --porcelain=v2 -z --no-renames --untracked-files=all --ignore-submodules=none`;

export async function treeStatus(ctx, row) {
  if (row.bare || row.prunable) throw new Error(row.pruneReason || "No working directory available.");
  const records = (await run(ctx, STATUS, row.path, row.main ? "main" : "linked")).split("\0");
  const counts = { added: 0, modified: 0, deleted: 0, conflicts: 0, staged: 0, unstaged: 0,
    dirty: records.length > 2, operation: records[0] || null };
  for (let i = 1; i < records.length - 1; i++) {
    const record = records[i];
    // As in the staging window, unmerged and untracked files are unstaged.
    if (record[0] === "u" || record[0] === "?") {
      if (record[0] === "u") counts.conflicts++;
      else counts.added++;
      counts.unstaged++;
      continue;
    }
    const x = record[2], y = record[3];
    if (x !== ".") counts.staged++;
    if (y !== ".") counts.unstaged++;
    if (x === "A" || y === "A") counts.added++;
    else if (x === "D" || y === "D") counts.deleted++;
    else counts.modified++;
  }
  return counts;
}
