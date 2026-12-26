# Git 物件研究：Stash 快照、reflog 刪除與連結工作樹

**讀取內容看物件 ID，移除清單項目看 reflog，套用變更看目標工作樹。** 三者不能互相替代：同一個物件可在清單出現兩次，兩份工作樹也可以指向同一個提交。

以下分開記錄 Git 上游 `v2.54.0` 的文件與實作、在 macOS `git version 2.54.0 (Apple Git-157)`、`sha1`、`files` 上的實驗，以及對 Git Tree 的設計推論。文末附完整重現指令。這些是隔離儲存庫中的 Git CLI 觀察，不是 Herdr 操作結果；當時的 [Stash Manager 提案](../adr/0011-stash-manager.md)後來已採納。

## 一、只比較 Stash 與第一個父提交，會漏掉什麼？

[git-stash 的物件說明](https://github.com/git/git/blob/v2.54.0/Documentation/git-stash.adoc#L291-L306)描述基底與 index。要知道 `-u` 收進的檔案在哪，還要看 [`do_create_stash`](https://github.com/git/git/blob/v2.54.0/builtin/stash.c#L1429-L1571) 和 [`save_untracked_files`](https://github.com/git/git/blob/v2.54.0/builtin/stash.c#L1234-L1272)：Git 另用暫存 index 寫出一棵樹，再建立**沒有父提交**的 `U`。圖中箭頭指向父提交，不是 Diff 方向。

```mermaid
flowchart TD
    S["S：Stash 的追蹤檔快照"] -->|第一父| B["B：建立時的 HEAD"]
    S -->|第二父| I["I：index 快照"]
    S -.->|可選的第三父| U["U：未追蹤檔，可能含忽略檔"]
    I -->|唯一父| B
```

**實驗 1。** 將 `tracked` 的 `base` 改成 `staged` 並暫存，再加一行 `unstaged`；另建未追蹤的 `extra` 和被忽略的 `ignored`。用 `-u` 建立 `alpha`。`rev-list --parents -1` 的三列依序為 `S B I U`、`I B`、`U`。以下是同一筆 `alpha` 的結果：

| 想讀的內容 | 比較兩端 | 實際輸出摘要 |
| --- | --- | --- |
| 追蹤檔淨變更 | `S^1` → `S` | `tracked` 加 2 行、刪 1 行 |
| 已暫存 | `S^1` → `S^2` | `tracked` 加 1 行、刪 1 行 |
| 未暫存 | `S^2` → `S` | `tracked` 加 1 行、刪 0 行 |
| 額外收進的檔案 | 空樹 → `S^3` | `A extra` |
| 反例：把第三父當成專案樹 | `S^1` → `S^3` | 除了 `A extra`，還出現 `D .gitignore` 和 `D tracked` |

後兩筆刪除是比較端點選錯，不是使用者刪檔。對標準的 `U` 用 [`diff-tree --root`](https://github.com/git/git/blob/v2.54.0/Documentation/git-diff-tree.adoc#L36-L44) 即可從空樹比較，不必寫死空樹雜湊。下一次以 `-a` 建立 `beta`，其第三父只列出先前留下的 `ignored`。

**界線與建議。** 先解析所選 `S` 的完整 ID 與父列表；沒有第三父就沒有這組快照，已列出第三父但讀取失敗則不能當成空清單。`U` 本身沒有逐檔標記當時是否被忽略。上表的暫存語意以一般整份 `push` 為例；[`--patch`、`--staged`](https://github.com/git/git/blob/v2.54.0/Documentation/git-stash.adoc#L167-L230) 只保存選取的內容，不能從中反推出當時所有本機修改。尤其 `--patch` 的 index 與選入的工作樹片段可能不同。

[Graph](../../git/log.js#L25-L32) 只以第一父定位，[基底未載入就不畫](../../graph/layout.js#L1-L21)；[Graph 詳情](../../main.js#L168-L186) 也只查第一父差異。[搜尋詳情](../../search/detail-git.js#L7-L38) 則另讀第三父，並把 `sourceHash` 留給檔案。依 [ADR-0011](../adr/0011-stash-manager.md)，管理器應沿用後者的物件來源，不把 Graph 畫出的列當完整清單。

## 二、核對過 `stash@{0}`，為何仍可能刪錯？

[`refs/stash` 指向最新一筆](https://github.com/git/git/blob/v2.54.0/Documentation/git-stash.adoc#L45-L50)，先前的項目由這個 ref 的 reflog 定位，並不是沿 `S^1` 往回走。`stash@{n}` 是由新到舊數的**位置**。完整物件 ID（OID）能固定內容，卻不一定能唯一識別一次入列。

**實驗 2。** 保留 `alpha` 的 OID `S`，再加入 `beta`，最後用 `git stash store -m replay "$S"` 把同一物件重新放到頂端。以下以訊息代替長 OID，`T` 代表 `beta`：

| 時點 | `stash@{0}` | `stash@{1}` | `stash@{2}` |
| --- | --- | --- | --- |
| 選取時 | alpha · S | — | — |
| 加入 beta | beta · T | alpha · S | — |
| 再放入 S | replay · S | beta · T | alpha · S |

第二列對原位置執行 `reflog delete --dry-run --verbose`，Git 回報 `keep On main: alpha` 和 `would prune On main: beta`，沒有真的刪除。第三列連「位置 0 加 OID S」都跟選取時一樣，原始 `alpha` 卻已移到位置 2。這是依序操作重現的身分歧義，不是同時寫入的壓力測試。

**Git 提供哪些保證？**

- [`stash drop`](https://github.com/git/git/blob/v2.54.0/builtin/stash.c#L763-L780) 呼叫 [`reflog_delete`](https://github.com/git/git/blob/v2.54.0/reflog.c#L520-L566)，按指定位置計算要移除的記錄。`--rewrite` 修補後一筆的舊 OID，`--updateref` 在頂端被移除時更新 ref；[兩者都不接受預期項目的 OID](https://github.com/git/git/blob/v2.54.0/Documentation/git-reflog.adoc#L8-L21)。[files 後端會鎖 ref](https://github.com/git/git/blob/v2.54.0/refs/files-backend.c#L3503-L3513)，但不會替先前另一個 CLI 呼叫保留預覽結果。
- [`update-ref -d <ref> <old-oid>`](https://github.com/git/git/blob/v2.54.0/Documentation/git-update-ref.adoc#L35-L55) 能「比對後刪除」整個 ref，不能只刪中間一筆。即使頂端 OID 相同，也無法證明下方清單沒變。不能拿它取代一般的 Drop。

**Git Tree 現況。** [選單](../../menu.js#L68-L78)、[改名入口](../../main.js#L119-L166) 與 [Python 寫入流程](../../git/stash.js#L5-L78) 有不同的核對範圍：

| 操作 | 寫入與失敗邊界 |
| --- | --- |
| Apply | 在指定目錄以完整 OID 執行 `stash apply`，不要求該筆仍佔原位置，不移除來源。 |
| Pop | 先核對位置，再**不持鎖**套用 OID；失敗不進入移除階段，工作樹仍可能有衝突。成功才按 Drop 流程重驗；若位置已變，回頭檢查工作樹及清單，**不要再套用一次**。 |
| Drop | 選單二次確認；取得 ref 與 log 的 `.lock` 後重讀，核對 ref 頂端及指定位置的 OID。不是整份清單比對，也沒排除重複 OID。 |
| Rename | 核對[清單順序、每筆 OID 與 reflog 訊息](../../core/refresh.js#L166-L167)，要求目標 OID 只出現一次，拒絕含 `gpgsig` 的提交。保留標頭，以新訊息寫出新物件並修補相鄰記錄。 |

[實作](../../git/stash.js#L50-L71) 在仍有記錄時先備份原 log，再依序替換 log 和 ref。驗證 log 或替換 ref 拋錯會嘗試還原 log；最後驗證頂端成功才刪備份。**不是跨兩個檔案的原子交易**，程序中斷或最後驗證失敗不能假設已回滾。若刪的是最後一筆，則先釋鎖，改交 Git 依舊 OID 刪 ref。這條路沒有上述備份，也只比較頂端。寫入依賴 Python 3 與可直接讀取的普通 reflog 檔，不能套用到另一種 [reftable 儲存格式](https://github.com/git/git/blob/v2.54.0/Documentation/ref-storage-format.adoc)。

**推論與建議。** 實驗中的 `S → T → S` 可通過只看位置與 OID 的檢查；最後一筆釋鎖後也有同類風險。這不是已觀測到的 Git Tree 誤刪。依 [ADR-0007](../adr/0007-git-operation-safety.md) 與 [ADR-0011](../adr/0011-stash-manager.md)，管理器若無法確認是原入列項目，應停止移除並重新預覽；不能把現有 Drop 說成已提供完整快照保證。出錯時先查 `git status --short`、`git stash list --format='%gd %H %gs'` 與 `git rev-parse --verify refs/stash`；如有備份路徑，保留供比對，不要直接覆蓋新清單或自動重試寫入。

## 三、同一個 HEAD，套用到哪一份工作樹？

[git-worktree 的共享規則](https://github.com/git/git/blob/v2.54.0/Documentation/git-worktree.adoc#L297-L308)和 [Git 路徑表](https://github.com/git/git/blob/v2.54.0/path.c#L98-L124)區分共用目錄與每份工作樹的管理目錄。`refs/stash` 不屬於 `refs/bisect/`、`refs/worktree/`、`refs/rewritten/` 這些例外。連結工作樹根目錄的 `.git` 通常是[指向管理目錄的檔案](https://github.com/git/git/blob/v2.54.0/Documentation/git-worktree.adoc#L360-L386)，不能直接拼接 `.git/index`。

**實驗 3。** 從 `main` 建立指向同一提交的 detached 工作樹 `linked`。以 `G` 表示實測的 `main/.git` 絕對路徑；由 [`rev-parse`](https://github.com/git/git/blob/v2.54.0/Documentation/git-rev-parse.adoc#L246-L281) 解析，不假定目錄名稱必與工作樹同名。

| 觀察項目 | main | linked |
| --- | --- | --- |
| `HEAD` 解析值、`refs/stash` 解析值 | `B`、`S` | `B`、`S` |
| `--absolute-git-dir` | `G` | `G/worktrees/linked` |
| `--git-common-dir` | `G` | `G` |
| `--git-path index` | `G/index` | `G/worktrees/linked/index` |
| `--git-path logs/refs/stash` | `G/logs/refs/stash` | `G/logs/refs/stash` |
| 只在 linked 套用 `S` 後的 `status --short` | 無輸出 | `MM tracked`、`?? extra` |

實驗特意加上 [`--index`](https://github.com/git/git/blob/v2.54.0/Documentation/git-stash.adoc#L190-L196) 還原兩層變更；現有選單沒有傳這個選項。`linked` 仍列出 `replay`、`beta`、`alpha`。這說明 Apply 改動指定工作樹，但若再移除共享清單的項目，其他工作樹也會看到清單改變。

**推論與建議。** [工作樹管理](../../trees/data.js#L30-L68) 以 `worktree list --porcelain -z` 取得登記，讀狀態前[核對實體路徑、頂層、共用目錄與 `gitdir` 回指](../../trees/data.js#L70-L95)。這比只比 HEAD 多做查詢，卻能攔下原目錄已搬走、被另一份 clone 取代或 `.git` 被複製的情況。登記失效或讀取失敗不等於乾淨；[維護操作](../../trees/maintenance.js#L118-L175) 另行重驗，不按猜測的路徑全庫清理。這些是 Worktree Manager 的檢查，**不是現有 Stash 選單的保證**。依 [ADR-0011](../adr/0011-stash-manager.md)，預覽應分別記錄共享來源及套用目標的機器、根目錄、分支或 detached HEAD；不能用清單訊息中的分支名推測目的地。

## 重現三組實驗

整段在 Bash 執行。使用新的暫存目錄與獨立 Git 設定，離開子程序即清除；不要抽出 `stash push -a` 在工作中的儲存庫執行。OID 與暫存路徑每次可能不同，請比對父子關係、清單順序和兩份 `status`。

```bash
env -i PATH="$PATH" LC_ALL=C bash <<'BASH'
set -eu
d=$(mktemp -d /tmp/git-object-study.XXXXXXXX)
trap 'rm -rf -- "$d"' EXIT
export HOME="$d" GIT_CONFIG_NOSYSTEM=1
git --version
git init -q --ref-format=files -b main "$d/main"
cd "$d/main"
git config user.name Research
git config user.email research@example.invalid
printf 'base\n' > tracked
printf 'ignored\n' > .gitignore
git update-index --add tracked .gitignore
git update-ref HEAD "$(git commit-tree -m base "$(git write-tree)")"
git rev-parse --show-object-format --show-ref-format

# 1. 建立兩層追蹤檔變更，另收未追蹤檔。
printf 'staged\n' > tracked
git update-index tracked
printf 'unstaged\n' >> tracked
printf 'new\n' > extra
printf 'local\n' > ignored
git stash push -qu -m alpha
S=$(git rev-parse refs/stash)
git rev-list --parents -1 "$S"
git rev-list --parents -1 "$S^2"
git rev-list --parents -1 "$S^3"
git diff --numstat "$S^1" "$S"
git diff --numstat "$S^1" "$S^2"
git diff --numstat "$S^2" "$S"
git diff-tree --root -r --no-commit-id --name-status "$S^3"
git diff --name-status "$S^1" "$S^3"

# 2. 改變位置，預演刪除，再讓同一個 OID 重新入列。
printf 'beta\n' > tracked
git stash push -qa -m beta
git ls-tree -r --name-only 'refs/stash^3'
git stash list --format='%gd %H %gs'
git reflog delete --dry-run --verbose --rewrite --updateref 'refs/stash@{0}'
git stash store -m replay "$S"
git stash list --format='%gd %H %gs'

# 3. 同一個提交、兩個工作樹；只在 linked 套用。
git worktree add -q --detach "$d/linked" HEAD
for tree in "$d/main" "$d/linked"; do
  git -C "$tree" rev-parse HEAD refs/stash
  git -C "$tree" rev-parse --absolute-git-dir --path-format=absolute \
    --git-common-dir --git-path index --git-path logs/refs/stash
done
git -C "$d/linked" stash apply --index -q "$S"
git -C "$d/main" status --short
git -C "$d/linked" status --short
git -C "$d/linked" stash list --format='%gd %H %gs'
BASH
```

**未涵蓋：** reftable、SHA-256、遠端主機、同時寫入、套用衝突與中斷復原。修改 Git Tree 時可對照既有案例：[第三父檔案來源](../../tests/search-detail.test.mjs#L77-L92)、[過期操作及改名](../../tests/work-git.test.mjs#L104-L122)、[工作樹登記](../../tests/trees-data.test.mjs#L42-L76)、[移除前重驗](../../tests/trees-maintenance.test.mjs#L47-L64)。這些案例不證明所有競態都已排除。
