# 破壞性操作與復原

**Reflog 記錄 ref 的移動，不是工作目錄的備份。** 動手前先確認機器、工作樹路徑、目前分支與預計保留的版本。要保留已提交的歷史，可先在原 tip 建立分支；未提交內容須另存、提交或 stash，忽略檔另行備份。Git Tree 沒有為每次刪除自動建立安全快照。

以下依 `8fe1d43` 的**實際入口**區分。確認按鈕能降低誤觸，不等同於[寫入前的版本核對](git-operation-safety.zh-TW.md)。

## 丟棄變更與改寫歷史

| 入口 | 會改動什麼 | 要保留什麼就不能這樣做 |
|---|---|---|
| Staging → Unstage | 把所選內容移出 index，不還原工作檔。 | 若 index 裡有一份不同於 HEAD 和工作檔的版本，先保留該版本。 |
| Staging → Discard | 確認後，追蹤檔以 **index** 為來源執行 `restore --worktree`；未追蹤檔則對該路徑 `clean -f`。衝突、子模組和巢狀 repo 有額外限制。 | 要留未暫存內容就不要確認。整檔只重查路徑與狀態，不逐位元組核對；只想刪一部分可用 Discard selected／hunk。 |
| 變更列右鍵 → Discard all changes | 再次點選後，在該列工作樹先 `reset --hard HEAD`，成功才 `clean -fd`。丟棄已暫存和未暫存修改，再清除非忽略的未追蹤檔與目錄。 | 不受 Staging 篩選或勾選限制，沒有逐檔快照。`clean` 沒有 `-x`，但 hard reset 仍可能移除妨礙還原追蹤檔的路徑。第二步失敗不會撤銷第一步。 |
| File History → Restore this version | 將歷史一般檔寫到目前的目標路徑，不改 index。預覽綁定來源、HEAD、index、檔案內容與權限；工作檔有變動時須再次確認。 | 這不是「取消暫存」。先保留目前工作檔；不支援衝突、符號連結、子模組或穿越巢狀 repo。 |
| Commit 右鍵 → Reset | `--soft` 移動 HEAD、保留 index 和工作檔；`--mixed` 另將 index 重設為目標；`--hard` 連工作檔一起重設。只有 hard 要再確認。 | 三者都可能讓原提交離開目前分支；hard 不等同於 Discard all，沒有接著跑全目錄 `clean`。 |

來源：[menu.js](../../menu.js)、[staging/work-git.js](../../staging/work-git.js)、[staging/partial.js](../../staging/partial.js)、[history/restore.js](../../history/restore.js)、[history/restore-git.js](../../history/restore-git.js)。

- **Amend**：[HEAD 訊息編輯](../../main.js) 重查 HEAD OID，使用 `--amend --only`，已暫存內容不併入；[Amend previous commit](../../staging/work.js) 會併入全部暫存內容，選擇保留舊訊息也一樣。兩者都可能改寫已發布歷史；追蹤 ref 的提示不是伺服器即時狀態。
- **Rebase／Merge**：[Branch Manager](../../refs/action-git.js) 核對目前分支、HEAD 和所選 tip，用 OID 操作並停用 autostash；圖上拖曳則依選單中的 ref 執行，Merge 會先切到來源分支。[Interactive rebase](../../rebase/rebase.js) 對線性歷史使用 `-i --autostash`，有 Drop 時需再確認。不要在編排期間從別處切分支或提交；Start 沒有重查整份待重放清單。要在共享歷史抵銷一筆變更，可考慮 Revert，合併提交以第一個 parent 為主線。
- **衝突**：[提示列](../../views/conflict.js) 的 Abort 放棄當次 merge、rebase、cherry-pick 或 revert，可能捨棄解衝突時的手動修改。要保留這些修改先另存。Abort 不是一般復原鍵，也不適用於 stash apply。

## Stash：套用與移除不是同一步

