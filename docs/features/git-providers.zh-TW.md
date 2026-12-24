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
- 點本地分支，沿用 upstream 的 remote 與分支名。例如 `fix-local` 追蹤 `origin/fix`，查詢的是 `fix`，表單比較的是本地 `fix-local` 的版本。若有多個候選，先用 **Choose branch / remote…** 選定。

```mermaid
flowchart TD
    Config["Git 設定：remote URL、追蹤關係、平台覆寫"] --> Parse["解析主機與專案，排除不支援的格式"]
    Parse --> Host{"能辨識平台與專案？"}
    Host -->|否| Skip["不列出該 remote 的平台動作"]
    Host -->|是| Source["選定 remote 與來源分支，必要時讓使用者挑選"]
    Source -->|開啟網頁| Link["組成 HTTPS 連結，由本機開啟"]
    Source -->|查 PR 或 MR| Cache{"有共用索引或查詢進行中？"}
    Cache -->|有| Reuse["取結果或等待同一查詢"]
    Cache -->|無| Auth["在 repo 機器執行 gh 或 glab auth status"]
    Auth -->|通過| API["讀來源專案 ID、直屬上游及開啟中請求"]
    API -->|成功| Index["以來源專案 ID 過濾，再按分支索引"]
    Auth -->|失敗| Help["顯示連線協助，不當成空清單"]
    API -->|失敗| Help
    Reuse -->|成功| Menu["依分支顯示 View、Copy 或 Create"]
    Reuse -->|失敗| Help
    Index --> Menu
```

辨識與登入是兩步。`github.com`、`gitlab.com` 的平台固定；其他主機先看 `gitTree.<host>.provider`，未知才查 `glab config get user --host` 與主機名稱。這個查詢不驗證登入。SSH URL 的連線埠只用於 Git 傳輸，不當作平台 API 連線埠；HTTPS 的 `host:port` 則保留，`glab api` 改用 `GITLAB_HOST` 傳入。

主圖的[右鍵選單](../../menu.js)遇到唯一的分支候選會自動查詢；[Branches 選單](../../refs/actions.js)只先解析設定，點 **View / Create…** 才查詢。遠端追蹤 ref 依最長已辨識 remote 前綴拆分，候選依 `(remote, branch)` 去重。沒有 upstream 的本地分支以同名分支枚舉已辨識的 remote，只有一個候選就直接使用；這不等於授權推送。

## 選單快取不是送出依據

[index.js](../../providers/index.js) 透過 CLI 分頁讀取來源專案與 fork 直屬上游的開啟中請求。先核對來源專案 ID，再按來源分支索引，避免混入其他 fork 的同名分支。[選單](../../providers/provider-menu.js)區分三種結果：

| 查詢結果 | 可用操作 |
| --- | --- |
| 有 Open 或 Draft | 查看或複製連結；多筆依目標專案與分支選擇。 |
| 查詢成功但沒有開啟中的請求 | 顯示 Create。若尚無追蹤紀錄，可能顯示 Push & Create；是否需推送仍以實際遠端為準。 |
| CLI、登入、權限或連線錯誤 | 顯示連線協助與 Retry，不把失敗當成查無資料。 |

### 快取的共用範圍與失效

[cache.js](../../providers/cache.js) 的鍵是 `(機器, 工作樹根目錄, remote, 平台, 主機, 來源專案)`，**不含分支、目標或 CLI 帳號**。首次要分頁讀完整份清單（每頁 50 筆），換來同一來源各分支共用結果。查詢一開始就保存 Promise；成功後起算一小時，含空結果。最多 32 組，超過時移除最早放入的一組，讀取命中不延長期限。不寫入磁碟、不背景輪詢。

```mermaid
sequenceDiagram
    participant A as 選單 A
    participant B as 選單 B
    participant C as 共用快取
    participant P as 平台 CLI
    A->>C: 查詢 topic
    C->>P: 啟動查詢甲並保存 Promise
    B->>C: 同一來源查詢 release
    Note over B,C: 共用甲，不另查登入或分頁
    A->>C: 手動重新整理，移除甲
    A->>C: 重開選單查詢 topic
    C->>P: 啟動查詢乙
    P-->>C: 乙先成功
    C-->>A: 新選單取得乙的 topic
    P-->>C: 甲較晚完成
    C-->>B: 原等待者仍可取得甲的 release
    Note over C,P: 甲不能覆寫乙，舊失敗也不能清掉乙
```

失效只影響**之後**的讀取，不會中斷 CLI，也不會重畫已開的選單。需要最新狀態時，按工具列 **↻** 後重開選單。

| 事件 | 失效範圍 |
| --- | --- |
| [主圖手動刷新](../../views/toolbar.js)、[工具列推送](../../main.js)或[強制推送](../../remote/force.js)成功 | 同機器、同工作樹的全部 remote。 |
| [主圖重讀 refs](../../core/refresh.js) | 有前一次同機器、同工作樹資料時，依遠端追蹤 ref 的新增、刪除或 SHA 改變，移除符合 `remote/` 前綴的項目。只改本地 commit 不會因此重查平台。 |
| [分支管理](../../refs/actions.js)單支 fetch 或遠端刪除成功、[主圖右鍵](../../menu.js)刪除遠端分支成功、[表單](../../providers/submit.js)推送成功、查到重複、嘗試建立後 | 移除該工作樹的相關 remote；建立請求即使未取得成功回應也會失效。 |
| [委託 agent 建立](../../providers/provider-menu.js) | 成功送出並聚焦後先失效；下次查分支時若發現該 agent 已不在 `working`／`blocked` 或已消失，再次失效。這不是建立成功通知。 |
| 目前索引查詢失敗 | 不保留失敗；若為登入錯誤，連同一機器、平台與主機的其他專案一起失效。網頁變更或正常切換帳號沒有這個訊號。 |

