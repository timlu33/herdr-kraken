# Git Tree 深度盤點與功能發展建議

> 評估日期：2026-12-19。以下介面示意圖與開發計畫為提案，並非已實作功能。

我完整檢視了目前 `git-tree` 的 README、主要 JavaScript 模組、Git 操作邏輯、AI 整合方式及現有 UI 截圖。

以下不是單純列出 Git 還有哪些指令可以做，而是從**日常開發效率、操作安全性、使用者體驗，以及 Herdr + AI Agent 的整合優勢**來評估。

本次為靜態程式碼盤點，沒有修改任何檔案，也沒有執行 Git 操作。

---

# 一、目前 Git Tree 的產品定位

我認為現在的 Git Tree 已經超越單純的 Git Graph Viewer，正在成為一個輕量級的 Git GUI Client。

目前功能可以分成三個層次：

- **Git History Viewer**：瀏覽歷史、分支圖、Commit、Diff。
- **Git Operation Client**：管理分支、提交變更、Rebase、Merge、Stash。
- **AI-native Git Client**：透過 Herdr 現有的 AI Agent 協助 Commit、產生訊息、建立 PR/MR。

其中第三點是最值得繼續發展的特色。

我不建議未來單純以複製 GitKraken、Fork 或 SourceTree 的功能為目標，而是要把 Git Tree 發展成一個：

> 讓開發者可以在同一個工作環境中，管理 Git 歷史、審查 AI 修改的程式碼、控制提交內容，以及管理多個平行開發工作的 Git 工具。

---

# 二、現有功能完整盤點

以下評分是我依照目前程式碼所做的主觀成熟度評估，並非實測數據。

| 功能模組 | 成熟度（滿分 10） | 評價 |
|---|---:|---|
| Git Graph | 9 | 核心功能完整 |
| Commit 詳細資訊 | 8 | 日常使用足夠 |
| Branch 管理 | 7 | 缺少集中管理介面 |
| Remote 操作 | 7 | 基本同步完整 |
| Staging | 8 | 已具備部分暫存能力 |
| Diff Viewer | 7 | 基礎完整，閱讀體驗可提升 |
| Commit 管理 | 8 | 已整合 AI 草稿 |
| Interactive Rebase | 8 | 核心操作完整 |
| Stash 管理 | 6 | 缺少細粒度操作 |
| Worktree 整合 | 7 | 有很大的發展空間 |
| 搜尋與篩選 | 5 | 目前相對陽春 |
| Conflict 處理 | 4 | 可以管理流程，但不能直接解決 |
| AI 整合 | 7 | 已建立良好基礎 |
| 操作復原能力 | 3 | 缺少完整救援機制 |
| Code Review | 4 | 主要仍以單一 Commit 為中心 |

## 2.1 Git Graph

目前已具備：

- 多分支歷史圖。
- Merge 曲線與不同顏色的 Lane。
- HEAD 標記。
- Local Branch、Remote Branch、Tag。
- Stash 節點。
- 多個 Worktree 的 Uncommitted Changes。
- 每次載入 500 筆歷史。
- Virtual List。
- 自動更新與手動 Refresh。
- 鍵盤導航。
- 拖曳分支執行 Rebase、Merge。
- Commit 詳細資訊區域高度調整及記憶。

**評價：這是目前最成熟的模組，不需要大幅重構。**

下一步應該是讓使用者能夠利用這張圖做更多事情，而不是單純增加圖形效果。

## 2.2 Commit 與 Staging

目前已具備：

- Stage / Unstage 單一檔案。
- Stage All / Unstage All。
- Stage 單行。
- Stage Hunk。
- Discard File。
- Discard Hunk。
- Commit staged。
- AI 產生 Commit Message。
- 取消 AI 產生工作。
- 委託 AI 直接 Commit。
- 修改 HEAD Commit Message。
- Git Hook 失敗保留草稿。
- 防止使用已經過期的部分暫存 Patch。

尤其 `partial.js` 已經處理了不少 Git Patch 的特殊情境，包括檔案狀態變動、部分刪除、替換區塊以及不支援的檔案類型。

**評價：已經具備專業 Git Client 的部分核心能力，但部分操作不對稱。**

例如可以 Stage Hunk，卻不能 Unstage Hunk。

## 2.3 Branch 與歷史管理

目前已具備：

- Create Branch。
- Switch Branch。
- Delete Branch。
- Delete Remote Branch。
- Checkout detached HEAD。
- Cherry-pick。
- Revert。
- Soft / Mixed / Hard Reset。
- Merge。
- Rebase。
- Interactive Rebase。
- Pick、Reword、Squash、Drop。
- 拖曳調整 Commit 順序。
- Create / Push / Delete Tag。

**評價：Git 指令覆蓋範圍相當不錯，主要問題是操作入口分散，以及缺少比較、預覽與復原能力。**

## 2.4 Remote 與 AI

目前已具備：

- Fetch All + Prune。
- Pull Fast-forward Only。
- Push。
- 自動建立 Upstream。
- Ahead / Behind 數量。
- Force Push with Lease。
- Force Push 前顯示可能移除的 Commit。
- AI Commit Message。
- AI Commit。
- AI 建立 GitHub PR。
- AI 建立 GitLab MR。
- AI Agent 自動選擇。

這些能力已經讓 Git Tree 與一般 CLI Git 操作產生明顯差異。

---

# 三、我最推薦新增的功能排名

評估依據：

- 日常使用頻率。
- 能否減少切換 Terminal 或 IDE。
- 能否降低 Git 操作風險。
- 是否能重用現有程式碼。
- 是否能發揮 Herdr 的特色。

開發成本是相對估算，不代表實際工期。

