# 模組邊界與演進

依功能分組的重點是讓「誰能改資料」和「誰只是顯示結果」容易追查。主圖整合放在 [main.js](../../main.js)，共用協調放在 `core/`；Compare、Diff、Staging 等功能各自保留操作和畫面。這不是強制的單向分層，參見 [ADR-0003](../adr/0003-feature-based-modules.md)。

## 主要依賴

箭頭從匯入者指向它直接使用的模組。圖中合併同組檔案，只畫主要的匯入，沒有箭頭不代表沒有匯入。虛線也是直接匯入，特別標出容易忽略的反向或跨功能依賴。

```mermaid
flowchart TB
    M["main.js"] --> O["core/overlays.js"]
    M --> G["graph/render.js"]
    M --> UI["views/toolbar.js"]
    M --> CF["views/conflict.js"]
    M --> R["core/refresh.js"]
    M --> C["git/client.js"]
    O --> W["staging/work.js"]
    O --> D["diff/diff.js"]
    O --> CM["compare/compare.js"]
    O --> S["search/manager.js 與查詢模組"]
    O --> F["refs/manager.js、trees/manager.js、recovery/center.js"]
    UI --> F
    UI --> ST["stash/manager.js"]
    O --> ST
    ST --> SC["stash/compare.js"]
    SC --> CM
    SC --> D
    ST --> SW["stash/workflow.js"]
    SW --> SGU["stash/actions.js、create.js、restore.js"]
    SGU --> SGuard["stash/guard.js"]
    UI --> R
    CF --> R
    CF -.->|"skipEmptyPick 會寫入"| T["git/worktree.js"]
    G -.->|"ADD、DEL 色彩"| D
    W --> D
    CM --> D
    CM --> CG["compare/compare-git.js"]
    S --> CG
    S --> C
    D -.->|"工作區與局部操作"| SG["staging/work-git.js、partial.js"]
    D --> P["diff/pickaxe.js"]
    R --> V["providers/remote.js、cache.js"]
    R --> Q["graph/quick.js"]
    R --> T
    R --> C
    Q --> L["graph/layout.js"]
    T -.->|"changed 計數判斷"| L
    T --> C
    CG --> C
    P --> C
    C --> A["git/options.js"]
```

### 選單與 Refs 的循環匯入

箭頭同樣從匯入者指向被匯入者，虛線標出容易忽略的依賴，文字是匯入的名稱。`menu.js` 與 `refs/` 三個檔案構成兩條循環，是目前僅有的循環匯入。

```mermaid
flowchart LR
    MENU["menu.js"] -->|"openHoldManager"| MAN["refs/manager.js"]
    MAN -->|"openBranchActions"| ACT["refs/actions.js"]
    MAN -->|"initTags、renderTags"| TAGS["refs/tags.js"]
    ACT -.->|"focusWorktree"| MENU
    TAGS -.->|"openTagMenu"| MENU
    MENU --> TM["refs/tag-menu.js"]
    MENU --> MS["views/menu-scroll.js"]
    MENU --> HOLD["refs/hold.js"]
    ACT --> AV["refs/actions-view.js"]
    MENU --> INT["refs/integration.js"]
    ACT --> INT
    AV --> INT
    INT --> AG["refs/action-git.js"]
    ACT --> AG
    AV --> MS
    TM --> HOLD
    HC["refs/hold-create.js"] --> HOLD
    RENDER["graph/render.js"] -.->|"HOLD_COLOR、isHold"| HOLD
    TM --> C["git/client.js"]
    HC --> C
```

兩條循環目前安全，因為互相匯入的都是函式宣告，而且只在視窗初始化、繪製或處理事件時呼叫，模組載入時不會執行。不要讓這四個檔案在模組頂層讀取彼此的 `const` 或 `class`：循環中較早執行的一方會遇到尚未初始化的綁定，整個 mod 無法載入。[hold.js](../../refs/hold.js) 不匯入其他模組，圖上的標籤、選單與 Tags 才能共用 `hold/` 的名稱規則與顏色，不必再加一條循環。

### 找到該改的地方

| 問題 | 責任與界線 |
|---|---|
| 讀到哪棵工作樹、何時重讀？ | [repository.js](../../core/repository.js) 只取位置；[refresh.js](../../core/refresh.js) 解出根目錄、協調查詢和回寫；[worktree.js](../../git/worktree.js) 彙整檔案數與操作標記，其中只有 `skipEmptyPick` 會寫入：[conflict.js](../../views/conflict.js) 用它略過空的 cherry-pick。工作樹管理器的完整清單不能用這份摘要替代。 |
| 圖線或標籤不對？ | [log.js](../../git/log.js) 解析 Git 欄位，[quick.js](../../graph/quick.js) 決定歷史與呈現範圍，[layout.js](../../graph/layout.js) 計算每列 `graph`，[render.js](../../graph/render.js) 才用 GPUI 畫路徑。隱藏標籤若只改畫面，搜尋和右鍵選單仍會看到它。 |
| 工具列或選單觸發錯誤功能？ | [toolbar.js](../../views/toolbar.js) 可直接開管理器，也會呼叫主圖 `remote`；[menu.js](../../menu.js) 依目標建立操作。[overlays.js](../../core/overlays.js) 把新實例派給對應功能，不替它驗證 Git 操作。 |
| 比較檔案不符或內容過期？ | [compare-git.js](../../compare/compare-git.js) 決定比較方向、解析版本和檔名；[compare.js](../../compare/compare.js) 持有比較快照、選取與請求版本；[diff.js](../../diff/diff.js) 載入選取的檔案並處理顯示。 |

