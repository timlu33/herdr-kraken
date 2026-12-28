# herdr-kraken

English | [中文](README.zh-TW.md)

A Herdr app mod (mod name `git-tree`) that works like GitKraken's Git Graph. It draws the commit history of the focused pane's repo as a branch graph. You can view commit details and per-file diffs, switch branches, Fetch/Pull/Push, and use the context menu or branch dragging to cherry-pick, revert, reset, rebase, merge, manage branches and tags, and work with stashes.

![herdr-kraken branch graph: branches, tags, remote branches, stashes and uncommitted changes](screenshot/overview.png)

The screenshots use a demo repo (`acme-api`; authors and content are fictional).

## The graph

The branch opens branch management. Below 800 px, **Tools** groups Tags, Worktrees and Reflog; below 600 px it also includes Stashes. The funnel opens **Quick Filters** and shows the active count. Pull and Push show incoming and outgoing counts.

![Graph toolbar](screenshot/toolbar.png)

![Collapsed commit message and changed files](screenshot/message-bar.png)

- **Branch graph**: reads the latest 500 commits reachable from branches, remote branches, tags and worktree HEADs in `--date-order`, and lays out branch lines and merge curves in lanes. Lane colors come from the theme's ANSI colors. HEAD is a hollow ring; other commits are solid dots. Commits kept only by other refs (such as a tool's `refs/orca/*`, or `refs/pull/*` and `refs/notes/*`) are not shown.
- **Ref labels**: local branches are green, remote branches cyan, tags yellow and `hold/` tags orange (see [Release Hold](#release-hold)). The current branch is bold and marked with `●`.
- **Uncommitted changes**: every changed worktree gets a dashed row above its HEAD, labeled with its branch and folder and counts of added `+`, modified `~`, deleted `−` and conflicted `!` files. If the current worktree's HEAD isn't loaded (older than the loaded commits, or filtered out), its row stays on top, marked `HEAD not loaded`. Click it to open a draggable staging popup with separate **Unstaged Files** and **Staged Files** lists. Stage or unstage one file or all files; click a file for its text diff or image preview. **Discard** requires confirmation and only removes unstaged changes, preserving staged content; untracked files are permanently deleted. Conflicted files cannot be discarded here. Right-click the row for Ask *agent* to commit, Stash and Discard all.
- **Stashes**: each stash is a hollow square above the commit it is based on, joined to that commit by a dashed lane on the right.
- **Load more**: when history exceeds the current limit, a "Load 500 more" row appears at the bottom.

## Screenshots

| | |
|---|---|
| ![Click a row to see commit details and changed files](screenshot/details.png) | ![Click a file name to see its diff](screenshot/diff.png) |
| Click a row: commit details (selectable) and changed files | Click a file name: its diff in a draggable window |
| ![Commit context menu](screenshot/menu-commit.png) | ![Stash context menu](screenshot/menu-stash.png) |
| Commit context menu | Stash context menu: Apply, Pop, Drop |
| ![Right-click on a remote branch label](screenshot/menu-remote.png) | ![Right-click on a tag label](screenshot/menu-tag.png) |
| Remote branch label: check out as a local branch or delete the remote branch | Tag: push or delete |
| ![Search](screenshot/search.png) | ![Show a single branch](screenshot/filter.png) |
| Search: non-matching commits are dimmed | Showing only `feature/auth` history |
| ![Dragging a branch](screenshot/drag.png) | ![Menu after dropping](screenshot/drop-menu.png) |
| Drag `feature/search` onto another commit | On release, choose rebase or merge |
| ![Conflict bar](screenshot/conflict.png) | ![Editing HEAD's message to amend it](screenshot/amend.png) |
| A merge stopped on conflicts: notice bar with Continue / Abort | Editing HEAD's message in place to amend it |
| ![Interactive rebase window](screenshot/rebase.png) | |
| Interactive rebase: Reword with its message box, Squash into the commit below | |

### Demos

| Keyboard navigation | Search | Drag to rebase / merge | Reorder in interactive rebase |
|---|---|---|---|
| ![Move the selection with ↑↓](screenshot/keyboard.gif) | ![Search as you type](screenshot/search.gif) | ![Menu after dragging a branch](screenshot/dragdrop.gif) | ![Drag a commit to a new place](screenshot/reorder.gif) |

## Usage

| Action | Effect |
|---|---|
| Click a row | Show changed files and a summary with file and line counts. Click the row again to deselect. |
| Click **Commit Message** | Toggle selectable details. Initially collapsed; remembers your choice. Drag the top divider to resize the file list when collapsed. The pencil opens the editor directly without changing your preference. |
| Click Uncommitted changes | Open that worktree's staging popup: Stage / Stage All, Unstage / Unstage All, confirmed Discard / Discard All (staged content is kept), commit message and Commit all staged (N), or ask AI for a commit message |
| Click a file name in details | Open that file's diff for this commit in a draggable window (merge commits diff against the first parent) |
| Click an image file in details | Preview the image at that commit (or the working copy for uncommitted files); deleted images show the previous version. Supports PNG, JPEG, GIF, WebP, BMP, ICO, TIFF and SVG, up to 10 MiB |
| Click ＋/− beside a staging diff line | Immediately stage or unstage a line; consecutive replacements stay together. Click text instead to select just one side |
| Click changed text | Shift-click a range or Cmd/Ctrl-click to toggle across hunks. Stage / unstage selected lines or the current hunk. Esc cancels confirmation, clears selection, then closes |
| Discard selected / Discard hunk | Permanently discard unstaged changes after confirmation, preserving staged content |
| Edit button on HEAD's message | Edit the message and amend it (see [Amending the message](#amending-the-message)) |
| Double-click a row | `git switch` to the row's local branch; if only a remote branch exists, create a local branch tracking it |
| Right-click a row | Open the menu for that commit (or stash, or the uncommitted changes); on a label, the menu targets only that label |
| Right-click another branch label | Choose which branch to update by Merge or Rebase. Click again to confirm. |
| Drag a local branch label onto another row | Choose to rebase onto the target or merge the target in |
| Title bar Fetch / Pull ↓ / Push ↑ | `fetch --all --prune`, `pull --ff-only`, `push` (sets upstream if missing); the numbers are commits behind and ahead of upstream. A push rejected because the branch was rewritten offers a force push (see [Force push](#force-push)) |
| Title bar magnifier, `/` or ⌘F | Open the search bar |

### Keyboard

After clicking the list (or reaching it with `pane.go`):

| Key | Effect |
|---|---|
| ↑ ↓ / `k` `j` | Move the selection |
| PageUp / PageDown, Home / End | Jump a page, jump to start or end |
| Enter | Switch to the selected row's branch (same as double-click) |
| `m` / Shift-F10 | Open the selected row's context menu |
| `/`, ⌘F | Search |
| `n` / `N` | Next / previous search result |
| Esc | Clear the selection |

### Search and filter

![Advanced search results and commit details](screenshot/demo-search.png)

Press `/` or `⌘F`, then **Advanced Search** (**Advanced** in narrow panels). Enter or Search scans available history beyond the graph's 500 commits, without fetching. Shallow clones only include local history. Cancel stops further batches; Load more continues the result list.

Type `author:me after:2026-01-01 file:*.kt -is:merge` or use the filter buttons and Apply Filters, then Search. Different fields combine with AND, repeated alternatives with OR. Quote spaces (`message:"fix login"`); remove a condition with its chip. Try `branch:current is:unpublished` (requires an upstream), `range:v1..v2 change:deleted`, or `is:stash`. Dates include both endpoints, using local committer dates. Select a result for details and diffs. **Show in Graph** opens older history when necessary; **Back to Previous Graph** restores the original view.

- Search matches messages, authors, hash prefixes and label names. Non-matching commits are dimmed, and typing jumps to the first match. Enter/↓ goes to the next match, Shift-Enter/↑ to the previous, Esc closes.
- "Show only \<branch\>" in the context menu shows only that branch's history; the chip under the title removes the filter.

#### Quick Filters and Code Search

![Quick filters on the graph](screenshot/demo-quick.png)

![Code search with matched files](screenshot/demo-code.png)

Use **Quick Filters** in the graph toolbar to combine My Commits (Git user email), Current Branch Only, Unpublished (requires an upstream), Exclude Merge and First Parent. Display options hide remote labels, tags, stashes or other worktrees without removing commits. Reset clears the quick filters.

In Advanced Search, **Code Search** uses case-sensitive Git pickaxe searches. `code:calculateMileage` (`-S`) finds files where the occurrence count changed; moving a string within a file may not match. `diff:"accessToken[[:space:]]*="` (`-G`) matches added or deleted lines with a POSIX extended regular expression. Combine with `branch:develop ext:kt` to narrow the search. Open a matched file to jump to the change. **Search in History** from a file menu or File History fills the path; Blame and Diff Find also fill the line or search text. Review the query before running it.

#### Saved Searches and History

![Saved queries and rolling dates](screenshot/demo-saved.png)

Choose **Save…** to name a query. Keep its dates or replace them with the last 7 or 30 calendar days, recalculated on each run. In **Saved Searches**, run, pin, edit, rename or delete entries. **History** keeps the 20 most recent distinct successful queries. Run one again, save it, remove it, clear the list or pause recording.

Saved searches and history live in Herdr shared state on this computer, separately for each machine and checkout path. No results are stored. Queries with `code:` or `diff:` are never recorded automatically. Explicit saves include the full query as plain text; do not save secrets.

### Diff Viewer 2.0

![Split diff with inline highlights](screenshot/demo-split.png)

- In a commit, staging, Compare or File History, switch between **Unified** and **Split** (before on the left, after on the right). Split wraps long lines. **Words** highlights changed tokens within paired lines. Very large replacements fall back to whole-line highlighting.
- **Find** (Cmd/Ctrl+F) searches displayed lines in this file, ignoring case. Enter / Shift+Enter or the arrows navigate matching lines; Esc closes Find.
- **Collapse** hides context; **+10 context** expands it around each change. **Ignore whitespace** hides spacing-only edits. These Git display options are read-only: **Reset view** restores the original patch for Stage, Unstage and Discard. Changing the patch clears line selections.
- Image changes show **Before** and **After** together when both exist (10 MiB per side). Use **Tree** in multi-file diff windows and Compare to browse collapsible folders; toggle it off or choose **Flat** in Compare to return.

### Stash Manager

![Stash Manager with tracked changes and extra files](screenshot/demo-stashes.png)

Open **Stashes** in the toolbar or right-click a stash or uncommitted row. Search the full shared list by message, branch hint or SHA, even when the graph doesn't show the base. The target is the machine and checkout shown at the top, not the currently focused terminal. **Refresh** after external changes.

- **All tracked**, **Staged**, **Unstaged** and **Extra files** compare different snapshots. Click a file for its diff. **Compare** uses the selected snapshot against HEAD, a branch, live working files or another stash. Extra files are compared only at extra paths.
- **New Stash…** previews the counts. Choose Default, Keep index or Staged only (Git 2.35+). The first two can include untracked files or all files. Including ignored files requires separate consent: Git stores them, possibly including secrets, and removes them from disk.
- **Apply** keeps the source. **Pop** only attempts removal after a successful apply. Neither requests `--index`. If removal fails after applying, **do not apply again**. Inspect `git status` and `git stash list` first. **Create Branch…** starts at the original base, switches and applies without dropping.
- **Restore Files…** writes complete files from the selected snapshot to the working tree only. Local edits and collisions block restoration. Renames leave the old path alone; deletions require confirmation.
- **Rename**, **Drop** and **Clean Up…** affect all linked worktrees. Filter by commit age (30/60/90 days), manually select entries, review and confirm. A changed stack stops the batch; completed removals aren't rolled back.

Manager writes require Python 3.8+ on the repository machine. Rename and removal require file-based Git refs and an unambiguous entry; removing the last entry requires Git 2.27+. **Esc** backs out before writing. A disconnect is not a cancellation.

### Worktree Manager

![Worktrees and status](screenshot/demo-trees.png)

Click **WT / Worktrees** to search, filter and sort checkouts. Status loads in pairs without fetching. Open a Space, inspect changes, compare HEADs or use More for terminal, agent and lock actions. Create from a graph commit, branch or the manager. Removal requires a clean, inactive linked checkout and keeps its branch. Review missing records before pruning.

### Git Blame

![Line attribution and revision](screenshot/demo-blame.png)

Right-click a file or choose **Blame** in File History. Working changes use the indicated committed revision, not uncommitted edits. Select a line (↑/↓ or j/k), click a SHA or press Enter to locate its commit. **Blame Previous Revision** follows the selected line's origin to its parent, using the nearest location for insertions. **Back** returns to the previous view. **Ignore Whitespace** recomputes attribution with `-w`. Ask a running agent to explain the original change on demand.

### File History

![File revisions and diff](screenshot/demo-history.png)

Right-click files in commit details, staging, Compare or Advanced Search results to copy paths, open local files on macOS or browse tracked history. Follow renames uses Git similarity detection. Use Full File, Show in graph, or Cmd/Ctrl-click two versions for a single-file comparison. Restore this version previews replacement at the displayed working path; dirty files require extra confirmation. Conflicts and symlinks are blocked. The index stays unchanged. Requires Bash on the repository machine.

### Recovery Center

![HEAD reflog and recovery actions](screenshot/demo-recovery.png)

Click the history icon in the graph header or choose **View Branch Reflog…** on a local branch in Branch Manager. Browse this worktree’s HEAD or a local branch in batches of 100. Search loaded entries by SHA, branch, actor or message and filter by operation. Compare before and after or compare either available commit with HEAD.

Recover either side as a new local branch without switching, resetting or changing staged files. Checkout is a separate step. Reflogs expire and cannot restore uncommitted files or pruned objects. Non-files backends such as reftable only show the recorded after SHA.

### Branch Manager

![Branches and tracking status](screenshot/demo-branches.png)

![Review merged branch candidates](screenshot/demo-cleanup.png)

Click the branch name in the Git Tree header (also available on detached HEAD). The **Branches** window lists all local and remote-tracking branches, even outside the loaded graph. **Refresh** reads local Git data; use Fetch to update tracking refs. Opening the list does not contact a server.

- Search names, upstreams, SHA, author or commit subject. Filter by location, favorites, merge status, missing upstream (**Gone**), **No upstream**, worktree or **Stale** (last commit over 90 days ago). Sort by last update, name, ahead or behind. Current branch first, then ★ favorites. Select a row to see its full ref, commit and worktree below.
- **Merged into** chooses the target for Git ancestry checks, not a merge operation. The target itself is excluded from both merge filters. Squash merges may still appear unmerged. The initial target prefers the remote default, then main/master, current or another available branch. Linked worktrees share favorites, sorting, filter and target per machine and repository.
- Double-click or press Enter to check out a branch. Right-click or use **⋯** for graph navigation, compare, create, local rename, upstream settings, merge, rebase, deletion and applicable GitHub/GitLab actions. Renaming does not rename the remote. For branches in another worktree, jump to its open Herdr tab or copy the path. Individual remote branches can be fetched or checked out with tracking. Remote deletion checks the expected SHA; local deletion uses `git branch -d`.

Right-click a branch **label** in the graph or a row in **Branches**. With `feature/login` checked out and `develop` selected, **Update current branch** changes `feature/login`. **Update selected branch** switches to `develop` before integrating and stays there. Confirm the direction with a second click; rebase rewrites the branch being updated. Auto switch requires a clean worktree (including untracked files) and is disabled for branches checked out elsewhere. Remote-tracking branches only offer the first group. Neither action pushes or auto-stashes. If Git stops, check the current branch and resolve or abort the operation.

![Merge or rebase in either direction](screenshot/demo-branch-integration.png)

**Clean Up…** lists all local branches against the **Merged into** target, regardless of the list filter. Select individual rows or **Select eligible**, then **Review** the names and tips before **Confirm delete**. A missing upstream, no upstream or a commit over 90 days old (highlighted date) is not proof of a merge. Only branches whose tips are ancestors of the target qualify. Squash merges may not qualify.

Current, default, target, checked-out and favorite branches are excluded. **Protect** saves exact names and trailing-`*` prefixes per repository and machine (defaults: `main master develop release/* hotfix/*`). Editing it clears the selection. Cleanup rechecks eligibility and tips, then runs `git branch -d` one branch at a time. Git can still refuse based on HEAD or upstream. The batch stops at the first failure; earlier deletions are not rolled back. No force deletion, fetch or remote deletion.

### Tag Manager

![Tag versions and actions](screenshot/demo-tags.png)

Click **Tags** in the graph header or switch from **Branches**. Search all tags by name, message, tagger or SHA, independent of the graph limit. Sort by **Version** (numeric components and prereleases), **Name** or **Date** (UTC, falling back to commit date for lightweight tags). Double-click or press Enter for details. A remote listing alone does not include dates or messages.

- **+ New Tag** or **Create tag here…** opens a form. Choose a branch, tag or commit SHA and review the resolved commit. Lightweight tags point directly at it; unsigned annotated tags require a message. Push is opt-in. A failed push keeps the local tag; **Retry Push** does not recreate it.
- **Refresh local** never contacts the server. Select a remote and click **Check remote**. Results are cached for one hour; **Refresh remote** bypasses the cache. Unchecked or failed lookups are not evidence that a tag is local only. **Conflict** means the tag object IDs differ, even if both point to the same commit.
- Right-click or use **⋯** to push, fetch a remote-only tag or confirm deletion. Remote deletion requires a checked version. Combined deletion is available only for identical objects and removes the remote first. Nothing force-overwrites a tag. Push and remote deletion require one matching fetch/push URL. Remote changes invalidate the cached list; check again to refresh it.
- **Compare with Previous Tag** looks for a reachable earlier release, preferring the same prefix and excluding the same commit. Use **Select for Compare** on one tag and compare from another to override the choice. Also available: compare with HEAD, show in graph, create a branch, detached checkout, copy names and SHAs, and open GitHub/GitLab tag pages on recognized remotes. Fetch a remote-only tag before using local history actions.

### Release Hold

![Release holds for pending UAT](screenshot/demo-holds.png)

- Right-click the **two-parent merge into trunk** → **Hold for Release…**, or open **Tags → Holds → + New Hold**. Check the merge SHA, label and reason. The label defaults to the source branch's Jira IDs, or to the branch name without one; edit it if needed. `feature/JXDC-3801_login_fix` becomes `hold/1222_JXDC-3801` on December 22. The date marks the first hold, not an expiry.
- **Push tag to origin** starts checked. This can trigger tag pipelines. An existing name is never replaced; the form offers a numbered name for you to review. A merge can have only one hold. When origin is configured, creation checks it for duplicates even for local-only holds. A failed push keeps the annotated local tag; use **Retry Push**.
- Local `hold/` labels are orange. Right-click one for details, **View Changes** against the first parent, or **Open Hold Manager**. Search by date prefix, Jira ID, SHA or local annotation. **Refresh origin** checks the shared tags; fetch a remote-only tag to read its reason. Previous release selection ignores holds.
- After UAT passes, choose **Unhold** and confirm the deletion scope. Matching tags are removed from origin first, then locally. A tag on just one side is removed only there. Conflicting objects or a changed preview stop deletion. Other clones keep their own local tags. No release branch is created, reverted or restored.

### Release Line

![Preview the next version before cutting it](screenshot/demo-release-preview.png)

![Review held merges to revert](screenshot/demo-release-exclude.png)

![Select merges to restore](screenshot/demo-release-line.png)

![Review the target, order and expected conflicts](screenshot/demo-release-restore.png)

![A batch stopped on a conflict](screenshot/demo-release-stopped.png)

- Open **Tags → Holds → Release Line…**, or use a branch's menu in **Branches**. Choose the trunk once per repository, then the release branch or tag. **Compare with** is optional; choose the previous version.
- Each two-parent trunk merge is shown as **Included**, **Excluded**, **Restored** or **Not in line**, following reverts and cherry-picks in the commit history. A cherry-pick without `-x` is matched by author, author time and title. Anything less certain is listed under **Needs review**.
- **Create Release…** in **Tags → Holds** starts from your saved trunk or local `trunk`. In **Release Line**, set **Line** and optionally **Compare with** first to choose another starting point. The preview compares expected conflicts and suggests a cut when possible. Choose a commit, enter a new branch name and worktree path, then confirm. The new line opens without switching your original checkout.
- **To restore**, continue the previous version and choose the checked-out release branch as the line. **Select Suggested** picks trunk merges that this line lacks and nobody holds; click a row or press Space to change it. **Restore…** shows the target, order and expected conflicts. Confirm once more to run `git cherry-pick -x -m 1`, oldest first. Nothing is pushed.
- **When it stops on a conflict**, the same [bar](#conflicts) as in the main view appears. Resolve, then Continue with the rest. You can close the window and go on later.
- **Exclude → Select Suggested** selects held merges still present, except previous shipments and uncertain comparisons. Refresh origin in Holds first for shared tags. Click rows or press Space to adjust. **Review Exclude** shows the target, newest-first order and expected conflicts. Confirm to run `git revert --no-edit -m 1` on the original merges. This never removes Hold tags. Switching between Exclude and Restore clears selection.
- **Afterwards**, check the result with the same comparison, then build and test.
- Confirm **Excluded in …, included now**: these were left out last time and have no hold now. **Only on …, not in this line** lists fixes made directly on the previous release; bring them back to the trunk if they are still needed.
- Check **On Hold but included** first. **Already shipped, still on Hold** lists holds that may need Unhold. Also read **Other commits**: a restored change with a rewritten message appears only there.
- **Copy Report** copies Markdown. Paste it somewhere lasting if the release branch will be deleted.
- Batches require a clean tracked worktree on a local branch other than trunk. Nothing is automatically pushed. The conflict estimate needs Git 2.45 or later. Only the latest 500 two-parent trunk merges are listed; squash merges are unsupported. Build and test before pushing.

### AI Release Notes

![Release notes editor with a handwritten sample](screenshot/demo-release.png)

The sample notes were entered manually, not generated by an agent.

Right-click a local commit tag in **Tags** → **Generate Release Notes…**. **To** is the selected tag; **From** defaults to the previous reachable version. Search either picker by tag name or commit SHA to change the range. If there is no previous version, choose a starting tag manually. Two different local commits with new history on the target are required. **View changes** opens the direct comparison; a warning flags divergent histories.

Choose **Developer Changelog**, **QA Notes**, **User-facing Notes**, **GitLab Release** or **GitHub Release**. **Generate** rechecks both tags and sends the pinned commit range to the displayed Herdr agent running in this repository. No agent is contacted on open. Without one, you can still write and copy Markdown. The prompt asks for local, read-only analysis, not a release or push.

Use **Cancel AI**, **Regenerate**, **Undo generation** and **Copy Markdown**. Generation replaces the editor only on success. Switching formats or tags keeps separate drafts until the window closes. Review the draft before sharing; nothing is automatically published. AI responses are limited to 64 KiB and 10 minutes.

### Compare commits and branches

![Compare a tag with HEAD](screenshot/demo-compare.png)

- Right-click the first commit → **Select for compare**, then right-click another → **Compare with selected**. Alternatively, ⌘-click (Ctrl-click) each commit in order. The first commit is pinned by SHA; × clears it.
- Right-click a commit, branch or tag → **Compare with HEAD**, **Compare with working tree** or **Compare with branch…**. The clicked revision is on the left. Search either side for local branches, remote-tracking branches or tags; **⇄** swaps sides. **Refresh** re-reads refs and the working tree without fetching or switching branches.
- **Direct** compares the two tips (`git diff A B`). **Since merge base** shows what the right side introduced since the common ancestor (`git diff A...B`). The commit count is for `A..B` in either mode. Working Tree uses Direct only and includes staged, unstaged and non-ignored untracked files. Line totals exclude untracked and binary files.
- Click a file or use ↑/↓, `k`/`j`, Home/End to browse read-only diffs. Esc goes back or closes the window. With an agent available, **Ask *agent* to review** sends the resolved comparison range for review in its terminal. Working Tree content is live.

### Context menu

Commit:

- Copy commit SHA
- Select for compare / Compare with selected, HEAD, working tree or branch
- Show only \<branch\> / Show all branches
- Create a pull request (GitHub) or merge request (GitLab) without an agent
- Ask *agent* to create a pull request (GitHub) or merge request (GitLab) for the branch
- Cherry pick (merge commits get `-m 1`), Revert
- Create branch here (inline), New Worktree… (Worktree Manager form), Create tag here… (Tag Manager form)
- Hold for Release… (only on merge commits with two parents; see [Release Hold](#release-hold))
- Interactive rebase \<branch\> onto \<sha\>… (see [Interactive rebase](#interactive-rebase))
- Checkout \<sha\> (detached HEAD)
- Reset the current branch to this commit: soft, mixed, hard
- Delete a local branch (asks again to use `-D` if unmerged), or delete it together with the same-named branch on origin
- Remote branches: check out as a tracking local branch (switches to it if a local branch of that name exists), or delete the branch on the remote
- Tags (except `hold/`): push to origin (the first remote if there is no origin), delete the local tag, or delete it on the remote too

Stash: Apply uses the selected SHA. Pop applies that SHA and removes the entry only on success. Pop and Drop check the slot and SHA; refresh if the list moved. Copy stash SHA remains available. Editing a message checks the entire stack and backs up the original reflog before replacement. Pop, Drop and editing require Python 3.8+ and file-based Git refs on the repository machine. After an interruption, check the stash list and working tree before retrying; the original reflog may remain as `git-tree-backup-*` in the Git common directory.

For a conflicted working file, choose **Resolve Conflicts…** to open the [conflict window](#conflicts), or **Mark as Resolved…** to stage the current file or its deletion after confirmation. Suspected conflict markers trigger an extra warning. This does not continue a merge or rebase.

Uncommitted changes: Ask *agent* to commit, Stash all changes (`git stash push --include-untracked`), Discard all changes (`git reset --hard HEAD` then `git clean -fd`: untracked files are deleted, ignored files are kept).

**Ask *agent* to commit** (named after the agent, e.g. "Ask Claude Code to commit") types a prompt into that agent's terminal (with `hc send`) and moves focus there. The prompt asks it to read the changes with `git status` and `git diff HEAD`, stage what belongs to the work, commit with a message in the style and language of `git log`, and not push. The agent is the focused pane's, else the most recently active agent in this space whose folder is inside the repo. Without one, the item isn't shown.

**Ask *agent* to create a pull request / merge request** appears for each branch on the row (only the one right-clicked, if it was a branch label) whose remote is on GitHub or GitLab, judged from the remote URL's host. A remote branch uses its own remote; a local branch uses origin, else the first such remote. The prompt asks the agent to work out the repository's main branch (the remote's default branch) and target it, push the branch if needed, write the title and description from its commits in the language of `git log`, and create it with `gh pr create` or `glab mr create`. The agent is chosen as for committing.

In the menu, ↑/↓ move, Enter runs, Esc closes. Actions that lose data or affect others (hard reset, discarding changes, detached checkout, deleting remote branches or tags, dropping a stash) need two clicks.

### View a GitLab MR or GitHub PR from a branch

![Open MR actions](screenshot/demo-provider.png)

Offline UI example using fictional GitLab data. No request was sent.

Right-click a branch label to check for open requests. If the branch or remote is ambiguous, use **Choose branch / remote…** first. **View MR on GitLab** / **View PR on GitHub** and **Copy MR URL** / **Copy PR URL** appear only for confirmed open requests, including drafts. Closed and merged requests are excluded. Choose by target branch when several match. Branch, commit and repository web links work without CLI login.

The first lookup fetches open requests for the project. Branches on the same remote share the result in memory for **one hour**, even when there are no matches. There is no background polling. Pushes and changes to remote-tracking branches invalidate cached results. If you opened, closed or merged a request on the web or switched CLI accounts, click **↻** in Git Tree and reopen the branch menu to check immediately. Failed lookups are not cached.

- Sign in with `glab auth login --hostname gitlab.com` (substitute your self-managed host) or `gh auth login --hostname github.com`. Git Tree uses the CLI session and never asks for or stores a PAT. The menu offers installation or login help when needed.
- Remote branches use their own remote. Local branches use their upstream remote and branch name. Without an upstream, choose among available remotes. HTTPS, SSH and GitLab subgroups are supported. If a custom host is not recognized, run `git config --local gitTree.code.example.com.provider gitlab` (replace the hostname; `github` also works), then refresh with ↻.
- For a remote Herdr machine, install and sign in to the CLI on the machine hosting the repo. Lookups run there; browser and clipboard actions stay local.

### Create a GitLab MR or GitHub PR

![Draft merge request form](screenshot/demo-request.png)

Offline UI example using fictional GitLab data. No request was sent.

Right-click a source branch. If the lookup succeeds and finds no open request, choose **Create Merge Request…** or **Create Pull Request…**. The menu may say **Push & Create…** for a branch with no remote-tracking ref. The form checks the actual remote before offering a push. This is separate from asking an agent to create a request.

1. Search **Target branch** for a branch in the source project or its direct parent. To compare against the parent, add its Git remote first. A local branch uses its selected upstream name; a remote label uses the remote commit, not a local namesake. **View changes** shows the committed diff from the merge base, excluding staged and unstaged edits. Missing commits may be fetched without checking out a branch.
2. Edit the title (prefilled for a single commit) and Markdown description. Choose a template from the target branch or ask a running repository agent to draft both fields. The draft prompt requests no push or creation. Git Tree saves the form locally for this source, restores it on reopening, and clears it after creation. Check the comparison again if the branch moved.
3. Optionally select assignees, reviewers, labels, a milestone or **Create as draft**. GitLab also offers squash and source deletion after merge where supported. GitHub applies metadata after creating the PR; if that step fails, use the returned link rather than creating another PR.
4. Review the destination, then choose **Create**. If unpublished commits need pushing, confirm the exact source and destination separately. Git Tree never force pushes. It checks for duplicate open requests and changed branch tips independently of the menu cache. Sync behind or diverged branches first. After a network error, check the remote before retrying.

**Rules…** saves target preferences for new drafts. Enter one rule per line, for example `feature/* -> develop`, `hotfix/* -> main` or `* -> develop`. The first matching exact name or prefix wins, then the repo default (`*`), last selected target, provider default and remote HEAD. An existing draft keeps its target.

### Committing from the staging popup

![Staged and unstaged files with commit draft](screenshot/demo-staging.png)

![Partial staging from an unstaged diff](screenshot/demo-partial.png)

After opening a file in **Uncommitted changes**, press Esc to close the diff and return focus to the file list. Press Esc again to close the popup.

Filter either list by path. Use checkboxes or Cmd/Ctrl-click to toggle files and Shift-click for a range. Changing the filter clears selection. **Stage visible** and **Unstage visible** only affect matching files; conflicts cannot be staged here. Clicking a filename still opens the diff, or the [conflict window](#conflicts) for a conflicted file.

**Commit all staged (N)** uses the entire index (N files), including hidden files. Drafts are saved locally in Herdr by machine, worktree and branch (commit when detached). Closing the window or failing a hook preserves the draft. **Clear draft** removes it. When HEAD or staged content changes, regenerate or review and acknowledge the draft before using it. AI reads a fixed staged snapshot.

**Amend previous commit…** previews HEAD and warns about published history using local remote-tracking refs. Confirm with the original message or the draft. Using the original leaves an unused draft intact; successfully committing a draft clears it. Neither operation stages additional changes or pushes.

**Ask *agent* for commit message** sends a draft-only request to the main pane's AI captured when the popup opens. The popup stays open with a loading indicator; the returned summary and body fill **Commit message** for review before you press **Commit all staged (N)**. The AI reads staged changes and follows the repository's message style, without staging, committing or pushing. No staged changes or no running target disables the button. **Cancel** uses herdr-core's agent-aware interrupt (Esc for agents reporting status) and waits for confirmation that the task stopped. If it is still working or the interruption fails, the popup shows the error and allows Cancel to retry. The original draft is preserved and late results are ignored. The context menu's **Ask *agent* to commit** still performs the existing commit workflow.


### Conflicts

When a merge, rebase, cherry-pick or revert stops on conflicts, a bar under the title names the operation and the number of conflicted files:

- **Open Changes**: opens the staging popup. Click a conflicted file or **Resolve…** to resolve it there, or edit it elsewhere and choose **Mark as Resolved…**.
- **Continue**: enabled once all conflicts are resolved and staged; uses the message git prepared, without an editor. Merges finish with `git commit --no-edit`.
- **Skip _SHA_** replaces Continue when a cherry-pick has no conflicts or tracked changes. Check that the resolution is what you want. Skip omits this commit and resumes any remaining picks. Untracked files are not staged. If tracked edits are unstaged and nothing is staged, use **Open Changes** to review them first.
- **Abort**: abandons the operation. If a batch already made commits, it first shows how many will be removed; press again to confirm.
- **Batch progress**: when several commits are picked or reverted at once, the bar shows how many are done and left, including batches started in a terminal.
- **Stop Here** keeps the finished commits and ends the batch. It appears when you committed this one yourself, since Git can no longer rewind and Abort is disabled; or when a local file blocks this one. In that case there is no Continue, because Git would skip it without a warning. Move the file, then run the rest again.

![Empty cherry-pick with the commit to skip](screenshot/demo-empty-pick.png)

**Resolve…** handles one file at a time:

![Choosing a side and editing the result](screenshot/demo-conflict.png)

- **Accept Current**, **Accept Incoming** or **Accept Both** fills in the selected conflict. You can also edit the result directly. During a rebase, Current is the branch you are rebasing onto and Incoming is your commit being replayed; the headings say so.
- **Ask *agent* to resolve** sends the file's current text, including unsaved edits, to the repository's running agent. Suggestions with a short explanation only fill in the editor. Conflicts it cannot decide, or that you changed meanwhile, are left alone. **Undo AI** restores the previous text.
- **Save** writes the file and keeps it conflicted. **Save & Mark as Resolved** also stages that file, once no conflicts are left. Neither continues the operation. If the file, HEAD or index changed since it was read, nothing is written.
- If one side deleted the file, keep it or choose **Delete File…**.
- Text files up to 1 MiB in UTF-8 with consistent line endings are supported. Resolve others in your editor. Requires Bash on the repository machine.

![AI suggestion to review](screenshot/demo-conflict-ai.png)

### Amending the message

Select the HEAD commit and an edit button appears at the top right of its message. Click it to edit the message in place:

- ⌘Enter or **Amend** saves, Esc or **Cancel** leaves the message as it was.
- It runs `git commit --amend --only --allow-empty -m <message>`, which changes the message alone: files you have staged stay staged and are not added to the commit. A commit with no file changes can be reworded too.
- An empty message is refused, and an unchanged one just closes the editor.
- Before amending, HEAD is checked again. If it moved (a commit made in a terminal meanwhile), nothing is amended.
- The button is hidden on other commits and while a merge, rebase, cherry-pick or revert is stopped on conflicts.
- If the commit was already on the upstream, the notice says so; Push then offers a [force push](#force-push) to replace it there.

### Interactive rebase

Right-click a commit below HEAD and choose **Interactive rebase \<branch\> onto \<sha\>…**. A window lists every commit after it, newest first, each with an action dropdown that starts on Pick:

| Action | Effect |
|---|---|
| Pick | Keep the commit as it is |
| Reword | Keep it and edit its message in the box under the row |
| Squash | Meld it into the commit below; git keeps both messages |
| Drop | Remove the commit; the row is struck through |

**Reorder** commits by pressing and holding a row (anywhere outside its action menu): after a moment, or as soon as you move, the row lifts and follows the pointer. The other rows slide out of its way as you drag, so the list always shows the order you'll get. Release to keep it; Esc or releasing outside the window puts every row back. Near the top or bottom edge the list scrolls. The rebase replays the commits in the order shown, oldest at the bottom.

- **Start rebase** runs `git rebase -i --autostash` with your choices, without opening an editor. Uncommitted changes are stashed first and restored after.
- Start stays disabled, with the reason shown, while the oldest commit is set to Squash (nothing below it to meld into), a reworded message is empty, or the range contains a merge commit.
- If any commit is set to Drop, Start needs a second click.
- When the rebase succeeds, the window stays open: a green line at the top reports the result, and the list reloads with the rewritten commits, all set back to Pick, ready for another pass. Close it with Close, × or Esc.
- If the rebase stops on conflicts, the window closes and the conflict bar takes over with Continue and Abort.
- If some of the commits are already on the upstream, the window says so before and after the rebase; Push then offers a [force push](#force-push).
- The menu item appears only on a branch (not a detached HEAD), for a commit that is an ancestor of HEAD in the loaded history, and while no merge, rebase, cherry-pick or revert is stopped.

### Force push

![Diverging commits before force push](screenshot/demo-force.png)

When **Push ↑** is rejected because the upstream has commits your branch doesn't (usually after amending or rebasing commits you had already pushed), a dialog opens instead of the error:

- It shows how many commits the branch is ahead and behind, and lists the upstream commits a force push would remove (the first 8, then a count).
- **Force push** pins the previewed local and upstream commits. Git checks the remote branch against that exact SHA, even after a background fetch. If the branch or destination changes, preview again.
- **Cancel** or Esc leaves the remote as it is.
- If the upstream only has commits you're missing (nothing to replace), the usual "Pull (or rebase) first" error shows instead.

## Refreshing

- The repo comes from the focused pane's cwd, falling back to the space's folder. Spaces on remote machines work too; git runs on that machine.
- While the window is in front, refs and HEAD are checked every 2 seconds, and the log reloads only when they change. `git status` runs only after `watchFolder` sees file changes, plus every 30 seconds as a fallback; remote repos can't be watched and are polled every 6 seconds.
- All reads use `--no-optional-locks` and never write to `.git`. Git commands that reach a remote set `GIT_TERMINAL_PROMPT=0`, so they fail instead of hanging when credentials are needed.
- `↻` in the title bar refreshes manually.

## Install

The mod opens its own menus and diff windows under the name `git-tree`, so the folder must be named `git-tree`:

```sh
git clone https://github.com/timlu33/herdr-kraken.git ~/.config/herdr-app/mods/git-tree
```

## Opening

`mod.json` is `{ "place": "none", "focusable": true }`, so Herdr doesn't add it to a layout automatically. Choose one of these:

### As a side panel beside Files and Changes (recommended)

Git Tree then sits in the right-hand panel of Herdr's default layout, with a **Git Tree** button at the top right of the tab bar next to Files and Changes. Click it to show the panel, click again to hide it; each space remembers which panel it had open. Herdr's own tab bar only offers Files and Changes, and shipped layouts and mods are read-only, so this takes a clone of each:

1. Clone the layout and the tab bar (`layout.clone` also switches to the clone):

   ```sh
   herdr-app do layout.clone '{"name":"main","as":"my-main"}'
   herdr-app do mod.clone '{"name":"sheet-tabs","as":"my-tabs"}'
   ```

2. In `layouts/my-main.json`, point the `tabs` block at the clone (`"mod": "my-tabs"`) and add Git Tree to the `children` of the `panel-body` stack, after `changes`:

   ```json
   { "id": "git-tree", "type": "block", "content": { "mod": "git-tree" } }
   ```

3. In `mods/my-tabs/main.js`, offer the panel and draw its button after the Changes one:

   ```js
   const enabled = [...(shared("workspace.panels") ?? ["files", "changes"]), "git-tree"];
   // ...
   .when(panelIcons, el => el.child(panelButton("git-tree", "Git Tree", "mods/git-tree/git-tree.svg")))
   ```

   The button runs `layout.select {stack: "panel-body", child: "git-tree"}` and `layout.show {id: "panel"}`, as Files and Changes do. If the tab bar gets crowded, add the button's width (about 86 px with its label, 32 as an icon) to `panelWidths` and `iconWidths`, which decide when labels shrink to icons.

4. Check both: `herdr-app check ~/.config/herdr-app/mods/my-tabs` and that `layouts/my-main.error` doesn't appear.

### Quickly, without changing a layout

- Command palette: **Git Tree** opens it in a new tab.
- From a shell:

  ```sh
  # As a pane to the right of the current pane
  herdr-app do pane.split --direction right --mod git-tree

  # Or as a new tab
  herdr-app do tab.new --mod git-tree
  ```

## Files

See the [developer documentation (Traditional Chinese)](docs/README.md) for architecture, decisions, safety checks, testing and the roadmap.

| File | Purpose |
|---|---|
| `main.js` | Main view, selection, commit actions and Fetch/Pull/Push |
| `core/` | Repository context, refresh, polling and overlay lifecycle |
| `git/` | Shared Git read options and execution, log and file-stat parsers, worktree status and stash operations |
| `graph/` | Lane layout, label geometry, drawing, search, quick filters, keyboard and dragging |
| `search/` | Full-history search, query syntax, filters, result details, and saved and recent searches |
| `views/` | Toolbar, commit details, conflict banner, file context menu and shared menu scrolling |
| `menu.js` | Context menu and drop menu; opened as a popup of the same mod (`props.menu`) |
| `providers/provider-menu.js`, `providers/` | Remote and branch resolution, CLI lookups, branch checks, push and MR / PR creation |
| `providers/request.js`, `providers/request-view.js`, `providers/request-form.js` | MR / PR form, target rules, preview and draft lifecycle |
| `refs/` | Branch and Tag Managers, Release Hold, release notes, preferences, version sorting and local/remote actions |
| `recovery/` | Reflog browsing, comparisons and branch recovery |
| `stash/` | Shared stash list, snapshot comparisons, previews, restoration and cleanup |
| `history/` | File history, blame and restore |
| `remote/` | Force push preview and execution |
| `trees/` | Worktree manager and maintenance |
| `compare/compare.js`, `compare/compare-view.js`, `compare/compare-git.js` | Comparison window, revision selection and read-only Git comparisons |
| `diff/diff.js`, `diff/diff-*.js`, `diff/pickaxe.js` | Shared diff controls, split layout, highlighting, image comparison, file tree and Code Search matches |
| `staging/work.js` / `staging/work-git.js` | Worktree staging popup and per-file Git operations |
| `staging/partial.js` | Single-line/hunk patches and guarded Git apply |
| `staging/conflict.js`, `staging/conflict-view.js`, `staging/conflict-text.js` | Conflict window, conflict marker parsing and applying suggestions |
| `staging/resolve-git.js` | Conflict file checks, guarded writes and staging |
| `ai/ai-commit.js` | Shared Ask *agent* to commit prompt, target selection and dispatch |
| `ai/ai-draft.js`, `ai/ai-request.js`, `ai/ai-release.js`, `ai/ai-conflict.js` | Draft-only commit, MR / PR, release notes and conflict prompts, structured results and cancellation |
| `rebase/rebase.js` | Interactive rebase window; opened as a window of the same mod (`props.rebase`) |
| `mod.json` | Placement settings and the command palette entry |
| `git-tree.svg` | Icon |
| `screenshot/` | Screenshots and demos for the README |

## Limits

- Loads 500 commits at a time; "Load 500 more" adds more. Stashes based on unloaded commits are not drawn.
- The diff window shows at most 5000 lines, 2000 characters per line.
- Partial actions require complete staged or unstaged text diffs. Conflicts, binary files, symlinks, truncated and stale diffs are unsupported. Select the whole replacement if a missing final newline prevents splitting it.
- Interactive rebase has no fixup or edit (stop to amend) action, and doesn't cover ranges with merge commits. Reordering commits that touch the same lines can stop on conflicts.
- Right-click label hit-testing estimates monospace widths (CJK and emoji count as two cells). With very different fonts it may miss; the menu then lists all branches on the row.
- Other worktrees aren't watched: their rows update with the slow status fallback (about 30 seconds, 6 on a remote machine) or when the current worktree changes.
- Menu and search icons use SVGs from `mods/workspace-chrome/`, a shipped mod.

## Check

```sh
herdr-app check ~/.config/herdr-app/mods/git-tree
```

## License

[MIT](LICENSE)
