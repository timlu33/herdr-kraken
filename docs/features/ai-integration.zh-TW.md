# AI 整合：草稿、解讀與直接委託

Git Tree 透過 `hc send` 把要求交給已在 Herdr 執行的 agent。**要先審稿再操作，請從表單產生草稿；右鍵的「請 agent 提交／建立請求」則可能直接改動 repo 或遠端。** 兩者不是同一套流程。

## 先看動作，再看接收者

| 入口 | 交給 agent 的工作 | 結果在哪裡 |
| --- | --- | --- |
| Staging 的 **Ask … for commit message** | 只撰寫已暫存變更的提交訊息 | 填回訊息欄，仍需自行提交。 |
| [PR／MR 表單](git-providers.zh-TW.md)的 **Ask … to draft** | 依比較結果與現有描述撰寫標題及 Markdown | 填回表單，仍需自行送出。 |
| Release Notes 的 **Generate** | 依兩個標籤間的歷史與指定格式撰寫版本說明 | 可編輯、復原及複製，不發布。 |
| [Conflict Resolver](conflict-resolver.zh-TW.md#ai-建議的界線) 的 **Ask … to resolve** | 逐塊提出衝突解法與說明 | 填入編輯器，仍需自行儲存並標記解決。 |
| [Compare](../../compare/compare.js) 的 **Ask … to review**、[Blame](../../history/blame.js) 的 **Ask … to explain** | 要求唯讀審查或解釋一行的來由 | 切到 agent pane 閱讀，不回填表單或張貼審查留言。 |
| [右鍵選單](../../menu.js)的 **Ask … to commit／create** | 要求 agent 實際提交或建立 PR／MR | 切到 agent pane；送出提示成功不代表工作完成。 |

[ai-commit.js](../../ai/ai-commit.js) 只考慮同一台機器上仍在執行、有 pane 的 agent。一般優先選目前聚焦的 pane，**即使其工作目錄不在這個 repo**；否則才從目前 space 內、工作目錄為 repo 根目錄或其子目錄的候選中選最近活躍者。Staging 會在開窗前記住接收者；Release Notes 更嚴格，聚焦的 agent 也須位於 repo 內，按下 Generate 時還會重查位址是否與畫面相符。沒有合適的 agent 仍能手動編輯。

## 從選人到回填

```mermaid
sequenceDiagram
    participant UI as Git Tree
    participant H as Herdr
    participant G as 儲存庫所在機器
    participant A as 選定的 agent
    UI->>H: 讀取焦點、機器、space、pane 與 agents
    H-->>UI: 傳回目前的 pane 與 agent 資訊
    UI->>UI: 選聚焦者或同 space 的 repo 候選
    alt 沒有合適的接收者
        UI->>UI: 不傳送，表單仍可手寫
    else 直接委託或解讀
        UI->>A: hc send 傳送操作或解讀提示
        UI->>H: 傳送成功後聚焦接收端 pane
    else 產生草稿
        UI->>G: 依功能取得或核對快照，建立專用目錄
        UI->>A: hc send 傳送固定版本、限制與交付路徑
        break hc send 失敗
            UI->>G: rm -rf 專用目錄，顯示錯誤
        end
        loop 約每秒一次，直到下列任一情況
            UI->>G: 讀取 result.json
            G->>G: 先檢查 64 KiB 上限
            G-->>UI: 傳回內容，或回報尚無檔案、超過上限
        end
        alt 內容通過 JSON 與欄位驗證
            UI->>G: rm -rf 專用目錄
            UI->>UI: 請求仍有效才取代草稿
        else agent 報錯、內容無效或過大、讀取失敗、逾時或關窗
            UI->>G: rm -rf 專用目錄，不回填也不中斷 agent
        else 使用者取消
            UI->>H: hc interrupt 指定 agent 位址
            H-->>UI: 已停止、已退出或無法確認
            alt 已確認停止，或來自 Staging
                UI->>G: rm -rf 專用目錄，不再接收結果
            else PR／MR、Release 無法確認停止
                UI->>UI: 保留目錄，繼續等候結果
            end
        end
    end
```

圖中實線是呼叫或傳送，虛線是傳回的結果；輪詢的是**結果檔**，不是 agent 狀態。`hc send` 成功只表示已送出；agent 依提示在同一台機器寫檔，Git Tree 不從終端輸出擷取 Markdown，也不必解析工具日誌。代價是雙方必須能存取同一個 `/tmp` 目錄；即使機器相同，若 agent 在隔離的檔案系統內，也可能交付失敗。送出前要確認目前描述、提交內容和路徑適合交給該 agent，見[敏感資料邊界](../safety/credential-handling.zh-TW.md)。

## 草稿依據哪一版內容？

- **Commit**：[work-git.js](../../staging/work-git.js) 用 `git write-tree` 固定 index，以當時的 HEAD 為基準，首次提交則用空樹。提示要求比較這兩個物件，不讀即時工作目錄。分支、HEAD 與暫存差異的指紋用來識別版本；即使只是同一路徑重新 stage 不同內容，也會判定草稿過期。[Staging](../../staging/work.js) 依機器、工作樹、分支（detached 時依 commit）保存訊息。過期時可重產，或核對後按 **Reviewed · use draft**；真正提交前再檢查快照。
- **PR／MR**：[ai-request.js](../../ai/ai-request.js) 指定 `baseSha..sourceSha` 的來源提交與 `mergeBase` 到 `sourceSha` 的差異。分支名只作背景資料；目前描述也會送給 agent，要求保留範本、使用者筆記與未驗證的核取項目。[表單](../../providers/request.js)收到有效結果才一起替換標題與描述，保留上一次內容供復原。草稿不是推送授權。
- **Release Notes**：[release.js](../../refs/release.js) 產生前重新核對兩個本地 tag 的物件 ID 及其指向的 commit；同一 commit、標籤已移動或目標沒有新提交時停止。[提示](../../ai/ai-release.js)用固定的 `from..to` 歷史與兩端實際差異，分歧時不得把只在起點的工作列為新功能。可選開發者、QA、使用者、GitLab 或 GitHub 格式。兩端標籤名與格式各自保留一份草稿及復原內容，關窗即清除。
- **衝突解法**：[ai-conflict.js](../../ai/ai-conflict.js) 附上三個版本的 blob OID，編輯器目前的文字則寫入結果目錄的 `input`，不讀即時工作檔。回傳時只套用仍未改動的區塊。

## 結果回傳與取消

[ai-draft.js](../../ai/ai-draft.js) 在 repo 所在機器以 `mktemp -d` 建立每次請求專用的 `/tmp/git-tree-ai-draft.*` 目錄。提示要求先寫暫存檔，再以原子改名交付 UTF-8 `result.json`，避免畫面讀到半份內容。**只在終端機印出文字不會回填。**

- 成功格式依序為 `{"message":"…"}`、`{"title":"…","description":"…"}` 、`{"notes":"…"}` 或 `{"resolutions":["…",null],"notes":"…"}`；失敗回傳 `{"error":"…"}`。標題須為非空單行，描述與版本說明保留 Markdown 空白。
- 逾時為 **10 分鐘**。**64 KiB** 上限在 repo 所在機器先檢查，超過就不傳回內容；計的是整份 JSON 的位元組數，不是字數。清理失敗時，有效結果也不會回填。
- 提示要求 agent 在開始工作與寫檔前各確認一次目錄仍存在，消失就停止，不得重建。**清理目錄只撤銷交付位置，不是終止程序。**

### Cancel 和關窗有何不同？

**Cancel** 針對 agent 位址送出 `hc interrupt --timeout 3 --json`，不是按草稿 ID 中斷某一個 Git 指令。只有 `stopped`、`exited` 表示已停止。`still_working`、回應無效或指令失敗時，先看該 pane，再依提示重試。兩套視窗處理等待中的結果略有不同：

| 入口 | 取消時如何處理結果 |
| --- | --- |
| [Staging](../../staging/work.js) | 準備中不能取消。開始取消就遞增請求代次、解除目前請求，再嘗試中斷與清理。即使中斷失敗也不接收舊結果，保留忙碌狀態供重試。 |
| [PR／MR](../../providers/request.js)、[Release Notes](../../refs/release.js)、[Conflict Resolver](../../staging/conflict.js) | 中斷期間暫停新一輪讀取；已在讀取的結果若在停止中返回，不會回填。確認停止才解除仍在等待的請求並清理；中斷失敗時，尚未結束的請求可繼續等候。 |

關窗時標記已關閉，釋放輸入元件並清理已取得的請求；即使送出完成得比關窗晚，也不再使用結果。逾時是在下一次讀檔前依請求開始時間判斷，並不會發出 `interrupt`。結果若因格式錯誤被拒絕，應修正產出方式後重新產生，不要把「重新送出」當成查詢前一次進度。

## 直接送到 pane 的界線

- **審查與解釋**：Compare 的兩端若都是 commit，指定精確版本；若一端是工作樹，要求讀取當下的 staged、unstaged 與未忽略的 untracked 檔案，結果可能與開窗時不同。Blame 傳入原始 commit、路徑與行號，要求區分證據與推論。
- **委託提交**：要求 agent 檢視 `git status` 和 `git diff HEAD`、自行暫存屬於這次工作的變更並提交，不推送。這不是「只提交已暫存內容」。
- **委託建立 PR／MR**：[圖表選單](../../main.js)對遠端追蹤分支按第一個 `/` 拆出 remote，本地分支則優先選 `origin`，否則選第一個可辨識的 remote。提示要求 agent 找出預設分支、必要時推送、已有請求則回報連結，否則用 `gh`／`glab` 建立，不合併。這條路徑按分支名稱去重，不沿用原生表單的最長 remote 前綴、upstream 選擇、推送確認與查重程序。遇到同名分支或 remote 名含 `/` 時，請用原生表單明確選擇。

上述「唯讀」「不推送」等是交給 agent 的指示，不是權限隔離。送出前請確認接收者與內容；若需要逐步核對推送目的地，改用原生表單。

## 如何驗證

從專案根目錄執行：

```sh
node --test tests/work-git.test.mjs tests/ai-request.test.mjs tests/ai-release.test.mjs tests/ai-conflict.test.mjs tests/tag-versions.test.mjs
```

[work-git.test.mjs](../../tests/work-git.test.mjs) 涵蓋重新暫存與切換分支；[ai-request.test.mjs](../../tests/ai-request.test.mjs) 檢查 Markdown 與錯誤格式；[ai-release.test.mjs](../../tests/ai-release.test.mjs) 涵蓋逾時、大小限制、結果清理和關窗後遲到的回覆；[tag-versions.test.mjs](../../tests/tag-versions.test.mjs) 檢查分歧歷史與標籤移動。

另用無敏感資料的暫存 repo 與專用 agent 驗證宿主行為：先在 Staging 暫存一份變更並手寫訊息，按 **Ask … for commit message**，等 **Preparing…** 結束後按 **Cancel**。確認停止後原文仍在、沒有新提交，且 `git diff --cached` 不變。再正常產生一次，對同一路徑改一行並重新 stage，按 **Refresh**，應出現草稿過期提示，不能直接提交。這兩次都不要用右鍵的 **Ask … to commit**。
