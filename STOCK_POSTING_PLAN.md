# Phase F0: Stock-to-Accounting Posting Plan (Audit Only)

## 1. Stock Event Functions & Routes
| Domain | Operation | File, Function & Line Range |
|---|---|---|
| **Inward** | Create Purchase / Import / InMemo / Consign | `routes/inward/inwardRoutes.js`: `POST /inward/save` (L307–915) |
| **Inward** | Edit Inward | `routes/inward/inwardRoutes.js`: `POST /inward/update` (L1281–1355) |
| **Inward** | InMemo Return | `routes/transaction/transactionStockService.js`: `returnInwardMemo` (L1211–1275) |
| **Inward** | InMemo -> Purchase | `routes/transaction/transactionStockService.js`: `inwardMemoToPurchase` (L2153–2280) |
| **Inward** | Delete Inward | `routes/transaction/transactionStockService.js`: `deleteInwardStock` (L2342–2419) |
| **Outward** | Create Sale / Export / OutMemo / Consign / Lab | `routes/outward/outwardRoutes.js`: `POST /outward/sendTo` (L44) -> `outwardService.js`: `sendTo` (L586–1189) |
| **Outward** | Edit / Return Outward | `routes/outward/outwardRoutes.js`: `POST /outward/update` (L358) -> `outwardService.js`: `updateOutward` (L1417–1900) |
| **Outward** | OutMemo Return | `routes/transaction/transactionStockService.js`: `returnOutwardMemo` (L1277–1662) |
| **Outward** | OutMemo -> Sale | `routes/transaction/transactionStockService.js`: `outwardMemoToSale` (L1663–2152) |
| **Outward** | Delete Outward / Sale | `routes/outward/outwardRoutes.js`: `DELETE /outward` (L556) / `transactionStockService.js`: `deleteOutwardStock` (L2542–2753) |
| **GIA / Lab** | GIA Return / Delete | `transactionStockService.js`: `returnGia` (L968–1210), `deleteGia` (L2420–2541) |

## 2. Fields & Granularity
- **Header (`dai_inward`, `dai_outward`):** `party` (ID or name string), `date` / `invoicedate`, `final_amount`, `paid_amount`, `due_amount`, `less_percent`/`less_amount`, `shipping_charge`, `charge`, `inward_type` (`purchase`/`import`/`memo`/`consign`/`inter_transfer`), `type` (`sale`/`export`/`memo`/`consign`/`lab`/`inter_transfer`), `status` (`on_sale`/`close_sale`/`on_memo`/`close_memo`), `deleted`.
- **Line (`dai_inward_item`, `dai_outward_item`, `dai_product`):** `pcs`, `carat`, `price`, `amount` (per-stone), `cost` / `purchase_price` / `purchase_amount` on `dai_product` (needed for COGS).
- **Currency & Rate:** `dai_inward` and `dai_outward` do **not** store `currency` or `exchange_rate` columns (USD assumed in diamond trading; `dai_currencyrate` is separate).

## 3. Single Hook Point
- **Does one exist?** No — `stockMovementService.js` only updates `dai_inward_item` / `dai_outward_item` / `dai_product` buckets.
- **Best Hook:** Create `services/accounting/stockPostingService.js` (`postStockEvent(q, { sourceTable, sourceId, eventType, companyId, fyId })`) called **inside the existing DB transaction (`q`)** at the end of: `inward/save`, `outwardService.sendTo` (`withTransaction`), `outwardMemoToSale`, `inwardMemoToPurchase`, `updateOutward`, `deleteInwardStock`, and `deleteOutwardStock`.

## 4. Default Ledgers Needed per Company
- Checked `acc_ledgers` (Company 1): currently only **party** (`Sundry Debtors` x5) and **bank** (`Bank Accounts` x4) ledgers exist.
- **Missing (must be seeded as system ledgers per company):** `Purchase Account` (`Purchase Accounts`), `Sales Account` (`Sales Accounts`), `Stock-in-hand` (`Stock-in-hand`), `Cost of Goods Sold (COGS)` (`Direct Expenses`), `Round-off` (`Indirect Expenses`), `FX Gain/Loss` (`Indirect Expenses`).

## 5. Posting Rules & Safety Design
| Event | Voucher Type | Dr Ledger | Cr Ledger |
|---|---|---|---|
| **Inward Purchase / Import / Memo-to-Purchase** | `Purchase` | `Purchase Account` (`final_amount`) | Party (`Sundry Creditors`) |
| **Inward Stock Recognition (Perpetual)** | `Journal` | `Stock-in-hand` (`cost`) | `Purchase Account` (`cost`) |
| **Outward Sale / Export / Memo-to-Sale** | `Sales` | Party (`Sundry Debtors`, `final_amount`) | `Sales Account` (`final_amount`) |
| **Sale COGS Recognition** | `Journal` | `COGS` (`SUM(product.cost)`) | `Stock-in-hand` (`SUM(product.cost)`) |
| **InMemo / OutMemo / Lab** | *No posting* | — | Off-balance-sheet until Memo-to-Sale/Purchase |
| **Cancel / Delete / Full Return** | Reversal | Reverse linked `acc_voucher` | Swaps Dr <-> Cr |
| **Edit** | Reversal + Repost | Reverse old voucher + post new | Keeps audit trail |

- **Safety:** Add `source_table VARCHAR(40)`, `source_id BIGINT`, `UNIQUE(company, source_table, source_id)` on `acc_voucher` (idempotent). Add per-company flag `company.accounting_posting_enabled TINYINT(1) DEFAULT 0` (OFF by default). When OFF, skip; when ON, posting errors roll back or log without breaking stock unless strict mode is enabled.

## 6. Risks
- **Missing Party / Zero Amount:** `party` stored as name or ID string (`"4"` or `"ABC"`); `final_amount` can be `0` or edited via `less_amount`/`charge`.
- **Multi-Currency:** `dai_inward`/`dai_outward` lack `currency` & `fx_rate` columns (cannot compute realized FX gain/loss accurately yet).
- **Partial Memo-to-Sale / Partial Return:** `outwardMemoToSale` & `returnOutwardMemo` split quantities (`balance_pcs`/`balance_carat`); posting must use the converted/returned line amount, not original memo header total.
- **Merged / Split Packets (`Box`/`Parcel`):** `cost` on `dai_product` must be weighted-averaged on merge and preserved on split so COGS matches `Stock-in-hand`.
