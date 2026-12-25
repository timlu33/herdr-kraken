# Git 操作安全原則

**確認的是哪台機器、哪份工作樹、哪個版本，以及要改動哪裡。** 兩個分支可以指向同一筆 commit，同一個檔案改兩次也可能都顯示 `M`。因此按過確認、畫面沒有變化，都不足以證明寫入目標沒變。

下列四點是**設計與操作原則**，不是所有入口共用的攔截器。後面按實際命令說明哪些條件會讓程式停止、哪些仍須由人判斷。刪除後能救回什麼，見[破壞性操作與復原](destructive-operations.zh-TW.md)；遠端錯誤與敏感資料見[憑證處理](credential-handling.zh-TW.md)。

## 寫入前必須釐清的四件事

1. **位置**：[core/repository.js](../../core/repository.js) 取得機器與目錄，[core/refresh.js](../../core/refresh.js) 解析 repo 根目錄。後續 `exec` 要沿用操作的 `{ cwd: root, on }`。[其他工作樹的變更列](../../main.js) 用該列的 `dir`；兩份工作樹即使指向同一筆提交，也各有自己的 HEAD、index 與工作檔。
2. **範圍**：分清工作目錄、暫存區（index）、本地 ref 與伺服器 ref。路徑是資料，整檔操作用 `--literal-pathspecs`、`--` 和獨立參數；讀取檔名用 NUL 分隔。分支與 tag 同名時用完整 ref；要重放已選版本時用完整物件 ID（OID）。
3. **版本**：寫入前重讀會影響決定的資料。變動時停止並要求重新檢視，不把新值填回舊確認。能交由 Git 在更新時核對舊值的地方，使用指定舊 OID 的 `update-ref` 或明確的遠端 lease。畫面上的 `busy` 只防重複操作，不會鎖住其他視窗、終端機或 hook。
4. **結果**：區分「拒絕寫入」、「已完成一部分」與「結果無法確認」。逾時不能當成沒寫入；先重讀受影響的工作樹、ref 或伺服器，再決定是否重試。連續多個 Git 指令不構成一筆交易。

[git/client.js](../../git/client.js) 與 [git/options.js](../../git/options.js) 共用讀取參數，不統一判定所有命令是否成功。例如 `diff --quiet` 的 `1` 代表有差異，未建立第一筆 commit 時 `rev-parse --verify --quiet HEAD` 的 `1` 也有明確意義。`--no-optional-locks` 可避免輪詢時順手更新 index，不是唯讀沙箱；寫入範圍、退出碼和錯誤訊息仍由功能模組判斷。

## Staging：用哪一份資料核對

| 操作 | 寫入前核對與實際影響 |
|---|---|
| 整檔 Stage／Unstage | [staging/work-git.js](../../staging/work-git.js) 重讀 `status --porcelain=v1 -z --no-renames`，逐一核對所選路徑與兩欄狀態，任一不符、衝突或目錄項就拒絕這批。Stage 只對列出的路徑 `add --all`；Unstage 以 HEAD 還原 index，尚無 HEAD 時改用 `rm --cached`，不刪工作檔。**狀態相同不代表位元組相同**，整檔 Stage 取執行當下的內容。 |
| 單行／hunk | [staging/partial.js](../../staging/partial.js) 只接受完整單檔文字 diff。核對標頭、座標、行數、檔尾換行標記與選取方向，重算 patch 後再比對即時原始 diff。Stage 正向套至 index；Unstage 反向套至 index；Discard 反向套至工作目錄。不可拿折疊、忽略空白或截斷的顯示文字產生 patch。 |
| Commit／Amend staged | [staging/work.js](../../staging/work.js) 的篩選只限制檔案操作；提交仍包含**全部已暫存內容**。寫入前拒絕衝突、空暫存與過期快照。快照包含 HEAD 的符號 ref、HEAD OID、`diff --cached --raw --no-abbrev -z` 等輸出的雜湊，能辨別同路徑重新暫存、同 OID 換分支。提交不再執行 Stage。 |
| AI 訊息草稿 | `draftSource` 先 `write-tree` 再核對暫存快照，提供固定的基準與 tree，首筆提交用空 tree。產生期間改動 index 不會改寫這份來源；回傳後重新載入，草稿若已過期，須重新檢視確認或產生。這不是右鍵委託 Agent 直接提交的流程。 |

