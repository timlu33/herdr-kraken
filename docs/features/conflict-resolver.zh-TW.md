# Conflict Resolver：在視窗內解一個檔案的衝突

狀態：已交付。關聯 [ADR-0013](../adr/0013-conflict-resolver.md)、[操作安全](../safety/git-operation-safety.zh-TW.md#衝突標記解決與繼續是兩個動作)與 [AI 整合](ai-integration.zh-TW.md)。

## 情境與範圍

merge、rebase、cherry-pick、revert 或套用 stash 留下衝突後，從 **Uncommitted changes** 點衝突檔案或 **Resolve…**，也可在檔案右鍵選 **Resolve Conflicts…**。視窗一次處理一個檔案：逐塊選邊、直接編輯結果，或請 agent 提出建議，最後 **Save & Mark as Resolved** 只暫存這個路徑。

不做的事：不自動 Continue 或提交；不處理二進位檔、符號連結、子模組、非 UTF-8、換行混用或超過 1 MiB 的檔案。這些仍在外部編輯器處理，再用 **Mark as Resolved…**。

![選邊、編輯結果與請 AI 建議](../../screenshot/demo-conflict.png)

## 模型與責任

| 模組 | 責任 |
|---|---|
| [conflict-text.js](../../staging/conflict-text.js) | 從文字解析衝突區塊、偵測殘留標記、把建議套回未改動的區塊。純函式。 |
| [resolve-git.js](../../staging/resolve-git.js) | 讀取內容與指紋；核對後寫檔、刪檔、暫存。與 Mark as Resolved 共用同一段腳本。 |
| [conflict.js](../../staging/conflict.js)、[conflict-view.js](../../staging/conflict-view.js) | 視窗狀態與操作、畫面。 |
| [ai-conflict.js](../../ai/ai-conflict.js) | 給 agent 的提示與結果驗證。 |

**編輯器的文字是唯一狀態。** 每次變更都重新解析，手動改掉標記也會立即反映在剩餘數量。標記長度依 `conflict-marker-size` 屬性；diff3 的 base 可被解析，選邊時一併移除。

Rebase 的方向與直覺相反：**Current 是要接上去的分支，Incoming 才是正在重放的那筆提交**。標題同時顯示標記上的名稱與這段說明。

一側刪除、另一側修改時沒有區塊可選。視窗會說明是哪一側刪除，可保留（或編輯）檔案，或按兩次 **Delete File…** 刪除並暫存。

## 操作與失敗

```mermaid
sequenceDiagram
    actor U as 使用者
    participant W as 衝突視窗
    participant G as repo 所在機器
    participant A as agent
    W->>G: 讀取指紋、三個版本的 OID 與檔案內容
    G-->>W: 內容，或不支援的原因
    U->>W: 選邊或編輯
    opt 請 AI 建議
        W->>G: 建立專用目錄，寫入目前文字
        W->>A: hc send 傳送區塊數、OID 與限制
        A->>G: 寫入 result.json
        G-->>W: 每塊一份解法或 null
        W->>W: 驗證後只填入未改動的區塊
        U->>W: 審閱，可 Undo AI
    end
    U->>W: Save 或 Save & Mark as Resolved
    W->>G: 新內容寫入暫存檔，帶原指紋
    G->>G: 取得 index.lock，重算指紋
    alt 檔案、HEAD、分支或衝突版本已變
        G-->>W: 拒絕，檔案與 index 不變
    else 相符
        G->>G: 以改名取代工作檔，保留權限
        opt Mark as Resolved
            G->>G: 在替代 index 暫存、核對 blob 後替換
        end
        G-->>W: 完成
    end
```

- 還有衝突區塊時不能標記解決；仍有疑似標記（例如單獨的 `=======`）須再按一次 **Stage with Markers**。
- 有未儲存的編輯時，Close、Esc 與 Reload 會先詢問，也不能從清單改開其他檔案。
- 寫檔和暫存是兩步。若檔案已寫入但暫存失敗，檔案仍列為衝突，按 Reload 重讀後再試。
- CRLF 檔案以 LF 編輯，寫回時還原。

## AI 建議的界線

agent 讀到的是**編輯器目前的文字**，包含尚未儲存的修改，並可用 blob OID 讀 base 與兩側完整版本。它回傳 `{"resolutions":[文字或 null, …],"notes":"…"}`，數量須與區塊相同，不能含衝突標記。`null` 表示該塊需要人判斷。

等待時可以繼續編輯。已手動改過的區塊會略過；內容完全相同的區塊只要有一塊不見，就全部略過，避免填錯位置。結果只進編輯器，不寫檔、不暫存。「不得修改 repo」是提示，不是權限隔離。送出內容包含整份檔案，敏感資料請勿送出。

## 驗收與追溯

```sh
node --test tests/conflict-text.test.mjs tests/ai-conflict.test.mjs tests/resolve-git.test.mjs
```

涵蓋區塊解析、建議套回、AI 結果格式、過期寫入、他人的 index 鎖、CRLF、權限與修改／刪除衝突。2026-12-25 另在 macOS 的 Herdr 以暫存 repo 的 rebase 衝突走過選邊、儲存、建議、復原、標記解決與刪除；操作由程式觸發，AI 結果由測試資料代替。未實測：實際 agent 的解法品質、遠端機器、滑鼠與鍵盤輸入。
