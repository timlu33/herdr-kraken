# 主圖狀態與跨視窗訊息

[GitTree](../../main.js#L37-L60) 把主圖狀態放在 View 實例上，傳給其他模組的 `v` 就是這個實例。`cx.notify()` 要求重繪；[render](../../main.js#L335-L349) 才呼叫 `syncChanges` 判斷是否要讀取外部變更。畫面重繪、重建列、重新執行 Git 是三件不同的事。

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
    Check -->|"是"| Keep["保留選取，核對編輯中的 HEAD"]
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

下表省略鍵的 `git-tree.` 前綴。相同鍵連續寫入，消費者可能只看到最後一筆；`seq` 用來去重，不能提供完整順序或重播。主圖初始化時先記住既有的 `tagsChanged`、`branchesChanged`、`jump` 序號，避免新圖重演舊操作。

| 鍵 | 生產者範例 | 消費條件與效果 |
|---|---|---|
| `only` | [visitResult、leaveResult](../../graph/visit.js) | 是帶 `root`、`on`、`ref` 的範圍設定，不靠 `seq`。與 `shownOnly` 不同且主圖有根目錄、未載入時觸發更新。 |
| `tagsChanged`、`branchesChanged` | [標籤表單](../../refs/tag-form.js)、[分支操作](../../refs/actions.js)、[清理分支](../../refs/cleanup.js) | 有新序號、未載入且 [matchesJump](repository-context.zh-TW.md) 接受來源才處理。分支刪除或更名若命中 `only`，先清空或換成 `newRef`，再讓 `stamp` 失效並重讀。 |
| `jump` | [搜尋](../../search/manager.js#L26-L32)、[復原中心](../../recovery/center.js)、[檔案歷史](../../history/history.js) | 同樣核對序號、載入與來源；先記序號，用 `cx.timer.after(0, …)` 延後執行，再核對當前序號與位置，見下圖。 |
| `diffFile` | [Diff 切檔](../../diff/diff.js#L177-L187) | `syncGraph` 為真才送。主圖先記 `lastDiffSeq`，再比對 hash、根目錄或列目錄及索引；沒有比對 `on`，不合就略過、不重試。[搜尋明細](../../search/details.js#L69) 因檔案順序可能不同，明確停用同步。 |
| `workChanged` | [局部套用](../../diff/diff.js#L217-L233)、[檔案還原](../../history/restore.js) | [暫存視窗](../../staging/work.js#L331-L337) 依位置與忙碌狀態決定重讀。主圖的 `syncChanges` **不接收**這個鍵，工作樹摘要另靠[輪詢](refresh-and-polling.zh-TW.md)。 |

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

搜尋結果的 `searchTip` 通常就是目標提交，stash 則是第一個 parent，讓圖先載入可附掛的基底。[visitResult](../../graph/visit.js#L6-L17) 保存頂端列 hash、索引、原篩選、上限和選取；連續暫訪沿用最早的 `back`，不是逐層堆疊。按 **Back to Previous Graph** 後，[restoreGraph](../../graph/visit.js#L19-L39) 在載入完成時以 hash 找回選取與頂端列；選取已消失就取消，頂端列找不到則改用不超出末列的舊索引。一般 `recovery` 分支不建立這份返回快照。

## 如何驗證

執行 `node --test tests/graph-quick.test.mjs`，檢查隱藏與重設，以及連續暫訪後的還原。再在 Herdr 使用有 stash 的測試 repo：選取該列，開啟 **Hide Stashes**，確認下方明細消失；記下目前篩選及頂端提交，從進階搜尋跳到被隱藏的 stash，再按 **Back to Previous Graph**。原篩選與捲動錨點應恢復；已被篩掉的 stash 不應殘留為選取。
