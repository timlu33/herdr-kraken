# ADR-0010：暫緩 I-5 與 I-6

已採納 · 回溯依據：`08bc6df`，[staging/partial.js](../../staging/partial.js)。

I-5 的局部寫入依賴 index 快照和 patch 方向；I-6 的傳輸錯誤可能含 URL，復原退出碼另有語意。不為消除 exec 重複而統一重試。

**代價與重評條件**：接受少量重複。僅在有共同缺陷且過期快照、傳輸遮蔽與失敗清理均有測試時分批重評。

**驗證**：`node --test tests/partial.test.mjs`。
