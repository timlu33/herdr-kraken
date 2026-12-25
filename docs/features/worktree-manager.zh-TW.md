# 工作樹管理

從工具列 **Worktrees**（窄版為 **WT**）開啟。**工作樹、分支和 Herdr 工作區是三種不同的資源。** `View Changes` 讀取所選工作樹自己的檔案與 index；`Compare` 比較該列的提交與目前儲存庫的 HEAD，不含未提交內容。移除工作樹不會刪除分支。

## 清單先顯示，狀態分開掃描

[資料讀取](../../trees/data.js) 以 `git worktree list --porcelain -z` 列出登記資料。第一筆是主儲存庫，`Current` 則依實際開啟的根目錄判定；兩者不一定相同。即使多個工作樹指向相同 SHA，也只共用提交資訊，不共用分支追蹤狀態或檔案變更。Ahead／Behind 取自本機追蹤 ref，不會自動 fetch。

[管理視窗](../../trees/manager.js) 先顯示清單，再以兩個並行任務掃描可用工作樹，跳過 bare 與可清理的失效記錄。掃描前核對實體路徑、頂層目錄、共用 Git 目錄及連結工作樹的 `gitdir` 回指，避免目錄搬移後誤讀上層儲存庫。`status --porcelain=v2 -z --no-renames` 分別累計暫存與未暫存數；同一筆修改可同時出現在兩區，但變更總數只計一次。未追蹤與衝突歸未暫存。尚未掃描或讀取失敗都不等於 Clean，[清單畫面](../../trees/view.js) 分別顯示 **Checking…** 與 **Error**。

掃描與 Herdr 的即時狀態也分開。收到同機器且命中某一列路徑的 `git-tree.workChanged`，管理視窗會重讀登記並重掃該列；其他列只有 HEAD 未變且已有狀態時才能沿用。`git-tree.treesChanged` 命中目前根目錄時則整批重載。這些通知在沒有表單、寫入或掃描進行時才處理；外部工具改檔卻未觸發通知時，用 **Refresh** 重掃。

## Git 工作樹如何對應 Herdr Space？

```mermaid
flowchart TD
    Git["Git 共用目錄：分支與物件"] --> Main["主工作樹 /repo"]
    Git --> Link["連結工作樹 /repo/wt"]
    Space["同機器的 Space"] --> Tab["Tab"]
    Tab --> Pane["終端 pane：cwd 為 /repo/wt/src"]
    Pane -->|終端位址| Agent["Agent 與狀態"]
    Pane -->|最深符合路徑| Link
    Agent -->|Active 歸屬| Link
    Pane -.->|也占用上層目錄| Main
    Other["另一台機器的同名路徑"] --> Ignore["不參與此工作樹的配對"]
```

圖中兩個工作樹各有自己的 HEAD、index 和檔案。即使提交相同，`/repo/wt/src` 的終端也不能拿來代表 `/repo` 的檔案狀態。[spaces.js](../../trees/spaces.js) 區分「終端歸屬哪棵工作樹」與「移除目錄會影響哪些終端」：

| 問題 | 配對與結果 |
| --- | --- |
| **Open／Open Terminal** 要去哪裡？ | 只看同機器、能對回 space 與 tab 的終端 pane。優先精確符合根目錄，其次找屬於這棵工作樹的子目錄，排除更深的已列工作樹。找到時 Open 選取既有 space、tab 並聚焦 pane；Open Terminal 在該 space 開新 tab。沒找到則在指定機器建立 space，資料夾用該列路徑。 |
| **Active／Focus Agent** 看誰？ | 用終端位址對回工作目錄，歸給最深的工作樹。Active 表示有 agent，不要求正在工作；多個 agent 時依 `blocked`、`done`、`working`、`idle` 排序，Focus Agent 選第一個。 |
| **Remove／Prune** 是否有人占用？ | 除了 pane，也用同機器的 live terminal 補足缺失的工作目錄。只要終端在該路徑或任何下層，就算占用，不要求有 agent 或可聚焦的 pane。確認時重新查，不只看清單上的 Active。 |

這是依 Herdr 當下可見資料做的配對，不會把工作樹永久綁定某個 space，也不是整台機器的程序清單。**View Changes** 以該列路徑與機器開[暫存視窗](staging-and-partial.zh-TW.md)；[Compare](compare.zh-TW.md) 則在原 repo 上比較該列 HEAD 的 SHA 與原 repo 的 HEAD。bare 或失效記錄不能開終端或查看工作檔，但有 HEAD 時仍可比較提交。

## 建立工作樹

[建立表單](../../trees/create.js) 可選四種模式。`worktrees.directory` 預設為 `~/.herdr/worktrees`，再接主儲存庫名稱與正規化後的資料夾名。設定取自應用程式，`~` 則以儲存庫所在機器的家目錄展開。可改用其他絕對路徑；目的地必須尚不存在，空目錄和失效符號連結也不能重用。

| 模式 | [Git 建立流程](../../trees/create-git.js) |
| --- | --- |
| Existing Local Branch | 使用尚未在其他工作樹簽出的本機分支，不猜測同名遠端。 |
| New Branch | 從 HEAD、分支、可解析為提交的標籤或唯一提交 SHA 建立新分支，不繼承 upstream。 |
| Track Remote | 從指定的遠端追蹤 ref 建立本機追蹤分支，不把遠端 HEAD 當候選。 |
| Detached HEAD | 直接簽出所選提交，不建立分支。 |

