# ADR-0008：分離即時搜尋和歷史查詢

已採納 · 回溯依據：`10f4f1c`，[search/search-git.js](../../search/search-git.js)。

每次按鍵掃歷史會阻塞大型專案。即時搜尋只比對已載入列，進階搜尋明確送出並固定起始版本分頁。

**代價與重評條件**：新提交須重查；深頁成本升高時再評估索引。

**驗證**：`node --test tests/search-git.test.mjs`。
