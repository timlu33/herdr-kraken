import { exec } from "herdr";

// Git has no compare-and-delete for a reflog slot. Hold the files backend's
// ref lock across validation and replacement, never across apply (which can run hooks).
const CHANGE = String.raw`
import os, sys, subprocess, tempfile, contextlib
from pathlib import Path
op, sha, slot, snapshot, message = sys.argv[1:]
expected = sha.encode()
def git(*args, data=None):
    return subprocess.check_output(['git','--no-replace-objects',*args], input=data)
def require(ok):
    if not ok: sys.exit('Stash stack changed or unsupported. Refresh before retrying.')
base = Path(os.fsdecode(git('rev-parse','--git-common-dir').rstrip(b'\n')))
ref, log = base/'refs/stash', base/'logs/refs/stash'
require(log.is_file() and not log.is_symlink() and not ref.is_symlink())
if op == 'pop':
    require(git('rev-parse','--verify',slot).strip() == expected)
    if subprocess.call(['git','stash','apply',sha]): sys.exit('Apply failed. Resolve any conflicts; stash not dropped.')
    print('Applied. If removal fails, do not apply again.', file=sys.stderr)
with contextlib.ExitStack() as locks:
    def lock(path):
        tmp = Path(str(path)+'.lock')
        f = locks.enter_context(tmp.open('xb'))
        locks.callback(lambda: tmp.unlink() if tmp.exists() and os.path.samestat(tmp.stat(),os.fstat(f.fileno())) else None)
        return f
    tip = lock(ref)
    out = lock(log)
    original = log.read_bytes()
    lines = original.split(b'\n')
    require(lines.pop() == b'' and lines)
    ids = [line.split(b' ',2)[1] for line in lines]
    require(git('rev-parse','--verify','refs/stash').strip() == ids[-1])
    if op == 'rename':
        current = b'\n'.join(h+b' '+line.partition(b'\t')[2] for h,line in zip(ids[::-1],lines[::-1]))
        require(current == snapshot.encode() and ids.count(expected)==1)
        i = ids.index(expected)
        headers = git('cat-file','commit',sha).split(b'\n\n',1)[0]
        require(b'\ngpgsig' not in headers)
        new = git('hash-object','-t','commit','-w','--stdin',data=headers+b'\n\n'+message.encode()+b'\n').strip()
        old, _, meta = lines[i].split(b' ',2)
        lines[i] = b' '.join([old,new,meta.partition(b'\t')[0]])+b'\t'+b' '.join(message.encode().split(b'\n')[0].split())
        ids[i] = new
        print(new.decode())
        i += 1
    else:
        i = len(ids)-1-int(slot[7:-1])
        require(0 <= i < len(ids) and ids[i] == expected)
        del lines[i], ids[i]
    if i < len(lines):
        lines[i] = (ids[i-1] if i else b'0'*len(expected))+b' '+lines[i].split(b' ',1)[1]
    if not lines:
        # Release locks only for Git's own CAS deletion (also handles packed refs).
        locks.close()
        git('update-ref','-d','refs/stash',sha)
        sys.exit(0)
    payload = b'\n'.join(lines)+b'\n'
    for f, content in [(out,payload),(tip,ids[-1]+b'\n')]:
        f.write(content); f.flush(); os.fsync(f.fileno())
    with tempfile.NamedTemporaryFile(dir=base,prefix='git-tree-backup-',delete=False) as backup:
        backup.write(original); backup.flush(); os.fsync(backup.fileno())
    print('Original stash reflog backup: '+backup.name,file=sys.stderr)
    os.replace(out.name,log)
    try:
        if log.read_bytes()!=payload: raise IOError('Stash verification failed')
        os.replace(tip.name,ref)
    except BaseException:
        os.replace(backup.name,log)
        raise
    require(git('rev-parse','--verify','refs/stash').strip()==ids[-1])
    os.unlink(backup.name)
`;

export async function changeStash({ root, on, hash, stash }, action, snapshot = "", message = "") {
  const r = await exec("python3", ["-c", CHANGE, action, hash, stash ?? "", snapshot, message], { cwd: root, on, timeout: 120000 });
  if (r.code !== 0) throw new Error(r.stderr.trim() || "Stash operation failed");
  return r.stdout.trim();
}
