# ADR-0012：以 commit 紀錄推導 Release Line 的淨狀態

**狀態：已採納。唯讀判斷、補回與中斷恢復已交付；批次排除仍待實作。** 基準 `74ab2bb`。延續 [Release Hold A～D](../features/tag-manager.zh-TW.md#release-hold)，操作流程見[Release Line 設計](../features/release-line.zh-TW.md)。

## 問題與邊界

未通過 UAT 的 merge 已在 trunk 上。新版可能從 trunk 重切，要先排除這些 merge；也可能接續前一版，要把之後通過 UAT 的 merge 補回來。Release Branch 不合回 trunk，但內容會延續到下一版。

只看 Hold 標籤無法決定要做什麼。Hold 可能在出貨後忘了解除，也可能指向切點之後、根本不在這一版的 merge。只看可達性也不行，被 revert 的 merge 仍是祖先。工具必須先回答：**這筆 merge 在這條 release line 上，現在算不算出貨？**

## 方案與決策

| 狀態存放方式 | 結果 |
|---|---|
| 另存計畫檔或 `localStorage` | 不採用。其他 clone 看不到，使用者在終端機執行 `git revert` 或 Abort 後就與實況不符。 |
| 以 Hold 標籤代表是否排除 | 不採用。標籤記錄的是意圖，不是分支內容。 |
| 只讀 release line 獨有的 commit | 不採用。切版前已在 trunk 上 revert 的 merge 會被誤判為已出貨。 |
| 由切點與 tip 所含的全部紀錄推導 | **採用**。不需同步，重開視窗或換一台機器都得到相同結果。 |

| 排除與補回方式 | 取捨 |
|---|---|
| 每版只 cherry-pick 通過的 merge，不從 trunk 切 | 不採用為唯一流程。與 trunk 的差距會持續擴大，衝突逐版累積。 |
| 從 trunk 切，revert 未通過的 merge | **採用於排除**。要處理的通常是少數，且留有完整 OID。 |
| revert 先前的 revert 來補回 | 不作為工具的預設。衝突較少，但不適用於切點後的 merge。手動執行時仍能正確辨識。 |
| `cherry-pick -x -m 1` 原本的 merge | **採用於補回**。曾排除和切點後的 merge 都適用，代價是可能要再解一次衝突。 |

決策：

1. 每筆 trunk merge 的狀態由切點可達性，加上 release tip 所含的 revert 和 cherry-pick 紀錄依序決定，包含切版前寫在 trunk 上的紀錄。沒有來源紀錄時，只有作者、作者時間與標題都唯一相符才視為補回，並在畫面註明。其他只有部分線索的情況標為待確認，不猜測。
2. Hold 只決定**建議**，不直接觸發寫入。每次批次都由使用者勾選確認。
3. 批次交給 Git 的 sequencer 執行，不自建佇列。中斷後從 Git 目錄讀取進度。衝突時不提供 Skip，因為跳過後 Git 回報成功，該 merge 卻沒有依預期處理。Git 停住但沒有留下標記、HEAD 也未移動時，同理不提供 Continue。
4. 只在已 checkout Release Branch 的工作樹操作，不替使用者切換分支。建議使用專屬的 linked worktree，但不強制。

起點的建議以預估衝突數決定，筆數只用來打破平手。實測顯示兩種起點沒有固定的優劣：新增的 merge 少時續接較順，多時重切較順。

## 後果與重評

- **得到**：沒有額外狀態要維護；關閉視窗、當機或改用終端機繼續都不影響判斷。
- **代價**：依賴 commit 中繼資料。squash 或訊息已改寫的補回沒有線索，只能列在 Other commits 供人工確認。
- **與原提案的差異**：原先打算把沒有 `-x` 的提交一律標為待確認。實作時發現 cherry-pick 會保留作者與作者時間，足以可靠對回原 merge，因此直接判定。原先要求唯一的 merge base，改為直接看可達性後已不需要。原先要求專屬的 linked worktree，但主工作樹也可能就是 Release Branch，真正要避免的是切換分支。原先計畫先交付排除，實際先交付補回，理由見[交付順序](../features/release-line.zh-TW.md#交付順序)。
- **風險**：`git revert` 成功只表示文字可套用。後來的 merge 若依賴被排除的程式，可能無法編譯，仍要靠建置和測試把關。

出現以下情況時重新評估：團隊改用 squash merge，trunk 上不再有雙親 merge；補回時反覆解相同衝突，值得改用 revert-of-revert 或 `rerere`；或 Git 改變訊息與 sequencer 格式。

## 證據

[研究與重現步驟](../research/git-release-line.zh-TW.md)記錄已執行的實測與版本。遵循[確認只授權預覽版本](0007-git-operation-safety.md)和[不統一寫入重試](0010-defer-git-client-mutations.md)。
