# 復原中心：從 reflog 找回提交

假設剛做完 reset，想保留原先的提交又不想碰目前的修改：從工具列 **Reflog** 開啟 Recovery Center，選取該次 Reset，檢查 **Before** 的 SHA 和訊息，必要時用 **Compare Before / After** 比對。選 **Recover Before as New Branch…**，確認名稱後按 **Create Recovery Branch**，再選 **Done**。這只新增本機分支，**不會反向執行 reset，也不會切換工作樹**。

## 為什麼能找回圖上消失的提交？

假設 `main` 從 B 前進到 C，後來 reset 回 B，且沒有其他分支指向 C。移動的是分支指標，不是 C 的內容。只要 reflog 還能指出 C，而且 Git 仍能讀到該提交，就能替它新增一個名字。

```mermaid
flowchart TD
    Log["同一筆 reset 的 reflog 記錄"] -->|Before| C["提交 C：原分支頂端"]
    Log -->|After| B["提交 B"]
    Main["HEAD 指向 main"] --> B
    C -->|父提交| B
    C --> Check{"C 仍是可讀提交，且新名稱未占用？"}
    Check -->|否| Stop["停止，改選可用提交或名稱"]
    Check -->|是| Add["僅新增本機 recovery 分支"]
    Add --> Branch["recovery 分支指向 C"]
    Branch -->|Done| Keep["HEAD 仍在 main，工作檔不變"]
    Branch -->|Checkout Branch| Verify{"再查分支仍直接指向 C？"}
    Verify -->|否| Refuse["拒絕切換，不回滾建立步驟"]
    Verify -->|是| Switch["交給 Git 切換，禁止覆蓋忽略檔"]
    Switch -->|Git 拒絕| Refuse
    Switch -->|成功| Moved["HEAD 改指 recovery 分支，工作檔依 C 更新"]
```

圖中 `Before → C` 是日誌留下的線索，`C → B` 才是提交的父子關係。兩者不能互相推導：reset 可以跨越多筆提交，rebase 前後甚至可能在不同歷史線上。第一個判斷以下的箭頭則是復原的操作順序。復原中心不掃描所有失去引用的物件，也不會代替使用者決定哪些提交應重新合併。

## 先選對記錄來源

[讀取層](../../recovery/log.js) 只接受 `HEAD` 或完整的本機 `refs/heads/…`。工具列預設讀目前工作樹的 HEAD；也可從 [Branches](branch-manager.zh-TW.md) 的 **View Branch Reflog…** 進入。選單列出非符號的本機分支，不包含任意 revision 表達式。尚無首筆提交或分支沒有記錄時，清單可以是空的。

| Git 儲存方式 | 如何取得 Before／After |
| --- | --- |
| 檔案式 refs | HEAD 從該工作樹的 Git 目錄讀取，分支從共用 Git 目錄讀取。直接解析同一筆 reflog 的舊、新物件 ID、操作者、時間與動作；支援 40／64 位十六進位 ID，全零代表該端沒有提交。拒讀經符號連結指向的日誌。 |
| 其他後端 | 使用 `git log -g` 取得 Git 能提供的 After 與操作資訊，Before 留空。相鄰記錄可能已過期或有缺口，不能拿上一列推算。 |

[視窗](../../recovery/center.js) 每次以 100 筆為單位擴大讀取範圍，搜尋和類型篩選只涵蓋已載入項目。[分類](../../recovery/entries.js) 看 reflog 動作前綴，不看提交標題裡是否出現 `reset` 等字眼。篩選不重編 `HEAD@{n}`；新操作仍可能改變編號，所以載入更多時用兩端 ID、操作時間、訊息與操作者找回原列，復原則使用完整提交 ID。

**載入更多不是接著舊游標往下讀。** 每次從最新一筆重讀到「已載入筆數 + 100」，再多取一筆判斷能否繼續；找不到原列就選第一筆可見項目。這會重讀部分歷史，但可避免新操作插入後直接沿用舊位置。檔案後端先將 After ID 去重，每批最多 1,024 個以 `cat-file --batch-check` 確認類型，再用 `log --no-walk` 補提交訊息。搜尋可比對兩端 ID、selector、操作者、動作和 After 訊息，不會為搜尋逐筆載入 Before 的完整內文。

如果目前列沒有 Before，請找**另一筆明確列出所需 SHA 的記錄**，例如原提交當時的 After。連結工作樹間共用分支 reflog，但 HEAD 各自獨立；在另一個工作樹執行的操作，先切到該工作樹查看 HEAD，或查被移動的本機分支。不要直接把鄰近列當作遺失的一端。

