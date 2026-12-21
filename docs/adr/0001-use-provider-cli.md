# ADR-0001：由平台 CLI 管理認證

已採納 · 回溯依據：`93d5d4d`，[providers/index.js](../../providers/index.js)。

公司與個人專案使用不同主機。沿用 repo 所在機器的 gh／glab，不另收 PAT，避免重做安全儲存和撤銷。

**代價與重評條件**：需在正確機器登入。若 CLI 不支援必要平台，先確認憑證儲存方案。

**驗證**：`node --test tests/providers.test.mjs`。
