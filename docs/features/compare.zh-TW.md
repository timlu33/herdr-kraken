# Compare：比較提交、分支與工作樹

想知道「兩端現在差在哪裡」，選 **Direct**。想知道「右側分支從分岔後帶來什麼變更」，把目標分支放左側、功能分支放右側，選 **Since merge base**。兩者都只讀取差異，不會切換分支或合併。

## 選擇起點和終點

- 在[分支圖](git-graph.zh-TW.md)按住 Cmd/Ctrl 依序點兩筆 commit，或在第一筆右鍵選 **Select for compare**，再從第二筆選 **Compare with selected**。第一筆固定為當時的 SHA，限同一台機器與同一工作樹；比較後清除，也可按 × 取消。
- 右鍵 commit、分支或 tag 選 **Compare with HEAD**、**Compare with working tree** 或 **Compare with branch…**。這時點到的版本在左側。點 **From** 或 **To** 可搜尋本地分支、遠端追蹤分支及 tag，**⇄** 交換方向。
- 在 **Flat** 或 **Tree** 選檔案，用 ↑/↓、`k`/`j`、Home/End 移動。[Diff Viewer](diff-viewer.zh-TW.md) 內的比較是唯讀的；只要比同一檔案的兩個歷史版本，改用 [File History](file-history-and-blame.zh-TW.md)。

## 檔案差異和提交數算的是不同問題

假設左側是 A、右側是 B，兩者最近的共同祖先是 M。分岔後 A 用一筆提交新增說明文件，B 用兩筆提交新增並修改程式碼。圖中實線是歷史往新版本演進的方向，虛線是要交給 Git 比較的兩棵樹，並不建立新的提交。

```mermaid
flowchart LR
    M["M：共同祖先"] --> A["A：左側，新增說明文件"]
    M --> F["功能提交 1"] --> B["B：右側，功能提交 2"]
    A -.->|Direct| B
    M -.->|Since merge base| B
```

| 模式 | 實際比較 | 範例會看到什麼 |
|---|---|---|
| **Direct** | `git diff A B` | 從 A 變成 B，要撤去 A 的文件變更並套入 B 的程式碼。 |
| **Since merge base** | `git merge-base A B` 後比較 M → B | 只看到 B 的程式碼。交換左右後，改看 M → A 的文件。 |

兩種模式的 **commits on right only** 都是 `git rev-list --count A..B`，只算從 B 可達、從 A 不可達的提交。即使兩端內容相同，提交數也可能不為零。沒有共同祖先時必須改用 Direct；兩端解析到同一 SHA 時直接回傳零變更。

上例兩種模式都顯示 **2 commits on right only**，交換後是 1。這也解釋了為什麼 [Compare 後端](../../compare/compare-git.js) 要在同一份快照保留兩組端點：

| 快照欄位 | 用途 | 切到 Since merge base 後 |
|---|---|---|
| `leftSha`、`rightSha` | 使用者選定的兩端，決定右側獨有提交數。 | 仍然是 A、B。 |
| `from`、`to` | 統計、逐檔 diff 與審查指示實際讀取的版本。 | 變成 M、B；畫面在起點前標出 **Base**。 |

**Since merge base 不是合併預演。** 它不套用 A 的後續變更，不判斷衝突，也不列出兩側獨有提交的聯集。程式只取 `git merge-base A B` 回傳的一個基底，未列舉所有可能的最佳共同祖先。若 B 已是 A 的祖先，這個模式比較 B → B，會是零變更；此時 Direct 仍可能顯示差異。

## 哪些資料固定，哪些會變？

[compare/compare.js](../../compare/compare.js) 管理選取與重新整理；[compare/compare-git.js](../../compare/compare-git.js) 用完整 ref 名稱確認版本，再解析成 commit SHA。選擇器不受圖表載入上限影響，略過符號型遠端 HEAD。已刪除分支不會退回同名 tag；附註標籤須能解析到 commit。**Refresh** 重新解析具名版本，不會 Fetch。切換範圍時，較早的非同步結果不能蓋過新選取。

**Working Tree 不是固定的快照。** 最多只能放一側，且只支援 Direct，不顯示提交數。已追蹤檔案比的是所選版本到目前工作目錄的淨差異，包含 staged 和 unstaged；兩者互相抵銷時可能沒有差異。未忽略的未追蹤檔案另列，選到時才對 `/dev/null` 讀取內容。工作樹在右側時是新增，換到左側則是刪除。若瀏覽期間又改檔，按 Refresh 更新清單與統計。

工作樹在右側時，已追蹤檔案使用 `git diff A`；在左側時使用 `git diff -R B`，不能只把畫面標題互換。未追蹤清單來自 `git ls-files --others --exclude-standard -z`，略過以 `/` 結尾的巢狀 repo。這種分開讀取的方式不用把檔案加入 index；若只想看下一次 Commit 會包含什麼，應查看 [Staged Files](staging-and-partial.zh-TW.md)，不是比較 HEAD 和 Working Tree。

統計依序配對 `--raw` 和 `--numstat -z`，所以改名可保留前後路徑，檔名含 Tab 或換行也不會拆錯。二進位與未追蹤檔案列入檔案數，不計總增刪行數。檔案和目錄互換時，單檔差異還會依狀態過濾，避免把同路徑下的子檔一併顯示。

[比較視窗](../../compare/compare-view.js) 有可用 Agent 且有變更時，才提供 **Ask … to review**。點擊後送出唯讀審查指示，指定實際比較的 SHA；若含工作樹，Agent 讀取的是執行當下的內容。

## 更新與失敗處理

選擇端點、交換方向、改模式或按 **Refresh** 都會重新解析兩端、清空舊差異，再載入統計。一般換檔則沿用同一份快照，不會因分支移動把新版本的 patch 配在舊統計上。重新載入後優先找回原先的目的路徑，找不到才選第一個檔案。

- `Cannot resolve … to a commit`：確認分支仍存在、tag 指向提交，且 HEAD 不是尚無首筆提交的分支。重選完整名稱或已知的提交，不能把解析失敗當作空目錄。
- `No common ancestor found`：檢查兩段歷史是否相連、本機是否有足夠歷史；若問題只是兩端檔案有何不同，改用 Direct，不會自動改變使用者選的比較語意。
- `No changes between these versions.`：比較成功但清單為空。先看 **Base** 與方向，再核對右側提交數；空清單不代表兩個分支指向同一物件。

## 如何驗證

在專案根目錄執行 `node --test tests/compare-git.test.mjs tests/diff-images.test.mjs`。分岔案例的左側只新增一行、右側新增兩行：Direct 預期 `+2 −1`、Since merge base 預期 `+2 −0`，兩者右側都只有兩筆獨有提交。即使之後移動分支，已取得的快照仍應讀到原檔案。

在有 `main` 和 `feature` 的測試 repo，可用下列唯讀指令對照視窗；先確認 `git merge-base` 成功，沒有基底就不要執行第二個 diff。

```sh
git diff --find-renames --stat main feature --
base=$(git merge-base main feature) && git diff --find-renames --stat "$base" feature --
git rev-list --count main..feature --
```

[compare-git.test.mjs](../../tests/compare-git.test.mjs) 涵蓋分岔後兩種模式、同名或失效 ref、無共同祖先、雙向工作樹差異、改名、二進位與檔案／目錄互換；[diff-images.test.mjs](../../tests/diff-images.test.mjs) 涵蓋反向比較圖片。
