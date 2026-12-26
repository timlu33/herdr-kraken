# 主圖狀態與跨視窗訊息

[GitTree](../../main.js#L37-L60) 把主圖狀態放在 View 實例上，傳給其他模組的 `v` 就是這個實例。`cx.notify()` 要求重繪；[render](../../main.js#L335-L337) 才呼叫 `syncChanges` 判斷是否要讀取外部變更。畫面重繪、重建列、重新執行 Git 是三件不同的事。

## 從一頁資料到選取明細

```mermaid
flowchart TB
    Data["graphPage：當頁 commits、stashes"] --> Rows["graphRows：可見列、圖線與 stashLane"]
    Work["headHash、work、root"] --> Rows
    View["quick 的顯示條件"] --> Rows
    Rows --> Hits["findHits：重算列索引"]
    Query["query：正規化搜尋字串"] --> Hits
    Rows --> Check{"原選取 hash 還在嗎？"}
    Check -->|"否"| Clear["unselect：清掉選取、明細、編輯"]
    Check -->|"是"| Keep["保留選取；編輯中的提交已非 HEAD 就停止編輯，stash 除外"]
    Keep -->|"完整更新且選中工作樹"| Read["loadWork：依列目錄重讀檔案"]
    Hits -->|"使用者跳至命中列"| Pick["pick：用該列 hash 選取"]
```

| 狀態 | 寫入者與限制 |
|---|---|
| `graphPage`、`rows`、`hits` | [showPage](../../core/refresh.js#L74-L82) 重建列後清掉雙擊紀錄並重算命中。[matches](../../graph/matches.js) 略過工作樹列，hash 用前綴，主旨、作者及可見標籤用子字串。`hits` 是列索引，不能跨重排保留。 |
| `selected`、`selectedFile` | 提交用 hash，工作樹用合成識別字；檔案用索引，`-1` 代表未選。`loadWork` 在檔案變少時把越界索引調回最後一項或 `-1`，不是依檔名找回。 |
| `detail`、`message`、`files`、`editing` | [pick](../../main.js#L168-L209) 換列時清舊內容；一般提交與 stash 讀 `git show`，工作樹則平行讀 status 與 numstat。回寫前只核對 `selected`，不是每次選取都有版本號。明細命令失敗可顯示 stderr，檔案查詢失敗則給空清單。 |
| `quick`、`shownQuick`、`shownOnly` | `quick` 是要求的篩選物件；後兩者記錄已處理的快速篩選與指定 ref，包含部分失敗路徑。用物件身分而非深層比較；原地改 `quick` 會讓變更偵測失效。 |

[changeQuick](../../core/refresh.js#L84-L96) 建立新物件。只切換隱藏標籤、stash 或其他工作樹時，若沒有載入中、已有頁面且 `shownQuick` 正是前一個物件，就直接重建列。改動歷史條件則重設頁面上限，交由 `syncChanges` 補查。啟用 `Current Branch Only` 會清除相符的指定分支；反向從選單指定分支，完整載入時會移除 `current`。

## `shared` 是最新值，不是事件佇列

圖與下表省略鍵的 `git-tree.` 前綴。`shared` 會寫入磁碟並讓所有 mod 重繪；相同鍵連續寫入，消費者可能只看到最後一筆。`seq` 用來去重，不能提供完整順序或重播。主圖初始化時先記住既有的 `tagsChanged`、`branchesChanged`、`jump` 序號，避免新圖重演舊操作；Git Refs、Tags 與工作樹管理器開啟時也先記住自己讀取的序號。

```mermaid
flowchart LR
    DIFF["diff/diff.js"] --> WK(["workChanged"])
    DIFF --> DF(["diffFile"])
    TREE["trees/：建立與管理工作樹"] --> JP(["jump"])
    TREE --> TR(["treesChanged"])
    MENU["menu.js"] --> BR(["branchesChanged"])
    ST["stash/workflow.js"] --> STC(["stashesChanged"])
    MENU --> STC
    MAIN["main.js · Stash 改名"] --> STC
    STC --> STM["stash/manager.js"]
    STC --> G
    ST --> BR
    ST --> WK
    STM --> JP
    MENU --> ONLY(["only"])
    FILE["staging/work.js、history/restore.js、views/file-menu.js"] --> WK
    REFS["refs/：分支、清理與標籤"] --> TG(["tagsChanged"])
    REFS --> BR
    REFS --> ONLY
    REFS --> JP
    REC["recovery/center.js"] --> BR
    REC --> JP
    FIND["search/manager.js、history/history.js"] --> JP
    TG --> RT["refs/tags.js"]
    TG --> G["主圖：core/refresh.js"]
    TR --> TM["trees/manager.js"]
    JP --> G
    WK --> TM
    WK --> SW["staging/work.js"]
    BR --> G
    BR --> RM["refs/manager.js"]
    ONLY --> G
    DF --> G
```

箭頭是訊息流向：左側寫入，右側讀取。主圖自己也會改寫 `only`；比較起點與開窗標記不是變更通知，只列在表中。

| 鍵 | 生產者 | 消費條件與效果 |
|---|---|---|
| `stashesChanged` | [管理器寫入](../../stash/workflow.js)、Graph 右鍵 Stash 操作與改名 | 同機器且共用 Git 目錄相符，主圖重讀、其他管理器要求 Refresh；即使移除中間項目而 tip 沒變也有效。操作結果不明也會送出。不傳清單或工作檔內容。 |
| `only` | 主圖選單、[分支操作](../../refs/actions.js)、[visitResult、leaveResult](../../graph/visit.js)、[主圖更新](../../core/refresh.js) | 是帶 `root`、`on`、`ref` 的範圍設定，不靠 `seq`。與 `shownOnly` 不同且主圖有根目錄、未載入時觸發更新。 |
| `tagsChanged` | [標籤表單](../../refs/tag-form.js)、[標籤選單](../../refs/tag-menu.js) | 主圖在有新序號、未載入且 [matchesJump](repository-context.zh-TW.md) 接受來源時，讓 `stamp` 失效並重讀；[Tags 與 Holds](../../refs/tags.js) 只接受相同 `root`、`on`。推送與刪除標籤失敗時也會送出，因為遠端可能已經改變。 |
| `branchesChanged` | [分支操作](../../refs/actions.js)、[清理分支](../../refs/cleanup.js)、[復原中心](../../recovery/center.js)、[主圖選單](../../menu.js)、[標籤簽出](../../refs/tag-menu.js) | 主圖的條件同上；分支刪除或更名若命中 `only`，先清空或換成 `newRef`。[Git Refs](../../refs/manager.js) 核對 `root`、`on` 後重讀，更名或刪除單一分支時一併更新最愛與合併目標。 |
| `jump` | [搜尋](../../search/manager.js#L26-L32)、[復原中心](../../recovery/center.js)、[檔案歷史](../../history/history.js)、[工作樹管理器](../../trees/manager.js)、[分支操作](../../refs/actions.js)、[標籤選單](../../refs/tag-menu.js) | 只有主圖讀取。同樣核對序號、載入與來源；先記序號，用 `cx.timer.after(0, …)` 延後執行，再核對當前序號與位置，見下圖。 |
| `diffFile` | [Diff 切檔](../../diff/diff.js#L177-L187) | `syncGraph` 為真才送。主圖先記 `lastDiffSeq`，再比對 hash、根目錄或列目錄及索引；沒有比對 `on`，不合就略過、不重試。[搜尋明細](../../search/details.js#L69) 因檔案順序可能不同，明確停用同步。 |
| `workChanged` | [暫存視窗](../../staging/work.js)、[局部套用](../../diff/diff.js#L217-L234)、[檔案還原](../../history/restore.js)、[檔案選單](../../views/file-menu.js) | [暫存視窗](../../staging/work.js#L331-L337) 核對 `root`、`on` 且閒置時重讀；[工作樹管理器](../../trees/manager.js#L90-L102) 核對機器，且清單中有這棵工作樹才處理；重讀登記後，只重掃該列，以及 HEAD 已改變或還沒有狀態的列。主圖的 `syncChanges` **不接收**這個鍵，工作樹摘要另靠[輪詢](refresh-and-polling.zh-TW.md)。 |
| `treesChanged` | [建立工作樹](../../trees/create.js)、[工作樹管理器](../../trees/manager.js) | 工作樹管理器核對 `root`、`on` 且閒置時重讀整份清單。 |
| `compareBase` | [selectBase](../../compare/compare.js#L14-L22)，由主圖、Compare、標籤選單與搜尋明細呼叫 | 選定的比較起點，沒有 `seq`，也不觸發 Git 查詢。`selectedBase` 只在 `root`、`on` 相同時採用。 |
| `diffOpen`、`fileMenuOpen`、`resolveOpen`、`historyOpen`、`restoreOpen` | 各視窗開啟時寫入，`diffOpen` 只限工作區 Diff；關閉時只清除自己的 `overlay` | [childOpen](../../staging/work.js#L310-L316) 用來判斷暫存視窗上方是否還有子視窗，不代表資料有變更。 |

### 偏好與草稿存在哪裡

箭頭由功能指向保存位置，冒號後是決定能否共用的身分。`shared` 的內容每個視窗都看得到；`localStorage` 只有相同 mod 與 `props` 的視窗共用。

```mermaid
flowchart LR
    RM["Git Refs：合併目標、最愛、排序、篩選、清理規則"] --> RK
    SM["進階搜尋：已儲存與最近查詢"] --> SK
    CW["暫存視窗：提交訊息草稿"] --> CK
    PT["建立 PR／MR：上次的目標分支、目標分支規則"] --> TK
    PD["建立 PR／MR：標題、說明與選項草稿"] --> DK
    DT["主圖明細：訊息區與檔案區高度"] --> HK
    subgraph SH["shared"]
        RK["git-tree.refs：on、common-dir"]
        SK["git-tree.search：on、root"]
        CK["git-tree.commit：on、root、ref 或 HEAD"]
        TK["git-tree.targets：on、root、平台、主機、專案、目標專案"]
    end
    subgraph LS["localStorage"]
        DK["request：on、root、平台、主機、專案、remote、來源分支、本地分支"]
        HK["git-tree.h.msg、git-tree.h.files"]
    end
```

`refs` 以 `common-dir` 識別，連結工作樹共用同一組分支偏好；搜尋紀錄與提交草稿以 `root` 識別，各工作樹分開。[PR／MR 視窗](../../providers/request.js) 的草稿只留給同一來源分支的視窗，建立成功後刪除；目標分支與規則要跨來源分支沿用，才放進 `shared`。以路徑識別的新鍵都要帶 `on`，因為不同機器可能有相同路徑。

## 跳轉不是一律加大頁面

[jumpTo](../../core/refresh.js#L191-L215) 依下列優先順序處理。若結果尚未出現在列中，需要重新定位時會把 `jumpSeq` 設為 `null`，讓更新後的 render 再處理同一筆最新訊息。

```mermaid
stateDiagram-v2
    state "等待可處理的新序號" as Idle
    state "延後回呼" as Queued
    state "在當頁找 hash" as Lookup
    state "暫訪搜尋結果" as Visit
    state "直接以復原 hash 起圖" as Recovery
    state "一般跳轉" as Normal
    state "清除已讀序號並要求更新" as Reload
    state "選取、置中、聚焦" as Selected
    state "提示無法定位" as Warn
    [*] --> Idle
    Idle --> Queued : 未載入且來源符合
    Queued --> Idle : 序號或位置已失效
    Queued --> Lookup : 再次核對通過
    Lookup --> Selected : 找到
    Lookup --> Visit : 未找到且有 searchTip 或快速篩選
    Lookup --> Recovery : 否則有 recovery
    Lookup --> Normal : 以上皆非且未找到
    Visit --> Warn : 無快速篩選且已在該 tip
    Visit --> Reload : 保存原圖並切換 tip
    Recovery --> Warn : 已在該 hash
    Recovery --> Reload : 設定 only 與 recovery
    Normal --> Reload : 先清除指定範圍
    Normal --> Reload : 無指定範圍、有更多且無錯誤時上限加倍
    Normal --> Warn : 無法再擴大
    Reload --> Idle : 等待下次同步
    Selected --> Idle
    Warn --> Idle
```

搜尋結果的 `searchTip` 通常就是目標提交，stash 則是第一個 parent，讓圖先載入可附掛的基底。[visitResult](../../graph/visit.js#L6-L17) 保存頂端列 hash、索引、原篩選、上限和選取；連續暫訪沿用最早的 `back`，不是逐層堆疊。按 **Back to Previous Graph** 後，[restoreGraph](../../graph/visit.js#L31-L39) 在載入完成時以 hash 找回選取與頂端列；選取已消失就取消，頂端列找不到則改用不超出末列的舊索引。一般 `recovery` 分支不建立這份返回快照。

## 如何驗證

執行 `node --test tests/graph-quick.test.mjs`，檢查隱藏與重設，以及連續暫訪後的還原。再在 Herdr 使用有 stash 的測試 repo：選取該列，開啟 **Hide Stashes**，確認下方明細消失；記下目前篩選及頂端提交，從進階搜尋跳到被隱藏的 stash，再按 **Back to Previous Graph**。原篩選與捲動錨點應恢復；已被篩掉的 stash 不應殘留為選取。
