# ADR-0004：共用 Git 讀取而非抹平結果

已採納 · 回溯依據：`08bc6df`，[git/client.js](../../git/client.js)。

gitResult 保留狀態碼，gitRead 可指定允許的非零碼。不能一律 trim 或拋錯：檔名可含空白，diff --no-index 的 1 可表示有差異。

**代價與重評條件**：呼叫者負責分類與遮蔽；新增讀取前先確認輸出與錯誤契約相同。

**驗證**：`node --test tests/history-git.test.mjs`。
