# 工作樹管理

從工具列 **Worktrees**（窄版為 **WT**）開啟。**工作樹、分支和 Herdr 工作區是三種不同的資源。** `View Changes` 讀取所選工作樹自己的檔案與 index；`Compare` 比較該列的提交與目前儲存庫的 HEAD，不含未提交內容。移除工作樹不會刪除分支。

## 清單先顯示，狀態分開掃描

[資料讀取](../../trees/data.js) 以 `git worktree list --porcelain -z` 列出登記資料。第一筆是主儲存庫，`Current` 則依實際開啟的根目錄判定；兩者不一定相同。即使多個工作樹指向相同 SHA，也只共用提交資訊，不共用分支追蹤狀態或檔案變更。Ahead／Behind 取自本機追蹤 ref，不會自動 fetch。

[管理視窗](../../trees/manager.js) 先顯示清單，再以兩個並行任務掃描可用工作樹，跳過 bare 與可清理的失效記錄。掃描前核對實體路徑、頂層目錄、共用 Git 目錄及連結工作樹的 `gitdir` 回指，避免目錄搬移後誤讀上層儲存庫。`status --porcelain=v2 -z --no-renames` 分別累計暫存與未暫存數；同一筆修改可同時出現在兩區，但變更總數只計一次。未追蹤與衝突歸未暫存。尚未掃描或讀取失敗都不等於 Clean。

[Herdr 對應](../../trees/spaces.js) 先區分機器，再按終端工作目錄匹配。巢狀目錄中的 agent 歸最深的工作樹；移除時則連子目錄的終端都算占用。`Active` 看 agent，沒有 agent 不等於沒有終端。Open 優先聚焦已有面板，Open Terminal 在已有工作區開新分頁；找不到對應面板才建立工作區。這些判斷依 Herdr 可見的終端資訊，不是整台機器的程序清單。

## 建立工作樹

[建立表單](../../trees/create.js) 可選四種模式。`worktrees.directory` 預設為 `~/.herdr/worktrees`，再接主儲存庫名稱與正規化後的資料夾名。設定取自應用程式，`~` 則以儲存庫所在機器的家目錄展開。可改用其他絕對路徑；目的地必須尚不存在，空目錄和失效符號連結也不能重用。

| 模式 | [Git 建立流程](../../trees/create-git.js) |
| --- | --- |
| Existing Local Branch | 使用尚未在其他工作樹簽出的本機分支，不猜測同名遠端。 |
| New Branch | 從 HEAD、分支、可解析為提交的標籤或唯一提交 SHA 建立新分支，不繼承 upstream。 |
| Track Remote | 從指定的遠端追蹤 ref 建立本機追蹤分支，不把遠端 HEAD 當候選。 |
| Detached HEAD | 直接簽出所選提交，不建立分支。 |

建立前重驗來源物件與提交 ID，連指向同一提交但被替換的附註標籤也能辨識。新建及追蹤模式先做 detached checkout，再次檢查來源和分支占用，才用 `switch -c` 建分支。若中途失敗，只嘗試清除仍在原提交、未附著分支且連忽略檔都沒有的臨時工作樹，不強制丟棄新內容。**Open in Herdr Space** 和 **Start AI Agent** 是建立後的選項；開啟失敗時工作樹已存在，重試只會再嘗試開啟。

## Clean 不一定能 Remove

[確認畫面](../../trees/forms.js) 與 [維護流程](../../trees/maintenance.js) 將三種操作分開：

- **Lock／Unlock**：保護連結工作樹免於被移除或清理，可附理由；不是鎖住檔案編輯。操作前重讀登記資料，鎖定狀態或理由已變就停止。
- **Remove**：只移除非目前、未鎖定、未占用且乾淨的連結工作樹。忽略檔、`assume-unchanged`／`skip-worktree`、巢狀工作樹、未完成的 Git 操作或不能驗證 HEAD 都會阻擋。Detached HEAD 若沒有本機分支、標籤或遠端追蹤 ref 包含該提交，先建立分支或標籤保存。
- **Prune**：預覽所有未鎖定且被 Git 標為可清理的記錄，確認時重驗整份名單。目錄必須確實消失，能由回指找回管理目錄，且沒有未提交的 index 差異、操作中標記或未保留的 detached 提交。全部通過後才按確切路徑逐一 `git worktree remove`，不做全庫 `prune`。逐筆刪除不是交易，中途失敗請先重新整理。

**測試線索：** [登記、路徑與計數](../../tests/trees-data.test.mjs) · [來源移動與建立失敗](../../tests/trees-create.test.mjs) · [忽略檔、鎖定與失效記錄](../../tests/trees-maintenance.test.mjs)。
