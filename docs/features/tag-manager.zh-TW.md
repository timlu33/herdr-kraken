# 標籤管理與版本比較

從工具列或 Branches 切到 **Tags**。判斷兩個標籤是否同步，要比較**標籤 ref 直接指向的物件 ID**；要比較程式碼或建立分支，則看**解開標籤後的提交 ID**。兩個附註標籤即使指向同一提交，只要附註物件不同，仍是 `Conflict`。

```mermaid
flowchart TD
    Local["本機 refs/tags/v2.0"] --> A["附註物件 A：本機 oid"]
    Remote["遠端 refs/tags/v2.0"] --> B["附註物件 B：remoteOid"]
    A -->|解開| Commit["提交 C：程式碼比較的 hash"]
    B -->|解開| Commit
    Light["本機輕量標籤 v2.0-build"] -->|直接指向| Commit
    A -.->|同名但 A 與 B 不同| Conflict["Conflict，不能視為已同步"]
    B -.-> Conflict
```

以圖中的 `v2.0` 為例，**Copy Tag SHA** 取得 A，**Copy Remote Tag SHA** 取得 B，**Copy Commit SHA** 則是 C。若只比 C，就可能把標記者、日期或說明不同的兩份發布記錄當成同一份；反過來，對程式碼做 Diff 不應把改寫附註當成新的提交。

## 本機與遠端清單

[讀取層](../../refs/tag-git.js) 用 `for-each-ref` 取得本機名稱、物件、訊息、標記者及日期。輕量標籤可直接指向提交；多層附註標籤再用 `cat-file --batch-check` 分批解析。最終指向 tree 或 blob 的本機標籤仍可列出，但沒有可供比較、切換或建立分支的提交。

[管理視窗](../../refs/tags.js)（列表與按鈕在 [tags-view.js](../../refs/tags-view.js)）的 **Refresh local** 只重讀本機；切換遠端也只查快取。選 **Check remote／Refresh remote** 才執行 `ls-remote --tags`。快取按機器、工作樹根目錄及遠端名稱區隔，保留一小時，最多 32 組。到期會移除畫面的遠端資訊，不會背景輪詢。

| [狀態](../../refs/tag-list.js) | 可推論的事 |
| --- | --- |
| Unknown／Unavailable | 尚無有效快照，或查詢失敗；不能推論遠端沒有該標籤。 |
| Local only／Remote only | 最近一次成功查詢中只有一側有此名稱。遠端清單不含完整訊息，須 Fetch 後才能在[詳情](../../refs/tag-details.js)讀取。 |
| Synced／Conflict | 同名且原始物件相同／不同。`^{}` 解開後的目標不作同步依據。 |

`ls-remote --tags` 可能為同一名稱列出兩行：`refs/tags/v2.0` 是直接物件，`refs/tags/v2.0^{}` 是解開後的目標。查詢只取得 ID，不下載物件，也無法單憑第二行證明目標是 commit。[選單](../../refs/tag-menu.js)要求有本機 `oid` 和可用的 `hash`，才開放 Compare、Release Notes、建立分支與 detached checkout。

選 **Refresh remote** 會替換該鍵下的查詢，不是等候舊查詢。先發出的查詢即使較晚才完成，也只能回覆原呼叫者，不能把失效項目放回快取。查詢失敗不沿用舊的 Synced；畫面失去快照後，遠端專有列會消失、狀態篩選回到 All。這跟[PR／MR 快取](git-providers.zh-TW.md)的並行共用不同，兩者不互相刷新。

## Release Hold

UAT 尚未通過時，從圖上選擇合入 trunk 的雙親 Merge Commit，不選來源分支 tip。建立 `hold/MMDD_<label>` 形式的附註標籤，訊息記錄原因；`MMDD` 用本機日期，日期依約定代表第一次管制的日期，不會自動到期。請自行確認第一親是預期的 trunk。這不會改變程式碼、建立 Release Branch 或執行 Revert。

`label` [依來源分支帶入](../../refs/hold.js)，可自行修改，只接受英數字、`.`、`_` 和 `-`：

