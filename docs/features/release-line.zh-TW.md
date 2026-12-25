# Release Line：決定這一版包含哪些 merge

**已交付：E～I，含切版與批次排除。** 接續 [Release Hold A～D](tag-manager.zh-TW.md#release-hold)。取捨見 [ADR-0012](../adr/0012-release-line-net-state.md)，Git 行為見[研究與實測](../research/git-release-line.zh-TW.md)，所有寫入適用[安全原則](../safety/git-operation-safety.zh-TW.md)。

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

**Copy Report** 另外附上建議起點的指令和預估衝突的檔案。指令使用完整 OID、`-x` 與固定的 revert 訊息，執行後可由工具正確讀回。

**Create Release…** 列出 trunk、目前 Line、上一版與略過末端 Hold 的建議切點，相同提交只列一次。選取後使用固定 OID 開啟[建立工作樹](worktree-manager.zh-TW.md)，不因分支移動自動改用新的 tip。

## 畫面

核對群組與操作畫面見[操作手冊](../../README.zh-TW.md#release-line-上版內容核對)。下圖為早期線框圖；實際介面切換 Exclude 或 Restore，不混合兩種操作。

![Release Line 線框圖：上方是三個端點，中間依建議排除、已排除、已出貨但仍有 Hold 分組，下方是複製報告、補回與排除按鈕](../assets/release-line/release-line-wireframe.svg)

入口是 **Holds** 分頁的 **Release Line…**，以及 Branches 清單的分支選單。開窗時固定機器與 repo，切換 Herdr 焦點不會改變目標。補回的目標是已 checkout 這條 line 的工作樹，與目前焦點無關。

- **預設不勾選**。點選該列或按空白鍵切換。**Select Suggested** 勾選 trunk 目前會出貨、這條線沒有、也沒有 Hold 的項目。有 Hold 的項目仍可手動勾選，確認畫面會註明筆數。
- 無法補回時不顯示核取方塊，並在下方說明原因：Line 就是 trunk、不是本機分支、沒有 checkout、有進行中的操作，或有未提交的追蹤檔變更。沒有 checkout 時提供 **New Worktree…**。
- 同一個 Jira ID 若還有其他沒有 Hold 的 merge，在該列提示筆數。無 ID 的分支不推測關聯。
- 切換 **Exclude** 和 **Restore** 清空勾選。排除模式的 **Select Suggested** 只選仍在本版且有 Hold、上一版未出貨也非待確認者。沒選比較版本時無法排除過往已出貨者，請自行核對。

## 階段

### E：建立與開啟 Release Branch

從 Holds 的 **Create Release…** 以已記住的 trunk 或本機 `trunk` 開始，找不到就請使用者選擇。Release Line 內也可選其他起點。只允許新建分支，使用者確認名稱和路徑，不替原工作樹切換分支。建立成功核對 HEAD 和分支後，只有同一機器、目錄、建立請求、起點仍相符的視窗會接收 `git-tree.releaseCreated`，重新載入新分支。若已離開，可再從 Line 選取。既有本機分支尚未 checkout 時仍可用 **New Worktree…**。

### F、I：批次排除與補回

兩者共用 [batch.js](../../release/batch.js) 的前置檢查與結果處理。排除前另重讀 trunk、line、比較對象及選中項目的狀態和 Hold 物件；變動即停止。origin 仍只用上次主動檢查的結果。

| | F 排除 | I 補回 |
|---|---|---|
| 可選狀態 | Included、Restored | Excluded、Not in line |
| 順序 | trunk 上由新到舊 | trunk 上由舊到新 |
| 命令 | `git -c revert.reference=false revert --no-edit -m 1 <OID…>` | `git cherry-pick -x -m 1 <OID…>` |

再次排除 Restored 的項目時，仍以原 merge 為目標。若補回時改過內容，可能發生衝突，由使用者解決。

確認畫面列出目標工作樹、分支、HEAD、依序執行的完整清單與預估衝突的檔案，並提醒兩種項目：仍有 Hold 的，以及曾在這條線排除、現在沒有 Hold 的。確認後，同一段 shell 先在該機器上重查再執行，任何一項不符就停止並要求重新預覽：

1. 沒有進行中的 merge、rebase、cherry-pick、revert、bisect，也沒有殘留的 `sequencer/`。
2. HEAD 仍指向同一分支與同一 OID，追蹤檔與 index 沒有變更。Git 本身不會擋下所有髒檔案，須自行檢查。未追蹤檔不阻擋，擋到某一筆時由 G 處理。

清單只含讀取時確認過的雙親 merge，並以完整 OID 執行，因此不需重查親代數。`-m 1` 的批次混入單親提交時 Git 不會報錯，F 也必須沿用同一份清單。重查與執行之間仍有極短的空檔，不是原子操作。

```mermaid
sequenceDiagram
    actor U as 使用者
    participant W as Release Line 視窗
    participant G as 工作樹所在機器的 Git
    opt 建立新 Release Branch
        U->>W: 選起點、確認新分支與工作樹
        W->>G: 以固定 OID 建立 linked worktree
        alt 建立並核對成功
            G-->>W: 對應請求重新載入新 Line
        else 建立失敗或結果不明
            G-->>W: 停止並核對，不自動排除
        end
    end
    U->>W: 選排除或補回，勾選 merge 並檢視批次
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

完成後核對每筆是否成為 Excluded 或 Restored。查不到或訊息被改寫也不得計入成功。不自動推送。

### G：中斷與恢復

**已交付**，涵蓋 cherry-pick 與 revert 批次，從終端機啟動的也適用。提示列同時出現在 Graph 與 Release Line 視窗。[狀態偵測](../../git/worktree.js)除了 `CHERRY_PICK_HEAD` 和 `REVERT_HEAD`，也讀 `sequencer/`，並以 HEAD 是否等於 `abort-safety` 分辨：

| 停下的原因 | Git 留下的狀態 | 提示列提供 |
|---|---|---|
| 衝突 | 有標記，有未合併的檔案 | Open Changes、Continue、Abort。Continue 在衝突數歸零後啟用 |
| cherry-pick 已無內容 | 有標記，追蹤檔乾淨 | Skip、Abort |
| cherry-pick 的提交被 hook 拒絕 | 有標記，已暫存 | Continue、Abort。修正 hook 後可接續 |
| 使用者已自行提交這一筆 | 無標記，HEAD 已移動 | Continue、Stop Here。Git 不會退回，所以停用 Abort |
| 被本機檔案擋住，或 revert 已無內容 | 無標記，HEAD 未動 | Stop Here、Abort |
| revert 的提交被 hook 拒絕 | 無標記，HEAD 未動，已暫存 | Open Changes、Abort。也可在終端機 `git commit` 後接續 |

- **無標記且 HEAD 未動時不提供 Continue**。此時 `--continue` 會直接略過這一筆，退出碼仍是 0，該 merge 就漏掉了。**Stop Here** 執行 `--quit`，保留已完成的提交；移開檔案後再補回剩下的項目，淨狀態會指出還缺哪些。
- **衝突時不提供 Skip**。跳過後 Git 回報成功，但該 merge 沒有依預期補回或排除。要放棄這筆就 Abort，取消勾選後重來。
- Abort 會移除已完成的提交，包括已解過的衝突，因此先顯示筆數，再按一次才執行。執行後比對 HEAD 是否回到 `sequencer/head`，因為 Git 沒有退回時退出碼也是 0。
- 接續、停止或放棄批次前重讀進度，與畫面不同就停止。
- 進度從 `sequencer/todo` 和起點之後的提交讀取，不另存佇列。關閉視窗或改用終端機都能接續。視窗開著時每 3 秒重讀一次停住的工作樹，沒有停住的操作時不輪詢。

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
- [batch.js](../../release/batch.js)：排除與補回的資格、建議、執行前核對與批次命令。
- [manager.js](../../release/manager.js)、[view.js](../../release/view.js)：端點、請求版本、勾選、確認與畫面。

中斷處理留在 [git/worktree.js](../../git/worktree.js) 與 [views/conflict.js](../../views/conflict.js)，讓從終端機啟動的批次也能使用。Hold 清單與 Jira ID 解析沿用 `refs/`。

## 成本與限制

- 只列 trunk 最近 500 筆雙親 merge，紀錄讀到最舊一筆的第一親為止。超過時畫面和報告都會註明；更舊的 merge 不顯示，也不宣稱已出貨。
- 只在開窗、變更端點、批次前後和手動重新整理時讀取，不加入 Graph 輪詢。Hold 沿用本機與上次檢查 origin 的結果，並顯示檢查時間。
- trunk 使用 squash 或快轉合併時沒有雙親 merge，不支援。
- 補回或排除成功只代表文字可套用。merge 若依賴沒有一起出貨的程式，仍可能無法編譯，推送前須建置並測試。沒有衝突的項目也不會執行 `pre-commit` 和 `commit-msg`。
- 一次批次或接續最多執行 10 分鐘，這是 Herdr 的上限。逾時或失聯時不重送，先確認該工作樹的狀態。

## 交付順序

1. **H、淨狀態與切版前預覽（已交付）**：不修改分支。
2. **I 與 G（已交付）**：補回與中斷恢復同時交付，否則批次停在衝突就只能回到終端機。
3. **E 與 F（已交付）**：建立新分支與工作樹，批次排除重用相同的核對與中斷處理。

原先計畫先做 F。改變順序的原因：新增的 merge 不多時，續接上一版的衝突通常較少，日常需要的是補回；重切時要排除的筆數少，用報告中的指令即可完成。

E 沿用現有的 New Worktree，沒有另做建立流程。

## 驗收

淨狀態、H 與預覽由 [release-line](../../tests/release-line.test.mjs) 涵蓋，E 見 [trees-create](../../tests/trees-create.test.mjs)。F、I 與 G 由 [release-batch](../../tests/release-batch.test.mjs) 在獨立工作樹核對 HEAD、index 和工作檔。

```sh
node --test tests/trees-create.test.mjs tests/release-line.test.mjs tests/release-batch.test.mjs
```

| 階段 | 案例 | 必須看見 |
|---|---|---|
| 淨狀態 | 切版前後分別在 trunk revert；排除後補回；revert 補回的提交；revert 一筆 revert | 狀態與實際檔案一致 |
| 淨狀態 | 沒有 `-x` 的補回；作者已改變；縮寫 OID；巢狀紀錄；訊息已改寫 | 第一項為 Restored 並註明比對得出，中間三項為 Needs review，最後一項列入 Other commits |
| 預覽 | 執行報告中兩種起點的指令；末端是有 Hold 的 merge；上一版的修正已帶回 trunk | 兩種起點出貨內容相同；不 revert 末端那筆；已帶回的修正不再列出 |
| 預覽 | 後續 merge 改到同一檔案；無法預估 | 預估與實際 `git revert` 一致，且 HEAD、ref、index、檔案不變；不顯示衝突數 |
| E | 從 trunk 與前一版 tip 建立；分支已存在 | 起點正確，不覆寫既有分支 |
| I、F | 預覽後 HEAD 移動、切換到同一提交的其他分支、修改或暫存檔案、已有其他操作 | 寫入前停止，HEAD 與檔案不變 |
| I、F | 批次全部成功；連線中斷 | 順序與淨狀態正確；結果標為未知，不重送 |
| G | 衝突；自行 `git commit`；未追蹤檔擋住；空的 revert；`prepare-commit-msg` 拒絕 | 每種情況都有提示列，且只提供上表的動作 |
| G | 未追蹤檔擋住後直接 `--continue` | 重現 Git 略過該筆且退出碼為 0，作為停用 Continue 的依據 |
| G | 暫停時另有提交後，從舊畫面 Abort；關窗後重開 | 停止並要求重看；能接續同一批次 |
| H | 上一版排除而這版重切；已出貨但 Hold 未解除 | 前者列入 New，後者列入 Warnings |
