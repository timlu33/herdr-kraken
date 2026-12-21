import { exec } from "herdr";
import { gitRead } from "../git/client.js";

// The host runs commands on the repository's machine. Deny transports as well
// as lazy fetching, including on Git versions predating GIT_NO_LAZY_FETCH.
const LOCAL = `export GIT_NO_LAZY_FETCH=1 GIT_ALLOW_PROTOCOL='' GIT_TERMINAL_PROMPT=0 GIT_NO_REPLACE_OBJECTS=1
`;
const SNAPSHOT = `set -eu
git rev-parse --is-shallow-repository
git symbolic-ref -q HEAD || { test $? = 1; echo; }
git rev-parse --verify --quiet HEAD || { test $? = 1; echo; }
git for-each-ref --format='%(refname) %(objectname) %(objecttype) %(*objectname) %(*objecttype) %(upstream)' refs/heads/ refs/remotes/ refs/tags/`;

export function reader(ctx, cancelled) {
  const run = async (script, args, options) => {
    if (cancelled()) throw new Error("Search cancelled.");
    const result = await exec("bash", ["-c", LOCAL + script, "git-tree-search", ...args], options);
    if (cancelled()) throw new Error("Search cancelled.");
    return result;
  };
  return (args, allowed) => gitRead((command, argv, options) => args
    ? run('exec "$@"', [command, ...argv], options)
    : run(SNAPSHOT, [], options), ctx, args ?? [], { allowed, label: "History search" });
}

const HEX = /^[0-9a-f]{4,64}$/i;

// Resolve hex as object IDs, not as DWIM revision expressions. A matching ref
// must not rescue a nonexistent object or silently win over a short SHA.
async function resolveSha(git, value, optional = false) {
  if (!HEX.test(value)) throw new Error(`Invalid SHA: ${value}.`);
  const matches = (await git(["rev-parse", `--disambiguate=${value.toLowerCase()}`])).trim().split("\n");
  if (matches.length > 1) throw new Error(`Ambiguous SHA: ${value}. Use a longer SHA.`);
  const hash = matches[0];
  if (!hash && optional) return null;
  if (!hash || (await git(["cat-file", "-t", hash])).trim() !== "commit") {
    throw new Error(`Unknown commit SHA: ${value}.`);
  }
  return hash;
}

async function snapshot(git) {
  const [shallow, current, head, ...lines] = (await git()).split("\n");
  const refs = new Map();
  for (const line of lines) {
    if (!line) continue;
    const [name, oid, type, target, peeled, upstream] = line.split(" ");
    let hash = type === "commit" ? oid : peeled === "commit" ? target : null;
    if (peeled === "tag") hash = (await git(["rev-parse", "--verify", "--quiet", `${oid}^{commit}`], 1)).trim();
    refs.set(name, { name, hash, upstream });
  }
  const checkout = { name: current || "HEAD", hash: head, upstream: refs.get(current)?.upstream };
  function resolve(value) {
    if (value === "current" || value === "HEAD") return checkout;
    const names = value.startsWith("refs/") ? [value] : ["heads", "remotes", "tags"].map(kind => `refs/${kind}/${value}`);
    const found = names.map(name => refs.get(name)).filter(Boolean);
    if (found.length > 1) throw new Error(`Ambiguous ref: ${value}. Use a full ref such as ${found[0].name}.`);
    if (found.length && !found[0].hash) throw new Error(`${value} does not point to a commit.`);
    return found[0];
  }
  async function endpoint(value) {
    const ref = resolve(value);
    const oid = HEX.test(value) ? await resolveSha(git, value, !!ref) : null;
    if (ref && oid) throw new Error(`Ambiguous ref and SHA: ${value}. Use a full ref or SHA.`);
    if (!oid && !ref?.hash) throw new Error(`Unknown range endpoint: ${value}.`);
    return oid || ref.hash;
  }
  return { shallow: shallow === "true", refs, checkout, resolve, endpoint };
}

// In the common single-branch case Git can walk upstream..tip directly.
// Mixed is: alternatives and multiple upstreams need the union of each
// branch's own difference, not a subtraction of all upstreams at once.
async function unpublished(git, branches, refs, only, exclude) {
  const hashes = new Set();
  for (const branch of branches) {
    const upstream = refs.get(branch.upstream)?.hash;
    if (!upstream || !branch.hash) throw new Error(`No upstream for ${branch.name}. Select a local branch with a tracking ref.`);
    if (only && branches.length === 1) {
      exclude.add(upstream);
      return null;
    }
    for (let skip = 0; ; skip += 1024) {
      const list = await git(["rev-list", `--skip=${skip}`, "--max-count=1024", branch.hash, `^${upstream}`, "--"]);
      const ids = list.trimEnd().split("\n");
      for (const id of ids) if (id) hashes.add(id);
      if (ids.length < 1024) break;
    }
  }
  return hashes;
}

export async function searchScope(git, criteria) {
  const { shallow, refs, checkout, resolve, endpoint } = await snapshot(git);
  const include = [], exclude = new Set(), types = [], shas = new Map();
  let me, range, needsUpstream = false, firstParent = false;
  for (const { key, value, not } of criteria) {
    if (key === "branch") {
      const branch = resolve(value);
      if (!branch) throw new Error(`Unknown branch: ${value}.`);
      if (not) exclude.add(branch.hash);
      else include.push(branch);
    } else if (key === "range") {
      const [start, end] = value.split("..");
      exclude.add(await endpoint(start));
      range = await endpoint(end);
    } else if (key === "first-parent") firstParent = true;
    else if (key === "is") {
      if (!not) types.push(value);
      if (value === "unpublished") needsUpstream = true;
    } else if (key === "sha") shas.set(value, await resolveSha(git, value));
    else if (key === "author" && value.toLowerCase() === "me" && !me) {
      me = (await git(["config", "--get", "user.email"], 1)).trim().toLowerCase();
      if (!me) throw new Error("Set Git user.email to use author:me.");
    }
  }
  const stashes = types.includes("stash") ? (await git(["stash", "list", "--format=%H"])).split("\n").filter(Boolean) : [];
  let unpushed;
  if (needsUpstream) {
    if (!include.length) include.push(checkout);
    unpushed = await unpublished(git, include, refs, types.length > 0 && types.every(t => t === "unpublished"), exclude);
  }
  const tips = new Set();
  if (!types.length || types.some(type => type !== "stash")) {
    if (range) tips.add(range);
    else if (include.length) {
      for (const branch of include) if (branch.hash) tips.add(branch.hash);
    } else {
      if (checkout.hash) tips.add(checkout.hash);
      for (const ref of refs.values()) if (ref.hash) tips.add(ref.hash);
    }
  }
  const revisions = [...tips];
  if (tips.size) for (const hash of exclude) if (hash) revisions.push(`^${hash}`);
  return { shallow, revisions, stashes, firstParent, shas, unpushed, me };
}
