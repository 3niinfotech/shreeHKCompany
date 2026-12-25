# ShreeHK SmartDia — Accounting Final Handover

## 1. What Is Built
- **Core Double-Entry Engine:** Chart of Accounts (`acc_group`, `acc_ledgers`, `acc_ledger_opening_balances`), 11 Voucher Types (`Journal`, `Payment`, `Receipt`, `Contra`, `Sales`, `Purchase`, `Credit Note`, `Debit Note`, `Expense`, `Income`, `Brokerage`), `moneyMath` DECIMAL/cents arithmetic, `FOR UPDATE` voucher numbering, reversal + **Voucher Alter** (`/alter`), **Duplicate (`Alt+2`)**, **Bill Refs** (`AGST_REF`, `NEW_REF`, `ADVANCE`, `ON_ACCOUNT`, `due_date`), **Cheque/PDC & Bank Date**.
- **Tally-Style UI (`/accounting/gateway` & `/accounting/account-transaction`):** Left sidebar Gateway, `F4`-`F9` voucher switching, `Alt+C` quick ledger, `Ctrl+A` save, `Esc` back/cancel, `F2` period modal, `Alt+F1` Detailed/Condensed toggle, live `Cur Bal`, Group Summary drill-down, P&L / Balance Sheet informational Closing Stock row (when perpetual is OFF).
- **Financial & Compliance Reports:** Trial Balance, Profit & Loss, Balance Sheet, Party Ledger, Day Book, Cash & Bank Book, Ageing, Cash Flow, Party Profitability, Overdue Interest, Stock Valuation & Carat-wise Valuation, Lab-grown vs Natural, Certificate Cost, Broker Payable, Packet Merge/Split Cost Check, GSTR-1 / GSTR-3B, ITC & GSTR-2B Reconciliation, TDS/TCS Master & Register (Excel + PDF exports).
- **Controls & Utilities:** Period Lock, Daily Cash Closing, Cheque/PDC Register, Bank Reconciliation (CSV auto-match + manual), Maker-Checker Approval Workflow, Multi-Currency & Month-End FX Revaluation, Stock Posting Settings & Logs, Automated `mysqldump` DB Backups.

## 2. What Is Hidden (`ShreeHK_FrontEnd/src/pages/accounting/hiddenFeatures.js`)
Hidden from the Gateway/Transaction menus by default (code, routes, tables, and tests remain intact; restore by removing the key from `hiddenFeatures`):
- `consolidation`, `ratios_budget`, `fixed_assets`, `cost_centre`, `orders`, `karigar`, `einvoice`, `overdue_interest`, `credit_limit_ui`.

## 3. Waiting for Client / CA Input Before Go-Live
1. **7 Zero-Cost Packets in Company 1:** Fill `cost`/`purchase_price` in `dai_product` before enabling COGS.
2. **CA-Verified Masters:** Populate `acc_hsn_master` + Company/Party 15-char GSTIN & state, `acc_tds_tcs_master` sections/rates, and `acc_fixed_assets` SLM/WDV rates (none hardcoded).
3. **Production Ops:** Configure `JWT_SECRET`, DB backup destination env var & daily schedule, and run all 27 idempotent migrations in `PRODUCTION_CHECKLIST.md` order.
4. **Optional Modules:** Confirm client workflow before unhiding `karigar` (polished packets are created manually in stock and linked via `received_product_id`) or `einvoice` (file-based NIC v1.1 JSON + manual IRN).

## 4. How to Turn Each Flag ON Safely (All Default `0` / `OFF`)
| Flag (`acc_company_settings`) | Default | Safe Enablement Sequence |
|---|---|---|
| `accounting_posting_enabled` | `0` (OFF) | Ensure party ledgers exist; turn ON to auto-post Inward/Outward/Memo-conversion/Return stock movements. |
| `accounting_perpetual_enabled` | `0` (OFF) | **Only at start of a period:** post Opening Stock via Stock Valuation Journal first, then turn ON. |
| `accounting_cogs_enabled` | `0` (OFF) | Requires `accounting_perpetual_enabled = 1` and valid packet costs; turn ON after perpetual. |
| `approval_enabled` | `0` (OFF) | Set `approval_threshold` and assign `accounting.vouchers_approve` to checker role before turning ON. |
| `credit_limit_mode` | `'WARN'` | Switch to `'BLOCK'` only after party `credit_limit` values are verified. |
| `box_cost_mode` | `'NONE'` | Requires `accounting_perpetual_enabled = 1`; set `'SUM_OF_SINGLES'` for box/parcel cost carry. |
| `einvoice_enabled` | `0` (OFF) | Enable after verifying Seller GSTIN, State, and HSN master. |
| `karigar_posting_enabled` | `0` (OFF) | Requires `accounting_posting_enabled = 1` & `accounting_perpetual_enabled = 1`; unhide `karigar` if used. |