四種模式共用前段檢查，之後分成兩條路。箭頭是步驟順序，文字是分支條件；執行中不能從表單取消：

```mermaid
flowchart TD
    Check["檢查來源、名稱與路徑"] -->|不符| Stop["停止，沒有建立工作樹"]
    Check -->|通過| Reserve["mkdir 佔住目的資料夾"]
    Reserve -->|已被建立| Stop
    Reserve -->|Existing Local Branch、Detached HEAD| Direct["worktree add 直接簽出"]
    Reserve -->|New Branch、Track Remote| Temp["worktree add --detach 暫時簽出"]
    Direct -->|失敗| Empty["rmdir 只移除空資料夾"]
    Temp -->|失敗| Empty
    Temp -->|成功| Recheck["重驗來源、名稱與占用"]
    Recheck -->|通過| Switch["switch -c 建立分支"]
    Recheck -->|不符| Clean["檢查暫時工作樹"]
    Switch -->|失敗| Clean
    Clean -->|仍在原提交、未附著分支且連忽略檔都沒有| Remove["worktree remove 收回"]
    Clean -->|其他| Keep["保留工作樹，人工檢查"]
    Direct -->|成功| Done["建立成功"]
    Switch -->|成功| Done
    Done -->|開啟 Space 失敗| Retry["工作樹保留，只重試開啟"]
```

建立前重驗來源物件與提交 ID，連指向同一提交但被替換的附註標籤也能辨識。簽出檔案失敗時，Git 會自行收回工作樹；`post-checkout` hook 則在簽出或切換之後才回報失敗，工作樹和已建立的分支會留下。建立超過 10 分鐘會逾時，當下也可能留下未完成的工作樹。這兩種情況都到管理視窗按 **Refresh** 再檢查。**Open in Herdr Space** 和 **Start AI Agent** 是建立後的選項。

這裡不用 `worktree add -b` 一次完成，因為 Git 可能在簽出檔案前就建立分支。分兩步雖多一次簽出與重驗，卻能在來源移動、同名分支被占用或檔案簽出失敗時避免直接留下新分支。建立成功便發出 `treesChanged`，不等 Herdr 開窗。啟動 agent 會查 repo 所在機器已安裝的程式，將選定的啟動參數交給新 space 或新 tab；不同於[傳送提示給既有 agent](ai-integration.zh-TW.md)。

## Clean 不一定能 Remove

[確認畫面](../../trees/forms.js) 與 [維護流程](../../trees/maintenance.js) 將三種操作分開：

- **Lock／Unlock**：保護連結工作樹免於被移除或清理，可附理由；不是鎖住檔案編輯。操作前重讀登記資料，鎖定狀態或理由已變就停止。
- **Remove**：只移除非目前、未鎖定、未占用且乾淨的連結工作樹。忽略檔、`assume-unchanged`／`skip-worktree`、巢狀工作樹、未完成的 Git 操作或不能驗證 HEAD 都會阻擋。Detached HEAD 若沒有本機分支、標籤或遠端追蹤 ref 包含該提交，先建立分支或標籤保存。
- **Prune**：預覽所有未鎖定且被 Git 標為可清理的記錄，確認時重驗整份名單。目錄必須確實消失，能由回指找回管理目錄，且沒有未提交的 index 差異、操作中標記或未保留的 detached 提交。全部通過後才按確切路徑逐一 `git worktree remove`，不做全庫 `prune`。逐筆刪除不是交易，中途失敗請先重新整理。

### 遇到拒絕或執行中斷

1. **路徑錯誤或重複登記**：在該機器執行 `git worktree list --porcelain` 核對，不要只比資料夾名稱。目錄搬移、掛載離線或權限不足時，先恢復存取或修復登記；不能把「讀不到」當作「已移除」。
2. **列表 Clean，但確認時停止**：檢查目標路徑的 `git status --ignored --short`、`git ls-files -v` 和未完成操作，先保存需要的內容。若是另一個終端占用，先移出目錄或關閉該終端；不要改用強制移除。
3. **批次 Prune 中斷**：整批預檢不是原子刪除。執行前會再看占用，逐筆移除前再確認目錄仍不存在。重新整理後依剩餘登記重新預覽，切勿假設整批都已刪除或都還在。

## 如何驗證

```sh
node --test tests/trees-data.test.mjs tests/trees-create.test.mjs tests/trees-maintenance.test.mjs
```

在專案根目錄執行以上測試；space 與焦點另在 Herdr 用暫存 repo 驗證：

1. 從 `main` 建立連結工作樹 `demo`，不啟動 agent。進入 `demo` 的子目錄開終端，回到主工作樹的管理器。即使 `demo` 沒有 Active，**Remove** 也應停用。
2. 對 `demo` 選 **Open** 應聚焦原 pane；回到管理器選 **Open Terminal** 應在同一 space 多開 tab。只在 `demo` 新增未追蹤檔，刷新後 **View Changes** 應看得到，**Compare** 不應納入該檔。
3. 在隔離環境移走測試檔並關閉占用終端，從主工作樹移除乾淨的 `demo`。`git worktree list` 應不再列出該路徑，而 `git branch --list demo` 仍應列出分支。

**測試線索：** [登記、路徑與計數](../../tests/trees-data.test.mjs) · [來源移動與建立失敗](../../tests/trees-create.test.mjs) · [忽略檔、鎖定與失效記錄](../../tests/trees-maintenance.test.mjs)。
