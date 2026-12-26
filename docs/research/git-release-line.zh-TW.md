# Release Line 研究：批次 revert、補回與淨狀態

在 Release Branch revert 一筆 merge 後，那筆 merge 仍是該分支的祖先。因此「某功能有沒有出貨」不能只看可達性，也不能只看 `git log`。本篇查證三件事：批次 revert 中斷後 Git 留下什麼、補回時來源紀錄是否可靠、能否只靠 commit 還原每筆 merge 的狀態。結論用於 [ADR-0012](../adr/0012-release-line-net-state.md) 和[Release Line 設計](../features/release-line.zh-TW.md)。

環境：Git 2.54.0（Apple Git-157）、macOS，使用隔離的暫存 repo，停用全域與系統設定。以下標明「實測」的結果都在此環境執行過；其他版本須重跑。

## 一手資料

- [git-revert](https://git-scm.com/docs/git-revert)：`-m 1` 以第一親為主線。revert 一筆 merge 等於宣告不再要它帶來的變更，之後的合併只會帶入不屬於其祖先的提交。
- [git-cherry-pick](https://git-scm.com/docs/git-cherry-pick)：`-x` 在訊息加上 `(cherry picked from commit …)`。手冊寫明只用於沒有衝突的 cherry-pick。
- 兩者共用 `.git/sequencer`。`--continue`、`--skip`、`--abort` 都依賴它。

## 批次 revert 中斷時留下什麼

批次為 D、B、A，其中 B 會衝突：

| 情況（實測） | `REVERT_HEAD` | `sequencer/` | 目前的[狀態偵測](../../git/worktree.js) |
|---|---|---|---|
| 停在 B 的衝突 | 有 | 有，`todo` 剩 2 筆（含 B） | `revert` |
| 停在最後一筆的衝突 | 有 | 有，`todo` 剩 1 筆 | `revert` |
| 某筆已無內容可 revert | **沒有** | 有 | **無**，提示列不會出現 |
| 衝突後直接執行 `git commit` | **沒有** | 有 | **無**，提示列不會出現 |
| `prepare-commit-msg` 拒絕無衝突的 revert | **沒有** | 有，index 留有變更 | **無**，提示列不會出現 |

後三種都沒有 `REVERT_HEAD`，但可以分辨：HEAD 與 `sequencer/abort-safety` 不同，表示使用者已自行提交；兩者相同時，追蹤檔乾淨是空項目，有變更則是提交失敗。

- `sequencer/head` 是起點 OID，`sequencer/opts` 保留 `mainline = 1`。`todo` 裡是**縮寫** OID，使用前要解析成完整值。
- 解完衝突後 `--continue` 會做完剩餘項目。遇到空的 revert，`--continue` 和 `--skip` 都能前進，且不留下空提交。但見下方未追蹤檔的情況，不能只憑狀態就按 Continue。
- 對衝突執行 `--skip` 時退出碼是 0，並繼續下一筆。**被跳過的 merge 會留在這一版**。
- 衝突後直接 `git commit`，`--continue` 仍能做完剩餘項目，`--skip` 則會失敗。
- `--abort` 會回到起點，已完成和已解過衝突的 revert 一併消失。
- 暫停期間若另有提交，`--abort` **退出碼仍是 0，但 HEAD 不會退回**，只在 stderr 警告。必須比對 HEAD，不能只看退出碼。
- 有殘留的 `sequencer/` 時，新的批次會被 Git 拒絕，單筆 revert 卻能執行。之後的 `--abort` 會退回**原批次**的起點，連同之前的結果一起消失。
- `--quit` 只清除批次狀態，保留已完成的提交。
- 提交失敗後，即使 hook 已修正，`--continue` 仍因 index 有變更而失敗；`--abort` 可以回到起點。
- **無衝突的 revert 不執行 `pre-commit` 和 `commit-msg`**，解衝突後的 `--continue` 才會。不能假設每筆都經過相同的檢查。
- 順序有影響：C 修改了 B 改過的同一行，由新到舊 revert C、B 沒有衝突，由舊到新則在第一筆就衝突。
- 未追蹤檔擋住某一筆時，狀態與「已無內容可 revert」**完全相同**。此時 `--continue` 會略過這一筆並回報成功。
- `-m 1` 的批次混入非 merge 提交不會報錯，會直接 revert。目標是否為雙親 merge 須自行檢查。
- 手冊要求工作樹乾淨，但只要不碰到已修改的檔案，單筆和批次 revert 都會成功。需要乾淨的工作樹時必須自行檢查。

## 批次 cherry-pick 中斷時留下什麼

批次為 `git cherry-pick -x -m 1 A B D`，與 revert 有兩處不同，不能直接套用上表：

| 情況（實測） | `CHERRY_PICK_HEAD` | HEAD 與 `abort-safety` | 可行的下一步 |
|---|---|---|---|
| 衝突 | 有 | 相同 | 解決後 `--continue`，或 `--abort` |
| 這筆已無內容，或解衝突後與目前相同 | **有**，與 revert 不同 | 相同 | 只能 `--skip`；`--continue` 退出碼 1，停在原處 |
| `prepare-commit-msg` 拒絕 | **有**，index 留有變更 | 相同 | 修正 hook 後 `--continue` **可以**接續，與 revert 不同 |
| 解衝突後 `--continue` 被 `pre-commit` 拒絕 | 有，index 留有變更 | 相同 | 同上 |
| 衝突後直接 `git commit` | 沒有 | **不同** | `--continue` 做完剩餘項目；`--skip` 失敗；`--abort` 退出碼 0 但不退回 |
| 未追蹤檔或未提交的修改擋住某一筆 | 沒有 | 相同 | `--quit` 或 `--abort`，見下 |

- **被檔案擋住時，`--continue` 會略過這一筆，退出碼仍是 0**，不論檔案是否已移開。`--skip` 的結果相同。唯一安全的接續方式是 `--quit`，移開檔案，再對剩餘項目開始新的批次。
- `--quit` 保留已完成的提交，也不更動工作檔。
- 衝突後以 `git commit --no-edit` 提交，來源紀錄仍在；用 `-m` 改寫訊息則會失去紀錄。
- 已有停住的批次時，Git 拒絕新的批次；但自行提交停住的那一筆後，**單筆** cherry-pick 仍會成功，並混入未完成的批次。只補回一筆時也必須先檢查 `sequencer/`。
- 不相關的未提交修改不會阻止批次，且會在完成後留下。需要乾淨的工作樹時必須自行檢查。
- 無衝突時只執行 `post-commit`；解衝突後的 `--continue` 才會執行 `pre-commit` 和 `commit-msg`，與 revert 相同。
- linked worktree 的批次狀態在該工作樹自己的 Git 目錄，不影響其他工作樹。

## 紀錄是否可靠

| 操作（實測） | 訊息中的紀錄 |
|---|---|
| revert，含解衝突後 `--continue` | `This reverts commit <完整 OID>, reversing …` |
| 設定 `revert.reference=true` 時 revert | 只剩縮寫 OID，標題也換成待填寫的提示。加 `-c revert.reference=false` 可恢復 |
| `cherry-pick -x -m 1`，無衝突 | `(cherry picked from commit <完整 OID>)` |
| 同上，解衝突後 `--continue` | **仍有**紀錄，與手冊的說明不同 |
| 沒有加 `-x` 的 cherry-pick | 沒有來源紀錄，但**保留原作者、作者時間與標題**，可對回原 merge |
| 同上，再以 `--reset-author` 修改 | 只剩標題相同 |

衝突後保留 `-x` 紀錄不是手冊保證的行為，所以完成後要檢查，不能假設一定存在。

**補回方式的差異**：當初 revert B 時解過衝突，之後 `cherry-pick -m 1 B` 會再次衝突；revert 那筆 revert 則直接還原，沒有衝突。後者只能用在這條分支上曾經 revert 過的 merge，不能帶入切點之後才合入 trunk 的項目。

## 淨狀態要讀哪些 commit

假設 D 已合入 trunk，比較兩種讀法：

| 情境（實測） | 只讀 release line 獨有的 commit | 讀 tip 包含的所有 commit |
|---|---|---|
| D 在 trunk 被 revert，之後才切版 | **誤判為已包含** | 已排除，與檔案一致 |
| 切版後 D 才在 trunk 被 revert | 未另測 | 仍包含，與檔案一致 |
| R 是一筆帶入「revert D」的 merge，再於 release line 排除 R | 未另測 | **誤判 D 仍排除**，實際檔案中 D 已恢復 |

第三種情況無法由 D 自己的紀錄看出。被排除或補回的 merge，若其第二親帶入 revert 或 cherry-pick 紀錄，就要把受影響的項目標為待確認。

## `from..to` 會漏列首次出貨的功能

v1 含有 D 和它的 revert，v2 從 trunk 重切。D 在 v2 首次出貨，但它早已是 v1 的祖先，所以 `git log v1..v2` 不會列出 D，兩端的檔案差異才看得到。另外 v1 不是 v2 的祖先，[Previous Tag](../../refs/tag-versions.js) 的可達性檢查也不會選到 v1。

因此兩版的功能差異要用「各自出貨的 merge 集合」相減，不能用提交範圍。

## 重現

```sh
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1 GIT_EDITOR=true
export GIT_AUTHOR_NAME=T GIT_AUTHOR_EMAIL=t@example.org GIT_COMMITTER_NAME=T GIT_COMMITTER_EMAIL=t@example.org
cd "$(mktemp -d)" && git init -q -b trunk && printf '1\n2\n3\n' > shared && git add . && git commit -qm base
add() { git switch -qc "$1" trunk; printf "$3" > "$2"; git add .; git commit -qm "work $1"
  git switch -q trunk; git merge -q --no-ff -m "Merge branch '$1' into 'trunk'" "$1"; }
add A a 'a\n'; add B shared '1\nB\n3\n'; add C shared '1\nB+C\n3\n'; add D d 'd\n'
D=$(git rev-parse trunk) B=$(git rev-parse trunk~2) A=$(git rev-parse trunk~3)
git switch -qc v1
git revert --no-edit -m 1 $D $B $A                      # 停在 B 的衝突
cat .git/sequencer/todo
printf '1\nC\n3\n' > shared; git add shared; git revert --continue
git log --format=%b trunk..v1 | grep '^This reverts'   # 三筆完整 OID
git switch -q trunk; add E e 'e\n'; git switch -qc v2
git log --first-parent --merges --format=%s v1..v2      # 只列出 E
git diff --stat v1 v2                                   # 也包含 a、d、shared

git switch -qc v3 v2~4 && echo mine > d                 # 用未追蹤檔擋住 D
git cherry-pick -x -m 1 $D "$(git rev-parse trunk)"     # 停在 D，沒有 CHERRY_PICK_HEAD
git cherry-pick --continue; echo $?                     # 0，但只補回 E，沒有 D
```

## 結論與限制

- 批次狀態以 `sequencer/` 判斷，不能只看 `REVERT_HEAD` 或 `CHERRY_PICK_HEAD`。兩者都沒有、HEAD 也未移動時，不可使用 `--continue`。
- 淨狀態可由切點可達性，加上 tip 所含的**全部** revert／cherry-pick 紀錄依序套用得出。revert 補回的提交、revert 一筆 revert 的結果，實測都與工作檔一致；巢狀紀錄例外，見上表。
- 手動改寫訊息或 squash 會失去紀錄。沒有 `-x` 的 cherry-pick 可用作者、作者時間與標題比對，三者都要相符且唯一。
- 紀錄只說明做過哪些操作。解衝突時留下多少內容、能否編譯，Git 都無法判斷。
- Git 改變 sequencer 檔案格式或 `-x` 行為時須重驗。
