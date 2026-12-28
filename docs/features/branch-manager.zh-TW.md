# 分支管理與已合併分支清理

點工具列的分支名稱開啟 **Branches**。先分清兩種比較：**Ahead／Behind 看各分支自己的 upstream；Merged 看畫面上 `Merged into` 指定的目標。** 改選目標只重算祖先關係，不會切換或合併分支。

## 清單如何判讀

[分支讀取](../../refs/branch-git.js) 在儲存庫所在機器讀取 `refs/heads/` 與 `refs/remotes/`，不受提交圖頁數限制，也不自動 fetch。`for-each-ref` 以 NUL 分隔資料並固定 `LC_ALL=C`，讓含換行的工作樹路徑與 Git 的追蹤狀態可正確解析。

- 分支以完整 ref 識別。遠端名稱和分支名都能含 `/`，因此採最長已設定的遠端前綴。符號 ref 不列成一般分支；遠端 `HEAD` 用來辨識預設分支。Detached HEAD 不會虛構目前分支。
- 合併目標依序採用仍存在的偏好、可解析的遠端預設分支（優先 `origin`）、本機 `main`／`master`、目前分支或首列。`--merged=<目標 SHA>` 檢查提交是否可從目標到達。即使 squash 後內容相同，原分支頂端也未必是目標的祖先。
- [篩選與排序](../../refs/branches.js) 將目前分支與收藏置頂。`Gone` 是已設定的 upstream 在本機找不到，`No upstream` 是未設定，`Stale` 是最後提交超過 90 天，三者都不是已合併的證據。[管理視窗](../../refs/manager.js) 以機器與 Git common directory 區分偏好，同一儲存庫的連結工作樹共用收藏、排序、篩選、合併目標及批次清理的保護規則；清單欄位與鍵盤操作在 [manager-view.js](../../refs/manager-view.js)。

### 同一分支可以同時是 Ahead、Behind 和 Merged

以下箭頭從父提交指向子提交。`topic` 與 `origin/topic` 從 B 分開，各有一筆獨有提交；本機的 `main` 已經包含 C。虛線代表追蹤設定，不是提交的親子關係。

```mermaid
flowchart LR
    B["B · 共同祖先"] --> C["C · 本機 topic"]
    B --> D["D · 本機記錄的 origin/topic"]
    C --> E["E · main，選定的合併目標"]
    C -.->|upstream| D
```

此時 `topic` 是 **Ahead 1 / Behind 1**，也是 **Merged**。把 `Merged into` 改成 `origin/topic` 後，C 不再能從目標到達，追蹤計數卻不變。可用下列唯讀指令對照（範例假設有圖中的 refs）：

```sh
git rev-list --left-right --count refs/heads/topic...refs/remotes/origin/topic
git branch --merged refs/heads/main
git branch --merged refs/remotes/origin/topic
```

第一行左欄是本機獨有、右欄是 upstream 獨有；清單直接取 Git 的 `upstream:track`，不會逐支執行 `rev-list`。沒有可比較的 upstream 時，不能用兩欄數字皆為零推斷已同步。`Merged`／`Unmerged` 篩選都排除合併目標本身；搜尋只縮小顯示範圍，不改變計算基準。

## 切換、整合與遠端操作

[動作選單](../../refs/actions.js) 只傳遞操作需要的分支快照，選單、名稱與 upstream 表單由 [actions-view.js](../../refs/actions-view.js) 繪製。[Git 執行層](../../refs/action-git.js) 在寫入前核對選定 ref 的物件 ID；Merge、Rebase、設定目前分支的 upstream 還會核對目前分支名稱與 HEAD，避免切到同一提交上的另一分支後誤操作。

| 操作 | 實際作用與限制 |
| --- | --- |
| 雙擊／Enter | 本機分支用 `switch --no-guess`。若已在另一工作樹使用，嘗試聚焦既有 Herdr 分頁，不強制重複簽出。遠端列優先使用同名且追蹤正確的本機分支；同名但追蹤不同時要求另取名稱。 |
| New Branch／Rename | 從 HEAD 或所選提交建立並切換，不自動追蹤；追蹤遠端需走 `--track`。重新命名只改本機分支。 |
| Set Upstream／Unset Upstream | 本機列可選非符號的 `refs/remotes/…` 或解除追蹤；遠端列的 **Set as Upstream of…** 改的是目前本機分支。只改追蹤設定，不推送、不把兩個 tip 對齊。若想同時建立本機分支並追蹤，改選 **Checkout as Local Branch…**。 |
| Merge／Rebase | 右鍵選要更新的分支，確認後才寫入。均使用 SHA、不自動 stash；rebase 不連帶更新其他 ref。遇到衝突須解決後繼續，或中止該操作。 |
| Fetch Branch／Delete Remote Branch | 先驗證 fetch refspec 能對應指定分支。單支 fetch 不帶標籤、不 prune。遠端刪除另要求唯一且相同的 fetch／push URL，並以 `--force-with-lease=<完整遠端分支 ref>:<已檢視 SHA>` 防止刪掉後來的新提交。沒收到刪除成功的回報時，不論被拒絕、逾時或斷線，都顯示 `Cannot confirm deletion of …`，代表**結果不明**，遠端可能已刪；先按工具列 **Fetch** 並 **Refresh** 清單核對，再決定是否重試。兩者的傳輸錯誤都只顯示固定訊息，不含遠端網址。 |

分支管理器不會因為讀取分支就連線查 PR／MR。從選單選 **View / Create…** 才走[平台查詢](git-providers.zh-TW.md)。本機列的 **View Branch Reflog…** 則直接傳完整 ref 給[復原中心](recovery-center.zh-TW.md)，即使有同名標籤也不會改查標籤。

