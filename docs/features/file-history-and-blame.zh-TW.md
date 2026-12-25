# File History 與 Blame：追查單檔和單行

要看「這個檔案歷經哪些變更」，從 commit 詳情、Staging、Compare 或[進階搜尋](advanced-search.zh-TW.md)結果的檔案右鍵開 **File History**。要看「這一行最後由哪筆提交改動」，選 **Blame**。兩者都以指定的已提交版本為起點；工作目錄入口的 Blame 以選單標示的版本為準，不含尚未提交的編輯。

[檔案選單](../../views/file-menu.js) 不對未追蹤檔案提供歷史。[Staging](staging-and-partial.zh-TW.md) 將改名拆成新增和刪除；兩者同時存在時，對新增列開選單才用 `git diff --cached --find-renames --diff-filter=R --name-status -z` 查來源。未配對成功的新增列不能假定有舊版本；配對成功後從舊路徑查歷史，對照工作目錄時仍使用新路徑。

## 讀取歷史與比較版本

[history/history-git.js](../../history/history-git.js) 從選定版本對單一路徑執行 `git log`，不受分支圖 500 筆限制。**Follow renames** 預設開啟，以 `--follow --find-renames` 追溯，每遇到改名就改用當時的舊路徑。這是 Git 的相似度判定，大幅改寫可能中斷追蹤；關閉後只查指定路徑。同名檔案不一定是同一份內容。

例如目前 `new.txt` 的來源是 `mid.txt`，更早叫 `old.txt`。實線是提交的父子關係，虛線是 **Follow renames** 回溯時的路徑。P 沒改這個檔案，故不占歷史清單的一列，但它仍是 R 的父提交。

```mermaid
flowchart LR
    I["I：建立 old.txt"] --> P["P：只改其他檔案"]
    P --> R["R：改名為 mid.txt 並編輯"]
    R --> T["T：改名為 new.txt"]
    T -.->|回查 mid.txt| R
    R -.->|回查 old.txt| I
```

Git 的 `--raw` 提供狀態與新舊名稱，`--numstat` 提供增刪數；按輸出順序逐項配對，路徑以 NUL 分隔。即使某個名稱以前是目錄，也只保留當時路徑完全相符的檔案。上例列表為 T、R、I；選 R 的 **Diff** 比的是 `P:old.txt` → `R:mid.txt`。關閉追蹤後改用 `--no-follow --no-renames`，在這個例子只剩新增 `new.txt` 的 T。切換選項會重讀並清除固定比較點，原選取的 SHA 若仍存在就回到該列。

| [歷史視窗](../../history/history-view.js) | 比較對象 |
|---|---|
| **Diff** | 該筆提交的實際第一個父提交 → 該筆提交，不是列表的相鄰兩列。根提交或新增檔案沒有舊側；刪除檔案沒有新側。 |
| **Full File** | 唯讀查看所選版本的完整檔案。已刪除版本不提供；二進位檔案不當文字開啟，支援的圖片另行預覽。 |
| **Select for compare** → **Compare with …** | 固定版本 → 目前選取版本。也可按住 Cmd/Ctrl 依序點兩列。 |
| **vs HEAD / vs Working Tree** | 所選歷史版本 → HEAD 或實際工作目錄檔案。後者可包含尚未提交的內容。 |

[history/history.js](../../history/history.js) 分開記錄歷史路徑與工作目錄目的地。跨路徑比較會先嘗試辨識改名，沒有符合的改名時只對照兩個指定的 blob，避免舊檔名被重用後混入其他檔案。工作目錄若是符號連結，單檔比較讀的是連結文字，不沿父目錄的符號連結讀取。

這裡的版本身分是 **SHA 加當時路徑**，還要另記檔案是否存在；`−3` 只表示少了三行，不代表整個檔案被刪除。只有一側存在時，已提交的檔案用空樹作對側，工作檔用 `/dev/null`；兩側都不存在就沒有差異。尚無首筆提交的 HEAD 也沒有歷史。清單雖然只繪製可見列，後端仍一次讀取該路徑的完整紀錄，不是分支圖的分頁查詢。

## 從一行回到引入變更的提交

[history/history-git.js](../../history/history-git.js) 解析 `git blame --porcelain --no-textconv`，將相鄰同一 SHA 的行分組；[Blame 視窗](../../history/blame.js) 只在每組首行與選取行顯示 SHA、作者和時間。用 ↑/↓ 或 `k`/`j` 選行，點 SHA 或按 Enter 跳回分支圖。**Ignore Whitespace** 會加 `-w` 重新計算歸屬，不只是隱藏空白。

```mermaid
sequenceDiagram
    actor User as 使用者
    participant UI as Blame 視窗
    participant Git as 儲存庫所在機器的 Git
    User->>UI: 在某個版本選取第 N 行
    UI-->>User: 顯示來源提交、當時路徑與原始行號
    alt 沒有 previous
        UI-->>User: 停用 Blame Previous Revision
    else 有 previous 且選擇回溯
        UI->>Git: 對 previous 的 SHA 和路徑執行 blame
        Git-->>UI: 上一版各行的歸屬
        opt 上一版不是空檔案
            UI->>Git: 比較 previous 與來源提交的兩個 blob，零行上下文
            Git-->>UI: 舊行與新行的區間
        end
        UI->>UI: 仍為最新請求時，保存原版本與選取位置並切換
        User->>UI: Back
        UI->>Git: 重新讀取堆疊頂端的版本
        Git-->>UI: 成功後移除該筆返回紀錄並恢復選取
    end
```

