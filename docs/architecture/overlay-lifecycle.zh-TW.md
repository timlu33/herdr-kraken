# 彈窗生命週期

`main.js` 的 `GitTree.init` 只在建立時用 `overlayFor(props())` 選路由。`core/overlays.js` 依陣列順序取第一個值為真的鍵；多個旗標不會組合畫面，完全沒命中則走主圖。開窗端應只指定一種路由。

1. `init(v, cx)` 建立該功能的輸入、焦點、捲動或載入狀態。路由初始化直接返回，不啟動主圖計時器。
2. `render(v, cx)` 直接交給路由，不執行主圖的 `syncChanges`。
3. `GitTree.close` 回傳可選的 `close(v)` 結果。`menu`、`tagDetails`、`forcePush` 未註冊 close；需要釋放資源的功能必須自行提供。主圖關閉則取消資料夾監看。

**例：從未提交檔案開啟 Diff。** `diff/diff.js` 的 `initDiff` 用 `git-tree.diffOpen` 記錄工作區 Diff 的識別資訊。`staging/work.js` 在視窗左鍵放開時判斷是否關閉：從內部拖出、放開點在內部、忙碌中或子視窗仍開著，都不關閉。這是功能自己的判斷，不是路由表提供的全域行為。

`closeDiff` 遞增 `loadId`、釋放捲動與搜尋資源、清除預覽，且只清除仍符合自身 overlay 的共享標記。`closeWorkFiles` 標記已關閉、推進 AI 生成序號、釋放輸入並取消未完成的草稿請求。只移除畫面不能取代這些清理。

影像處理案例見 `tests/diff-images.test.mjs`。在 Herdr 另驗證拖曳出界、Diff 開啟時點擊母窗外、關閉 Diff 後母窗焦點及再次點外關閉。
