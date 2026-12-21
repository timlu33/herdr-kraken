# Advanced Search：進階搜尋與篩選（A–H）

要找已載入某列，用分支圖的 `/` 或 Cmd+F。要查更早的歷史、完整訊息或程式碼變更，在搜尋列點 **Advanced Search**（窄面板為 **Advanced**）。例如輸入 `author:me file:*.kt after:2026-01-01 -is:merge`，按 Enter 找出指定日期起自己修改過 Kotlin 檔案的非合併提交。

## A．完整可用歷史

[搜尋範圍](../../search/backend-scope.js) 預設從 HEAD、本地分支、遠端追蹤分支和可解析至 commit 的 tag 出發，不受分支圖的 500 筆限制。Git 在 repo 所在機器執行，不自動 Fetch 或按需下載缺少的物件。淺層複製只查本機已有的歷史；判斷 `is:root` 時會檢查原始 commit，避免把淺層邊界當成根。

[搜尋後端](../../search/search-git.js) 首頁固定各起點的 SHA，每批讀 256 筆提交，先比對提交資訊，再視需要每 64 筆候選讀取檔案變更。每頁最多顯示 100 筆命中；**scanned** 是掃過的紀錄數，不是命中數。**Load more** 接續原始 SHA、已掃過的偏移量與上批剩餘結果，不因分支移動而跳頁。若要看到新提交，重新 Search。**Cancel** 停止後續批次並忽略過期結果，不保證立即終止已執行中的 Git 指令。

## B．視覺篩選

從 **Author、Branch / Range、Dates、File / Path、Commit Type、Change Type、Code Search** 選條件。[篩選面板](../../search/filters.js) 按需讀取 `git shortlog` 的身分建議或本地 refs。**Apply** 將草稿寫回查詢列；點條件標籤可移除。打字只更新條件，按 **Search** 或 Enter 才查詢。若仍顯示 **Previous results**，結果屬於上一次查詢，不能接著載入下一頁。

## C．查詢語法與交集

[語法解析](../../search/query.js) 接受 `欄位:值`，值有空白時用單引號或雙引號。連續未加引號的一般文字視為一段片語；要找字面上的 `author:me`，請輸入 `"author:me"`。同一欄位的多個正向條件取聯集，不同欄位取交集，前置 `-` 表示排除。`after:`、`before:`、`range:`、`first-parent:` 各限一次且不能否定。

| 要找的資料 | 寫法與判定方式 |
|---|---|
| 訊息與身分 | 一般文字、`text:`、`message:` 查完整訊息；`subject:` 只查標題。`author:`、`email:`、`committer:` 分別查作者名、作者信箱、提交者名。以上不分大小寫；`author:me` 以 Git `user.email` 完整比對。 |
| 提交與日期 | `sha:` 需 4–64 位十六進位且唯一解析為 commit，仍須在查詢範圍內。`after:2026-01-01 before:2026-01-31` 依本地時區的**提交日期**，含起訖兩日。 |
| 可達範圍 | `branch:current` 從 HEAD 追溯；`-branch:main` 排除從 main 可達的歷史。`range:v1..v2` 只取 v2 可達、v1 不可達者，不能混用 `branch:`。同名 ref 用 `refs/heads/main` 等完整名稱，不接受任意 Git 版本運算式。 |
| 拓撲與類型 | `first-parent:true` 只沿第一個父提交走，與排除合併提交的 `-is:merge` 不同。`is:` 支援 `merge`、`root`、`revert`、`unpublished`、`stash`。revert 依標題或訊息格式判斷，不驗證是否真的抵銷變更。 |
| 檔案與狀態 | `file:*.kt` 比對檔名；含 `/` 時比對完整相對路徑，`*` 不跨目錄，`**` 可跨目錄層級，如 `file:src/**/*.kt`。`path:src/ui` 查目錄下的檔案，`ext:kt` 查副檔名。路徑區分大小寫。`change:` 支援 `added`、`modified`、`deleted`、`renamed`、`copied`、`type`。 |

[比對規則](../../search/backend-match.js) 要求所有正向檔案條件落在**同一個檔案**，改名或複製可用舊名或新名。例如 `file:a.kt change:deleted` 不會命中「修改 a.kt、刪除 b.kt」。反之，`-ext:md` 只要有任一變更檔符合就排除整筆提交，並非只把該檔藏起來。

