# Git 讀取介面

[git/client.js](../../git/client.js) 共用的是「如何把參數交給 `exec`」和「何時把結果當成文字」，**不是把所有非零退出碼都變成錯誤**。呼叫端提供 `exec`、`{ root, on }` 及參數陣列。`root` 轉成命令的 `cwd`，`on` 保留執行機器；這也讓測試可替換宿主執行器而仍執行真實 Git。

## 選擇介面

| 需求 | `gitResult(exec, ctx, args, options)` | `gitRead(exec, ctx, args, options)` |
|---|---|---|
| 回傳值 | 原始執行結果，可分別讀 `code`、`stdout`、`stderr` | 成功或明確允許時回傳未裁切的 `stdout` |
| 預設 `prefix` | `READ` | `LITERAL_READ` |
| `timeout` | 未指定就不把這個欄位傳給 `exec` | 預設 60,000 毫秒 |
| 非零退出碼 | 原樣交給呼叫端 | 只有嚴格等於指定的單一 `allowed` 才當成正常輸出；其餘拋錯 |
| `exec` 拒絕或拋錯 | 不轉換、不重試 | 同樣向外傳遞；`allowed` 只處理已回傳的退出碼 |

```mermaid
sequenceDiagram
    participant C as 呼叫端
    participant T as gitRead
    participant R as gitResult
    participant E as 注入的 exec
    alt 只需文字且已知允許的退出碼
        C->>T: args 與文字讀取選項
        T->>R: 傳入 prefix 與 timeout
        R->>E: git、參數陣列、cwd 與 on
        alt exec 失敗
            E-->>C: 例外經兩層向外傳遞
        else 命令有結果
            E-->>R: code、stdout、stderr
            R-->>T: 原始結果
            alt code 為零或等於已指定的 allowed
                T-->>C: 原始 stdout
            else 其他非零碼
                T-->>C: 拋出自訂訊息、stderr 或預設錯誤
            end
        end
    else 需自行解讀狀態或錯誤
        C->>R: args 與結果讀取選項
        R->>E: git、參數陣列、cwd 與 on
        E-->>R: 執行結果或例外
        R-->>C: 原樣傳遞
    end
```

`gitRead` 的錯誤訊息依序選擇非空的 `message`、`stderr.trim()`、`<label> failed (exit <code>)`。未提供 `label` 時使用 `git` 加第一個參數；**它不會以 stdout 當作錯誤訊息**。若非零碼也需要讀 stderr，或要依檔案狀態決定是否接受退出碼，選 `gitResult`。

## 選項不能放錯位置

