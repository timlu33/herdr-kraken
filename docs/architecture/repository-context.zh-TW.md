# 儲存庫與機器定位

`core/repository.js` 的 `location()` 回傳 `{ cwd, on }`，不是 Git 根目錄。`cwd` 依序取焦點 pane 的目錄、焦點物件的目錄、作用中 space 的資料夾。

- `focused().pane` 明確為 `null` 時，若 terminal 識別字含 `/`，取第一段作為 `on`，否則為 `null`。
- 其他情況取作用中 space 的 `machine`，沒有則為 `null`。不能僅靠路徑字串判斷機器。

`key()` 將整個位置序列化。因此從同一工作樹的 `src` 切到 `tests` 也會重設主圖；代價是多讀一次，換來不必先假設兩個目錄屬於同一個 repo。`core/refresh.js` 在有 `cwd` 時用該機器上的 `git rev-parse --show-toplevel` 求出 `root`。命令回傳非零時顯示 `Not a git repository`，和已找到根目錄但尚無提交不同。

**工作樹不可互換。** `git-tree.only` 只在 `root` 與 `on` 都符合時生效；`matchesJump` 則允許同機器、列於 `v.work.trees` 的其他工作樹送出跳轉或 refs 變更。這不代表可以改用主圖根目錄操作另一棵工作樹的檔案。

工作樹資料案例見 `tests/trees-data.test.mjs`。焦點解析需在 Herdr 手動切換子目錄、非 Git 目錄及不同機器的同名路徑，確認不沿用上一處的選取或分支篩選。
