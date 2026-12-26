// Python shared by the Graph and Manager. The caller supplies git() and require().
export const STASH_FILES = String.raw`
import contextlib, tempfile

@contextlib.contextmanager
def lock(path):
    name = Path(str(path) + '.lock')
    with name.open('xb') as f:
        try:
            yield
        finally:
            if name.exists() and os.path.samestat(name.lstat(), os.fstat(f.fileno())):
                name.unlink()

def read_log(ref, log):
    require(log.is_file() and not log.is_symlink() and not ref.is_symlink())
    original = log.read_bytes()
    lines = original.split(b'\n')
    require(lines.pop() == b'' and lines)
    ids = []
    for line in lines:
        parts = line.split(b' ', 2)
        require(len(parts) == 3)
        ids.append(parts[1])
    require(git('rev-parse', '--verify', 'refs/stash').strip() == ids[-1])
    return original, lines, ids

def rename_data(sha, message):
    headers = git('cat-file', 'commit', sha).split(b'\n\n', 1)[0]
    require(b'\ngpgsig' not in headers, 'Cannot rename a signed stash.')
    return headers + b'\n\n' + message.encode() + b'\n'

def edit_log(lines, ids, i, new=None, message=''):
    # Oldest first. Repair the next entry's old OID, not its message or identity.
    if new:
        old, _, meta = lines[i].split(b' ', 2)
        subject = b' '.join(message.encode().split(b'\n')[0].split())
        lines[i] = b' '.join([old, new, meta.partition(b'\t')[0]]) + b'\t' + subject
        ids[i] = new
        i += 1
    else:
        del lines[i], ids[i]
    if i < len(lines):
        old = ids[i-1] if i else b'0' * len(ids[i])
        lines[i] = old + b' ' + lines[i].split(b' ', 1)[1]

def saved_file(base, content, prefix):
    with tempfile.NamedTemporaryFile(dir=base, prefix=prefix, delete=False) as f:
        f.write(content)
        f.flush()
        os.fsync(f.fileno())
    return Path(f.name)

@contextlib.contextmanager
def backup_log(base, original):
    backup = saved_file(base, original, 'git-tree-backup-')
    try:
        yield
    except (OSError, ValueError, subprocess.CalledProcessError) as error:
        raise ValueError(str(error) + ' Original stash reflog backup: ' + str(backup)) from error
    backup.unlink()

def replace_log(base, ref, log, original, lines, ids):
    # Separate temp files keep both lock names occupied through post-verification.
    payload = b'\n'.join(lines) + b'\n'
    with contextlib.ExitStack() as files:
        def prepare(content, path):
            tmp = saved_file(base, content, 'git-tree-stash-')
            files.callback(tmp.unlink, missing_ok=True)
            tmp.chmod((path if path.exists() else log).stat().st_mode & 0o777)
            return tmp
        out = prepare(payload, log)
        tip = prepare(ids[-1] + b'\n', ref)
        require(log.read_bytes() == original)
        os.replace(out, log)
        try:
            require(log.read_bytes() == payload)
            os.replace(tip, ref)
        except (OSError, ValueError):
            if log.read_bytes() == payload:
                os.replace(prepare(original, log), log)
            raise
        require(git('rev-parse', '--verify', 'refs/stash').strip() == ids[-1])
        require(log.read_bytes() == payload)
`;