變更列的 **Stash all changes** 使用 `stash push --include-untracked`，不含忽略檔。Stash 堆疊由同一 repo 的工作樹共用；`stash@{0}` 是會改變的位置。圖上的 Stash 操作使用主視窗當時的工作樹，並不自動切回建立 stash 的目錄或分支。

| 動作 | 核對與失敗處理 |
|---|---|
| Apply | 以選定 OID 執行 `stash apply`，保留原條目。沒有 `--index`，不要假設原本的暫存分界會一併復原。 |
| Pop | 先核對位置與 OID，按 OID 套用，成功後才在鎖內重新核對並移除。套用衝突會保留 stash；若套用成功、移除失敗，**先檢查工作檔，不要再 Pop 一次**。 |
| Drop | 再次確認後才移除指定位置與 OID 的條目，不套用。若清單位移，重新整理再選。 |
| 修改訊息 | 比對開始編輯時整份 OID／reflog 訊息清單，要求目標只出現一次；保留 tree 和 parents，以新訊息建立新物件。遇到簽章標頭會拒絕改寫。 |

[git/stash.js](../../git/stash.js) 的 Pop、Drop、修改訊息需要 repo 所在機器有 Python 3.8+ 與 Git `files` refs 後端。Git 沒有按 reflog 位置比對後刪除的指令，因此程式在套用之外才鎖住 `refs/stash` 與對應 reflog。仍有條目時，替換前先備份原始 reflog，完成核對後刪除備份；移除最後一筆改用 `update-ref -d` 指定預期舊 OID。兩個檔案不是一次原子替換。異常中斷時先查 `git status`、`git stash list`，保留 Git 共用目錄中可能殘留的 `git-tree-backup-*` 供檢查，不要直接覆寫目前的 reflog。

## 刪除分支與 Tag：入口決定保護範圍

| 入口 | 執行與限制 |
|---|---|
| [Branch Manager](../../refs/actions.js) | 排除目前、已辨識的預設、工作樹使用中的分支。確認後[重查所選 ref 與 OID](../../refs/action-git.js)。本地只用 `branch -d`；遠端須能核對 fetch refspec、唯一且相同的 fetch／push URL，並以明確 lease 刪除指定伺服器分支。 |
| [圖上分支右鍵](../../menu.js) | 本地先用 `-d`；若 Git 回報尚未合併，可再確認改用 `-D`。遠端刪除再確認後執行 `push <remote> --delete <name>`，**沒有 Branch Manager 的 OID lease**。連同 `origin` 同名分支一起刪時，先本地、後遠端，可能只刪了本地。共享分支優先從 Branch Manager 操作。 |
| [Clean Up…](../../refs/cleanup.js) | 只清本地，先 Review 再 Confirm delete。[資格判斷](../../refs/cleanup-git.js) 不沿用列表篩選；排除目前、合併目標、工作樹使用中、預設、收藏、受保護與未合併分支。`Protect` 預設 `main master develop release/* hotfix/*`，只接受完整名稱或結尾 `*` 的前綴。改規則會清空選取。 |
| [Tag 選單](../../refs/tag-menu.js) | 比對 **tag 物件 OID**，不是解參照後的 commit。兩端同物件才提供合併刪除，圖上入口先重查遠端。[執行層](../../refs/tag-git.js) 先用 lease 刪遠端，再以原 OID 刪本地；若本地 tag 已改動，保留並回報部分成功。推送不強制覆寫，建立後推送失敗仍保留本地 tag。 |

**Clean Up 的 Merged 是祖先關係**，不是「遠端分支消失」、「超過 90 天沒更新」或「MR 已合併」。Squash Merge 後原 tip 可能不是祖先。執行前重讀 repo 共用目錄、目前分支、合併基準、選取版本與最新偏好；每筆再核對 HEAD 指向、雙方 tip 和祖先關係，最後仍讓 `branch -d` 檢查 HEAD 或 upstream。每批最多 100 筆，遇錯即停，不回滾。逾時時已確認數不一定等於實際刪除數，須重新整理再選。

