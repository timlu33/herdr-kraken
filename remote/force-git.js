// Resolve and validate on the repository's machine. Only a fingerprint of the
// endpoint crosses exec: URLs can contain credentials, including in Git errors.
const FORCE = `
set -eu -o pipefail
exec 2>/dev/null
export GIT_TERMINAL_PROMPT=0 GIT_ASKPASS=false SSH_ASKPASS=false LC_ALL=C
git() { command git --no-replace-objects --no-optional-locks -c core.fsmonitor=false -c color.ui=never -c credential.interactive=false "$@"; }
branch=$1 upstream=$2
# Read HEAD, its object and its actual mapping together. The remote name and
# destination need not be inferable from the short tracking label.
info=$(git for-each-ref --format='%(HEAD)%(refname)%09%(objectname)%09%(upstream:short)%09%(upstream)%09%(upstream:remotename)%09%(upstream:remoteref)' -- "refs/heads/$branch")
[[ $info != *$'\\n'* ]] || exit 31
IFS=$'\\t' read -r current localSha short tracking remote target <<< "$info"
[[ $current = "*refs/heads/$branch" && $short = "$upstream" && $tracking = refs/remotes/* ]] || exit 31
[[ $remote != . && $target = refs/heads/* && $(git config --get-all "branch.$branch.merge") = "$target" ]] || exit 31
git check-ref-format "refs/remotes/$remote/branch"
git check-ref-format "$target"
remoteSha=$(git show-ref --verify --hash -- "$tracking")
# The tracking ref must describe the single repository we would overwrite.
# Keep a sentinel so command substitution doesn't hide trailing empty URLs.
fetch=$(git remote get-url --all -- "$remote" && printf .)
push=$(git remote get-url --push --all -- "$remote" && printf .)
url=\${fetch%$'\\n.'}
[[ $fetch = "$push" && -n $url && $url != *$'\\n'* && $url != *$'\\r'* ]] || exit 32
token=$(printf '%s\\0' "$PWD" "$branch" "$upstream" "$tracking" "$url" | git hash-object --stdin)
if [[ $3 = push ]]; then
  [[ $localSha = "$4" && $remoteSha = "$5" && $remote = "$6" && $target = "$7" && $token = "$8" ]] || exit 31
  # A fetch or a local commit after this check cannot change either object ID.
  if output=$(git -c "remote.$remote.mirror=false" -c push.pushOption= push --porcelain \\
      --no-follow-tags --recurse-submodules=no "--force-with-lease=$target:$remoteSha" \\
      -- "$remote" "$localSha:$target" 2>&1); then
    # Git can skip the lease check when the ref already equals the source.
    [[ $output != *$'\\n=\\t'* ]] || exit 31
    exit 0
  fi
  [[ $output != *'stale info'* && $output != *'remote ref updated since checkout'* ]] || exit 31
  exit 33
fi
counts=$(git rev-list --left-right --count "$remoteSha...$localSha" --)
printf '%s\\0' "$localSha" "$remoteSha" "$remote" "$target" "$token" "$counts"
if [[ $counts != 0$'\\t'* ]]; then
  git log --no-show-signature --no-notes --format=%h%x09%s -n "$4" "$localSha..$remoteSha" --
fi
`;

const SHOWN = 8;
const CHANGED = "The branch, upstream or remote changed. Fetch and review a new preview before force pushing.";
const FAILED = "Force push failed or could not be confirmed. Check Git access, fetch and review a new preview.";

async function run(exec, { root, on, branch, upstream }, args) {
  let result;
  try {
    result = await exec("bash", ["-c", FORCE, "git-tree-force", branch, upstream, ...args], { cwd: root, on, timeout: 180000 });
  } catch { throw new Error(args[0] === "push" ? FAILED : "Cannot read the force push preview. Check your Git configuration."); }
  if (result.code === 32) throw new Error("Force push requires one matching fetch and push URL. Check the upstream remote.");
  if (result.code === 33) throw new Error(FAILED);
  if (result.code !== 0) throw new Error(CHANGED);
  return result.stdout;
}

export async function previewForcePush(exec, ctx) {
  const raw = await run(exec, ctx, ["preview", String(SHOWN)]);
  const [localSha, remoteSha, remote, target, token, counts, log] = raw.split("\0");
  const [behind, ahead] = counts.split("\t").map(Number);
  if (!behind) return null;
  const lost = log.split("\n").filter(Boolean).map(line => {
    const tab = line.indexOf("\t");
    return { short: line.slice(0, tab), subject: line.slice(tab + 1) };
  });
  if (lost.length !== Math.min(behind, SHOWN)) throw new Error("Cannot read all commits in the force push preview.");
  return { localSha, remoteSha, remote, target, token, ahead, behind, lost };
}

export async function applyForcePush(exec, ctx, preview) {
  const { localSha, remoteSha, remote, target, token } = preview;
  await run(exec, ctx, ["push", localSha, remoteSha, remote, target, token]);
}