### 從目前分支與所選分支選擇整合方向

例如在 `feature/login` 右鍵 `develop`，不必先切換再找回原分支。Graph **只認游標下的分支標籤**，Branches 認所選列。兩個選單共用以下規則；不改拖曳、一般提交選單或互動式 rebase，不建立追蹤分支、不推送。

- **Update current branch**：把 `develop` 合入 `feature/login`，或把 `feature/login` 變基到 `develop`。遠端追蹤分支只提供這一組。
- **Update selected branch**：顯示自動切換提示。確認後先切到本機 `develop`，再把 `feature/login` 合入它，或把它變基到 `feature/login`。完成後不切回。其他工作樹已簽出的分支停用這一組。
- 目前分支本身、detached HEAD 或缺少任一端版本時不提供整合。確認前可以取消；變基會提示改寫歷史。

選單固定機器、工作樹、目前分支與 HEAD、所選完整 ref 與 tip，以及要更新哪一端。執行前重驗；自動切換要求工作樹乾淨（含未追蹤檔），切換後再核對兩端、HEAD 與工作樹，以防 checkout hook 改動。任何一步失敗就停止，已切換不自動復原。核對與 Git 寫入不是同一把鎖；若有其他程式同時改動或執行結果不明，先檢視 `git status` 和兩端歷史，不直接重試。

驗收：用分岔的兩支分別走四種操作，只有選定的更新端移動；同列多個標籤不得取錯分支。取消、過期、其他工作樹占用與切換前有未提交內容時不得切換；切換後若版本變更不得繼續整合。衝突留在原工作樹，使用[衝突處理](conflict-resolver.zh-TW.md)接續。

## Clean Up… 為何會拒絕已合併的分支？

[清理預覽](../../refs/cleanup.js) 只列本機分支，排除目前分支、合併目標、任何已簽出的分支、預設分支、收藏、受保護及未合併分支。預設保護規則是 `main master develop release/* hotfix/*`；以空白或逗號分隔，只支援完整名稱與結尾 `*` 的前綴。這些偏好是批次清理條件，不是伺服器端分支保護。

```mermaid
flowchart TD
    All["重讀分支，取全部本機列"] --> Eligible{"符合清理資格？"}
    Eligible -->|否| Why["保留並顯示排除原因"]
    Eligible -->|是| Review["勾選並 Review"]
    Review -->|Cancel| Leave["離開清理，不刪除也不發出 branchesChanged"]
    Review -->|Confirm delete| Fresh{"重讀後整批選取仍有效？"}
    Fresh -->|否| Abort["不開始刪除"]
    Fresh -->|是| Check{"逐支核對目前分支、目標與候選 SHA、祖先關係"}
    Check -->|改變| Stop["停止，不刪其餘分支"]
    Check -->|一致| Delete["git branch -d"]
    Delete -->|Git 拒絕或結果不明| Stop
    Delete -->|成功且還有下一支| Check
    Delete -->|全部完成| Exit["回報已確認刪除數，離開清理，發出 branchesChanged 重讀清單"]
    Abort --> Exit
    Stop --> Exit
```

箭頭是一次批次清理的操作順序，全程不改遠端分支。Review 畫面的 **Back** 只退回勾選畫面，在那裡按 **Cancel** 才離開。

進入清理會重載清單，**不是只清理剛才搜尋到的列**。預覽顯示第一個排除原因。有效的保護規則會自動保存；編輯規則會清空勾選與待確認名單，`*` 不在末尾時不能繼續。單筆 **Delete Local Branch…** 不是批次清理，不會套用其收藏或名稱保護；它仍會檢查預設分支、目前分支與工作樹占用，並使用 `-d`。

[刪除流程](../../refs/cleanup-git.js) 有兩道不同的檢查：

1. **整批開始前**：重讀 common directory、目前分支、合併目標及其 SHA，依當下收藏、保護規則與工作樹占用重算資格。任一勾選項不再合格或 tip 不同，就不開始。
2. **逐支執行前**：每批最多傳入 100 支以減少遠端往返，仍逐支核對 HEAD 所指分支、目標及候選 SHA，執行 `merge-base --is-ancestor` 後才做 `git branch -d`。Git 另依 upstream 或 HEAD 檢查，不會改用 `-D`。上圖的 C 雖包含於 `main`，卻不在 D 的歷史內，Git 仍可能拒刪。

檢查與 `-d` 是不同指令，期間沒有鎖住所有 ref，也不會回復已刪的分支。若遠端執行中斷，已確認數量可能少於實際刪除數。先重新整理、用 `git branch -vv` 核對存留項目，再決定是否重新選取。詳見[寫入安全原則](../safety/git-operation-safety.zh-TW.md)。

## 如何驗證

```sh
node --test tests/branches.test.mjs tests/branch-git.test.mjs tests/branch-actions.test.mjs
```

在專案根目錄執行。重點對照兩種結果：確認前變更保護規則、候選 tip 或占用狀態，整批應保留；若三支都通過預檢、第二支才被 Git 拒絕，應只回報第一支已刪，第二、三支仍存在。實機可在測試 repo 只走到 **Review**，再按 **Back** 修改保護規則，確認原勾選已清空。

**測試線索：** [同名 ref、搜尋與收藏](../../tests/branches.test.mjs) · [合併判讀與部分刪除](../../tests/branch-git.test.mjs) · [切換、整合與遠端操作](../../tests/branch-actions.test.mjs)。
