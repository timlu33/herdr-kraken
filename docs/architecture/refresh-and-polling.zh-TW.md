# 更新、監看與輪詢

主圖把「現在值得檢查嗎」與「要重新載入整張圖嗎」分開。[GitTree.init](../../main.js#L37-L60) 在非檢查模式先要求一次 `refresh`，接著每 2 秒呼叫 `poll`。另外，主圖重繪時的 `syncChanges`、手動重新整理、載入更多與部分操作完成也可要求完整更新。**兩秒是檢查間隔，不是畫面更新保證。**

## 一次有效輪詢

```mermaid
sequenceDiagram
    participant H as Herdr 計時器與監看
    participant P as poll
    participant G as Git 與 workState
    participant R as refresh
    opt 本機監看回報非空路徑且仍是同一監看
        H->>P: 在 View 標記 dirty，不直接重讀
    end
    H->>P: 每 2 秒呼叫
    alt 視窗明確不活躍、loading 或 polling
        P->>P: 略過這一輪
    else 位置鍵不同
        P->>R: 直接要求完整更新
    else 沒有 root
        P->>P: 不查 refs
    else 可以檢查
        P->>P: 設 polling，擷取 root、on 和時間
        par 讀取 refs
            P->>G: for-each-ref
        and 讀取 HEAD
            P->>G: rev-parse HEAD
        and 依條件重算
            opt dirty 或已達 statusAt
                P->>G: workState
            end
        end
        G-->>P: 彙整查詢結果，未重算則沿用 work
        alt root 已不同
            P->>P: 捨棄結果
        else root 相同
            P->>P: 若有重算，清 dirty 並設定下次期限
            opt stamp 或序列化的 work 不同
                P->>R: 要求完整更新
            end
        end
        P->>P: finally 解除 polling
    end
```

### 哪些變化看得見

| 訊號 | 判斷依據 | 代價與盲點 |
|---|---|---|
| refs 與 HEAD | [poll](../../core/refresh.js#L24-L43) 把 ref 名稱、物件 ID 的 stdout 與 HEAD 的 stdout 接成 `stamp`。 | 沒有比對 `branch --show-current`。若兩分支指向同一提交，外部切換後 refs 與工作樹摘要也不變，單靠輪詢無法區分。沒有執行 `fetch`。 |
| 本機工作樹 | [watchRoot](../../core/refresh.js#L45-L61) 只監看目前根目錄；變動只標記 `dirty`。無通知時以 30 秒為後備期限。 | 同一根目錄不重複開監看。監看失敗時清掉仍屬於它的物件，期限仍有效；要等下次完整更新才有機會重建監看。其他連結工作樹沒有各自的監看。 |
| 遠端工作樹 | `on` 為真值時不開監看，改用 6 秒期限。 | 期限到了也要等有效輪詢；往返時間、視窗失焦或載入中都會延後。這裡的遠端指 Herdr 執行機器，不是 Git 伺服器。 |
| `work` 摘要 | [workState](../../git/worktree.js#L92-L99) 彙整目前的新增、修改、刪除、衝突數量，有沒有已暫存與未暫存的追蹤檔案（`staged`、`unstaged`），停止中的操作、`emptyPick`，以及有變更的其他工作樹；輪詢比較兩份 `JSON.stringify`。 | 不是檔案內容摘要。把已修改檔案再改一次，甚至替換為另一個同類變更，計數相同時未必重載。計數不變的暫存或取消暫存，只有讓 `staged` 或 `unstaged` 由無變有、由有變無時才看得出來。`dirty` 只保證符合重算條件。 |

`emptyPick` 只在 cherry-pick 停住，且沒有衝突與任何暫存或未暫存的追蹤變更時存在。它記下 `CHERRY_PICK_HEAD`、HEAD、目前分支與 sequencer 檔案的雜湊，因此外部略過或繼續後停在下一筆空提交，輪詢也看得出來；[略過前](../safety/git-operation-safety.zh-TW.md)會再核對同一份快照。

輪詢若讀 refs 或 HEAD 遇到 `exec` 例外，該項會變成字串 `undefined` 參與組合；退出碼非零也不在此處直接報錯。`workState` 的目前工作樹計數失敗則回傳 `null`。這些結果若與舊值不同，會再走完整查詢，而不是直接把輪詢中的局部結果畫上去。代價是發現變更時有些命令會執行兩次。

## 完整更新與過期結果

```mermaid
stateDiagram-v2
    state "檢查位置並按需重設" as Start
    state "查工作樹頂層" as Top
    state "平行讀取主圖資料" as Read
    state "套用中繼資料與工作樹" as Apply
    state "建立頁面並嘗試復原選取" as Page
    state "顯示錯誤或空頁" as Error
    state "忽略過期結果" as Drop
    state "finally 解除 loading 並通知重繪" as Done
    [*] --> Start
    Start --> [*] : 檢查模式、無目錄或已有載入
    Start --> Top : 設定 loading
    Top --> Drop : 位置鍵已變
    Top --> Error : 頂層命令非零
    Top --> Read : 取得 root 並核對指定分支
    Read --> Drop : 位置、快速篩選或指定分支已變
    Read --> Apply : 成功回傳且範圍仍相符
    Apply --> Error : log 非零
    Apply --> Page : log 成功
    Read --> Error : 例外且位置與快速篩選仍相符
    Read --> Drop : 例外但位置或快速篩選已變
    Page --> Done
    Error --> Done
    Drop --> Done
    Done --> Start : 實例位置鍵已被另一次更新改寫
    Done --> [*] : 其他情況等後續同步
```

[refresh](../../core/refresh.js#L98-L184) 先在焦點目錄找 Git 頂層，再平行查 refs、HEAD、目前分支、歷史、上游、領先／落後數、工作樹、stash 和平台設定。這些命令不是同一筆 Git 交易；回寫前的核對防止把舊範圍畫到新位置，不保證所有輸出來自同一瞬間。

- **可降級的非零退出碼。** 上游查詢失敗設 `upstream = null`，差距查詢失敗用 `[0, 0]`，stash 失敗用空清單。這些值不證明已同步或沒有 stash。
- **無法建立圖。** 頂層命令非零會清掉 `root`、`rows` 並設 `Not a git repository`。已找到頂層時，先套用 refs、工作樹與監看等資料；若 log 非零，`clearPage` 清頁面、命中與選取，HEAD 也非零才改顯示 `No commits yet`，否則顯示 log 的 stderr。
- **例外與競態。** 圖中以平行讀取為例，頂層查詢和解析拋出的例外也進同一個 `catch`。它檢查位置鍵和 `quick` 身分，沒有像成功路徑再比對指定分支；輪詢更只在回來時核對 `root`。不能把這三組條件當成相同的過期保護。
- **補載時機。** 另一個 `refresh` 即使因 `loading` 不能開始，也會先更新實例位置鍵並取消舊監看。舊任務 `finally` 發現 `v.key !== next` 才主動補載。如果只是宿主焦點變了、尚未改寫 `v.key`，或載入中切換篩選，就靠後續 [syncChanges](../../core/refresh.js#L217-L250) 比對；篩選重查還要求 `v.root` 存在且未載入。

## 重新載入的範圍

[graphLog](../../graph/quick.js#L23-L46) 先在 Git 套歷史條件，要求 `limit + 1` 筆；多出一筆才設 `limited` 並裁掉它。初始 `LIMIT` 為 500。[loadMore](../../core/refresh.js#L63-L67) 在尚有更多且未載入時加 500，從頭重讀更大的範圍，不是附加下一頁。這避免直接拼接兩次查詢間可能已移動的歷史，代價是讀取與排版量隨深度增加。純顯示篩選可重用頁面；[跳轉](state-management.zh-TW.md)另有暫換起點或上限加倍的路徑。

## 如何驗證

1. `node --test tests/graph-quick.test.mjs` 檢查歷史條件套用時機與重用頁面的結果，不涵蓋 Herdr 計時器。
2. 在有提交且乾淨的本機測試 repo，保持 Herdr 視窗活躍。從外部新增一個未被忽略的檔案，等未提交列出現；再改同一檔案，對照 `git status --short`，不要把未觸發整頁重讀判為監看失效。
3. 切換至另一個 repo，待主圖完成載入後修改舊目錄，確認新圖不回跳。若有遠端工作區，在遠端新增檔案，讓視窗恢復活躍後觀察後備重算；不以單次兩秒計時作逾時判準。需要立即對照時使用工具列重新整理，而非 Fetch。

相關：[ADR-0006](../adr/0006-refresh-strategy.md) · [定位與工作樹](repository-context.zh-TW.md) · [主圖狀態](state-management.zh-TW.md)
