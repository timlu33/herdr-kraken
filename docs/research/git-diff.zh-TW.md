# Git 差異研究：局部套用、Blame 與 Pickaxe

同一行 `API.v1() old` 改成 `API.v1() new`，可以只暫存刪除舊行；Blame 會指出新行的來源提交；搜尋 `code:API.v1()` 卻不會找到這次改寫。原因是三者分別處理**要寫入的差異、指定版本仍存在的行、兩版之間的內容變化**。

以下分別列出 Git 的規則、Git Tree 的實作與限制。上游原始碼連結固定在 Git `v2.48.0` 方便核對，並非最低版本要求。文末實驗列的是預期結果，與專案測試中的斷言分開，不代表已在特定機器實測。

## 研究一：只選一半的替換，該如何套用？

### 先決定寫入哪一側

[git diff](https://git-scm.com/docs/git-diff) 決定 patch 的舊側與新側；[git apply](https://git-scm.com/docs/git-apply) 的 `--reverse` 決定方向，`--cached` 決定只寫暫存區（index）。兩個指令的 `--cached` 作用不同。以下是 [applyPartial](../../staging/partial.js) 處理已追蹤檔案時的組合：

| 動作 | 預覽差異（舊 → 新） | 套用選取內容 | 保持不變 |
|---|---|---|---|
| Stage | `git diff`：index → 工作樹 | `git apply --cached` | 工作檔、HEAD |
| Unstage | `git diff --cached`：HEAD → index | `git apply --cached --reverse` | 工作檔、HEAD |
| Discard | `git diff`：index → 工作樹 | `git apply --reverse` | index、HEAD |

`git apply --index` 不是 `--cached` 的替代品：它要同時改 index 與工作樹，且要求相關檔案的內容與模式原先就一致。這正好排除了「已有暫存內容，之後又編輯工作檔」的情境。尚無 HEAD 時，`git diff --cached` 顯示所有已暫存內容。未追蹤檔的預覽改用 `git diff --no-index -- /dev/null <path>`，退出碼 `1` 代表有差異；這不是 `git apply` 也能忽略的錯誤碼。

### 為什麼不能只刪掉沒選到的行？

[git add 的 Editing Patches](https://git-scm.com/docs/git-add) 說明正向編輯規則：要保留舊內容，就要把未選的刪除行改成上下文。反向套用時，必須保留的輸入改為新側。[selectedPatch](../../staging/partial.js) 據此改寫原始 hunk，不使用左右對齊、展開 Tab 或折行後的畫面文字。

| 未選中的原始行 | 正向 Stage | 反向 Unstage／Discard |
|---|---|---|
| `-old` | 改成空格開頭的上下文，輸入仍有 `old` | 略去，新側沒有 `old` |
| `+new` | 略去，舊側沒有 `new` | 改成上下文，輸入仍有 `new` |

例如原本是 `old`、`end` 兩行，工作檔變成 `new`、`end`。只 Stage `-old`，index 就只剩 `end`；`+new` 仍是未暫存的新增行。這不是把 `old` 替換成 `new`。要整段替換，可用 [Diff 的行側選取](../../diff/diff.js) 同時選取增刪行。

- **座標與檔尾**：[parsePatch、validate、selectedPatch](../../staging/partial.js) 檢查單檔標頭、區塊順序與兩側行數。上下文兩側都計數，`-` 只計舊側，`+` 只計新側；無換行標記跟隨前一行，不單獨計數。只留下選取的區塊後，以輸入側為基準重算另一側的起點與累積位移。`git apply --recount` 只重算行數，不能決定這些取捨。
- **檔案身分**：[Git patch 格式](https://github.com/git/git/blob/v2.48.0/Documentation/diff-generate-patch.txt) 的 `index` 行描述原本兩個完整 blob。局部結果未必是其中任一個，因此重建時去掉該行與一般 `old mode`／`new mode` 變更。若局部操作後兩側都有內容，還要把 `---` 或 `+++` 的 `/dev/null` 改回實際路徑，移除對應的建立或刪除模式標頭。

### 哪些情況必須停止？

```mermaid
flowchart TD
    View["原始單檔 diff 與選取座標"] --> Ready{"可寫入且未截斷？"}
    Ready -->|否| ReadOnly["唯讀；重設檢視或改用其他操作"]
    Ready -->|是| Build["依方向重建並驗證 patch"]
    Build -->|格式不支援| Stop["停止，不擴大成整檔操作"]
    Build -->|有效| Temp["在儲存庫所在機器寫私有暫存檔"]
    Temp --> Check{"狀態與型別允許，且重新取得的 diff 相同？"}
    Check -->|否| Stale["不執行 apply；重新載入再選取"]
    Check -->|是| Apply["執行一次 git apply"]
    Stale --> Clean["finally 嘗試移除暫存檔"]
    Apply --> Clean
    Clean -->|整個操作成功| Refresh["通知工作樹變動並重讀差異"]
    Clean -->|發生錯誤| Inspect["顯示錯誤並停用舊 patch；核對實際狀態"]
```

[Diff 視窗](../../diff/diff.js) 對 Discard 要求確認；[忽略空白、自訂上下文](../../diff/diff-display.js)或[顯示截斷](../../diff/diff-lines.js)時不開放局部操作。沒有文字 hunk 的二進位或純模式變更不能選行。寫入前的 [snapshot](../../staging/partial.js) 檢查衝突、未追蹤狀態、index 中的符號連結／子模組及工作檔是否為符號連結，再與預覽的原始 diff 逐字比對。`--whitespace=nowarn` 不會自動修正空白；程式也不加 `--reject`、`--3way` 或 `--unidiff-zero` 來放寬套用條件。

**安全限制**：重讀與套用是兩次呼叫，不是跨程序的原子比對與寫入。單獨加 `--check` 也只能回答檢查當下是否可套用。若 Git 已成功但暫存檔清理失敗，整體仍可能報錯；應重新讀取 `git diff --cached` 和 `git diff`，不可直接重送。這是[確認只授權預覽版本（ADR-0007）](../adr/0007-git-operation-safety.md)在局部寫入上的限制，也是[不統一寫入重試（ADR-0010）](../adr/0010-defer-git-client-mutations.md)的具體案例。操作入口見[暫存與局部套用](../features/staging-and-partial.zh-TW.md)。

## 研究二：Blame 的一行如何回到正確版本與舊路徑？

### 為什麼選 `--porcelain`？

[git blame 的 Porcelain Format](https://git-scm.com/docs/git-blame) 把行內容和提交資料分開。`--line-porcelain` 每行重送提交資料，解析較簡單但輸出較大；`--incremental` 可以逐步取得結果，卻不含原文，且行號可能不依序到達。[Git Tree 的 blame](../../history/history-git.js) 需要按最終行序顯示原文，因此使用 `git -c core.quotePath=false blame --porcelain --no-textconv <oid> -- <path>`，以每次讀取各自的 Map 重用提交資訊。代價是要保存解析狀態，而且仍要一次讀完整份輸出。

| Git 輸出 | 解析要求與用途 |
|---|---|
| `<oid> <原始行號> <最終行號> [群組行數]` | 行號從 1 開始。群組長度不是每行都有；畫面按最終行號排列，追溯要用來源提交中的原始行號。 |
| `author`、`author-time`、`summary` | 同一 OID 再出現時可能省略。重用作者、時間與標題，不把下一行當成固定欄位。 |
| `previous <oid> <path>`、`filename <path>` | 前者可缺，後者是來源版本的路徑。依 OID 長度分離版本與路徑，不能按每個空格切開。再次收到路徑資料時，保留提交資訊但重設舊的 `previous`。 |
| Tab 開頭的原文 | 一個 Tab 是分隔符；移除它和尾端的 CR，保留內容自己的縮排。未知的中繼欄位略過。 |

[Git 的 `write_filename_info` 與 `emit_porcelain_details`](https://github.com/git/git/blob/v2.48.0/builtin/blame.c) 將路徑資訊獨立輸出，同一提交可能牽涉多個來源路徑。`core.quotePath=false` 仍不能把含換行、Tab、引號或反斜線的檔名直接當成原文；[blamePath](../../history/history-git.js) 會解開 C 風格引號與跳脫。這也說明為何[共用 Git 讀取介面](../../git/client.js)應保留 `stdout`，不先做全域 `trim()`，見 [ADR-0004](../adr/0004-git-client-boundaries.md)。

### Previous 不是目前版本的上一筆紀錄

```mermaid
flowchart LR
    Row["目前版本第 3 行"] --> Source["來源提交 edit：原始第 3 行"]
    Source --> Has{"有 previous？"}
    Has -->|否| EndHere["停止追溯"]
    Has -->|是| Pair["用兩版各自的路徑比較 blob"]
    Pair --> MapLine["依零上下文 hunk 映射舊行號"]
    MapLine --> Parent["在 base 選取第 2 行"]
```

圖中行號對應文末範例。[Blame 視窗](../../history/blame.js) 讀取來源提交附帶的 `previous` 版本和路徑；[previousLine](../../history/history-git.js) 用 `git diff --unified=0` 比較舊、來源兩個 blob。落在變更區外時累計先前的刪除數減新增數；落在替換區內時取相對應的舊行，最多到該區最後一個舊行。純新增沒有可追溯的舊行，只能定位到插入邊界附近。**這是導覽位置，不是 Git 保證的逐行對應。**

- [Git 預設追蹤整檔改名](https://git-scm.com/docs/git-blame)，本工具沒有啟用 `-M`／`-C` 的額外移動或複製偵測。Ignore Whitespace 會用 `-w` 重算歸屬，不只是改畫面。已被刪除的行不在選定版本裡，應改查舊版或用 Pickaxe。
- [讀取器](../../history/history-git.js) 要求已提交且存在的版本；空檔案回傳空列，輸出含 NUL 則拒絕文字 Blame。最終行號跳號、缺路徑或找不到 Tab 內容時報 `Incomplete blame output.`。這些檢查不能證明最後一筆完整紀錄之後沒有整段遺失。導覽與返回行為見[單檔歷史與 Blame](../features/file-history-and-blame.zh-TW.md)。

## 研究三：為什麼 `-S` 找不到 `-G` 找得到的修改？

[gitdiffcore 的 Pickaxe 說明](https://git-scm.com/docs/gitdiffcore) 將比對單位定為一對變更前後的檔案，不是整筆提交的字串總數。改名／複製偵測會先影響檔案配對，再由 Pickaxe 篩選。兩種查詢都不是搜尋目前檔案，也不是搜尋提交訊息。

| 需求 | Git Tree → Git | 判斷方式 |
|---|---|---|
| 追查某段字面內容何時增加或減少 | `code:API.v1()` → `-S'API.v1()'` | 比較同一檔案前後的出現次數。`1 → 1` 不命中，`1 → 2`、`1 → 0` 都命中。未使用 `--pickaxe-regex`。 |
| 追查以某段文字開頭的行何時被改寫 | `diff:"^API[.]v[[:digit:]]"` → `-G'^API[.]v[[:digit:]]'` | 至少一行新增或刪除的內容符合 POSIX 延伸正規表示式。`^` 對的是原文開頭，不包含 patch 的 `+` 或 `-`。上下文不算。 |

兩者在此都區分大小寫。[Git 實作](https://github.com/git/git/blob/v2.48.0/diffcore-pickaxe.c) 的字面 `-S` 計算不重疊的出現次數；`-G` 比對文字差異，可能連檔內搬移也命中。純改名若被辨識為同一對且內容不變，兩者都不會命中。[Git 選項說明](https://github.com/git/git/blob/v2.48.0/Documentation/diff-options.txt)也指出 `-S` 可搜尋二進位內容；本工具[關閉 textconv](../../git/options.js) 且未強制 `--text`，`-G` 會跳過 Git 判為二進位的檔案。因此搜尋可能有 `code:` 結果，卻沒有可標示的文字行。

### 多個條件如何避免誤配？

[Git 上游測試](https://github.com/git/git/blob/v2.48.0/t/t4209-log-pickaxe.sh) 明列同次使用 `-S` 與 `-G` 會失敗。即使分開查，若只取提交 SHA 的交集，也會把「甲檔增加 API、乙檔新增 release」當成同檔命中。

1. [搜尋後端](../../search/search-git.js) 固定起始版本，每批讀 256 筆提交，先過濾提交欄位，再以最多 64 筆候選為一組。每個內容條件各執行一次 `git log --no-walk=unsorted --root --diff-merges=first-parent --name-status -z` 加上該條件與候選 OID。以第一個父提交為合併差異基準，不等於歷史遍歷只走第一個父提交。
2. 不用 `--pickaxe-all`，以免連未命中的檔案也被保留。[比對器](../../search/backend-match.js) 按提交 OID 與目的路徑合併，改名／複製另保留舊名。同欄位正向條件取聯集，不同正向檔案欄位須在同一檔案成立，**不要求同一行**。任一變更檔符合否定條件就排除整筆提交；需要檢查未命中 Pickaxe 的路徑時會另查完整變更清單。
3. [結果詳情](../../search/detail-git.js) 再以來源 OID 與路徑掛回命中條件。Git 選的是檔案，不是畫面行號；[readPatch](../../diff/pickaxe.js) 在儲存庫所在機器移除行首增刪符號後用 `grep -aEn` 找正規式候選行，[patchRows](../../diff/diff-lines.js) 只標出 hunk 內的增刪行，字面條件則直接比對行內容。標示行數不代表 `-S` 的次數差，也不保證截斷的檢視能列出所有命中。

**代價與失敗路徑**：`-G` 需要產生文字差異；`--find-copies-harder` 還會考慮未修改的複製來源。多條件查詢宜先用 `branch:` 或 `range:` 縮小範圍。[搜尋讀取器](../../search/backend-scope.js) 禁用按需抓取，淺層歷史不能當成完整歷史。無效的 `diff:[` 是正規式錯誤，不是零筆命中；讀取標示時若缺少 patch 與行號間的 NUL 分隔符也會報錯。這類查詢只在[進階搜尋](../features/advanced-search.zh-TW.md)明確送出後執行，見 [ADR-0008](../adr/0008-search-architecture.md)。含 `code:`、`diff:` 或其否定式的整筆查詢不進[自動歷史](../../search/library.js)，但手動儲存仍保留明文，見 [ADR-0009](../adr/0009-search-privacy.md)。

## 重現：用同一個隔離儲存庫對照三種結果

在一般終端機以 Bash 執行整段，不要從帶有 Git hook 環境的程序啟動。範例在新建的暫存目錄內產生三筆提交，所有套用與捨棄都只針對該目錄；子 shell 結束時移除它。先記下 `git --version`，方便比對不同機器。

```bash
(
  set -eu
  unset GIT_DIR GIT_WORK_TREE GIT_INDEX_FILE GIT_COMMON_DIR GIT_OBJECT_DIRECTORY
  export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1
  git --version
  repo=$(mktemp -d)
  trap 'rm -rf -- "$repo"' EXIT
  cd "$repo"
  git init -q
  git config user.name Demo
  git config user.email demo@example.org
  printf 'keep\nAPI.v1() old\nfooter A\nfooter B\n' > demo.txt
  git add demo.txt
  git commit -qm base
  printf 'title\nkeep\nAPI.v1() new\nfooter A\nfooter B\n' > demo.txt
  git commit -qam edit
  printf 'API.v1() extra\n' >> demo.txt
  git commit -qam more

  # 模擬兩行都在工作檔，只有第一行進入選取的 patch。
  printf 'first\n' >> demo.txt
  git diff -- demo.txt > first.patch
  printf 'second\n' >> demo.txt
  git apply --cached first.patch
  git show :demo.txt | tail -2
  git diff -- demo.txt > second.patch
  git apply --reverse second.patch
  tail -2 demo.txt
  git apply --cached --reverse first.patch
  git diff --cached --name-only
  git diff -- demo.txt

  # 明確指定 HEAD，未提交的 first 不應出現在歸屬與搜尋中。
  git -c core.quotePath=false blame --porcelain --no-textconv HEAD -- demo.txt
  git diff --unified=0 HEAD~2:demo.txt HEAD~1:demo.txt --
  git log --root --format=%s -S'API.v1()' HEAD -- demo.txt
  git log --root --format=%s -G'^API[.]v[[:digit:]]' HEAD -- demo.txt
)
```

| 觀察點 | 預期結果 | Git Tree 的對照證據 |
|---|---|---|
| 局部套用 | Stage 後 index 末兩行為 `API.v1() extra`、`first`；Discard 後工作檔末兩行也相同。Unstage 後 `--cached --name-only` 無輸出，工作檔仍比 index 多 `first`。範例預先產生子集，未模擬 UI 的重建與過期檢查。 | [partial.test.mjs](../../tests/partial.test.mjs) 另涵蓋跨區塊選取、替換單側、CRLF、檔尾無換行、過期差異與衝突拒寫。 |
| Blame | `keep` 的原始／最終行號為 `1 2`；第 3 行歸屬 `edit`，不是 `more`。對照 `base → edit` 的零上下文 diff，舊行在第 2 行。兩行 `footer` 連續來自 `base`，不必每行重送作者。 | [history-git.test.mjs](../../tests/history-git.test.mjs) 另檢查特殊檔名改名、忽略空白、替換行映射與二進位拒讀。 |
| Pickaxe | `-S` 由新到舊列出 `more`、`base`；`-G` 另含中間的 `edit`。後者改寫同一行，但 `API.v1()` 仍只出現一次。 | [search-git.test.mjs](../../tests/search-git.test.mjs) 另檢查同檔條件、整筆排除、改名、刪除、無效正規式與標示行。 |

要核對專案實作而非只有 Git CLI，回到 Git Tree 專案根目錄執行 `node --test tests/partial.test.mjs tests/history-git.test.mjs tests/search-git.test.mjs`。這些測試在暫存儲存庫執行真實 Git，不涵蓋 Herdr 跨機器傳輸或使用者實際點選的行。