部分操作另拒絕衝突、符號連結、子模組與不支援的 diff；同一路徑同時有 staged deletion 和未追蹤替代檔時，也要辨認讀的是哪一側。暫存 patch 在 repo 所在機器以 `umask 077` 建立，於 `finally` 清理。這些步驟縮短檢查與套用的間隔，並未鎖住工作目錄。

**同一檔案改兩次，為什麼有時會被擋？** 假設 HEAD 是 `A`，已暫存 `B`，工作檔是 `C`。預覽後把工作檔改成 `D`，狀態仍是 `MM`：

- 整檔 Stage 可以把 `D` 放進 index，整檔 Discard 也可能直接把 `D` 換回 `B`。這兩條路徑以檔案為單位，不承諾只處理預覽裡的 `C`。
- 對舊的 `B → C` 文字差異執行部分 Stage 或 Discard，若即時 diff 已是 `B → D`，會在 `git apply` 前拒絕。重新開啟 diff 並重選，不要改用整檔 Discard 繞過錯誤。
- 只改工作檔不會使 `B` 的提交快照過期。若已另行暫存 `D`，舊快照就不能用來提交。先看 `git diff --cached`，再看 `git diff`，分別確認預計提交和保留在工作目錄的內容。快照比對與 `git commit` 是兩個命令，不能阻止中途的其他寫入或 hook。

## 衝突：標記解決與繼續是兩個動作

一般 Stage 不接收衝突檔。編輯或刪除檔案後，使用 [Mark as Resolved](../../views/file-menu.js) 確認**整個檔案或刪除結果**。[staging/resolve-git.js](../../staging/resolve-git.js) 將機器上的工作目錄路徑、分支、HEAD、檔名、所有未合併的 index stages、檔案模式、原始內容與疑似衝突標記綁成預覽指紋。偵測到標記須額外確認；沒有標記也不表示合併語意正確。

套用時先取得該工作樹的 `index.lock`，重算指紋，在替代 index 對單一路徑執行 `git add --update`，驗證 staged blob 或刪除結果後才替換 index。遇到他人的鎖、含 NUL 的檔案、連結、子模組或巢狀 repo 就中止。此操作不建立 commit。

[Conflict Resolver](../features/conflict-resolver.zh-TW.md) 的 Save 與刪除走同一段腳本：取得鎖並核對讀取時的指紋後，才以改名取代或刪除工作檔，再視選擇暫存。檔案、HEAD 或衝突版本已變就不寫入。寫檔後若暫存失敗，工作檔已是新內容、index 仍是衝突，須重新讀取再試。AI 建議只進編輯器，不經過這段流程。

[衝突提示列](../../views/conflict.js) 的 Continue 要等衝突數歸零；cherry-pick 另需有已暫存的變更，merge、rebase 與 revert 沒有這項條件。Merge 用 `commit --no-edit`，其他操作執行各自的 `--continue`，仍可能在下一筆 commit 再次停下。

下圖的箭頭表示 cherry-pick 停下後的狀態轉移，未追蹤檔不影響分類。依據是[提示列](../../views/conflict.js)、[工作樹狀態與 Skip 前的重查](../../git/worktree.js)和[隔離測試](../../tests/work-git.test.mjs)。