[git/options.js](../../git/options.js) 定義兩組不同位置的陣列。`prefix` 是**取代**預設前綴，不是附加；傳 `[]` 會略過所有預設，例如[解析工作樹頂層](../../core/refresh.js#L112)。

| 選項 | 位置與目的 |
|---|---|
| `READ` | 放在 Git 子命令之前：`--no-optional-locks`、`-c core.fsmonitor=false`、`-c color.ui=never`。減少輪詢時順帶更新 index 而喚醒監看的機會，避免色碼混入解析。 |
| `LITERAL_READ` | 在 `READ` 前再加 `--literal-pathspecs`。讓 `a[1].txt` 等檔名以字面解讀，不把它當成路徑樣式。 |
| `PLAIN` | 用在 `show`、`log`、`diff` 等支援它的子命令之後：`--no-ext-diff`、`--no-textconv`、`--no-color`。 |
| `DIFF` | 已包含 `diff` 子命令及 `PLAIN`，不能再把它當作全域 `prefix` 或重複加 `diff`。 |

例如 [fileDiff](../../history/history-git.js#L103-L128) 在工作檔案與不存在的一側比較時，可得到下列等價的文字讀取。`--` 分隔選項和路徑，`./` 避免單獨的 `-` 被 `--no-index` 當成標準輸入；這和 `--literal-pathspecs` 解決的是不同問題。

```js
const patch = await gitRead(exec, { root, on },
  [...DIFF, "--no-index", "--", "/dev/null", `./${path}`],
  { allowed: 1, label: "git" });
```

## 誰走共用介面，誰自己執行

直接匯入 `git/client.js` 的有 11 個檔案，其餘功能自己呼叫 `exec`。箭頭由執行端指向失敗後畫面能拿到的內容；修改錯誤訊息前，先確認命令屬於哪一種。

```mermaid
flowchart LR
    subgraph SHARED["共用讀取"]
        RES["gitResult：main.js、core/refresh.js、git/worktree.js、diff/pickaxe.js"]
        READ["gitRead：compare/、history/history-git.js、search/、refs/hold-create.js、refs/tag-menu.js"]
    end
    subgraph LOCAL["自行執行，一般只碰本機儲存庫"]
        OPS["staging/、rebase/、recovery/、trees/、views/、git/stash.js、diff/diff-images.js、history/restore-git.js，以及 main.js、menu.js、refs/ 的其他本機操作"]
    end
    subgraph NET["自行執行，會連到遠端"]
        MASK["remote/force-git.js、refs/tag-git.js（含本機標籤）、refs/action-git.js 的 Fetch 與遠端刪除、providers/"]
        RAW["main.js 的 Fetch、Pull、Push，menu.js 的遠端分支刪除"]
    end
    RES --> OWN["呼叫端解讀退出碼與 stderr"]
    READ --> TEXT["自訂訊息；沒有才用 stderr"]
    OPS --> GITOUT["多半先用 stderr，沒有才用固定文字；少數已知原因換成自訂訊息"]
    MASK --> FIXED["固定訊息，不含 Git 或 CLI 輸出"]
    RAW --> PART["Git 輸出的六行節錄，可能含帶憑證的 URL"]
```

在 partial clone 裡，本機操作也可能連線補抓缺少的物件；補抓失敗時，stderr 同樣會帶出遠端網址。

| 執行方式 | 檔案 |
|---|---|
| `gitResult` | [main.js](../../main.js)、[refresh.js](../../core/refresh.js)、[worktree.js](../../git/worktree.js)、[pickaxe.js](../../diff/pickaxe.js) |
| `gitRead` | [compare-git.js](../../compare/compare-git.js)、[history-git.js](../../history/history-git.js)、[backend-scope.js](../../search/backend-scope.js)、[detail-git.js](../../search/detail-git.js)、[filters.js](../../search/filters.js)、[hold-create.js](../../refs/hold-create.js)、[tag-menu.js](../../refs/tag-menu.js) |
| 手寫相同的讀取選項 | [rebase.js](../../rebase/rebase.js)、[partial.js](../../staging/partial.js)、[work-git.js](../../staging/work-git.js) 用參數陣列；[resolve-git.js](../../staging/resolve-git.js)、[restore-git.js](../../history/restore-git.js)、[force-git.js](../../remote/force-git.js) 寫在 shell 裡 |
| 只手寫其中一部分 | [file-menu.js](../../views/file-menu.js)、[data.js](../../trees/data.js) 與 `git/worktree.js` 的略過腳本沒有 `color.ui=never`；[maintenance.js](../../trees/maintenance.js) 只有 `core.fsmonitor=false`；[operation.js](../../recovery/operation.js)、[create-git.js](../../trees/create-git.js)、[tag-git.js](../../refs/tag-git.js)、[action-git.js](../../refs/action-git.js) 只有 `color.ui=never` |

`backend-scope.js` 注入自己的執行器：命令包在 Bash 內，禁止任何傳輸協定與補抓缺少的物件，執行前後都檢查搜尋是否已取消。`rebase.js` 載入提交與 `file-menu.js` 偵測更名只是一般的本機讀取，尚未接入共用介面；暫存、還原與傳輸則依 [ADR-0010](../adr/0010-defer-git-client-mutations.md) 保留自己的執行邊界。這些檔案不會跟著 `git/options.js` 改變，調整讀取選項時先找齊：

```sh
rg -n 'core\.fsmonitor=false|color\.ui=never' --glob '*.js' .
```

## 哪些錯誤由呼叫端決定

| 場景 | 為什麼不能統一處理 |
|---|---|
| [主圖查詢](../../core/refresh.js#L150-L166) | 上游命令非零可降級成 `null`，log 非零則要核對 HEAD、清頁並提供提示；不能在第一個非零碼就讓整批查詢失敗。 |
| [檔案歷史](../../history/history-git.js#L21-L34) | `rev-parse --verify --quiet HEAD` 允許 `1`，輸出空時視為尚無提交。`diff --no-index` 的 `1` 則表示有差異，仍需保留 patch；兩者不能推廣為所有 Git 命令都允許 `1`。 |
| [版本比較](../../compare/compare-git.js#L20-L30) | 先 `show-ref --verify` 精確核對 ref，再把物件解析成 commit。原分支已刪除時不應悄悄選到同名 tag；用 `message` 提示重新選擇。 |
| [Diff 與 Pickaxe](../../diff/pickaxe.js#L14-L27) | `readPatch` 明確選擇 `LITERAL_READ` 和 30 秒逾時。`diff:` 條件改由注入的執行器在儲存庫機器上配對行號；缺少 NUL 邊界要報截斷錯誤。[Diff 視窗](../../diff/diff.js#L127-L144) 自行判斷 `1` 是否真的來自未追蹤檔案的 `--no-index`。 |

這層不檢查命令是否唯讀，也不處理原始位元組、憑證遮蔽或失敗復原。文字解析要在知道輸出格式後才裁切：例如 [readStats](../../compare/compare-git.js#L46-L69) 依 NUL 邊界配對改名前後的檔名，不能先按換行切開。遠端機器讀取自己的本地 Git 物件，和透過網路操作 remote 是兩件事；後者不能假設 stderr 可直接顯示。寫入與傳輸的範圍見 [ADR-0004](../adr/0004-git-client-boundaries.md)、[ADR-0010](../adr/0010-defer-git-client-mutations.md) 和[憑證處理](../safety/credential-handling.zh-TW.md)。

## 如何驗證

在專案根目錄執行 `node --test tests/history-git.test.mjs tests/compare-git.test.mjs`，核對缺少 HEAD、改名、字面路徑、二進位與找不到 ref 的案例。也可在暫存目錄單獨觀察退出碼：

```sh
d=$(mktemp -d) || exit 1
printf 'example\n' > "$d/a[1].txt"
git diff --no-index -- /dev/null "$d/a[1].txt" && code=0 || code=$?
printf 'exit=%s\n' "$code"
rm "$d/a[1].txt" && rmdir "$d"
```

預期同時看到新增內容的 patch 和 `exit=1`。這只說明該命令的退出碼語意，不涵蓋 Herdr 遠端連線中斷、逾時或宿主輸出上限。
