# 破壞性操作與復原

**Reflog 記錄 ref 的移動，不是工作目錄的備份。** 動手前先確認機器、工作樹路徑、目前分支與預計保留的版本。要保留已提交的歷史，可先在原 tip 建立分支；未提交內容須另存、提交或 stash，忽略檔另行備份。Git Tree 沒有為每次刪除自動建立安全快照。

**備份是操作建議，不是程式自動執行的前置步驟。** 以下依實際入口區分；確認按鈕能降低誤觸，不等同於[寫入前的版本核對](git-operation-safety.zh-TW.md)。

在打算操作的工作樹根目錄先做一次盤點。下列命令只用來檢視，不會替你保存檔案：

```sh
git rev-parse --show-toplevel
git status --short --branch --untracked-files=all --ignored
git diff --cached --stat
git diff --stat
git clean -nd
```

後兩種 diff 分別檢視 index 和工作檔，未追蹤檔與忽略檔另看 status。`clean -nd` 只預演**此刻**從目前目錄執行 `clean -fd` 的範圍，不會預演 `reset --hard`，也不能保證 reset 之後清單相同。若有任何版本不能失去，先把它另存到操作範圍外並確認能讀回。

## 丟棄變更與改寫歷史

| 入口 | 會改動什麼 | 要保留什麼就不能這樣做 |
|---|---|---|
| Staging → Unstage | 把所選內容移出 index，不還原工作檔。 | 若 index 裡有一份不同於 HEAD 和工作檔的版本，先保留該版本。 |
| Staging → Discard、Discard All | 確認後，追蹤檔以 **index** 為來源執行 `restore --worktree`；未追蹤檔則對該路徑 `clean -f`。衝突、子模組和巢狀 repo 有額外限制。 | 要留未暫存內容就不要確認。整檔只重查路徑與狀態，不逐位元組核對，因此確認期間若有代理仍在編輯同一批檔案，新內容也會一併捨棄；Discard All 只處理確認時列出的檔案，之後新增的不受影響；只想刪一部分可用 Discard selected／hunk。 |
| 變更列右鍵 → Discard all changes | 再次點選後，在該列工作樹先 `reset --hard HEAD`，成功才 `clean -fd`。丟棄已暫存和未暫存修改，再清除非忽略的未追蹤檔與目錄。 | 不受 Staging 篩選或勾選限制，沒有逐檔快照。`clean` 沒有 `-x`，但 hard reset 仍可能移除妨礙還原追蹤檔的路徑。第二步失敗不會撤銷第一步。 |
| 檔案右鍵、File History → Restore this version／Restore HEAD version | 將歷史一般檔寫到目前的目標路徑，不改 index。預覽綁定來源、HEAD、index、檔案內容與權限；該路徑有未提交的變更時須再次確認，只有已暫存的變更或未追蹤的同名檔也算。 | 這不是「取消暫存」。先保留目前工作檔；不支援衝突、符號連結、子模組或穿越巢狀 repo。 |
| Commit 右鍵 → Reset | `--soft` 移動 HEAD、保留 index 和工作檔；`--mixed` 另將 index 重設為目標；`--hard` 連工作檔一起重設。只有 hard 要再確認。 | 三者都可能讓原提交離開目前分支；hard 不等同於 Discard all，沒有接著跑全目錄 `clean`。 |

來源：[menu.js](../../menu.js)、[staging/work-git.js](../../staging/work-git.js)、[staging/partial.js](../../staging/partial.js)、[history/restore.js](../../history/restore.js)、[history/restore-git.js](../../history/restore-git.js)。

**Discard all 停在第二步**：`reset --hard HEAD` 成功已經改過 index 和追蹤檔；`clean -fd` 也可能先刪掉部分路徑才報錯。重新盤點剩餘檔案，不要再次按 Discard all。若 HEAD 仍指向同一筆提交，切回該提交也不會找回未提交的內容；先查先前的 stash、編輯器本機歷史或獨立備份。若是第一步就失敗，選單不會繼續 `clean`，仍須檢查工作樹現況。

