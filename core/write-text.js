// Append text to a file on the repository's machine. Each argument stays bounded even for a large
// file, and positional printf never interprets its bytes.
export async function writeText(exec, { root, on }, path, text) {
  for (let start = 0; start < text.length;) {
    let end = Math.min(start + 8192, text.length);
    if (end < text.length && /[\uD800-\uDBFF]/.test(text[end - 1])) end--;
    const r = await exec("sh", ["-c", 'printf %s "$2" >> "$1"', "git-tree-write", path, text.slice(start, end)], { cwd: root, on, timeout: 60000 });
    if (r.code !== 0) throw new Error(r.stderr.trim() || `Cannot write a temporary file (exit ${r.code}).`);
    start = end;
  }
}