| 來源分支 | 帶入的名稱 |
| --- | --- |
| 含一個 Jira ID | `hold/1222_JXDC-3801` |
| 含多個 Jira ID | `hold/1222_JXDC-3801_JXDC-3802` |
| 沒有 Jira ID | 去掉 `feature/`、`refactor/` 等類型前綴的分支名，例如 `hold/1222_login_form` |
| 名稱已被使用 | 加上序號，例如 `hold/1222_JXDC-3801_2` |

無法從 merge 訊息辨識來源分支或 Jira ID 時，須手動輸入。[建立流程](../../refs/hold-create.js)以 merge 為準：同一筆 merge 在本機或 origin 已有任何 Hold，就拒絕再建立。名稱比對不分大小寫，因為在不分大小寫的檔案系統上，只差大小寫的 ref 可能互相衝突。表單先依本機標籤編號；若送出時才發現 origin 有同名標籤，會更新預覽並要求重新確認，不會自動改名後寫入。

Graph 以橘色顯示本機 `hold/` 標籤；Holds 分頁也可查詢 origin、搜尋及取回標籤。Graph 受載入頁面限制，Holds 不受此限制。舊式分支名稱標籤保留可見。建立時預設勾選推送到 origin；取消勾選只建本機，但只要設定了 origin 仍會連線查重，離線或撞名都擋下建立。沒有 origin 時須先取消勾選。推送可能觸發 CI。一般版本的 Previous Tag 不會自動選用 Hold。

建立流程如下，箭頭表示操作步驟。[建立前的重驗](../../refs/hold-create.js)不寫入任何 ref；送出後若未建立，表單保留內容，可修正再送出。

```mermaid
flowchart TD
    Pick["從圖上選 Merge，或在表單選近期 Merge、輸入 SHA"] --> Verify["讀原始物件：雙親 commit，非 stash"]
    Verify -->|不符| Pick
    Verify -->|相符且本機尚未管制| Form["編輯 label，填原因，預覽名稱"]
    Verify -->|本機已有 Hold| None
    Form -->|取消| None["未建立標籤"]
    Form -->|送出| Again["重驗日期與 Merge，再查本機 Hold 與名稱"]
    Again -->|已跨日，顯示新名稱| Form
    Again -->|目標不符或已有 Hold| None
    Again -->|撞名，重新預覽| Form
    Again -->|沒有 origin，未勾推送| Create
    Again -->|已設定 origin| Origin["查 origin 的 Hold 與名稱，未勾推送也查"]
    Origin -->|離線或已有 Hold| None
    Origin -->|撞名，重新預覽| Form
    Origin -->|未管制且無同名| Create["建立附註標籤，只能新增"]
    Create -->|途中撞名或寫入失敗| None
    Create -->|未勾推送| Only["只有本機標籤"]
    Create -->|已勾推送| Push["推送到查重時的端點"]
    Push -->|成功| Both["本機與 origin 都有"]
    Push -->|失敗或不明| Keep["保留本機標籤"]
    Keep -->|Retry Push| Push
```

**Retry Push** 只重推同一個標籤物件，不重建；origin 在查重後改址就拒絕。

解除管制用 [Unhold](../../refs/unhold.js)，箭頭同樣表示操作步驟。範圍依兩側現況決定，只認 origin。

```mermaid
flowchart TD
    Pick["選擇 Hold，按 Unhold"] --> Read["重讀本機及已設定的 origin"]
    Read -->|查詢失敗、版本不符或兩側衝突| Stop["停止，重新檢視"]
    Read -->|可辨識| Confirm["顯示名稱和刪除範圍，等待再次確認"]
    Confirm -->|取消| End["不寫入"]
    Confirm -->|確認| Check{"端點、物件與範圍仍相符？"}
    Check -->|否| Stop
    Check -->|僅本機| Only["指定預期 OID 刪除本機"]
    Only -->|失敗，遠端未動| Stop
    Only -->|成功| Done["刷新標籤，分支不變"]
    Check -->|有遠端| Push["指定原始 OID 租約刪除遠端"]
    Push -->|失敗或不明| Unknown["不重做，重查兩側"]
    Push -->|範圍只有遠端，已刪除| Done
    Push -->|範圍含兩側，遠端已刪| Local["再指定預期 OID 刪除本機"]
    Local -->|成功| Done
    Local -->|失敗| Partial["遠端已刪，本機保留"]
```

