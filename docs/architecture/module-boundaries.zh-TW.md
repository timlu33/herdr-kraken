# 模組邊界與演進

下表用現行路徑對照重構提交；H 之前的檔名與位置不一定相同。I1–I4 是同一筆 `08bc6df` 的四組閱讀重點，不是四筆獨立提交。

|階段|提交|責任與入口|
|---|---|---|
|A|`d82b8e2`|`graph/layout.js` 排列圖線，`graph/geometry.js` 計算標籤位置，`git/log.js` 解析 Git 輸出。|
|B|`79df81c`|`core/repository.js` 找焦點位置，`git/worktree.js` 讀工作樹。|
|C|`774ecc9`|`graph/render.js` 負責繪製圖線與列，不負責查 Git。|
|D|`5562c15`|`views/toolbar.js`、`views/details.js`、`views/conflict.js` 分別組裝工具列、明細與衝突提示。|
|E|`cdb8085`|`graph/search.js`、`graph/keyboard.js`、`graph/drag.js` 處理主圖互動。|
|F|`405200b`|`core/refresh.js` 協調載入、輪詢與跨視窗變更。|
|G|`eb7ef18`|`core/overlays.js` 集中選擇彈窗生命週期。|
|H|`700b25a`|依功能分目錄，同步調整匯入、測試入口與 README。|
|I1|`08bc6df`|`git/options.js` 共用讀取及 diff 選項。|
|I2|同上|`git/client.js` 區分完整結果與文字讀取。|
|I3|同上|`history/history-git.js`、`compare/compare-git.js`、`diff/diff.js` 接入共用讀取。|
|I4|同上|`main.js`、`core/refresh.js`、`git/worktree.js` 接入主圖與工作樹讀取。|

目錄按功能分工，沒有強制單向依賴。例如 `git/worktree.js` 仍匯入 `graph/layout.js` 的 `changed`，`main.js` 仍執行 Fetch、Pull、Push。調整檔案比較時先分清楚是 Git 輸出、資料轉換，還是繪製問題，分別參考 `tests/compare-git.test.mjs`、`tests/diff-lines.test.mjs` 與 Herdr 實際畫面。不要為了共用介面而抹平各命令的退出碼語意。
