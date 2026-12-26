import { runGuard } from "./guard.js";
import { WORK_STATE } from "./work-state.js";

const PREFLIGHT = WORK_STATE + String.raw`
import re

def version():
    match = re.search(rb'\b(\d+)\.(\d+)', git('--version'))
    return tuple(map(int, match.groups())) if match else ()

def bind(state, options):
    payload = json.dumps([ctx, options, state['snapshot']], sort_keys=True)
    state['snapshot'] = hashlib.sha256(payload.encode()).hexdigest()
    if 'snapshot' in request:
        require(not state['blocked'], state['blocked'])
        require(state['snapshot'] == request['snapshot'])
        verify(ctx)

# A reset can overwrite even excluded files when a staged deletion has
# been replaced by an untracked file or directory. Check both directions.
def check_overlap(paths, excluded):
    for path in excluded:
        if not path:
            continue
        candidate = path.rstrip(b'/')
        while candidate:
            require(candidate not in paths, 'A local file would be overwritten: ' + os.fsdecode(path))
            candidate = os.path.dirname(candidate)
`;

const CREATE = PREFLIGHT + String.raw`
options = request['options']
mode, include, message = options['mode'], options['include'], options['message']
require(mode in ('normal', 'keep', 'staged') and include in ('tracked', 'untracked', 'all'), 'Invalid stash options.')
require(isinstance(message, str) and '\0' not in message, 'Invalid stash message.')
state = work_state(include)
counts = state['counts']
supported = version()
if not ctx['head']:
    state['blocked'] = 'Create a first commit before stashing.'
elif mode == 'staged' and include != 'tracked':
    state['blocked'] = 'Staged only cannot include untracked or ignored files.'
elif supported < (2, 13) or (mode == 'staged' and supported < (2, 35)):
    state['blocked'] = 'Staged only requires Git 2.35 or newer.' if mode == 'staged' else 'Stash push requires Git 2.13 or newer.'
elif not state['blocked']:
    eligible = counts['staged'] or (mode != 'staged' and counts['unstaged'])
    eligible = eligible or (include != 'tracked' and counts['untracked']) or (include == 'all' and counts['ignored'])
    if not eligible:
        state['blocked'] = 'No changes match this stash mode and scope.'
    elif counts['staged'] and include != 'all' and (counts['untracked'] or counts['ignored']):
        removed = set(git('diff', '--cached', '--no-renames', '--diff-filter=D', '--name-only', '-z', '--').split(b'\0'))
        excluded = set(git('ls-files', '--others', '--ignored', '--exclude-standard', '-z').split(b'\0'))
        if include == 'tracked':
            excluded.update(git('ls-files', '--others', '--exclude-standard', '-z').split(b'\0'))
        check_overlap(removed, excluded)
        check_overlap(excluded, removed)
bind(state, options)
`;

export async function previewCreate(exec, ctx, options) {
  const copy = Object.freeze({ ...options });
  const state = await runGuard(exec, ctx, CREATE + "print(json.dumps(state))", { options: copy });
  return Object.freeze({ ...state, options: copy });
}

const PUSH = CREATE + String.raw`
args = ['stash', 'push']
if mode != 'normal':
    args.append('--keep-index' if mode == 'keep' else '--staged')
if include != 'tracked':
    args.append('--include-untracked' if include == 'untracked' else '--all')
if message:
    args.extend(['-m', message])

def records(raw):
    fields = raw.split('\0')
    return list(zip(fields[1::3], fields[2::3]))

before = records(ctx['stack'])
failed = False
try:
    # Stash's internal checkout and clean use the magic :/ pathspec. No
    # user paths are passed here; forcing literal pathspecs breaks cleanup.
    subprocess.check_output(['git', '--no-replace-objects', '--no-optional-locks', *args])
except subprocess.CalledProcessError:
    # Git may have stored the commit before failing to remove the changes.
    failed = True
result = 'Cannot confirm stash creation.'
try:
    after = records(stack())
    added = bool(after and after[1:] == before)
    if added:
        oid = after[0][0]
        result = 'New stash@{0}: ' + oid + '.'
        parents = git('rev-list', '--parents', '-1', oid, '--').decode().split()
        added = len(parents) == (3 if include == 'tracked' else 4) and parents[1] == ctx['head']
    remaining = work_state(include)['counts']
    result += ' Remaining: ' + ', '.join(str(n) + ' ' + key for key, n in remaining.items()) + '.'
    clean = not remaining['conflicts'] and remaining['staged'] == (counts['staged'] if mode == 'keep' else 0)
    clean = clean and (mode == 'staged' or not remaining['unstaged'])
    clean = clean and (include == 'tracked' or not remaining['untracked']) and (include != 'all' or not remaining['ignored'])
    confirmed = added and clean and not failed and head() == (ctx['head'], ctx['branch'])
except (OSError, ValueError, subprocess.CalledProcessError):
    confirmed = False
require(confirmed, result + ' Push or cleanup not confirmed. Check git status and stash list; do not push again.')
print(json.dumps(result))
`;