## 工作樹：移除目錄與清理失效登記

[Worktree Manager](../../trees/forms.js) 的 Remove 和 Prune 都保留分支。[維護程式](../../trees/maintenance.js) 重讀登記、路徑、HEAD、ref 和鎖定狀態，不使用 `--force`。

- **Remove** 只移除其他乾淨的連結工作樹。主工作樹、目前目錄、bare、鎖定、內含其他已登記工作樹、進行中的 Git 操作、未追蹤或忽略檔、`assume-unchanged`／`skip-worktree` 都會阻止移除。Detached HEAD 必須仍可從本地分支、tag 或遠端追蹤 ref 到達。[占用判斷](../../trees/spaces.js) 依同機器 Herdr 終端機的 cwd，不能代表作業系統中所有程序。
- **Prune** 只處理預覽中已消失且未鎖定的登記。確認時重查完整集合、管理目錄反向連結、遺留 index 和操作狀態，全部通過才逐一路徑執行 `worktree remove`；不執行全 repo 的 `worktree prune`。暫時離線的磁碟應先確認是否仍需保留，不以路徑消失推定資料可丟棄。
- **例外**：圖上刪分支時若 Git 回報另一份工作樹正在使用，選單可能開啟 Herdr 內建 `worktree` mod 的移除對話框。那不是上述 Manager 流程。若[建立工作樹](../../trees/create-git.js) 中途失敗，也不要自行刪目錄：新建或追蹤分支會先建立 detached checkout，只在仍指向原 OID、仍 detached 且連忽略檔都沒有變更時才嘗試移除該暫時 checkout。

## 出錯後先保留現況

1. **不要直接重做**。在原機器與工作樹檢查 `git status`，按情況查看 `git stash list`、`git worktree list` 或重新查詢遠端。Force push、遠端刪除或建立 MR／PR 逾時，先確認伺服器實際結果。
2. **找回提交**。從 [Recovery Center](../../recovery/center.js) 選該工作樹的 HEAD，或仍存在的本地分支 reflog，比較操作前後版本。`files` 後端可讀每筆原始前後 OID；其他後端只顯示已知的操作後 OID，不用相鄰列猜測。分支刪除後不保證還有該分支的紀錄。
3. **先建新分支，再決定是否切換**。[復原程式](../../recovery/operation.js) 確認所選物件仍是 commit、分支名稱有效且未被使用，包括尚無首筆提交的工作樹。`update-ref --no-deref` 指定舊值為空，只建立新 ref，不重設 HEAD 或 index。另選 Checkout 時重新核對 OID，並用 `switch --no-guess --no-overwrite-ignore`；切換失敗仍保留新分支。
4. **辨認復原界線**。[Reflog 讀取](../../recovery/log.js) 只涵蓋本地 HEAD／分支，不是遠端、Tag 或 Stash 的備份。已過期紀錄、已清掉的物件與未提交就刪掉的檔案，不能靠 Recovery Center 保證找回。建立本地分支也不會改回伺服器狀態。

## 回歸測試入口

- [Stash 位移與改名](../../tests/work-git.test.mjs)、[還原時內容或權限改變](../../tests/restore-git.test.mjs)。
- [分支刪除與 refspec](../../tests/branch-actions.test.mjs)、[清理資格與部分成功](../../tests/branch-git.test.mjs)、[Tag 物件與雙端刪除](../../tests/tag-git.test.mjs)。
- [工作樹建立失敗](../../tests/trees-create.test.mjs)、[移除與失效登記](../../tests/trees-maintenance.test.mjs)、[Reflog 缺口](../../tests/recovery-log.test.mjs)、[建立復原分支與切換](../../tests/recovery-operation.test.mjs)。

相關變更：`4c35e09`（Stash）、`ac22dc3`（分支管理）、`f95fe9c`（Tag）、`2d5d036`（批次清理）、`a79b872`（復原）、`505621d`（工作樹）。
