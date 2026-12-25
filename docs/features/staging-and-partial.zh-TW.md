# 暫存、局部套用與提交

點選圖上的 **Uncommitted changes**，或從 [Worktree Manager](worktree-manager.zh-TW.md) 選 **View Changes**，會開啟該工作樹的暫存視窗。**勾選檔案只決定這次 Stage／Unstage 的範圍；Commit 和 Amend 一律使用整個暫存區（index）。**

## 同一路徑為何會出現兩次？

[檔案清單](../../staging/work.js) 依 [Git 狀態](../../staging/work-git.js) 的兩個欄位分組。`git status --porcelain=v1 -z --no-renames` 以 NUL 分隔路徑，改名按刪除與新增處理。一般追蹤檔的 `XY` 中，X 描述 HEAD → index，Y 描述 index → 工作目錄；`MM` 因此會列在兩區。`??` 只列在 Unstaged，未合併狀態則走衝突處理。

```mermaid
flowchart LR
    Head["HEAD：上一筆提交"] -->|Unstage 整檔或局部| Index["Index：下一筆提交的內容"]
    Index -->|Commit 或 Amend| Head
    Index -->|首筆提交前 Unstage 整檔| Unindex["rm --cached 只移出 index"]
    Work["Working Tree：磁碟上的檔案"] -->|Stage| Index
    Index -->|Discard 已追蹤的未暫存變更| Work
    Work -->|確認丟棄未追蹤檔| Remove["直接刪除，沒有 index 版本可取回"]
```

圖中箭頭表示**操作取用哪一側的內容**，不是 diff 的顯示方向；指向 `rm --cached` 和「直接刪除」的兩條只表示移除。Stage／Unstage 不會改寫工作檔；Discard 不更新 index。以下假設 HEAD 的內容是 H，先暫存版本 A，再把工作檔改成 B：Staged 預覽 H → A，Unstaged 預覽 A → B。

| 來源與動作 | 整檔 | 區塊（hunk）或選取行 |
| --- | --- | --- |
| Unstaged → Stage | `git add --all -- <路徑>` 更新 index | 正向 `git apply --cached` |
| Staged → Unstage | 從 HEAD 還原 index；尚無首筆提交時用 `rm --cached`，保留工作檔 | 對 HEAD → index 的差異執行 `git apply --cached --reverse` |
| Unstaged → Discard | 從 **index** 還原工作檔；未追蹤檔用 `git clean -f -- <路徑>` 刪除 | `git apply --reverse` 只改工作檔 |

因此對 B 執行整檔 Discard 會回到 A，不會回到 HEAD。Discard 需確認，未追蹤檔刪除後沒有 Git 版本可還原。整檔操作會重讀狀態並核對路徑與狀態碼，但**相同狀態碼不代表內容相同**。有外部編輯時應先 Refresh。**Discard All** 對 Unstaged 區每個檔案套用同樣規則，不動 index 和忽略檔；要連已暫存內容一起捨棄，改用圖上變更列右鍵的 **Discard all changes**。整批先核對，任一檔案狀態改變、有衝突、是子模組或位於巢狀 repo 內，就全部不動；通過後先刪未追蹤檔，再還原追蹤檔，中途失敗不會回復已處理的部分。篩選後，批次操作只處理可見項目；若其中有衝突或巢狀儲存庫目錄，不能直接對全部可見項目操作。

即使 B 恰好改回 H，兩區仍可能各有一份相反的差異，而 [Compare](compare.zh-TW.md) 的 HEAD → Working Tree 會顯示沒有淨變更。若這時直接 Commit，提交的是 A。要排除某一檔，需先 Unstage，不能只取消勾選或把它篩掉。

## 怎麼從畫面選取還原出 patch？

在 [Diff Viewer](diff-viewer.zh-TW.md) 點文字可單選新增或刪除行，Shift 選範圍，Cmd/Ctrl 切換。按行側的 `＋`／`−` 則是**立即執行**，連續的替換區會一起處理。工具列可一次操作一個完整 hunk，或跨 hunk 選取多行，不能把兩種選取混在一次操作。Discard 另需明確確認。下圖實線是操作或呼叫，虛線是回覆。

```mermaid
sequenceDiagram
    actor User as 使用者
    participant UI as Diff 視窗
    participant Partial as staging/partial.js
    participant Repo as 儲存庫所在機器
    User->>UI: 選取行或區塊並指定操作
    opt Discard
        UI-->>User: 顯示丟棄範圍
        User->>UI: 確認才繼續，取消不寫入
    end
    UI->>Partial: 路徑、來源、完整原始 diff、選取座標與操作
    Partial->>Partial: 驗證單檔 patch，重算選取區段並再次驗證
    break 操作、路徑、patch 或選取無效
        Partial-->>UI: 顯示錯誤，停用舊 patch，不建立暫存檔
    end
    Partial->>Repo: 建立私有暫存檔並分段寫入
    Partial->>Repo: 重查狀態、index 項目、檔案型別與完整差異
    alt 衝突、型別不支援或原始差異已變
        Partial->>Partial: 停止，不執行 apply
    else 重驗通過
        Partial->>Repo: 依操作執行 git apply
        Repo-->>Partial: 成功或 Git 錯誤
    end
    Partial->>Repo: finally 清除暫存檔
    alt 成功
        Partial-->>UI: 通知操作完成
        UI->>UI: 發出 workChanged 並重新載入差異
    else 失敗，含已套用但清除失敗
        Partial-->>UI: 顯示錯誤，停用舊 patch，要求重讀
    end
```

