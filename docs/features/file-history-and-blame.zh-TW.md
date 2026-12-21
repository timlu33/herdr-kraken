# File History 與 Blame：追查單檔和單行

要看「這個檔案歷經哪些變更」，從 commit 詳情、Staging 或 Compare 的檔案右鍵開 **File History**。要看「這一行最後由哪筆提交改動」，選 **Blame**。兩者都以指定的已提交版本為起點；工作目錄入口的 Blame 以選單標示的版本為準，不含尚未提交的編輯。

[檔案選單](../../views/file-menu.js) 不對未追蹤檔案提供歷史。已暫存的新增檔案可能是改名目的地，會先請 Git 判斷；若確為改名，從舊路徑查歷史，對照工作目錄時仍使用新路徑。

## 讀取歷史與比較版本

[history/history-git.js](../../history/history-git.js) 從選定版本對單一路徑執行 `git log`，不受分支圖 500 筆限制。**Follow renames** 預設開啟，以 `--follow --find-renames` 追溯，每遇到改名就改用當時的舊路徑。這是 Git 的相似度判定，大幅改寫可能中斷追蹤；關閉後只查指定路徑。同名檔案不一定是同一份內容。

| [歷史視窗](../../history/history-view.js) | 比較對象 |
|---|---|
| **Diff** | 該筆提交的實際第一個父提交 → 該筆提交，不是列表的相鄰兩列。根提交或新增檔案沒有舊側；刪除檔案沒有新側。 |
| **Full File** | 唯讀查看所選版本的完整檔案。已刪除版本不提供；二進位檔案不當文字開啟，支援的圖片另行預覽。 |
| **Select for compare** → **Compare with …** | 固定版本 → 目前選取版本。也可按住 Cmd/Ctrl 依序點兩列。 |
| **vs HEAD / vs Working Tree** | 所選歷史版本 → HEAD 或實際工作目錄檔案。後者可包含尚未提交的內容。 |

[history/history.js](../../history/history.js) 分開記錄歷史路徑與工作目錄目的地。跨路徑比較會先嘗試辨識改名，沒有符合的改名時只對照兩個指定的 blob，避免舊檔名被重用後混入其他檔案。工作目錄若是符號連結，單檔比較讀的是連結文字，不沿父目錄的符號連結讀取。

## 從一行回到引入變更的提交

[Blame 視窗](../../history/blame.js) 解析 `git blame --porcelain --no-textconv`，將相鄰同一 SHA 的行分組。用 ↑/↓ 或 `k`/`j` 選行，點 SHA 或按 Enter 跳回分支圖。**Ignore Whitespace** 會加 `-w` 重新計算歸屬，不只是隱藏空白。

- **Blame Previous Revision** 追的是該行來源提交的 `previous` 版本與路徑，不是把目前檔案退一筆。程式以零行上下文的 diff 把來源行號映回舊版；替換區塊取對應舊行，純新增只能定位到插入點附近。沒有 `previous` 時不能再往前。**Back** 返回原版本和選取行。
- **Search in History** 將目前路徑與非空白行文字預填為 `file:`、`code:`，按 Search 才執行[進階搜尋](advanced-search.zh-TW.md)。這是搜尋出現次數改變，不是另一種 Blame。若有 Agent，可主動送出來源 SHA、原路徑和原行號，請它解釋該次變更。
- 空檔案沒有可選行；二進位檔案不提供 Blame。已刪除的版本可改選刪除前的版本，或在進階搜尋結果使用 **Blame Parent**。

## 還原只寫工作目錄

**Restore this version…** 會覆寫檔案。先在[還原視窗](../../history/restore.js)核對來源、目的地與差異，尤其確認改名前的版本要寫到哪個現行路徑。有未提交變更時需再次確認。還原不會 Stage、建立 commit 或切換分支；若已有 staged 內容，還原後工作目錄可能與暫存區不同。

[history/restore-git.js](../../history/restore-git.js) 在 repo 所在機器以 Bash 執行，依目的地的 checkout 規則產生檔案，包含換行格式與歷史可執行位元。預覽和寫入前比對來源、HEAD、暫存項目、狀態、權限和完整檔案內容的指紋，不能只靠畫面上可能截斷的 diff。若中途有變動，重新預覽再決定。只接受一般檔案，可重建已遺失的檔案；拒絕未解衝突、符號連結、子模組及指向巢狀 repo 或 Git 中繼資料的目的地。

## 測試線索

- [history-git.test.mjs](../../tests/history-git.test.mjs)：跨改名、名稱重用、缺少一側、二進位、Blame 路徑解碼與行號對應。
- [restore-git.test.mjs](../../tests/restore-git.test.mjs)：還原到新檔名、預覽過期、權限與換行、衝突、符號連結及巢狀 repo。
