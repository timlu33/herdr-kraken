import { agents, focused, panes, spaces, hc, run } from "herdr";

// Resolve before opening a popup, while focus still belongs to the main AI pane.
export function repoAgent(root, on, { requireRepo = false } = {}) {
  const f = focused(), allSpaces = spaces(), active = allSpaces.find(s => s.id === f?.space) ?? allSpaces.find(s => s.active);
  const machine = on === undefined ? active?.machine ?? null : on ?? null;
  const allPanes = panes(), byPane = new Map(allPanes.map(p => [p.pane, p]));
  const candidates = agents().filter(a => {
    const pane = byPane.get(a.pane), space = allSpaces.find(s => s.id === a.space);
    return pane && (pane.machine ?? space?.machine ?? null) === machine && a.running !== false;
  });
  const inRepo = a => { const cwd = byPane.get(a.pane)?.cwd; return cwd === root || Boolean(cwd?.startsWith(root + "/")); };
  const a = candidates.find(a => a.pane === f?.pane && (!requireRepo || inRepo(a))) ??
    candidates.filter(a => a.space === active?.id && inRepo(a)).sort((x, y) => y.seq - x.seq)[0];
  return a ? { address: a.address, name: a.program?.name ?? a.app ?? a.address } : null;
}

export const commitPrompt = root => `Commit the uncommitted changes in ${root}: read them with git status and git diff HEAD, ` +
  "stage what belongs to this work, and write a commit message that matches the style and language of git log. Do not push.";

export async function sendAgentPrompt(agent, prompt) {
  if (!agent?.address) throw new Error("No running AI agent is available for this repository.");
  const result = await hc(["send", agent.address, prompt]);
  if (result.code !== 0) throw new Error((result.stderr || result.stdout || "").trim() || `hc send exited ${result.code}`);
  await run("pane.focus", { terminal: agent.address });
}

export async function requestCommit(root, agent) {
  await sendAgentPrompt(agent, commitPrompt(root));
}
