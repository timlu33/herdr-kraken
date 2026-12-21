# ADR-0002：按需共用一小時快照

已採納 · 回溯依據：`93d5d4d`，[providers/cache.js](../../providers/cache.js)。

逐分支查詢浪費網路；以專案快照合併並行讀取，含空結果，不快取失敗。不用快取核准寫入。

**代價與重評條件**：網頁變更可能延遲；手動刷新。若引入即時狀態，重評帳號隔離與失效事件。

**驗證**：`node --test tests/providers.test.mjs`。
