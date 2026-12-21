# 復原中心：從 reflog 找回提交

假設剛做完 reset，想保留原先的提交又不想碰目前的修改：從工具列 **Reflog** 開啟 Recovery Center，選取該次 Reset，檢查 **Before** 的 SHA 和訊息，必要時用 **Compare Before / After** 比對。選 **Recover Before as New Branch…**，確認名稱後按 **Create Recovery Branch**，再選 **Done**。這只新增本機分支，**不會反向執行 reset，也不會切換工作樹**。

## 先選對記錄來源

[讀取層](../../recovery/log.js) 只接受 `HEAD` 或完整的本機 `refs/heads/…`。工具列預設讀目前工作樹的 HEAD；也可從 [Branches](branch-manager.zh-TW.md) 的 **View Branch Reflog…** 進入。選單列出非符號的本機分支，不包含任意 revision 表達式。尚無首筆提交或分支沒有記錄時，清單可以是空的。

| Git 儲存方式 | 如何取得 Before／After |
| --- | --- |
| 檔案式 refs | HEAD 從該工作樹的 Git 目錄讀取，分支從共用 Git 目錄讀取。直接解析同一筆 reflog 的舊、新物件 ID、操作者、時間與動作；支援 40／64 位十六進位 ID，全零代表該端沒有提交。拒讀經符號連結指向的日誌。 |
| 其他後端 | 使用 `git log -g` 取得 Git 能提供的 After 與操作資訊，Before 留空。相鄰記錄可能已過期或有缺口，不能拿上一列推算。 |

[視窗](../../recovery/center.js) 每次以 100 筆為單位擴大讀取範圍，搜尋和類型篩選只涵蓋已載入項目。[分類](../../recovery/entries.js) 看 reflog 動作前綴，不看提交標題裡是否出現 `reset` 等字眼。篩選不重編 `HEAD@{n}`；新操作仍可能改變編號，所以載入更多時用兩端 ID、操作時間、訊息與操作者找回原列，復原則使用完整提交 ID。

## 怎麼看兩端與差異

[詳細資料](../../recovery/operation.js) 分別確認兩端物件是否仍為可讀的提交。Reset、Rebase、Amend 在 Before 可用時預選該端；其他操作通常選 After。選取後可複製 SHA、跳回圖上或和 HEAD 比較。兩端都存在才可比較前後。

- `before only`／`after only` 來自 `rev-list --left-right --count A...B`，表示只從各側可達的提交數，**不是刪除或新增的檔案數**。
- `changed files` 另以兩端的 `git diff --find-renames --name-only` 計算，辨識出的改名只計一次。兩端是同一筆有效提交時皆為零；若缺物件而無法計算，不把未知當成零。
- `No recorded commit` 表示沒有記下該端；`Commit unavailable` 表示有 ID 但讀不到提交。檔案式記錄仍可保留缺失的一端，另一端若有效仍可復原。讀取不會自動下載缺失物件；reflog 不是備份，不能找回已清除的物件或從未提交的工作檔內容。

## 建立與切換分兩步

1. **建立**：在儲存庫所在機器重驗完整提交 ID 與字面分支名，排除既有 ref、符號 ref，以及任何工作樹已占用但還沒有首筆提交的分支名。以 `git update-ref --no-deref` 加上「原值必須不存在」的條件新增 ref，不設定 upstream，不改 HEAD、index 或工作檔。
2. **切換（選用）**：[Checkout Branch](../../recovery/view.js) 會再查分支仍直接指向剛復原的提交，再執行 `git switch --no-guess --no-overwrite-ignore`。這一步才可能改工作檔。若分支已移動、被替換或切換會覆蓋忽略檔，操作會停止；切換失敗不會撤銷剛建立的分支。

**測試線索：** [動作判讀與重複提交](../../tests/recovery-entries.test.mjs) · [工作樹、日誌缺口與不同後端](../../tests/recovery-log.test.mjs) · [兩端統計與復原保護](../../tests/recovery-operation.test.mjs)。
