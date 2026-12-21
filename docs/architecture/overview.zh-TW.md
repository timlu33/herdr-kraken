# Git Tree 架構總覽

Git Tree 是 Herdr 的原生 GPUI mod。[mod.json](../../mod.json) 設定 `place: "none"`、`focusable: true`，並把命令面板的 **Git Tree** 指向 `tab.new`。它可以放進既有版面，也可以由同一個入口開啟選單或工具視窗。執行時由 Herdr 提供焦點、非同步工作、視窗和命令執行能力；Node 只用在開發測試。

## 系統如何接起來

實線表示呼叫或資料產生，虛線表示另一個 View 留給主圖的訊息。下圖是執行期關係，不是每一條 `import`；原始碼依賴見[模組邊界](module-boundaries.zh-TW.md)。

```mermaid
flowchart TB
    H["Herdr：版面、命令面板、openOverlay"] --> V["main.js · GitTree.init"]
    V -->|"無匹配路由"| G["主圖 View"]
    V -->|"props 命中路由"| O["功能 View：選單、搜尋、Diff、管理器"]
    G -->|"使用者開窗"| H
    G --> R["core/refresh.js：定位、載入、輪詢"]
    R --> C["core/repository.js：焦點目錄與機器"]
    R -->|"讀取歷史、refs、工作樹"| E["Herdr exec：依 cwd、on 執行"]
    O -->|"各功能自行讀取或操作"| E
    E --> T["儲存庫所在機器：Git、檔案、平台 CLI"]
    R -->|"解析讀取結果"| P["graphPage 與工作樹摘要"]
    P --> L["graph/quick.js、layout.js：畫面列與圖線"]
    L --> D["GPUI：虛擬清單、工具列、明細"]
    O -.->|"setShared"| S["Herdr shared：最新篩選或變更訊息"]
    S -.->|"render 時 syncChanges"| G
```

### 同一入口，兩種生命週期

[GitTree.init](../../main.js#L37-L65) 在建立實例時用 [overlayFor](../../core/overlays.js) 選一次角色。主圖有自己的列、搜尋、捲動與明細；功能視窗用自己的 `init`、`render` 和可選的 `close`，不會再啟動一份主圖輪詢。

```mermaid
stateDiagram-v2
    state "判定角色" as Route
    state "功能初始化與繪製" as Overlay
    state "建立主圖輸入與捲動狀態" as Init
    state "檢查模式" as Check
    state "主圖運作中" as Graph
    [*] --> Route
    Route --> Overlay : 首個真值路由
    Route --> Init : 未命中
    Init --> Check : checking 為真
    Init --> Graph : refresh、兩秒計時器與焦點命令
    Graph --> Graph : 重繪同步訊息或輪詢發現變更
    Graph --> [*] : 取消待處理的資料夾監看
    Check --> [*] : 不啟動主圖查詢與計時器
    Overlay --> [*] : 交給路由的可選 close
```

## 從切換 pane 到點開一列

1. **確定目標。** 主圖在重繪或有效輪詢時發現位置鍵改變，清掉上一處的列與選取。先在 `{ cwd, on }` 執行 `rev-parse --show-toplevel`，再用 `{ root, on }` 讀取。沒有工作目錄便不發命令；頂層查詢回傳非零時顯示 `Not a git repository`。詳見[儲存庫與機器定位](repository-context.zh-TW.md)。
2. **建立當頁。** [完整更新](refresh-and-polling.zh-TW.md) 平行取得歷史、refs、HEAD、分支、上游差距、stash、工作樹與平台設定。成功回寫前核對位置和篩選。[平台辨識](../../providers/remote.js#L20-L53) 讀設定，必要時查機器上的 `glab config`；不是每兩秒向伺服器 fetch 或列出 PR／MR。
3. **從資料產生可見列。** [graphRows](../../graph/quick.js#L48-L61) 先套顯示選項，加入有變更的工作樹、排列圖線，再插入基底已載入的 stash。[render](../../main.js#L335-L382) 只替虛擬清單要求的區間繪製列；它仍持有整頁資料。沒有列時，錯誤訊息優先於載入、無目錄、篩選無結果及尚無提交等提示。
4. **以列類型決定操作。** [一般點擊](../../main.js#L217-L242) 提交或 stash 會切換選取，明細按需載入；點未提交列則用該列的 `dir` 開啟暫存視窗。右鍵由 [menu](../../main.js#L268-L318) 依列與游標下的標籤建立選項，而非對所有列提供相同操作。

## 哪些資料不能互相替代

| 看到的現象 | 實作邊界與查找方向 |
|---|---|
| 主圖找不到較舊的提交 | 初始上限是 [500 筆提交](../../git/log.js#L1-L3)，不是 500 個畫面列。圖內搜尋只掃描目前列，排除未提交列；[進階搜尋](../features/advanced-search.zh-TW.md) 另查歷史，跳回時可能暫換範圍。 |
| 重繪後仍是舊資料 | `cx.notify()` 要求重繪，不保證重查 Git。檢查[主圖狀態與訊息](state-management.zh-TW.md)的消費條件，以及輪詢比較的摘要。 |
| 某個視窗沒跟著換目錄 | [彈窗](overlay-lifecycle.zh-TW.md) 帶入開窗時的目標；焦點改變不應把已選定的檔案操作轉向新工作樹。 |
| 查詢失敗卻不是整頁錯誤 | [Git 讀取介面](git-client.zh-TW.md) 保留退出碼語意；例如無上游不妨礙畫圖。寫入前另依[操作安全原則](../safety/git-operation-safety.zh-TW.md)核對目標。 |

## 如何驗證

在專案根目錄執行 `node --test tests/graph.test.mjs tests/graph-quick.test.mjs`，檢查合併圖線、同一 HEAD 的不同工作樹、stash 與篩選還原。`herdr-app check "$PWD"` 只涵蓋初始載入與繪製。依[開發起步](../development/getting-started.zh-TW.md)開啟真正的主圖，依序聚焦有提交的測試 repo、非 Git 目錄、原 repo；確認中途不再顯示原提交列，切回後可選提交及開啟明細。這才會經過實際焦點、排程與 Git 回傳路徑。
