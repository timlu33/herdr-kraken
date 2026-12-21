# 憑證處理與敏感資料邊界

**Git Tree 不要求輸入或自行保存個人存取權杖（PAT）。** Git 傳輸與 GitHub／GitLab API 是不同的授權路徑。Push 成功不代表能建立 MR／PR；瀏覽器已登入，也不代表 repo 所在機器的 CLI 已登入。

## 誰負責認證

| 動作 | 執行位置與認證來源 | 失敗時先檢查 |
|---|---|---|
| Fetch、Pull、Push、`ls-remote` | 在 `{ cwd: root, on }` 指定的機器，由 Git 使用該機器的 SSH 或 HTTPS 憑證設定。 | 機器、remote、專案路徑、Git 存取權及分支保護。不要把密碼或權杖加進 URL。 |
| 查詢或建立 MR／PR | [providers/index.js](../../providers/index.js) 在同一台機器執行 GitHub `gh` 或 GitLab `glab`，沿用該 CLI 的登入狀態。 | 在 repo 所在機器對正確的主機登入。缺少 CLI 時，[選單](../../providers/provider-menu.js) 提供安裝指引或可複製的命令，不代替使用者安裝或登入。 |
| 開啟網頁、複製網址 | 由本機 Herdr 的 `open_url`／`write_to_clipboard` 處理。可直接組成的專案、分支、commit 和 tag 網址不需要 CLI 登入。 | 確認本機瀏覽器帳號和目標主機。剪貼簿中的私有專案名稱或網址仍可能敏感。 |

使用公開服務時，依實際平台在 repo 所在機器執行 `gh auth login --hostname github.com` 或 `glab auth login --hostname gitlab.com`。自架服務請換成自己的主機。`git config --local gitTree.code.example.com.provider gitlab` 只指定服務類型，不授權也不保存登入資料。這種分工避免 mod 自行管理權杖的儲存、更新及撤銷，代價是該機器必須有正確的 CLI、帳號與權限。

## 從 remote 到 API

1. **辨識主機不等於登入。** [providers/remote.js](../../providers/remote.js) 讀取指定 Git 設定，解析 HTTPS、SSH 或 scp 形式的 remote。使用者資訊、查詢字串和片段不放進解析結果；留下 remote 名稱、主機與專案路徑。SSH 連接埠不當成網頁連接埠，HTTPS 可保留連接埠。未知主機可透過 `glab config get user --host` 讀本機設定輔助判斷，這一步不執行 `auth status`。
2. **查詢可能連線。** 圖上[右鍵選單](../../menu.js) 只有一個明確分支目標時會查詢開啟中的請求；多個候選先選目標，不逐一試用所有帳號。[Branch Manager](../../refs/actions.js) 則等選擇 View / Create 才查詢。CLI 通常透過 `--hostname` 指定主機；`glab api` 遇到 `host:port` 時改在該次命令設定 `GITLAB_HOST`。
3. **請求本文是資料。** Herdr `exec` 沒有 stdin 選項，程式先把 JSON 作為獨立的位置參數，再由固定的 `printf` 管線交給 `api --input -`。這可保留 Markdown 中的 `@`、引號與佔位符，不讓 CLI 當成檔案或欄位語法。但本文仍經過程序參數，不應放入任何秘密。
4. **回傳連結要核對。** [查詢清單](../../providers/index.js) 核對來源專案 ID、分支及回傳連結的 HTTPS 主機，排除空白與反斜線。[查重與建立](../../providers/create.js) 還要求正整數編號及符合目標專案、平台和編號的完整網址。收到非預期網址時，不把原網址附在錯誤中，也不自動重送建立請求。

## 哪些錯誤可以顯示

**停用互動提示與隱藏憑證是兩件事。** `GIT_TERMINAL_PROMPT=0` 只處理 Git 的終端機提示。遠端 URL、CLI 帳號資訊或命令參數也可能出現在 stdout、stderr 或 `exec` 拋出的例外中。新增遠端操作時，應把這些資料轉成可行動的錯誤類別，不直接交給通知、剪貼簿或共用狀態。

