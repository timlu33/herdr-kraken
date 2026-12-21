# 主圖狀態與跨視窗訊息

`main.js` 在 `GitTree` 實例保存狀態。`core/refresh.js` 收到的 `v` 就是該實例；`cx.notify()` 要求重繪，並不代表 Git 已重讀。

|狀態|用途|
|---|---|
|`graphPage`、`rows`、`hits`|已解析的當頁提交與 stash、畫面列、目前搜尋命中。`showPage` 重建列後重算命中。|
|`selected`、`selectedFile`、`detail`|以 hash 找回列，檔案則用索引；列消失時 `unselect` 清掉明細、檔案選取與編輯狀態。|
|`quick`、`shownQuick`、`shownOnly`|區分要求的篩選與已顯示的篩選。快速篩選以物件身分比較，原地修改會破壞變更偵測。|

`syncChanges` 在主圖 render 時讀取 Herdr `shared`。這些鍵保存最新值，不是逐筆排隊的事件紀錄：

- `git-tree.tagsChanged`、`git-tree.branchesChanged`、`git-tree.jump` 用 `seq` 去重，初始化時記住既有序號。分支刪除或更名時也要清除或改寫 `git-tree.only`。
- `git-tree.jump` 延後到下一次計時回呼再檢查序號與位置。找不到列時，搜尋結果可透過 `graph/visit.js` 暫換歷史；只存在 reflog 的提交可直接以 hash 為起點，不盲目擴大頁面。
- `git-tree.diffFile` 另以序號、選取 hash、主圖或列目錄與索引範圍判斷；此處沒有另外比對 `on`，不能把它當作通用的跨機器定位規則。

參考 `tests/graph-quick.test.mjs`。手動驗證可先選取提交，再用篩選隱藏該列，檢查明細清空；從進階搜尋跳回圖後，確認還能回到原本的顯示範圍。