確認後無論成敗都會發出 `tagsChanged`，讓圖與清單重讀；刪除只要涉及遠端，失敗也會清掉 origin 的查詢快取。兩側物件不同時 Unhold 不處理，核對兩個原始 ID 後，從 Tags 分頁分別刪除本機或遠端。

驗收：建立後核對附註物件及解開的 Merge SHA。預覽後換掉遠端同名附註，舊確認不得刪除任何一側。解除同步標籤後兩側都應消失，既有 Release Branch 的 ref、index 及工作檔不變。其他人的本機標籤不會自動消失；同步狀態不是 UAT 判定。重驗及兩側刪除不是單一交易，結果不明時重新查詢。

使用時另有三項限制：

- **同一 Jira ID 有多筆 merge**：每筆 merge 要各自建立 Hold，表單不會提醒其他 merge 尚未標記。先在 Graph 搜尋該 ID，確認沒有遺漏。
- **他人解除後的殘留**：其他工作區留下的本機 Hold 會顯示 `Local only`，與從未推送的 Hold 無法區分。此時選 **Push Tag to origin** 會讓已解除的 Hold 重新出現。先向團隊確認；已解除就用 **Unhold** 清除本機標籤。
- **兩側衝突**：[Unhold](../../refs/unhold.js) 會停止，Holds 也沒有單側刪除。改到 **Tags**，將 remote 設為 `origin` 並按 **Check remote**，核對兩個原始 ID 後刪除不要保留的一側。若另一側也要解除，再使用 Unhold。

### 階段與狀態

