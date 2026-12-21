# 新增功能：以進階搜尋條件為例

先定義使用者輸入、預期命中與不該命中的提交。決定條件只適用於圖上已載入的列，還是要查完整歷史。前者看 [graph/quick.js](../../graph/quick.js)；後者走以下流程。只篩目前畫面會漏掉尚未載入的提交。

1. **定義語法。** 在 [search/query.js](../../search/query.js) 對照 `parseQuery` 與 `formatQuery`。用含空白的值、否定條件與不完整輸入，確認解析再格式化不改變語意。若條件也能從表單建立，同步處理 [filters.js](../../search/filters.js) 和 [filter-view.js](../../search/filter-view.js)。
2. **決定在哪裡比對。** 從 [search/search-git.js](../../search/search-git.js) 的 `searchPage` 追到 [backend-match.js](../../search/backend-match.js)。若 Git 只能縮小候選範圍，仍要驗證最終結果；特別測試第一批候選都不符合、下一批才有結果的情形。
3. **接回互動。** [open.js](../../search/open.js) 傳入初始查詢與來源工作區，[manager.js](../../search/manager.js) 管理輸入和搜尋，[view.js](../../search/view.js) 呈現結果。保留輸入途中可暫時不完整、送出才報錯的差異。不要讓舊查詢晚回來時蓋掉新結果。
4. **驗證入口與出口。** 對照 [語法測試](../../tests/search-query.test.mjs) 與 [Git 搜尋測試](../../tests/search-git.test.mjs)。在 Herdr 比較手動輸入與表單建立的結果；切換工作區後嘗試跳回圖上，應提示回到原工作區，不應跳到另一個 repo。

若新增的是寫入操作，搜尋的唯讀流程不足以當範本。另看 [staging/partial.js](../../staging/partial.js) 與 [partial.test.mjs](../../tests/partial.test.mjs)：預覽後檔案可能再變動，測試應包含拒絕過期操作且保留新內容。

交付前依[文件維護約定](coding-conventions.zh-TW.md#文件維護)更新適用的入口、限制與決策紀錄。
