import { READ, LITERAL_READ } from "./options.js";

// Leave exit codes, transport failures and byte-sensitive output to the caller.
export function gitResult(exec, { root, on }, args, { prefix = READ, timeout } = {}) {
  const options = { cwd: root, on };
  if (timeout !== undefined) options.timeout = timeout;
  return exec("git", prefix.length ? [...prefix, ...args] : args, options);
}

// Local object and file reads only. Remote operations require their own error redaction.
export async function gitRead(exec, ctx, args, { allowed, message, timeout = 60000, prefix = LITERAL_READ, label } = {}) {
  const result = await gitResult(exec, ctx, args, { prefix, timeout });
  if (result.code !== 0 && !(allowed !== undefined && result.code === allowed)) {
    throw new Error(message || result.stderr.trim() || `${label ?? `git ${args[0]}`} failed (exit ${result.code})`);
  }
  return result.stdout;
}