```mermaid
stateDiagram-v2
    state "cherry-pick 停下" as Stopped {
        state "有衝突檔，Continue 停用" as Conflict
        state "有已暫存變更，可按 Continue" as Staged
        state "只有未暫存變更，Continue 停用" as Unstaged
        state "追蹤檔無變更，改顯示 Skip" as Empty
        [*] --> Conflict : 套用衝突
        [*] --> Empty : 內容已存在
        [*] --> Staged : 提交失敗，例如簽章
        Conflict --> Staged : 全部解決，異於 HEAD
        Conflict --> Empty : 全部解決，同於 HEAD
        Empty --> Unstaged : 又改追蹤檔
        Unstaged --> Staged : Stage
    }
    state "重查追蹤檔與快照" as Check
    state "執行 Git" as Run
    state "重讀工作樹" as Reload
    [*] --> Stopped
    Empty --> Check : Skip
    Check --> Run : 相符
    Check --> Reload : 不符，拒絕 Skip
    Staged --> Run : Continue
    Stopped --> Run : Abort
    Run --> Reload : 成功、失敗或逾時
    Reload --> Stopped : 仍停在這筆或下一筆
    Reload --> [*] : 已完成或中止
```

「只有未暫存變更」也包含 cherry-pick 前就有的修改。若與這筆無關，先把內容複製到別處，再到 Staging 對該檔按 **Discard**，才會出現 Skip；暫存後按 Continue，會把它併入這筆提交。**Stash all changes** 和 **Discard all changes** 會一併清掉 `CHERRY_PICK_HEAD`，提示列隨之消失；一次挑選多筆時，後面的提交要在終端機執行 `git cherry-pick --continue` 才會套用。

**Skip** 按鈕顯示 `CHERRY_PICK_HEAD` 的短 SHA。快照包含完整來源 SHA、HEAD 與分支、sequencer 的待辦與設定。重查追蹤檔時另帶 `--ignore-submodules=none`，比畫面的分類嚴格：Git 設定忽略子模組變更時，可能看得到 Skip，按下卻被拒絕；用 `git status --ignore-submodules=none` 找出那些變更。核對與 `cherry-pick --skip` 不是原子操作，Git 回報失敗時也可能已跳過這筆、停在下一筆。遇錯先看 `git status` 和更新後的 SHA，不要連按。

