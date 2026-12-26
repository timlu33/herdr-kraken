# Git Tree 開發文件

[使用手冊](../README.zh-TW.md) · [現況與暫緩項目](roadmap.zh-TW.md) · [歷史評估](git-tree-assessment.zh-TW.md)

首次接手先讀[架構總覽](architecture/overview.zh-TW.md)與[開發起步](development/getting-started.zh-TW.md)。修改寫入流程前先讀安全規則。ADR-0001～0010 是回溯整理；ADR-0011 與 Stash Manager A～H 已交付，線框圖保留原設計；ADR-0012 與 Release Line 已交付切版、核對、排除、補回與中斷恢復；ADR-0013 與 Conflict Resolver 已交付。驗證步驟除非明載執行結果，均非測試報告。

## 依問題閱讀

| 想釐清 | 建議路徑 |
|---|---|
| 為何切換工作區後不能沿用舊結果？ | [定位](architecture/repository-context.zh-TW.md) → [刷新](architecture/refresh-and-polling.zh-TW.md) → [狀態](architecture/state-management.zh-TW.md) |
| 畫面上的變更可以直接拿來暫存嗎？ | [差異呈現](features/diff-viewer.zh-TW.md) → [局部操作](features/staging-and-partial.zh-TW.md) → [安全要求](safety/git-operation-safety.zh-TW.md) |
| 從技術調查到設計提案長什麼樣？ | [物件研究](research/git-objects.zh-TW.md) → [ADR-0011](adr/0011-stash-manager.md) → [Stash Manager 設計與線框圖](features/stash-manager.zh-TW.md) |

## 技術研究

- [Git 物件、Stash、reflog 與 linked worktree](research/git-objects.zh-TW.md)
- [局部 Patch、Blame 與 Pickaxe](research/git-diff.zh-TW.md)
- [平台 CLI 與 Herdr GPUI 執行環境](research/runtime.zh-TW.md)
- [Release Line：批次 revert 與 cherry-pick 的中斷、補回與淨狀態](research/git-release-line.zh-TW.md)

## 架構

- [Git 讀取介面](architecture/git-client.zh-TW.md)
- [模組邊界與演進](architecture/module-boundaries.zh-TW.md)
- [彈窗生命週期](architecture/overlay-lifecycle.zh-TW.md)
- [Git Tree 架構總覽](architecture/overview.zh-TW.md)
- [更新、監看與輪詢](architecture/refresh-and-polling.zh-TW.md)
- [儲存庫與機器定位](architecture/repository-context.zh-TW.md)
- [主圖狀態與跨視窗訊息](architecture/state-management.zh-TW.md)

## 決策

- [ADR-0001：由平台 CLI 管理認證](adr/0001-use-provider-cli.md)
- [ADR-0002：按需共用一小時快照](adr/0002-provider-cache-strategy.md)
- [ADR-0003：依功能而非檔案類型分組](adr/0003-feature-based-modules.md)
- [ADR-0004：共用 Git 讀取而非抹平結果](adr/0004-git-client-boundaries.md)
- [ADR-0005：集中分派浮層生命週期](adr/0005-overlay-registry.md)
- [ADR-0006：分離監看與輪詢](adr/0006-refresh-strategy.md)
- [ADR-0007：確認只授權預覽版本](adr/0007-git-operation-safety.md)
- [ADR-0008：分離即時搜尋和歷史查詢](adr/0008-search-architecture.md)
- [ADR-0009：不自動保存程式碼條件](adr/0009-search-privacy.md)
- [ADR-0010：暫緩 I-5 與 I-6](adr/0010-defer-git-client-mutations.md)
- [ADR-0011：Stash Manager 的快照與操作邊界](adr/0011-stash-manager.md)
- [ADR-0012：以 commit 紀錄推導 Release Line 的淨狀態](adr/0012-release-line-net-state.md)
- [ADR-0013：以工作檔文字解衝突，AI 只建議區塊](adr/0013-conflict-resolver.md)

## 安全

- [憑證處理與敏感資料邊界](safety/credential-handling.zh-TW.md)
- [破壞性操作與復原](safety/destructive-operations.zh-TW.md)
- [Git 操作安全原則](safety/git-operation-safety.zh-TW.md)

## 功能

- [Advanced Search：進階搜尋與篩選（A–H）](features/advanced-search.zh-TW.md)
- [AI 整合：草稿、解讀與直接委託](features/ai-integration.zh-TW.md)
- [分支管理與已合併分支清理](features/branch-manager.zh-TW.md)
- [Compare：比較提交、分支與工作樹](features/compare.zh-TW.md)
- [Diff Viewer：看差異、定位命中行與部分暫存](features/diff-viewer.zh-TW.md)
- [File History 與 Blame：追查單檔和單行](features/file-history-and-blame.zh-TW.md)
- [Git Graph：分支圖與歷史拓撲](features/git-graph.zh-TW.md)
- [GitHub／GitLab：從分支查詢與建立 PR／MR](features/git-providers.zh-TW.md)
- [復原中心：從 reflog 找回提交](features/recovery-center.zh-TW.md)
- [暫存、局部套用與提交](features/staging-and-partial.zh-TW.md)
- [標籤管理與版本比較](features/tag-manager.zh-TW.md)
- [Conflict Resolver：選邊、編輯與 AI 建議](features/conflict-resolver.zh-TW.md)
- [工作樹管理](features/worktree-manager.zh-TW.md)
- [Stash Manager：快照、互動與 A～H 驗收](features/stash-manager.zh-TW.md)
- [Release Line：切版、內容核對、排除、補回與報告](features/release-line.zh-TW.md)

## 開發

- [新增功能：以進階搜尋條件為例](development/adding-a-feature.zh-TW.md)
- [設計文件交付規範與 ADR、Feature Design、Research 範本](development/documentation.zh-TW.md)
- [程式與文件慣例](development/coding-conventions.zh-TW.md)
- [開始開發 Git Tree](development/getting-started.zh-TW.md)
- [測試策略](development/testing-strategy.zh-TW.md)
