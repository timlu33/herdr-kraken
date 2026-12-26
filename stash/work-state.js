// Python fragment for runGuard. Hash on the target; never send file data to the UI.
export const WORK_STATE = String.raw`
import stat

def work_state(include='all'):
    counts = dict(staged=0, unstaged=0, untracked=0, ignored=0, conflicts=0)
    blocked = ''
    directory = Path(os.fsdecode(git('rev-parse', '--absolute-git-dir')[:-1]))
    markers = ('MERGE_HEAD', 'CHERRY_PICK_HEAD', 'REVERT_HEAD', 'rebase-merge', 'rebase-apply',
               'sequencer', 'BISECT_START', 'index.lock')
    for marker in markers:
        if os.path.lexists(directory / marker):
            blocked = 'Finish the current Git operation first (' + marker + ').'
            break
    index = git('ls-files', '-v', '--stage', '-z')
    if any(entry[:1].islower() or entry.startswith(b'S ') for entry in index.split(b'\0')):
        blocked = 'Cannot verify assume-unchanged or skip-worktree entries.'
    status = git('-c', 'core.fsmonitor=false', '-c', 'status.renames=true', 'status',
                 '--porcelain=v1', '-z', '--ignored', '--untracked-files=all', '--ignore-submodules=none')
    digest = hashlib.sha256(index)
    digest.update(b'\0' + status)
    entries = iter(status.split(b'\0'))
    for entry in entries:
        if not entry:
            break
        xy, path = entry[:2], entry[3:]
        if xy in (b'??', b'!!'):
            ignored = xy == b'!!'
            counts['ignored' if ignored else 'untracked'] += 1
            if include == 'tracked' or (ignored and include != 'all'):
                continue
        elif b'U' in xy or xy in (b'AA', b'DD'):
            counts['conflicts'] += 1
            blocked = 'Resolve index conflicts first.'
            continue
        else:
            counts['staged'] += xy[:1] != b' '
            counts['unstaged'] += xy[1:] != b' '
            if b'R' in xy or b'C' in xy:
                next(entries)  # Original name; the index and status already bind both paths.
            if b'D' in xy:
                continue
        if os.path.realpath(os.path.dirname(path)) != os.path.abspath(os.path.dirname(path)):
            blocked = 'Cannot verify a path under a symbolic link.'
            continue
        mode = os.lstat(path).st_mode
        digest.update(str(mode).encode() + b':')
        if stat.S_ISLNK(mode):
            digest.update(hashlib.sha256(os.readlink(path)).digest())
        elif stat.S_ISREG(mode):
            content = hashlib.sha256()
            with open(path, 'rb') as source:
                for chunk in iter(lambda: source.read(131072), b''):
                    content.update(chunk)
            digest.update(content.digest())
        else:
            blocked = 'Cannot verify a nested repository, submodule or special file.'
    return dict(snapshot=digest.hexdigest(), counts=counts, blocked=blocked)
`;
