# Git Graph：分支圖與歷史拓撲

**線連的是 commit 與實際的父提交，不是分支名稱。** 同一個 commit 可以有多個 ref 標籤；同色的線則可能只是重用了同一欄。HEAD 是空心圓，其他 commit 是實心圓，未提交變更是虛線圓，stash 是空心方塊。

點一般提交看細節，再點檔名開啟 [Diff Viewer](diff-viewer.zh-TW.md)。列表有焦點時用 ↑/↓ 或 `k`/`j` 移動，`m` 開選單，Esc 取消選取。**在一般提交上按 Enter 或雙擊會嘗試切換分支**，不是展開細節。要比較兩筆提交，按住 Cmd/Ctrl 依序點選，見[版本比較](compare.zh-TW.md)。點 **Uncommitted changes** 則開啟該工作樹的[暫存視窗](staging-and-partial.zh-TW.md)。

## Cherry-pick 沒有可提交的差異

解完衝突後保留目前分支的內容，或套用已存在的變更，都可能留下 `CHERRY_PICK_HEAD` 但沒有暫存差異。[工作樹摘要](../../git/worktree.js) 依目前工作樹的 porcelain 狀態區分衝突、已暫存、僅有未暫存的追蹤檔和空結果。[提示列](../../views/conflict.js) 只在最後一種情況將 Continue 換成 **Skip 加上短 SHA**。這不是判斷兩筆提交語意相同，不自動跳過或建立空提交。批次停在其他位置時的按鈕，見 [Release Line 的中斷與恢復](release-line.zh-TW.md#g中斷與恢復)。

驗收：保留我方內容並標記解決後，跳過單筆不移動 HEAD；若還有下一筆，Git 會接著套用。改成保留對方變更並暫存則可 Continue。預覽後修改追蹤檔或換掉待套用提交，舊的 Skip 必須拒絕，保留新內容並刷新。四種狀態如何轉移、Skip 何時拒絕，見[操作安全的狀態圖](../safety/git-operation-safety.zh-TW.md#衝突標記解決與繼續是兩個動作)。

## 哪些提交會進入圖中？

[graph/quick.js](../../graph/quick.js) 預設讀 `git log --date-order --exclude=refs/* --all --branches --remotes --tags`：排除 `refs/*` 後，`--all` 只剩各工作樹的 HEAD，因此起點是分支、遠端分支、標籤與工作樹 HEAD。其他工具用自有 ref（如 `refs/orca/*`）保留的提交沒有標籤可說明來源，所以不畫，ref 本身不受影響。Stash 清單另外讀取，避免把 stash 的 index 等內部提交當成一般歷史。[git/log.js](../../git/log.js) 保留完整 SHA、父提交順序與 ref 類別。起始上限 500 筆，Git 多讀一筆以判斷是否顯示 **Load 500 more**；按下後提高上限、重讀並重排整段歷史，不是接上一張獨立的圖。

```mermaid
flowchart TD
    Log["git log：歷史條件與上限加一"] --> Page["保留上限內的 commits 和完整父清單"]
    Page --> Work["withWork：插入各工作樹的變更列"]
    Status["各工作樹的路徑、HEAD、狀態計數"] --> Work
    Work --> Layout["layoutGraph：依等待中的 SHA 分配線道"]
    Layout --> Mark["markWork：標出工作樹虛線的終點"]
    Mark --> Stash["withStashes：在基底上方插入 stash 列"]
    Stack["git stash list：依第一個父提交分組"] --> Stash
    Stash --> Rows["完整頁面的列與線道寬度"]
    Rows --> Draw["虛擬列表只繪製要求的列範圍"]
    Rows --> Hits["快速搜尋比對整個已載入頁面"]
```

這裡有兩種「虛擬」：未提交列不是 Git 物件，stash 列則是把真實 stash 物件投影到基底旁；兩者都不占 500 筆提交配額。另一種是 [main.js 的虛擬列表](../../main.js)：只為可視範圍建立畫面，但線道要先算完一整頁，否則捲到半途無從知道哪些線正在穿過。代價是 **Load 500 more** 會重算既有列，欄號和顏色不宜當作持久識別。

| 操作 | 對圖的影響 |
|---|---|
| `/` 或 Cmd+F | [快速搜尋](../../graph/matches.js) 只比對已載入列的標題、作者、SHA 前綴與可見 ref 名稱；stash 列的 `stash@{n}` 標籤不參與比對。未提交列不搜尋，也不變淡；其他不符合的列變淡，連線不變。 |
| **Show only**、**Current Branch Only** | 從指定分支或 HEAD 追溯可達歷史，兩者後選的取代前者。不是只列該分支獨有的提交。切換 Current Branch Only 會把上限重設為 500 筆；Show only 沿用目前的上限。 |
| **My Commits**、**Unpublished**、**Exclude Merge**、**First Parent** | 在 Git 端先篩選再取頁。My Commits 比對 `user.email`；Unpublished 需要本地分支及其 upstream。改動這些歷史條件會重設上限。 |
| **Hide Remote Labels / Tags / Stashes / Other Worktrees** | 用已載入資料重畫，不刪除 commit。隱藏的標籤也不參與搜尋、右鍵命中或拖曳。 |

## 從父子關係排出線道

[graph/layout.js](../../graph/layout.js) 依子提交先於父提交的順序逐列處理。每條線道（lane）記住下一個要連到的 SHA。

1. 先插入有變更的工作樹。當前工作樹放最上方，HEAD 未載入時仍顯示，但不畫虛線並標示 `HEAD not loaded`；其他工作樹只在 HEAD 已載入時放在其上方。即使共用 HEAD，也以路徑區別。
2. 找出等待本列 SHA 的欄位作為節點位置 `col`；沒有就用第一個空欄。通往本列的線記入 `into`，其他繼續穿過的線記入 `through`。
3. 用 `out` 記往父提交的線。已有人等待同一父提交就共用該線，否則第一個父提交沿用本欄，其餘父提交取空欄。合併提交因此能分出多條線，遇到共同祖先又能合流。
4. 工作樹的虛線到 HEAD 或接上真實歷史處為止。最後才把 stash 插在第一個父提交上方，共用最右側額外一欄，不改變已排好的分支線。

### 逐列讀一次合併

以下實線由子提交指向父提交，虛線表示額外的顯示關係。假設 `M` 是目前 HEAD，另有一份工作樹停在 `B`，stash 的基底是 `A`。圖只表示關係，左右位置以線道計算為準。

```mermaid
flowchart TD
    W["目前工作樹的變更"] -.-> M["M：合併提交"]
    M -->|第一個父提交| A["A"]
    M -->|第二個父提交| B["B"]
    S["stash：額外欄"] -.-> A
    T["另一工作樹的變更"] -.-> B
    A --> C["C：共同祖先"]
    B --> C
```

先只看四個真實提交，假設 Git 的順序是 `M、A、B、C`。欄位從 0 起算，括號裡是處理完該列後各欄等待的 SHA：

| 列 | `col` | `into` | `through` | `out` | 下一步 |
|---|---:|---|---|---|---|
| M | 0 | 無 | 無 | 0、1 | 第一親沿用欄 0，另一親另開欄 1（A、B）。 |
| A | 0 | 0 | 1 | 0 | 欄 1 繼續等 B；欄 0 改等 C（C、B）。 |
| B | 1 | 1 | 0 | 0 | 欄 0 已在等 C，從欄 1 接回去，不再開第二條等 C 的線（C）。 |
| C | 0 | 0 | 無 | 無 | 在本例 C 沒有父提交，線道清空。 |

因此**兩個子提交不一定對應兩條 `into`**：B 的線已在上一列接回欄 0。加回工作樹後，另一工作樹的虛線只需彎入原本通往 B 的線，不應把 M → B 的歷史畫成虛線。同一基底上的多筆 stash 依清單順序共用側欄，不能從相鄰方塊推論它們互為父子。

**斷線不等於根提交。** 若父提交超出頁面、被條件排除，或是 First Parent 略過的其他父提交，就不畫那條線，也不把下一筆可見提交冒充父提交。[graph/render.js](../../graph/render.js) 顯示 `hidden parent` 數量，原始父提交仍供操作和 diff 使用。其他工作樹的 HEAD 或 stash 基底未載入時，對應節點不會出現；當前工作樹的節點則保留，只省略連線。

例如只剩 M、A、C 可見時，M 標示一個隱藏父提交，仍能查看它和第一個父提交 A 的差異。**First Parent** 只追各起點的第一親，即使 B 因另一個起點仍在圖上，M 也不會連向它；**Exclude Merge** 則可能直接移除 M 這一列。

## 跳轉與限制

從[進階搜尋](advanced-search.zh-TW.md) 選 **Show in Graph**，可見結果直接置中；否則 [core/refresh.js](../../core/refresh.js) 與 [graph/visit.js](../../graph/visit.js) 改以該 SHA（stash 用基底）載入 500 筆。**Back to Previous Graph** 恢復原範圍、快速篩選和上限，依 SHA 找回選取及頂端列；多次跳轉仍回最初的圖。若頂端列已消失，改用原列序定位。

[graph/geometry.js](../../graph/geometry.js) 以等寬字估算標籤位置，寬字算兩格。字型差異可能使右鍵命中整列而非單一標籤，操作前請核對選單裡的分支名稱。

**缺列時先確認範圍，再確認讀取是否成功。** [工作樹收集](../../git/worktree.js) 依實際根目錄去重，略過 bare、可清理及無法讀取的其他工作樹。若目前工作樹的狀態讀取失敗，這次沒有工作樹資料；若 `stash list` 回傳非零，這次用空清單排圖。沒有虛擬列不能證明工作目錄乾淨或 stash 已刪除。相反地，歷史查詢失敗會清空本頁並顯示錯誤；使用 **My Commits** 要先設定 `user.email`，使用 **Unpublished** 要有可解析的 upstream。

## 如何驗證

在專案根目錄執行 `node --test tests/graph.test.mjs tests/graph-quick.test.mjs tests/work-git.test.mjs`；`work-git` 的 Stash 案例需要 Python 3.8+ 和 Git `files` refs 後端。核對上述四列只占兩欄，且兩份共用 HEAD 的工作樹仍有不同列。另在 Herdr 對有合併提交的分支開 **Current Branch Only**，依次切換 **First Parent** 和 **Exclude Merge**，用 `git show -s --format=%P <合併提交的完整SHA>` 核對第一親與隱藏數量；重設後，隱藏 stash 不應改動任何一般提交的線道。

HEAD 未載入時，當前工作樹的變更列仍應在最上方。

- [graph.test.mjs](../../tests/graph.test.mjs)：合併分岔與合流、共用 HEAD 的工作樹、stash 基底與寬字標籤。
- [graph-quick.test.mjs](../../tests/graph-quick.test.mjs)：先篩選再分頁、隱藏父提交不亂接線、顯示切換及多次跳轉後復原。
- [work-git.test.mjs](../../tests/work-git.test.mjs)：空 cherry-pick 的 Skip、過期的 Skip 被拒絕，以及跳過後接著套用下一筆。