### 連線失敗怎麼判讀？

平台 CLI 每次呼叫逾時設為 30 秒，不是整份分頁查詢共用 30 秒。缺少 CLI 時選單提供安裝指令或指南；未登入／401 先在 **repo 所在機器**對指定主機重新登入，403 檢查權限或限流，404 也可能是不可見的私有專案，429 等待限流解除後再 **Retry**。程式轉譯錯誤而不展示完整 CLI 輸出。平台 API 登入與 Git 傳輸是兩套檢查：能列出 PR 不保證 `ls-remote` 或 `push` 能通過。設計理由見 [ADR-0001](../adr/0001-use-provider-cli.md) 與 [ADR-0002](../adr/0002-provider-cache-strategy.md)。

## 從預覽到建立

1. **選目標。** [表單](../../providers/request.js)支援同一專案或 fork 的直屬上游；跨專案比較需有對應的 Git remote。相同分支名只允許跨專案使用。已存草稿保留原目標，專案身分或目標分支失效時要求另選；新草稿按[規則](../../providers/request-form.js)依序採用第一條有效的精確或前綴比對（如 `feature/* -> develop`）、`*`、上次選擇、平台預設分支。來源專案缺少平台預設分支時，才另外讀取本機的遠端 HEAD 作為候選。
2. **核對內容。** [prepare.js](../../providers/prepare.js) 用 `ls-remote` 取得實際版本，必要時只抓缺少的 commit，不更新追蹤分支或切換工作樹。**View changes** 比較 merge base 到來源 SHA，不含暫存與工作目錄。單一 commit 可帶入標題；範本取自目標 SHA。表單依機器、repo 與來源分支等資訊存於本機，版本變動會提示重看，建立成功才清除草稿。
3. **確認推送。** 本地落後、分歧或沒有可合併差異時停止。需要推送時須另行確認；送出前重讀來源、遠端及目標版本，檢查目的地只有一個且仍指向來源專案。只推送已檢視的 `SHA:refs/heads/分支`，不強制覆寫。
4. **避免重複。** [submit.js](../../providers/submit.js) 直接查核來源與目標專案、分支，不讀選單快取。推送後再查一次，因為伺服器規則可能已經建立請求。

下圖是按下送出後的順序，實線是呼叫，虛線是傳回的結果。推送確認、既有連結與部分成功的警告由 [request-view.js](../../providers/request-view.js) 顯示。

```mermaid
sequenceDiagram
    participant F as 表單 request.js
    participant S as 送出 submit.js
    participant G as Git 檢查 prepare.js
    participant P as 平台 API create.js
    opt 需要推送
        F->>F: 先要求確認，按 Cancel 就不送出
    end
    F->>S: 送出已檢視的快照與欄位
    break 同一來源分支正在送出
        S-->>F: 拒絕，不排隊
    end
    critical 持有送出鎖，成功或失敗都解鎖
        S->>P: 核對專案並查重
        opt 沒有重複且需要推送
            S->>G: 重驗後推送已檢視的 SHA
            S->>P: 推送後再查重
        end
        alt 已有相同來源與目標的請求
            S-->>F: 傳回既有連結，保留草稿
        else 沒有重複
            S->>G: 核對遠端仍是已檢視的版本
            S->>P: 建立請求，只 POST 一次
            opt GitHub
                P->>P: 逐項補欄位，失敗只附警告
            end
            S-->>F: 傳回新連結，清除草稿
        end
    option 檢查、推送或建立失敗
        S-->>F: 顯示錯誤，保留草稿，不回復已推送的分支
    option 途中關窗
        Note over G,P: 下一次推送或建立前停止，草稿保留<br/>已送出的不會撤回
    end
```

[create.js](../../providers/create.js) 在 GitLab 的來源專案建立 MR，依目標政策設定 Squash 等欄位；GitHub 則在目標專案先建立 PR，再補負責人、標籤、里程碑與審查者。**推送、建立與補欄位不是單一交易。** 若 PR 已建立但欄位未確認，請從連結補齊，不要重建；若送出中斷，先查遠端分支與平台結果，再按 **Refresh** 重新比較後重試。

送出鎖與查詢快取用途不同。鎖以 `(平台, 主機, 來源專案, 來源分支)` 為鍵，同一執行環境從不同 checkout、不同目標送出也共用，但無法阻擋其他程序同時送出。建立前會再核對專案 ID、fork 關係與表單是否仍有效，但平台依分支名建立，不能保證最後檢查後 ref 不再移動。遇到 **409** 或連線中斷，先確認平台上是否已有相同來源與目標，再決定是否重送。

## 如何驗證

在專案根目錄執行以下案例，不必在真實平台建立請求：

```sh
node --test tests/providers.test.mjs tests/request-form.test.mjs tests/prepare.test.mjs tests/create.test.mjs
```

- [providers.test.mjs](../../tests/providers.test.mjs)：別名、同名 fork、空結果與錯誤、快取失效時仍在執行的查詢。
- [request-form.test.mjs](../../tests/request-form.test.mjs)、[prepare.test.mjs](../../tests/prepare.test.mjs)：目標規則、缺少物件、分支移動、推送改向及推送後再次查重。
- [create.test.mjs](../../tests/create.test.mjs)：分頁查重、跨專案建立與 GitHub 部分成功。

實機可用有讀取權的測試專案，挑一支有開啟中請求的分支和一支沒有的分支。先核對 **View／Copy** 的目標與 **Create** 的來源，再按 **↻** 重開；不必送出。若只看到 **connection help**，確認顯示的機器與主機，不要以「沒看到請求」推斷可以建立。