export async function createStash(exec, ctx, plan) {
  return runGuard(exec, ctx, PUSH, { options: plan.options, snapshot: plan.snapshot ?? null });
}

const BRANCH = PREFLIGHT + String.raw`
name, row = request['name'], request['row']
require(name and name != '@' and '\0' not in name and not name.startswith('-'), 'Invalid branch name.')
require(git('check-ref-format', '--branch', name) == name.encode() + b'\n', 'Enter a literal branch name.')
require(version() >= (2, 23), 'Switch requires Git 2.23 or newer.')
ref = 'refs/heads/' + name
require(not git('for-each-ref', '--format=%(refname)', ref), 'Branch already exists or has conflicting names.')
require(subprocess.run(['git', 'symbolic-ref', '--quiet', '--no-recurse', ref], stdout=subprocess.PIPE).returncode == 1,
        'Branch already exists or cannot be verified.')
require(b'branch ' + ref.encode() not in git('worktree', 'list', '--porcelain').splitlines(), 'Branch is already checked out.')

verify_row(ctx, row)
oid, base, extra = row['oid'], row['base'], row['extra']
for commit in (oid, base, row['index'], extra):
    if commit:
        git('cat-file', '-e', commit + '^{tree}')

def clean_state():
    state = work_state('tracked')
    require(not state['blocked'], state['blocked'])
    require(not any(n for key, n in state['counts'].items() if key != 'ignored'), 'A clean worktree and index are required.')
    if state['counts']['ignored']:
        ignored = set(git('ls-files', '--others', '--ignored', '--exclude-standard', '-z').split(b'\0'))
        paths = set(git('diff', '--no-renames', '--name-only', '-z', base, oid, '--').split(b'\0'))
        if extra:
            paths.update(git('ls-tree', '-r', '--name-only', '-z', extra).split(b'\0'))
        if ctx['head'] != base:
            paths.update(git('diff', '--no-renames', '--name-only', '-z', ctx['head'], base, '--').split(b'\0'))
        check_overlap(paths, ignored)
        check_overlap(ignored, paths)
    return state

require(ctx['head'], 'A committed HEAD is required.')
state = clean_state()
work_snapshot = state['snapshot']
bind(state, [name, row])
`;

export async function previewBranch(exec, ctx, row, name) {
  const { slot, oid, base, index, extra } = row;
  const source = Object.freeze({ slot, oid, base, index, extra });
  const snapshot = await runGuard(exec, ctx, BRANCH + "print(json.dumps(state['snapshot']))", { row: source, name });
  const summary = `Create and switch to ${name} at ${base}, then apply ${oid} without --index. Keep the stash.`;
  return Object.freeze({ name, row: source, snapshot, summary });
}

const SWITCH_APPLY = BRANCH + String.raw`
git('update-ref', '--no-deref', '-m', 'branch: Created from ' + base, ref, base, '')
step = 'Switch not confirmed; apply not attempted.'
try:
    require(git('show-ref', '--verify', '--hash', '--', ref).strip().decode() == base)
    require(clean_state()['snapshot'] == work_snapshot)
    verify(ctx)
    git('switch', '--no-guess', '--no-overwrite-ignore', '--no-recurse-submodules', '--', name)
    step = 'Switched; apply not attempted.'
    target = dict(ctx, head=base, branch=ref)
    clean_state()
    verify(target)
    step = 'Apply failed or could not be verified. Check conflicts and local changes; do not apply again.'
    git('-c', 'stash.index=false', 'stash', 'apply', oid)
    verify(target)
except (OSError, ValueError, subprocess.CalledProcessError):
    current, branch = head()
    retained = 'Source stash retained.' if stack() == ctx['stack'] else 'Stash list changed; verify the source.'
    raise ValueError('Created ' + name + ' at ' + base + '. ' + step + ' Current HEAD: ' + (branch or 'detached') + ' ' + current + '. ' + retained)
print(json.dumps('Created and switched to ' + name + ' at ' + base + '. Applied ' + oid + '; source stash retained.'))
`;

export async function branchStash(exec, ctx, plan) {
  return runGuard(exec, ctx, SWITCH_APPLY, { name: plan.name, row: plan.row, snapshot: plan.snapshot ?? null });
}
