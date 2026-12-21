# Compare：比較提交、分支與工作樹

想知道「兩端現在差在哪裡」，選 **Direct**。想知道「右側分支從分岔後帶來什麼變更」，把目標分支放左側、功能分支放右側，選 **Since merge base**。兩者都只讀取差異，不會切換分支或合併。

## 選擇起點和終點

- 在[分支圖](git-graph.zh-TW.md)按住 Cmd/Ctrl 依序點兩筆 commit，或在第一筆右鍵選 **Select for compare**，再從第二筆選 **Compare with selected**。第一筆固定為當時的 SHA，限同一台機器與同一工作樹；比較後清除，也可按 × 取消。
- 右鍵 commit、分支或 tag 選 **Compare with HEAD**、**Compare with working tree** 或 **Compare with branch…**。這時點到的版本在左側。點 **From** 或 **To** 可搜尋本地分支、遠端追蹤分支及 tag，**⇄** 交換方向。
- 在 **Flat** 或 **Tree** 選檔案，用 ↑/↓、`k`/`j`、Home/End 移動。[Diff Viewer](diff-viewer.zh-TW.md) 內的比較是唯讀的；只要比同一檔案的兩個歷史版本，改用 [File History](file-history-and-blame.zh-TW.md)。

## 檔案差異和提交數算的是不同問題

假設左側是 A、右側是 B，兩者的共同祖先為 M。分岔後 A 只改了說明文件，B 只改了程式碼。

| 模式 | 實際比較 | 範例會看到什麼 |
|---|---|---|
| **Direct** | `git diff A B` | 從 A 變成 B，要撤去 A 的文件變更並套入 B 的程式碼。 |
| **Since merge base** | `git merge-base A B` 後比較 M → B | 只看到 B 的程式碼。交換左右後，改看 M → A 的文件。 |

兩種模式的 **commits on right only** 都是 `git rev-list --count A..B`，只算從 B 可達、從 A 不可達的提交。即使兩端內容相同，提交數也可能不為零。沒有共同祖先時必須改用 Direct；兩端解析到同一 SHA 時直接回傳零變更。

## 哪些資料固定，哪些會變？

[compare/compare.js](../../compare/compare.js) 管理選取與重新整理；[compare/compare-git.js](../../compare/compare-git.js) 用完整 ref 名稱確認版本，再解析成 commit SHA。選擇器不受圖表載入上限影響，略過符號型遠端 HEAD。已刪除分支不會退回同名 tag；附註標籤須能解析到 commit。**Refresh** 重新解析具名版本，不會 Fetch。切換範圍時，較早的非同步結果不能蓋過新選取。

**Working Tree 不是固定的快照。** 最多只能放一側，且只支援 Direct，不顯示提交數。已追蹤檔案比的是所選版本到目前工作目錄的淨差異，包含 staged 和 unstaged；兩者互相抵銷時可能沒有差異。未忽略的未追蹤檔案另列，選到時才對 `/dev/null` 讀取內容。工作樹在右側時是新增，換到左側則是刪除。若瀏覽期間又改檔，按 Refresh 更新清單與統計。

統計依序配對 `--raw` 和 `--numstat -z`，所以改名可保留前後路徑，檔名含 Tab 或換行也不會拆錯。二進位與未追蹤檔案列入檔案數，不計總增刪行數。檔案和目錄互換時，單檔差異還會依狀態過濾，避免把同路徑下的子檔一併顯示。

[比較視窗](../../compare/compare-view.js) 有可用 Agent 且有變更時，才提供 **Ask … to review**。點擊後送出唯讀審查指示，指定實際比較的 SHA；若含工作樹，Agent 讀取的是執行當下的內容。

## 測試線索

[compare-git.test.mjs](../../tests/compare-git.test.mjs) 涵蓋分岔後兩種模式、同名或失效 ref、無共同祖先、雙向工作樹差異、改名、二進位與檔案／目錄互換；[diff-images.test.mjs](../../tests/diff-images.test.mjs) 涵蓋反向比較圖片。
