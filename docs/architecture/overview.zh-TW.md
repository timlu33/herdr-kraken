# Git Tree 架構總覽

以 `8fe1d43` 為準。從 `main.js` 的 `GitTree.init` 看起：同一個 View 類別可以是常駐主圖，也可以是某個彈窗。`core/overlays.js` 若找到路由就直接交給該功能；只有主圖建立搜尋、選取與捲動狀態，並在非 `checking()` 模式啟動更新。

以切換 pane 為例：

1. `core/repository.js` 取得焦點所在的目錄與機器；`core/refresh.js` 先向 Git 查工作樹頂層，再平行讀取歷史、refs、工作樹與代管平台資訊。
2. `git/log.js` 解析提交與 stash。`graph/quick.js` 將當頁資料轉為可見列；`graph/render.js` 繪製列，`views/details.js` 呈現選取內容。
3. 使用者可直接操作主圖，也可從 `menu.js` 開啟其他 View。主圖在 render 時透過 `syncChanges` 消費跨視窗訊息，不必持有每個彈窗的實例。

這個設計讓顯示篩選可以重用已載入的頁面，但頁面不是完整儲存庫。主圖搜尋只處理目前列；`10f4f1c` 引入進階歷史搜尋，`8fe1d43` 加入快速篩選、pickaxe、儲存搜尋與搜尋紀錄。進階搜尋結果可能需要重新載入歷史才能定位。

維護入口：[模組演進](module-boundaries.zh-TW.md)、[位置判定](repository-context.zh-TW.md)、[狀態](state-management.zh-TW.md)、[更新](refresh-and-polling.zh-TW.md)、[彈窗](overlay-lifecycle.zh-TW.md)、[Git 讀取](git-client.zh-TW.md)。圖形與篩選案例見 `tests/graph.test.mjs`、`tests/graph-quick.test.mjs`；兩者不能取代 Herdr 的切換焦點驗證。