## 追一次 Compare：兩個版本號的分工

```mermaid
sequenceDiagram
    participant UI as Compare 視窗
    participant C as compare.js
    participant Git as compare-git.js
    participant D as diff.js
    UI->>C: 更換比較端點或模式
    C->>C: generation 加一，清除舊快照
    C->>D: clearDiffBody，推進 loadId
    C->>Git: compareRevisions，帶入兩端與模式
    Git-->>C: 回傳快照或拋出錯誤
    alt generation 已改變
        C->>C: 丟棄舊成功或舊錯誤
    else 目前請求失敗
        C-->>UI: 記錄 error 並通知重繪
    else 成功但沒有變更檔案
        C-->>UI: 保存空清單，不載入檔案
    else 有變更檔案
        C->>D: 依原路徑或第一項載入差異
        D->>D: 檢查 loadId，忽略過期檔案結果
    end
```

[reload](../../compare/compare.js#L80-L103) 要防的是「切換比較端點後，舊的檔案清單才抵達」；[loadDiff](../../diff/diff.js#L99-L157) 要防的是「同一份清單中，先前選的檔案較晚抵達」。只保留前者，快速切檔仍可能錯置內容。Compare 重用 Diff 本體，並在 [closeCompare](../../compare/compare.js#L65-L71) 委派 `closeDiff`，不再開另一個 Diff 視窗。這也讓兩者共用預覽清理，而不必共用比較狀態。

## 重構沿革

下表用現行路徑對照重構提交；H 之前的檔名與位置不一定相同。I1–I4 是同一筆 `08bc6df` 的四組閱讀重點，不是四筆獨立提交。

|階段|提交|責任與入口|
|---|---|---|
|A|`d82b8e2`|`graph/layout.js` 排列圖線，`graph/geometry.js` 計算標籤位置，`git/log.js` 解析 Git 輸出。|
|B|`79df81c`|`core/repository.js` 找焦點位置，`git/worktree.js` 讀工作樹；略過空 cherry-pick 的寫入由 `8497208` 加入。|
|C|`774ecc9`|`graph/render.js` 負責繪製圖線與列，不負責查 Git。|
|D|`5562c15`|`views/toolbar.js`、`views/details.js`、`views/conflict.js` 分別組裝工具列、明細與衝突提示。|
|E|`cdb8085`|`graph/search.js`、`graph/keyboard.js`、`graph/drag.js` 處理主圖互動。|
|F|`405200b`|`core/refresh.js` 協調載入、輪詢與跨視窗變更。|
|G|`eb7ef18`|`core/overlays.js` 集中選擇彈窗生命週期。|
|H|`700b25a`|依功能分目錄，同步調整匯入、測試入口與 README。|
|I1|`08bc6df`|`git/options.js` 共用讀取及 diff 選項。|
|I2|同上|`git/client.js` 區分完整結果與文字讀取。|
|I3|同上|`history/history-git.js`、`compare/compare-git.js`、`diff/diff.js` 接入共用讀取。|
|I4|同上|`main.js`、`core/refresh.js`、`git/worktree.js` 接入主圖與工作樹讀取。|

I-1～I-4 只收斂有共同契約的讀取。現在 [Diff 的文字讀取](../../diff/pickaxe.js) 透過 `gitResult` 保留退出碼；Fetch、Pull、Push 仍由 [main.js](../../main.js#L67-L106) 編排。把所有 `exec` 移進同一處會混合傳輸、寫入和失敗復原的語意，暫緩項目見 [ADR-0010](../adr/0010-defer-git-client-mutations.md)。

## 如何驗證邊界

從專案根目錄執行 `node --test tests/compare-git.test.mjs tests/diff-lines.test.mjs`。前者用實際 Git 區分兩端方向、改名與無共同祖先，後者驗證變更行的配對和換行提示。兩者都不驗證視窗排程：在 Herdr 用有多個變更檔案的兩個提交開啟 Compare，連續切檔後互換兩端，確認標題、檔案清單與內容方向一致；改選相同提交，確認不殘留前一次的差異。另見[比較功能](../features/compare.zh-TW.md)。
