# 憑證處理與敏感資料邊界

**Git Tree 不要求輸入或自行保存個人存取權杖（PAT）。** Git 傳輸與 GitHub／GitLab API 是不同的授權路徑。Push 成功不代表能建立 MR／PR；瀏覽器已登入，也不代表 repo 所在機器的 CLI 已登入。

## 誰負責認證

| 動作 | 執行位置與認證來源 | 失敗時先檢查 |
|---|---|---|
| Fetch、Pull、Push、`ls-remote` | 在 `{ cwd: root, on }` 指定的機器，由 Git 使用該機器的 SSH 或 HTTPS 憑證設定。 | 機器、remote、專案路徑、Git 存取權及分支保護。不要把密碼或權杖加進 URL。 |
| 查詢或建立 MR／PR | [providers/index.js](../../providers/index.js) 在同一台機器執行 GitHub `gh` 或 GitLab `glab`，沿用該 CLI 的登入狀態。 | 在 repo 所在機器對正確的主機登入。缺少 CLI 時，[選單](../../providers/provider-menu.js) 提供安裝指引或可複製的命令，不代替使用者安裝或登入。 |
| 開啟網頁、複製網址 | 由本機 Herdr 的 `open_url`／`write_to_clipboard` 處理。可直接組成的專案、分支、commit 和 tag 網址不需要 CLI 登入。 | 確認本機瀏覽器帳號和目標主機。剪貼簿中的私有專案名稱或網址仍可能敏感。 |

使用公開服務時，依實際平台在 repo 所在機器執行 `gh auth login --hostname github.com` 或 `glab auth login --hostname gitlab.com`。自架服務請換成自己的主機。`git config --local gitTree.code.example.com.provider gitlab` 只指定服務類型，不授權也不保存登入資料。這種分工避免 mod 自行管理權杖的儲存、更新及撤銷，代價是該機器必須有正確的 CLI、帳號與權限。

## 分支選單何時會用到帳號

下圖是[圖上選單](../../providers/provider-menu.js)查詢既有請求的路徑。瀏覽器和 Git 傳輸有各自的認證來源，不經過這份查詢快取。

```mermaid
flowchart TD
    R["解析 remote，得到主機、專案與分支候選"] --> B{"有明確的分支目標？"}
    B -->|多個| S["先選分支與 remote"] --> C
    B -->|一個| C{"有可用的請求快取？"}
    B -->|沒有分支| W["可辨識專案時可組網頁連結，不查分支請求"]
    C -->|有| I["依來源分支查索引"]
    C -->|無| A["在 repo 所在機器執行 gh 或 glab auth status"]
    A -->|通過| Q["查來源專案及開啟中的請求"]
    A -->|失敗| E["connection help：排除原因後 Retry"]
    Q -->|失敗| E
    Q -->|成功| I
    I -->|有符合項目| V["View 或 Copy URL"]
    I -->|沒有符合項目| F["提供建立表單，送出前另行查重"]
```

**操作原則：只在信任的機器和主機上使用已授權的帳號。** 程式會解析 remote 和指定 CLI 主機，但不會替使用者判斷這個主機是否值得信任，也不要求每次連線前再確認。開啟有單一分支目標的右鍵選單，就可能觸發網路查詢；點選「建立」才開始連線的假設不成立。若不確定目前帳號，先在該機器私下確認，不要將登入輸出貼進問題回報。

## 從 remote 到 API

1. **辨識主機不等於登入。** [providers/remote.js](../../providers/remote.js) 讀取指定 Git 設定，解析 HTTPS、SSH 或 scp 形式的 remote。使用者資訊、查詢字串和片段不放進解析結果；留下 remote 名稱、主機與專案路徑。SSH 連接埠不當成網頁連接埠，HTTPS 可保留連接埠。未知主機可透過 `glab config get user --host` 讀本機設定輔助判斷，這一步不執行 `auth status`。
2. **查詢可能連線。** 圖上[右鍵選單](../../menu.js) 只有一個明確分支目標時會查詢開啟中的請求；多個候選先選目標，不逐一試用所有帳號。[Branch Manager](../../refs/actions.js) 則等選擇 View / Create 才查詢。CLI 通常透過 `--hostname` 指定主機；`glab api` 遇到 `host:port` 時改在該次命令設定 `GITLAB_HOST`。
3. **請求本文是資料。** Herdr `exec` 沒有 stdin 選項，程式先把 JSON 作為獨立的位置參數，再由固定的 `printf` 管線交給 `api --input -`。這可保留 Markdown 中的 `@`、引號與佔位符，不讓 CLI 當成檔案或欄位語法。但本文仍經過程序參數，不應放入任何秘密。
4. **回傳連結要核對。** [查詢清單](../../providers/index.js) 核對來源專案 ID、分支及回傳連結的 HTTPS 主機，排除空白與反斜線。[查重與建立](../../providers/create.js) 還要求正整數編號及符合目標專案、平台和編號的完整網址。收到非預期網址時，不把原網址附在錯誤中，也不自動重送建立請求。

## 哪些錯誤可以顯示

