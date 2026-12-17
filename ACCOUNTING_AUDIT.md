# ShreeHK SmartDia — Accounting Readiness Audit

## Executive Summary
- **Overall Accounting Completeness:** ~25–30% (Basic cash/expense/advance tracking, party master, and invoice due/installment tracking exist; **true double-entry accounting, financial statements, GST/compliance, and stock-to-ledger integration are missing**).
- **Top 10 Critical Gaps (Priority Order):**
  1. No double-entry engine (`voucher_header` + `voucher_lines` with `SUM(Dr) = SUM(Cr)`).
  2. No Stock-to-Ledger sync (Purchase/Sale/Memo/COGS do not post accounting entries).
  3. No core financial statements (Trial Balance, P&L, Balance Sheet, Cash Flow, Day Book).
  4. No GST/Tax engine (CGST/SGST/IGST, ITC, GSTR-1/2B/3B, E-Invoice, E-Way Bill) or TDS/TCS.
  5. No standard vouchers: Contra (`BankTransfer.jsx` is a stub), Journal, Credit Note, Debit Note.
  6. No Financial Year / Period Lock (`company_year` has no `is_locked`/`closed` enforcement).
  7. No Bank Reconciliation / Statement Import / Cheque-PDC lifecycle tracking.
  8. No Brokerage / Commission accounting or Party Credit Limit enforcement.
  9. No Voucher Approval / Maker-Checker workflow or proper Reversal entries.
  10. No Multi-currency FX gain/loss realization (`dai_currencyrate` only stores static rates).
- **Top 10 Bugs & Risks:**
  1. **Hard Deletes on Ledger & Stock:** `expensePaymentRepository.js:99` (`DELETE FROM acc_transaction`); `transactionStockService.js:2397-2399,2521-2524,2728-2731` (`DELETE FROM dai_product/dai_history/dai_outward`).
  2. **Missing DB Transactions:** `expensePaymentService.js`, `advancePaymentService.js`, `balanceBookRoutes.js`, `Currency_Rate.js`, `outwardService.js` run without `helper.runInTransaction`.
  3. **Stored Balance Mismatch Risk:** `dai_book.balance` is manually edited (`balanceBookRoutes.js:240`), not derived from `acc_transaction` nor updated on expense/advance/installment posts.
  4. **Cross-Tenant Data Leak:** `accGroupRoutes.js:13` and `accSubgroupRoutes.js:17` query `company = 1 OR company IS NULL`, exposing Company 1's groups to all tenants.
  5. **Hardcoded Fallback Tenant (`|| 1`):** `accGroupRoutes.js:23`, `accSubgroupRoutes.js:28`, `balanceBookRoutes.js:201`, `Currency_Rate.js:33` default missing `companyId` to `1`.
  6. **Zero Foreign Keys:** `migrations/full_database_schema.sql` has `0` `FOREIGN KEY` constraints; orphan IDs (e.g., `party`, `book` stored as `varchar` in `acc_transaction`) are unguarded.
  7. **No Debit/Credit Balance Enforcement:** `acc_transaction` is a single-row log (`type` + `amount`), allowing one-sided entries without balancing contra/offset lines.
  8. **Float Arithmetic & Rounding:** `parseFloat` / `Number()` used in JS (`transactionService.js:73`, `reportRoutes.js:449`) without `Decimal`/integer-paise math.
  9. **Voucher Number Race Condition Risk:** `commonRoutes.js:88,123` and `inwardRoutes.js:394` update `dai_incrementid` without `FOR UPDATE` locks (unlike `outwardService.js:107`).
  10. **Hardcoded JWT Fallback Secret:** `authMiddleware.js:32` falls back to `"NitechDigitalServices"` if `JWT_SECRET` is unset.
