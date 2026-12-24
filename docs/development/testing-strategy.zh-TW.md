# 測試策略

從專案根目錄執行與變更相關的測試。Node 的 `node:test` 能驗證資料與 Git 結果；Herdr 的載入檢查與實際操作則涵蓋宿主環境，三者不能互相取代。

## 依風險選測試

| 改動 | 指令 | 要觀察的行為 |
|---|---|---|
| 查詢語法與搜尋 | `node --test tests/search-query.test.mjs tests/search-git.test.mjs` | 引號、否定、分頁後的命中與排除 |
| 差異呈現 | `node --test tests/diff-display.test.mjs tests/diff-images.test.mjs` | 顯示方式改變時，原始內容與檔案類型不被誤判 |
| 版本比較 | `node --test tests/compare-git.test.mjs` | 比較方向、改名與特殊路徑 |
| 暫存與還原 | `node --test tests/work-git.test.mjs tests/partial.test.mjs tests/restore-git.test.mjs` | 只改選取的內容，失敗時保留未選取的變更 |
| 選單與 Tag 詳情關閉後的晚到結果 | `node --test tests/menu.test.mjs` | 關閉後釋放輸入與捲動資源，之後回來的查詢不再使用它們 |

修改共用模組時也選用到它的功能測試。需要完整回歸時可執行 `node --test tests/*.test.mjs`。不少測試用 `module.registerHooks` 替換 `herdr`、`gpui-kit` 或 `gpui-base`，Node.js 版本要求見[開發起步](getting-started.zh-TW.md)。

## 新增案例

解析與格式化直接比對輸出。牽涉 Git 語意時，參考 [compare-git.test.mjs](../../tests/compare-git.test.mjs) 的 `fixture`：用 `mkdtempSync` 建立獨立 repo，透過 `t.after` 清理，固定作者、隔離全域與系統設定，限制 Git 傳輸為本機檔案。將測試用 `exec` 指向該目錄並檢查 `cwd`、`on`。不要用開發中的工作樹驗證丟棄或還原。

寫入案例應比較操作前後的 HEAD、index 與工作樹內容，而不只檢查退出碼。例如先取得差異，再額外編輯同一檔案，確認過期操作不會覆蓋後來的修改。比對檔尾換行時不要對內容呼叫 `trim()`。

## Herdr 手動驗證

執行 `herdr-app check "$PWD"`，再依[啟動步驟](getting-started.zh-TW.md)開啟實際畫面。只走受影響的流程：

- 視窗：打開、取消、重開，確認焦點與選取狀態；另測外部點擊與拖曳，不把兩者當成同一種關閉事件。
- 非同步讀取：連續更換查詢，再於等待中關閉視窗，確認舊結果不覆蓋新畫面。
- 寫入：在可拋棄的 repo 分別走取消與確認，檢查 `git diff` 和 `git diff --cached`，確認畫面刷新後與 Git 一致。
