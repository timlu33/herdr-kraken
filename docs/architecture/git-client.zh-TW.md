# Git 讀取介面

`git/client.js` 接受呼叫端傳入的 `exec`、`{ root, on }` 和參數陣列。`root` 轉為 `cwd`，`on` 指定執行機器。先判斷呼叫端需不需要退出碼，再選介面。

|介面|預設與錯誤處理|
|---|---|
|`gitResult`|預設 `READ`，只有指定時才傳 `timeout`。保留完整執行結果，非零退出碼由呼叫端解讀；例如 `core/refresh.js` 可將查不到 upstream 解讀為尚未設定。|
|`gitRead`|預設 `LITERAL_READ`、60,000 毫秒。成功或符合單一 `allowed` 退出碼時回傳原始 `stdout`；其他退出碼依序用自訂 `message`、去空白的 `stderr`、含標籤與退出碼的訊息拋錯。|

兩者都不攔截 `exec` 本身拋出的傳輸錯誤。`prefix` 是取代而非附加，例如解析頂層目錄時用 `prefix: []`。`git/options.js` 的選項分兩個位置：

- `READ` 在子命令前加入 `--no-optional-locks`、停用 fsmonitor 與色彩，避免輪詢更新索引又喚醒監看。`LITERAL_READ` 另加 `--literal-pathspecs`，讓含萬用字元的檔名以字面解讀。
- `PLAIN` 是 diff 類命令的 `--no-ext-diff`、`--no-textconv`、`--no-color`；`DIFF` 已包含 `diff` 子命令。它們不是通用的 Git 前置選項。

這是物件與檔案讀取的共用介面，不是唯讀權限控制。遠端機器上讀取本地物件與存取網路 remote 是兩件事；後者需另處理認證提示與敏感錯誤，不能直接把 `gitRead` 的 stderr 顯示給使用者。對位元組敏感的資料也要由呼叫端選擇傳輸方式。

參考 `tests/history-git.test.mjs`：以暫存儲存庫執行真實 Git，透過宿主替身傳遞隔離環境。比較行為另見 `tests/compare-git.test.mjs`；這類測試不驗證 Herdr 的遠端傳輸。
