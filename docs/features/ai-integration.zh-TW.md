# AI 整合：草稿、解讀與直接委託

Git Tree 透過 `hc send` 把要求交給已在 Herdr 執行的 agent。**要先審稿再操作，請從表單產生草稿；右鍵的「請 agent 提交／建立請求」則可能直接改動 repo 或遠端。** 兩者不是同一套流程。

## 先看動作，再看接收者

| 入口 | 交給 agent 的工作 | 結果在哪裡 |
| --- | --- | --- |
| Staging 的 **Ask … for commit message** | 只撰寫已暫存變更的提交訊息 | 填回訊息欄，仍需自行提交。 |
| [PR／MR 表單](git-providers.zh-TW.md)的 **Ask … to draft** | 依比較結果與現有描述撰寫標題及 Markdown | 填回表單，仍需自行送出。 |
| Release Notes 的 **Generate** | 依兩個標籤間的歷史與指定格式撰寫版本說明 | 可編輯、復原及複製，不發布。 |
| [Compare](../../compare/compare.js) 的 **Ask … to review**、[Blame](../../history/blame.js) 的 **Ask … to explain** | 要求唯讀審查或解釋一行的來由 | 切到 agent pane 閱讀，不回填表單或張貼審查留言。 |
| [右鍵選單](../../menu.js)的 **Ask … to commit／create** | 要求 agent 實際提交或建立 PR／MR | 切到 agent pane；送出提示成功不代表工作完成。 |

[ai-commit.js](../../ai/ai-commit.js) 只考慮同一台機器上仍在執行、有 pane 的 agent。一般優先選目前聚焦的 pane，**即使其工作目錄不在這個 repo**；否則才從目前 space 內、工作目錄為 repo 根目錄或其子目錄的候選中選最近活躍者。Staging 會在開窗前記住接收者；Release Notes 更嚴格，聚焦的 agent 也須位於 repo 內，按下 Generate 時還會重查位址是否與畫面相符。沒有合適的 agent 仍能手動編輯。

## 草稿依據哪一版內容？

- **Commit**：[work-git.js](../../staging/work-git.js) 用 `git write-tree` 固定 index，以當時的 HEAD 為基準，首次提交則用空樹。提示要求比較這兩個物件，不讀即時工作目錄。分支、HEAD 與暫存差異的指紋用來識別版本；即使只是同一路徑重新 stage 不同內容，也會判定草稿過期。[Staging](../../staging/work.js) 依機器、工作樹、分支（detached 時依 commit）保存訊息。過期時可重產，或核對後按 **Reviewed · use draft**；真正提交前再檢查快照。
- **PR／MR**：[ai-request.js](../../ai/ai-request.js) 指定 `baseSha..sourceSha` 的來源提交與 `mergeBase` 到 `sourceSha` 的差異。分支名只作背景資料；目前描述也會送給 agent，要求保留範本、使用者筆記與未驗證的核取項目。[表單](../../providers/request.js)收到有效結果才一起替換標題與描述，保留上一次內容供復原。草稿不是推送授權。
- **Release Notes**：[release.js](../../refs/release.js) 產生前重新核對兩個本地 tag 的物件 ID 及其指向的 commit；同一 commit、標籤已移動或目標沒有新提交時停止。[提示](../../ai/ai-release.js)用固定的 `from..to` 歷史與兩端實際差異，分歧時不得把只在起點的工作列為新功能。可選開發者、QA、使用者、GitLab 或 GitHub 格式。兩端標籤名與格式各自保留一份草稿及復原內容，關窗即清除。

## 結果回傳與取消

[ai-draft.js](../../ai/ai-draft.js) 在 repo 所在機器以 `mktemp -d` 建立每次請求專用的 `/tmp/git-tree-ai-draft.*` 目錄。提示要求先寫暫存檔，再以原子改名交付 UTF-8 `result.json`，避免畫面讀到半份內容。**只在終端機印出文字不會回填。**

- 成功格式依序為 `{"message":"…"}`、`{"title":"…","description":"…"}` 或 `{"notes":"…"}`；失敗回傳 `{"error":"…"}`。標題須為非空單行，描述與版本說明保留 Markdown 空白。
- 逾時 **10 分鐘**、結果超過 **64 KiB**、JSON 無效或欄位不符時，不以錯誤內容覆蓋原稿。上限是整份 JSON 的位元組數，不是字數。工作結束時會嘗試移除暫存目錄。
- **Cancel** 使用 `hc interrupt`，只將 `stopped` 或 `exited` 當成已停止。若仍在處理或無法確認，會顯示錯誤，可再取消。視窗只接收目前請求的結果，已取消或關閉後的回傳不會填入。關窗或逾時清理結果目錄，不等於已確認 agent 停止。

## 直接送到 pane 的界線

- **審查與解釋**：Compare 的兩端若都是 commit，指定精確版本；若一端是工作樹，要求讀取當下的 staged、unstaged 與未忽略的 untracked 檔案，結果可能與開窗時不同。Blame 傳入原始 commit、路徑與行號，要求區分證據與推論。
- **委託提交**：要求 agent 檢視 `git status` 和 `git diff HEAD`、自行暫存屬於這次工作的變更並提交，不推送。這不是「只提交已暫存內容」。
- **委託建立 PR／MR**：[圖表選單](../../main.js)對遠端分支取其 remote，本地分支則優先選 `origin`，否則選第一個可辨識的 remote。提示要求 agent 找出預設分支、必要時推送、已有請求則回報連結，否則用 `gh`／`glab` 建立，不合併。這條路徑不沿用原生表單的 upstream 選擇、推送確認與查重程序。

上述「唯讀」「不推送」等是交給 agent 的指示，不是權限隔離。送出前請確認接收者與內容；若需要逐步核對推送目的地，改用原生表單。

## 回歸測試入口

[work-git.test.mjs](../../tests/work-git.test.mjs) 涵蓋重新暫存與切換分支；[ai-request.test.mjs](../../tests/ai-request.test.mjs) 檢查 Markdown 與錯誤格式；[ai-release.test.mjs](../../tests/ai-release.test.mjs) 涵蓋逾時、大小限制、結果清理和關窗後遲到的回覆；[tag-versions.test.mjs](../../tests/tag-versions.test.mjs) 檢查分歧歷史與標籤移動。