**批次停住但沒有標記時，不要執行 `--continue`。** 一次 cherry-pick 或 revert 多筆時，本機檔案可能擋住其中一筆。Git 不留下 `CHERRY_PICK_HEAD` 或 `REVERT_HEAD`，而 `--continue` 會略過這一筆並回報成功。[狀態偵測](../../git/worktree.js)比對 `sequencer/` 與 HEAD，此時只提供 **Stop Here**（`--quit`）與 Abort。若暫停期間已另外提交，Abort 不會退回，因此停用。接續、停止或放棄批次前會重讀進度，但與 Git 命令之間不是原子操作。見[實測](../research/git-release-line.zh-TW.md#批次-cherry-pick-中斷時留下什麼)與[測試](../../tests/release-batch.test.mjs)。

遇到 `Cannot lock the Git index`，先確認同一工作樹有沒有其他 Git 操作，不要直接刪除鎖檔。待操作結束後在原工作樹執行 `git status` 和 `git ls-files -u`。仍有未合併項目就重新預覽；若已沒有，先以 `git diff --cached` 檢視解法，再依 `git status` 所列操作決定是否繼續。**沒有未合併項目不代表一定有操作可繼續**，例如套用 stash 引起的衝突。

## 排除與補回 merge：綁定分支、提交與乾淨的檔案

[Release Line](../features/release-line.zh-TW.md#fi批次排除與補回) 的 **Exclude** 與 **Restore** 只在已 checkout 該本機分支的工作樹執行。排除前重讀端點與選中 merge 的狀態和 Hold（origin 僅取上次查詢）。[batch.js](../../release/batch.js) 在同一段 shell 重查進行中的操作、分支、HEAD OID、index 與追蹤檔，相符才以完整 OID 執行一次 revert 或 cherry-pick。不推送、不自動重試。Git 本身允許在有其他未提交修改時開始批次，所以必須自行檢查。

退出碼只代表 Git 是否停下。完成後重讀歷史，逐筆確認是否已排除或補回。逾時或失聯時結果未知：先在該工作樹執行 `git status`，不要直接再按一次。

## 遠端：預覽不能隨背景 Fetch 改變

[工具列](../../main.js) 的 Fetch 執行 `fetch --all --prune`；Pull 需要 upstream 且只允許快轉。已有 upstream 的一般 Push 執行 `git push`，目的地仍受 Git 設定影響；未設定時選 `origin` 或第一個 remote 並設定 upstream。Detached HEAD 只能用這三個按鈕中的 Fetch。

**Force push 是另一條路徑。** 一般 Push 失敗、有 upstream，且診斷的最後六行符合 `rejected`、`non-fast-forward` 或 `fetch first` 之一，才嘗試開啟[預覽](../../remote/force.js)。這是文字判斷，可能漏掉其他語系的訊息，也不能據此斷定伺服器允許改寫。一般 Push 的目的地若受 Git 設定改向，不能假設和預覽的 upstream 相同。[remote/force-git.js](../../remote/force-git.js) 的保護分三層：

1. 從目前分支的實際 upstream 對應讀出 remote、追蹤 ref、伺服器 `refs/heads/…` 與雙方 OID。只接受唯一且相同的 fetch／push URL。預覽依**本地追蹤 ref**計算，不主動 Fetch；落後為零不開對話框，否則列出最多八筆遠端獨有 commit 與剩餘數量。
2. 確認後重讀分支、對應、兩端 OID 與含路徑及端點的指紋。只送出預覽中的 `本地OID:目標ref`，停用 mirror、附帶 tag、子模組遞迴及預設 push option，不以移動中的分支名稱作來源。
3. 指定 `--force-with-lease=目標ref:預覽的遠端OID`。例如預覽為 `R`，另一人推到 `S`：若背景 Fetch 已更新追蹤 ref，重查會拒絕；若尚未更新或在重查後才更新，明確的 lease 仍要求遠端是 `R`。Git 回報已是相同版本時也不當作已核對 lease 的成功。請 Fetch 後重新預覽，不要自動改用 `--force`。

```mermaid
sequenceDiagram
    actor U as 操作者
    participant T as Git Tree
    participant G as 工作樹所在機器的 Git
    participant S as upstream 伺服器
    T->>G: 讀分支、端點、本地 OID L 與追蹤 OID R
    G-->>T: 傳回預覽資料，這一步不連線核對伺服器
    T-->>U: 有遠端獨有提交，顯示 L、R 和將被取代的提交
    U->>T: 確認 Force push
    T->>G: 以原預覽重查分支、端點和 OID
    alt 本地資料已變
        G-->>T: 停止，不發送 push
    else 本地資料相符
        G->>S: 僅推送 L 到預覽的 ref，要求舊值為 R
        alt 目標已前進或伺服器拒絕
            S-->>G: 拒絕更新
            G-->>T: 提示重新檢查
        else 更新已獲確認
            S-->>G: 完成更新
            G-->>T: 推送成功
            T->>T: 清除該工作樹的請求快取
        else 回覆中斷
            T-->>U: 結果不明，先查遠端再決定
        end
    end
```

**如何判斷是否重試？** 以預覽的 remote 為 `origin`、目標為 `refs/heads/review/server` 為例，在同一台機器的同一工作樹執行：

```sh
git branch --show-current
git rev-parse --verify HEAD
git rev-parse --verify '@{upstream}'
git ls-remote --exit-code --refs -- origin refs/heads/review/server
```

前三項查本地狀態；最後一項才查伺服器，請替換成**預覽中的完整目標**，不要拿追蹤別名拼接。若遠端已是 `L`，目前不需要再推，但不能證明是哪次操作生效。若仍是 `R`，先查權限與分支保護；若是另一個 OID，先 Fetch、比較新增提交並與協作者確認。`ls-remote --exit-code` 回傳 `2` 表示沒有符合的 ref，不要自行重建；連線或認證失敗則仍不知道遠端狀態。重新審查後仍要改寫，才從新的預覽確認。

**建立 MR／PR 不沿用上述強推流程。** [providers/prepare.js](../../providers/prepare.js) 以 `ls-remote` 查來源與目標，核對主機、專案、本地別名、分支及各端 OID；缺少比較物件時可抓指定 OID，不更新追蹤 ref。落後或分歧須先同步。需要推送時另行確認，僅普通推送固定來源 OID 到單一目的分支。[providers/submit.js](../../providers/submit.js) 在推送前後查重，建立前再核對已發布版本；[providers/create.js](../../providers/create.js) 重查專案 ID 和 fork 關係。這能攔下過期表單，但 Git 推送與 API 建立不會一起回滾。

若推送後表單顯示 `Branches changed`，先查遠端來源是否已是核准的 OID，再重開比較，核對目標分支與既有請求。即使只改了目標分支，也不可直接沿用舊比較。若錯誤發生在建立請求送出之後，改走[建立結果不明的處理方式](credential-handling.zh-TW.md)，不要把推送和建立一起重做。

**建立 Release Hold 前也重驗一次。** [refs/hold-create.js](../../refs/hold-create.js) 停用 replace refs 讀取所選物件，只接受恰有兩個父提交的 commit，拒絕章魚合併、stash、tag 物件和用 `git replace` 偽裝的合併。[送出時](../../refs/tag-form.js)若本機日期已跨日，先顯示新名稱並停下。只要設定了 `origin`，**未勾選推送也會連線查同名 tag**；離線或撞名都不建立本地標籤。推送失敗後，**Retry Push** 沿用原標籤物件與查重時的端點指紋，`origin` 改址就拒絕。流程見[標籤管理](../features/tag-manager.zh-TW.md#release-hold)。

## 回歸測試入口

從專案根目錄執行。使用 Node.js 22.15 以上（測試需要 `module.registerHooks`）、Git 與 Bash；`work-git` 另有 Stash 案例，需要 Python 3.8+ 和 Git `files` refs 後端。

```sh
node --test tests/work-git.test.mjs tests/partial.test.mjs tests/resolve-git.test.mjs
node --test tests/force-git.test.mjs tests/hold-create.test.mjs
```

第一組要能拒絕舊的暫存快照、過期 patch 和過期的 Skip，並保留別人的 index 鎖。第二組用本機 bare repo 模擬伺服器：預覽後先移動遠端，分別在 Fetch 前、Fetch 後及推送途中嘗試使用舊預覽，遠端都必須保留新的值；Hold 撞名時不得建立本地標籤，`origin` 改址後不得重推到新端點。這不需要對共享分支試推。其他測試依改動選用：

- [work-git](../../tests/work-git.test.mjs)、[partial](../../tests/partial.test.mjs)：首筆提交、同狀態重新暫存、空 cherry-pick 的 Skip、跨 hunk、CRLF 與過期 diff。
- [release-batch](../../tests/release-batch.test.mjs)：預覽後分支、HEAD、index 或檔案改變、批次中斷的各種狀態，以及從舊畫面放棄。
- [resolve-git](../../tests/resolve-git.test.mjs)：既有鎖、殘留標記、刪除轉為保留檔案與未合併版本改變。
- [force-git](../../tests/force-git.test.mjs)：同 SHA 換分支、改目的地、背景 Fetch 與實際推送競爭。
- [hold-create](../../tests/hold-create.test.mjs)：不合格的合併物件、Jira ID、未勾推送仍查 `origin`，以及改址後重推。
- [prepare](../../tests/prepare.test.mjs)、[create](../../tests/create.test.mjs)：別名與 fork、目的地改變、過期表單和建立結果不明。測試覆蓋各自的執行層，不代表所有選單都有同樣的防護。

相關變更：`2ed60cc`（部分操作）、`d217829`（批次暫存與 Amend）、`4c35e09`（強推、Stash 與衝突）、`4f130fb`（建立 MR／PR）、`8497208`（空 cherry-pick）、`87ef2ef`（Release Hold）。