1. [Diff 視窗](../../diff/diff.js) 保留原始 diff 與每列的 `hunk`、`lineIndex`。折行、Tab 展開和左右補白只供閱讀，不是 patch 的來源。[局部套用](../../staging/partial.js) 會檢查操作是否與來源相符、路徑是否合法、檔頭是否為支援的單檔格式，再核對 hunk 座標、行數與檔尾標記。
2. 重建時固定**套用前的那一側**。Stage 正向套到 index，略過未選的 `+`、把未選的 `-` 改成上下文。Unstage 和 Discard 反向套用，略過未選的 `-`、把未選的 `+` 改成上下文。每段重新計算起點、行數與前段累積位移；若部分套用後兩側仍有檔案，需把對應的 `/dev/null` 改回路徑。保留 CRLF 與所屬行的無換行標記，不順帶套用既有檔案的權限變更。
3. 以 `umask 077` 建立暫存檔，每次最多寫入 8,192 個 JavaScript 字串單位，避免單一命令參數過長。比對的是**重讀的完整原始 diff**，不是只看選取的那幾行。這能發現預覽過期，但重驗與 `git apply` 是不同指令，沒有跨程序鎖住工作檔。若讀取、套用或清理失敗，先 Refresh 核對實際狀態，不自動重試或改做整檔操作。

### 為什麼只選一側不等於替換？

假設 index 兩行是 `old`、`end`，工作檔是 `new`、`end`。從同一初始狀態各自執行一次：

| Stage 選取 | 套用後的 index | 工作檔 |
|---|---|---|
| 只選 `-old` | 只剩 `end`，尚未加入 `new`。 | `new`、`end` |
| 只選 `+new` | `old`、`new`、`end`，舊行仍在。 | `new`、`end` |
| 兩行都選，或按替換區的行側按鈕 | `new`、`end`。 | `new`、`end` |

[顯示上限](../../diff/diff-lines.js) 為 5,000 列、單列 2,000 個 JavaScript 字串單位。遭截斷、忽略空白或自訂上下文的 diff 不允許局部寫入；後兩者可用 Reset view 還原。二進位檔、符號連結、子模組、純權限變更及衝突不適用文字 patch。未追蹤文字檔則以 `/dev/null` 為基準，首次局部暫存後會重新判斷追蹤狀態。

## 衝突與提交的檢查不同

- 點衝突檔案或 **Resolve…** 會開啟 [Conflict Resolver](conflict-resolver.zh-TW.md)，可選邊、編輯並請 AI 建議。
- **Mark as Resolved…** 不是自動解衝突。[解析流程](../../staging/resolve-git.js) 只暫存已編輯的單一一般檔案或刪除結果。預覽綁定 HEAD、各衝突 stage、檔案內容與模式；取得 index 鎖後重驗，仍有疑似衝突標記需另行確認。此步驟不會自動繼續 merge 或 rebase。
- 提交前重查無衝突、確有暫存變更，並比對目前分支、HEAD 與完整 `diff --cached --raw` 的指紋。即使路徑相同，重新暫存也可能使草稿過期，須複核或重新產生。Amend 可沿用原訊息或改用草稿；發布警告依本機遠端追蹤 ref 判斷，不自動推送。

這裡的 **Amend** 要有上一筆提交及已暫存的變更，沿用訊息時傳 `--amend --no-edit`，不需要另寫草稿。不要與[分支圖編輯 HEAD 訊息](../../main.js)混淆：後者核對 HEAD 後使用 `--amend --only --allow-empty`，刻意不把已暫存內容寫進去。

## 如何驗證

在專案根目錄執行 `node --test tests/partial.test.mjs tests/work-git.test.mjs tests/resolve-git.test.mjs`。跨 hunk 案例分別暫存第一段與末段的一行，再反向取消；未選的工作檔內容必須完整保留。另一案例在讀取 diff 後再次編輯同一路徑，舊 Discard 必須失敗且保留後來的編輯。

手動操作只在可拋棄的測試 repo 進行。以已提交的 `demo.txt` 重現 H、A、B，分別讀 `git show HEAD:demo.txt`、`git show :demo.txt` 和工作檔。先取消整檔 Discard，三者都應不變；確認後應為 H、A、A。再 Unstage，應為 H、H、A。這能區分「保留 index」和「保留工作檔」兩種承諾，詳見[破壞性操作與復原](../safety/destructive-operations.zh-TW.md)。

**測試線索：** [整檔、首筆提交與 Amend](../../tests/work-git.test.mjs) · [跨區塊、檔尾與過期差異](../../tests/partial.test.mjs) · [衝突標記與 index 鎖](../../tests/resolve-git.test.mjs)。
