# GitHub／GitLab：從分支查詢與建立 PR／MR

Git Tree 以**目前選取的來源分支**為入口。要看既有請求，從選單開啟網頁或複製連結；要自己確認差異、推送版本與目標，選 **Create Pull Request…**／**Create Merge Request…**。表單不需要 AI。右鍵的 **Ask … to create** 則是[直接委託 agent](ai-integration.zh-TW.md)，不經下述表單檢查。

## 範圍與取捨

- **Phase 2：暫停。** 使用者已有獨立的 MR Review Center，Git Tree 不再重做審查中心。從分支找到請求、開啟網頁與建立請求仍可使用；選單不是跨專案待審清單。
- **Phase 4：延後 PAT 整合。** Git Tree 不提供輸入或保存個人存取權杖（PAT）的介面。沿用 `gh`／`glab` 的登入狀態，代價是查詢與建立都需要在 **repo 所在機器**安裝並登入 CLI；只開啟 repo、commit、分支或標籤網頁則不需要。

## 如何辨認來源

[remote.js](../../providers/remote.js) 從 Git 設定解析 HTTPS、SSH 與 SCP 形式的 URL，僅傳遞 remote 名稱、主機與專案路徑，不把含帳密的原始 URL 帶入視窗。GitHub 限 `owner/repo`，GitLab 可含多層子群組。自架站台會參考本機 `glab` 設定與主機名稱；辨識失敗時，可在 repo 所在機器執行：

```sh
git config --local gitTree.code.example.com.provider gitlab
glab auth login --hostname code.example.com
```

將主機換成實際名稱；GitHub 則用 `github` 與 `gh`。按 **↻** 後重開選單。遠端工作區的 CLI 在遠端執行，網頁與剪貼簿在本機使用。

- 點遠端追蹤分支，使用該 remote 上的分支，不借用同名本地分支。
- 點本地分支，沿用 upstream 的 remote 與分支名。例如 `fix-local` 追蹤 `origin/fix`，查詢的是 `fix`，表單比較的是本地 `fix-local` 的版本。沒有 upstream 時不猜推送目的地；多個候選先用 **Choose branch / remote…** 選定。

## 選單快取不是送出依據

[index.js](../../providers/index.js) 透過 CLI 分頁讀取來源專案與 fork 直屬上游的開啟中請求。先核對來源專案 ID，再按來源分支索引，避免混入其他 fork 的同名分支。[選單](../../providers/provider-menu.js)區分三種結果：

| 查詢結果 | 可用操作 |
| --- | --- |
| 有 Open 或 Draft | 查看或複製連結；多筆依目標專案與分支選擇。 |
| 查詢成功但沒有開啟中的請求 | 顯示 Create。若尚無追蹤紀錄，可能顯示 Push & Create；是否需推送仍以實際遠端為準。 |
| CLI、登入、權限或連線錯誤 | 顯示連線協助與 Retry，不把失敗當成查無資料。 |

[cache.js](../../providers/cache.js) 依機器、repo 路徑、remote、平台、主機與專案共用查詢。並行查詢共用同一工作，成功後含空結果保留一小時，記憶體最多 32 筆，不背景輪詢。失敗不快取；推送成功、遠端追蹤分支變動或手動重新整理會使相關快取失效。網頁上的狀態改變或切換 CLI 帳號不一定會移動 Git ref，這時請按 **↻**。

## 從預覽到建立

1. **選目標。** [表單](../../providers/request.js)支援同一專案或 fork 的直屬上游；跨專案比較需有對應的 Git remote。相同分支名只允許跨專案使用。已存草稿保留原目標；新草稿按[規則](../../providers/request-form.js)依序採用第一條有效的精確或前綴比對（如 `feature/* -> develop`）、`*`、上次選擇、平台預設分支、可用的遠端 HEAD。
2. **核對內容。** [prepare.js](../../providers/prepare.js) 用 `ls-remote` 取得實際版本，必要時只抓缺少的 commit，不更新追蹤分支或切換工作樹。**View changes** 比較 merge base 到來源 SHA，不含暫存與工作目錄。單一 commit 可帶入標題；範本取自目標 SHA。表單依機器、repo 與來源分支等資訊存於本機，版本變動會提示重看，建立成功才清除草稿。
3. **確認推送。** 本地落後、分歧或沒有可合併差異時停止。需要推送時須另行確認；送出前重讀來源、遠端及目標版本，檢查目的地只有一個且仍指向來源專案。只推送已檢視的 `SHA:refs/heads/分支`，不強制覆寫。
4. **避免重複。** [submit.js](../../providers/submit.js) 阻擋同一來源分支並行送出，直接查核來源與目標專案、分支，不讀選單快取。推送後再查一次，因為伺服器規則可能已經建立請求。若已有請求就回傳連結，否則確認遠端已是檢視過的版本再建立。

[create.js](../../providers/create.js) 在 GitLab 的來源專案建立 MR，依目標政策設定 Squash 等欄位；GitHub 則在目標專案先建立 PR，再補負責人、標籤、里程碑與審查者。**推送、建立與補欄位不是單一交易。** 若 PR 已建立但欄位未確認，請從連結補齊，不要重建；若送出中斷，先查遠端分支與平台結果再重試。

## 回歸測試入口

- [providers.test.mjs](../../tests/providers.test.mjs)：別名、同名 fork、空結果與錯誤、快取失效時仍在執行的查詢。
- [request-form.test.mjs](../../tests/request-form.test.mjs)、[prepare.test.mjs](../../tests/prepare.test.mjs)：目標規則、缺少物件、分支移動、推送改向及推送後再次查重。
- [create.test.mjs](../../tests/create.test.mjs)：分頁查重、跨專案建立與 GitHub 部分成功。
