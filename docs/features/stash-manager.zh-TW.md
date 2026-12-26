# Stash Manager：在共用清單中選取，對指定工作樹操作

**A～H 已交付。** [操作手冊與實機畫面](../../README.zh-TW.md#stash-manager) · [ADR-0011](../adr/0011-stash-manager.md) · [物件研究](../research/git-objects.zh-TW.md) · [安全原則](../safety/git-operation-safety.zh-TW.md)。以下 SVG 為原始線框圖，與交付介面的差異見各節。

## 什麼問題值得另開一個視窗？

你在 `feature/refresh` 存下一半已暫存的修改，切到另一個 linked worktree 後，只想取回 `Session.kt`。原分支可能已刪除、基底不在 Graph 已載入的範圍，甚至最上面的 Stash 已不是剛才那筆。管理器必須讓你回答：**哪一次存放、哪個版本、要寫去哪裡、寫完還剩什麼？**

現行 [Graph 選單](../../menu.js) 可按物件 ID 套用、Pop、Drop 或複製 SHA，[主視圖](../../main.js) 可修改訊息。新視窗不取代這些入口，不把 Stash 當成分支，不跨機器搬移內容，不自動解衝突、清理或推送。

## A、B：從清單到某一版檔案

![管理器線框圖：清單選取後顯示快照分類（作用中為 All tracked）、檔案差異與固定的操作目標](../assets/stash-manager/manager-wireframe.svg)

從工具列開啟，或由 Graph 的 Stash 列帶入完整物件 ID 與原位置。開窗時固定 **機器、工作樹根目錄、分支或 detached HEAD 及其 OID**。切換 Herdr 焦點不改寫目標；要換工作樹就從另一個目標重新開啟。空清單提供建立入口；讀取失敗顯示錯誤和重新整理，不當成空清單。

1. 在 `{root,on}` 執行 `git stash list -z --format=%gd%x00%H%x00%gs%x00%ct%x00%P`，一次取得清單、時間和父項。保留 selector、完整 OID、reflog 摘要及原序；點 **Stack order** 切換時間排序，不改位置。時間是 Stash commit 時間，**不是**重新 store 的時間。來源分支只作提示，不可據此切換分支或決定刪除。
2. 搜尋訊息、分支提示或 OID 前綴。相同 OID 可有多筆，不能以 OID 當唯一列鍵；重新整理後不把選取自動轉給相同位置的新項目。顯示清單用虛擬列；只為可視列分批補統計，待載入與零變更分開。單筆失敗不清空其餘項目。
3. 選取後讀 `git rev-list --parents -n 1 <S>` 的直接父項，核實物件可讀並載入完整訊息。父項數量、物件或可見歷史不符合預期就停用依賴它的操作；不可把缺少基底當成空樹。Show in Graph 定位基底 B，找不到時保留詳情與可複製 OID。

[Git 物件圖與實驗](../research/git-objects.zh-TW.md)的箭頭指向父提交。下圖則從舊內容指向新內容，說明同一行在三個頁籤中為何有不同結果。這是一般 `stash push` 的例子，實際樹內容取決於建立選項。

```mermaid
flowchart LR
    B["B · 原本 return 0"] -->|Staged| I["I · 已暫存 return 1"]
    I -->|Unstaged| S["S · 工作樹 return 2"]
    B -->|All tracked| S
    Empty["空樹"] -.->|Extra files| U["U · 新增 notes.txt"]
```

| 頁籤 | 舊 → 新 | 讀法與反例 |
|---|---|---|
| All tracked | B → S | 不是各頁筆數相加：同一行先改後還原，這頁可能沒有變化。 |
| Staged | B → I | 取回的是 I 版本，不是現在的 index。 |
| Unstaged | I → S | 同一路徑可同時出現在兩頁；取 S 完整檔不等於只套這段 patch。 |
| Extra files | 空樹 → U | 有第三父項才提供。使用 `git diff-tree --root -r` 讀取無父項的 U，不能從內容可靠分辨哪些原為 ignored。 |

追蹤檔使用 `git diff --raw --numstat -z --find-renames <old> <new> --`，保留改名前後路徑、模式、刪除和二進位標記。按檔才查內容，路徑使用 literal pathspec，沿用 [Diff 呈現](diff-viewer.zh-TW.md)，不把截斷或忽略空白的結果用於寫入。額外檔案可參考[搜尋詳情](../../search/detail-git.js)保留來源物件 ID 的做法。

## 模組如何分工

清單的 **Tracked** 數字只計 B → S 的變更路徑數，不會把同一檔的 staged 和 unstaged 加兩次。選定頁籤才讀取該組檔案，按檔案開啟獨立 Diff。**Restore Files…** 將檔案清單切換為勾選模式。畫面送出意圖，不自行執行 Git。

```mermaid
flowchart TD
    Entry["Toolbar / Graph"] --> Registry["core/overlays.js 註冊"]
    Registry --> M["stash/manager.js · 目標、選取及請求版本"]
    M --> V["view.js、forms.js · 清單與預覽"]
    M --> R["stash-git.js · 清單與父樹"]
    R --> Read["git/client.js · 讀取"]
    M --> W["workflow.js · 確認與結果"]
    W --> A["actions.js · 套用、改名、移除與批次計畫"]
    W --> C["create.js · 建立與切換分支"]
    W --> Restore["restore.js · 選檔"]
    A --> Guard["guard.js · 重驗目標與原清單"]
    C --> Guard
    Restore --> Guard
    A --> Locks["git/stash-files.js · 鎖與備份"]
    M --> D["stash/compare.js"]
    D --> Diff["diff/ · 顯示"]
    D --> Compare["compare/ · 端點比較"]
```

開窗讀清單，切列遞增詳情請求版本，回寫前比對視窗、目標、版本及選取；例如先選 A 再選 B，晚到的 A 不能覆蓋 B。相同樹的檔案統計可依完整端點快取，工作樹比較不沿用舊值。手動刷新或寫入後重讀，通知同機器同共用 Git 目錄的其他視窗失效，不增加 Graph 輪詢。遠端執行、版本檢查和檔案處理都在 `on`，不以本機路徑替代。

## C：寫入與取消的界線

確認畫面綁定原始清單、選取列、操作、目的工作樹、HEAD、相關 index 與工作檔版本。狀態字母相同不代表內容沒變。核對不到就重新預覽。複製 SHA／訊息不寫入。Apply 明示預設不要求 `--index`，不保證還原原本的 staged 分界。Pop 必須分別回報「套用」及「移除」。

```mermaid
sequenceDiagram
    actor U as 使用者
    participant M as Manager
    participant G as 寫入保護
    participant R as 目標機器上的 Git
    U->>M: 確認 Pop，固定 S 和目標
    M->>G: 傳入預覽時的清單與工作樹版本
    G->>R: 核對可支援的後端、清單及目標
    alt 過期、歧義或不支援
        G-->>M: 停止，未套用
    else 可套用
        G->>R: git stash apply S
        alt 衝突或失敗
            G-->>M: 不刪除，列出需檢查的工作檔
        else 已套用
            G->>R: 在移除保護內再驗清單與身分
            alt 可安全移除且事後驗證成功
                G-->>M: 已套用且已移除
            else 移除前已變動
                G-->>M: 已套用，未執行移除，勿再套用
            else 寫入後失聯或驗證失敗
                G-->>M: 移除結果未知，重新讀取後人工核對
            end
        end
    end
    M-->>U: 分步結果與下一步
```

**既有能力不是完整保證。** [changeStash](../../git/stash.js) 需要目標機器的 Python 3 與 files 後端；Pop 在套用前查位置，套用時不持有 ref 鎖，之後與 Drop 一樣在鎖內檢查位置及 OID。Rename 才比完整訊息清單、要求 OID 唯一且拒絕簽名物件；新訊息產生新 OID，成功後不可沿用舊鍵。一般改寫會暫存原 reflog；最後一筆走釋鎖後的 `update-ref -d` 舊值檢查，不等於整份清單的原子比較。備份也不是永久撤銷功能。

管理器的[寫入保護](../../stash/guard.js)在目標機器以 Python 3.8+ 重查工作樹路徑、共用目錄、HEAD、分支及清單。套用前另比對 [index 與工作檔指紋](../../stash/work-state.js)。[移除和改名](../../stash/actions.js)在鎖內核對**所選項目及預期清單**、原始 reflog 的檔案身分、時間與內容；相同 SHA 重複、鎖衝突或後端不支援，就拒絕移除。清空最後一筆用 Git 2.27+ 的 `update-ref --stdin` 交易，在 prepare 與 commit 之間重驗。已知不支援時 Pop 預覽會阻止送出；可另選 Apply，不暗中降級。Drop 須另行勾選，列出訊息、OID 與共用範圍。Git 工作目錄沒有全程鎖，核對後其他程序仍可能寫入，失聯不能推斷成功或失敗。

下圖是視窗狀態。只有 `Writing` 期間禁止一般關閉；圖中只畫出讀取與清單階段的關閉。寫入回應後重讀並保留分步結果。

```mermaid
stateDiagram-v2
    direction LR
    [*] --> Loading
    Loading --> Ready: 清單可用或為空
    Loading --> ReadError: 讀取失敗
    Loading --> [*]: 關閉
    ReadError --> Loading: 手動重讀
    ReadError --> [*]: 關閉
    Ready --> Loading: 重新整理
    Ready --> [*]: 關閉
    Ready --> Preview: 選擇操作
    Preview --> Ready: 取消
    Preview --> Validate: 確認
    Validate --> Stale: 過期、歧義或不支援
    Stale --> Loading: 放棄舊授權
    Validate --> Writing: 仍符合
    Writing --> Done: 驗證完成
    Writing --> Conflict: 衝突或套用失敗
    Writing --> Partial: 已套用但未刪除
    Writing --> Unknown: 中斷或結果不明
    Done --> Loading: 更新
    Partial --> Loading: 僅重讀
    Conflict --> Loading: 人工處理後重讀
    Unknown --> Loading: 核對現況
```

Esc 先取消預覽；讀取中關閉只忽略晚到結果，釋放輸入與捲動資源。寫入時禁止重送與一般關窗動作；主機強制關閉或連線中斷不代表 Git 已停止。重新開啟先核對清單、HEAD、`git status` 及實際差異，不能把「重讀」實作成重新執行。

## D：建立 Stash

![建立線框圖：目標、預覽數量、模式與包含忽略檔的額外確認](../assets/stash-manager/create-stash-wireframe.svg)

在確認前列出 staged、unstaged、untracked、ignored 與衝突；同一檔可跨組，不把相加結果當唯一檔案數。訊息有值才以獨立 `-m` 參數傳入。未有 HEAD、未解衝突、沒有符合範圍的檔案或版本不支援時停用建立並解釋原因。

| 模式 | `git stash push` 參數 | 需說清楚的結果 |
|---|---|---|
| 一般 | 無額外參數 | 存追蹤檔修改，不含未追蹤檔。 |
| 保留 index | `--keep-index` | 已暫存內容仍留在工作區，不表示從快照移除。 |
| 只存已暫存 | `--staged` | 不與另兩種擴充範圍併用；重疊修改可能使清理失敗。 |

一般或保留 index 可另選 `--include-untracked` 或 `--all`，兩者互斥。`--all` 另列 ignored 數量，提醒大型產物、金鑰及本地設定也會寫入物件庫並從工作樹移走，另行勾選才可送出。不可用 `--all` 作相容性退路。比對前後清單與工作樹，不能只看退出碼；若已存入但清理失敗，顯示新項目與殘留變更，不再 push。

## E、F、G：取回或比較

![選檔線框圖：明示完整檔來源與目的，拒絕覆寫既有修改](../assets/stash-manager/restore-files-wireframe.svg)

- **E 還原**：選擇 S、I 或 U 的完整檔案，不做差異套用。先比對目的路徑、檔案類型、index、工作樹及未追蹤碰撞。預覽新增、取代及涉及刪除的項目；拒絕衝突、髒路徑、symlink 穿越、子模組及無法核實的覆寫。改名不能默刪舊路徑，刪除需另列明並確認。逐檔再驗，僅寫工作樹，index 與 Stash 不動；U 的新檔維持未追蹤或被忽略。中途失敗列出完成與未處理項目，不宣稱批次原子性。參照[歷史還原](file-history-and-blame.zh-TW.md)的邊界。
- **F 建立分支**：預設從 B 而不是 S 建分支。驗證分支名、同名 ref、工作樹乾淨及切換條件；列出起點與預計套用的 S。建立、切換、核對 HEAD 後再 Apply。若已建分支但套用衝突，保留新分支與來源，提示目前位置。不能直接用成功後可能刪來源的 `git stash branch`。
- **G 比較**：先選左端快照再選右端 HEAD、分支、工作樹或另一筆 Stash。預設直接比較並顯示方向。例如 S1→S2 含兩個基底本身的差異，不是兩個 patch 的差。傳給 [Compare](../../compare/compare-git.js) 的是解析後的完整 commit OID，不是 selector。U 只比較其路徑集合，缺檔要顯示不存在，不能拿稀疏 U 與完整專案做整樹比較。工作樹結果標明是即時資料。

## H：清理

![清理線框圖：三筆候選已手動勾選兩筆，檢視區列出精確清單，二次確認未勾選時 Drop 停用](../assets/stash-manager/cleanup-wireframe.svg)

依訊息、分支提示及 30／60／90 天篩選，列明時間欄位與截止時間。篩選不等於勾選：候選一開始都未勾選，上圖是手動勾選兩筆後的檢視步驟。改條件作廢預覽。二次確認列出精確清單，提醒所有 linked worktree 受影響。每成功刪除一筆，從**原預期清單**移除該筆，計算下一筆位置並與實際清單比對；不能把未知變化直接吸收為新基準。

例如最新到最舊為 A、B、C，選 A、C。刪 A 後預期為 B、C；若另一個終端插入 D，實際為 D、B、C，立即停止並列出 A 已刪、C 未處理。即使可搜尋到 C，也不延用舊授權。部分失敗不回滾他人變更、不自動重試、無定時清理。

## 驗收矩陣

`node --test tests/stash-*.test.mjs tests/work-git.test.mjs tests/compare-git.test.mjs tests/menu.test.mjs`。下表也包含需另做的宿主、遠端和故障情境，不等於已執行報告。

用隔離 repo，至少配置主工作樹、linked worktree 與 detached HEAD。保留每步前後的 `git stash list --format=%H%x00%gs`、HEAD、`git ls-files --stage -z`、追蹤與未追蹤檔案內容，不能只比狀態字母。[既有測試](../../tests/work-git.test.mjs) 涵蓋部分改名、位置移動與移除，不涵蓋管理器。

| 階段 | 操作與反例 | 必須看見 |
|---|---|---|
| A | 空清單、基底不在 Graph、同 OID 多筆、遠端失聯 | 空與錯誤可分辨；清單不依賴 Graph；不誤選重複列。 |
| B | 同檔 staged/unstaged、中文含換行路徑、改名、二進位、快速切列 | 四類來源正確、無過期回寫、沒有背景逐檔 Diff。 |
| C | 在預覽與套用間插入一筆；在套用後改清單；製造衝突或改名失敗 | 分別為拒絕、部分完成、保留衝突現場；不刪錯、不重套。 |
| D | 一般、Keep Index、Staged Only、含 ignored、無可存變更 | 比對父樹和殘留內容；取消額外確認時無寫入。 |
| E | 同狀態但內容已變、未追蹤碰撞、批次第二檔失敗 | 拒絕覆寫，保留 index 與來源，逐檔回報。 |
| F | 分支重名、切換失敗、成功套用 | 不覆蓋 ref、不向錯誤分支套用，來源仍在。 |
| G | 兩筆基底不同、U 缺檔、切換比較方向 | 端點可辨，不把專案其餘檔案列為刪除。 |
| H | 清單重排、同值重建、取消確認、另一工作樹同時新增 | 已完成、未處理、未知分列；無法驗明身分即停止。 |

量測開窗到首批可見列、首次選取到檔案列表及遠端命令次數。若完整清單成本過高再評估分頁；不能以分頁後的局部清單作為全域刪除依據。沒有可驗證的移除保護，就不開放相關寫入。
