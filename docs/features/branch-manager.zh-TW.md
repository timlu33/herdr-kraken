# 分支管理與已合併分支清理

點工具列的分支名稱開啟 **Branches**。先分清兩種比較：**Ahead／Behind 看各分支自己的 upstream；Merged 看畫面上 `Merged into` 指定的目標。** 改選目標只重算祖先關係，不會切換或合併分支。

## 清單如何判讀

[分支讀取](../../refs/branch-git.js) 在儲存庫所在機器讀取 `refs/heads/` 與 `refs/remotes/`，不受提交圖頁數限制，也不自動 fetch。`for-each-ref` 以 NUL 分隔資料並固定 `LC_ALL=C`，讓含換行的工作樹路徑與 Git 的追蹤狀態可正確解析。

- 分支以完整 ref 識別。遠端名稱和分支名都能含 `/`，因此採最長已設定的遠端前綴。符號 ref 不列成一般分支；遠端 `HEAD` 用來辨識預設分支。Detached HEAD 不會虛構目前分支。
- 合併目標依序採用仍存在的偏好、可解析的遠端預設分支（優先 `origin`）、本機 `main`／`master`、目前分支或首列。`--merged=<目標 SHA>` 檢查提交是否可從目標到達。即使 squash 後內容相同，原分支頂端也未必是目標的祖先。
- [篩選與排序](../../refs/branches.js) 將目前分支與收藏置頂。`Gone` 是已設定的 upstream 在本機找不到，`No upstream` 是未設定，`Stale` 是最後提交超過 90 天，三者都不是已合併的證據。[管理視窗](../../refs/manager.js) 以機器與 Git common directory 區分偏好，同一儲存庫的連結工作樹共用收藏、排序、篩選及合併目標。

## 切換、整合與遠端操作

[動作選單](../../refs/actions.js) 只傳遞操作需要的分支快照。[Git 執行層](../../refs/action-git.js) 在寫入前核對選定 ref 的物件 ID；Merge、Rebase、設定目前分支的 upstream 還會核對目前分支名稱與 HEAD，避免切到同一提交上的另一分支後誤操作。

| 操作 | 實際作用與限制 |
| --- | --- |
| 雙擊／Enter | 本機分支用 `switch --no-guess`。若已在另一工作樹使用，嘗試聚焦既有 Herdr 分頁，不強制重複簽出。遠端列優先使用同名且追蹤正確的本機分支；同名但追蹤不同時要求另取名稱。 |
| New Branch／Rename | 從 HEAD 或所選提交建立並切換，不自動追蹤；追蹤遠端需走 `--track`。重新命名只改本機分支。 |
| Merge／Rebase | 把所選提交合併進目前分支，或把**目前分支**變基到所選提交。均使用 SHA、不自動 stash；rebase 不連帶更新其他 ref。遇到衝突須解決後繼續，或中止該操作。 |
| Fetch Branch／Delete Remote Branch | 先驗證 fetch refspec 能對應指定分支。單支 fetch 不帶標籤、不 prune。遠端刪除另要求唯一且相同的 fetch／push URL，並以 `--force-with-lease=<完整遠端分支 ref>:<已檢視 SHA>` 防止刪掉後來的新提交。 |

## Clean Up… 為何會拒絕已合併的分支？

[清理預覽](../../refs/cleanup.js) 只列本機分支，排除目前分支、合併目標、任何已簽出的分支、預設分支、收藏、受保護及未合併分支。預設保護規則是 `main master develop release/* hotfix/*`；以空白或逗號分隔，只支援完整名稱與結尾 `*` 的前綴。這些偏好是批次清理條件，不是伺服器端分支保護。

[刪除流程](../../refs/cleanup-git.js) 先重讀整批資格，逐支核對目前分支、目標與候選 SHA、祖先關係，再執行 `git branch -d`。Git 仍會依 upstream 或 HEAD 做自己的檢查，不會改用 `-D`。批次不是交易：某支失敗會停止，已刪的分支不回復。依通知中的已確認數量重新整理後再處理其餘項目，遠端不受這項清理影響。

**測試線索：** [同名 ref、搜尋與收藏](../../tests/branches.test.mjs) · [合併判讀與部分刪除](../../tests/branch-git.test.mjs) · [切換、整合與遠端操作](../../tests/branch-actions.test.mjs)。