**停用互動提示與隱藏憑證是兩件事。** `GIT_TERMINAL_PROMPT=0` 只處理 Git 的終端機提示。遠端 URL、CLI 帳號資訊或命令參數也可能出現在 stdout、stderr 或 `exec` 拋出的例外中。新增遠端操作時，應把這些資料轉成可行動的錯誤類別，不直接交給通知、剪貼簿或共用狀態。

| 現行路徑 | 處理方式與限制 |
|---|---|
| [Provider CLI](../../providers/index.js) | 關閉 GitHub 提示與更新通知等。CLI 失敗時只用輸出判斷未安裝、需登入、禁止存取、找不到專案、流量限制、衝突或欄位錯誤；逾時及傳輸例外改為固定訊息。查詢失敗不當作「目前沒有請求」。 |
| [MR／PR 的 Git 準備](../../providers/prepare.js) | 設 `GIT_ASKPASS=false`、`SSH_ASKPASS=false`、`credential.interactive=false` 等，Git 失敗與傳輸例外都換成操作專用訊息。推送限單一、符合來源主機與專案的目的地，不要求 SSH 和 HTTPS 的字串完全相同。 |
| [Force push](../../remote/force-git.js)、[Tag 操作](../../refs/tag-git.js) | 在 repo 所在機器處理端點 URL 與 Git 診斷，回傳端點指紋及必要欄位。強推、推送或刪除遠端 tag 要求唯一且相同的 fetch／push URL。指紋用來辨認目的地是否改變，不是登入權杖。 |
| [Branch Manager](../../refs/action-git.js) 的遠端分支 Fetch 與刪除 | Git 輸出與 `exec` 例外都換成固定訊息，不附遠端 URL。刪除前要求唯一且相同的 fetch／push URL；刪除失敗一律視為結果不明，提示先 Fetch 再查看分支。**同檔的本機操作不在此列**：Merge、Rebase、切換與刪除本機分支等失敗時，仍可能顯示 Git 原始輸出的前幾行或例外。 |
| [一般工具列](../../main.js)、[圖上選單](../../menu.js)、[一般 Git 讀取](../../git/client.js) | **沒有全域遮罩。** 工具列和一般選單仍可能顯示 Git 的部分原始輸出或例外；`gitRead` 也可傳回 stderr。截取幾行不等於去除敏感資料。不能把 Provider 的錯誤保護推廣到這些入口。 |