`N` 是目前檔案的行號，`original` 才是引入這行的提交裡的行號。假設後來在檔頭插入十行，現在第 13 行可能源自當時第 3 行。若那次變更把舊版第 3 行替換成兩行，這兩行回溯都落在舊版第 3 行；這是位置對應，不是證明文字有唯一前身。

- **Blame Previous Revision** 追的是該行來源提交的 `previous` 版本與路徑，不是把目前檔案退一筆。程式以零行上下文的 diff 把來源行號映回舊版；替換區塊取對應舊行，純新增只能定位到插入點附近。沒有 `previous` 時不能再往前。**Back** 返回原版本和選取行。
- **Search in History** 將目前路徑與非空白行文字預填為 `file:`、`code:`，按 Search 才執行[進階搜尋](advanced-search.zh-TW.md)。這是搜尋出現次數改變，不是另一種 Blame。若有 Agent，可主動送出來源 SHA、原路徑和原行號，請它解釋該次變更。
- 空檔案沒有可選行；二進位檔案不提供 Blame。已刪除的版本可改選刪除前的版本，或在進階搜尋結果使用 **Blame Parent**。

若 `blame` 輸出缺行、缺來源路徑，或回溯所需的 blob 無法讀取，視窗顯示錯誤，不會先把原位置從返回堆疊移除。**Back** 只撤回 Blame 的版本導覽；**File History** 重新開啟原入口的路徑歷史；點 SHA 則關閉視窗，將來源提交交給[分支圖](git-graph.zh-TW.md)定位。

## 還原只寫工作目錄

**Restore this version…** 會覆寫檔案；工作目錄入口的選單會標出來源版本，例如 **Restore HEAD version…**，從 Compare 開啟時也可能是短 SHA。先在[還原視窗](../../history/restore.js)核對來源、目的地與差異，尤其確認改名前的版本要寫到哪個現行路徑。還原不會 Stage、建立 commit 或切換分支；若已有 staged 內容，還原後工作目錄可能與暫存區不同。

下圖實線是操作或呼叫，虛線是回覆。預覽和寫入執行同一份腳本，寫入時才帶上指紋：

```mermaid
sequenceDiagram
    actor User as 使用者
    participant UI as 還原視窗
    participant Repo as 儲存庫機器上的 Bash
    User->>UI: 選取要還原的版本
    UI->>Repo: 預覽：來源版本、歷史路徑與目的路徑
    Repo->>Repo: 檢查檔案型別、符號連結與巢狀 repo
    Repo->>Repo: 以 cat-file --filters 產生暫存版本，查衝突並計算指紋
    break 任一項檢查不通過
        Repo-->>UI: 顯示錯誤，不提供還原
    end
    Repo-->>UI: 差異、指紋與是否有未提交變更
    User->>UI: Restore File
    opt 有未提交變更
        User->>UI: Confirm Restore 才繼續，Back 不寫入
    end
    UI->>Repo: 帶預覽指紋要求寫入
    Repo->>Repo: 重做檢查並重算指紋
    alt 檢查不通過或指紋不同
        Repo->>Repo: 停止，不寫入
    else 目的檔存在
        Repo->>Repo: 沿用原權限，只依來源版本調整可執行位元，以 mv 原子替換
    else 目的檔遺失
        Repo->>Repo: 補建父目錄後以 ln 放入，遇到同名檔即失敗
    end
    alt 成功
        Repo-->>UI: 工作檔已換新，index 不變
        UI->>UI: 發出 workChanged 並關閉視窗
    else 失敗或結果不明
        Repo-->>UI: 顯示錯誤，清掉預覽，要求 Refresh
    end
```

[history/restore-git.js](../../history/restore-git.js) 在 repo 所在機器以 Bash 執行，依目的地的 checkout 規則產生檔案，包含換行格式與歷史可執行位元。指紋涵蓋來源、HEAD、暫存項目、狀態、權限和完整檔案內容；畫面上的 diff 可能截斷，不能用來判斷檔案有沒有變。即使變更都已暫存、目的檔未追蹤，或帶有 `assume-unchanged`／`skip-worktree` 標記，也算有未提交變更。只接受一般檔案，可重建已遺失的檔案；拒絕未解衝突、符號連結、子模組及指向巢狀 repo 或 Git 中繼資料的目的地。

寫入用的暫存版本放在目的地最近的既有目錄，才能在同一檔案系統內替換。替換前失敗時原檔不動，但補建的父目錄會留下。逾時，或替換後清不掉暫存目錄，也會回報失敗；這時檔案可能已經換新，以 **Refresh** 後的差異為準。

## 如何驗證

在專案根目錄執行 `node --test tests/history-git.test.mjs tests/restore-git.test.mjs`。改名案例須略過只改其他檔案的 P，卻仍把它當 R 的第一親。逐行案例先把 `gamma` 改成 `changed` 並改名，之後只調整另一行縮排；選 `changed` 回溯應看到舊路徑的 `gamma`，開啟忽略空白則應改變縮排行的歸屬。

在 Herdr 用相同情境按 **Back**，核對回到原版本、路徑和選取行。若要驗證還原，僅使用可拋棄的 repo：預覽後再改工作檔，送出舊確認應要求重看，後來的編輯與 `git diff --cached` 均應保留。

- [history-git.test.mjs](../../tests/history-git.test.mjs)：跨改名、名稱重用、缺少一側、二進位、Blame 路徑解碼與行號對應。
- [restore-git.test.mjs](../../tests/restore-git.test.mjs)：還原到新檔名、預覽過期、權限與換行、衝突、符號連結及巢狀 repo。