- **Reusable As-Is vs Needs Rewrite:**
  - *Reusable:* `authMiddleware.js` + `permissionRegistry.js` (RBAC), `tenantHelper.js` (multi-tenant DB pools), `auditService.js` (`dai_activity_log`), `dai_party`, `dai_product` + `dai_inward`/`dai_outward` stock buckets, `ExcelJS`/`XLSX` export utilities.
  - *Needs Rewrite:* `acc_transaction` & `dai_book` (replace with normalized double-entry `vouchers` + `voucher_entries` + `ledgers`), `expensePaymentService.js`, `advancePaymentService.js`, `balanceBookRoutes.js`, `BankTransfer.jsx`.
- **Suggested Build Order:**
  1. Lock down security/integrity (remove hard deletes, fix `company=1` leaks, wrap services in `runInTransaction`).
  2. Build Double-Entry Core (`ledgers`, `vouchers`, `voucher_entries`, FY period lock, Voucher numbering with `FOR UPDATE`).
  3. Integrate Stock/Inward/Outward & Outstanding Installments to auto-post balanced vouchers + COGS.
  4. Build Contra, Journal, Credit/Debit Notes, Bank Reco, and GST/TDS tax engine.
  5. Build Trial Balance, P&L, Balance Sheet, Cash Flow, and Party/Stock valuation reconciliation reports.

---

## Step 1: Tech Snapshot
- **Stack:** Frontend: React 19 + Vite, Ant Design 6.3, TanStack Query 5.90, Zustand 5.0, SCSS. Backend: Node.js + Express 4.19 (`4-layer: routes -> validators -> services -> repositories`). DB: MySQL (`mysql` pool, multi-tenant meta + per-FY/tenant DBs via `AsyncLocalStorage`).
- **Scale:** ~72 backend route/helper files across ~18 domains, ~51 service files, ~7 repositories, ~70 DB tables, ~105 frontend pages.
- **Auth & Roles:** JWT (`jsonwebtoken`) + centralized RBAC in `authMiddleware.js` checking `config/permissionRegistry.js` against `roll.resource` (`dai_activity_log` audit trail).
- **API & Exports:** REST/JSON (+ SSE notifications). Excel: `xlsx`, `exceljs`, `xlsx-js-style`. PDF: `pdfkit` / HTML-to-PDF (`labelStickerPdf.js`).
- **Jobs & Backup:** Single cron (`jobs/holdCron.js` for expired stone holds). **No automated DB backup** job or queue worker (Bull/Redis) present.

---

## Step 2: Database Check
| Table | Key Columns (1-line summary) |
|---|---|
| `acc_group` / `acc_subgroup` | `id`, `name`, (`under`), `company`, `deleted`, `deleted_at`, `deleted_by` |
| `acc_transaction` | `id`, `book` (varchar), `currency`, `party` (varchar), `other_party`, `cheque`, `amount:decimal(25,?)`, `type`, `balance:decimal`, `date`, `under_group`, `under_subgroup`, `sale_id`, `purchase_id`, `cross_id`, `company`, `deleted` |
| `acc_advance` | `id`, `party`, `date`, `amount:decimal`, `use_amount:decimal`, `balance_amount:decimal`, `type`, `book`, `transaction_id`, `invoice`, `invoice_id`, `assign_date`, `cheque`, `company`, `deleted` |
| `dai_book` / `dai_balance` | `dai_book`: `id`, `book`, `currency`, `balance:decimal`, `company`, `deleted` / `dai_balance`: `id`, `currency`, `bank`, `cash:decimal`, `credit:decimal`, `company` |
| `dai_party` | `id`, `name`, `address`, `country`, `bank_name`, `account_number`, `swift_code`, `company`, `type`, `under_group`, `under_subgroup`, `deleted` |
| `dai_currencyrate` | `id`, `currency`, `USD:decimal`, `HKD:decimal`, `company`, `deleted` |
| `company_year` / `branch_year` | `id`, `year`, `db_name`, `fromDate`, `toDate`, `deleted` / `branch_id`, `year_id` (no lock flags) |
| `company_bank_details` / `dai_bank` | `company_id`, `bank_label`, `bank_name`, `ac_name`, `account_no`, `swift_code`, `is_primary`, `deleted` |
| `dai_inward` / `dai_inward_item` | `id`, `entryno`, `invoiceno`, `date`, `duedate`, `party`, `inward_type`, `final_amount:decimal`, `paid_amount:decimal`, `due_amount:decimal`, `less_percent/amount`, `shipping_charge`, `pcs`, `carat:decimal`, `deleted` |
| `dai_outward` / `dai_outward_item` | `id`, `entryno`, `invoiceno`, `date`, `duedate`, `party`, `type`, `final_amount:decimal`, `paid_amount:decimal`, `due_amount:decimal`, `status`, `bank`, `selected_banks`, `pcs`, `carat:decimal`, `deleted` |
| `dai_product` / `dai_product_value` | `sku`, `mfg_code`, `diamond_no`, `cost`, `price`, `amount`, `sell_price/amount`, `purchase_carat/price/amount`, `rap_price/amount`, `purchased/memo/sold/onhand_pcs/carat:decimal(18,?)`, `box_id`, `parcel_id`, `deleted` |
| `dai_history` / `dai_hold` | `product_id`, `sku`, `date`, `action`, `party`, `type`, `pcs`, `carat:decimal`, `invoice`, `price`, `amount`, `balance_pcs/carat`, `deleted` |
| `dai_company_transfer` (+`_item`) | `transfer_no`, `from_company_id`, `to_company_id`, `source_outward_id`, `target_inward_id`, `total_pcs/carat/amount:decimal`, `status`, `deleted` |
| `dai_incrementid` / `dai_activity_log` | `company`, `inward`, `outward`, `reference`, `invoice`, `memo_invoice`, `lab_invoice` / `action_type`, `module_name`, `record_id`, `old_value`, `new_value`, `changed_fields` |

