// Keep validation and the mutation on the same machine, in the same invocation.
export const GUARD = String.raw`
import os, sys, json, subprocess, hashlib
from pathlib import Path

def require(condition, message='Stash or target changed. Refresh and preview again.'):
    if not condition:
        raise ValueError(message)

def git(*args, data=None):
    return subprocess.check_output(['git', '--literal-pathspecs', '--no-replace-objects', '--no-optional-locks', *args], input=data)

def head():
    def optional(*args):
        p = subprocess.run(['git', '--no-replace-objects', *args], stdout=subprocess.PIPE)
        require(p.returncode in (0, 1), 'Cannot verify HEAD.')
        return p.stdout.rstrip(b'\n').decode()
    return optional('rev-parse', '--verify', '--quiet', 'HEAD'), optional('symbolic-ref', '-q', 'HEAD')

def stack():
    return git('stash', 'list', '-z', '--format=%gd%x00%H%x00%gs').decode()

def verify_row(ctx, row):
    fields = ctx['stack'].split('\0')
    oid, base, index = row['oid'], row['base'], row['index']
    require((row['slot'], oid) in zip(fields[::3], fields[1::3]))
    extra = row.get('extra')
    parents = git('rev-list', '--parents', '-1', oid, '--').decode().split()
    require(parents == [oid, base, index] + ([extra] if extra else []), 'Unexpected stash parents.')
    require(git('rev-list', '--parents', '-1', index, '--').decode().split() == [index, base], 'Unexpected index snapshot.')
    if extra:
        require(git('rev-list', '--parents', '-1', extra, '--').decode().split() == [extra], 'Unexpected extra files snapshot.')

def verify(ctx):
    def path(option):
        return os.path.realpath(os.fsdecode(git('rev-parse', option)[:-1]))
    require(os.path.realpath(ctx['root']) == os.getcwd() == path('--show-toplevel'))
    require(path('--git-common-dir') == ctx['common'])
    require(head() == (ctx['head'], ctx['branch']) and stack() == ctx['stack'])
`;

export async function runGuard(exec, ctx, script, payload) {
  const input = JSON.stringify([ctx, payload]);
  // A long reflog can exceed the single-argument limit on Linux.
  const args = ["-c", GUARD + `
try:
    ctx, request = json.loads(''.join(sys.argv[1:]))
    verify(ctx)
except (ValueError, OSError, subprocess.CalledProcessError) as e:
    print(str(e), file=sys.stderr)
    sys.exit(31)

def report(kind, err, trace):
    print(str(err), file=sys.stderr)
sys.excepthook = report
` + script];
  for (let i = 0; i < input.length;) {
    let end = Math.min(i + 32000, input.length);
    if (/^[\ud800-\udbff]$/.test(input[end - 1])) end--;
    args.push(input.slice(i, end));
    i = end;
  }
  const result = await exec("python3", args, { cwd: ctx.root, on: ctx.on, timeout: 120000 });
  if (result.code !== 0) {
    const error = new Error(result.stderr.trim() || "Cannot verify the stash operation.");
    error.stale = result.code === 31;
    throw error;
  }
  return JSON.parse(result.stdout);
}
