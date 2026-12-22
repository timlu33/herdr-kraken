# Release Line：決定這一版包含哪些 merge

**提案，尚未實作。** 接續 [Release Hold A～D](tag-manager.zh-TW.md#release-hold)，涵蓋 E～H，並新增階段 I「補回」。取捨見 [ADR-0012](../adr/0012-release-line-net-state.md)，Git 行為見[研究與實測](../research/git-release-line.zh-TW.md)，所有寫入適用[安全原則](../safety/git-operation-safety.zh-TW.md)。

## 情境與範圍

功能先合入 trunk 才做 UAT，未通過的 merge 用 Hold 標記。Release Branch 不合回 trunk，出版有兩種方式：

| 方式 | 起點 | 要做的事 |
|---|---|---|
| 重切 | trunk 上的提交 | 排除尚未通過的 merge，包括前一版已排除、這次又被帶進來的項目 |
| 接續 | 前一版的 release tip | 補回後來通過 UAT 的 merge，或加入前一版切點之後的 merge |

工具要回答三個問題：**這一版現在包含什麼、還該排除或補回什麼、和上一版差在哪裡。**

不處理：自動推送、自動 Unhold、解衝突、建置與測試、判斷功能之間的相依、修改版本號，以及把 Release Branch 合回 trunk。

## 淨狀態

使用者選定三個端點：**trunk**、**release line**（本機分支），以及可省略的**比較對象**（前一版的分支或標籤）。`origin/HEAD` 不一定是團隊的 trunk，因此首次由使用者選擇，之後按 repo 記住。

候選是 trunk 第一親路徑上的雙親 merge。每筆在 release line 上有一種狀態：

| 狀態 | 判斷 |
|---|---|
| Included | 切點包含它，沒有生效中的 revert |
| Excluded | 最後生效的紀錄是 revert，不論寫在 trunk 或 release line |
| Restored | 最後生效的紀錄是 cherry-pick，或 revert 掉先前的 revert。切點之後才加入的 merge 也屬於此類 |
| Not in line | 切點不包含它，也沒有補回紀錄 |
| Needs review | 無法從紀錄確定 |

切點是兩者唯一的 merge base，出現多個就停止分析。紀錄從 tip 包含的全部 commit 讀取，只接受完整 OID：revert 看 `This reverts commit`，補回看最後一行 `(cherry picked from commit …)`。

以下項目標為 **Needs review**，不自動推定：

- 單親提交沒有來源紀錄，但標題與某筆 merge 相同。可能是沒加 `-x` 的 cherry-pick，內容也可能改過。
- 被排除或補回的 merge，本身又帶入其他 revert 或 cherry-pick。
- revert 訊息只有縮寫 OID，或已被改寫。

其餘沒有紀錄的提交（版本號、hotfix）列在 **Other commits**，不影響 merge 的狀態。

**已出貨**表示該 merge 在比較對象上是 Included 或 Restored。Hold 仍在但已出貨時，提示使用者確認是否忘了解除，不建議排除。

## 畫面

![Release Line 線框圖：上方是三個端點，中間依建議排除、已排除、已出貨但仍有 Hold 分組，下方是複製報告、補回與排除按鈕](../assets/release-line/release-line-wireframe.svg)

入口在 **Holds** 分頁和本機分支的右鍵選單。開窗時固定機器、repo 和 release line 所在的工作樹，切換 Herdr 焦點不會改變目標。

- **預設不勾選**。**Select Suggested** 勾選「有 Hold、Included、未出貨」的項目。未選比較對象時無法判斷是否出貨，所以停用此按鈕。
- 同一個 Jira ID 若還有其他沒有 Hold 的 merge，在該列提示筆數。無 ID 的分支不推測關聯。
- 排除與補回不可同批執行。勾選不同方向時，兩個按鈕都停用並說明原因。

## 階段

### E：建立與開啟 Release Branch

沿用[建立工作樹](worktree-manager.zh-TW.md)：從 trunk 提交或前一版 tip 建立新分支和獨立工作樹，不新增另一套建立流程。Release line 沒有 checkout 時仍可檢視和產生報告，但要先建立工作樹才能寫入。

### F、I：批次排除與補回

| | F 排除 | I 補回 |
|---|---|---|
| 可選狀態 | Included、Restored | Excluded、Not in line |
| 順序 | trunk 上由新到舊 | trunk 上由舊到新 |
| 命令 | `git -c revert.reference=false revert --no-edit -m 1 <OID…>` | `git cherry-pick -x -m 1 <OID…>` |

再次排除 Restored 的項目時，仍以原 merge 為目標。若補回時改過內容，可能發生衝突，由使用者解決。

確認畫面列出目標工作樹、分支、HEAD、方向和依序執行的完整清單。確認後在該機器上重查，任何一項不符就停止並要求重新預覽：

1. 沒有進行中的 merge、rebase、cherry-pick、revert，也沒有殘留的 `sequencer/`。
2. HEAD 仍指向同一分支與同一 OID，追蹤檔與 index 沒有變更。Git 本身不會擋下所有髒檔案，須自行檢查。
3. 每個 OID 都是雙親 merge。`-m 1` 的批次混入單親提交時 Git 不會報錯。

```mermaid
sequenceDiagram
    actor U as 使用者
    participant W as Release Line 視窗
    participant G as 工作樹所在機器的 Git
    U->>W: 勾選 merge 並檢視批次
    W-->>U: 顯示分支、HEAD 與執行順序
    U->>W: 確認
    W->>G: 重查操作狀態、HEAD、工作樹與目標
    alt 與預覽不符
        G-->>W: 停止，未寫入
    else 相符
        W->>G: 執行一次批次命令
        alt 全部完成
            G-->>W: 重算淨狀態，核對每筆結果
        else 停在某一筆
            G-->>W: 保留現場，交給提示列處理
        else 逾時或失聯
            G-->>W: 結果未知，只重讀不重送
        end
    end
    W-->>U: 已完成、待處理與下一步
```

完成後核對每筆目標的淨狀態，不以退出碼代替。補回若缺少來源紀錄，列為 Needs review。不自動推送，因為推送可能觸發 CI 或部署。

### G：中斷與恢復

G 必須和 F 一起交付。目前的[狀態偵測](../../git/worktree.js)只看 `REVERT_HEAD`，下表除了衝突，其他 revert 中斷都不會顯示提示列。需同時檢查 `sequencer/`，並以 HEAD 是否等於 `abort-safety`、追蹤檔是否乾淨來分辨。

| 停下的原因 | 提示列提供 | 說明 |
|---|---|---|
| 衝突 | Open Changes、Continue、Abort | Continue 在衝突數歸零後啟用 |
| 這筆已無內容可處理 | Continue、Abort | revert 不留下空提交；空 cherry-pick 沿用現有 Skip |
| 使用者已自行提交這一筆 | Continue、Stop Here | Git 不會退回，Abort 停用。Stop Here 執行 `--quit`，保留現有提交，只結束批次 |
| 提交失敗，例如 hook 拒絕 | Open Changes、Abort | 顯示 Git 的錯誤。此時 Continue 會因 index 有變更而失敗 |

- **衝突時不提供 Skip**。跳過後 Git 回報成功，但該 merge 會留在這一版。要放棄這筆就 Abort，取消勾選後重來。
- Abort 前說明會一併移除的提交數，包括已解過的衝突。執行後比對 HEAD 是否回到 `sequencer/head`，因為 Git 沒有退回時退出碼也是 0。
- 進度從 `sequencer/todo` 和起點之後的提交讀取，不另存佇列。關閉視窗或改用終端機都能接續。

### H：上版報告

報告以淨狀態計算，不使用 `from..to` 的提交範圍，因為後者會漏列「上一版排除、這一版首次出貨」的 merge。唯讀，可單獨使用。內容依序為：

1. Release line、tip、切點、比較對象和產生時間。
2. **New in this version**：這版出貨、比較對象沒有的 merge。
3. **No longer shipped**：比較對象有、這版沒有的 merge。
4. **Excluded**：附 Hold 名稱與原因。
5. **Warnings**：有 Hold 卻仍會出貨、已出貨但 Hold 未解除，以及 Needs review。

以 **Copy Report** 複製 Markdown。Release Branch 可能被刪除，需要留存時請貼到版本標籤訊息或工單。工具不自動寫檔或上傳。

## 模組

擬新增 `release/`，並在 `core/overlays.js` 註冊視窗：

- `line-git.js`：切點、候選、紀錄與淨狀態，唯讀。
- `batch.js`：預覽核對與批次命令。
- `manager.js`、`view.js`：端點、勾選、請求版本與畫面。
- `report.js`：由淨狀態產生 Markdown，不執行 Git。

中斷處理留在 `git/worktree.js` 與 `views/conflict.js`，讓從終端機啟動的批次也能使用。Hold 清單與 Jira ID 解析沿用 `refs/`。

## 成本與限制

- 候選從 trunk 最近的雙親 merge 分頁載入。紀錄讀到最舊候選的第一親為止；更舊的 merge 不顯示，也不宣稱已出貨。
- 只在開窗、手動重新整理和寫入後讀取，不加入 Graph 輪詢。Hold 沿用本機與上次檢查 origin 的結果，並顯示檢查時間。
- trunk 使用 squash 或快轉合併時沒有雙親 merge，不支援。
- 排除成功只代表文字可套用。後續 merge 若依賴被排除的程式，仍可能無法編譯，推送前須建置並測試。無衝突的 revert 也不會執行 `pre-commit` 和 `commit-msg`。

## 交付順序

1. **H 與淨狀態**：唯讀，先用真實 repo 核對判斷是否正確。
2. **F 與 G**：同時交付。
3. **I**：重用相同的核對與中斷處理。

E 沿用現有功能，隨第 1 步加入入口。

## 驗收

以下待實作後在隔離 repo 執行，寫入案例逐步核對 HEAD、index 和工作樹。

| 階段 | 案例 | 必須看見 |
|---|---|---|
| 淨狀態 | 切版前後分別在 trunk revert；排除後補回；revert 補回的提交；revert 一筆 revert | 狀態與實際檔案一致 |
| 淨狀態 | 沒有 `-x` 的補回、縮寫 OID、巢狀紀錄、多個 merge base | 前三者為 Needs review，最後一項停止分析 |
| E | 從 trunk 與前一版 tip 建立；分支已存在 | 起點正確，不覆寫既有分支 |
| F、I | 預覽後 HEAD 移動、切換分支、修改檔案、已有其他操作 | 寫入前停止，HEAD 不變 |
| F、I | 批次全部成功；含中文分支名 | 順序與淨狀態正確 |
| G | 第二筆衝突；最後一筆衝突；空項目；自行 `git commit`；`prepare-commit-msg` 拒絕 | 每種情況都有提示列，且只提供上表的動作 |
| G | 暫停時另有提交後 Abort；關窗後重開 | 不誤報已復原；能接續同一批次 |
| H | 上一版排除而這版重切；已出貨但 Hold 未解除 | 前者列入 New，後者列入 Warnings |