另外，[圖表刷新](../../core/refresh.js)、[Tag Manager](../../refs/tags.js) 與 [Branch Manager 的分支選單](../../refs/actions.js) 都以 `PROVIDER_CONFIG` 讀取含 remote URL 的 Git 設定，再交給 JavaScript 解析；MR／PR 準備也會讀取 `remote get-url`。**不保留原始 URL 在選單狀態，不代表原始 URL 從未穿過 `exec`**。排查問題時只分享操作、錯誤類別和已去識別的目標，不直接貼完整設定、登入輸出或終端機截圖。哪些呼叫端共用讀取介面、哪些自行執行，見 [Git 讀取介面](../architecture/git-client.zh-TW.md#誰走共用介面誰自己執行)。

## 失敗時先分辨讀取與寫入

| 畫面或現象 | 如何處理 | 何時可以重試 |
|---|---|---|
| Push 能用，分支選單卻出現 `connection help…` | 在 **Retry** 旁核對機器與主機。CLI 缺少時依安裝指引處理；若提示登入失效，在該機器對該主機重新登入。 | 選單的 **Retry** 重做查詢，不會建立請求。若換過帳號，先重新整理各受影響工作樹的工具列，再重開選單。 |
| API 回覆 `403`、`404` 或 `429` | `403` 可能是權限或流量限制，`404` 可能是專案不存在或帳號無權讀取。核對來源 fork、目標專案與帳號；限流時等待額度恢復。 | 查詢成功前不能判定「沒有請求」。不要為了排除權限問題，把權杖改寫進 remote。 |
| 表單可查詢，卻顯示 `Cannot read remote branches` | 這一步是 [Git 的 `ls-remote`](../../providers/prepare.js)，不是 CLI 登入。核對該機器的 Git SSH／HTTPS 設定與網路；跨 fork 還需要能讀取目標專案的 remote。 | 能分別讀取來源與目標後，重新比較。讀取成功仍不保證具備推送權限。 |
| Push 結果不明，或 API 建立時逾時、回傳非預期連結、發生 `409` | 不要跟著可疑連結走。從可信任的平台首頁進入專案，核對來源分支 OID，再以**來源專案與分支、目標專案與分支**找既有請求，包含 Draft。 | 若請求已存在就沿用；若只完成推送，重新比較已發布版本。確認沒有既有請求後才重新送出；仍無法查證就先停。 |
| `PR created. Check … on GitHub` | [GitHub 的補寫步驟](../../providers/create.js)沒有確認所有負責人、標籤、里程碑或審查者設定。 | PR 已建立，直接在該 PR 核對並補正欄位，不重送建立請求。 |

**若疑似已曝露憑證**：停止分享含有原始輸出的通知、終端機紀錄與截圖，依組織流程在發行端撤銷或輪替，再從 remote、草稿與已分享的資料中移除敏感值。只清掉快取或修改 URL 不會撤銷憑證。這是人工處置建議，Git Tree 不會自動掃描、撤銷或清除外部副本。

## 快取、草稿與 Agent

- [請求快取](../../providers/cache.js) 只在記憶體中保留最多 32 筆索引，依機器、工作樹、remote、平台、主機與專案區隔，**不含登入帳號**。成功含空結果快取一小時，查詢失敗不保留；登入錯誤會清掉同機器、同平台、同主機的相關項目。換帳號後按[工具列重新整理](../../views/toolbar.js)，再開分支選單。寫入前[另行查重及核對版本](../../providers/submit.js)，不以舊快取授權。
- [MR／PR 草稿](../../providers/request.js) 以 JSON 存在 mod 的 `localStorage`，包含標題、說明、目標、選項和版本等，按機器、路徑及來源分支資訊分開。關閉視窗不等於清除；表單收到新建成功結果才移除。GitHub 若只有成員或標籤設定失敗，請到已建立的 PR 補正，不要重建。
- [Commit 草稿](../../staging/work.js) 使用 Herdr 共用狀態，依機器、工作樹與分支或 detached HEAD 分開。[搜尋紀錄](../../search/library.js) 最多保留 20 筆成功查詢，含 `code:` 或 `diff:` 的查詢不自動記錄，但手動儲存仍保留查詢文字。這些儲存區都不是憑證保管庫。
- [AI 草稿](../../ai/ai-draft.js) 透過 `hc send` 把提示送到選定 Agent，回傳結果經 repo 所在機器的暫存目錄讀取。[MR／PR 提示](../../ai/ai-request.js) 包含專案、分支、固定提交及目前描述或範本；[Release Notes 提示](../../ai/ai-release.js) 包含兩個 tag 名稱與固定提交。提示中的唯讀限制不是作業系統權限隔離；[委託 Agent 提交](../../ai/ai-commit.js) 或[直接建立請求](../../menu.js) 更是不同操作，後者會要求必要時先 Push。[Blame 的說明請求](../../history/blame.js) 和[版本比較的 Review](../../compare/compare.js) 也經 `hc send` 直接送出，內容是 repo 路徑與要檢視的版本（Blame 另含檔案路徑與行號），由 Agent 自行讀取程式碼；這兩者不建立暫存結果檔，也沒有取消流程。預設選擇 Agent 時，同機器上取得焦點的 Agent 可能優先於工作目錄位於 repo 內的 Agent；只有 Release Notes 以 `requireRepo: true` 要求取得焦點的 Agent 也必須位於 repo 內。送出前要確認接收者與內容。

AI 草稿輪詢在 10 分鐘後判定逾時，超過 64 KiB 的結果會被拒絕。完成、逾時或取消時程式會嘗試清理暫存目錄，**刪掉結果檔不代表 Agent 已停止，也不會收回已送出的提示**。若取消時提示 `still working` 或無法確認中斷，先查原 Agent 的工作狀態，必要時再次取消；若清理失敗，只查該次工作在 repo 所在機器建立的目錄，不要批次清除其他工作的暫存檔。

## 回歸測試入口

在專案根目錄用 Node.js 22.15 以上（全套測試的共同下限）、`sh` 與 Git 執行下列案例（`tests/providers.test.mjs` 以 `git config` 解析測試設定），不必設定真實帳號、網路或權杖：

```sh
node --test tests/providers.test.mjs tests/create.test.mjs
```

第一組應區分空清單、未安裝、登入失效與權限錯誤，並在登入錯誤時清掉同一主機的相關快取。第二組用替代的 CLI 回應模擬逾時及含假憑證的網址；預期只送一次建立請求，錯誤提示先查平台且不含假憑證。這些結果只涵蓋指定路徑，不代表一般 Git 通知也有遮罩。

[providers](../../tests/providers.test.mjs) 涵蓋 remote 解析、機器隔離、登入失效與快取；[prepare](../../tests/prepare.test.mjs) 涵蓋推送改向；[create](../../tests/create.test.mjs) 涵蓋 JSON 原文、非預期網址、錯誤不回顯及不重送；[force-git](../../tests/force-git.test.mjs) 和 [tag-git](../../tests/tag-git.test.mjs) 檢查端點不外洩；[branch-actions](../../tests/branch-actions.test.mjs) 檢查遠端分支 Fetch 與刪除斷線時不回顯網址；[search-library](../../tests/search-library.test.mjs) 檢查敏感查詢不自動記錄。這些測試不保證外部 CLI、Agent 或作業系統如何保存資料。

相關變更：`93d5d4d`（查詢開啟中的請求）、`4f130fb`（建立 MR／PR）、`4c35e09`（強推保護）、`ac22dc3`（分支管理遠端操作）、`f95fe9c`（遠端 Tag 操作）、`442ba57`（AI 版本說明）、`8fe1d43`（搜尋紀錄隱私邊界）。
