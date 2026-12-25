# Diff Viewer：看差異、定位命中行與部分暫存

Commit、Staging、[Compare](compare.zh-TW.md)、[File History](file-history-and-blame.zh-TW.md) 和[進階搜尋](advanced-search.zh-TW.md) 共用 [diff/diff.js](../../diff/diff.js)。**先確認比較的兩側，再解讀 `+` 和 `−`。** 同一個檔案在 Staged 與 Unstaged 看到的內容可能完全不同。

| 入口 | 舊側 → 新側 |
|---|---|
| Commit 或搜尋結果 | 第一個父提交 → 該提交；根提交視為新增。進階搜尋列出的 stash 未追蹤檔案取自第三個父提交的快照。 |
| 分支圖的未提交詳情（已追蹤檔） | HEAD → 工作目錄，顯示淨變更；與暫存視窗分成兩層的差異不同。 |
| Staged | HEAD → 暫存區（`--cached`）。 |
| Unstaged | 暫存區 → 工作目錄；未追蹤檔案以 `/dev/null` 為舊側。 |
| Compare 或 File History | 由呼叫端決定版本、順序及改名前後路徑；不提供部分暫存。 |

## 排版不改變原始行號

**Unified** 依 patch 順序列出，**Split** 左舊右新，長行換行。多檔視窗用 ↑/↓ 或 `k`/`j` 換檔；**Tree** 可展開或收合目錄。[檔案樹](../../diff/diff-tree-model.js) 以原檔案索引辨識葉節點，不靠路徑當唯一鍵，因此能區分重複路徑及同名的檔案和目錄；[清單元件](../../diff/diff-tree.js) 負責畫出各列並捲到目前檔案，Compare 也共用。

```mermaid
flowchart TD
    Patch["Git 回傳的原始 patch"] --> Rows["patchRows：解讀 hunk、兩側行號與命中標記"]
    Rows --> Align["alignRows：在連續增刪區內按順序配對"]
    Align --> Words["成對行計算 Words 的差異片段"]
    Words --> Unified["Unified：依原列順序顯示"]
    Words --> Split["Split：依配對與欄寬計算折行位置"]
    Unified --> Find["Find 或 Match：定位原列與畫面位置"]
    Split --> Find
    Split --> Pick["點擊換回原列，忽略補白"]
    Unified --> Pick
    Pick -->|可局部操作時| Select["只傳 hunk 與 lineIndex"]
    Patch -->|完整且允許寫入| Apply["由原始 patch 重建選取差異"]
    Select --> Apply
```

[diff/diff-lines.js](../../diff/diff-lines.js) 從 `@@` 標頭取得舊、新起點。上下文讓兩邊行號一起前進，`-` 只推進舊側，`+` 只推進新側。Split 在同一段連續增刪中依序配對，不跨上下文或 hunk；檔尾無換行的註記留在所屬側，不會搶走下一行的位置。

例如 Unified 依序是 `-a`、`-b`、`+c`、上下文 `same`、`+d`，且兩邊都從第 10 行開始：

| Split 左側（舊） | Split 右側（新） | 選取意義 |
|---|---|---|
| 10 `a` | 10 `c` | 同列呈現，仍是兩個不同的變更；點文字只選該側。 |
| 11 `b` | 補白 | 右側沒有原始列，點擊不會選到 `c` 或 `d`。 |
| 12 `same` | 11 `same` | 兩側共用同一上下文列，Find 只計一次。 |
| 補白 | 12 `d` | 不回頭與上一段的 `b` 配對。 |

這種對齊不嘗試辨認搬移或語意最接近的程式碼。**Words** 只在已配對的行內，將字詞、空白及標點分段，用最長共同子序列標出不同片段。若左右各有 `m`、`n` 段，表格需要 `(m+1) × (n+1)` 格；每對最多 16,384 格，整份預覽合計最多 1,000,000 格。超出預算的不同文字退回整行標示，不會省略變更。

[雙欄排版](../../diff/diff-display.js) 只保存每對的起始畫面列和兩邊的折行偏移。寬字估算為兩格，兩側取較長的高度。點擊時用二分搜尋找回這一對，再依左右側和偏移找到原列；因此改變視窗寬度只改畫面位置，不能把一行拆成多個可暫存單位。

**文字預覽最多 5,000 列；單列在展開 Tab 前只取前 2,000 個 JavaScript 字串單位，包含 patch 前綴。** 一般從第一個 hunk 開始，無文字 hunk 時會提示二進位、純改名／複製或沒有文字變更。這是顯示限制，不代表 Git 只讀這麼多內容。

## Find 和 Pickaxe 的差別

