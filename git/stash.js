import { exec } from "herdr";
import { STASH_FILES } from "./stash-files.js";

// Git has no compare-and-delete for a reflog slot. Hold the files backend's
// ref lock across validation and replacement, never across apply (which can run hooks).
const CHANGE = STASH_FILES + String.raw`
import os, sys, subprocess
from pathlib import Path
op, sha, slot, snapshot, message = sys.argv[1:]
expected = sha.encode()
def git(*args, data=None):
    return subprocess.check_output(['git','--no-replace-objects',*args], input=data)
def require(ok, message='Stash stack changed or unsupported. Refresh before retrying.'):
    if not ok: raise ValueError(message)
base = Path(os.fsdecode(git('rev-parse','--git-common-dir').rstrip(b'\n')))
ref, log = base/'refs/stash', base/'logs/refs/stash'
require(log.is_file() and not log.is_symlink() and not ref.is_symlink())
if op == 'pop':
    require(git('rev-parse','--verify',slot).strip() == expected)
    if subprocess.call(['git','stash','apply',sha]): sys.exit('Apply failed. Resolve any conflicts; stash not dropped.')
    print('Applied. If removal fails, do not apply again.', file=sys.stderr)
with contextlib.ExitStack() as locks:
    locks.enter_context(lock(ref))
    locks.enter_context(lock(log))
    original, lines, ids = read_log(ref, log)
    if op == 'rename':
        current = b'\n'.join(h+b' '+line.partition(b'\t')[2] for h,line in zip(ids[::-1],lines[::-1]))
        require(current == snapshot.encode() and ids.count(expected)==1)
        i = ids.index(expected)
        new = git('hash-object','-t','commit','-w','--stdin',data=rename_data(sha,message)).strip()
        edit_log(lines, ids, i, new, message)
        print(new.decode())
    else:
        i = len(ids)-1-int(slot[7:-1])
        require(0 <= i < len(ids) and ids[i] == expected)
        edit_log(lines, ids, i)
    if not lines:
        # Release locks only for Git's own CAS deletion (also handles packed refs).
        locks.close()
        git('update-ref','-d','refs/stash',sha)
        sys.exit(0)
    with backup_log(base, original):
        replace_log(base, ref, log, original, lines, ids)
`;

export async function changeStash({ root, on, hash, stash }, action, snapshot = "", message = "") {
  const r = await exec("python3", ["-c", CHANGE, action, hash, stash ?? "", snapshot, message], { cwd: root, on, timeout: 120000 });
  if (r.code !== 0) throw new Error(r.stderr.trim() || "Stash operation failed");
  return r.stdout.trim();
}
