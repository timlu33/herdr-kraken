// Polls must not update the index and wake the folder watcher.
export const READ = ["--no-optional-locks", "-c", "core.fsmonitor=false", "-c", "color.ui=never"];
export const LITERAL_READ = ["--literal-pathspecs", ...READ];
export const PLAIN = ["--no-ext-diff", "--no-textconv", "--no-color"];
export const DIFF = ["diff", ...PLAIN];