- **Schema Checks:** Not double-entry (single-line `acc_transaction`). Amounts/carats use `DECIMAL` (0 `FLOAT`/`DOUBLE` cols in `full_database_schema.sql`). **0 Foreign Keys**, 74 indexes. Soft delete (`deleted`) exists on most tables, **but** code still executes hard `DELETE FROM` in `expensePaymentRepository.js` and `transactionStockService.js`. DB transactions (`helper.runInTransaction`) used inconsistently.

---

## Step 3: Feature Status Table
| Category & Feature | Status | Backend File / Route | Frontend Page / Component | Note |
|---|---|---|---|---|
| **A. Foundation** | | | | |
| Chart of Accounts & Groups | Partial | `accGroupRoutes.js`, `accSubgroupRoutes.js` | `AccGroup.jsx`, `AccSubgroup.jsx` | Only 2-level groups; no Ledger master or Dr/Cr nature |
| Customer/Supplier/Broker Ledgers | Partial | `PartyWiseTransaction.js` (`/partywisetransaction`) | `AccParty.jsx` | Party master exists; no Broker type/ledger separation |
| Opening Balance | Partial | `balanceBookRoutes.js` (`/my-balance-book`) | `MyBalance.jsx`, `BalanceBook.jsx` | Only book cash/bank balance; no party/FY opening balance |
| Financial Year | Partial | `portalRoutes.js`, `ensureCurrentFiscalYearService.js` | `FiscalYearAdmin.jsx` | FY DB routing exists; no period lock or carry-forward |
| Double-Entry Engine | Missing | — | — | `acc_transaction` is single-entry cash/party log |
| Voucher Numbering | Partial | `commonRoutes.js`, `outwardService.js`, `transactionStockService.js` | `InwardEntryForm.jsx`, `OutwardEntryForm.jsx` | `dai_incrementid` for stock/invoice only; none for vouchers |
| **B. Vouchers** | | | | |
| Payment / Receipt | Partial | `expensePaymentRoutes.js` (`/expanse-payment`), `reportRoutes.js` | `Expanse.jsx`, `OutstandingcalculationModal.jsx` | Single-line `acc_transaction` with `dr`/`cr`; no multi-line |
| Contra | Missing | — | `BankTransfer.jsx` | Frontend-only stub (`console.log`), hardcoded options |
| Journal / Credit Note / Debit Note | Missing | — | — | No backend routes or UI for JV, CN, or DN |
| Edit / Cancel / Approval | Partial | `expensePaymentService.js`, `advancePaymentService.js` | `Expanse.jsx`, `AdvancePayment.jsx` | Direct edit & hard delete; no cancel/reversal/approval |
| **C. Party** | | | | |
| Party Ledger | Partial | `Transaction.js` (`/transaction`), `reportRoutes.js` | `Transaction.jsx`, `AccPartyReport.jsx` | Running balance from `acc_transaction`; disconnected from sales |
| Bill-wise Outstanding | Done | `reportRoutes.js` (`/report/outstanding*`) | `OutStandingReport.jsx`, `OutstandingcalculationModal.jsx` | Tracks `final_amount`, `paid_amount`, `due_amount` & installments |
| Advance & Partial Payment | Partial | `advancePaymentRoutes.js` (`/advance-payment`) | `AdvancePayment.jsx`, `AdvanceTransaction.jsx` | Tracks `use_amount` & `balance_amount`; manual invoice link |
| Credit Limit & Ageing | Missing | — | — | `dai_party` has no `credit_limit`; no ageing buckets |
| Party Statement & Profitability | Partial | `reportRoutes.js` (`/report/sale-stock`) | `SaleStoneReport.jsx`, `AccPartyReport.jsx` | Basic reports exist; no true party profitability |
| **D. Diamond** | | | | |
| InMemo / OutMemo & Return | Done | `inwardRoutes.js`, `outwardRoutes.js`, `transactionStockService.js` | `InMemo.jsx`, `InMemoStock.jsx`, `OutMemoStock.jsx` | Full memo & return tracking via `dai_inward`/`dai_outward` |
| Memo-to-Sale / Consignment | Done | `transactionStockRoutes.js` (`/memo-to-sale`, `/memo-to-purchase`) | `InConsignment.jsx`, `ConsignEntry.jsx`, `OutMemoStock.jsx` | Converts memo to sale/purchase; no accounting voucher |
| Brokerage | Missing | — | — | No broker field, brokerage %, or payable ledger |
| Stone Cost, Profit & Carat Valuation | Partial | `productRoutes.js`, `reportRoutes.js` (`/report/sale-stock`) | `SaleStoneReport.jsx`, `OnHandStock.jsx` | `cost`, `purchase_price`, `sell_price` stored; no FIFO/WA valuation |
| Packet/Lot/Stone/Cert & 4C/Rap | Done | `productRoutes.js`, `labRoutes.js`, `rapnetRoutes.js` | `DiamondInventoryTable.jsx`, `RapNetPriceList.jsx` | Full 4C, GIA/IGI cache, RapNet price & discount % |
| Packet Merge / Split | Done | `productRoutes.js`, `boxParcelService.js` | `Box.jsx`, `Parcel.jsx`, `SingleToBox.jsx`, `SingleToParcel.jsx` | Box/Parcel split & merge supported |
| Stock-to-Ledger Sync | Missing | — | — | Inward/Outward do not post to `acc_transaction` |
| **E. Cash / Bank** | | | | |
| Cash Book / Bank Book | Partial | `balanceBookRoutes.js`, `Transaction.js` (`/transaction/books`) | `BalanceBook.jsx`, `MyBalance.jsx` | Lists `dai_book` & `acc_transaction`; balances not auto-synced |
| Bank Reco / Statement Import | Missing | — | — | No BRS, statement upload, or cleared date |
| Cheque / PDC | Partial | `acc_transaction.cheque`, `acc_advance.cheque` | `Expanse.jsx`, `AdvancePayment.jsx` | Free-text cheque string only; no PDC maturity/bounce |
| Expenses / Income & Cash Closing | Partial | `expensePaymentRoutes.js` (`/expanse-payment`) | `Expanse.jsx` | Basic expense/income entry; no daily cash closing |
| **F. GST / Reports** | | | | |
| GST / ITC / GSTR / E-Invoice / E-Way | Missing | — | — | No tax fields, HSN/SAC, GSTR, or NIC integration |
| Trial Balance / P&L / BS / Cash Flow / Day Book | Missing | — | — | None implemented |
| Sales/Purchase/Outstanding Reports | Partial | `reportRoutes.js` (`/report/group`, `/transaction`, `/sale-stock`) | `GroupReport.jsx`, `TransactionReport.jsx`, `OutStandingReport.jsx` | Operational reports exist; Excel export on frontend |
| **G. Security** | | | | |
| Audit Trail & Role Permissions | Done | `auditService.js`, `authMiddleware.js`, `rollRoutes.js` | `ActivityHistory.jsx`, `AdvancedRollPage.jsx` | Centralized RBAC + `dai_activity_log` pre/post snapshots |
| Approval / FY Lock / Reversal | Missing | — | — | No maker-checker, FY lock, or reversal vouchers |
| Excel / PDF Export | Partial | `exportInventoryService.js`, `labelA4Service.js` | `ExportExcelButton.jsx`, `reportExcelExport.js` | Excel works; PDF limited to labels/invoices |
| **H. Extras** | | | | |
| Multi-currency (USD/HKD, FX Gain/Loss) | Partial | `Currency_Rate.js` (`/currency-rate`) | `CurrancyRate.jsx`, `Live_Rate.jsx` | Rate master only; no FX revaluation or gain/loss |
| Job Work / TDS / TCS / SO / PO / Cost Centre / Interest / Fixed Assets | Missing | — | — | None implemented |
| Dashboard & Auto Backup | Partial | `dashboardRoutes.js`, `dashboardTrendsService.js` | `DashBoard.jsx` | Operational KPIs exist; **no auto backup** |

