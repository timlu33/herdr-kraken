# 開始開發 Git Tree

準備好 Git、Herdr 與可在 shell 呼叫的 `herdr-app`。測試需要 Node.js 22.15 以上（23.x 要 23.5 以上）：多個測試以 `module.registerHooks` 替換 Herdr 模組，Node 也會自動辨識這裡的 `.js` ES 模組。Herdr 提供 `herdr` 和 `gpui-base`；不要用 `node main.js` 啟動畫面。

## 第一次開啟

若已安裝，跳過 clone，直接進入現有目錄。目錄要叫 `git-tree`，因為 [search/open.js](../../search/open.js) 等入口會用這個名稱再次開啟同一個 mod。

```sh
git clone https://github.com/timlu33/herdr-kraken.git ~/.config/herdr-app/mods/git-tree
cd ~/.config/herdr-app/mods/git-tree
herdr-app check "$PWD"
node --test tests/search-query.test.mjs
```

在 Herdr 選擇有提交紀錄的 Git 工作區，從指令面板選 **Git Tree**，或執行 `herdr-app do tab.new --mod git-tree`。選一筆提交，確認詳情與檔案差異對應。若在另一份 checkout 編輯，先確認 Herdr 載入的是哪一份；檢查通過不代表正在顯示該版本。

[mod.json](../../mod.json) 的 `place` 是 `none`，安裝後不會自動出現側欄。開發時用 tab 即可，若要常駐再依[開啟說明](../../README.zh-TW.md#開啟)設定 layout。

## 接著讀

從 [main.js](../../main.js) 找主畫面入口，依 [檔案分工](../../README.zh-TW.md#檔案)選擇功能目錄。第一次修改可循[新增功能](adding-a-feature.zh-TW.md)的搜尋範例，再依[測試策略](testing-strategy.zh-TW.md)選驗證範圍。
