# herdr-kraken

[English](README.md) | 中文

Herdr app 的 mod（mod 名稱是 `git-tree`），作用類似 GitKraken 的 Git Graph。它會把目前聚焦 pane 所在 repo 的 commit 歷史畫成分支圖，可以看 commit 細節與每個檔案的 diff、切換分支、Fetch/Pull/Push，並從右鍵選單或拖曳分支做 cherry-pick、revert、reset、rebase、merge、分支與 tag 管理和 stash 操作。

![herdr-kraken 分支圖：分支、tag、遠端分支、stash 與未提交的變更](screenshot/overview.png)

截圖用的是一個示範 repo（`acme-api`，作者與內容都是虛構的）。

## 圖

點左側分支即可管理分支。面板不到 800 px 時，Tags、Worktrees 和 Reflog 收進 **Tools**；不到 600 px 時，Stashes 也收進去。漏斗開啟 **Quick Filters**，徽章顯示啟用數量。Pull、Push 分別顯示待拉取、待推送的提交數。

![分支圖工具列](screenshot/toolbar.png)

![收合的提交訊息與變更檔案](screenshot/message-bar.png)

- **分支圖**：依 `--date-order` 讀取分支、遠端分支、tag 與各 worktree HEAD 可到達的最新 500 筆 commit，依 lane 排出分支線與合併曲線，lane 顏色取自主題的 ANSI 色。HEAD 畫成空心圓環，其他 commit 畫成實心圓點。只被其他 ref 保留的 commit（例如工具建立的 `refs/orca/*`，或 `refs/pull/*`、`refs/notes/*`）不顯示。
- **Ref 標籤**：本地分支是綠色，遠端分支是青色，tag 是黃色，`hold/` 開頭的 tag 是橘色（見 [Release Hold](#release-hold-上版管制)）。目前所在的分支會加粗並標上 `●`。
- **未提交的變更**：每個有變更的 worktree 都會在 HEAD 上方顯示虛線節點，標上分支、資料夾與新增 `+`、修改 `~`、刪除 `−`、衝突 `!` 的檔案數。目前 worktree 的 HEAD 未載入時（早於已載入的 commit，或被篩選排除），該列仍顯示在最上方並標示 `HEAD not loaded`。點擊會開啟可拖曳的 staging popup，分成 **Unstaged Files** 與 **Staged Files**，可單檔或全部 Stage／Unstage；點檔案可預覽文字 diff 或圖片。**Discard** 需要確認，只丟棄未暫存內容、保留 staged 版本；未追蹤檔案則永久刪除。此處不允許丟棄衝突檔案。右鍵選單保留 Ask *agent* to commit、Stash 與 Discard all。
- **Stash**：每個 stash 畫成空心方塊，放在它所基於的 commit 上方，用右側一條虛線 lane 接回那個 commit。
- **載入更多**：歷史超過目前上限時，列表下方會出現一條「Load 500 more」，點了再多載 500 筆。

## 截圖

| | |
|---|---|
| ![點一列看 commit 細節與變更檔案](screenshot/details.png) | ![點檔名在視窗裡看 diff](screenshot/diff.png) |
| 點一列：commit 細節（可選取複製）與變更檔案 | 點檔名：在可拖曳的視窗裡看這個檔案的 diff |
| ![commit 的右鍵選單](screenshot/menu-commit.png) | ![stash 的右鍵選單](screenshot/menu-stash.png) |
| commit 的右鍵選單 | stash 的右鍵選單：Apply、Pop、Drop |
| ![右鍵在遠端分支標籤上](screenshot/menu-remote.png) | ![右鍵在 tag 標籤上](screenshot/menu-tag.png) |
| 右鍵在遠端分支標籤上：checkout 成本地分支或刪除遠端分支 | 右鍵在 tag 上：推送或刪除 |
| ![搜尋](screenshot/search.png) | ![只顯示一個分支](screenshot/filter.png) |
| 搜尋：不符合的 commit 變淡 | 只顯示 `feature/auth` 的歷史 |
| ![拖曳分支](screenshot/drag.png) | ![拖曳後的選單](screenshot/drop-menu.png) |
| 把 `feature/search` 拖到另一個 commit 上 | 放開後選擇 rebase 或 merge |
| ![衝突提示列](screenshot/conflict.png) | ![直接修改 HEAD 的訊息並 amend](screenshot/amend.png) |
| merge 停在衝突：提示列與 Continue / Abort | 直接修改 HEAD 的訊息並 amend |
| ![Interactive rebase 視窗](screenshot/rebase.png) | |
| Interactive rebase：Reword 在下方編輯訊息，Squash 合併進下面的 commit | |

### 動態示範

| 鍵盤移動 | 搜尋 | 拖曳 rebase / merge | Interactive rebase 調整順序 |
|---|---|---|---|
| ![用 ↑↓ 移動選取](screenshot/keyboard.gif) | ![邊打字邊找](screenshot/search.gif) | ![拖曳分支後跳出選單](screenshot/dragdrop.gif) | ![拖曳 commit 到新位置](screenshot/reorder.gif) |

## 操作

| 操作 | 效果 |
|---|---|
| 單擊一列 | 顯示變更檔案清單與檔案數、新增及刪除行數；再點一次取消選取 |
| 點 **Commit Message** | 展開或收合可選取複製的完整資訊。預設收合，記住上次選擇。收合時拖曳上方分隔線可調整檔案清單高度。鉛筆直接開啟編輯器，不改變收合偏好。 |
| 點 Uncommitted changes | 開啟該 worktree 的 staging popup：Stage／Stage All、Unstage／Unstage All、確認後 Discard／Discard All（保留已暫存內容）、commit message 與 Commit all staged (N)，或請 AI 產生 commit message |
| 點細節裡的檔名 | 在可拖曳的視窗裡打開該檔在這個 commit 的 diff（merge commit 對第一個 parent） |
| 點細節裡的圖片檔 | 預覽該 commit 的圖片（未提交檔案則顯示工作目錄版本）；已刪除圖片顯示刪除前版本。支援 PNG、JPEG、GIF、WebP、BMP、ICO、TIFF、SVG，上限 10 MiB |
| 點 Staging diff 行號旁的 ＋／− | 立即 Stage 或 Unstage 單行；連續替換區塊整組操作。只要其中一行時改點文字 |
| 點變更行文字 | Shift 點選範圍、Cmd/Ctrl 點選切換，可跨 hunk。用工具列 Stage / Unstage 選取行或目前 hunk；Esc 依序取消確認、清除選取、關閉 |
| Discard selected / Discard hunk | 僅限未暫存內容，確認後永久丟棄，保留 staged 版本 |
| HEAD 訊息右上角的編輯按鈕 | 修改訊息並 amend（見[修改 commit 訊息](#修改-commit-訊息)） |
| 雙擊一列 | `git switch` 到該列的本地分支；只有遠端分支時建立追蹤它的本地分支 |
| 右鍵一列 | 開啟該 commit（或 stash、未提交的變更）的選單；右鍵在某個標籤上時，選單只針對那個標籤 |
| 右鍵點其他分支標籤 | 選擇要用 Merge 或 Rebase 更新哪個分支，再點一次確認 |
| 拖曳本地分支標籤到另一列 | 跳出選單，選擇 rebase 到目標或把目標 merge 進來 |
| 標題列 Fetch / Pull ↓ / Push ↑ | `fetch --all --prune`、`pull --ff-only`、`push`（沒有 upstream 時會設定）；按鈕上的數字是落後與超前 upstream 的 commit 數。分支改寫過而被拒絕的 push 會提供 force push（見 [Force push](#force-push)） |
| 標題列放大鏡、`/` 或 ⌘F | 打開搜尋列 |

### 鍵盤

點一下列表（或用 `pane.go` 移到它）後可以用鍵盤：

| 鍵 | 效果 |
|---|---|
| ↑ ↓ / `k` `j` | 上下移動選取 |
| PageUp / PageDown、Home / End | 跳頁、跳到頭尾 |
| Enter | 切換到選取列的分支（同雙擊） |
| `m` / Shift-F10 | 開啟選取列的右鍵選單 |
| `/`、⌘F | 搜尋 |
| `n` / `N` | 下一個／上一個搜尋結果 |
| Esc | 取消選取 |

### 搜尋與篩選

![進階搜尋與提交詳情](screenshot/demo-search.png)

按 `/` 或 `⌘F`，再選 **Advanced Search**（窄面板為 **Advanced**）。按 Enter 或 Search 才查詢完整可用歷史，不受圖上 500 筆限制，也不自動 Fetch。淺層複製只能搜尋本機已有的歷史。Cancel 停止後續批次，Load more 載入下一頁。

可輸入 `author:me after:2026-01-01 file:*.kt -is:merge`，或用篩選按鈕設定後按 Apply Filters，再按 Search。不同欄位取交集，同欄位多個選項取聯集。空白用引號包住（`message:"fix login"`），點條件標籤可移除。也可試 `branch:current is:unpublished`（需有上游）、`range:v1..v2 change:deleted` 或 `is:stash`。日期以本地時區的提交日期為準，包含起訖日。選取結果可查看詳情與差異。**Show in Graph** 必要時會切換至較舊的歷史，按 **Back to Previous Graph** 回到原圖。

- 搜尋比對訊息、作者、hash 開頭與標籤名稱；不符合的 commit 會變淡，打字時自動跳到第一筆。Enter/↓ 下一筆，Shift-Enter/↑ 上一筆，Esc 關閉。
- 右鍵選單的「Show only \<branch\>」會只顯示那個分支的歷史；標題下方的 chip 可以取消。

#### 快速篩選與程式碼搜尋

![分支圖快速篩選](screenshot/demo-quick.png)

![程式碼搜尋與命中檔案](screenshot/demo-code.png)

在分支圖工具列開啟 **Quick Filters**，可組合篩選自己的提交（依 Git 使用者信箱）、目前分支、尚未推送（需有上游）、排除合併提交、只沿第一父提交追蹤。顯示選項可隱藏遠端標籤、Tag、Stash 或其他工作樹，不會移除提交。Reset 可清除快速篩選。

進階搜尋的 **Code Search** 使用區分大小寫的 Git Pickaxe。`code:calculateMileage`（`-S`）找出字串出現次數改變的檔案；同一檔案內搬移文字不一定會命中。`diff:"accessToken[[:space:]]*="`（`-G`）用 POSIX 延伸正規表示式搜尋新增或刪除的行。可搭配 `branch:develop ext:kt` 縮小範圍。開啟命中檔案可定位變更。從檔案選單或 File History 點 **Search in History** 會帶入路徑，Blame 與 Diff Find 還會帶入選取行或搜尋文字，確認後再執行查詢。

#### 儲存搜尋與搜尋紀錄

![已儲存的查詢與動態日期](screenshot/demo-saved.png)

按 **Save…** 命名查詢。可保留原日期，或改用每次執行時重新計算的最近 7 天或 30 天。**Saved Searches** 可執行、置頂、編輯、重新命名或刪除。**History** 保留最近 20 筆不重複且成功完成的查詢，可重新執行、另存、單筆刪除、清空或暫停記錄。

兩者都存在這台電腦的 Herdr 共用狀態，依機器與工作樹路徑隔離，不存搜尋結果。含 `code:` 或 `diff:` 的查詢不會自動記錄。手動儲存會以明文保留查詢，請勿儲存機密。

### Diff Viewer 2.0

![左右並排差異與行內標示](screenshot/demo-split.png)

- Commit、Staging、Compare 與 File History 都能切換 **Unified**（單欄）與 **Split**（左舊右新，長行自動換行）。**Words** 標示成對修改行內變動的詞，過大的替換區塊改用整行標示。
- **Find**（Cmd/Ctrl+F）在目前檔案已顯示的內容中搜尋，不分大小寫。Enter／Shift+Enter 或上下鍵逐行跳轉，Esc 關閉搜尋。
- **Collapse** 隱藏未修改行，**+10 context** 展開每個變更區塊前後的內容。**Ignore whitespace** 忽略純空白差異。這些 Git 顯示選項會清除選取並切換為唯讀；按 **Reset view** 回到原始差異，才能再次部分 Stage、Unstage 或 Discard。
- 圖片兩端都存在時並排顯示 **Before** 和 **After**，每張上限 10 MiB。多檔案差異視窗與 Compare 可按 **Tree** 瀏覽可收合的目錄，再按一次或在 Compare 選 **Flat** 即可返回。

### Stash Manager

![Stash Manager 共用清單與快照差異](screenshot/demo-stashes.png)

點工具列 **Stashes**，或右鍵點 Stash／未提交列。可依訊息、分支提示或 SHA 搜尋完整共用清單，即使基底不在圖上也找得到。操作目標固定為上方顯示的機器與工作樹，不跟著終端機焦點切換。外部變更後請按 **Refresh**。

- **All tracked**、**Staged**、**Unstaged**、**Extra files** 顯示不同快照間的差異。點檔案看 Diff。**Compare** 可與 HEAD、分支、即時工作樹或另一筆 Stash 比較；額外檔案只比相關路徑。
- **New Stash…** 先預覽各類數量。可選 Default、Keep index 或 Staged only（Git 2.35+）。前兩者可另含未追蹤檔或全部檔案。含忽略檔時須另行確認：可能連金鑰一起存進 Git 並從磁碟移除。
- **Apply** 保留來源。**Pop** 只在套用成功後才嘗試移除。兩者都不要求 `--index`。已套用但移除失敗時，**不要再套用**，先查 `git status` 和 `git stash list`。**Create Branch…** 從原始基底建分支，切換後套用並保留來源。
- **Restore Files…** 只將所選快照的完整檔案寫入工作樹。有本機修改或路徑碰撞就停止；改名不刪舊路徑，刪除需額外確認。
- **Rename**、**Drop** 和 **Clean Up…** 影響所有連結工作樹。可依提交時間篩選超過 30／60／90 天的項目，手動勾選、預覽再確認。清單變動即停，不回滾已完成的移除。

管理器的寫入需要 repo 所在機器有 Python 3.8+。改名和移除限 files 格式的 Git refs，且須能唯一識別項目；移除最後一筆需要 Git 2.27+。寫入前按 **Esc** 返回；斷線不代表操作已取消。

### Worktree Manager

![工作樹清單與狀態](screenshot/demo-trees.png)

點 **WT / Worktrees** 搜尋、篩選及排序工作樹。最多同時讀取兩份狀態，不自動 Fetch。可開啟 Space、查看變更、比較 HEAD，或從更多選單操作終端機、Agent 和鎖定。從圖表提交、分支或管理中心建立工作樹。只能移除乾淨且未使用的其他連結工作樹，保留分支；清理失效紀錄前會列出預覽。

### Git Blame

![逐行作者與版本](screenshot/demo-blame.png)

在檔案上按右鍵或從 File History 選 **Blame**。工作目錄以選單標示的已提交版本為準，不含未提交修改。點選一行（或 ↑/↓、j/k），點 SHA 或按 Enter 跳到對應 Commit。**Blame Previous Revision** 追溯該行來源的上一版，新增行定位到鄰近位置；**Back** 返回。**Ignore Whitespace** 用 `-w` 重新計算歸屬。有執行中的 Agent 時，可主動請它解釋該行的原始修改。

### 檔案歷史

![檔案歷史與差異](screenshot/demo-history.png)

在 Commit 詳細資訊、Staging、Compare 或進階搜尋結果的檔案上按右鍵，可複製路徑、在 macOS 開啟本機檔案，或查看已追蹤檔案的 File History。Follow renames 依 Git 相似度追蹤改名。Full File 查看完整內容，Show in graph 跳回圖表；按住 Cmd/Ctrl 點兩個版本可比較單檔。Restore this version 會先預覽寫入的工作目錄路徑與差異，有未提交變更時需再次確認。不改動暫存區，拒絕衝突檔案與符號連結。Repo 所在機器需有 Bash。

### Recovery Center 歷史復原中心

![HEAD 操作紀錄與復原操作](screenshot/demo-recovery.png)

點圖表標題列的歷史圖示，或在 Branch Manager 對本地分支按右鍵選 **View Branch Reflog…**。可查看目前工作樹的 HEAD 或本地分支紀錄，每次載入 100 筆。用 SHA、分支、操作者或訊息搜尋已載入的紀錄，並依操作類型篩選。可比較操作前後版本，或將任一可用版本與 HEAD 比較。

從操作前或後的提交建立新本地分支，不會自動切換、重設或改動暫存區。建立後可另選 Checkout。Reflog 會過期，無法找回未提交的檔案或已清除的物件。使用 reftable 等非 files 後端時只顯示操作後 SHA。

### Branch Manager 分支管理

![分支與追蹤狀態](screenshot/demo-branches.png)

![檢視已合併分支清理候選](screenshot/demo-cleanup.png)

點 Git Tree 標題列的分支名稱（含 detached HEAD）開啟 **Branches**。列表涵蓋所有本地與遠端追蹤分支，不受圖表載入筆數限制。**Refresh** 只重讀本機 Git 資料；要更新遠端追蹤資料請用 Fetch。開啟列表不會連線查詢伺服器。

- 搜尋名稱、upstream、SHA、作者或 commit 標題；可依本地／遠端、收藏、合併狀態、追蹤目標消失（**Gone**）、未設定追蹤（**No upstream**）、工作樹或 **Stale**（最後提交超過 90 天）篩選。支援按更新時間、名稱、超前或落後數排序。目前分支置頂，其次是 ★ 收藏。點選後在下方查看完整 ref、提交與工作樹資訊。
- **Merged into** 只切換 Git 祖先關係的判定基準，不會執行合併。兩個合併篩選都排除基準本身；Squash Merge 可能仍顯示未合併。預設優先使用遠端預設分支，再找 main／master、目前或其他可用分支。同機器、同 repo 的工作樹共用收藏、排序、篩選及基準。
- 雙擊或按 Enter 切換分支。右鍵或 **⋯** 可定位圖表、比較、建立、本地改名、設定或取消 upstream、合併、rebase、刪除及使用適用的 GitHub／GitLab 操作。改名不會修改遠端。其他工作樹使用中的分支可跳到已開啟的 Herdr 分頁或複製路徑。遠端分支可單獨 Fetch 或建立追蹤分支。遠端刪除核對預期 SHA；本地刪除使用 `git branch -d`。

右鍵點圖上的**分支標籤**或 **Branches** 的分支列。例如目前在 `feature/login`，右鍵點 `develop`，選 **Update current branch** 會更新 `feature/login`；選 **Update selected branch** 則先切到 `develop`，完成後留在該分支。再點一次確認方向；Rebase 會改寫被更新分支的歷史。自動切換要求工作樹乾淨（含未追蹤檔），其他工作樹使用中的分支會停用這組操作。遠端追蹤分支只有第一組。兩者都不推送、不自動 stash。若 Git 停下，請核對目前分支，解決衝突或中止操作。

![雙向 Merge 與 Rebase 選單](screenshot/demo-branch-integration.png)

**Clean Up…** 依 **Merged into** 的目標列出所有本地分支，不沿用列表篩選。逐一勾選或按 **Select eligible**，再按 **Review** 核對分支名稱與 SHA，最後按 **Confirm delete**。上游消失、未設定上游或最後提交超過 90 天（日期標色）都不代表可刪除。只有分支 tip 已包含在目標歷史中才符合資格；Squash Merge 可能不符合。

目前分支、預設分支、合併目標、任何工作樹正在使用的分支及收藏分支一律排除。**Protect** 可輸入完整名稱或以 `*` 結尾的前綴，依機器與 Repo 自動儲存，預設為 `main master develop release/* hotfix/*`。編輯規則會清空選取。刪除前會重新檢查資格與 SHA，再逐筆執行 `git branch -d`。Git 仍可能依 HEAD 或上游拒絕刪除；遇錯即停，先前已刪除的分支不會自動還原。不強制刪除、不 Fetch，也不刪遠端分支。

### Tag Manager 標籤管理

![標籤版本與操作](screenshot/demo-tags.png)

點圖表標題列的 **Tags** 或從 **Branches** 切換。可搜尋名稱、訊息、標記者或 SHA，不受圖表載入筆數限制。支援 **Version**（數字版本與預發行版）、**Name**、**Date**（UTC，輕量標籤採 commit 日期）排序。雙擊或按 Enter 查看詳細資訊。僅查詢遠端清單不會取得日期與訊息。

- 點 **+ New Tag** 或在圖表右鍵選 **Create tag here…**，從分支、標籤或 SHA 選定目標並確認 commit。Lightweight 直接指向 commit；Annotated 需填訊息，不簽章。預設只建立本地標籤。勾選推送後若失敗，本地標籤仍保留，按 **Retry Push** 只重試推送。
- **Refresh local** 不會連線。選擇遠端後按 **Check remote** 查詢，快取一小時；**Refresh remote** 可強制更新。未查詢或查詢失敗不會被當作僅存在本地。**Conflict** 表示標籤物件 SHA 不同，即使兩者指向同一 commit 也算衝突。
- 右鍵或 **⋯** 可推送、抓取遠端獨有標籤、確認後刪除。刪除遠端標籤需核對已查詢的版本。兩端物件相同才提供合併刪除，先刪遠端再刪本地。不強制覆寫標籤。推送與遠端刪除要求唯一且相同的 fetch／push URL。遠端操作後快取失效，需再次查詢。
- **Compare with Previous Tag** 從歷史可達的較早版本中優先找同前綴標籤，排除相同 commit。也可在第一個標籤選 **Select for Compare**，再從另一個標籤比較。另支援與 HEAD 比較、定位圖表、建立分支、切換至 detached HEAD、複製名稱與 SHA，以及開啟已辨識的 GitHub／GitLab 標籤頁。僅存在遠端的標籤需先 Fetch 才能操作本地歷史。

### Release Hold 上版管制

![待 UAT 的上版管制清單](screenshot/demo-holds.png)

- 右鍵點選**合入 trunk 的雙親 Merge Commit** → **Hold for Release…**，或從 **Tags → Holds → + New Hold** 開啟。確認合併 SHA、標籤名稱和原因。名稱預設用來源分支的 Jira ID，沒有 ID 時用分支名，也可自行修改。例：12 月 22 日將 `feature/JXDC-3801_login_fix` 標為 `hold/1222_JXDC-3801`。日期代表首次 Hold，不會自動到期。
- **Push tag to origin** 預設勾選，可能觸發 Tag Pipeline。已有同名標籤不會覆寫，會改用加上序號的名稱供你確認。同一筆 merge 只能有一個 Hold。若已設定 origin，取消推送仍會先連線查重。推送失敗保留本機附註標籤，可按 **Retry Push**。
- 圖上本機 `hold/` 標籤以橘色顯示。右鍵可看詳情、用 **View Changes** 與第一親比較，或開啟 **Open Hold Manager**。可搜尋日期前綴、Jira ID、SHA 或本機附註。**Refresh origin** 查詢共享標籤；只有遠端有的標籤須先 Fetch 才能看原因。自動選擇上一版時略過 Hold。
- UAT 通過後選 **Unhold**，核對範圍再按一次確認。兩側一致時先刪 origin 再刪本機；只有單側時只刪該側。物件衝突或預覽過期會停止。其他人的本機標籤不會同步刪除。不建立、Revert 或還原任何 Release Branch。

### Release Line 上版內容核對

![切版前預覽下一版](screenshot/demo-release-preview.png)

![確認要排除的 Hold 與執行順序](screenshot/demo-release-exclude.png)

![勾選要補回的 merge](screenshot/demo-release-line.png)

![補回前確認目標、順序與預估衝突](screenshot/demo-release-restore.png)

![批次停在衝突](screenshot/demo-release-stopped.png)

- 從 **Tags → Holds → Release Line…** 開啟，或使用 **Branches** 的分支選單。每個 repo 首次使用時選擇 trunk，再選 Release Branch 或標籤。**Compare with** 可不選，通常選上一版。
- 每筆合入 trunk 的雙親 merge 會依歷史中的 revert 和 cherry-pick，顯示為 **Included**、**Excluded**、**Restored** 或 **Not in line**。沒有 `-x` 的 cherry-pick 會用作者、作者時間和標題對回原 merge。線索不足時列入 **Needs review**。
- **切版**：從 **Tags → Holds → Create Release…** 使用記住的 trunk 或本機 `trunk`。要從其他起點切版，先在 **Release Line** 設定 **Line** 和可選的 **Compare with**；能比較時會依預估衝突建議起點。按 **Create Release…** 選擇起始提交，輸入新分支名稱和獨立工作樹路徑。確認建立後自動顯示新 Line，不切換原工作樹。
- **補回**：續接上一版時，Line 選已 checkout 的 Release Branch。**Select Suggested** 勾選 trunk 上沒有 Hold、這條線還沒有的 merge；點選該列或按空白鍵可增減。按 **Restore…** 檢視目標、順序與預估衝突，再確認一次才會執行 `git cherry-pick -x -m 1`，由舊到新，不推送。
- **停在衝突**：上方出現與主畫面相同的[提示列](#衝突)，解決後按 Continue 做完剩餘項目。可以關閉視窗，重開後仍能接續。
- **排除**：共用標記請先在 Holds 按 **Refresh origin**。在新分支選 **Exclude → Select Suggested**，勾選仍包含且有 Hold 的 merge，不含上一版已出貨或比較紀錄不明者。點選列或按空白鍵調整。**Review Exclude** 顯示目標、順序與預估衝突，再確認才會對原 merge 由新到舊執行 `git revert --no-edit -m 1`。不刪 Hold。切換 Exclude／Restore 會清空勾選。
- **完成後**：以相同的比較對象核對內容，再建置與送測。
- 確認 **Excluded in …, included now**：上一版排除，這次卻沒有 Hold。**Only on …, not in this line** 是直接改在上一版的修正，仍需要的話請帶回 trunk。
- 先看 **On Hold but included**。**Already shipped, still on Hold** 是可能忘了 Unhold 的項目。也要看 **Other commits**：訊息已改寫的補回只會出現在這裡。
- **Copy Report** 複製 Markdown。若 Release Branch 之後會刪除，請貼到能長期保存的地方。
- 批次操作只在已 checkout 非 trunk 本機分支、追蹤檔與暫存區乾淨的工作樹執行。不自動推送。衝突預估需要 Git 2.45 以上。僅列 trunk 最近 500 筆雙親 merge，不支援 squash；推送前仍需建置與測試。

### AI Release Notes 版本說明

![版本說明編輯器與手寫範例](screenshot/demo-release.png)

圖中文字為手動輸入的範例，並非 Agent 生成。

在 **Tags** 對指向 commit 的本地標籤按右鍵 → **Generate Release Notes…**。**To** 是選取的標籤，**From** 預選歷史可達的前一版。兩端都能用名稱或 commit SHA 搜尋；找不到前版時請手動選擇起點。兩個本地標籤必須指向不同 commit，且目標需有新增提交。**View changes** 可直接比較兩版；歷史分歧時會顯示提示。

可選 **Developer Changelog**、**QA Notes**、**User-facing Notes**、**GitLab Release** 或 **GitHub Release**。按 **Generate** 才會重新核對兩個標籤，將固定的 commit SHA 交給畫面上顯示、在此 Repo 內執行的 Herdr agent。開啟視窗不會呼叫 AI。沒有 agent 仍可手動編寫並複製 Markdown。提示要求只讀取本地歷史，不發布、不推送。

可用 **Cancel AI** 取消、**Regenerate** 重產、**Undo generation** 回復產生前的內容、**Copy Markdown** 複製編輯結果。只有成功產生才會取代原稿；切換格式或標籤會分別保留草稿，關閉視窗後清除。分享前請自行核對，不會自動發布。AI 回傳上限 64 KiB，逾時 10 分鐘。

### 比較 Commit 與分支

![比較標籤與 HEAD](screenshot/demo-compare.png)

- 右鍵第一筆 commit → **Select for compare**，再右鍵第二筆 → **Compare with selected**。也可以按住 ⌘（或 Ctrl）依序點兩筆 commit。第一筆以 SHA 固定，按 × 可取消。
- 右鍵 commit、分支或 tag → **Compare with HEAD**、**Compare with working tree** 或 **Compare with branch…**。點擊的版本在左側。兩端都能搜尋本地分支、遠端追蹤分支與 tag；**⇄** 交換方向。**Refresh** 重讀版本及工作目錄，不會 fetch 或切換分支。
- **Direct** 直接比較兩端（`git diff A B`）；**Since merge base** 只看右側自共同祖先以來的變更（`git diff A...B`）。兩種模式的 commit 數都只計 `A..B`。Working Tree 僅支援 Direct，包含已暫存、未暫存和未被忽略的未追蹤檔案。增刪行數不計未追蹤及二進位檔案。
- 點檔名或用 ↑/↓、`k`/`j`、Home/End 瀏覽唯讀差異。Esc 返回或關閉視窗。有可用的 Agent 時，**Ask *agent* to review** 會將解析後的比較範圍送到 Agent 的終端機審查；Working Tree 讀取當下的檔案內容。

### 右鍵選單

Commit：

- Copy commit SHA
- Select for compare／Compare with selected、HEAD、working tree 或 branch
- Show only \<branch\> / Show all branches
- 不透過 Agent 直接建立 GitHub PR 或 GitLab MR
- Ask *agent* to create a pull request（GitHub）或 merge request（GitLab）
- Cherry pick（merge commit 自動加 `-m 1`）、Revert
- Create branch here（在選單輸入名稱）、New Worktree…（開啟建立工作樹表單）、Create tag here…（開啟建立標籤表單）
- Hold for Release…（只在雙親的 merge commit 出現，見 [Release Hold](#release-hold-上版管制)）
- Interactive rebase \<branch\> onto \<sha\>…（見 [Interactive rebase](#interactive-rebase)）
- Checkout \<sha\>（detached HEAD）
- Reset 目前分支到這個 commit：soft、mixed、hard
- 刪除本地分支（未合併時會再問一次改用 `-D`），或連同 origin 上的同名分支一起刪
- 遠端分支：checkout 成追蹤它的本地分支（已有同名本地分支時改成切過去），或刪除遠端上的分支
- Tag（`hold/` 除外）：推到 origin（沒有 origin 時用第一個 remote）、刪除本地 tag、連同遠端一起刪

Stash:Apply 使用選取的 SHA。Pop 套用該 SHA,成功後才移除。Pop、Drop 會核對位置與 SHA,清單變動時請重新整理。仍可用 Copy stash SHA 複製版本。修改訊息會核對整份清單,替換前備份原始 reflog。Pop、Drop 與修改訊息需在 repo 所在機器安裝 Python 3.8+,且 Git 使用 files 格式的 refs。若中途異常關閉,請先檢查 stash 清單與工作目錄再重試;原始 reflog 備份可能保留在 Git 共用目錄的 `git-tree-backup-*`。

在衝突檔案選擇 **Resolve Conflicts…** 開啟[衝突視窗](#衝突)，或選擇 **Mark as Resolved…**，確認後暫存目前內容或刪除結果。偵測到疑似衝突標記時會額外警告。不會自動繼續 merge 或 rebase。

未提交的變更：Ask *agent* to commit、Stash all changes（`git stash push --include-untracked`）、Discard all changes（`git reset --hard HEAD` 再 `git clean -fd`：未追蹤的檔案會被刪除，被 ignore 的檔案保留）。

**Ask *agent* to commit**（會顯示 agent 的名稱，例如「Ask Claude Code to commit」）會用 `hc send` 把一段 prompt 送進那個 agent 的終端機並切過去。prompt 要它用 `git status` 和 `git diff HEAD` 看變更、stage 屬於這次工作的檔案、照 `git log` 的風格與語言寫 commit message，而且不要 push。送給的 agent 是目前聚焦 pane 裡的那個；沒有的話，選這個 space 裡資料夾在 repo 內、最近有動靜的 agent。都沒有就不顯示這個項目。

**Ask *agent* to create a pull request / merge request**：這列上的每個分支（右鍵在分支標籤上時只有那一個）只要 remote 在 GitHub 或 GitLab（看 remote URL 的 host）就會出現。遠端分支用它自己的 remote；本地分支用 origin，沒有的話用第一個符合的 remote。prompt 要 agent 自己判斷 repo 的主分支（remote 的預設分支）並設成 target、需要時先 push、照 `git log` 的語言依 commit 內容寫標題和描述，再用 `gh pr create` 或 `glab mr create` 建立。送給哪個 agent 的規則和 commit 相同。

選單裡可以用 ↑/↓ 移動、Enter 執行、Esc 關閉。會丟失資料或影響別人的動作（hard reset、discard 變更、detached checkout、刪除遠端分支或 tag、drop stash）要點兩次才會執行。

### 從分支查看 GitLab MR / GitHub PR

![開啟與複製 MR 連結](screenshot/demo-provider.png)

離線介面示例，使用虛構 GitLab 資料，未送出請求。

右鍵分支標籤查看開啟中的請求；若有多個可能的分支或遠端，先點 **Choose branch / remote…** 選擇。只有確認有開啟中的請求（含 Draft），才顯示 **View MR on GitLab**／**View PR on GitHub** 和 **Copy MR URL**／**Copy PR URL**。不顯示已關閉或合併的紀錄。多筆時可依目標分支選擇。分支、commit 與 repo 網頁連結不需要登入 CLI。

首次查詢會取得專案開啟中的請求。同一個 remote 的分支共用 **1 小時**的記憶體快取，查無結果也會快取，不在背景輪詢。Push 成功或遠端追蹤分支有變動時，會清除相關快取。若剛在網頁新增、關閉或合併請求，或切換了 CLI 帳號，按 Git Tree 的 **↻** 再開分支選單即可立即重查。查詢失敗不快取。

- GitLab 使用 `glab auth login --hostname gitlab.com`（自架時換成自己的主機），GitHub 使用 `gh auth login --hostname github.com`。沿用 CLI 的登入狀態，Git Tree 不要求輸入或保存 PAT。缺少 CLI 或需要登入時，選單會提供安裝或登入指引。
- 遠端分支使用該 remote；本地分支使用 upstream 的 remote 與分支名。沒有 upstream 且有多個可用 remote 時由你選擇。支援 HTTPS、SSH 與 GitLab 子群組。自架主機若無法自動辨識，可執行 `git config --local gitTree.code.example.com.provider gitlab`（替換主機名；也可指定 `github`），再按 ↻。
- 使用 Herdr 遠端機器時，請在 repo 所在機器安裝並登入 CLI。查詢在該機器執行；網頁與剪貼簿在本機開啟與使用。

### 建立 GitLab MR / GitHub PR

![合併請求草稿表單](screenshot/demo-request.png)

離線介面示例，使用虛構 GitLab 資料，未送出請求。

右鍵點選來源分支。查詢成功且沒有開啟中的請求時，選 **Create Merge Request…** 或 **Create Pull Request…**。沒有遠端追蹤紀錄時，選單可能顯示 **Push & Create…**；表單會查實際遠端狀態，再決定是否需要推送。這與委託 Agent 直接建立請求是兩個獨立操作。

1. 在 **Target branch** 搜尋同專案或 Fork 直屬上游的分支。若要與上游比較，請先加入對應 Git remote。本地分支沿用選定的 upstream 分支名稱；點遠端標籤則使用遠端 commit，不使用同名本地分支。**View changes** 預覽從 merge base 開始的已提交差異，不含暫存或未暫存內容。缺少 commit 時可能會抓取 Git 物件，不切換分支。
2. 編輯標題（單一 commit 自動帶入）和 Markdown 描述。可選用目標分支的範本，或請執行中的 repo Agent 產生標題與描述。草稿提示只要求撰寫內容，不要求推送或建立請求。表單依來源分支自動儲存在本機，重新開啟時還原，建立成功後清除。若分支有變動，請重新檢查差異。
3. 可選擇 Assignees、Reviewers、Labels、Milestone 或 **Create as draft**。GitLab 依專案設定提供 Squash 和合併後刪除來源分支。GitHub 先建立 PR 再設定成員與標籤等資料；若後續設定失敗，請從回傳的連結補上，不要重建 PR。
4. 確認目標後按 **Create**。需要推送時，另行確認要推送的來源版本和目的分支，不會 Force Push。送出前會重新檢查重複請求與分支版本，不依賴選單快取。若本地落後或分歧，請先同步；若網路中斷，重試前請先確認遠端結果。

**Rules…** 設定新草稿的目標分支，每行一條，例如 `feature/* -> develop`、`hotfix/* -> main` 或 `* -> develop`。優先採用第一條符合名稱或前綴的規則，其次是 Repo 預設值（`*`）、上次選擇、Provider 預設分支及遠端 HEAD。已儲存的草稿保留原目標。

### 從 staging popup 提交

![暫存、未暫存檔案與提交草稿](screenshot/demo-staging.png)

![從未暫存差異選取部分變更](screenshot/demo-partial.png)

從 **Uncommitted changes** 開啟檔案後，按 Esc 關閉 diff，焦點會回到檔案清單。再按一次 Esc 即可關閉清單視窗。

輸入路徑篩選兩份清單。勾選或 Cmd/Ctrl 點選切換，Shift 點選範圍；變更篩選會清除選取。**Stage visible**／**Unstage visible** 只處理符合篩選的檔案，不允許暫存衝突檔案。直接點檔名仍可預覽 Diff；衝突檔案則開啟[衝突視窗](#衝突)。

**Commit all staged (N)** 會提交全部暫存內容（N 個檔案），包含篩選隱藏的檔案。手動與 AI 草稿依機器、工作樹與分支（detached 時依 Commit）保存在本機 Herdr。關閉視窗或 hook 失敗不會清除，可按 **Clear draft** 刪除。AI 讀取固定的暫存快照；HEAD 或暫存內容變動時，需重新產生或檢查並確認草稿才能使用。

**Amend previous commit…** 顯示 HEAD，依本機遠端追蹤分支提示已發布的風險。確認時可沿用原訊息或使用草稿。沿用原訊息會保留未使用的草稿，使用草稿提交成功後才清除。兩者都不會額外 Stage 或 Push。

**Ask *agent* for commit message** 將只產生草稿的要求送給開啟 popup 時捕捉的主 pane AI。Popup 保持開啟並顯示 loading；回傳的摘要與本文會填入 **Commit message**，由你檢查後按 **Commit all staged (N)**。AI 只讀 staged 變更並遵循 repo 的訊息風格，不會 stage、commit 或 push。沒有 staged 變更或可用 AI 時停用按鈕。**Cancel** 使用 herdr-core 的 agent-aware interrupt（有回報狀態的 AI 使用 Esc），等待確認工作確實停止；若仍在工作或中斷失敗，顯示錯誤並允許再次 Cancel 重試。保留原草稿，取消後的遲到結果不會填入。右鍵選單的 **Ask *agent* to commit** 維持既有提交流程。


### 衝突

merge、rebase、cherry-pick 或 revert 停在衝突時，標題下方會出現一條提示，寫出是哪種操作、還有幾個衝突檔案：

- **Open Changes**：開啟 staging popup。點衝突檔案或 **Resolve…** 直接解決，也可以在其他編輯器改完後選 **Mark as Resolved…**。
- **Continue**：所有衝突都解決並 stage 後才能按；沿用 git 準備好的訊息，不會開編輯器。merge 用 `git commit --no-edit` 完成。
- **Skip _SHA_**：cherry-pick 沒有衝突且追蹤檔沒有變更時，取代 Continue。確認解法符合預期後再按，只跳過這筆，Git 會繼續套用後續提交。不會暫存未追蹤檔。若只有未暫存的追蹤檔變更，請先用 **Open Changes** 檢查。
- **Abort**：放棄這次操作。批次若已完成一部分，會先顯示要移除幾筆提交，再按一次才執行。
- **批次進度**：一次 cherry-pick 或 revert 多筆時，提示列會顯示已完成與剩餘筆數，從終端機開始的也適用。
- **Stop Here**：保留已完成的提交，結束批次。出現在兩種情況：你已自行提交這一筆，此時 Git 無法再退回，Abort 會停用；或這一筆被本機檔案擋住，此時沒有 Continue，因為 Git 會不提示就略過它。移開檔案後，再執行剩下的項目。

![空的 cherry-pick 與要跳過的提交](screenshot/demo-empty-pick.png)

**Resolve…** 一次處理一個檔案：

![選邊並編輯結果](screenshot/demo-conflict.png)

- **Accept Current**、**Accept Incoming**、**Accept Both** 會填入目前選取的衝突，也可以直接編輯結果。Rebase 時，Current 是要接上去的分支，Incoming 是正在重放的你的提交，標題會寫明。
- **Ask *agent* to resolve** 把檔案目前的文字（含未儲存的編輯）交給 repo 中執行的 agent。建議與簡短說明只填入編輯器；它無法判斷的，或你在等待時改過的衝突，都會保留。**Undo AI** 可還原。
- **Save** 只寫入檔案，仍維持衝突狀態。**Save & Mark as Resolved** 在沒有剩餘衝突時一併暫存該檔。兩者都不會繼續 merge 或 rebase。若讀取後檔案、HEAD 或 index 已變動，就不寫入。
- 其中一側刪除檔案時，可保留檔案或選 **Delete File…**。
- 支援 1 MiB 以內、換行一致的 UTF-8 文字檔，其餘請用編輯器處理。Repo 所在機器需有 Bash。

![待審閱的 AI 建議](screenshot/demo-conflict-ai.png)

### 修改 commit 訊息

選取 HEAD commit 時，訊息右上角會出現編輯按鈕，點了就可以直接修改訊息：

- ⌘Enter 或 **Amend** 儲存，Esc 或 **Cancel** 放棄修改。
- 執行的是 `git commit --amend --only --allow-empty -m <訊息>`，只改訊息：已經 stage 的檔案維持 stage，不會被加進這個 commit。沒有檔案變更的 commit 也能改訊息。
- 空白訊息不會儲存；訊息沒變時只會關閉編輯。
- amend 前會再確認一次 HEAD。如果 HEAD 已經變了（例如在 terminal 裡又 commit 了），就不會 amend。
- 其他 commit 不會顯示這個按鈕；merge、rebase、cherry-pick 或 revert 停在衝突時也不會顯示。
- 如果這個 commit 已經在 upstream 上，完成提示會說明；之後按 Push 會提供 [force push](#force-push) 來取代遠端的版本。

### Interactive rebase

在 HEAD 以下的 commit 按右鍵，選 **Interactive rebase \<branch\> onto \<sha\>…**。視窗會列出它之後的每個 commit（新的在上），每列有一個動作下拉選單，預設是 Pick：

| 動作 | 效果 |
|---|---|
| Pick | 保留這個 commit |
| Reword | 保留並修改訊息，在該列下方的輸入框裡編輯 |
| Squash | 合併進下面那個 commit，git 會保留兩者的訊息 |
| Drop | 移除這個 commit，該列會加上刪除線 |

**調整順序**：在每列動作選單以外的地方按住不放，稍等一下或一開始移動，該列就會被拿起來跟著游標走。拖曳時其他列會即時滑開讓位，畫面上的順序就是最後的結果。放開就保留；按 Esc 或在視窗外放開，所有列都回到原位。拖到列表上下邊緣會自動捲動。rebase 會照畫面上的順序重放 commit，最舊的在最下面。

- **Start rebase** 依照你的選擇執行 `git rebase -i --autostash`，不會開編輯器。未提交的變更會先 stash，完成後還原。
- 最舊的 commit 設成 Squash（下面沒有可以合併的 commit）、Reword 的訊息是空的，或範圍內有 merge commit 時，Start 不能按，並會顯示原因。
- 有 commit 設成 Drop 時，Start 要點兩次。
- rebase 成功時視窗不會關閉：上方一列綠色文字顯示結果，列表重新載入改寫後的 commit，動作全部回到 Pick，可以接著再做一次。用 Close、× 或 Esc 關閉。
- rebase 停在衝突時，視窗會關閉，改由衝突提示列的 Continue / Abort 接手。
- 如果其中有 commit 已經在 upstream 上，視窗在 rebase 前後都會說明；之後按 Push 會提供 [force push](#force-push)。
- 只有在分支上（不是 detached HEAD）、該 commit 是已載入歷史裡 HEAD 的祖先，而且沒有停住的 merge、rebase、cherry-pick 或 revert 時，選單才會出現這個項目。

### Force push

![強制推送前的分歧預覽](screenshot/demo-force.png)

**Push ↑** 因為 upstream 有你的分支沒有的 commit 而被拒絕時（通常是 amend 或 rebase 了已經 push 過的 commit），會跳出對話框，而不是只顯示錯誤：

- 顯示分支超前與落後 upstream 的 commit 數，並列出 force push 會從遠端移除的 commit（最多 8 個，其餘只顯示數量）。
- **Force push** 綁定預覽的本地與 upstream SHA。即使背景 fetch,Git 仍以預覽時的 SHA 核對遠端分支。分支或推送目標改變時需重新預覽。
- **Cancel** 或 Esc 不改動遠端。
- 如果沒有需要取代的 commit，會照舊顯示「Pull (or rebase) first」的錯誤。

## 更新

- repo 取自聚焦 pane 的 cwd，取不到時改用 space 的 folder。遠端 machine 上的 space 也可以用，git 指令會在那台機器上執行。
- 視窗在前景時每 2 秒檢查 refs 和 HEAD，有變動才重新載入 log。`git status` 只在 `watchFolder` 看到檔案變動後才跑，另外每 30 秒保底一次；遠端 repo 無法監看，改成每 6 秒一次。
- 所有讀取都加上 `--no-optional-locks`，不會寫入 `.git`。會連到遠端的 git 指令設定 `GIT_TERMINAL_PROMPT=0`，需要帳密時直接失敗，不會卡住。
- 標題列的 `↻` 可以手動重新整理。

## 安裝

mod 內部以 `git-tree` 這個名稱開啟自己的選單與 diff 視窗，所以資料夾必須叫 `git-tree`：

```sh
git clone https://github.com/timlu33/herdr-kraken.git ~/.config/herdr-app/mods/git-tree
```

## 開啟

`mod.json` 是 `{ "place": "none", "focusable": true }`，所以 Herdr 不會自動把它放進 layout，可以從下面擇一：

### 當成 Files、Changes 旁的側邊面板（推薦）

Git Tree 會放在 Herdr 預設 layout 右側的面板裡，tab bar 右上角、Files 和 Changes 旁邊多一顆 **Git Tree** 按鈕。點一下顯示面板，再點一下收起；每個 space 會記得自己開的是哪個面板。Herdr 內建的 tab bar 只有 Files 和 Changes 兩顆按鈕，而 shipped 的 layout 和 mod 都是唯讀，所以兩者都要先 clone：

1. clone layout 和 tab bar（`layout.clone` 會同時切換到 clone 出來的 layout）：

   ```sh
   herdr-app do layout.clone '{"name":"main","as":"my-main"}'
   herdr-app do mod.clone '{"name":"sheet-tabs","as":"my-tabs"}'
   ```

2. 在 `layouts/my-main.json` 裡，把 `tabs` block 改成用 clone 出來的 mod（`"mod": "my-tabs"`），並在 `panel-body` stack 的 `children` 裡、`changes` 後面加上 Git Tree：

   ```json
   { "id": "git-tree", "type": "block", "content": { "mod": "git-tree" } }
   ```

3. 在 `mods/my-tabs/main.js` 裡，把這個面板加進可用清單，並在 Changes 按鈕後面畫出它的按鈕：

   ```js
   const enabled = [...(shared("workspace.panels") ?? ["files", "changes"]), "git-tree"];
   // ...
   .when(panelIcons, el => el.child(panelButton("git-tree", "Git Tree", "mods/git-tree/git-tree.svg")))
   ```

   按鈕和 Files、Changes 一樣執行 `layout.select {stack: "panel-body", child: "git-tree"}` 與 `layout.show {id: "panel"}`。如果 tab bar 太擠，把按鈕寬度（含文字約 86 px，只剩圖示時 32）加進 `panelWidths` 和 `iconWidths`，這兩個值決定文字何時縮成圖示。

4. 檢查兩者：`herdr-app check ~/.config/herdr-app/mods/my-tabs`，並確認沒有出現 `layouts/my-main.error`。

### 不改 layout，臨時打開

- 指令面板：**Git Tree** 會開成一個新 tab。
- 從 shell：

  ```sh
  # 當成 pane 開在目前 pane 右邊
  herdr-app do pane.split --direction right --mod git-tree

  # 或開成一個新 tab
  herdr-app do tab.new --mod git-tree
  ```

## 檔案

[開發文件索引](docs/README.md) 收錄現行架構、設計決策、功能實作、操作安全、測試與路線圖。

| 檔案 | 用途 |
|---|---|
| `main.js` | 主畫面、選取、提交操作與 Fetch/Pull/Push |
| `core/` | Repo 定位、刷新、輪詢與浮層生命週期 |
| `git/` | 共用 Git 讀取參數與執行層、提交紀錄與檔案統計解析、工作樹狀態與 Stash 操作 |
| `graph/` | 分支線排列、標籤尺寸、繪圖、搜尋、快速篩選、鍵盤與拖曳 |
| `search/` | 完整歷史搜尋、查詢語法、篩選、結果詳情、儲存搜尋與搜尋紀錄 |
| `views/` | 工具列、提交詳情、衝突提示、檔案右鍵選單與選單共用的捲動區 |
| `menu.js` | 右鍵選單與拖曳後的選單；以同一個 mod 的 popup 開啟（`props.menu`） |
| `providers/provider-menu.js`、`providers/` | 遠端與分支判斷、CLI 查詢、分支檢查、推送與建立 MR / PR |
| `providers/request.js`、`providers/request-view.js`、`providers/request-form.js` | MR / PR 表單、目標分支規則、預覽與草稿管理 |
| `refs/` | 分支與標籤管理、Release Hold、版本說明、偏好、版本排序及本地／遠端操作 |
| `recovery/` | Reflog 瀏覽、比較與分支復原 |
| `stash/` | 共用 Stash 清單、快照比較、寫入預覽、還原與清理 |
| `history/` | 檔案歷史、Blame 與還原 |
| `remote/` | 強制推送預覽與執行 |
| `trees/` | 工作樹管理與維護 |
| `compare/compare.js`、`compare/compare-view.js`、`compare/compare-git.js` | 比較視窗、版本選擇及唯讀 Git 比較 |
| `diff/diff.js`、`diff/diff-*.js`、`diff/pickaxe.js` | 共用差異工具列、雙欄排版、行內標記、圖片比較、檔案樹與程式碼搜尋命中行 |
| `staging/work.js`／`staging/work-git.js` | Worktree staging popup 與單檔 Git 操作 |
| `staging/partial.js` | 單行／hunk patch 與安全套用 Git 操作 |
| `staging/conflict.js`、`staging/conflict-view.js`、`staging/conflict-text.js` | 衝突視窗、衝突標記解析與套用建議 |
| `staging/resolve-git.js` | 衝突檔案的核對、寫入與暫存 |
| `ai/ai-commit.js` | 共用的 Ask *agent* to commit prompt、目標選擇與送出 |
| `ai/ai-draft.js`、`ai/ai-request.js`、`ai/ai-release.js`、`ai/ai-conflict.js` | 產生 Commit、MR / PR、版本說明和衝突解法草稿的提示、結構化結果回傳與取消等待 |
| `rebase/rebase.js` | Interactive rebase 視窗；以同一個 mod 的 window 開啟（`props.rebase`） |
| `mod.json` | 放置設定與指令面板項目 |
| `git-tree.svg` | 圖示 |
| `screenshot/` | README 用的截圖與動態示範 |

## 限制

- 一次載入 500 筆 commit，可以用「Load 500 more」增加。基於未載入 commit 的 stash 不會畫出來。
- diff 視窗最多顯示 5000 行，每行最多 2000 字元。
- 部分操作需要完整的已暫存或未暫存文字 diff。衝突、二進位、symlink、截斷或已過期的 diff 不適用。檔尾無換行的替換若無法拆開，請選取完整替換區塊。
- Interactive rebase 沒有 fixup 和 edit（停下來修改）動作；範圍內有 merge commit 時不能用。調換改到相同行的 commit 時，可能會停在衝突。
- 右鍵在標籤上的判斷是用等寬字寬估算的（中日韓文字與 emoji 算兩格），字型差很多時可能對不準；這時選單會列出該列所有分支。
- 其他 worktree 沒有監看檔案變化：它們的列跟著較慢的狀態輪詢更新（約 30 秒，遠端機器約 6 秒），或在目前的 worktree 有變更時一起更新。
- 選單與搜尋的圖示用的是 `mods/workspace-chrome/` 裡的 SVG，那是 shipped mod 的檔案。

## 檢查

```sh
herdr-app check ~/.config/herdr-app/mods/git-tree
```

## 授權

[MIT](LICENSE)
