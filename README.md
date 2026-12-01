# Git Tree

Herdr app 的 mod，作用類似 GitKraken 的 Git Graph。它會把目前聚焦 pane 所在 repo 的 commit 歷史畫成分支圖，可以選取 commit 看細節、雙擊切換分支，或右鍵 cherry-pick。

## 功能

- **分支圖**：讀取 `git log --all --date-order` 的最新 500 筆 commit，依 lane 排出分支線與合併曲線，總共 6 種 lane 顏色，取自主題的 ANSI 色。HEAD 畫成空心圓環，其他 commit 畫成實心圓點。
- **Ref 標籤**：本地分支是綠色，遠端分支是青色，tag 是黃色。目前所在的分支會加粗並標上 `●`。
- **跟著焦點走**：repo 取自聚焦 pane 的 cwd，取不到時改用 space 的 folder。遠端 machine 上的 space 也可以用，git 指令會用 `exec(..., { on })` 在那台機器上執行。
- **自動更新**：視窗在前景時每 2 秒跑一次 `for-each-ref` 和 `rev-parse HEAD`，有 ref 移動才重新載入 log。所有讀取都加上 `--no-optional-locks`，不會寫入 `.git`。標題列的 `↻` 可以手動重新整理。
- **Commit 細節**：單擊一列展開下方的細節區，內容有完整 hash、作者、日期、訊息和檔案統計。再點一次同一列就收起。
- **切換分支**：雙擊一列（400 ms 內在同一列點兩下）會執行 `git switch`。有本地分支就切到本地分支；只有遠端分支時，會建立一個追蹤它的本地分支。
- **右鍵選單**：可以 cherry-pick 該 commit。merge commit 會自動加上 `-m 1`。遇到衝突時會跳出提示，告訴你要執行 `git cherry-pick --continue` 或 `--abort`。HEAD 這一列沒有選單。選單裡可以用 ↑/↓ 移動、Enter 執行、Esc 關閉。

## 開啟

`mod.json` 是 `{ "place": "none" }`，所以 Herdr 不會自動把它放進 layout，需要自己開：

```sh
# 當成 pane 開在目前 pane 右邊
herdr-app do pane.split --direction right --mod git-tree

# 或開成一個新 tab
herdr-app do tab.new --mod git-tree
```

也可以在自己的 layout（從 shipped layout clone 出來的那份）加一個 block：

```json
{ "id": "git-tree", "type": "block", "content": { "mod": "git-tree" } }
```

## 檔案

| 檔案 | 用途 |
|---|---|
| `main.js` | 主 view：讀取 repo、排 lane、畫圖、處理點擊和切換分支 |
| `menu.js` | 右鍵選單。它是同一個 mod 以 popup 開出來的（`props.menu = true`），負責 cherry-pick |
| `mod.json` | 放置設定（`place: none`） |
| `git-tree.svg` | 圖示 |

## 限制

- 最多顯示 500 筆 commit，超過時標題會顯示 `500+ commits`。
- 右鍵選單的圖示用的是 `mods/workspace-chrome/git-branch.svg`，這個檔案屬於 shipped mod。
- 目前右鍵選單只有 cherry-pick 一個動作。

## 檢查

```sh
herdr-app check ~/.config/herdr-app/mods/git-tree
```