---

## Step 4: Integrity & Risk Check
- **Debit != Credit:** Yes — `acc_transaction` is single-row (`type` + `amount`); no double-entry validation exists (`expensePaymentService.js:74`).
- **Hard Deletes & Unlogged Edits:** Yes — `expensePaymentRepository.js:99` hard-deletes `acc_transaction`; `transactionStockService.js:2397-2399,2521-2524,2728-2731` hard-deletes `dai_product`, `dai_history`, `dai_outward`. `balanceBookRoutes.js:240` overwrites `dai_book.balance` directly.
- **Stored vs Calculated Balances:** High mismatch risk — `dai_book.balance` is stored and manually updated (`balanceBookRoutes.js:240,261`), while `acc_transaction` inserts (`expensePaymentService.js`, `reportRoutes.js:434`) never update `dai_book.balance`.
- **Race Conditions / Missing Transactions:** `expensePaymentService.js`, `advancePaymentService.js`, `balanceBookRoutes.js`, and `outwardService.js` lack `helper.runInTransaction`. `commonRoutes.js:88,123` and `inwardRoutes.js:394` increment `dai_incrementid` without `FOR UPDATE`, risking duplicate invoice/entry numbers under concurrency.
- **Rounding & Float Issues:** JS `parseFloat` / `Number()` used for money and running balances (`transactionService.js:73,102`, `advancePaymentService.js:65-67`, `reportRoutes.js:449`).
- **Stock vs Ledger Reconciliation:** Not reconciled — `inwardRoutes.js`, `outwardService.js`, and `transactionStockService.js` never post inventory/COGS/sales/purchase entries to `acc_transaction`.
- **Backend Permissions:** Enforced centrally in `authMiddleware.js` via `permissionRegistry.js`, though individual accounting routes only attach `authenticateToken`.
- **Security & Hardcoded Values:** `authMiddleware.js:32` has hardcoded fallback JWT secret `"NitechDigitalServices"`; `accGroupRoutes.js:13` & `accSubgroupRoutes.js:17` leak `company = 1` rows across tenants; `accGroupRoutes.js:23`, `accSubgroupRoutes.js:28`, `balanceBookRoutes.js:201`, `Currency_Rate.js:33` fallback `companyId || 1`.
