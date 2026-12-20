import { exec } from "herdr";

const LOCAL = "refs/heads/", REMOTE = "refs/remotes/";
const FORMAT = ["refname", "symref", "objectname", "subject", "authorname", "committerdate:unix",
  "upstream", "upstream:track,nobracket", "worktreepath"].map(atom => `%(${atom})`).join("%00");

// One round trip to the repository machine. Git localizes the tracking text;
// keep it in the C locale. NUL boundaries preserve even multiline worktree paths.
const SNAPSHOT = `set -e
export LC_ALL=C
git rev-parse --path-format=absolute --git-common-dir
printf '\\0'
git symbolic-ref -q HEAD || test $? = 1
printf '\\0'
git remote
printf '\\0'
git for-each-ref --format="$1%00" refs/heads/ refs/remotes/`;

async function run({ root, on }, command, args) {
  const result = await exec(command, args, { cwd: root, on, timeout: 60000 });
  if (result.code !== 0) throw new Error(result.stderr.trim() || `${command} failed (exit ${result.code})`);
  return result.stdout;
}

// A remote and a branch can both contain slashes. Prefer the longest configured
// prefix, retaining orphaned remote-tracking refs even after config removal.
function remoteOf(name, configured) {
  for (let i = name.lastIndexOf("/"); i > 0; i = name.lastIndexOf("/", i - 1)) {
    const prefix = name.slice(0, i);
    if (configured.has(prefix)) return prefix;
  }
  return name.split("/", 1)[0];
}

export async function readBranches(ctx, base) {
  const fields = (await run(ctx, "bash", ["-c", SNAPSHOT, "git-tree-branches", FORMAT])).split("\0");
  const common = fields[0].replace(/\n$/, ""), head = fields[1].trim();
  const current = head.startsWith(LOCAL) ? head.slice(LOCAL.length) : null;
  const remotes = fields[2].split("\n").filter(Boolean), configured = new Set(remotes);
  const rows = [], byRef = new Map(), defaults = new Map();
  for (let i = 3; i < fields.length - 1;) {
    const ref = fields[i++].trim(), target = fields[i++], hash = fields[i++];
    const subject = fields[i++], author = fields[i++], time = Number(fields[i++]);
    const upstream = fields[i++] || null, track = fields[i++], worktree = fields[i++] || null;
    const local = ref.startsWith(LOCAL), name = ref.slice(local ? LOCAL.length : REMOTE.length);
    const remote = local ? null : remoteOf(name, configured);
    const branch = local ? name : name.slice(remote.length + 1);
    if (target) {
      if (remote && branch === "HEAD") defaults.set(remote, target);
      continue;
    }
    const ahead = Number(/ahead (\d+)/.exec(track)?.[1] || 0);
    const behind = Number(/behind (\d+)/.exec(track)?.[1] || 0);
    const row = { ref, name, remote, branch, hash, subject, author, time, upstream, ahead, behind,
      gone: track === "gone", merged: false, worktree, isDefault: false };
    rows.push(row);
    byRef.set(ref, row);
  }

  let preferred;
  for (const [remote, ref] of defaults) {
    const row = byRef.get(ref);
    if (!row) continue;
    row.isDefault = true;
    const local = byRef.get(LOCAL + row.branch);
    if (local) local.isDefault = true;
    if (!preferred || remote === "origin") preferred = row;
  }
  if (!preferred) {
    preferred = byRef.get(LOCAL + "main") || byRef.get(LOCAL + "master");
    if (preferred) preferred.isDefault = true;
  }
  if (typeof base === "function") base = base(common);
  const selected = byRef.get(base) || preferred || byRef.get(head) || rows[0];
  if (selected) {
    const output = await run(ctx, "git", ["for-each-ref", `--merged=${selected.hash}`,
      "--format=%(objectname)", LOCAL, REMOTE]);
    const merged = new Set(output.split("\n"));
    for (const row of rows) row.merged = merged.has(row.hash);
  }
  return { rows, current, base: selected?.ref ?? null, common, remotes };
}
