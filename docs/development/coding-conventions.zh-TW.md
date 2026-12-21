# 程式與文件慣例

## 模組邊界

沿用相鄰檔案的兩格縮排、具名 ES 模組匯出與含 `.js` 的相對匯入。依功能放檔案，不把每個操作都寫進 `main.js`。例如 [compare.js](../../compare/compare.js) 協調狀態、[compare-view.js](../../compare/compare-view.js) 呈現、[compare-git.js](../../compare/compare-git.js) 處理 Git。讓 Git 邏輯接收 `exec` 與 `{ root, on }`，既能保留執行機器與工作目錄，也能在 Node 測試中使用暫存 repo。

## Git 呼叫

傳參數陣列，不拼 shell 字串。依 [git/client.js](../../git/client.js) 選介面：

- 本地物件與檔案讀取用 `gitRead`，預設採 `LITERAL_READ`，回傳未裁切的 stdout。只有命令明確賦予非零狀態正常語意時，才指定 `allowed`。
- 需自行判斷退出碼、stderr 或保留原始結果時用 `gitResult`，預設是 `READ`。兩者前綴不同，涉及路徑樣式時先看 [git/options.js](../../git/options.js)。遠端操作另做錯誤遮蔽，不直接顯示可能含憑證的 stderr。

## 非同步畫面

參考 [search/manager.js](../../search/manager.js)：把狀態放在視窗實例 `v`，用 `cx.notify()` 通知畫面。取消時遞增 `generation`，回寫前檢查請求是否仍有效；這能防止過期結果改動畫面，不等於終止 Git 行程。關閉時標記 `closed`，釋放自己建立的輸入與捲動資源。

## 文件維護

- 操作、入口、安裝或限制改變時，同步更新根目錄 [README.md](../../README.md) 與 [README.zh-TW.md](../../README.zh-TW.md)。兩份的命令、選單名稱和限制應一致。
- 開發細節放在對應主題的 `<slug>.zh-TW.md`。新增、移動或移除頁面時，同步維護 [docs/README.md](../README.md) 索引與相對連結。
- 跨模組且有長期取捨的決策放在 [docs/adr/](../adr/)，記錄背景、選項、採用理由與代價。若改變既有決策，連回被取代的紀錄；不要把一般操作說明或推測的歷史寫成 ADR。
- 依[文件規範與範本](documentation.zh-TW.md)區分上游研究、決策與功能設計。現況圖依程式與測試更新，未交付的圖另標提案。
