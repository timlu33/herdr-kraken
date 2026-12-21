# Git 操作安全原則

**確認的是哪台機器、哪份工作樹、哪個版本，以及要改動哪裡。** 兩個分支可以指向同一筆 commit，同一個檔案改兩次也可能都顯示 `M`。因此按過確認、畫面沒有變化，都不足以證明寫入目標沒變。

以下區分 `8fe1d43` 已有的檢查與限制。要判斷刪除後還能救回什麼，見[破壞性操作與復原](destructive-operations.zh-TW.md)；遠端錯誤與敏感資料見[憑證處理](credential-handling.zh-TW.md)。

## 寫入前必須釐清的四件事

1. **位置**：[core/repository.js](../../core/repository.js) 取得機器與目錄，[core/refresh.js](../../core/refresh.js) 解析 repo 根目錄。後續 `exec` 要沿用操作的 `{ cwd: root, on }`。圖上另一個工作樹的變更列用該列的 `dir`，不能因兩份工作樹共用 HEAD 就改用主視窗的 `root`。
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

## 衝突：標記解決與繼續是兩個動作

一般 Stage 不接收衝突檔。編輯或刪除檔案後，使用 [Mark as Resolved](../../views/file-menu.js) 確認**整個檔案或刪除結果**。[staging/resolve-git.js](../../staging/resolve-git.js) 將機器上的工作目錄路徑、分支、HEAD、檔名、所有未合併的 index stages、檔案模式、原始內容與疑似衝突標記綁成預覽指紋。偵測到標記須額外確認；沒有標記也不表示合併語意正確。

套用時先取得該工作樹的 `index.lock`，重算指紋，在替代 index 對單一路徑執行 `git add --update`，驗證 staged blob 或刪除結果後才替換 index。遇到他人的鎖、含 NUL 的檔案、連結、子模組或巢狀 repo 就中止。此操作不建立 commit；[衝突提示列](../../views/conflict.js) 在衝突數歸零才啟用 Continue。Merge 用 `commit --no-edit`，其他操作執行各自的 `--continue`，仍可能在下一筆 commit 再次停下。

## 遠端：預覽不能隨背景 Fetch 改變

[工具列](../../main.js) 的 Fetch 執行 `fetch --all --prune`；Pull 需要 upstream 且只允許快轉。已有 upstream 的一般 Push 執行 `git push`，目的地仍受 Git 設定影響；未設定時選 `origin` 或第一個 remote 並設定 upstream。Detached HEAD 只能用這三個按鈕中的 Fetch。

**Force push 是另一條路徑。** 一般 Push 被判定為拒絕且已有 upstream，才嘗試開啟[預覽](../../remote/force.js)。[remote/force-git.js](../../remote/force-git.js) 的保護分三層：

1. 從目前分支的實際 upstream 對應讀出 remote、追蹤 ref、伺服器 `refs/heads/…` 與雙方 OID。只接受唯一且相同的 fetch／push URL。預覽依**本地追蹤 ref**計算，不主動 Fetch；落後為零不開對話框，否則列出最多八筆遠端獨有 commit 與剩餘數量。
2. 確認後重讀分支、對應、兩端 OID 與含路徑及端點的指紋。只送出預覽中的 `本地OID:目標ref`，停用 mirror、附帶 tag、子模組遞迴及預設 push option，不以移動中的分支名稱作來源。
3. 指定 `--force-with-lease=目標ref:預覽的遠端OID`。例如預覽為 `R`，另一人推到 `S`：若背景 Fetch 已更新追蹤 ref，重查會拒絕；若尚未更新或在重查後才更新，明確的 lease 仍要求遠端是 `R`。Git 回報已是相同版本時也不當作已核對 lease 的成功。請 Fetch 後重新預覽，不要自動改用 `--force`。

**建立 MR／PR 不沿用上述強推流程。** [providers/prepare.js](../../providers/prepare.js) 以 `ls-remote` 查來源與目標，核對主機、專案、本地別名、分支及各端 OID；缺少比較物件時可抓指定 OID，不更新追蹤 ref。落後或分歧須先同步。需要推送時另行確認，僅普通推送固定來源 OID 到單一目的分支。[providers/submit.js](../../providers/submit.js) 在推送前後查重，建立前再核對已發布版本；[providers/create.js](../../providers/create.js) 重查專案 ID 和 fork 關係。這能攔下過期表單，但 Git 推送與 API 建立不會一起回滾。

## 回歸測試入口

- [work-git](../../tests/work-git.test.mjs)、[partial](../../tests/partial.test.mjs)：首筆提交、同狀態重新暫存、跨 hunk、CRLF 與過期 diff。
- [resolve-git](../../tests/resolve-git.test.mjs)：既有鎖、殘留標記、刪除轉為保留檔案與未合併版本改變。
- [force-git](../../tests/force-git.test.mjs)：同 SHA 換分支、改目的地、背景 Fetch 與實際推送競爭。
- [prepare](../../tests/prepare.test.mjs)、[create](../../tests/create.test.mjs)：別名與 fork、目的地改變、過期表單和建立結果不明。測試覆蓋各自的執行層，不代表所有選單都有同樣的防護。

相關變更：`2ed60cc`（部分操作）、`d217829`（批次暫存與 Amend）、`4c35e09`（強推、Stash 與衝突）、`4f130fb`（建立 MR／PR）。
