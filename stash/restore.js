import { runGuard } from "./guard.js";

// Keep raw bytes on the target machine. A rename selects the new path only;
// the only authority to unlink a working file is an actual D in this snapshot.
const RESTORE = String.raw`
import secrets, stat
from contextlib import contextmanager, ExitStack

row, kind, files = request['row'], request['kind'], request['files']
verify_row(ctx, row)
require(files, 'Select files to restore.')
paths = [f['path'] for f in files]
require(len(set(paths)) == len(paths), 'Duplicate restore path.')
for path in paths:
    require('\0' not in path and '\ufffd' not in path and all(
        part not in ('', '.', '..') and part.lower().rstrip('. ') != '.git' for part in path.split('/')),
        'Invalid restore path.')

def digest(value):
    return hashlib.sha256(json.dumps(value, sort_keys=True).encode()).hexdigest()

def sources():
    opts = ['--raw', '--no-abbrev', '-z', '--no-color', '--no-ext-diff', '--no-textconv', '--ignore-submodules=none']
    if kind == 'extra':
        require(row['extra'], 'This stash has no extra files.')
        raw = git('diff-tree', *opts, '--root', '-r', '--no-commit-id', row['extra'], '--')
    else:
        require(kind in ('all', 'staged', 'unstaged'), 'Unknown stash snapshot.')
        before = row['index'] if kind == 'unstaged' else row['base']
        after = row['index'] if kind == 'staged' else row['oid']
        raw = git('diff', *opts, '--find-renames', before, after, '--')
    records = iter(raw.split(b'\0'))
    selected = {os.fsencode(f['path']): f for f in files}
    result = {}
    for header in records:
        if not header:
            break
        old_mode, mode, _, blob, status = header[1:].decode().split()
        old = next(records) if status[0] in 'RC' else b''
        name = next(records)
        if name not in selected:
            continue
        f = selected[name]
        require(status[0] in 'AMDR' and status[0] == f['status'] and old == os.fsencode(f['oldPath']),
                'Unsupported or changed stash entry: ' + f['path'])
        require(all(m in ('000000', '100644', '100755') for m in (old_mode, mode)),
                'Cannot restore a symbolic link or submodule: ' + f['path'])
        result[f['path']] = (mode, blob) if status != 'D' else None
    require(len(result) == len(files), 'Selected files are not in this stash snapshot.')
    return result

# Include ancestors, even absent submodules, and reject file/directory swaps.
# Read the selected subtrees once, under the worktree index lock when writing.
def read_index():
    targets = {os.fsencode(path) for path in paths}
    parents = set()
    for path in targets:
        parent = os.path.dirname(path)
        while parent:
            parents.add(parent)
            parent = os.path.dirname(parent)
    roots = {path.split(b'/', 1)[0] for path in targets}
    def selected(path):
        if path in targets or path in parents:
            return True
        while b'/' in path:
            path = os.path.dirname(path)
            if path in targets:
                return True
        return False
    index = {}
    for entry in git('ls-files', '-v', '--stage', '-z', '--', *roots).split(b'\0'):
        header, _, path = entry.partition(b'\t')
        if not selected(path):
            continue
        name = os.fsdecode(path)
        tag, mode, blob, stage = header.decode().split()
        require(stage == '0', 'Resolve conflicts before restoring: ' + name)
        require(tag == 'H' and mode in ('100644', '100755') and path in targets,
                'Cannot verify a directory, symbolic link, submodule or hidden index entry: ' + name)
        index[name] = (mode, blob)
    staged = git('diff', '--cached', '--ita-visible-in-index', '--name-only', '--no-renames', '--no-ext-diff',
                 '--ignore-submodules=none', '-z', '--', *roots)
    for path in staged.split(b'\0'):
        if selected(path):
            raise ValueError('Staged changes at ' + os.fsdecode(path))
    return index

def info(fd, name):
    try:
        return os.stat(name, dir_fd=fd, follow_symlinks=False)
    except FileNotFoundError:
        return None

# Walk and mutate relative to open directories, never through a symlink.
@contextmanager
def directory(path, create=False):
    flags = os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW
    fd = os.open('.', flags)
    try:
        for part in path.split('/')[:-1]:
            entry = info(fd, part)
            if entry is None:
                if not create:
                    yield None
                    return
                os.mkdir(part, dir_fd=fd)
            else:
                require(stat.S_ISDIR(entry.st_mode), 'Not a directory or a symbolic link: ' + part)
            child = os.open(part, flags, dir_fd=fd)
            os.close(fd)
            fd = child
            require(not info(fd, '.git') and not os.path.samestat(os.fstat(fd), os.lstat('.git')),
                    'Cannot restore inside another repository or Git metadata: ' + path)
        yield fd
    finally:
        os.close(fd)

def current(fd, name):
    entry = info(fd, name) if fd is not None else None
    if entry is None:
        return None
    require(stat.S_ISREG(entry.st_mode) and entry.st_nlink == 1, 'Cannot restore over a link or special file: ' + name)
    h = hashlib.sha256()
    with os.fdopen(os.open(name, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=fd), 'rb') as src:
        for block in iter(lambda: src.read(131072), b''):
            h.update(block)
        after = os.fstat(src.fileno())
        require(os.path.samestat(entry, after) and entry.st_ctime_ns == after.st_ctime_ns)
    require(os.path.samestat(entry, os.stat(name, dir_fd=fd, follow_symlinks=False)))
    return (stat.S_IMODE(entry.st_mode), h.hexdigest())

def checkout(path, entry):
    return git('cat-file', '--filters', '--path=' + path, entry[1]) if entry else None

def version(before, index, source, data):
    return digest([before, index, source, hashlib.sha256(data).hexdigest() if data is not None else None])

def preview():
    index = read_index()
    items, versions = [], []
    for path in paths:
        entry, source = index.get(path), saved[path]
        with directory(path) as fd:
            before = current(fd, os.path.basename(path))
        if entry:
            require(kind != 'extra', 'Extra file collides with a tracked file: ' + path)
            require(before and bool(before[0] & 0o100) == (entry[0] == '100755') and
                    before[1] == hashlib.sha256(checkout(path, entry)).hexdigest(), 'Local changes at ' + path)
        else:
            require(not before, 'Untracked or ignored file already exists: ' + path)
            require(source, 'File to delete is already absent: ' + path)
        action = 'delete' if not source else 'replace' if entry else 'add'
        items.append(dict(path=path, action=action))
        versions.append(version(before, entry, source, checkout(path, source)))
    require(not git('-c', 'core.fsmonitor=false', 'status', '--porcelain=v1', '--no-renames', '--untracked-files=no',
                    '-z', '--', *paths), 'Local changes detected. Review the selected files.')
    return dict(items=items, versions=versions, snapshot=digest([ctx, row, kind, files, items, versions]))

def permissions(before, mode):
    if not before:
        mask = os.umask(0o077)
        os.umask(mask)
        return (0o777 if mode == '100755' else 0o666) & ~mask
    bits = before[0] & 0o777
    if bool(bits & 0o100) != (mode == '100755'):
        bits &= 0o666
        if mode == '100755':
            bits |= (bits & 0o444) >> 2 | 0o100
    return bits

def write_one(path, entry, expected, done):
    source, name = saved[path], os.path.basename(path)
    with directory(path, create=not entry) as fd, ExitStack() as resources:
        require(fd is not None, 'Missing parent directory: ' + path)
        data = checkout(path, source)
        tmp = None
        try:
            if source:
                candidate = '.git-tree-stash-' + secrets.token_hex(12)
                out = os.open(candidate, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600, dir_fd=fd)
                tmp = candidate
                dest = resources.enter_context(os.fdopen(out, 'wb'))
                dest.write(data)
                dest.flush()
            verify(ctx)
            before = current(fd, name)
            require(version(before, entry, source, data) == expected, 'File, index or checkout rules changed: ' + path)
            if source:
                os.fchmod(out, permissions(before, source[0]))
            if not source:
                os.unlink(name, dir_fd=fd)
            elif before:
                os.replace(tmp, name, src_dir_fd=fd, dst_dir_fd=fd)
                tmp = None
            else:
                os.link(tmp, name, src_dir_fd=fd, dst_dir_fd=fd)
            done.append(path)
        finally:
            if tmp:
                os.unlink(tmp, dir_fd=fd)

def restore():
    versions = request['versions']
    require(request['snapshot'] == digest([ctx, row, kind, files, request['items'], versions]))
    lock = os.fsdecode(git('rev-parse', '--git-path', 'index')[:-1]) + '.lock'
    done = []
    try:
        with open(lock, 'xb'):
            try:
                index = read_index()
                for path, expected in zip(paths, versions):
                    write_one(path, index.get(path), expected, done)
                verify(ctx)
            finally:
                os.unlink(lock)
    except (OSError, ValueError, subprocess.CalledProcessError) as e:
        def names(values):
            return ', '.join(json.dumps(p, ensure_ascii=False) for p in values) or 'none'
        raise ValueError(str(e) + '\nCompleted: ' + names(done) + '\nNot restored: ' + names(paths[len(done):]))
    return 'Restored ' + str(len(done)) + (' working file.' if len(done) == 1 else ' working files.') + ' Index and stash unchanged.'

saved = sources()
`;

export async function previewRestore(exec, ctx, row, kind, files) {
  const { slot, oid, base, index, extra } = row;
  const source = Object.freeze({ slot, oid, base, index, extra });
  const selection = files.map(({ path, oldPath, status }) => Object.freeze({ path, oldPath: oldPath ?? "", status }));
  const request = { row: source, kind, files: Object.freeze(selection) };
  const plan = await runGuard(exec, ctx, RESTORE + "print(json.dumps(preview()))", request);
  Object.freeze(plan.versions);
  plan.items.forEach(Object.freeze);
  Object.freeze(plan.items);
  return Object.freeze({ ...request, ...plan });
}

export async function restoreFiles(exec, ctx, plan) {
  return runGuard(exec, ctx, RESTORE + "print(json.dumps(restore()))", plan);
}
