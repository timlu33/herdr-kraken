# ADR-0009：不自動保存程式碼條件

已採納 · 回溯依據：`8fe1d43`，[search/library.js](../../search/library.js)。

歷史重跑便利，但程式碼可能含敏感內容。排除含 code 或 diff 的整筆查詢，包括否定式，不只刪除個別詞。

**代價與重評條件**：手動保存仍為明文。若新增內容搜尋運算子，須同步擴充排除規則。

**驗證**：`node --test tests/search-library.test.mjs`。