| 排名 | 功能 | 推薦程度 | 開發成本 | 優先級 |
|---:|---|---:|---|---|
| 1 | Compare Commits / Branches | 10 | 中 | P0 |
| 2 | File History | 10 | 中 | P0 |
| 3 | Unstage Hunk / Line | 10 | 中 | P0 |
| 4 | Branch Manager | 10 | 中 | P0 |
| 5 | Reflog / Recovery Center | 10 | 中 | P0 |
| 6 | Commit Message 草稿保存 | 10 | 低 | P0 |
| 7 | Git Blame | 9.5 | 中 | P1 |
| 8 | 進階搜尋與篩選 | 9.5 | 中 | P1 |
| 9 | Side-by-side Diff | 9.5 | 高 | P1 |
| 10 | Worktree Manager | 9.5 | 中高 | P1 |
| 11 | AI Code Review | 9.5 | 中高 | P1 |
| 12 | Conflict Resolver | 9.5 | 高 | P1 |
| 13 | Stash Manager | 9 | 中 | P1 |
| 14 | 多選 Commit 操作 | 9 | 中高 | P1 |
| 15 | Amend Staged Changes | 9 | 低至中 | P1 |
| 16 | [GitLab MR / GitHub PR：分支右鍵與狀態整合](#16-git-provider-integration) | 9 | 中至中高 | P0（右鍵）／P1（狀態） |
| 17 | Commit 操作預覽 | 9 | 中高 | P1 |
| 18 | Interactive Rebase 進階功能 | 8.5 | 中 | P2 |
| 19 | Branch Cleanup | 8.5 | 中 | P2 |
| 20 | AI Commit Split | 8.5 | 高 | P2 |
| 21 | Git Bisect | 8 | 中高 | P2 |
| 22 | Remote Manager | 8 | 中 | P2 |
| 23 | Git Operation History | 8 | 中 | P2 |
| 24 | Image Comparison | 8 | 中 | P2 |
| 25 | Git Statistics | 6 | 中 | P3 |

---

# 四、P0：我認為最值得立即開發的功能

除了以下六項，另將 [Git Provider 整合的第一階段](#16-git-provider-integration)列為 P0：從分支右鍵直接開啟對應的 GitLab MR 或 GitHub PR，不必等到 AI 工作流程完成。

## 01. Compare Commits / Branches

**已實作。** 現在可從 Git Graph 比較兩筆 Commit、分支、Tag、HEAD 或目前的 Working Tree，不必 checkout。可用來回答：

- 這個 Feature Branch 相對於 develop 改了什麼？
- 這兩個版本之間有什麼差異？
- 這個 MR 實際會帶入哪些程式碼？
- 今天 AI 完成的所有 Commit，合計修改了什麼？
- 某個 Tag 到另一個 Tag 之間有哪些改動？

### 操作方式

在 Commit 右鍵新增：

- `Select for compare`
- `Compare with selected`
- `Compare with HEAD`
- `Compare with working tree`
- `Compare with branch…`

也支援按住 Cmd 或 Ctrl 依序點兩筆 Commit；第一筆以 SHA 固定。視窗內可搜尋兩端的本地分支、遠端追蹤分支與 Tag、交換方向、逐檔瀏覽或請 Agent 審查。

### 建議介面

![版本與分支比較示意圖](assets/git-tree-assessment/compare.svg)

### 比較模式

| 模式 | Git 語意 | 使用情境 |
|---|---|---|
| Direct Compare | `git diff A B` | 直接比較兩個版本 |
| Merge Base Compare | `git diff A...B` | 查看 Feature Branch 引入的變更 |

Commit 數只計右側獨有的 `A..B`。Working Tree 僅支援 Direct，包含 staged、unstaged 及未被忽略的 untracked 檔案。未追蹤檔案按需載入，不計入總增刪行數。比較視窗共用原有的唯讀文字差異和圖片預覽。

---

## 02. File History

**A～E 已實作**：從 Commit、Staging 或 Compare 的檔案選單進入。可查詢：

> 這個檔案過去被哪些 Commit 修改過？

### 建議功能

在 Commit 的檔案清單與 Staging Popup 的檔案上增加右鍵：

- `File History`
- `Blame`
- `Open in Editor`
- `Copy File Path`
- `Copy Relative Path`
- `Compare with HEAD`
- `Restore this version...`

開啟 File History 後，顯示該檔案的歷史紀錄。

![單一檔案歷史示意圖](assets/git-tree-assessment/file-history.svg)

### 進階需求

- 支援追蹤 Rename 前的歷史。
- 比較任意兩個歷史版本。
- 查看該版本完整檔案。
- 將歷史版本還原至 Working Tree。
- 跳回 Git Graph 對應的 Commit。

這對除錯、追蹤 Regression 和理解舊程式碼非常有價值。

---

## 03. Unstage Hunk / Line

這是目前 Staging 功能最明顯的缺口。

| 操作 | 目前支援 |
|---|---|
| Stage File | 有 |
| Unstage File | 有 |
| Stage Hunk | 有 |
| Unstage Hunk | 無 |
| Stage Line | 有 |
| Unstage Line | 無 |
| Discard File | 有 |
| Discard Hunk | 有 |
| Discard Line | 無 |

### 實際痛點

假設 AI 修改了一個檔案，其中有五個 Hunk。

你已經 Stage 了四個，後來發現其中一個不應該提交。

目前只能：

1. Unstage 整個檔案。
2. 重新打開 Unstaged Diff。
3. 再挑選正確的三個 Hunk。

這不符合已經具備精細 Stage 能力的操作體驗。

### 建議新增

在 Staged Diff 裡面提供：

- `Unstage this hunk`
- `Unstage this line`
- `Unstage selected lines`

在 Unstaged Diff 裡增加：

- `Stage selected lines`
- `Discard selected lines`

技術上可以延伸目前 `partial.js` 的 Patch 建構與驗證機制，但必須正確區分 HEAD、Index、Working Tree 三個版本，不能直接把現有 Stage 邏輯反轉使用。

**這項功能完成後，Staging 才算真正完整。**

---

## 04. Branch Manager

目前 Git Tree 的 Branch 操作主要依賴圖上的標籤。

當 Repo 有數十個甚至數百個 Branch 時，會產生幾個問題：

- 很難找到特定 Branch。
- Branch 的 Commit 可能不在已載入的 500 筆內。
- 難以判斷哪些 Branch 已經合併。
- 不容易知道 Branch 被哪個 Worktree 使用。
- 不方便 Rename。
- 同一筆 Commit 上存在多個 Branch 時，操作容易混淆。

### 建議設計

點擊標題列目前的 Branch 名稱，打開 Branch Manager Popup，而不是永久增加另一個 Sidebar。

![分支管理示意圖](assets/git-tree-assessment/branches.svg)

### Branch 右鍵功能

- Checkout。
- Rename。
- Delete。
- Create Branch From Here。
- Create Worktree。
- Compare with Current Branch。
- Merge into Current Branch。
- Rebase Current Branch onto This。
- Set Upstream。
- Pin / Unpin。
- Copy Branch Name。
- Open PR / MR。
- Show in Graph。

### 額外推薦

支援最近使用的 Branch：

- Recently Checked Out。
- Switch to Previous Branch。
- Favorite Branches。

**這項功能可以明顯提升大型 Repo 的使用體驗，而且不需要破壞現有 Git Graph 的簡潔性。**

---

## 05. Reflog / Recovery Center

這是我認為目前最重要的安全性功能。

Git Tree 已經可以執行相當多會改寫歷史的操作：

- Reset Hard。
- Interactive Rebase。
- Drop Commit。
- Amend。
- Delete Branch。
- Force Push。
- Drop Stash。

但目前沒有集中式的救援介面。

### 建議新增 Recovery Center

![歷史復原中心示意圖](assets/git-tree-assessment/recovery-center.svg)

### 建議具備

- 查看 HEAD Reflog。
- 查看指定 Branch Reflog。
- 顯示操作時間與類型。
- 比較操作前後差異。
- 找回被 Reset 的 Commit。
- 找回 Rebase 前的 Commit。
- 從舊版本建立 Recovery Branch。
- 危險操作前建立可選的安全快照。

### 重要設計原則

預設復原方式應該是：

**Recover as New Branch，而不是直接 Reset Hard。**

因為使用者可能在誤操作之後又做了其他修改。

另外，Reflog 並不能救回所有資料。未提交、未暫存且已被刪除的檔案，不能依靠 Reflog 保證復原。這需要另外設計 Working Tree 快照機制。

---

## 06. Commit Message 草稿自動保存

這是一個成本相對低，但是每天都會感受到的功能。

目前 `work.js` 使用 `TextareaState` 保存訊息，關閉 Popup 時會釋放狀態。

這代表使用者：

- 自己打了一段 Commit Message。
- AI 產生了一段完整訊息。
- 想暫時關閉 Popup 查看其他東西。
- 不小心點擊 Popup 外部。

重新打開時，原本的訊息沒有持久化保存。

### 建議行為

- 編輯時自動保存草稿。
- AI 產生成功時自動保存。
- 關閉 Popup 不清除。
- 重新開啟自動還原。
- Commit 成功才清除。
- 提供 `Clear draft`。
- 保留最近幾次使用過的 Commit Message。

草稿應以 Machine、Repository、Worktree、Branch 區分，避免不同工作的訊息互相污染。

如果草稿對應的 Staged Changes 已經改變，則顯示提醒：

> Staged changes have changed since this message was generated.

這項功能應該優先於更多 AI 自動化功能。

---

# 五、P1：能讓 Git Tree 升級成完整 Git Client 的功能

## 07. Git Blame

已整合至 File History 與檔案右鍵選單。以選定的已提交版本追溯，工作目錄預設使用 HEAD；不將尚未提交的修改歸給歷史作者。

### 功能需求

- 每一行顯示最後修改的 Commit。
- 作者。
- 修改日期。
- 相對時間。
- 相同 Commit 的連續行合併顯示。
- 點擊 Commit 跳到 Git Graph。
- 查看該行修改前的版本。
- Ignore Whitespace。
- AI Explain This Change。

尤其最後一點非常適合 Herdr。

使用者不只可以知道誰改了這行，也可以請 AI 根據 Commit、Diff 和上下文解釋這次修改的原因。

---

## 08. 進階搜尋與篩選

目前 `main.js` 的 `matches()` 是針對已載入的資料進行字串比對。

支援的是：

- Commit Subject。
- Author。
- Hash。
- Ref。

這意味著超出目前載入範圍的 Commit，即使存在也可能搜尋不到。

### 建議擴充搜尋語法

| 搜尋內容 | 效果 |
|---|---|
| `author:Tim` | 指定作者 |
| `branch:develop` | 指定分支 |
| `file:LoginViewModel.kt` | 修改過這個檔案的 Commit |
| `path:app/src/main` | 指定資料夾 |
| `after:2026-01-01` | 指定日期之後 |
| `before:2026-02-01` | 指定日期之前 |
| `message:payment` | 搜尋完整 Commit Message |
| `is:merge` | 只看 Merge Commit |
| `is:unpublished` | 尚未推送的 Commit |
| `is:stash` | 只看 Stash |
| `diff:loginUser` | 搜尋修改內容中的關鍵字 |

也可以組合使用：

```text
author:Tim file:LoginViewModel.kt after:2026-01-01
```

### 額外提供快速篩選

- Hide Merge Commits。
- First Parent Only。
- My Commits。
- Unpushed Commits。
- Current Branch Only。
- Hide Remote Branches。
- Hide Tags。
- Hide Stashes。
- Hide Other Worktrees。

我會保留目前輸入即時搜尋的方式，另外提供 Search All History，避免每輸入一個字元就執行昂貴的 Git 查詢。

---

## 09. Side-by-side Diff

目前 `diff.js` 採用 Unified Diff。

對一般修改很方便，但遇到程式碼重構、大量取代或 Kotlin Compose Layout 調整時，左右比較會更容易閱讀。

![左右並排差異示意圖](assets/git-tree-assessment/side-by-side-diff.svg)

### 同時建議加入

- Word-level Diff：同一行內標示真正改變的文字。
- Syntax Highlighting。
- Ignore Whitespace。
- 搜尋 Diff 內容。
- Previous / Next Hunk。
- 展開未修改的上下文。
- 複製程式碼。
- Open in Editor at Line。
- 顯示完整檔案。
- 自動換行。
- 記住使用者偏好的 Diff Mode。

其中我會把 **Word-level Diff 的優先程度放得比 Side-by-side 更高**，因為它在狹窄的 Panel 中也很好用。

---

## 10. Worktree Manager

這是最適合 Herdr 的功能之一。

現在 Git Tree 已經可以：

- 顯示其他 Worktree 的修改狀態。
- 開啟其他 Worktree 的 Staging Popup。
- 當 Branch 已經被其他 Worktree 使用時，嘗試切換到對應的 Herdr Tab。
- 部分整合 Herdr 內建的 Worktree 移除功能。

但還沒有完整的集中式管理介面。

### 建議設計

![Worktree 管理示意圖](assets/git-tree-assessment/worktrees.svg)

### 每個 Worktree 顯示

- Branch。
- Folder。
- HEAD。
- Changed Files 數量。
- Ahead / Behind。
- 是否有衝突。
- 對應 Herdr Space / Tab。
- 正在執行的 AI Agent。
- Agent 工作狀態。

### 可以直接執行

- Create Worktree。
- Open Worktree。
- Jump to Agent。
- Review Changes。
- Compare with Main Branch。
- Open Terminal。
- Remove Worktree。
- Prune Missing Worktrees。

最重要的是：**不需要重新實作 Herdr 已經提供的 Worktree 建立與刪除流程。**

可以直接整合現有的 `worktree` mod。

---

## 11. AI Code Review

目前 AI 的功能主要集中在「幫我把工作提交出去」。

下一步應該擴展到：

> 在提交出去之前，先幫我檢查工作內容。

### 建議提供不同 Review Scope

| 入口 | AI Review 範圍 |
|---|---|
| Uncommitted Changes | 所有未提交變更 |
| Staged Files | 即將提交的變更 |
| Commit | 指定 Commit |
| Compare | 兩個版本之間的變更 |
| Branch | 相對目標分支的完整變更 |
| Worktree | 指定 Worktree 的修改 |

### Review 結果

不只是將 Prompt 丟到 AI Terminal，而是像目前 AI Commit Message 一樣，把結構化結果送回 Git Tree。

例如：

![AI 程式碼審查示意圖](assets/git-tree-assessment/ai-code-review.svg)

### 我會特別要求

- Review 預設唯讀。
- AI 不得自行修改程式碼。
- 點擊問題可以跳到對應 Diff 行號。
- 使用者可以逐項要求 AI 修正。
- 可以標記已處理或忽略。
- 如果檔案內容已經改變，舊 Review 結果必須標示為過期。

現有的 `ai-draft.js` 已經建立了 AI 請求、結構化 JSON 結果、Timeout、取消等基礎，值得抽出共用機制。

**這個功能會是 Git Tree 與一般 Git GUI 最大的差異之一。**

---

## 12. Conflict Resolver

目前遇到 Conflict 時，可以：

- 顯示 Conflict Banner。
- Open Changes。
- Continue。
- Abort。

但真正解決衝突仍然必須前往其他編輯器。

### 建議提供 Three-way Merge

![衝突解決示意圖](assets/git-tree-assessment/conflict-resolver.svg)

支援：

- Accept Current。
- Accept Incoming。
- Accept Both。
- 手動編輯結果。
- Previous / Next Conflict。
- AI 建議解決方案。
- 預覽結果。
- Save & Stage。

### 開發時需要注意

Rebase 情境下的 ours / theirs 與一般 Merge 的直覺不同。

不能只顯示 Current / Incoming，應盡可能顯示實際來源的 Branch、Commit 與操作類型，避免使用者選反。

這項開發成本較高，但會大幅提升 Git Tree 的獨立使用能力。

---

# 六、其他值得新增的 Git 操作

## 13. Stash Manager

目前已支援 Stash All、Apply、Pop、Drop，以及修改 Stash Message。

值得補充：

| 功能 | 用途 |
|---|---|
| Stash with Message | 建立時直接命名 |
| Stash Selected Files | 只收指定檔案 |
| Stash Staged Changes | 只收已暫存內容 |
| Keep Staged Changes | 保留 Index 中的變更 |
| Include Untracked | 自行選擇是否包含 |
| Apply Selected Files | 部分還原 Stash |
| Create Branch from Stash | 在原始基準上繼續工作 |
| Compare Stash with HEAD | 確認差異 |
| Stash List | 不受 Graph 載入範圍限制 |

我特別推薦 **Stash Selected Files**。

當多個工作混在同一個 Working Tree 時，這比全部 Stash 更實用。

---

## 14. 多選 Commit 操作

支援：

- Cmd + Click：不連續多選。
- Shift + Click：範圍選取。
- Cmd + A：在適當焦點下全選。

多選後可以：

- Cherry-pick Selected Commits。
- Revert Selected Commits。
- Squash Selected Commits。
- Copy Commit SHAs。
- Copy Commit Messages。
- Export Patch。
- Compare First and Last。
- Ask AI to Summarize。

需要注意 Cherry-pick 的執行順序，不應直接使用畫面由上到下的順序。線性歷史通常應由舊到新套用，複雜歷史則需要先顯示執行順序讓使用者確認。

---

## 15. Amend Staged Changes

目前 HEAD 的 Amend 是：

```bash
git commit --amend --only -m <message>
```

它只改訊息，不會把 Staged Changes 加入上一筆 Commit。

這個設計很好，應該保留。

但 Staging Popup 可以另外提供：

- `Commit staged`
- `Amend previous commit`
- `Amend without changing message`

例如剛 Commit 完，才發現少了一個檔案，不需要重新執行 Interactive Rebase。

如果上一筆 Commit 已經推送，則應明確提示後續可能需要 Force Push。

---

## 16. Git Provider Integration

**決策：優先使用 `glab` 和 `gh`，第一版不提供 PAT 輸入欄位，也不需要新增帳號設定頁。** 公司專案使用 GitLab、個人專案使用 GitHub 時，切換 Repo 就能沿用對應主機的 CLI 登入狀態，不必在 Git Tree 再登入一次。

第 1 階段已將「查看既有 MR / PR」與委託 AI 建立請求分開。查看不會切換分支、Push 或建立請求。第 2 階段暫緩；第 3 階段聚焦原生建立流程，審查交由 MR Review Center。第 4 階段仍是提案。

### 第 1 階段（P0，已實作）：分支右鍵與 CLI 認證

使用者若已登入，可直接使用。尚未登入時，在 Repo 所在機器的 Terminal 執行對應指令即可：

| 使用情境 | 登入範例 | 分支右鍵主要操作 |
|---|---|---|
| 公司自架 GitLab | `glab auth login --hostname gitlab.company.com` | `View MR on GitLab`、`Copy MR URL` |
| GitLab.com | `glab auth login --hostname gitlab.com` | `View MR on GitLab`、`Copy MR URL` |
| 個人 GitHub | `gh auth login --hostname github.com` | `View PR on GitHub`、`Copy PR URL` |

**如何找到正確的 MR / PR**

1. 遠端分支使用被點選的 Remote；本地分支優先使用其 Upstream 指向的 Remote 和遠端分支名稱。若無 Upstream 且有多個可能的 Remote，讓使用者選擇，不直接假設是 `origin`。
2. 解析 SSH、HTTPS Remote URL，保留完整專案路徑（包含 GitLab 子群組）。辨識自架 GitLab 時比對 CLI 已設定的主機，不能只看網域是否包含 `gitlab`。無法判斷時可指定不含憑證的 Host 與 Provider 對應。
3. 開啟分支右鍵選單時才查詢；若有多個可能的分支或 Remote，先由使用者選擇。批次取得專案與上游專案開啟中的請求，依來源專案識別碼及來源分支比對，排除其他 Fork 的同名分支。
4. 在 Herdr 遠端工作時，於 Repo 所在機器執行 CLI；只將結果中的網頁連結交給本機瀏覽器開啟，或複製到本機剪貼簿。
5. 同一機器、工作目錄、Remote、Provider、主機及專案的分支共用 **1 小時**記憶體快取，包含空結果。並行查詢共用同一次載入；到期後下次開選單才重查，不做背景輪詢。查詢失敗不快取；偵測到登入失效時清除該機器上相同 Provider 與主機的快取。
6. Push 成功、遠端追蹤分支變動、委託 AI 建立請求及 Agent 結束工作時，清除相關快取。若從網頁異動請求或切換 CLI 帳號，按 Git Tree 的 **↻** 清除目前 Repo 快取，再開分支選單即可重查。

| 查詢結果 | 操作行為 |
|---|---|
| 一筆開啟中的 MR / PR（含 Draft） | 直接開啟或複製該筆連結。 |
| 多筆開啟中的 MR / PR | 列出編號、標題、目標分支及 Draft 狀態，讓使用者選擇。 |
| 已關閉、已合併、未推送或查無開啟中的請求 | 隱藏 `View` 和 `Copy` 請求選項，保留分支、Commit 和 Repo 網頁連結。 |
| CLI 未安裝、未登入或認證過期 | 顯示對應機器、主機與可複製的安裝或登入指令。 |
| 權限不足、網路或 API 錯誤 | 顯示可重試的錯誤，與「查無紀錄」分開；基本 Git 功能照常使用。 |

同時提供 `Open Branch in Browser`、`Open Commit in Browser` 和 `Open Repository in Browser`。能從已辨識的 Remote 直接組出網頁連結時，不強制安裝 CLI。保留既有的 `Ask AI to create…` 選項，與唯讀操作分開。

### 第 2 階段（P1，暫緩）：在 Graph 顯示狀態

- 在分支標籤旁選擇性顯示 GitLab `!123` 或 GitHub `#123`。點擊開啟網頁，Hover 預覽標題、作者與目標分支。
- 詳細資訊視窗顯示 Draft、Open、Merged、Closed、Approved、Changes Requested 等適用狀態，以及 Pipeline / Actions 的執行中、成功或失敗狀態。提供 `View Pipeline` 和 `Compare with Target Branch`。
- 沿用右鍵選單的一小時快取，增加帳號隔離。Graph 與選單共用結果，不將網路請求放進每兩秒的 Git 輪詢，也不逐一查詢各分支。

### 第 3 階段（已實作）：建立 MR / PR

- **3A**：右鍵來源分支，若查無開啟中的請求，可直接選擇目標分支並建立 MR / PR（含 Draft）。需要推送時另行確認，送出前重新檢查分支版本與重複請求，不使用快取判定是否能寫入。
- **3B**：支援目標分支的範本、AI 產生標題與描述、本機自動保存表單。AI 草稿不會直接送出；原有的全權委託建立選項獨立保留。
- **3C**：可指定 Assignees、Reviewers、Labels 與 Milestone，GitLab 依專案設定提供 Squash 與合併後刪除來源分支。
- **3D**：支援自訂目標分支規則、記住上次選擇，建立前可查看以 merge base 為起點的完整提交差異。
- Review Comments、Checkout MR / PR 與 AI 審查不在此流程內，避免與 MR Review Center 重複。

### 第 4 階段（P3，暫緩）：重新評估認證方式

只有當 CLI 無法滿足具體使用情境時，才評估直接輸入 Personal Access Token（PAT）或支援其他 Provider。若 CLI 足夠，可略過此階段。

目前規劃由 CLI 負責認證與憑證儲存，實際儲存方式取決於 CLI 和系統設定。Git Tree 不讀取、保存或轉交 Token 給 AI，不將憑證寫入設定檔、`localStorage` 或日誌。若未來新增 PAT，必須先確認安全的輸入與系統憑證儲存機制，不以明文檔案替代。

### 實作邊界

`main.js` 和 `menu.js` 只處理顯示與互動。由 `providers/` 統一提供認證狀態、查找 MR / PR、取得網頁連結與查詢 CI 狀態的介面。優先使用 `glab`、`gh` 的結構化輸出；高階指令不足時，用 `glab api` 或 `gh api` 沿用既有登入狀態，不必取出 PAT。兩個 Provider 都回傳一致的編號、標題、網址、來源專案、來源與目標分支及狀態，讓 UI 不必解析各平台的原始回應。

---

## 17. 操作前的影響預覽

目前危險操作大多使用再次點擊確認。

這是好的開始，但還可以再提升。

例如執行 Hard Reset 前，應該讓使用者知道：

```text
Reset feature/login to 8cf3812

3 commits will be removed from this branch.
5 modified files will be discarded.
2 staged files will be discarded.

[View affected files]

[ ] Create recovery snapshot

Cancel                          Reset Hard
```

同樣適用於：

- Reset。
- Rebase。
- Merge。
- Branch Delete。
- Discard All。
- Force Push。
- Stash Drop。

我更偏好**讓使用者知道會失去什麼，而不是只問一次「你確定嗎？」**。

---

## 18. Interactive Rebase 進階功能

現有功能已經不錯，可以再補：

| 功能 | 說明 |
|---|---|
| Fixup | 合併 Commit，不保留被合併的訊息 |
| Edit | 暫停並允許手動修改 |
| Autosquash | 自動排列 fixup / squash |
| Edit Squash Message | 合併時直接編輯最終訊息 |
| Preview Result | 執行前預覽最終 Commit 順序 |
| Reset Changes | 還原尚未執行的調整 |
| Skip Commit | 在適用的停滯狀態略過目前 Commit |
| Rebase Progress | 顯示進度與剩餘 Commit |
| Preserve Merges | 進階支援保留 Merge 結構 |

其中 Fixup、Edit Squash Message、Preview Result 是我最推薦先加入的三項。

---

## 19. Branch Cleanup

適合大型團隊與長期開發的 Repo。

集中列出：

- 已合併至指定目標分支的 Branch。
- Upstream 已不存在的 Branch。
- 長期未修改的 Branch。
- 沒有 Upstream 的 Branch。
- 仍有未推送 Commit 的 Branch。
- 正被其他 Worktree 使用的 Branch。

可以多選後批次刪除。

但不應該直接把「長期未使用」判定為「可以安全刪除」。

應預設保護：

- 目前所在 Branch。
- Main / Master。
- Develop。
- 使用者指定的 Protected Branch。
- 其他 Worktree 正在使用的 Branch。
- 有未合併 Commit 的 Branch。

---

# 七、最值得發展的 AI 特色功能

如果這個專案只是要做另一個 Git Graph，我認為目前已經相當接近了。

但如果希望它成為一個具有獨特價值的 Herdr Mod，下面這些功能更值得考慮。

## 20. AI Commit Split

這是我個人非常看好的功能。

AI Agent 一次完成工作後，很容易留下大量混合變更：

- 新功能。
- Bug Fix。
- 重構。
- 測試。
- README。
- 順手修改的程式碼格式。

現在通常需要人工逐一挑選和 Stage。

可以讓 AI 先提出 Commit 拆分計畫：

![AI 拆分提交計畫示意圖](assets/git-tree-assessment/ai-commit-planner.svg)

使用者可以：

- 修改每一組 Commit Message。
- 移動檔案到其他 Commit。
- 移動 Hunk 到其他 Commit。
- 合併兩組 Commit。
- 逐組檢查 Diff。
- 逐筆確認提交。

### 核心原則

AI 負責提出拆分建議，Git Tree 負責驗證和實際套用。

不要讓 AI 在背景自行執行一連串 Stage 和 Commit。

這樣才能保證使用者看到的內容，就是實際提交的內容。

---

## 21. AI Explain Commit

在任何 Commit 右鍵增加：

- Explain This Commit。
- Summarize Changes。
- Explain Why This Changed。
- Analyze Impact。
- Identify Potential Regression。

特別適合：

- 接手其他同事的程式碼。
- 理解半年前的 Commit。
- 查看大型重構。
- 理解 Merge Commit。
- 查詢特定功能的歷史演進。

---

## 22. AI Release Notes

選取兩個 Tag 或兩個版本：

```text
v2.8.0 → v2.9.0
```

AI 自動整理：

- New Features。
- Improvements。
- Bug Fixes。
- Breaking Changes。
- Internal Changes。
- Related Jira Tickets。
- Contributors。

支援輸出：

- Markdown。
- GitLab Release Notes。
- GitHub Release Notes。
- 給 QA 的測試重點。
- 給非工程人員閱讀的版本摘要。

這個功能可以直接建立在 Compare 功能之上。

---

## 23. AI Agent 選擇器

目前 `ai-commit.js` 是自動選擇 Agent。

我會建議允許使用者手動指定：

```text
Ask AI for commit message             ⌄

  OMP          t12    Idle
  Claude Code  t18    Working
  Codex        t23    Idle
```

推薦功能：

- 顯示 Agent 所在資料夾。
- 顯示 Agent 狀態。
- 顯示所在 Space / Tab。
- 記住偏好 Agent。
- 工作中的 Agent 需要額外提醒。
- 支援不同工作使用不同 Agent。

例如：

- OMP 負責開發。
- Claude 負責 Review。
- Codex 負責 Commit Message。

這會比永遠把請求送到目前聚焦的 Agent 更有彈性。

---

# 八、我在現有程式碼中發現值得優先改善的地方

除了新增功能，我認為有幾個既有設計應該先強化。

以下是從原始碼判斷出的風險，不代表已在實際環境中重現。

## 8.1 Stash Message 修改存在資料遺失風險

**優先級：P0**

位置：`main.js:520-558`

目前修改 Stash Message 的流程是：

1. 讀取所有 Stash。
2. 建立修改訊息後的新 Commit Object。
3. 刪除 `refs/stash`。
4. 逐筆重新建立整個 Stash Stack。

如果第三步成功、第四步中途失敗，部分原有 Stash 可能不再出現在正常 Stash List 中。

另一個情境是其他 Terminal 剛好在這段期間建立新 Stash。

### 建議

- 修改前建立可復原的完整備份。
- 確認原本的 Stash Stack 沒有被其他程序改變。
- 失敗時提供明確復原流程。
- 不要讓單純修改名稱的操作危及整個 Stash Stack。

我會把這件事排在任何新的 Stash 功能之前。

---

## 8.2 AI Message 與實際 Staged Changes 可能不同步

**優先級：P0**

位置：

- `work.js:60-94`
- `ai-draft.js:13-40`
- `work-git.js:43-52`

目前 AI 草稿是根據 Agent 讀到的 Staged Changes 產生。

但 AI 產生期間，其他 Terminal 或 Agent 仍然可能改變 Index。

最終可能出現：

- AI 描述的是修改 A。
- 真正 Commit 的是修改 A + B。

### 建議

建立 Staged Snapshot Fingerprint，在以下時間點進行比對：

- 開始產生 AI 草稿時。
- AI 回傳草稿時。
- 執行 Commit 時。

如果不一致，保留草稿，但提示使用者重新確認。

---

## 8.3 Force Push 應綁定預覽時的遠端版本

**優先級：P0**

位置：`force.js:17-29`、`force.js:40-57`

目前已使用：

```bash
git push --force-with-lease
```

這比一般 Force Push 安全很多。

但是在 Force Push Dialog 開啟期間，如果其他程序執行 Fetch，Remote Tracking Ref 可能改變，導致使用者預覽的遠端狀態與真正執行時的 Lease 基準不一致。

建議：

- 記住開啟對話框時的 Local HEAD。
- 記住當時的 Remote Commit SHA。
- 明確指定推送的 Remote 與 Branch。
- 執行時使用預覽當下的遠端 SHA 作為 Lease 條件。
- 狀態改變後要求重新預覽。

尤其 Herdr 是多 Terminal、多 Agent 同時執行的環境，這點更重要。

---

## 8.4 Stage All 可能將尚未解決的衝突標記為已解決

**優先級：P0**

位置：`work-git.js:100-109`、`work.js:161-183`

目前 Stage All 使用：

```bash
git add --all -- .
```

當存在衝突檔案時，這可能把仍然含有 Conflict Marker 的檔案加入 Index。

Git 隨後可能認為衝突已處理完成。

### 建議

- 有衝突時，Stage All 預設排除 Conflict Files。
- 衝突檔案改用明確的 `Mark as Resolved`。
- 如果仍包含疑似 Conflict Marker，要求使用者再次確認。
- 將一般 Stage 與解決衝突分成不同的操作語意。

---

## 8.5 Git Graph 搜尋不涵蓋完整歷史

**優先級：P1**

位置：`main.js:223-227`、`main.js:277-280`

目前搜尋範圍是畫面已載入的 Rows。

使用者可能把 `no match` 理解成整個 Repo 都沒有符合的 Commit。

建議至少先改成：

```text
No matches in 500 loaded commits

[Search all history]
```

這項改善成本相對低，但能避免誤解。

---

## 8.6 效能與大型 Repo

**優先級：P1**

位置：`main.js:298-315`、`main.js:350-412`

目前設計已經有不少不錯的效能考量：

- 使用 Virtual List。
- Git 讀取使用 `--no-optional-locks`。
- 本地使用 Folder Watch。
- 視窗不在前景時停止部分輪詢。
- 限制初次載入歷史數量。

但仍有幾個值得改善的地方：

- 每兩秒讀取完整 Ref 名稱與 SHA。
- 工作目錄狀態變更時，可能重新載入整份 History。
- Load More 不是只讀下一批，而是增加上限後重新讀取。
- 多 Worktree 的狀態更新可能產生較多 Git Process。
- Staging 檔案清單目前會建立所有檔案的 UI 元素。
- Diff 顯示雖然有 5000 行限制，但仍然先取得完整 Git 輸出。

### 建議

將更新機制拆成：

- History Refresh。
- Ref Refresh。
- Working Tree Refresh。
- Worktree Refresh。
- Selected Commit Refresh。

Working Tree 只修改一個檔案時，不應該為此重新處理所有 Commit History。

這個改善對大型 Android Repo、Monorepo 與 Remote Machine 特別有意義。

---

# 九、UI / UX 方面推薦的小功能

這一區的功能個別看起來不大，但能顯著提升每天的操作效率。

| 功能 | 推薦程度 | 成本 |
|---|---|---|
| Copy Branch Name | 極高 | 低 |
| Copy Commit Message | 極高 | 低 |
| Copy Short SHA | 極高 | 低 |
| Copy File Path | 極高 | 低 |
| Reveal in Finder | 高 | 低 |
| Open in Editor | 極高 | 低至中 |
| Jump to HEAD | 極高 | 低 |
| Switch Previous Branch | 極高 | 低 |
| Pin Repository | 極高 | 低至中 |
| Pin Branch | 高 | 低 |
| Recent Branches | 高 | 低 |
| Commit Message History | 高 | 低 |
| Diff 搜尋 | 極高 | 中 |
| Next / Previous Hunk | 極高 | 低至中 |
| Ignore Whitespace | 極高 | 低至中 |
| 檔案清單 Tree / Flat 切換 | 高 | 中 |
| 檔案清單搜尋 | 極高 | 低 |
| Staging 多選檔案 | 極高 | 中 |
| 顯示完整 Commit 時間 | 高 | 低 |
| Toggle Relative / Absolute Date | 高 | 低 |
| Commit Bookmark | 中 | 低 |
| Sticky HEAD | 高 | 中 |
| 快捷鍵說明 Popup | 高 | 低 |
| 可自訂 Git Tree 設定 | 高 | 中 |
| 自訂 Diff 視窗大小與位置記憶 | 高 | 中 |

### 特別推薦：Pin Repository

目前 Git Tree 根據 Focused Pane 的 cwd 自動切換 Repo。

這在一般情況很好用，但有時候使用者可能希望：

- Git Tree 固定查看 Repo A。
- Terminal 切到 Repo B。
- 比較不同 Worktree。
- 切換 Agent 時仍保留原本的 Git Graph。

只要在標題列增加 Repository Lock，就能改善這個情境。

而且它比重新開啟一個 Git Tree Tab 更符合保持工作上下文的需求。

---

# 十、程式架構上的建議

以目前的功能規模來說，已經開始需要考慮模組責任劃分。

目前 `main.js` 有約 1,200 行，同時負責：

- Repository 定位。
- Git 指令執行。
- 狀態輪詢。
- Worktree 狀態。
- Graph Layout。
- Graph Drawing。
- Search。
- Remote 操作。
- Commit 詳細資料。
- Amend。
- Stash Message。
- Keyboard。
- Drag and Drop。
- Conflict Banner。

如果繼續加入 Compare、File History、Blame、Branch Manager，會逐漸難以維護。

我會建議未來依照功能開發進度，逐步整理成以下結構，而不是現在就進行一次全面重寫。

```text
git-tree/
├── main.js
├── mod.json
│
├── git/
│   ├── client.js
│   ├── history.js
│   ├── branches.js
│   ├── worktree.js
│   ├── staging.js
│   ├── partial.js
│   ├── stash.js
│   ├── remote.js
│   ├── compare.js
│   └── reflog.js
│
├── providers/
│   ├── index.js        # 選擇 Provider、提供共用操作
│   ├── remote.js       # 解析主機、專案路徑與追蹤分支
│   ├── gitlab.js       # glab / glab api
│   ├── github.js       # gh / gh api
│   └── cache.js        # MR / PR 查詢快取（第 1 階段）
│
├── graph/
│   ├── layout.js
│   ├── render.js
│   ├── interaction.js
│   └── search.js
│
├── views/
│   ├── menu.js
│   ├── diff.js
│   ├── work.js
│   ├── rebase.js
│   ├── force.js
│   ├── compare.js
│   ├── branches.js
│   ├── history.js
│   └── recovery.js
│
├── ai/
│   ├── agent.js
│   ├── request.js
│   ├── commit.js
│   ├── review.js
│   └── split.js
│
└── ui/
    ├── button.js
    ├── dialog.js
    └── file-list.js
```

其中最值得先做的不是搬檔案，而是建立三個共用能力。

### 1. Git Command Client

目前不同檔案各自管理 Git Args、Timeout、錯誤處理。

應該統一管理：

- Read-only Git Commands。
- Mutating Git Commands。
- Remote Machine 執行。
- Timeout。
- Cancellation。
- Error Formatting。
- Operation Lock。

### 2. Diff Source

讓同一個 Diff Viewer 可以處理不同資料來源：

- Commit vs Parent。
- Commit vs Commit。
- Branch vs Branch。
- HEAD vs Index。
- Index vs Working Tree。
- Stash。
- Merge Base vs Branch。

這是後續 Compare、History、AI Review 共用的核心。

### 3. AI Request Lifecycle

目前 AI 草稿已具備請求與回傳機制，未來不要每增加一個 AI 功能就重新實作一次。

應共用：

- Agent Selection。
- Request ID。
- Prompt。
- Result Validation。
- Cancellation。
- Timeout。
- Cleanup。
- Snapshot Validation。

---

# 十一、我建議的實際開發 Roadmap

## Phase 1 — 補齊日常操作與安全性

先完成小而高價值的功能。

- [ ] Commit Message 草稿自動保存。
- [ ] Unstage Hunk。
- [ ] Unstage Line。
- [ ] Amend Staged Changes。
- [ ] Staging 檔案搜尋與多選。
- [ ] Jump to HEAD。
- [ ] Copy Branch Name / Short SHA / File Path。
- [ ] Pin Repository。
- [ ] Stash Message 修改安全機制。
- [ ] AI 草稿與 Staged Snapshot 一致性。
- [ ] Force Push 預覽版本綁定。
- [ ] Conflict File 的 Stage 保護。
- [x] [Git Provider：CLI 認證與分支右鍵](#16-git-provider-integration)（P0），支援自架 GitLab、GitLab.com、GitHub.com 與 Herdr 遠端機器。
- [x] 從分支查看 MR / PR、複製連結，並開啟分支、Commit 或 Repo 網頁。

## Phase 2 — 建立完整的歷史分析能力

- [x] Compare Commits。
- [x] Compare Branches。
- [x] Compare with Working Tree。
- [x] File History。
- [x] Git Blame。
- [ ] Advanced Search。
- [ ] Branch Manager。
- [ ] Reflog / Recovery Center。
- [ ] Graph 顯示 MR / PR 編號、審核與 CI 狀態，支援詳細資訊、快取與背景更新。

## Phase 3 — 提升 Diff 與大型專案體驗

- [ ] Word-level Diff。
- [ ] Side-by-side Diff。
- [ ] Ignore Whitespace。
- [ ] Diff 搜尋。
- [ ] Image Comparison。
- [ ] File Tree View。
- [ ] History 增量載入。
- [ ] Worktree 狀態與 History 更新分離。

## Phase 4 — 強化專業 Git 操作

- [ ] Stash Manager。
- [ ] Worktree Manager。
- [ ] Multi-select Commits。
- [ ] Branch Cleanup。
- [ ] Interactive Rebase Fixup / Edit。
- [ ] Conflict Resolver。
- [ ] Git Operation History。
- [x] 透過 CLI 直接建立 MR / PR，支援草稿、範本、目標分支規則與差異預覽。

## Phase 5 — 建立 AI-native Git 工作流程

- [ ] AI Agent Selector。
- [ ] AI Code Review。
- [ ] AI Explain Commit。
- [ ] AI Commit Split。
- [ ] AI Conflict Resolution。
- [ ] AI Release Notes。
- [x] AI 協助產生 MR / PR 標題與描述，由使用者確認後送出。

**Git Provider 第 4 階段（P3，暫緩）**：沿用 `gh` / `glab`，只在確認 CLI 無法滿足需求時，才評估 PAT 認證及其他 Provider。

---

# 十二、我反而不建議現在投入的功能

| 功能 | 原因 |
|---|---|
| 完整 IDE 程式碼編輯器 | 已有其他工具負責，不必重複打造 |
| 大型 Git Statistics Dashboard | 視覺豐富，但日常操作效益較低 |
| 複雜 Git Flow 自動化 | 不同團隊流程差異太大 |
| 大量動畫效果 | 增加維護負擔與繪製成本 |
| 自動背景 Push | 不應該自動影響遠端 |
| AI 全自動 Rebase / Merge | 改寫歷史應保留使用者控制 |
| 永久增加多層 Sidebar | Git Tree 經常在狹窄 Panel 中使用 |
| 以新 Tab 模擬獨立視窗 | 沒有真正解決跨螢幕與獨立視窗需求 |
| 原生 OS 獨立視窗 | 需要 Herdr Host 提供能力，目前 mod API 的 window 仍是應用程式內 Overlay |

---

# 十三、如果是我負責這個專案

我會先確立以下五個核心能力，作為 Git Tree 下一個階段的發展方向。

| 核心能力 | 代表功能 |
|---|---|
| **Understand** — 理解變更 | Compare、File History、Blame |
| **Control** — 控制提交 | Partial Stage、Unstage、Amend |
| **Recover** — 安全復原 | Reflog、Snapshot、Operation Preview |
| **Manage** — 管理平行工作 | Branch Manager、Worktree Manager |
| **Review** — 審查 AI 工作 | AI Review、Commit Split、MR Integration |

如果現在只能選擇 **5 個新功能**，我會選：

1. **Compare Commits / Branches** — 後續許多功能都能建立在它之上。
2. **File History + Git Blame** — 大幅提升除錯及理解程式碼的效率。
3. **Unstage Hunk / Line** — 讓精細化 Staging 真正完整。
4. **Branch Manager** — 解決大型 Repo 的日常操作問題。
5. **Reflog / Recovery Center** — 讓使用者更有信心使用 Git Tree 的進階操作。

另外，Commit Message 草稿保存與前面列出的 P0 安全性改善，我會視為現有功能的必要補強，不占用這五個新功能名額。

**而最值得長期投資的，是 Compare + Worktree Manager + AI Code Review + AI Commit Split 的組合。** 這四者整合起來，才能真正讓 Git Tree 成為專門為 AI 平行開發工作流程而設計的 Git Client，而不只是一個好看的 Git Graph。
