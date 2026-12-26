# 彈窗生命週期

[GitTree.init](../../main.js#L37-L65) 只在建立時用 `overlayFor(props())` 判定角色。開窗端決定傳入哪個目標和路由鍵；[路由表](../../core/overlays.js#L21-L45) 選擇功能；各功能自己持有輸入、捲動、焦點、載入與清理狀態。**關閉畫面的請求和實例的清理不是同一步。**

## 建立、繪製與關閉

```mermaid
stateDiagram-v2
    state "依 props 查 routes" as Route
    state "走主圖生命週期" as Main
    state "呼叫 route.init" as Init
    state "由 route.render 繪製" as Active
    state "請求 closeOverlay" as Closing
    state "GitTree.close" as Close
    state "回傳 route.close 的結果" as Cleanup
    [*] --> Route
    Route --> Main : 無真值路由
    Route --> Init : 取第一個真值路由
    Init --> Active
    Active --> Active : 輸入、載入結果或共享狀態改變
    Active --> Closing : 功能允許關閉
    Closing --> Close : 宿主關閉 View
    Active --> Close : 宿主直接關閉 View
    Close --> Cleanup : 註冊了 close
    Close --> [*] : 無 close
    Cleanup --> [*]
    Main --> [*] : 主圖關閉時取消監看
```

- `routes.find` 按陣列順序取第一個真值。多個旗標不會組合畫面，錯拼且沒有其他命中則會進主圖。例如 `advancedSearch` 的順位在 `diff` 之前。開窗時應只傳一種路由。
- `kind`、`key` 與路由鍵不同。[menu.js](../../menu.js#L165-L194) 用 `kind: "popup"` 和 `menu: "commit"` 等字串；[暫存視窗](../../staging/work.js#L11-L35) 用 `kind: "window"`、`key: "git-tree-work"`、`workFiles: true`。路由表比對的是 `props` 裡的 `menu`、`workFiles` 等欄位，不是視窗 key。
- 命中後 `init` 和 [render](../../main.js#L335-L337) 直接返回功能結果，不執行主圖的兩秒輪詢或 `syncChanges`。功能可以有自己的計時器，例如暫存視窗每 3 秒嘗試更新 Git 狀態、每秒檢查草稿請求。`checking()` 也要由各功能自己判斷。
- 只有 `forcePush` 沒有註冊 `close`，因為它只持有焦點控制代碼。路由表不會自動替功能釋放狀態，也不會全域攔截點外、Esc 或重複提交。若 `close` 回傳 Promise，`GitTree.close` 會把結果傳回宿主。

### 一個路由鍵，多種模式

箭頭由路由鍵指向處理它的模組，文字是同一個鍵區分模式的欄位；最後一段是共用的差異本體。沒列出的路由鍵沒有區分模式的欄位，畫面切換由功能自己的狀態決定。

```mermaid
flowchart LR
    MENU["menu"] -->|"commit、work、stash、drop、tag"| M["menu.js"]
    REFS["refsManager"] -->|"section：branches、cleanup"| RM["refs/manager.js"]
    REFS -->|"section：tags、holds"| RT["refs/tags.js"]
    TAG["tagForm"] -->|"hold 為真時建立 Hold"| TF["refs/tag-form.js"]
    FILE["fileMenu"] -->|"resolve 為真時改為確認視窗"| FM["views/file-menu.js"]
    BR["branchActions"] -->|"mode：menu、create、checkout"| BA["refs/actions.js"]
    HIS["history"] -->|"mode：history、blame、head、work"| HH["history/history.js"]
    HH --> BODY["initDiffBody、renderDiffBody、closeDiff"]
    DIFF["diff"] --> BODY
    CMP["compare"] --> BODY
    ST["stashManager"] --> STM["stash/manager.js"]
    STM -->|"開獨立視窗"| CMP
    STM -->|"開獨立視窗"| DIFF
    RES["restore"] --> BODY
    FORCE["forcePush"] --> NC["remote/force.js：沒有 close"]
```

`compare` 與 `history` 另有自己的請求版本和捲動資源，先處理完才委派 `closeDiff`；`restore` 直接沿用差異本體的 `loadId`。Git Refs 切換頁籤不是改寫 `section`，而是以相同的視窗 `key` 重新開窗，由新實例取代舊實例。

## 母子視窗範例：暫存與 Diff

```mermaid
sequenceDiagram
    actor U as 使用者
    participant W as 暫存視窗
    participant H as Herdr
    participant D as 工作區 Diff
    participant S as shared
    U->>W: 點選暫存或未暫存檔案
    W->>H: openOverlay，帶 root、on、scope 和檔案清單
    H->>D: 建立 diff 路由並呼叫 initDiff
    D->>S: 設 diffOpen，記錄 root、on、overlay
    D->>D: 取得焦點，啟動檔案載入
    U->>W: 在母窗外放開左鍵
    W->>S: 核對同一工作樹的子視窗標記
    S-->>W: 子窗仍在，保留母窗
    U->>H: 關閉 Diff
    H->>D: closeDiff
    D->>D: 推進 loadId，釋放搜尋與捲動資源
    opt 標記仍指向本視窗
        D->>S: 清除 diffOpen
    end
    W->>W: 重繪發現子窗消失，排程延後回焦
    opt 母窗未關且重新核對沒有子窗
        W->>W: handle.focus
    end
    U->>W: 再次點外，沒有拖曳且不忙碌
    W->>H: closeOverlay
    H->>W: closeWorkFiles
```

[preview](../../staging/work.js#L231-L235) 把 `staged` 或 `unstaged` 範圍放進檔案資料；[initDiff](../../diff/diff.js#L55-L68) 只在 `work` 為真時寫入 `git-tree.diffOpen`。一般提交的 Diff 不會藉此阻擋暫存視窗關閉。

### 哪些情況點外不關

[renderWorkFiles](../../staging/work.js#L331-L372) 在左鍵按住移動時，以第一次記錄的座標判斷拖曳是否從內部開始；在視窗層收到左鍵放開後，清掉拖曳記號，再依序判斷：

1. 從內部拖出、放開點在內部，或 `busy` 為真，保留視窗。AI 生成期間會設 `busy`；只是 `loading` 並不在這個條件中。
2. 若這次 render 已看到子視窗，或放開時再查仍有子視窗，保留母窗。[childOpen](../../staging/work.js#L310-L316) 比對 `root` 與 `on`，涵蓋 `diffOpen`、`fileMenuOpen`、`resolveOpen`、`conflictOpen`、`historyOpen`、`restoreOpen`。這是同一工作樹的共享標記，不是完整的視窗樹。
3. 其他情況才對母窗呼叫 `closeOverlay(p.overlay)`。Esc 另有順序：先取消捨棄確認、可取消的 Amend、檔案選取或篩選，最後才考慮關窗。

GPUI 不允許在 render 或 layout 中改焦點，因此子窗由有變無時，母窗用 `timer.after(0, …)` 延後回焦並再次核對。這可避免剛開啟下一個子窗就被母窗搶焦。

## 關閉後，誰負責晚到的結果

| 路由 | 失效與清理 |
|---|---|
| [Stash Manager](../../stash/manager.js) | 選取與切頁遞增版本；預覽另核對表單和請求。關閉標記 `closed` 並釋放輸入與兩個捲動控制代碼。寫入期間阻止一般關閉。 |
| [Diff](../../diff/diff.js#L32-L38) | `closeDiff` 推進 `loadId`，釋放樹狀清單、搜尋和捲動資源，只有 overlay 識別字仍相符才清共享標記，最後等候移除圖片預覽。切檔也會改變 `loadId`；[舊請求的內容或錯誤](../../diff/diff.js#L99-L157)不能蓋過新檔案。 |
| [暫存](../../staging/work.js#L37-L43) | 標記 `closed`、推進 `aiGeneration`，取走 `aiRequest`、釋放輸入並取消已有的草稿請求。若建立請求時視窗才關閉，[生成流程](../../staging/work.js#L124-L144) 取得請求後會補做取消。這和使用者按取消、主動呼叫 `interruptDraft` 不同。 |
| [Compare](../../compare/compare.js#L45-L71) | 先使比較請求失效，再釋放自己的搜尋與捲動資源，最後委派 `closeDiff` 清理共用預覽。遞增序號阻止舊結果回寫，不等於終止外部 Git 行程。 |
| [選單](../../menu.js#L205-L208) | `closeMenu` 標記 `closed`，釋放名稱輸入與捲動資源。PR／MR 查詢較晚回來時，[checkBranch](../../providers/provider-menu.js#L56-L95) 直接返回，不再改寫清單或捲動；分支操作選單也用同一段檢查。 |

## 如何驗證

執行 `node --test tests/diff-images.test.mjs tests/menu.test.mjs`。前者檢查預覽被新讀取取代時只清理自己建立的檔案；後者檢查選單關閉後會釋放輸入與捲動資源，晚到的 PR／MR 查詢也不會再使用它們。焦點和點外行為要在 Herdr 操作：開啟含兩個變更檔案的暫存視窗，從內部拖曳到外部放開；再開 Diff 快速切檔，點母窗外，母窗應保留。關閉 Diff 後確認鍵盤焦點回到母窗；沒有其他子窗且未忙碌時，再點外應關閉。若舊 Diff 關閉後新 Diff 仍在，母窗也不應誤判子窗已消失。

相關：[ADR-0005](../adr/0005-overlay-registry.md) · [主圖與跨視窗訊息](state-management.zh-TW.md) · [暫存與局部操作](../features/staging-and-partial.zh-TW.md)
