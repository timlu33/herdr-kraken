# 執行環境研究：平台 CLI 與 Herdr GPUI

調查基準：Git Tree `ed9996d`，2026-12-21。下文分開記錄官方契約、程式實作與可重現的觀察。CLI 調查只讀取版本及內建說明，未使用帳號連線；Herdr 調查比對公開型別與原始碼，未實測視窗。驗證步驟不是通過紀錄。

## 調查一：gh／glab 能代替 Git Tree 管理認證嗎？

**可以委託認證，不能委託目標判斷。** Git remote 指向哪個專案、在哪台機器執行 CLI、這次要操作哪個 fork 與分支，是三個不同的問題。例如本機 `gh` 已登入，不能證明遠端工作區的 `gh` 能讀取同一個專案。反過來，能讀取 PR 也不能證明能用 Git 推送。

### 官方契約與實作差異

| 問題 | 官方依據 | Git Tree 的處理 |
| --- | --- | --- |
| 如何指定站台？ | [gh auth status](https://cli.github.com/manual/gh_auth_status) 與 [glab auth status](https://docs.gitlab.com/cli/auth/status/) 均可指定 `--hostname`。`gh` 預設檢查該站台的所有已知帳號，任一登入有問題都可能非零退出。 | [providerClient](../../providers/index.js) 於 `{ cwd: root, on }` 執行，一次呼叫限時 30 秒，先看 `auth status` 的退出碼，不解析帳號清單。這不是整批查詢的時限；同站多帳號時，失敗不一定代表目前帳號失效。 |
| 如何傳送資料？ | [gh api](https://cli.github.com/manual/gh_api) 與 [glab api](https://docs.gitlab.com/cli/api/) 都能用 `--input -` 讀取 stdin；`--field` 會解讀型別、佔位符或 `@檔案`。 | [Herdr 的 exec 型別](https://github.com/herdrdev/herdr-app/blob/11ca88ff7f968cf7bb6503b9707893ebb7b53bef/api/herdr.d.ts#L4-L14) 沒有 stdin 參數。[run](../../providers/index.js) 將 JSON 當成 `sh` 的位置參數，固定腳本以 `printf` 送入 CLI，指定 method 和 JSON header。內容不是 shell 程式碼，但仍經過程序參數；需要 `env`，寫入另需 `sh`。不可用這條路徑傳遞憑證。 |
| 如何識別請求？ | [GitHub Pull requests API](https://docs.github.com/en/rest/pulls/pulls) 使用 `open`、`head` 與 `base`；[GitLab Merge requests API](https://docs.gitlab.com/api/merge_requests/) 使用 `opened`、來源及目標分支，專案可用 URL 編碼後的完整路徑。 | [查詢](../../providers/index.js) 讀來源專案與可辨識的直屬父專案，逐頁核對來源專案 ID，再依來源分支建索引。GitLab 的 `group/sub/repo` 編成一段 `group%2Fsub%2Frepo`；GitHub 保留 `owner/repo` 分隔。其他 fork 的同名分支不算命中。 |
| 如何建立？ | GitHub 的負責人、標籤、里程碑走 [Issues API](https://docs.github.com/en/rest/pulls/pulls#about-pull-requests)；GitLab [建立 MR](https://docs.gitlab.com/api/merge_requests/#create-a-merge-request) 可指定 `target_project_id`。 | [createRequest](../../providers/create.js) 在 GitLab 來源專案建立 MR；GitHub 則在目標專案建立 PR，再分項補資料與審查者。補寫失敗或結果未確認只產生警告，不能重建 PR。 |

**站台偵測不是登入驗證。** [主圖刷新](../../core/refresh.js)讀取 `remote.*.url`、分支追蹤及 `gitTree.<host>.provider`。[remote.js](../../providers/remote.js) 解析 HTTPS、SSH、SCP 形式，移除 URL 的使用者資訊；SSH 連接埠不當成 HTTPS 連接埠。未知站台可查 [glab config get](https://docs.gitlab.com/cli/config/get/) 的 `user --host` 設定或依主機名稱推斷，並不在主圖輪詢 `auth status`。HTTPS 保留的 `host:port` 在 `glab api` 路徑改用 `GITLAB_HOST`，`auth status` 仍用 `--hostname`。這是本專案的相容處理，不代表每版 CLI 都拒絕帶埠的旗標。

### 快照能回答什麼？

```mermaid
flowchart TD
    M["分支選單確定單一目標"] --> K{"有有效快照或進行中的查詢？"}
    K -->|有| I["共用分支索引或等候結果"]
    K -->|無| Q["在 repo 所在機器驗證登入並分頁查詢"]
    Q -->|成功| I
    Q -->|失敗| H["連線協助與 Retry，不顯示建立入口"]
    I -->|命中| V["查看或複製請求連結"]
    I -->|未命中| C["提供建立表單"]
    C -->|使用者送出| D["略過快照，直接查核來源與目標"]
    D -->|已有請求| E["回傳既有連結"]
    D -->|沒有且須推送| P["確認後推送已預覽的 SHA，再查重"]
    P -->|已有請求| E
    P -->|仍無請求| R["核對已發布版本與專案，再建立"]
    D -->|沒有且無須推送| R
```

- [選單](../../menu.js)只有一個帶分支的目標時自動查詢；多個候選由[使用者選定](../../providers/provider-menu.js)。網站連結可直接組合。查詢每頁 50 筆，直到不足 50 筆；剛好滿頁會多查一頁。這避免依賴兩套 CLI 不同的 `--paginate` 輸出格式，代價是大型專案首次查詢需多次往返。分頁期間資料也可能改變。
- [快照](../../providers/cache.js)以機器、根路徑、remote、平台、主機及專案為鍵，共用進行中的 Promise，成功後連空結果保留一小時，最多 32 筆。若載入失敗，等候者也走連線協助；舊查詢失效後仍能回覆原呼叫者，但不能把新快照換掉。鍵不含登入帳號；換帳號或只在網頁更改狀態時，應按[主圖重新整理](../../views/toolbar.js)再開選單，不要等 Git ref 變動。
- [送出流程](../../providers/submit.js)不讀選單結果。需要推送但未確認時直接停止；[推送與發布核對](../../providers/prepare.js)拒絕版本或目的地改變。推送後再查，因為伺服器可能自動建立 MR。這些檢查不是跨程序鎖：若建立逾時、回傳無法解析或連結不符，先在平台確認是否已建立，不要直接重送。

**失敗判讀。** [CLI 包裝](../../providers/index.js)將退出碼 127 視為缺少 CLI；認證錯誤、403、404、429 等依輸出文字分類，並非結構化 HTTP 狀態。404 也可能是無權存取。`exec` 拒絕時可能是命令無法啟動、逾時或機器不可達，不能只憑提示斷定網路故障。診斷時不要分享原始 CLI 輸出，見[憑證處理](../safety/credential-handling.zh-TW.md)。

### 重現與建議

在 **repo 所在機器**讀取對應 CLI 的說明，不需登入或傳送資料：

```sh
gh --version
gh api --help
gh auth status --help
glab --version
glab api --help
glab auth status --help
```

本次讀到 `gh 2.88.1`、`glab 1.107.0`；兩者的 `api` 都列出 `--hostname`、`--input`、`--paginate`，認證說明都列出 `--hostname`。線上 `gh auth status` 手冊另載 `--no-refresh`，此版內建說明未列。**查說明與執行登入檢查不同**：依新版手冊，實際執行可能更新即將過期的憑證。

在專案根目錄執行 `node --test tests/providers.test.mjs tests/create.test.mjs`。[查詢案例](../../tests/providers.test.mjs)用受控回應與時鐘比對第二頁、同名 fork、登入失敗和快照期限；[建立案例](../../tests/create.test.mjs)用 `cat` 代替接收 JSON 的 CLI，驗證 `@`、換行及佔位符未被展開，並檢查部分成功不重建。這些案例不證明真實站台權限、版本或代理伺服器行為。

**建議：**沿用 [ADR-0001](../adr/0001-use-provider-cli.md) 的 CLI 認證與 [ADR-0002](../adr/0002-provider-cache-strategy.md) 的按需快照。自行以 HTTP 搭配 PAT 可減少外部程序依賴，卻需另處理憑證保存、撤銷與多機隔離。若要支援即時切換帳號，應先解決快照隔離，而非只縮短期限。操作見[平台功能設計](../features/git-providers.zh-TW.md)。

## 調查二：Herdr 的 window 是可拆離的 OS 視窗嗎？

**不是。** [Herdr mod 指南](https://github.com/herdrdev/herdr-app/blob/11ca88ff7f968cf7bb6503b9707893ebb7b53bef/defaults/AGENTS.md#L30-L66)說明 JavaScript 描述 GPUI 元素，由 Rust 繪製；沒有 DOM、瀏覽器 CSS、Node API 或 `setTimeout`。原生繪製不表示每個 View 都有獨立的作業系統視窗。以下結論限於此版公開 mod 契約，不是對 GPUI 本身能力的判斷。

### 宿主提供的介面與 Git Tree 補上的行為

| 介面 | 宿主契約 | Git Tree 的實際選擇 |
| --- | --- | --- |
| Tab、popup、window | [OverlaySpec](https://github.com/herdrdev/herdr-app/blob/11ca88ff7f968cf7bb6503b9707893ebb7b53bef/api/herdr.d.ts#L459-L499) 的 `window` 是版面上方可拖曳的浮層。相同 `key` 再開會原位取代，切換 layout 會關閉；`keep` 可重開，但不代存 View 狀態。外部點擊不會自動關閉，Esc 交給 mod。 | [指令面板](../../mod.json)用 `tab.new` 開主圖；[右鍵選單](../../menu.js)用 `popup`；[暫存](../../staging/work.js)和 [Diff](../../diff/diff.js) 用不同固定 key 的 `window`。同類視窗不是每個 repo 各一份。新分頁與浮層都不能當成可拖往另一螢幕的獨立 OS 視窗。 |
| View 與共用狀態 | [生命週期](https://github.com/herdrdev/herdr-app/blob/11ca88ff7f968cf7bb6503b9707893ebb7b53bef/defaults/AGENTS.md#L1280-L1306)區分共用模組與各自的實例。每個回呼使用當次 `cx`；隱藏不等於關閉。`close` 清理最多 250 ms，已啟動的 `exec` 仍可繼續。 | [主入口](../../main.js)初始化時由 [overlayFor](../../core/overlays.js) 取第一個符合的 props 旗標，命中就交給功能，不啟動主圖輪詢。功能自行釋放資源、拒收過期結果；關窗不是 Git 寫入已取消的證據。 |
| 捲動與命中 | [UI 契約](https://github.com/herdrdev/herdr-app/blob/11ca88ff7f968cf7bb6503b9707893ebb7b53bef/defaults/AGENTS.md#L1336-L1377)區分視窗像素與腳本像素。捲動值來自前次 layout，首次排版前為零；虛擬清單需要可確定的高度。視窗級移動、放開事件仍限於宿主視窗。 | [主圖](../../main.js)以虛擬清單的列鍵處理點擊。[拖曳](../../graph/drag.js)先將 `local_position` 除以 zoom，再加捲動偏移。若在視窗外放開，下一次移動發現左鍵已鬆開便取消，不推定已完成放置。 |
| 監看與輪詢 | [watchFolder](https://github.com/herdrdev/herdr-app/blob/11ca88ff7f968cf7bb6503b9707893ebb7b53bef/defaults/AGENTS.md#L1476-L1491)只監看本機，監看可能遭拒或被收回。 | [refresh.js](../../core/refresh.js)把本機事件標為 dirty，主圖每 2 秒嘗試檢查 refs 與 HEAD；工作樹無事件時本機約 30 秒、遠端約 6 秒補查。非作用中、載入中或前次未完成會跳過，不保證此時限內顯示。 |

### 案例：為什麼在暫存視窗外放開左鍵，有時不關閉？

```mermaid
flowchart TD
    U["宿主視窗收到左鍵放開"] --> G{"記錄為從內部拖出、放開點在內部，或正在忙碌？"}
    G -->|是| S["保留暫存視窗"]
    G -->|否| C{"本次繪製時或放開當下，同一工作區有子視窗？"}
    C -->|是| S
    C -->|否| X["closeOverlay 關閉暫存視窗"]
    S -.->|若有子視窗| D["最後一個子視窗關閉，母窗重新繪製"]
    D --> T["延至下一次計時回呼，確認仍開啟且無子視窗才取回焦點"]
```

[renderWorkFiles](../../staging/work.js)用第一次觀察到按住左鍵移動的位置記錄拖曳起點，並非全域滑鼠按下紀錄。它直接比較同為視窗像素的尺寸與座標，不需要像主圖那樣換算捲動量。忙碌包含 AI 草稿產生中。子視窗依 `root` 與 `on` 比對工作區 Diff、檔案選單、衝突處理、檔案歷史與還原；[closeDiff](../../diff/diff.js)還要比對 overlay ID，避免舊實例清掉新視窗的標記。復原焦點則用 `cx.timer.after(0, …)` 避開 render 與 layout 階段。

### 重現與建議

1. 從專案根目錄執行 `herdr-app check "$PWD"`。依[官方檢查範圍](https://github.com/herdrdev/herdr-app/blob/11ca88ff7f968cf7bb6503b9707893ebb7b53bef/defaults/AGENTS.md#L48-L65)，只載入初始描述與立即建立的元素；不排版、不跑延遲列或後續非同步狀態。[主入口](../../main.js)在 `checking()` 也會略過 Git 刷新及主圖計時器。
2. 另在 Herdr 選一個已有未提交文字修改的測試 repo，從指令面板開 **Git Tree**。調整縮放並水平、垂直捲動後，在分支標籤上按右鍵，核對選單指向該分支。若只在非預設縮放失準，先核對座標與捲動單位。
3. 開 **Uncommitted changes**，從內容區按住左鍵、先在區內移動再拖到區外放開，預期母窗保留。另開工作區 Diff，在母窗外、Herdr 內點擊，母窗仍應保留。關閉 Diff，等母窗重新取得焦點；確認沒有其他子視窗且不忙碌，再直接點外部，這次應關閉。不要用切換到其他應用程式代替此測試。
4. 若行為不同，使用 `herdr-app status` 查看執行期錯誤，核對安裝版本啟動時產生的 `herdr.d.ts` 與 `gpui-kit.d.ts`。公開來源固定在 Herdr `11ca88f`，不假定與安裝版本完全相同。另見[測試策略](../development/testing-strategy.zh-TW.md)。

**建議：**需要並排操作時用浮層或宿主版面；若需求是獨立 OS 視窗，應先確認宿主新增可建立、定位與關閉原生頂層視窗的 mod API，不要把 `tab.new` 當作替代品。沿用 [ADR-0005](../adr/0005-overlay-registry.md) 將生命週期集中分派，交互例外仍由功能處理；依 [ADR-0006](../adr/0006-refresh-strategy.md) 保留遠端補查。延伸閱讀：[彈窗生命週期](../architecture/overlay-lifecycle.zh-TW.md)、[更新與輪詢](../architecture/refresh-and-polling.zh-TW.md)。
