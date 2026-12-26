import { STASH_FILES } from "../git/stash-files.js";
import { runGuard } from "./guard.js";
import { WORK_STATE } from "./work-state.js";

// Each step consumes the previous step's authorization. In particular, an Apply
// receipt can authorize removal only against the *original* stack and reflog.
const ACTION = STASH_FILES + WORK_STATE + String.raw`
import re

selection = request['selection']
op, rows, message = selection['op'], selection['rows'], selection['message']
step, phase = request['step'], request['phase']
row = rows[step]
oid = row['oid']
common = Path(ctx['common'])
ref, log = common/'refs/stash', common/'logs/refs/stash'
writing = False

def token(target, n, version, work=None):
    value = json.dumps([target, selection, n, version, work], sort_keys=True)
    return hashlib.sha256(value.encode()).hexdigest()

def check_selection():
    fields = ctx['stack'].split('\0')
    entries = set(zip(fields[::3], fields[1::3], fields[2::3]))
    for item in rows:
        require((item['slot'], item['oid'], item['message']) in entries)
    require(len({item['oid'] for item in rows}) == len(rows), 'Repeated selection.')

def check_backend():
    # Legacy Git echoes unknown rev-parse options and only supports files.
    backend = git('rev-parse', '--show-ref-format').strip()
    require(backend in (b'files', b'--show-ref-format') and log.is_file(),
            'Removal and rename require the Git files backend. Apply is still available.')
    for path in (ref, log):
        require(path.resolve() == path and not path.is_symlink(), 'Unsupported stash ref or reflog link.')
    require(not ref.exists() or (ref.is_file() and not ref.read_bytes().startswith(b'ref:')),
            'Cannot edit a symbolic stash ref.')
    if op != 'rename' and len(rows) - step == ctx['stack'].count('\0') // 3:
        version = re.search(rb'\b(\d+)\.(\d+)', git('--version'))
        require(version and tuple(map(int, version.groups())) >= (2, 27),
                'Removing the last stash requires Git update-ref transactions.')
        require(not os.path.lexists(common/'packed-refs.lock'), 'Packed refs are locked.')

def listing(lines, ids):
    return ''.join('stash@{%d}\0%s\0%s\0' % (i, h.decode(), line.partition(b'\t')[2].decode())
                   for i, (line, h) in enumerate(zip(reversed(lines), reversed(ids))))

def identity(raw):
    # Same OID + same message + same second can still be a different entry.
    s = log.stat()
    return [s.st_dev, s.st_ino, s.st_ctime_ns, s.st_mtime_ns, hashlib.sha256(raw).hexdigest()]

def inspect_log():
    original, lines, ids = read_log(ref, log)
    require(listing(lines, ids) == ctx['stack'], 'Cannot match the full stash reflog to the preview.')
    for item in rows[step:]:
        require(ids.count(item['oid'].encode()) == 1, 'Duplicate stash OID. Cannot safely remove or rename it.')
    return original, lines, ids

def renamed(ids, write):
    data = rename_data(oid, message)
    args = ['hash-object', '-t', 'commit', '--stdin']
    if write:
        args.append('-w')
    new = git(*args, data=data).strip()
    require(new not in ids, 'The new message would leave an unchanged or duplicate stash OID.')
    return new

def check_apply():
    require(ctx['head'], 'Apply requires a committed HEAD.')
    verify_row(ctx, row)
    state = work_state()
    require(not state['blocked'], state['blocked'])
    extra = row.get('extra')
    paths = set(git('diff', '--no-renames', '--name-only', '-z', row['base'], oid, '--').split(b'\0'))
    if extra:
        for path in git('ls-tree', '-r', '--name-only', '-z', extra).split(b'\0'):
            if path:
                require(not os.path.lexists(path), 'Extra file already exists: ' + os.fsdecode(path))
                paths.add(path)
    if state['counts']['ignored'] or state['counts']['untracked']:
        local = set(git('ls-files', '--others', '-z').split(b'\0'))
        for files, other in ((paths, local), (local, paths)):
            for path in files:
                candidate = path.rstrip(b'/')
                while candidate:
                    require(candidate not in other, 'Untracked or ignored file collision: ' + os.fsdecode(candidate))
                    candidate = os.path.dirname(candidate)
    return state['snapshot']

def apply(version):
    global writing
    writing = True
    try:
        git('-c', 'stash.index=false', 'stash', 'apply', oid)
    except subprocess.CalledProcessError:
        status = git('status', '--porcelain=v1', '--no-renames', '--untracked-files=all', '-z')
        paths = [os.fsdecode(entry) for entry in status.split(b'\0') if entry]
        return dict(error='Apply failed. No removal attempted. Check conflicts and local changes: ' +
                    (', '.join(paths) or 'git status') + '. Do not apply again without reviewing.')
    writing = False
    try:
        verify(ctx)
    except (ValueError, OSError, subprocess.CalledProcessError):
        return dict(error='Applied. Target or stash list changed; no removal attempted. Refresh and do not apply again.')
    return dict(proof=token(ctx, step, version))

def prepare():
    check_selection()
    version = work = None
    if op in ('apply', 'pop'):
        work = check_apply()
    if op != 'apply':
        check_backend()
        with lock(ref), lock(log):
            verify(ctx)
            original, lines, ids = inspect_log()
            version = identity(original)
            if op == 'rename':
                renamed(ids, False)
    proof = token(ctx, step, version, work)
    if phase == 'preview':
        return dict(proof=proof)
    require(proof == request['proof'], 'Worktree, index or stash changed. Refresh and preview again.')
    verify(ctx)
    return apply(version)

@contextlib.contextmanager
def prepared_delete():
    # Let Git own both loose and packed ref locks. Do not release a Python
    # ref lock then start an OID-only delete: that allows same-value recreation.
    with subprocess.Popen(['git', '--no-replace-objects', 'update-ref', '--no-deref', '--stdin'],
                          stdin=subprocess.PIPE, stdout=subprocess.PIPE) as proc:
        def send(command):
            proc.stdin.write(command + b'\n')
            proc.stdin.flush()
        send(b'start\ndelete refs/stash ' + oid.encode() + b'\nprepare')
        require(proc.stdout.readline() == b'start: ok\n' and proc.stdout.readline() == b'prepare: ok\n',
                'Could not lock the last stash for deletion.')
        pending = True
        def commit():
            nonlocal pending
            pending = False
            send(b'commit')
            require(proc.stdout.readline() == b'commit: ok\n', 'Cannot confirm removal of the last stash.')
        try:
            yield commit
        finally:
            if pending:
                send(b'abort')

def change():
    global writing
    check_backend()
    final = op != 'rename' and ctx['stack'].count('\0') == 3
    with (prepared_delete() if final else lock(ref)) as commit, lock(log):
        verify(ctx)
        original, lines, ids = inspect_log()
        require(token(ctx, step, identity(original)) == request['proof'], 'Stash reflog changed. Refresh and preview again.')
        new = renamed(ids, True) if op == 'rename' else None
        edit_log(lines, ids, ids.index(oid.encode()), new, message)
        expected = dict(ctx, stack=listing(lines, ids))
        with backup_log(common, original):
            verify(ctx)
            writing = True
            if final:
                commit()
                require(not os.path.lexists(log) and not os.path.lexists(ref), 'Cannot confirm deletion of refs/stash.')
            else:
                replace_log(common, ref, log, original, lines, ids)
            verify(expected)
            if step + 1 < len(rows):
                version = identity(b'\n'.join(lines) + b'\n')
                return dict(stack=expected['stack'], proof=token(expected, step + 1, version))
            return dict(renamed=new.decode() if new else '')

try:
    result = change() if phase == 'write' else prepare()
except (ValueError, OSError, subprocess.CalledProcessError) as error:
    result = dict(error=str(error), unknown=writing)
print(json.dumps(result))
`;