| 階段 | 功能 | 狀態 |
| --- | --- | --- |
| A | 自訂 Hold Tag 建立 | 已交付：[表單](../../refs/tag-form.js)、[目標核對與查重](../../refs/hold-create.js) |
| B | Graph 視覺標記與右鍵操作 | 已交付：[標籤繪製](../../graph/render.js)、[右鍵項目](../../refs/tag-menu.js) |
| C | Hold Manager 管理中心 | 已交付：[Holds 分頁](../../refs/tags.js) |
| D | Unhold 解除管制 | 已交付：[預覽與刪除](../../refs/unhold.js) |
| E | Release Branch 管理 | 部分交付：可檢視任一[分支或標籤的內容](release-line.zh-TW.md)；建立沿用 New Worktree |
| F | 批次 Revert Hold Commits | 未實作。[上版報告](release-line.zh-TW.md#切版前預覽)提供可貼上的批次指令；圖上的 [Revert commit](../../menu.js) 一次只處理一筆，不讀取 Hold 清單。 |
| G | 衝突處理與中斷恢復 | 已交付：[提示列](../../views/conflict.js)顯示批次進度，只提供[該狀態下安全的動作](release-line.zh-TW.md#g中斷與恢復) |
| H | 上版排除報告 | 已交付：[Release Line 視窗與 Markdown 報告](release-line.zh-TW.md#h上版報告) |
| I | 補回通過 UAT 的 merge | 已交付：[勾選、確認與批次 cherry-pick](release-line.zh-TW.md#fi批次排除與補回) |

本節其他段落只描述 A～D。E～I 見 [Release Line](release-line.zh-TW.md)，其中 F 仍是提案。

## 建立與同步的寫入邊界

- [建立表單](../../refs/tag-form.js) 在檢視前將所選 ref 或唯一的提交 SHA 前綴解析為完整提交 ID，不讓同名十六進位分支改變目標。預設建立附註標籤，需填訊息；也可選輕量標籤。`mktag` 建立的附註**不簽章**，再由 `update-ref --no-deref` 限定只能新增。推送預設關閉；若選擇推送但失敗，本機標籤仍存在。
- [單一標籤操作](../../refs/tag-menu.js) 不提供強制覆寫。Fetch 只在本機名稱空缺時執行，核對這次 `git fetch --porcelain` 回報的 `FETCH_HEAD` 物件與已檢視的遠端 ID，再建立本機 ref，不依賴可能被其他程序改寫的 `FETCH_HEAD` 檔案。Push 只送出指定物件與標籤名。
- 有遠端快照時會重驗端點指紋；推送與遠端刪除要求唯一且相同的 fetch／push URL，並拒絕會把該標籤映射回本機 ref 的 fetch 設定。遠端刪除以**遠端原始物件 ID** 設定 lease。本機與遠端一起刪除只適用於同步標籤；從提交圖發起時先查遠端再確認。先刪遠端，再以預期 ID 刪本機；若本機此時已改變，保留新內容並報告部分成功。遠端操作後需重新查詢狀態。

| 畫面狀態 | 可用的同步動作與失敗後處理 |
| --- | --- |
| Remote only | **Fetch** 不是強制同步。若遠端在查詢後改指其他物件，或本機已出現同名 ref，拒絕安裝；即使物件已抓到也不代表標籤已建立。 |
| Local only、Unknown 或 Unavailable | 選有 remote 且沒有已知 `remoteOid` 的本機列仍可 **Push**。沒有快照時也沒有可比對的舊端點指紋；先 **Check remote** 可看見同名衝突。建立表單若已建好本機標籤，再次送出只重試推送。 |
| Conflict | 可分別刪本機或遠端，沒有一鍵覆寫或雙邊刪除。先核對兩個原始 ID 與發布紀錄，不能只依相同的 commit 決定刪哪邊。 |
| Synced | 可單側或雙側刪除。若無法確認遠端刪除，流程不再刪本機；若已刪遠端但本機核對失敗，重新讀取兩側，不要直接重做雙邊刪除。 |

端點指紋在儲存庫所在機器依工作目錄、remote 名與實際 fetch URL 計算，避免把含憑證的 URL 傳回 UI。進入 Git 執行階段後，除了只刪本機以外，無論操作成功或失敗都會讓該 remote 的快取失效。**Refresh local** 不會重查伺服器。刪除前的檢查與部分成功處理另見[破壞性操作](../safety/destructive-operations.zh-TW.md)。

## Previous Tag 不是清單上一列

[版本選擇](../../refs/tag-versions.js) 從所選提交而非 HEAD 檢查可達性，排除同一提交及清單載入後已移動的候選。版本名優先選同前綴、嚴格較低的最高版本，再考慮其他前綴；數字分段比較，正式版高於同版預發行版，忽略 `+` 建置資訊。非版本名稱優先同一路徑前綴，再看提交時間。找不到合適基準時可用 **Select for Compare** 自行選擇。

[Release Notes](../../refs/release.js) 需兩個指向不同提交的本機標籤。產生前重驗兩端的標籤物件與提交，計算只有目標側可達的提交數；沒有新提交就停止，兩側各有獨立提交則提示分歧。草稿按起點、終點和格式在視窗內分開保存，可在[畫面](../../refs/release-view.js)編輯及複製 Markdown，不會替使用者發布版本。

例如在 `v2.0` 上選 **Compare with Previous Tag**，即使 `v1.9` 數字較大，若它只在未合併的維護分支上，而 `v1.8` 是可達的最高同系列舊版，就會用 `v1.8`。手動選兩個分歧的端點則是另一個問題：版本說明以 `from..to` 取提交，再看兩端的淨差異，不把起點獨有的提交列為新增。產生與取消見 [AI 整合](ai-integration.zh-TW.md)。

## 如何驗證

從專案根目錄執行：

```sh
node --test tests/tag-list.test.mjs tests/tag-git.test.mjs tests/tag-versions.test.mjs tests/hold-create.test.mjs
```

遠端操作測試使用暫存工作區與本機 bare repo。可再用同樣的隔離環境，在同一 commit 分別建立同名、不同訊息的附註標籤。核對 `git rev-parse refs/tags/v2.0 'refs/tags/v2.0^{}'` 與 `git ls-remote --tags origin 'refs/tags/v2.0*'`：兩側原始 ID 應不同，解開後相同。按 **Check remote** 應見 Conflict，且沒有雙邊刪除選項。不要在正式發布用的 remote 製造衝突。

**測試線索：** [狀態合併](../../tests/tag-list.test.mjs) · [標籤鏈、快取、遠端競爭與 Unhold](../../tests/tag-git.test.mjs) · [版本順序、可達性與發布範圍](../../tests/tag-versions.test.mjs) · [Hold 建立、查重與重推](../../tests/hold-create.test.mjs)。
