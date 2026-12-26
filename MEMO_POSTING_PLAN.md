# PHASE F2-0: MEMO / RETURN / CONSIGNMENT ACCOUNTING PLAN

## 1. Inventory of Flows, Functions, Statuses & Fields

| Flow | File & Function (Lines) | Status Values | Party / Amount / Packets / Date Fields |
|---|---|---|---|
| **Memo Out / Consign Out** | `routes/outward/outwardService.js`: `sendTo` (L1135), `buildMemoOutwardRow` (L177), `updateOutward` (L1425-1910) | `type`: `'memo'` / `'consign'`; `status`: `'on_memo'`, `'close_memo'` | `party`, `final_amount`, `products` CSV + `dai_outward_item`, `invoicedate` / `date` |
| **Memo In / Consign In** | `routes/inward/inwardRoutes.js`: `/inward/save` (L308-910), `/inward/update` (L1289-1385) | `inward_type`: `'memo'`, `'in_memo'`, `'consign'`, `'in_consign'` | `party`, `final_amount`, `products` CSV + `dai_inward_item`, `invoicedate` / `date` |
| **Memo-to-Sale** | `routes/transaction/transactionStockService.js`: `outwardMemoToSale` (L1664-2152) | Source memo: `'on_memo'` -> `'close_memo'` (if all sold); New sale: `type='sale'`, `status='on_sale'` | `mdata.party` / `post.party`, `salePost.final_amount` (from `record[pid].price * carat`), `outProducts` + `dai_outward_item`, `invoicedate` (`CURDATE`) |
| **Memo-to-Purchase** | `routes/transaction/transactionStockService.js`: `inwardMemoToPurchase` (L2154-2280) | New inward: `inward_type='purchase'` | `post.party || memoData.party`, `iTotal` (from `record[pid].price * polish_carat`), `outProducts`, `invoicedate` (`CURDATE`) |
| **Partial Memo Return / Sale Return** | `routes/transaction/transactionStockService.js`: `returnOutwardMemo` (L1290-1662) | Memo: `'close_memo'` (if empty); Sale: `'close_sale'`, Export: `'close_export'`, Transfer: `'returned'` | `mdata.party`, returned item `amount` / `dai_product.sell_amount`, `post.products` + `return_products`, `moment()` |
| **Purchase Return (In-Memo Return)** | `routes/transaction/transactionStockService.js`: `returnInwardMemo` (L1212-1288) | Updates `dai_inward.products` & `return_products`; `dai_product.visibility=0` | `inData.party`, `product.amount`, `post.products`, `moment()` |
| **Consignment Settlement** | `outwardService.js` (`type='consign'`) + `outwardMemoToSale` / `returnOutwardMemo` | `'on_memo'` -> `'close_memo'` / `'close_consign'` | Handled via same `dai_outward` memo lifecycle |
| **Duplicate-Invoice Check** | `outwardService.js`: `allocateOutwardNumbers` (L102-175, `FOR UPDATE` on `dai_incrementid`); `inwardRoutes.js`: `allocateInwardMemoInvoice` (L280-306) & `/inward/checkExist` (L83) | Series-grouped (`memo\|consign`, `sale\|export`, `lab`) | `dai_outward.invoiceno`, `dai_inward.invoiceno` |

## 2. Current Hook Coverage & Memo-Conversion Detection
- **Already hooked**: `outwardService.sendTo` (L1135) and `updateOutward` (L1889) call `stockPostingService.postOutward`; `inwardRoutes.js` `/inward/save` (L829) and `/inward/update` (L1361) call `postInward`; `deleteInwardStock` (L2397), `deleteGia` (L2527), `deleteOutwardStock` (L2741) call `reverseStockPosting`.
- **Not hooked yet**: `outwardMemoToSale` (L1664), `inwardMemoToPurchase` (L2154), `returnOutwardMemo` (L1290), `returnInwardMemo` (L1212).
- **Memo-conversion detection**: `stockPostingService.postOutward` has `isMemoConverted` flag (default `false`); `outwardMemoToSale` creates a new `dai_outward` (`type='sale'`) with `narretion = 'Memo <invoiceno>'` and does **not** call `postOutward` yet.

## 3. Proposed Posting Rules (Flag-Gated, Perpetual + COGS)
- **Memo Out / Memo In / Consign Out / Partial Memo Return**: **No voucher** (stock stays off-ledger until converted).
- **Memo-to-Sale (`outwardMemoToSale`)**: Call `postOutward(q, { outwardId: newOutwardId, companyId, userId, mode: 'create' })` -> **Sale** (`Customer Dr / Sales Cr`) + **COGS** (`COGS Dr / Stock-in-hand Cr`, if `accounting_cogs_enabled=1`).
- **Memo-to-Purchase (`inwardMemoToPurchase`)**: Call `postInward(q, { inwardId: newId, companyId, userId, mode: 'create' })` -> **Purchase** (`Stock-in-hand Dr` if `perpetual=1` else `Purchase Account Dr`, `Supplier Cr`).
- **Sale Return (`returnOutwardMemo` when `isSaleVoucher` & not `export`)**: Post **Credit Note** (`Sales Account Dr / Customer Cr` for returned amount) + **COGS Reversal** (`Stock-in-hand Dr / COGS Cr` for returned cost, if `cogs=1`).
- **Purchase Return (`returnInwardMemo` on `inward_type='purchase'`)**: Post **Debit Note** (`Supplier Dr` / `Stock-in-hand Cr` if `perpetual=1` else `Purchase Account Cr`).

## 4. Risks
- **Partial quantities**: `returnOutwardMemo` can return a subset of `dai_outward_item` or partial carat; return amount & COGS reversal must sum **only** the returned items/carats (`returnedItemIds` / `returnedProductIds`), never the full original invoice.
- **Price changed at conversion**: `outwardMemoToSale` / `inwardMemoToPurchase` allow `record[pid].price` override; Sale/Purchase amount must use the converted `final_amount`, while COGS uses `dai_product` cost.
- **Return without matching original**: If the original Sale/Purchase was never posted (e.g. created while flag was OFF or missing cost), log `SKIPPED` ("original voucher not posted") instead of creating orphan return/COGS reversals.
- **Return after period lock**: Respect `acc_period_lock` — log `SKIPPED` in `acc_posting_log` and let the stock return save normally.
- **Multi-currency**: `export` / `import` remain `SKIPPED` ("multi-currency, later").

## 5. Single SAVEPOINT-Safe Hook Points
- `outwardMemoToSale`: inside `helper.runInTransaction(async (q) => ...)` right before `return` (after L2148), call `stockPostingService.postOutward(q, { outwardId: newOutwardId, companyId, userId, mode: 'create' })`.
- `inwardMemoToPurchase`: inside `helper.runInTransaction(async (q) => ...)` right before `return` (after L2275), call `stockPostingService.postInward(q, { inwardId: newId, companyId, userId, mode: 'create' })`.
- `returnOutwardMemo`: wrap the DB updates in `helper.runInTransaction` and call `stockPostingService.postOutwardReturn(q, { outwardId: post.id, returnedProductIds, returnedItemIds, companyId, userId })` inside `runWithSavepoint`.
- `returnInwardMemo`: inside `helper.runInTransaction(async (q) => ...)` after `UPDATE dai_inward` (L1250), call `stockPostingService.postInwardReturn(q, { inwardId: post.id, returnedProductIds: products, companyId, userId })` inside `runWithSavepoint`.
