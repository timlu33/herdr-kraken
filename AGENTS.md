# Git Tree 開發規則

適用於此 Git Tree mod 儲存庫及其子目錄。這是 Herdr 的原生 GPUI mod，不是網頁或 Node 應用。以下路徑與指令均以本專案根目錄為準。不要修改 Herdr 自動產生的上層 `AGENTS.md` 或型別檔。

## 開始前

1. 先讀[開發文件索引](docs/README.md)，再讀本次涉及的功能設計、架構與 ADR。初次接手先看[架構總覽](docs/architecture/overview.zh-TW.md)及[開發起步](docs/development/getting-started.zh-TW.md)。
2. 用現行程式、呼叫端與測試核對行為。[路線圖](docs/roadmap.zh-TW.md)區分已交付、暫緩與候選工作；歷史評估的示意圖和舊行號不是現行規格。
3. 確認工作樹已有的變更，保留使用者與其他代理的工作。只修改本次需求涉及的檔案。若需求與已採納的決策衝突，先說明影響與替代方案，不自行推翻決策。

## 架構與生命週期

- 遵循[模組邊界](docs/architecture/module-boundaries.zh-TW.md)及[程式慣例](docs/development/coding-conventions.zh-TW.md)。依功能組織檔案，分離 Git 操作、狀態協調與畫面。`main.js` 負責主視圖整合，不集中新增功能邏輯。
- 新浮層在 `core/overlays.js` 註冊，遵循[浮層生命週期](docs/architecture/overlay-lifecycle.zh-TW.md)。只使用當次 callback 的 `cx`；關閉時取消監看並釋放輸入、捲動等資源。回寫非同步結果前核對視窗、工作區與請求版本。
- 使用 Herdr 的 `exec`、`cx.spawn`、`cx.timer` 和主題色，不使用 DOM、Node 執行期 API 或 `setTimeout`。不要在 render 中啟動重複查詢，也不要把網路查詢放進 Graph 定時輪詢。
- 保留 `{ root, on }`、實際 worktree 與操作目標。不同機器可能有相同路徑，不同工作樹可能共用 HEAD。不要用目前焦點替代已選取的目標。

## Git 與資料安全

- 修改寫入操作前先讀[操作安全](docs/safety/git-operation-safety.zh-TW.md)與[破壞性操作](docs/safety/destructive-operations.zh-TW.md)。確認只授權已預覽的目標與版本。執行前重新核對相關 ref、SHA、index、工作樹或遠端；若已變動，停止並要求重新預覽。不得自動重試寫入、擴大操作範圍或降級為強制覆寫。
- 依[Git Client 邊界](docs/architecture/git-client.zh-TW.md)選用 `gitRead` 或 `gitResult`。傳參數陣列，區分 ref、選項與路徑；保留 NUL 分隔、空白及檔尾換行。不要將顯示用或截斷的 Diff 當作可寫入的 patch。
- 不為消除重複而統一寫入、傳輸及復原操作的錯誤處理，見 [ADR-0010](docs/adr/0010-defer-git-client-mutations.md)。
- 遵守[憑證邊界](docs/safety/credential-handling.zh-TW.md)。認證交由 repo 所在機器的 `gh`／`glab`。不得記錄或傳給 AI 的內容包括 Token、帶憑證的 URL、未遮蔽的傳輸錯誤。`code:`、`diff:` 查詢不得自動寫入歷史。

## 設計文件交付

- 依[規範與範本](docs/development/documentation.zh-TW.md)保存會影響開發的設計，不依賴對話紀錄。新功能先寫情境、非目標、資料模型、失敗路徑和驗收條件。上游行為不明時在 [research](docs/research/) 記錄一手來源、版本限制與重現方式；預期結果不得冒充實測。
- 重大取捨在 [adr](docs/adr/) 比較可行替代方案，寫明拒絕理由、代價及重評條件，連到研究與設計。標明提案、採納或取代；提案不得寫成已交付。實作後以程式與測試校正設計，保留不同於提案的原因。
- 模組關係、非同步時序或安全邊界有變更時，同步更新對應架構、功能或安全頁的 Mermaid。重要介面設計以 `docs/assets/<slug>/` 的 SVG 線框圖保存，不能用提案圖代替實際操作截圖。沿用既有圖表，不為小修正另建空泛文件。
- 純文件變更核對索引、相對連結、路徑、範例、圖中呼叫方向及失敗分支；渲染變更的 Mermaid，解析並預覽 SVG。明確報告無法核實的部分。

## 驗證與交付

- 依[測試策略](docs/development/testing-strategy.zh-TW.md)執行受影響模組及呼叫端的測試。例如修改局部暫存時執行 `node --test tests/partial.test.mjs tests/work-git.test.mjs`。使用隔離的暫存 repo 驗證寫入、取消與過期快照，核對 HEAD、index 和工作樹，不在使用者的 repo 演練破壞性操作。
- 修改 mod 程式後執行 `herdr-app check "$PWD"`，並用 `herdr-app status` 查看執行期錯誤。UI 變更還要在 Herdr 實際操作受影響流程；初始載入檢查無法覆蓋延遲渲染及非同步狀態。
- 使用方式、入口或限制改變時，同步更新 [English README](README.md) 與[繁中 README](README.zh-TW.md)，介面變更補對應示範畫面。設計、安全或交付範圍改變時更新對應文件與路線圖；重大取捨新增 `docs/adr/` 紀錄並連回被取代的決策。文件增刪或移動時更新索引。
- 以繁體中文回報變更、實際執行的檢查、結果及未驗證範圍。未經使用者明確要求不 commit；**同意 commit 不代表同意 push**。只提交本次變更，未獲明確授權不得推送、改寫歷史或刪除使用者工作。