- **Find**（Cmd/Ctrl+F）在已載入的預覽列內做不分大小寫的字面搜尋，跳過 hunk 標頭。每行只定位第一處，雙欄共用的上下文不重複計數；雙欄依命中所在的折行位置排序，可能與 Unified 的順序不同。Enter／Shift+Enter 或 ↓/↑ 循環移動，Esc 關閉。**Search in History** 把路徑和文字帶到進階搜尋的 `file:`、`code:`，不會自動查詢。
- **Pickaxe** 先由 Git 判定歷史中哪些檔案符合 `code:`（`-S`）或 `diff:`（`-G`）。開啟標有 `match` 的檔案後，[diff/pickaxe.js](../../diff/pickaxe.js) 在 repo 所在機器用 Bash、`sed` 和 `grep -aEn` 對 `diff:` 重新定位：先去掉 `+`／`-`，讓 `^` 對準行內容，再傳回 patch 行號。`code:` 則直接比對原始變更行中的字串。兩者都區分大小寫，只標 hunk 內的新增或刪除行，不標檔頭或上下文。
- [工具列](../../diff/diff-tools.js) 的 **Match** 在命中行間循環；開啟 Find 暫時改用一般搜尋，關閉後恢復。若第一個命中在 5,000 行之外，預覽會移到該命中附近，略過的行仍推進原始行號。計數只涵蓋這個視窗，不是整份檔案的字串出現次數，也不等於 `-S` 的次數差。

三種標示也有不同含義：Words 標出一對行之間變動的片段，Find 標出查詢文字，Pickaxe 標在行側的增刪符號。Pickaxe 在截斷長行、展開 Tab 前判斷命中，因而可能標到一列，Find 卻找不到被裁掉或已展成空格的原文。若正規表示式的回應缺少分隔 patch 和行號的 NUL，讀取會報錯，不猜測命中位置。

## 哪些操作會改檔？

**Split / Unified / Words** 只改排版。**Collapse**（零行上下文）、**+10 context** 與 **Ignore whitespace** 則要請 Git 重新產生 diff，會清除選取並停用部分操作。按 **Reset view** 回到原始差異；不能把省略空白或變更上下文後的畫面當作待套用的 patch。

在可操作的 Staging 文字 diff，點行號旁的 `＋`／`−` 會立即 Stage 或 Unstage，連續替換區塊一起處理。只想選其中幾行就點文字；Shift 選範圍，Cmd/Ctrl 切換單行，可跨 hunk。工具列可處理選取行或整個 hunk。**Discard** 只針對未暫存內容，確認後永久丟棄，保留 staged 版本。Esc 先關閉開啟中的 **Find**，再依序取消確認、清除選取、關閉視窗。

[局部套用](staging-and-partial.zh-TW.md) 需要完整、有效的原始 patch。衝突、二進位、符號連結、截斷或已過期的內容不能直接部分套用。若檔案已變更，重新整理後再選；若無換行的檔尾替換無法拆開，請選完整替換區塊。

## 圖片與暫存檔

[圖片預覽](../../diff/diff-images.js) 支援 PNG、JPEG、GIF、WebP、BMP、ICO、TIFF、SVG，每側上限 10 MiB。雙側存在時並排顯示 **Before / After**；新增或刪除只顯示存在的一側。一側過大或工作目錄路徑含符號連結時，另一側仍可顯示。帶 Pickaxe 命中條件的檔案優先進文字差異流程。

即使 repo 在遠端，預覽也會在這台電腦的 Herdr `data/git-tree-preview/` 暫存。切換檔案或關閉視窗會清理；較慢的舊請求只能清理自己建立的圖片，不能覆蓋新選取。

## 如何驗證

在專案根目錄執行 `node --test tests/diff-lines.test.mjs tests/diff-display.test.mjs tests/diff-images.test.mjs tests/diff-tree.test.mjs`。核對上述四組左右配對、長行折行與補白；晚於 5,000 列才出現的 Pickaxe 案例仍須顯示原新側行號 5221，而非預覽內的相對位置。

在可拋棄的測試 repo 從 Unstaged 開啟不等長替換，點一行文字、切換 Split 並縮窄視窗。應保留同一行的選取，點短側補白不應新增選取。再按 **Ignore whitespace**，局部寫入應停用；**Reset view** 後須重新選取。以上只切換顯示，`git diff --cached` 應保持不變。

- [diff-lines](../../tests/diff-lines.test.mjs)、[diff-display](../../tests/diff-display.test.mjs)：不等長替換、檔尾註記、詞級上限、換行後選取及超過上限的命中。
- [search-git](../../tests/search-git.test.mjs)：從 Git Pickaxe 到 patch 行號，排除檔頭、上下文與無關檔案。
- [diff-tree](../../tests/diff-tree.test.mjs)、[diff-images](../../tests/diff-images.test.mjs)、[partial](../../tests/partial.test.mjs)：檔案索引、圖片版本和清理、部分套用。
