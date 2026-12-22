# Release Line：決定這一版包含哪些 merge

**已交付：淨狀態、比較、上版報告（H）與切版前預覽。F、G、I 仍是提案，工具目前不會修改 Release Branch。** 接續 [Release Hold A～D](tag-manager.zh-TW.md#release-hold)，涵蓋 E～H，並新增階段 I「補回」。取捨見 [ADR-0012](../adr/0012-release-line-net-state.md)，Git 行為見[研究與實測](../research/git-release-line.zh-TW.md)，所有寫入適用[安全原則](../safety/git-operation-safety.zh-TW.md)。

## 情境與範圍

功能先合入 trunk 才做 UAT，未通過的 merge 用 Hold 標記。Release Branch 不合回 trunk，出版有兩種方式：

| 方式 | 起點 | 要做的事 |
|---|---|---|
| 重切 | trunk 上的提交 | 排除尚未通過的 merge，包括前一版已排除、這次又被帶進來的項目 |
| 接續 | 前一版的 release tip | 補回後來通過 UAT 的 merge，或加入前一版切點之後的 merge |

工具要回答四個問題：**這一版現在包含什麼、還該排除或補回什麼、和上一版差在哪裡、下一版該從哪裡開始。**

不處理：自動推送、自動 Unhold、解衝突、建置與測試、判斷功能之間的相依、修改版本號，以及把 Release Branch 合回 trunk。

## 淨狀態

使用者選定三個端點：**Trunk**（本機或遠端分支）、**Line**（任一分支或標籤，預設目前分支），以及可省略的 **Compare with**（前一版的分支或標籤）。`origin/HEAD` 不一定是團隊的 trunk，因此首次由使用者選擇，之後按 repo 記住。

候選是 trunk 第一親路徑上的雙親 merge。每筆在 release line 上有一種狀態：

| 狀態 | 判斷 |
|---|---|
| Included | 切點包含它，沒有生效中的 revert |
| Excluded | 最後生效的紀錄是 revert，不論寫在 trunk 或 release line |
| Restored | 最後生效的紀錄是 cherry-pick，或 revert 掉先前的 revert。切點之後才加入的 merge 也屬於此類。沒有 `-x` 時，作者、作者時間與標題都相同也算，並註明是比對得出 |
| Not in line | 切點不包含它，也沒有補回紀錄 |
| Needs review | 無法從紀錄確定 |

切點是 release line 所包含的最新 trunk 第一親提交。紀錄從 tip 包含的全部單親 commit 讀取，只接受完整 OID：revert 看 `This reverts commit`，補回看 `(cherry picked from commit …)`。[net-state.js](../../release/net-state.js) 依提交順序逐筆套用。

cherry-pick 會保留原作者與作者時間，所以沒有 `-x` 的提交仍可對回原 merge。三個欄位的組合若對到多筆 merge，就不採用。

以下項目標為 **Needs review**，不自動推定：

- 單親提交只有標題與某筆 merge 相同，作者或時間不同。通常是人工重做的提交。
- 被排除或補回的 merge，本身又帶入其他 revert 或 cherry-pick。標記的是受影響的那一筆；之後若有明確紀錄，就以後者為準。
- revert 訊息只有縮寫 OID，或只剩 `Revert "…"` 標題。

其餘沒有紀錄的單親提交（版本號、hotfix、訊息已改寫的補回）列在 **Other commits**，不影響 merge 的狀態。**這類提交可能讓 Excluded 的功能實際上仍在這一版**，出版前要看過這一組。

**已出貨**表示該 merge 在比較對象上是 Included 或 Restored。Hold 仍在但已出貨時，提示使用者確認是否忘了解除，不建議排除。

## 切版前預覽

Line 仍停在 trunk 上、沒有自己的提交時（切點就是 tip），視窗視為**尚未切版**。Line 選擇器的第一項 **Not cut yet · Preview the trunk** 直接選 trunk；目前就在 trunk 上時，開窗即為預覽。

選好比較對象後，畫面列出兩種起點。兩者出貨的 merge 相同，差別在要改幾筆、會衝突幾次：

| 起點 | 要做的事 |
|---|---|
| trunk | 排除有 Hold 且上一版沒有出貨的 merge |
| 上一版 | 由舊到新補回這版新增的 merge，並排除 trunk 已撤回的 merge |

- trunk 最末端若剛好是有 Hold 的 merge，起點往前移到它之前，不必 revert。
- **預估衝突較少的列為 Suggested**，相同時選改動較少的。只比筆數會誤導：擺得越久的 merge，後續修改越可能疊在上面，排除三筆也可能比補回二十筆難。
- 衝突以 `git merge-tree` 逐筆套用在 tree 上預估，不動 ref、index 和檔案，但 Git 會在物件庫留下未被引用的物件，日後由 GC 清除。第一筆衝突之後的結果是近似值，也無法預知編譯錯誤。Git 不支援此用法時（早於 2.45）不顯示衝突數，只比筆數。
- 沒有比較對象時無法分辨 Hold 是否已出貨，因此不提供起點建議。

這兩組資料用來避免每版重新整理，切版後也會顯示：

- **Excluded in 上一版, included now**：上一版排除、這次沒有 Hold 卻會出貨的 merge。可能已通過 UAT，也可能是漏標，須確認。
- **Only on 上一版, not in this line**：只存在上一版的提交，例如直接改在 Release Branch 上的修正。以 cherry-pick 帶回 trunk 後會自動消失。

**Copy Report** 另外附上建議起點的指令和預估衝突的檔案。指令使用完整 OID、`-x` 與固定的 revert 訊息，執行後可由工具正確讀回。工具本身不執行這些指令。

## 畫面

目前交付的視窗依序分為：On Hold but included、Needs review、Already shipped 但仍有 Hold、上述 Excluded in、New、No longer shipped、上述 Only on、Excluded，以及預設收合的其餘 merge 與 Other commits。每筆 merge 只出現在一組。實際畫面見[操作手冊](../../README.zh-TW.md#release-line-上版內容核對)。下圖是加入批次操作後的提案，其中的核取方塊、**Select Suggested**、**Restore** 和 **Exclude** 尚未實作。

![Release Line 線框圖：上方是三個端點，中間依建議排除、已排除、已出貨但仍有 Hold 分組，下方是複製報告、補回與排除按鈕](../assets/release-line/release-line-wireframe.svg)

入口是 **Holds** 分頁的 **Release Line…**，以及 Branches 清單的分支選單。開窗時固定機器與 repo，切換 Herdr 焦點不會改變目標。加入寫入功能時，還要固定 release line 所在的工作樹。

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

**已交付**，由 [report.js](../../release/report.js) 產生。報告以淨狀態計算，不使用 `from..to` 的提交範圍，因為後者會漏列「上一版排除、這一版首次出貨」的 merge。內容依序為：

1. Line、trunk、切點、比較對象、產生時間，以及 origin Hold 的檢查時間。
2. **New since**：這版出貨、比較對象沒有的 merge。未選比較對象時改列全部 **Included**。
3. **No longer shipped since**：比較對象有、這版沒有的 merge。
4. **Excluded**：附 Hold 名稱與原因。
5. **Warnings**：有 Hold 卻仍會出貨、已出貨但 Hold 未解除、Needs review、只存在上一版的提交，以及指向清單外 merge 的 Hold。

尚未切版時，開頭另有 **Start the next version**，見[切版前預覽](#切版前預覽)。

以 **Copy Report** 複製 Markdown。Release Branch 可能被刪除，需要留存時請貼到版本標籤訊息或工單。工具不自動寫檔或上傳。

## 模組

`release/` 已在 [core/overlays.js](../../core/overlays.js) 註冊視窗：

- [line-git.js](../../release/line-git.js)：解析端點，讀取候選、歷史與 Hold，並預估衝突。不修改 ref、index 或檔案。
- [net-state.js](../../release/net-state.js)：由紀錄推導淨狀態，不執行 Git。
- [report.js](../../release/report.js)：分組、起點比較與 Markdown，不執行 Git。
- [manager.js](../../release/manager.js)、[view.js](../../release/view.js)：端點、請求版本、折疊與畫面。
- `batch.js`（提案）：預覽核對與批次命令。

中斷處理留在 `git/worktree.js` 與 `views/conflict.js`，讓從終端機啟動的批次也能使用。Hold 清單與 Jira ID 解析沿用 `refs/`。

## 成本與限制

- 只列 trunk 最近 500 筆雙親 merge，紀錄讀到最舊一筆的第一親為止。超過時畫面和報告都會註明；更舊的 merge 不顯示，也不宣稱已出貨。
- 只在開窗、變更端點和手動重新整理時讀取，不加入 Graph 輪詢。Hold 沿用本機與上次檢查 origin 的結果，並顯示檢查時間。
- trunk 使用 squash 或快轉合併時沒有雙親 merge，不支援。
- 排除成功只代表文字可套用。後續 merge 若依賴被排除的程式，仍可能無法編譯，推送前須建置並測試。無衝突的 revert 也不會執行 `pre-commit` 和 `commit-msg`。

## 交付順序

1. **H、淨狀態與切版前預覽（已交付）**：不修改分支。
2. **F 與 G**：同時交付。
3. **I**：重用相同的核對與中斷處理。

E 沿用現有的 New Worktree，沒有另做建立流程。

## 驗收

淨狀態、H 與預覽由[隔離 repo 測試](../../tests/release-line.test.mjs)涵蓋，已確定的狀態會與分支上的實際檔案比對。其餘待實作後執行，寫入案例逐步核對 HEAD、index 和工作樹。

```sh
node --test tests/release-line.test.mjs
```

| 階段 | 案例 | 必須看見 |
|---|---|---|
| 淨狀態 | 切版前後分別在 trunk revert；排除後補回；revert 補回的提交；revert 一筆 revert | 狀態與實際檔案一致 |
| 淨狀態 | 沒有 `-x` 的補回；作者已改變；縮寫 OID；巢狀紀錄；訊息已改寫 | 第一項為 Restored 並註明比對得出，中間三項為 Needs review，最後一項列入 Other commits |
| 預覽 | 執行報告中兩種起點的指令；末端是有 Hold 的 merge；上一版的修正已帶回 trunk | 兩種起點出貨內容相同；不 revert 末端那筆；已帶回的修正不再列出 |
| 預覽 | 後續 merge 改到同一檔案；無法預估 | 預估與實際 `git revert` 一致，且 HEAD、ref、index、檔案不變；不顯示衝突數 |
| E | 從 trunk 與前一版 tip 建立；分支已存在 | 起點正確，不覆寫既有分支 |
| F、I | 預覽後 HEAD 移動、切換分支、修改檔案、已有其他操作 | 寫入前停止，HEAD 不變 |
| F、I | 批次全部成功；含中文分支名 | 順序與淨狀態正確 |
| G | 第二筆衝突；最後一筆衝突；空項目；自行 `git commit`；`prepare-commit-msg` 拒絕 | 每種情況都有提示列，且只提供上表的動作 |
| G | 暫停時另有提交後 Abort；關窗後重開 | 不誤報已復原；能接續同一批次 |
| H | 上一版排除而這版重切；已出貨但 Hold 未解除 | 前者列入 New，後者列入 Warnings |
