# 暫存、局部套用與提交

點選圖上的 **Uncommitted changes**，或從 [Worktree Manager](worktree-manager.zh-TW.md) 選 **View Changes**，會開啟該工作樹的暫存視窗。**勾選檔案只決定這次 Stage／Unstage 的範圍；Commit 和 Amend 一律使用整個暫存區（index）。**

## 同一路徑為何會出現兩次？

[檔案清單](../../staging/work.js) 依 [Git 狀態](../../staging/work-git.js) 的兩個欄位分組。`git status --porcelain=v1 -z --no-renames` 以 NUL 分隔路徑，改名按刪除與新增處理。若先暫存 A，再把工作檔改成 B，兩區都會列出該檔：

| 來源與動作 | 整檔 | 區塊（hunk）或選取行 |
| --- | --- | --- |
| Unstaged → Stage | `git add --all -- <路徑>` 更新 index | 正向 `git apply --cached` |
| Staged → Unstage | 從 HEAD 還原 index；尚無首筆提交時用 `rm --cached`，保留工作檔 | 對 HEAD → index 的差異執行 `git apply --cached --reverse` |
| Unstaged → Discard | 從 **index** 還原工作檔；未追蹤檔用 `git clean -f -- <路徑>` 刪除 | `git apply --reverse` 只改工作檔 |

因此對 B 執行整檔 Discard 會回到 A，不會回到 HEAD。Discard 需確認，未追蹤檔刪除後沒有 Git 版本可還原。整檔操作會重讀狀態並核對路徑與狀態碼，但**相同狀態碼不代表內容相同**。有外部編輯時應先 Refresh。篩選後，批次操作只處理可見項目；若其中有衝突或巢狀儲存庫目錄，不能直接對全部可見項目操作。

## 怎麼從畫面選取還原出 patch？

1. [Diff 視窗](../../diff/diff.js) 保留原始 diff 與每列的 `hunk`、`lineIndex`，不從折行或左右對齊後的文字重建。點文字可單選新增或刪除行，行側的快速選取可涵蓋整段替換；Shift 選範圍，Cmd/Ctrl 切換。一次套用一個完整 hunk，或跨 hunk 選取多行。
2. [局部套用](../../staging/partial.js) 只接受完整、單檔的文字 patch。正向時略過未選的新增行、把未選的刪除行改作上下文；反向則相反。接著重算每段起點、行數與累積位移，處理 `/dev/null`、CRLF 和檔尾無換行標記，再驗證一次。這樣只選替換的一側也不會順帶套用另一側。
3. 在儲存庫所在機器分段寫入私有暫存檔，重新檢查衝突、追蹤狀態與檔案型別，並逐字比對重讀的原始 diff。不同就停止，需重新載入；成功則送出 `git-tree.workChanged` 並重讀差異。暫存檔在 `finally` 清除。

[顯示上限](../../diff/diff-lines.js) 為 5,000 列、單列 2,000 個 JavaScript 字串單位。遭截斷、忽略空白或自訂上下文的 diff 不允許局部寫入；後兩者可用 Reset view 還原。二進位檔、符號連結、子模組、純權限變更及衝突不適用文字 patch。未追蹤文字檔則以 `/dev/null` 為基準，首次局部暫存後會重新判斷追蹤狀態。

## 衝突與提交的檢查不同

- **Mark as Resolved…** 不是自動解衝突。[解析流程](../../staging/resolve-git.js) 只暫存已編輯的單一一般檔案或刪除結果。預覽綁定 HEAD、各衝突 stage、檔案內容與模式；取得 index 鎖後重驗，仍有疑似衝突標記需另行確認。此步驟不會自動繼續 merge 或 rebase。
- 提交前重查無衝突、確有暫存變更，並比對目前分支、HEAD 與完整 `diff --cached --raw` 的指紋。即使路徑相同，重新暫存也可能使草稿過期，須複核或重新產生。Amend 可沿用原訊息或改用草稿；發布警告依本機遠端追蹤 ref 判斷，不自動推送。

**測試線索：** [整檔、首筆提交與 Amend](../../tests/work-git.test.mjs) · [跨區塊、檔尾與過期差異](../../tests/partial.test.mjs) · [衝突標記與 index 鎖](../../tests/resolve-git.test.mjs)。