- **Amend**：[HEAD 訊息編輯](../../main.js) 重查 HEAD OID，使用 `--amend --only`，已暫存內容不併入；[Amend previous commit](../../staging/work.js) 會併入全部暫存內容，選擇保留舊訊息也一樣。兩者都可能改寫已發布歷史；追蹤 ref 的提示不是伺服器即時狀態。
- **Rebase／Merge**：[Graph 與 Branch Manager 的分支右鍵選單](../../refs/action-git.js) 核對目前分支、HEAD 和所選 tip，用 OID 操作並停用 autostash。更新所選分支時要求工作樹乾淨，切換後再核對；後續失敗不會自動切回。圖上拖曳則依選單中的 ref 執行，Merge 會先切到來源分支。[Interactive rebase](../../rebase/rebase.js) 對線性歷史使用 `-i --autostash`，有 Drop 時需再確認。不要在編排期間從別處切分支或提交；Start 沒有重查整份待重放清單。要在共享歷史抵銷一筆變更，可考慮 Revert，合併提交以第一個 parent 為主線。
- **衝突**：[提示列](../../views/conflict.js) 的 Abort 放棄當次 merge、rebase、cherry-pick 或 revert，可能捨棄解衝突時的手動修改。要保留這些修改先另存。Abort 不是一般復原鍵，也不適用於 stash apply。cherry-pick 停下且追蹤檔沒有任何變更時，Continue 會換成 **Skip**：不套用這一筆，後面還有提交就接著套用；拒絕條件見[衝突狀態圖](git-operation-safety.zh-TW.md#衝突標記解決與繼續是兩個動作)。
- **批次中斷**：Abort 會一併移除已完成的提交，因此先顯示筆數，再按一次才執行；要保留就用 **Stop Here**（若有提供）或在終端機執行 `--quit`。

## Stash：套用與移除不是同一步

[Stash Manager](../features/stash-manager.zh-TW.md) 是獨立入口。所有寫入重驗工作樹與清單；改名、移除和批次清理還比對鎖內原始 reflog 的身分與內容，最後一筆由 Git 先 prepare 再重驗與 commit。**Clean Up…** 每筆獨立核對，部分完成不會全部復原。**Restore Files…** 只取完整檔案，改名只寫新路徑，刪除需額外核准，不會把被還原的檔案自動暫存。**New Stash… → All files** 會把忽略檔也存入物件庫並從工作樹移走，先確認不含憑證。以下表格與流程圖說明既有 Graph 快捷操作。

變更列的 **Stash all changes** 使用 `stash push --include-untracked`，不含忽略檔。Stash 堆疊由同一 repo 的工作樹共用；`stash@{0}` 是會改變的位置。圖上的 Stash 操作使用主視窗當時的工作樹，並不自動切回建立 stash 的目錄或分支。

| 動作 | 核對與失敗處理 |
|---|---|
| Apply | 以選定 OID 執行 `stash apply`，保留原條目。沒有 `--index`，不要假設原本的暫存分界會一併復原。 |
| Pop | 先核對位置與 OID，按 OID 套用，成功後才在鎖內重新核對並移除。套用衝突會保留 stash；若套用成功、移除失敗，**先檢查工作檔，不要再 Pop 一次**。 |
| Drop | 再次確認後才移除指定位置與 OID 的條目，不套用。若清單位移，重新整理再選。 |
| 修改訊息 | 比對開始編輯時整份 OID／reflog 訊息清單，要求目標只出現一次；保留 tree 和 parents，以新訊息建立新物件。遇到簽章標頭會拒絕改寫。 |

[git/stash.js](../../git/stash.js) 的 Pop、Drop、修改訊息需要 repo 所在機器有 Python 3.8+ 與 Git `files` refs 後端。Git 沒有按 reflog 位置比對後刪除的指令，因此程式在套用之外才鎖住 `refs/stash` 與對應 reflog。仍有條目時，替換前先備份原始 reflog，完成核對後刪除備份；移除最後一筆改用 `update-ref -d` 指定預期舊 OID。兩個檔案不是一次原子替換。異常中斷時先查 `git status`、`git stash list`，保留 Git 共用目錄中可能殘留的 `git-tree-backup-*` 供檢查，不要直接覆寫目前的 reflog。

```mermaid
flowchart TD
    P["Pop：記住清單位置與 OID"] --> V{"位置仍指向該 OID？"}
    V -->|否| N["未套用，重新整理再選"]
    V -->|是| A["按 OID 執行 stash apply"]
    A -->|失敗| C["不移除條目，檢查衝突與已寫入的檔案"]
    A -->|成功| L{"取得鎖並再次核對成功？"}
    L -->|否| K["已套用，停止移除"]
    L -->|是| D["移除已核對的條目"]
    D -->|成功| Y["工作樹已更新，條目已移除"]
    D -->|失敗或中斷| U["已套用，移除結果待查"]
    K --> R["核對工作樹與最新堆疊，不要再次 Pop"]
    U --> R
```

圖中區分兩次核對，因為 `apply` 可能觸發 hook，不宜在整段套用期間鎖住共用堆疊。**同一句 `Stash stack changed or unsupported` 可能在套用前或套用後出現**。若看到 `Applied. If removal fails, do not apply again.`，表示已套用；若逾時而沒有這行，不能反推尚未套用。

1. 在執行 Pop 的工作樹檢查 `git status`、`git diff` 和 `git diff --cached`，另核對未追蹤檔。若有衝突，先處理並標記解決；沒有 `stash --continue` 或 `stash --abort`。
2. 用 `git stash list --format='%gd %H %gs'` 比對原本的完整 OID，不沿用舊編號。若內容已完整套用且已另存、原條目仍在，才對重新選定的那一筆使用 **Drop**。若同一 OID 有多筆而無法辨認，先保留。
3. 若找不到原條目或堆疊無法讀取，停止其他 stash 寫入，保留 `git rev-parse --git-common-dir` 指向的共用目錄內相關檔案與殘留備份；不要直接刪鎖或用備份蓋回。備份是 reflog 記錄，不是檔案內容的獨立副本。

## 刪除分支與 Tag：入口決定保護範圍

| 入口 | 執行與限制 |
|---|---|
| [Branch Manager](../../refs/actions.js) | 排除目前、已辨識的預設、工作樹使用中的分支。確認後[重查所選 ref 與 OID](../../refs/action-git.js)。本地只用 `branch -d`；遠端須能核對 fetch refspec、唯一且相同的 fetch／push URL，並以明確 lease 刪除指定伺服器分支；沒收到刪除成功的回報時，不論被拒絕、逾時或斷線，都顯示 `Cannot confirm deletion of …`，代表結果不明。 |
| [圖上分支右鍵](../../menu.js) | 本地先用 `-d`；若 Git 回報尚未合併，可再確認改用 `-D`。遠端刪除再確認後執行 `push <remote> --delete <name>`，**沒有 Branch Manager 的 OID lease**。連同 `origin` 同名分支一起刪的順序見下圖。共享分支優先從 Branch Manager 操作。 |
| [Clean Up…](../../refs/cleanup.js) | 只清本地，先 Review 再 Confirm delete。[資格判斷](../../refs/cleanup-git.js) 不沿用列表篩選；排除目前、合併目標、工作樹使用中、預設、收藏、受保護與未合併分支。`Protect` 預設 `main master develop release/* hotfix/*`，只接受完整名稱或結尾 `*` 的前綴。改規則會清空選取。 |
| [Tag 選單](../../refs/tag-menu.js) | 比對 **tag 物件 OID**，不是解參照後的 commit。兩端同物件才提供合併刪除，圖上入口先重查遠端，[執行順序](../../refs/tag-git.js)見下圖。`remote.<name>.fetch` 會把該 tag 映回本地 ref 時，推送與遠端刪除都拒絕執行（exit 38），免得順帶改動本地。推送不強制覆寫，建立後推送失敗仍保留本地 tag。 |
| [Release Hold](../../refs/unhold.js) | 圖上選單與 Holds 分頁對 `hold/` 標籤不列一般刪除，改用 **Unhold**；Tags 分頁仍列一般刪除。[第一次點選](../../refs/tag-menu.js)重讀本地與 `origin`，顯示範圍是 `local only`、`origin only` 或 `local + origin`。再次點選會先重查：兩端物件不同，或本地物件、`origin` 端點、遠端物件有變就停止，不擴大範圍。`origin` 查詢失敗時，即使只有本地標籤也不刪。 |

**Clean Up 的 Merged 是祖先關係**，不是「遠端分支消失」、「超過 90 天沒更新」或「MR 已合併」。Squash Merge 後原 tip 可能不是祖先。執行前重讀 repo 共用目錄、目前分支、合併基準、選取版本與最新偏好；每筆再核對 HEAD 指向、雙方 tip 和祖先關係，最後仍讓 `branch -d` 檢查 HEAD 或 upstream。每批最多 100 筆，遇錯即停，不回滾。逾時時已確認數不一定等於實際刪除數，須重新整理再選。

**兩端刪除順序相反，復原時先查哪端？** 圖從再次確認之後開始，確認前關閉選單不會寫入；箭頭表示依序執行的步驟與結果。實作見 [menu.js](../../menu.js) 與 [refs/tag-git.js](../../refs/tag-git.js)，部分成功見[測試](../../tests/tag-git.test.mjs)。

```mermaid
flowchart LR
    subgraph Branch["圖上刪分支與 origin 同名分支"]
        direction LR
        B1["先刪本地：branch -d 或 -D"] -->|成功| B2["再刪遠端：push --delete，無 lease"]
        B1 -->|Git 拒絕| B3["兩端都未刪"]
        B2 -->|成功| B4["兩端已刪"]
        B2 -->|失敗或逾時| B5["本地已刪，遠端待查"]
    end
    subgraph Tag["刪除兩端 tag、兩端 Unhold"]
        direction LR
        T1["先刪遠端：lease 為原 OID"] -->|成功| T2["再刪本地：須仍為原 OID"]
        T1 -->|失敗| T3["本地保留，遠端待查"]
        T1 -->|逾時或與機器斷線| T6["兩端都待查"]
        T2 -->|成功| T4["兩端已刪"]
        T2 -->|失敗，exit 34| T5["遠端已刪，本地保留"]
    end
```

Tag 的兩步在同一支腳本裡，執行逾時或與 repo 所在機器斷線時，不知道停在哪一步；即使訊息寫著 `The local tag was kept`，仍要重查兩端。以 `origin` 的分支 `topic`、tag `v1`、Hold `hold/1222_APP-7` 為例，換成實際的 remote 和名稱：

| 中斷的步驟 | 本地核對 | 伺服器核對與下一步 |
|---|---|---|
| 圖上刪除分支及 `origin` 同名分支 | `git show-ref --verify refs/heads/topic` | `git ls-remote --exit-code --refs -- origin refs/heads/topic`。本地已刪、遠端仍在時，若本意是保留，先比較其 OID 與原本地 tip；兩者不一定相同。若仍要刪，重新 Fetch 後改從 Branch Manager 審查遠端那一筆。 |
| 刪除兩端 tag | `git show-ref --verify refs/tags/v1` | `git ls-remote --exit-code --refs -- origin refs/tags/v1`。遠端已刪、本地仍在時，先比對原 tag OID；若已改動，不要因為指向同一 commit 就刪掉。 |
| Unhold | `git show-ref --verify refs/tags/hold/1222_APP-7` | `git ls-remote --exit-code --refs -- origin refs/tags/hold/1222_APP-7`。範圍為 `local only` 時不會動到伺服器。遠端已刪、本地仍在時，仍要管制就從 Holds 分頁用 **Push Tag to origin** 推回本地物件；要解除就重新 Unhold，範圍只剩本地。 |
| Clean Up 顯示已刪一部分 | `git for-each-ref --format='%(refname) %(objectname)' refs/heads/` | 不涉及伺服器。重新載入，檢查失敗分支相對於 HEAD 或 upstream 是否已合併；重新審查剩餘項目，不改用 `-D` 跳過拒絕。 |

`ls-remote --exit-code` 回傳 `2` 才表示查詢成功但沒有符合的 ref；連線失敗不能當成已刪除。`--refs` 排除附註 tag 解參照後的 `^{}` 列。若 fetch 和 push 指向不同端點，以上查詢只反映讀取端；還須在真正的推送目的地確認結果。

## 工作樹：移除目錄與清理失效登記

[Worktree Manager](../../trees/forms.js) 的 Remove 和 Prune 都保留分支。[維護程式](../../trees/maintenance.js) 重讀登記、路徑、HEAD、ref 和鎖定狀態，不使用 `--force`。

- **Remove** 只移除其他乾淨的連結工作樹。主工作樹、目前目錄、bare、鎖定、內含其他已登記工作樹、進行中的 Git 操作、未追蹤或忽略檔、`assume-unchanged`／`skip-worktree` 都會阻止移除。Detached HEAD 必須仍可從本地分支、tag 或遠端追蹤 ref 到達。[占用判斷](../../trees/spaces.js) 依同機器 Herdr 終端機的 cwd，不能代表作業系統中所有程序。
- **Prune** 只處理預覽中已消失且未鎖定的登記。確認時重查完整集合、管理目錄反向連結、遺留 index 和操作狀態，全部通過才逐一路徑執行 `worktree remove`；不執行全 repo 的 `worktree prune`。暫時離線的磁碟應先確認是否仍需保留，不以路徑消失推定資料可丟棄。
- **例外**：圖上刪分支時若 Git 回報另一份工作樹正在使用，選單可能開啟 Herdr 內建 `worktree` mod 的移除對話框。那不是上述 Manager 流程。若[建立工作樹](../../trees/create-git.js) 中途失敗，也不要自行刪目錄：新建或追蹤分支會先建立 detached checkout，只在仍指向原 OID、仍 detached 且連忽略檔都沒有變更時才嘗試移除該暫時 checkout。

若 Prune 提示遺留 index 有暫存變更或無法讀取，先接回磁碟或復原原工作樹，檢查暫存內容，不要手動刪除管理目錄。若已開始逐筆移除才發生錯誤，先看 `git worktree list --porcelain`，逐一核對仍登記的路徑並重新預覽。**事前整批檢查不等於整批移除可以回滾。**

## 出錯後先保留現況

1. **不要直接重做**。在原機器與工作樹檢查 `git status`，按情況查看 `git stash list`、`git worktree list` 或重新查詢遠端。Force push、遠端刪除或建立 MR／PR 逾時，先確認伺服器實際結果。
2. **找回提交**。從 [Recovery Center](../../recovery/center.js) 選該工作樹的 HEAD，或仍存在的本地分支 reflog，比較操作前後版本。`files` 後端可讀每筆原始前後 OID；其他後端只顯示已知的操作後 OID，不用相鄰列猜測。分支刪除後不保證還有該分支的紀錄。
3. **先建新分支，再決定是否切換**。[復原程式](../../recovery/operation.js) 確認所選物件仍是 commit、分支名稱有效且未被使用，包括尚無首筆提交的工作樹。`update-ref --no-deref` 指定舊值為空，只建立新 ref，不重設 HEAD 或 index。另選 Checkout 時重新核對 OID，並用 `switch --no-guess --no-overwrite-ignore`；切換失敗仍保留新分支。
4. **辨認復原界線**。[Reflog 讀取](../../recovery/log.js) 只涵蓋本地 HEAD／分支，不是遠端、Tag 或 Stash 的備份。已過期紀錄、已清掉的物件與未提交就刪掉的檔案，不能靠 Recovery Center 保證找回。建立本地分支也不會改回伺服器狀態。

例如誤把分支從 `B` Reset 到 `A`，目標是先救回 `B`，不是再做一次 Reset。選取該次更新的 **Before**（若有），把指向 `B` 的新分支命名為 `rescue/before-reset`，再用 `git show-ref --verify refs/heads/rescue/before-reset` 核對 OID。若 Checkout 因本地檔案會被覆寫而失敗，先保留那些檔案；復原分支已存在，不必再建立。若顯示物件已不存在，改查其他工作樹的 HEAD 紀錄、其他 clone 或備份，不能把相鄰紀錄視為 `B`。

## 回歸測試入口

從專案根目錄執行，使用 Node.js 22.15 以上（測試需要 `module.registerHooks`）、Git、Bash 與 Python 3.8+，Stash 案例使用 Git `files` refs：

```sh
node --test tests/work-git.test.mjs tests/recovery-operation.test.mjs
node --test tests/branch-git.test.mjs tests/tag-git.test.mjs tests/hold-create.test.mjs tests/trees-maintenance.test.mjs
```

第一組核對舊位置的 Pop／Drop 與過期的 Skip 被拒絕，以及復原分支建立後，即使無法切換，原 HEAD、index 和工作檔都仍保留。第二組核對批次刪除遇錯即停、遠端 tag 已刪而本地新版仍在、Unhold 不擴大已預覽的範圍、Hold 撞名時不建立本地標籤，以及遺留 index 阻止 Prune。這些案例使用暫存 repo；不要在日常工作樹演練破壞性操作。

- [Stash 位移與改名、空 cherry-pick 的 Skip](../../tests/work-git.test.mjs)、[還原時內容或權限改變](../../tests/restore-git.test.mjs)。
- [分支刪除、refspec 與連線中斷](../../tests/branch-actions.test.mjs)、[清理資格與部分成功](../../tests/branch-git.test.mjs)、[Tag 物件、雙端刪除與 Unhold](../../tests/tag-git.test.mjs)、[Hold 建立與重推](../../tests/hold-create.test.mjs)。
- [工作樹建立失敗](../../tests/trees-create.test.mjs)、[移除與失效登記](../../tests/trees-maintenance.test.mjs)、[Reflog 缺口](../../tests/recovery-log.test.mjs)、[建立復原分支與切換](../../tests/recovery-operation.test.mjs)。

相關變更：`4c35e09`（Stash）、`ac22dc3`（分支管理）、`f95fe9c`（Tag）、`2d5d036`（批次清理）、`a79b872`（復原）、`505621d`（工作樹）、`8497208`（空 cherry-pick）、`87ef2ef`（Release Hold）。
