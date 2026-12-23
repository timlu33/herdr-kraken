# 儲存庫與機器定位

**焦點所在目錄、Git 工作樹根目錄、操作目標是三個不同的值。** 例如焦點在 `/a/src`，主圖可顯示 `/a` 的歷史；點選連結工作樹 `/b` 的未提交列，讀檔與暫存必須在 `/b` 執行。三者還要搭配同一個 `on` 才有意義。

## 先選機器與目錄，再問 Git

```mermaid
flowchart TD
    F["Herdr：focused、panes、active space"] --> P{"focused.pane 明確為 null？"}
    P -->|"是"| T{"terminal 識別字含斜線？"}
    T -->|"是"| A["on 取第一段"]
    T -->|"否"| B["on 為 null"]
    P -->|"否，含欄位不存在"| S["on 取 space.machine，缺值用 null"]
    F --> C["cwd 依序取匹配 pane 的 cwd、焦點 cwd、space.folder"]
    A --> K["location 與序列化位置鍵"]
    B --> K
    S --> K
    C --> K
    K --> Q{"有 cwd 可供查詢？"}
    Q -->|"否"| N["不執行 Git"]
    Q -->|"是"| G["在該機器與目錄查 rev-parse --show-toplevel"]
    G -->|"位置已改變"| X["捨棄回傳結果"]
    G -->|"位置相同且退出碼非零"| E["Not a git repository"]
    G -->|"位置相同且成功"| R["root 與 on：主圖讀取範圍"]
```

[location()](../../core/repository.js) 只有在焦點的 pane 識別字為真值時才搜尋 `panes()`；找不到對應 pane 仍可退回焦點目錄或 space 資料夾。機器選擇是**獨立判斷**：`pane === null` 且 terminal 不含 `/` 時，不改用 space 的機器。`on` 選的是執行 Git 的機器，不是 `origin` 等 Git remote。

[key()](../../core/repository.js#L11) 將 `{ cwd, on }` 序列化，不先查 Git、也不以 HEAD 辨識。從 `/a/src` 換到 `/a/tests` 和從本機 `/a` 換到遠端 `/a` 都會讓鍵改變。前者可能多讀一次，換來的是不必猜測子目錄是不是另一個 repo。反過來，切到另一個 pane 但兩個值都相同，就不因 pane 身分重設主圖。

[refresh](../../core/refresh.js#L98-L135) 在位置鍵改變時先清除舊根目錄、列、選取、快速篩選與還原位置，取消舊監看，再判斷檢查模式、目錄及忙碌狀態。圖中只展開可開始查詢時的路徑。`rev-parse` **回傳非零**和 `exec` **拋出例外**走不同分支，後者由更新流程依位置與快速篩選判斷是否顯示錯誤。成功解出根目錄也不代表已有 HEAD；新建但未提交的 repo 可以顯示 `No commits yet`。

## 連結工作樹如何進圖

[otherTrees](../../git/worktree.js#L31-L55) 讀 `git worktree list --porcelain`，排除目前路徑、缺 HEAD、bare 與 prunable 的紀錄。針對候選路徑再查頂層，用回傳的**實際路徑**去重，避免把子模組的管理目錄重複畫成工作樹。兩棵工作樹即使指向同一個提交，也可各有不同的修改。

- 只有能解析根目錄、讀到檔案計數且確實有變更的其他工作樹才進 `work.trees`。個別路徑讀取失敗會被略過；若目前工作樹的計數讀取失敗，整份 `workState` 為 `null`。缺一列不能證明該目錄乾淨。
- [withWork](../../graph/layout.js#L58-L73) 還要求其他工作樹的 HEAD 在已載入提交內；當前工作樹不受此限。當前列用 `WORKTREE`，其他列用 `WORKTREE:<dir>`，另存真實 `dir`。隱藏其他工作樹只會改變畫面用的資料，不會把它們從 Git 移除。
- [GitTree.loadWork、openDiff](../../main.js#L188-L215) 使用列目錄讀狀態和檔案。管理器的 [Changes 與 Graph](../../trees/manager.js#L149-L151) 也不同：前者用 `row.path` 開窗，後者用管理器的 `ctx` 傳送目標 HEAD，並不切換工作目錄。

## 跨視窗比對範圍

外框到內框是越來越窄的比對條件，箭頭指向更窄的一層。`diffFile` 畫在機器框外，因為它不確認 `on`。

```mermaid
flowchart TB
    D["diffFile：選取的 hash、root 或列目錄、檔案索引"]
    subgraph M["on 相同：同一台機器"]
        subgraph C["common-dir 相同：同一個 repo"]
            P["Git Refs 偏好：最愛、合併目標、清理規則"]
            J["主圖接收 jump、tagsChanged、branchesChanged：root 相同，或在 work.trees 內"]
            subgraph R["root 相同：同一棵工作樹"]
                S["only、compareBase、treesChanged、暫存視窗與 Git Refs、Tags 接收的訊息、搜尋紀錄、提交草稿"]
                K["主圖定位、進階搜尋的 sourceKey：cwd 也要相同"]
            end
        end
    end
    P --> J
    J --> R
    S --> K
```

| 用途 | 實際比對 |
|---|---|
| [指定分支](../../core/refresh.js#L16-L20)、[比較起點](../../compare/compare.js#L14-L22) | 都要求當前 `root`、`on` 相符。另一棵工作樹即使有同一分支或提交，也不借用這個設定。 |
| [跳轉、標籤與分支變更](../../core/refresh.js#L186-L189) | `matchesJump` 要求同機器，且來源根目錄等於目前 `root` 或存在 `v.work.trees`。這是當時的變更摘要，不是所有已登錄工作樹的白名單，更不是寫入授權。 |
| 暫存視窗、[Git Refs](../../refs/manager.js)、[Tags](../../refs/tags.js) 與工作樹管理器接收變更 | 都要求 `root`、`on` 相符。只有[工作樹管理器](../../trees/manager.js#L90-L102)接收 `workChanged` 時放寬為同機器，且清單中有這棵工作樹。 |
| [Git Refs 偏好](../../refs/branches.js#L4) | 用 `on` 與 `git-common-dir` 組成鍵，連結工作樹共用；其他機器上相同路徑的 repo 分開保存。 |
| [進階搜尋回到主圖](../../search/manager.js#L26-L32) | 有 `sourceKey` 時，開窗來源與當前位置鍵不同便提示先回原工作區，不送出跳轉。 |
| [Diff 選檔同步](../../core/refresh.js#L241-L249) | 只比對選取 hash、主圖或列目錄及索引範圍，未比對 `on`。適用於同步 UI，不可照搬為跨機器操作的檢查。 |

## 如何驗證

1. 在專案根目錄執行 `node --test tests/graph.test.mjs tests/trees-data.test.mjs`，分別檢查同 HEAD 的列與管理器的工作樹資料。兩者都不模擬 Herdr 焦點。
2. 在 Herdr 用測試 repo 的兩個子目錄各開一個 pane。選取提交後切換 pane，確認主圖重新定位、清掉選取；對照兩處 `git rev-parse --show-toplevel`，即使輸出相同也應重設。
3. 在拋棄式 repo 使用已有變更的連結工作樹。用 `git -C <工作樹路徑> status --short` 對照各自的未提交視窗，不應混入另一棵的檔案。若有遠端機器，再用兩個同名路徑但不同 HEAD 的 repo 驗證切換，對照各機器的 `git rev-parse HEAD`。

相關：[更新與競態](refresh-and-polling.zh-TW.md) · [工作樹管理](../features/worktree-manager.zh-TW.md) · [主圖狀態](state-management.zh-TW.md)