export async function previewAction(exec, ctx, op, rows, message = "") {
  if (!["apply", "pop", "drop", "rename", "cleanup"].includes(op) || !rows.length || (op !== "cleanup" && rows.length !== 1)) {
    throw new Error("Choose the exact stash entries for this action.");
  }
  if (op === "rename" && (!message.split("\n", 1)[0].trim() || message.includes("\0"))) {
    throw new Error("Enter a non-empty first line for the new message.");
  }
  const selected = Object.freeze(rows.map(({ slot, oid, message, base, index, extra }) =>
    Object.freeze({ slot, oid, message, base, index, extra })));
  const selection = Object.freeze({ op, rows: selected, message });
  const result = await runGuard(exec, ctx, ACTION, { phase: "preview", selection, step: 0 });
  if (result.error) throw new Error(result.error);
  const apply = "Apply without --index. Original staging may not be restored.";
  const shared = "Removal affects all linked worktrees and cannot be undone here.";
  const summary = op === "rename" ? "Rewrite the message and OID for all linked worktrees." :
    op === "apply" ? `${apply} Keep the stash.` : op === "pop" ? `${apply} Remove only after success. ${shared}` :
    `Drop ${rows.length} without applying. ${shared}`;
  return Object.freeze({ selection, proof: result.proof, summary });
}

const label = row => `${row.slot} ${row.oid}`;

export async function performAction(exec, ctx, plan) {
  const { selection } = plan, { op, rows } = selection;
  let proof = plan.proof;
  const run = async (phase, step) => {
    try {
      return await runGuard(exec, ctx, ACTION, { phase, step, proof, selection });
    } catch (error) {
      return { error: error.stale ? error.message : "Connection or command interrupted.", unknown: !error.stale };
    }
  };
  if (op === "apply" || op === "pop") {
    const result = await run("apply", 0);
    if (result.error) throw new Error(result.unknown ? "Apply result unknown. No removal attempted. Check git status; do not apply again." : result.error);
    if (op === "apply") return `Applied ${rows[0].oid}. Stash retained.`;
    proof = result.proof;
  }
  for (let i = 0; i < rows.length; i++) {
    const result = await run("write", i);
    if (result.error) {
      const action = op === "rename" ? "Rename" : "Removal";
      const reason = `${action} ${result.unknown ? "result unknown" : "not performed"}: ${result.error} Refresh and verify the stash list.`;
      if (op === "pop") throw new Error(`Applied ${rows[0].oid}. ${reason} Do not apply again.`);
      if (op !== "cleanup") throw new Error(reason);
      const removed = rows.slice(0, i).map(label).join(", ") || "none";
      const pending = rows.slice(i + Number(result.unknown)).map(label).join(", ") || "none";
      throw new Error(`Removed: ${removed}. Unknown: ${result.unknown ? label(rows[i]) : "none"}. Not processed: ${pending}. ${reason}`);
    }
    if (op === "rename") return `Renamed ${rows[i].oid} to ${result.renamed}.`;
    if (op === "pop") return `Applied ${rows[i].oid}. Removed the stash.`;
    if (i + 1 < rows.length) {
      proof = result.proof;
      ctx = { ...ctx, stack: result.stack };
    }
  }
  return `Removed: ${rows.map(label).join(", ")}.`;
}