| 現行路徑（`8fe1d43`） | 處理方式與限制 |
|---|---|
| [Provider CLI](../../providers/index.js) | 關閉 GitHub 提示與更新通知等。CLI 失敗時只用輸出判斷未安裝、需登入、禁止存取、找不到專案、流量限制、衝突或欄位錯誤；逾時及傳輸例外改為固定訊息。查詢失敗不當作「目前沒有請求」。 |
| [MR／PR 的 Git 準備](../../providers/prepare.js) | 設 `GIT_ASKPASS=false`、`SSH_ASKPASS=false`、`credential.interactive=false` 等，Git 失敗與傳輸例外都換成操作專用訊息。推送限單一、符合來源主機與專案的目的地，不要求 SSH 和 HTTPS 的字串完全相同。 |
| [Force push](../../remote/force-git.js)、[Tag 操作](../../refs/tag-git.js) | 在 repo 所在機器處理端點 URL 與 Git 診斷，回傳端點指紋及必要欄位。強推、推送或刪除遠端 tag 要求唯一且相同的 fetch／push URL。指紋用來辨認目的地是否改變，不是登入權杖。 |
| [一般工具列](../../main.js)、[圖上選單](../../menu.js)、[一般 Git 讀取](../../git/client.js) | **沒有全域遮罩。** 工具列和一般選單仍可能顯示 Git 的部分原始輸出或例外；`gitRead` 也可傳回 stderr。截取幾行不等於去除敏感資料。不能把 Provider 的錯誤保護推廣到這些入口。 |

另外，[圖表刷新](../../core/refresh.js) 會將 Git 設定輸出交給 JavaScript 解析，MR／PR 準備也會讀取 `remote get-url`。**不保留原始 URL 在選單狀態，不代表原始 URL 從未穿過 `exec`**。排查問題時只分享操作、錯誤類別和已去識別的目標，不直接貼完整設定、登入輸出或終端機截圖。

## 快取、草稿與 Agent

- [請求快取](../../providers/cache.js) 只在記憶體中保留最多 32 筆索引，依機器、工作樹、remote、平台、主機與專案區隔，**不含登入帳號**。成功含空結果快取一小時，查詢失敗不保留；登入錯誤會清掉同機器、同平台、同主機的相關項目。換帳號後按[工具列重新整理](../../views/toolbar.js)，再開分支選單。寫入前[另行查重及核對版本](../../providers/submit.js)，不以舊快取授權。
- [MR／PR 草稿](../../providers/request.js) 以 JSON 存在 mod 的 `localStorage`，包含標題、說明、目標、選項和版本等，按機器、路徑及來源分支資訊分開。關閉視窗不等於清除；表單收到新建成功結果才移除。GitHub 若只有成員或標籤設定失敗，請到已建立的 PR 補正，不要重建。
- [Commit 草稿](../../staging/work.js) 使用 Herdr 共用狀態，依機器、工作樹與分支或 detached HEAD 分開。[搜尋紀錄](../../search/library.js) 最多保留 20 筆成功查詢，含 `code:` 或 `diff:` 的查詢不自動記錄，但手動儲存仍保留查詢文字。這些儲存區都不是憑證保管庫。
- [AI 草稿](../../ai/ai-draft.js) 透過 `hc send` 把提示送到選定 Agent，回傳結果經 repo 所在機器的暫存目錄讀取，完成或取消時清理。[MR／PR 提示](../../ai/ai-request.js) 包含專案、分支、固定提交及目前描述或範本。提示中的唯讀限制不是作業系統權限隔離；[委託 Agent 提交](../../ai/ai-commit.js) 或[直接建立請求](../../menu.js) 更是不同操作，後者會要求必要時先 Push。送出前確認接收者與內容。

## 回歸測試入口

[providers](../../tests/providers.test.mjs) 涵蓋 remote 解析、機器隔離、登入失效與快取；[prepare](../../tests/prepare.test.mjs) 涵蓋推送改向；[create](../../tests/create.test.mjs) 涵蓋 JSON 原文、非預期網址、錯誤不回顯及不重送；[force-git](../../tests/force-git.test.mjs) 和 [tag-git](../../tests/tag-git.test.mjs) 檢查端點不外洩；[search-library](../../tests/search-library.test.mjs) 檢查敏感查詢不自動記錄。這些測試不保證外部 CLI、Agent 或作業系統如何保存資料。

相關變更：`93d5d4d`（查詢開啟中的請求）、`4f130fb`（建立 MR／PR）、`4c35e09`（強推保護）、`f95fe9c`（遠端 Tag 操作）。
