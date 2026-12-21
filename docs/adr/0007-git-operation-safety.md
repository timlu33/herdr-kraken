# ADR-0007：確認只授權預覽版本

已採納 · 回溯依據：`4c35e09`，[remote/force-git.js](../../remote/force-git.js)。

背景 fetch 能移動追蹤分支。強制推送綁定明確遠端 SHA，不用裸 force 或依賴最新追蹤值的隱含租約。

**代價與重評條件**：版本變動需重新預覽；新增寫入時逐項確認伺服器能否原子核對。

**驗證**：`node --test tests/force-git.test.mjs`。