`is:unpublished` 需要本地分支有可用的 upstream；未指定分支時使用目前分支。多分支分別計算各自的 `upstream..tip` 再取聯集，不能搭配 `range:`。`is:stash` 不與正向 `branch:` 或 `range:` 共用，會按 stash 清單固定 SHA，避免把內部的 index 或未追蹤快照當成獨立結果。

## D．從結果回到檔案與分支圖

用 ↑/↓ 選結果，[詳情](../../search/details.js) 按需載入完整訊息、父提交、refs 和變更檔。合併提交以第一個父提交為比較基準；[stash 詳情](../../search/detail-git.js) 另讀第三個父提交的未追蹤檔案，不取目前工作目錄。雙擊檔案看差異，也可開 [File History 或 Blame](file-history-and-blame.zh-TW.md)、比較 HEAD，或固定兩筆結果做[版本比較](compare.zh-TW.md)。

**Show in Graph** 要回到發起搜尋的工作區。結果不在圖上時，改以該提交或 stash 基底開一段歷史，按 **Back to Previous Graph** 回復原範圍與位置，見[分支圖](git-graph.zh-TW.md)。

## E．圖上的 Quick Filters

[快速篩選](../../graph/quick.js) 與進階搜尋的查詢列分開。**My Commits、Current Branch Only、Unpublished、Exclude Merge、First Parent** 在 Git 取頁前生效；隱藏遠端標籤、tag、stash 或其他工作樹則只改呈現。**Reset** 清除快速篩選，不等於重跑進階查詢。

## F．Code Search 與 Git Pickaxe

兩種查詢都**區分大小寫**，找的是變更，不是目前檔案中是否有該字串。

| 查詢 | Git 語意 |
|---|---|
| `code:API.v1()` | `-S`：同一檔案內字面字串的出現次數改變。把 `API.v1()` 改成 `API.v1() + 1` 仍只出現一次，不命中。 |
| `diff:"^API[.]v[[:digit:]]"` | `-G`：新增或刪除行符合 POSIX 延伸正規表示式。上述行若以 `API.v1` 開頭就命中，即使次數沒變。 |

每個 `-S` 或 `-G` 分開交給 Git，再以提交 SHA 和目的路徑合併結果。因此 `code:API.v1() diff:release` 必須同檔命中，但不必同一行；`-code:obsolete` 會排除整筆符合的提交。條件越多，檔案比對所需的 Git 呼叫越多，可先用 `branch:` 或 `range:` 縮小歷史。

開啟 `match` 檔案後，[Diff Viewer](diff-viewer.zh-TW.md) 只標出實際增刪行，**Match** 逐行跳轉。[Search in History](../../search/open.js) 從檔案或歷史視窗帶入 `file:`，從 Blame 或 Diff Find 另帶入非空白文字作為 `code:`；若要找行內容改寫，請改成 `diff:` 再執行。

## G．儲存搜尋

**Save…** 以不分大小寫的唯一名稱儲存查詢。**Saved Searches** 可執行、置頂、編輯、更名或刪除。選 **Last 7 days / Last 30 days** 會取代固定的日期條件，每次執行依本地日曆重算，包含今天。手動儲存會明文保留 `code:` 或 `diff:` 內容，請勿儲存機密。

## H．搜尋紀錄與資料範圍

[搜尋紀錄](../../search/library.js) 和[儲存搜尋](../../search/library-view.js) 都存在這台電腦的 Herdr 共用狀態，以 repo 所在機器與工作樹根路徑隔離，不保存結果。首頁成功後，**History** 依條件排序去重，保留最近 20 筆；空查詢、已暫停或含任何 `code:`、`diff:`（連否定條件也算）的查詢都不自動記錄。可重跑、另存、單筆刪除、清空或暫停記錄。

## 測試線索

- [search-query](../../tests/search-query.test.mjs)：引號、跳脫、無效日期及互斥條件。
- [search-git](../../tests/search-git.test.mjs)：跨 500 筆、取消與固定分頁、淺層邊界、同檔匹配、Pickaxe 與 diff 命中行。
- [search-detail](../../tests/search-detail.test.mjs)、[search-library](../../tests/search-library.test.mjs)：合併與 stash 詳情、查詢去重、隱私、跨月與跨年日期。
