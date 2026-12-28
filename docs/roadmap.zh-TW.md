# Git Tree 路線圖

基準：`03b7143` 至 `fdd6956`（含首尾共 36 筆；`075482b` 至 `34bc3c5` 的 4 筆只改文件與截圖，不列入下表）。這裡區分交付範圍與候選工作，不排定日期。原始評分、示意圖與分期保留在[歷史評估](git-tree-assessment.zh-TW.md)。Provider 的階段號、搜尋與重構的字母各自獨立。

## 已交付：按問題追溯變更

| 需求 | 里程碑 | 範圍與限制 |
|---|---|---|
| 從盤點開始、修正重複工作樹列 | `03b7143` → `9359f07` | 分清子模組與同一 repo 的 linked worktree；不是按 HEAD 去重 |
| 不再另外管理平台權杖 | `93d5d4d`、`4f130fb` | Provider 1、3：查詢開啟中的 MR/PR、建立與草稿；不是審查中心 |
| 理解兩端差異與單檔來源 | `8c71642`、`2687549`、`3c2acd5` | Compare、檔案歷史與還原、Blame |
| 控制提交邊界 | `2ed60cc`、`d217829`、`4c35e09` | 跨 hunk 局部操作、批次暫存、草稿、Amend、Force Push／Stash／衝突保護 |
| 處理空的 cherry-pick | `8497208` | 提供經核對的單筆 Skip，不自動跳過；見[提示列與驗收](features/git-graph.zh-TW.md#cherry-pick-沒有可提交的差異) |
| 分支與版本管理 | `ac22dc3`、`f95fe9c`、`2d5d036`、`442ba57` | Branch A～D、Tag F～I、已合併分支清理 E、AI 版本說明 J |
| 不用手動換分支就能雙向整合 | [分支右鍵選單](features/branch-manager.zh-TW.md#從目前分支與所選分支選擇整合方向) | Graph 與 Branches 共用 Merge／Rebase；更新所選本機分支須確認自動切換，拖曳不變 |
| UAT 上版管制 | `87ef2ef` | [Release Hold A～D](features/tag-manager.zh-TW.md#release-hold)：Merge 標記、Graph 選單、Holds 清單與 origin 同步、解除；不建立或修改 Release Branch |
| 讓長選單能捲到最後一項 | `fdd6956` | 提交選單與分支操作選單共用捲動區，捲軸和方向鍵都能到末項 |
| 核對這一版包含什麼、下一版從哪裡開始 | [Release Line](features/release-line.zh-TW.md) | 淨狀態、版本比較、切版前預覽與 Markdown 報告；只列 trunk 最近 500 筆雙親 merge |
| 建立上版分支、排除未通過 UAT 的 merge | [Release Line E、F](features/release-line.zh-TW.md#fi批次排除與補回) | 固定起點建立獨立工作樹；依 Hold 建議、人工確認後由新到舊 revert，衝突即停 |
| 續接上一版時補回通過 UAT 的 merge | [Release Line I、G](features/release-line.zh-TW.md#fi批次排除與補回) | 勾選、預估衝突、執行前核對、批次 cherry-pick，以及中斷後接續、停止或放棄；不推送，不解衝突 |
| 在視窗內解衝突、請 AI 建議 | [Conflict Resolver](features/conflict-resolver.zh-TW.md) | 單一文字檔逐塊選邊與編輯；AI 只填入編輯器，不寫檔、不繼續操作 |
| 找回提交 | `a79b872` | Recovery Center A～D，依賴尚可存取的 Git 物件，不保證救回未提交內容 |
| 管理共用 Stash | [Stash Manager A～H](features/stash-manager.zh-TW.md) | 清單、分類差異、套用與建立、選檔還原、建分支、比較與批次清理。寫入固定工作樹，逐步核對；不自動清理。 |
| 檢視變更與平行工作 | `5585264`、`9ed8078`、`505621d` | 忽略產生檔、Diff Viewer 2.0、Worktree Manager A～F 與 Space 整合 |
| 拆開主視圖 | `d82b8e2`、`79df81c`、`774ecc9`、`5562c15`、`cdb8085`、`405200b`、`eb7ef18` | A～G：演算法、工作區、繪圖、視圖、互動、刷新、浮層；見[架構](architecture/overview.zh-TW.md) |
| 收斂依賴 | `700b25a`、`08bc6df` | H 按功能歸檔；I-1～I-4 共用 Git 讀取，不要求所有操作經過單一 SDK |
| 搜尋未載入與程式碼歷史 | `10f4f1c`、`8fe1d43` | A～D 完整可用歷史、視覺條件、語法、結果操作；E～H 圖上篩選、Pickaxe、儲存及記錄 |

在專案根目錄用 `git show <短 SHA> -- <路徑>` 追溯決策當時的實作。檔案搬移前的名稱可用 `git log --follow -- <目前路徑>` 查找。

## 明確暫緩

| 項目 | 原因與重啟條件 |
|---|---|
| Provider 2：Graph 上的審核與 CI 狀態 | 已有獨立 MR Review Center。只有需要不離開 Graph 的新操作時才重評；先界定網路請求預算與帳號隔離。 |
| Provider 4：自行處理 PAT | 現有 CLI 滿足需求。遇到明確無法支援的主機或流程，先評估系統憑證儲存，見 [ADR-0001](adr/0001-use-provider-cli.md)。 |
| Recovery E～F | 先交付 A～D，後續優先處理分支與標籤。恢復擴充前須另定資料保存期限、復原邊界與失敗演練，不把恢復分支視為完整備份。 |
| Git Client I-5、I-6 | 沒有要消除的具體寫入缺陷前，保留各操作的驗證與錯誤語意；見 [ADR-0010](adr/0010-defer-git-client-mutations.md)。 |

## 候選工作（非承諾）

- **Agent Selector**：現有自動選擇不是管理器；先界定跨工作樹、代理離線與多選時的目標。
- **多選提交、Rebase Fixup／Edit**：先定義順序、遇衝突時的中止及繼續方式。
- **大型 repo**：分開量測 history 深頁、工作樹掃描與遠端往返，才能決定是否做增量載入；目前的 Load more 不代表所有資料都增量更新。
- **AI Review、Explain、Commit Split**：先界定可傳出的資料與人工核准點。草稿功能不授權自動寫入或推送。

交付新項目時，更新此表的範圍與證據、功能文件和兩份操作手冊。若改變原決策，新增 ADR 並標記舊決策被取代，不覆寫歷史動機。
