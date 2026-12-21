# Diff Viewer：看差異、定位命中行與部分暫存

Commit、Staging、[Compare](compare.zh-TW.md)、[File History](file-history-and-blame.zh-TW.md) 和[進階搜尋](advanced-search.zh-TW.md) 共用 [diff/diff.js](../../diff/diff.js)。**先確認比較的兩側，再解讀 `+` 和 `−`。** 同一個檔案在 Staged 與 Unstaged 看到的內容可能完全不同。

| 入口 | 舊側 → 新側 |
|---|---|
| Commit 或搜尋結果 | 第一個父提交 → 該提交；根提交視為新增。stash 中未追蹤的檔案取自其第三個父提交的快照。 |
| Staged | HEAD → 暫存區（`--cached`）。 |
| Unstaged | 暫存區 → 工作目錄；未追蹤檔案以 `/dev/null` 為舊側。 |
| Compare 或 File History | 由呼叫端決定版本、順序及改名前後路徑；不提供部分暫存。 |

## 排版不改變原始行號

**Unified** 依 patch 順序列出，**Split** 左舊右新，長行換行。多檔視窗用 ↑/↓ 或 `k`/`j` 換檔；**Tree** 可展開或收合目錄。[檔案樹](../../diff/diff-tree-model.js) 以原檔案索引辨識葉節點，不靠路徑當唯一鍵，因此能區分重複路徑及同名的檔案和目錄。

[diff/diff-lines.js](../../diff/diff-lines.js) 在同一段連續增刪中依序配對舊行與新行，不跨上下文或 hunk，檔尾無換行的註記留在所屬側。**Words** 用最長共同子序列標出詞、空白及標點差異；每對行最多計算 16,384 格，整份 patch 上限 1,000,000 格，超限改標整行。[雙欄排版](../../diff/diff-display.js) 只記換行位置，仍指回同一原始行；短側補白不能選成另一行。

**文字預覽上限為 5,000 行，每行截至 2,000 字元。** 一般從第一個 hunk 開始，無文字 hunk 時會提示二進位、純改名／複製或沒有文字變更。截斷限制的是顯示範圍，不代表 Git 只讀這麼多內容。

## Find 和 Pickaxe 的差別

- **Find**（Cmd/Ctrl+F）只在目前顯示的行內做不分大小寫的字面搜尋。每行計一次，雙欄共用的上下文不重複計數。Enter／Shift+Enter 或 ↓/↑ 循環移動，Esc 關閉。**Search in History** 把路徑和文字帶到進階搜尋的 `file:`、`code:`，不會自動查詢。
- **Pickaxe** 先由 Git 判定歷史中哪些檔案符合 `code:`（`-S`）或 `diff:`（`-G`）。開啟標有 `match` 的檔案後，[diff/pickaxe.js](../../diff/pickaxe.js) 在 repo 所在機器用 Bash、`sed` 和 `grep -aEn` 對 `diff:` 重新定位：先去掉 `+`／`-`，讓 `^` 對準行內容，再傳回 patch 行號。`code:` 則直接比對原始變更行中的字串。兩者都區分大小寫，只標 hunk 內的新增或刪除行，不標檔頭或上下文。
- [工具列](../../diff/diff-tools.js) 的 **Match** 在命中行間循環；開啟 Find 暫時改用一般搜尋，關閉後恢復。若第一個命中在 5,000 行之外，預覽會移到該命中附近，略過的行仍推進原始行號。計數只涵蓋這個視窗，不是整份檔案的字串出現次數，也不等於 `-S` 的次數差。

## 哪些操作會改檔？

**Split / Unified / Words** 只改排版。**Collapse**（零行上下文）、**+10 context** 與 **Ignore whitespace** 則要請 Git 重新產生 diff，會清除選取並停用部分操作。按 **Reset view** 回到原始差異；不能把省略空白或變更上下文後的畫面當作待套用的 patch。

在可操作的 Staging 文字 diff，點行號旁的 `＋`／`−` 會立即 Stage 或 Unstage，連續替換區塊一起處理。只想選其中幾行就點文字；Shift 選範圍，Cmd/Ctrl 切換單行，可跨 hunk。工具列可處理選取行或整個 hunk。**Discard** 只針對未暫存內容，確認後永久丟棄，保留 staged 版本。Esc 依序取消確認、清除選取、關閉視窗。

[staging/partial.js](../../staging/partial.js) 需要完整、有效的原始 patch。衝突、二進位、符號連結、截斷或已過期的內容不能直接部分套用。若檔案已變更，重新整理後再選；若無換行的檔尾替換無法拆開，請選完整替換區塊。

## 圖片與暫存檔

[圖片預覽](../../diff/diff-images.js) 支援 PNG、JPEG、GIF、WebP、BMP、ICO、TIFF、SVG，每側上限 10 MiB。雙側存在時並排顯示 **Before / After**；新增或刪除只顯示存在的一側。一側過大或工作目錄路徑含符號連結時，另一側仍可顯示。帶 Pickaxe 命中條件的檔案優先進文字差異流程。

即使 repo 在遠端，預覽也會在這台電腦的 Herdr `data/git-tree-preview/` 暫存。切換檔案或關閉視窗會清理；較慢的舊請求只能清理自己建立的圖片，不能覆蓋新選取。

## 測試線索

- [diff-lines](../../tests/diff-lines.test.mjs)、[diff-display](../../tests/diff-display.test.mjs)：不等長替換、檔尾註記、詞級上限、換行後選取及超過上限的命中。
- [search-git](../../tests/search-git.test.mjs)：從 Git Pickaxe 到 patch 行號，排除檔頭、上下文與無關檔案。
- [diff-tree](../../tests/diff-tree.test.mjs)、[diff-images](../../tests/diff-images.test.mjs)、[partial](../../tests/partial.test.mjs)：檔案索引、圖片版本和清理、部分套用。
