# ADR-0004：共用 Git 讀取而非抹平結果

已採納 · 回溯依據：`08bc6df`，[git/client.js](../../git/client.js)。

## 背景與目標

同一個 Git 退出碼不能套用同一種解釋。`diff --no-index` 的 1 可表示有差異；`rev-parse --verify --quiet HEAD` 的 1 可能是尚無提交。檔名可含空白與換行，檔案內容也可能刻意保留尾端空白。

- **目標**：共用執行機器、工作目錄、參數與讀取預設，讓最了解指令的呼叫端決定如何解析。
- **非目標**：不建立通用 Git SDK、唯讀沙箱、二進位傳輸層或自動重試機制。

## 方案取捨

| 方案 | 可取之處 | 採用與否的理由 |
|---|---|---|
| 每個功能直接使用 `exec` | 完整控制參數與回傳值 | 不作一般讀取預設。容易漏傳 `on`、重複前置選項，或讓輪詢無意更新 index。 |
| 統一回傳 `stdout.trim()`，非零一律拋錯 | 呼叫端最短 | 不採用。破壞原始資料，也讓正常的「有差異」走錯誤路徑。 |
| 完整結果與文字讀取兩層 | 呼叫端可選擇保留狀態碼 | 採用。文字介面建立在完整結果之上，不重做執行位置的傳遞。 |

## 決策與理由

```mermaid
flowchart TD
    Q{"是本地物件或檔案讀取？"}
    Q -->|否| X["由操作模組處理副作用與敏感錯誤"]
    Q -->|是| C{"需要查看退出碼或 stderr？"}
    C -->|是| R["gitResult：呼叫端解讀完整結果"]
    C -->|否| T["gitRead：委託 gitResult 執行"]
    T --> A{"退出碼是 0 或指定的 allowed？"}
    A -->|是| O["原樣回傳 stdout"]
    A -->|否| E["依 message、stderr 或標籤拋錯"]
```

「本地」指物件已在 **repo 所在的機器**，可以是 Herdr 的遠端工作區。[前置選項](../../git/options.js)與 `--` 分工不同：前者決定 pathspec 是否按字面解讀，後者分開版本與路徑。`prefix` 會取代整組預設，不能當成追加選項。

- `gitResult` 預設用 `READ`，只在指定時傳入逾時值。[主圖更新](../../core/refresh.js)可依回傳碼區分缺少 upstream、沒有提交及 log 錯誤。
- `gitRead` 預設用 `LITERAL_READ`、60 秒，只接受一個額外的 `allowed` 退出碼。[檔案歷史](../../history/history-git.js)以 `-z` 解析改名前後路徑，只有讀取已知格式的 SHA 才自行裁切；比較工作檔與空側時明確接受 `--no-index` 的 1。

## 影響與風險

兩層都不攔截 `exec` 本身拋出的錯誤。`gitRead` 可能把 `stderr` 當成錯誤訊息，且接受 `allowed` 後只剩 `stdout`；若要分辨無輸出成功與查無資料，就應用 `gitResult`。網路傳輸可能包含憑證 URL，不能直接沿用這套錯誤呈現。詳見[讀取介面](../architecture/git-client.zh-TW.md)與[暫緩寫入整併](0010-defer-git-client-mutations.md)。

## 驗證與重評

執行 `node --test tests/history-git.test.mjs tests/compare-git.test.mjs`。在[單檔案例](../../tests/history-git.test.mjs)核對特殊檔名改名後仍追到原檔、缺失的一側仍能顯示差異、工作樹比較不改動 index；用[比較案例](../../tests/compare-git.test.mjs)檢查另一個呼叫端。這些案例無法證明遠端傳輸會保留任意二進位資料。

新讀取若需要多種正常退出碼、位元組串流或錯誤遮蔽，先檢查是否已有相同契約的第二個呼叫端；不能只為縮短程式就放寬所有讀取的錯誤判斷。
