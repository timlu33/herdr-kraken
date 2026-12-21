# ADR-0001：由平台 CLI 管理認證

已採納 · 回溯依據：`93d5d4d`，[providers/index.js](../../providers/index.js)。

## 背景與目標

公司與個人專案可能分屬不同平台、主機和帳號。Herdr 在本機顯示的工作區也可能位於另一台機器。使用者能在瀏覽器開啟專案，不代表執行 Git 的機器有權查詢或建立 PR／MR。

- **目標**：依選取的 remote，在儲存庫所在機器使用對應主機的登入狀態；把「沒有請求」和「無權查詢」分開。
- **非目標**：不在 Git Tree 收取、保存或撤銷個人存取權杖（PAT），也不接管 Git 本身的 SSH、HTTPS 推送認證。

## 方案取捨

| 方案 | 好處 | 採用與否的理由 |
|---|---|---|
| 模組收 PAT，直接呼叫 API | 不必安裝平台 CLI | 不採用。需另定安全儲存、帳號切換、撤銷和跨機器傳遞規則。 |
| 一律用顯示端的 CLI | 只裝一套工具 | 不採用。顯示端未必能連到內網主機，帳號也未必對應遠端工作區。 |
| 在 repo 所在機器執行 `gh`／`glab` | 沿用該環境的登入與網路 | 採用。代價是每台執行機器都要具備適用的 CLI 和授權。 |

## 決策與理由

[remote.js](../../providers/remote.js) 從 Git 設定取出 remote 名稱、主機和專案路徑，不把原始 URL 當作視窗參數。平台辨識與登入檢查分開：辨識自架站可讀 `glab` 設定；只有需要平台資料時才透過 CLI 查詢。以下是選單查詢未命中[快取](0002-provider-cache-strategy.md)時的分工。

```mermaid
flowchart TD
    R["已辨識的 remote"] --> W["開啟專案網頁：組合 HTTPS 連結"]
    R --> Q["查詢 PR／MR：指定 root、on 和主機"]
    Q --> A{"對應 CLI 的 auth status 成功？"}
    A -->|否| E["連線協助：安裝、登入或重試"]
    A -->|是| P["透過 gh api 或 glab api 讀取專案與請求"]
    P -->|失敗| E
    P -->|成功| M["依來源專案與分支顯示既有請求或建立入口"]
```

由 [providerClient](../../providers/index.js) 指定 `cwd`、`on` 與主機。一般傳 `--hostname`；`glab api` 遇到含連接埠的主機改用 `GITLAB_HOST`。開啟專案、分支或提交網頁本身不必先取得 API 授權。

## 影響與風險

[選單](../../providers/provider-menu.js)把未安裝、未登入、權限不足、限流及連線失敗導向協助，不展示原始 CLI 輸出，也不因查詢失敗就提供「查無請求」的結果。登入成功仍可能沒有建立權限；建立結果無法確認時先到平台查證，不自動重送。這套診斷只涵蓋平台 CLI，不能推論所有 Git 傳輸錯誤已遮蔽。

## 驗證與重評

- 在專案根目錄執行 `node --test tests/providers.test.mjs tests/create.test.mjs`。核對[查詢測試](../../tests/providers.test.mjs)能區分空結果、退出碼 127、401、403 與網路失敗；[建立測試](../../tests/create.test.mjs)涵蓋未確認寫入及不可信連結。
- 在尚未登入平台 CLI 的遠端測試工作區開啟分支選單，進入 **connection help…**，確認 **Retry** 旁顯示正確的機器與主機。依提示在該機器登入再重試；不應要求把權杖貼入 Git Tree。
- 若必要平台沒有可用 CLI，或執行環境禁止安裝，再比較替代方案。引入 PAT 前須先定義憑證保存、撤銷、隔離與遮蔽責任。見[憑證邊界](../safety/credential-handling.zh-TW.md)、[平台整合](../features/git-providers.zh-TW.md)。