## 怎麼看兩端與差異

[詳細資料](../../recovery/operation.js) 分別確認兩端物件是否仍為可讀的提交。Reset、Rebase、Amend 在 Before 可用時預選該端；其他操作通常選 After。選取後可複製 SHA、跳回圖上或和 HEAD 比較。兩端都存在才可比較前後。

連按方向鍵時，視窗先等 80 毫秒讓選取穩定，同時只跑一份詳情查詢；若選取已改變就略過中間列或捨棄舊結果。這避免在遠端機器為每次按鍵都啟動一次 Diff。代價是剛切換時會短暫看到 **Inspecting commits…**，此時不能沿用上一列的復原按鈕。

- `before only`／`after only` 來自 `rev-list --left-right --count A...B`，表示只從各側可達的提交數，**不是刪除或新增的檔案數**。
- `changed files` 另以兩端的 `git diff --find-renames --name-only` 計算，辨識出的改名只計一次。兩端是同一筆有效提交時皆為零；若缺物件而無法計算，不把未知當成零。
- `No recorded commit` 表示沒有記下該端；`Commit unavailable` 表示有 ID 但讀不到提交。檔案式記錄仍可保留缺失的一端，另一端若有效仍可復原。讀取不會自動下載缺失物件；reflog 不是備份，不能找回已清除的物件或從未提交的工作檔內容。

## 建立與切換分兩步

1. **建立**：在儲存庫所在機器重驗完整提交 ID 與字面分支名，排除既有 ref、符號 ref，以及任何工作樹已占用但還沒有首筆提交的分支名。以 `git update-ref --no-deref` 加上「原值必須不存在」的條件新增 ref，不設定 upstream，不改 HEAD、index 或工作檔。
2. **切換（選用）**：[Checkout Branch](../../recovery/view.js) 會再查分支仍直接指向剛復原的提交，再執行 `git switch --no-guess --no-overwrite-ignore`。這一步才可能改工作檔。若分支已移動、被替換或切換會覆蓋忽略檔，操作會停止；切換失敗不會撤銷剛建立的分支。

預設名稱是 `recovery/<動作或分支>-<前十碼>`，只用來辨識；真正交給 Git 的是表單保存的完整 SHA。分支名稱必須是字面值，不能利用 `@{-1}` 改指上一次簽出的分支。建立與切換成功時都會發出 `git-tree.branchesChanged`；若建立後才發現要保留目前工作目錄，直接 **Done** 即可，之後再從[分支管理](branch-manager.zh-TW.md)操作。

**失敗後先分辨是哪一步。** 建立時若名稱衝突，另取新名，不改寫現有 ref；若提交已清除，只能另找可讀副本。若建立的執行結果不明，先用 `git show-ref --verify refs/heads/實際分支名` 比對完整 SHA，不要連續建立多個替代分支。切換時的身分重驗與 `switch` 是兩個步驟，不是全庫鎖；失敗後先看 `git status` 與分支目前指向。

## 如何驗證

從專案根目錄執行：

```sh
node --test tests/recovery-entries.test.mjs tests/recovery-log.test.mjs tests/recovery-operation.test.mjs
```

要在 Herdr 重現圖中的情境，可另開終端，用以下命令建立**獨立、使用檔案式 refs 的暫存 repo**。需要支援 `--ref-format=files` 的 Git；整段在子 shell 執行，初始化失敗就停止。

```sh
(
  set -e
  demo=$(mktemp -d)
  cd "$demo"
  git init -q --ref-format=files -b main
  git config user.name Demo
  git config user.email demo@example.org
  git commit -qm B --allow-empty
  git commit -qm C --allow-empty
  git rev-parse HEAD
  git reset --soft HEAD^
  printf 'staged\n' > note
  git add note
  printf 'unstaged\n' >> note
  pwd
)
```

在輸出的目錄開 Git Tree，選 Reset 的 Before，指定 `recovery/demo`，建立後按 **Done**。在該目錄執行 `git rev-parse refs/heads/recovery/demo` 應等於先前印出的 C；`git branch --show-current` 仍是 `main`。`git diff --cached` 與 `git diff` 應分別保留兩次修改。B、C 都是空提交，因此此例的差異是 **1 before only、0 after only、0 changed files**。

**測試線索：** [動作判讀與重複提交](../../tests/recovery-entries.test.mjs) · [工作樹、日誌缺口與不同後端](../../tests/recovery-log.test.mjs) · [兩端統計與復原保護](../../tests/recovery-operation.test.mjs)。
