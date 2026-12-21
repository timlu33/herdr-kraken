import { agents, panes, run, spaces, terminals } from "herdr";

const inside = (cwd, path) => cwd === path || cwd?.startsWith(path + "/");
const machine = address => address.includes("/") ? address.split("/")[0] : null;

// Navigation belongs to the deepest checkout, but any nested terminal still
// blocks deletion of its enclosing directory. Never match across machines.
export function locations(ctx, rows = []) {
  const tabs = new Map(), on = ctx.on ?? null;
  for (const space of spaces()) {
    if ((space.machine ?? null) !== on) continue;
    for (const tab of space.tabs) tabs.set(tab.id, space.id);
  }
  const list = panes().filter(p => p.terminal && tabs.has(p.tab));
  const dirs = new Map(list.map(p => [p.terminal, p.cwd]));
  for (const t of terminals()) {
    if (t.state === "live" && machine(t.address) === on && t.cwd && !dirs.get(t.address)) dirs.set(t.address, t.cwd);
  }
  const belongs = (cwd, path) => inside(cwd, path) && !rows.some(r => r.path.length > path.length && inside(cwd, r.path));
  const live = agents();
  return {
    tabs,
    paneFor: path => list.find(p => p.cwd === path) ?? list.find(p => belongs(p.cwd, path)),
    occupied(path) {
      for (const cwd of dirs.values()) if (inside(cwd, path)) return true;
      return false;
    },
    agentsFor: path => live.filter(a => belongs(dirs.get(a.address), path))
      .map(a => ({ name: a.program.name, address: a.address, status: a.status })),
  };
}

export async function openSpace(ctx, path, argv, rows = [], terminal = false) {
  const { tabs, paneFor } = locations(ctx, rows);
  const pane = paneFor(path);
  const args = argv ? { folder: path, argv } : { folder: path };
  if (!pane) return run("space.new", { ...args, machine: ctx.on ?? "" });
  const space = tabs.get(pane.tab);
  run("space.select", { id: space });
  if (terminal || argv) return run("tab.new", { ...args, space });
  run("tab.select", { id: pane.tab });
  run("pane.focus", { pane: pane.pane });
}
