# Tally Prime Parity Audit — ShreeHK SmartDia Accounting

> **Scope:** Accounting frontend (`ShreeHK_FrontEnd/src/pages/accounting/`) & backend (`routes/accounting/`, `services/accounting/`, `repositories/accounting/`, `migrations/acc_*`). Non-accounting ERP ignored except where it interfaces with accounting (`dai_product`).  
> **Mode:** READ-ONLY audit (no app code or real DB modified). Screenshots saved to `scripts/e2e_browser/tally_shots/`.

---

## 1. Summary by Area

| Area | Items | MATCH | PARTIAL | MISSING | DIFFERENT BY DESIGN |
|---|---:|---:|---:|---:|---:|
| **A. Structure & Masters** | 5 | 0 | 4 | 0 | 1 |
| **B. Voucher Entry** | 5 | 1 | 4 | 0 | 0 |
| **C. Reports** | 4 | 0 | 4 | 0 | 0 |
| **D. Control & Utilities** | 1 | 0 | 1 | 0 | 0 |
| **E. UX Feel** | 1 | 0 | 1 | 0 | 0 |
| **TOTAL** | **16** | **1** | **14** | **0** | **1** |

- **Overall Parity Percentage** *(over 15 applicable items, excluding 1 `DIFFERENT BY DESIGN`)*:  
  `(1 + 0.5 × 14) / 15 = 8.0 / 15 = 53.3%`

---

## 2. Detailed Item-by-Item Comparison

| # | Area / Feature | Tally Prime Behaviour | ShreeHK Status | Evidence | Gap & Effort |
|---:|---|---|---|---|---|
| **1** | **Gateway Layout, Header, F2 Period, Company Switch** | Gateway of Tally menu; company + FY header; `F2` period change; `Alt+F3` company switch. | **PARTIAL** | `AccountingHome.jsx` (Sider + breadcrumb + Company/FY tags, `tally_shots/gateway.png`), `AccountingHeaderButton.jsx` (company selector modal). | Missing global `F2` period modal & `Alt+F3` keyboard company switch. **Effort: S** |
| **2** | **Chart of Accounts (Groups)** | 28 predefined groups, infinite nesting, primary nature, group-as-subledger, system group alter/delete lock. | **PARTIAL** | `accountGroupLedgerRepository.js` (12 seeded groups), `accountGroupLedgerService.js` (tree + cycle guard + system delete block), `AccGroup.jsx` (`tally_shots/groups.png`, 13 tree nodes observed). | Missing Reserves/Loans/Investments/Fixed Assets in default 12-group seed & "group behaves like sub-ledger" toggle. **Effort: S** |
| **3** | **Ledger Master** | Group, opening Dr/Cr, bill-by-bill flag, credit limit/days, GSTIN/state, bank details, cost-centre & inventory flags. | **PARTIAL** | `AccGroup.jsx` (`credit_limit`, `credit_days`, `gstin`, `state_code`), `acc_ledger_opening_balances` (`tally_shots/ledgers.png`, 10 rows observed). | Missing bill-by-bill toggle, per-ledger bank details (IFSC/Ac No), cost-centre/inventory applicability flags. **Effort: M** |
| **4** | **Voucher Types & Numbering** | Contra, Payment, Receipt, Journal, Sales, Purchase, CRN, DBN, Memo, Reversing Journal, custom types, auto/manual numbering, prefix, FY restart, voucher class. | **PARTIAL** | `voucherService.js` (`Contra`, `Payment`, `Receipt`, `Journal`, `Sale`, `Purchase`, `Credit Note`, `Debit Note`, `Expense`, `Income`, `Brokerage`), `acc_voucher_counters` (per type/FY/company). | Missing Memo/Reversing Journal/custom voucher types, manual numbering override UI, voucher class templates. **Effort: M** |
| **5** | **Stock Items, Units, Godowns** | Stock Items, Units of Measure, Godowns inside accounting. | **DIFFERENT BY DESIGN** | Diamond ERP uses `dai_product` (packets/carats/stone_type) + `stockPostingService.js` + `stockValuationService.js`. | Intentional: diamond packet inventory lives in `dai_product`, integrated via posting & valuation. **Effort: N/A** |
| **6** | **Single-Screen Voucher Entry & Shortcuts** | Single screen, Dr/Cr toggle, narration, `F4–F9`, `Alt+C` create ledger, `Ctrl+A` save, `Esc`, `Enter` flow, `Ctrl+N` calculator, live `Cur Bal`. | **PARTIAL** | `TallyVoucherWorkspace.jsx` (`F4–F9`, `Ctrl+A`, `Esc`, `Enter` next-field), `DoubleEntryVoucherPanel.jsx` (`tally_shots/v_receipt.png`, `v_journal.png`, `v_sales.png`). | Missing `Alt+C` inline ledger creation, `Ctrl+N` calculator, live `Cur Bal` next to selected ledger. **Effort: M** |
| **7** | **Bill Allocation** | `New Ref`, `Agst Ref`, `Advance`, `On Account`, bill due dates & credit days. | **PARTIAL** | `billAllocationService.js` (`getOpenBills`, `acc_voucher_allocation` with `Agst Ref` & unallocated `On Account`), `DoubleEntryVoucherPanel.jsx`. | Missing explicit `New Ref` / `Advance` reference types & editable per-bill due-date field. **Effort: M** |
| **8** | **Multi-Currency Voucher & FX** | Foreign currency voucher, rate per voucher, auto FX gain/loss, month-end reval. | **MATCH** | `currencyService.js`, `billAllocationService.js` (`Exchange Gain/Loss` auto-posting), `CurrencyAndRevalPanel.jsx`, `acc_currency` (6 rows). | None (matches core multi-currency needs). **Effort: —** |
| **9** | **Cost Centre, GST, TDS/TCS, Cheque Inline** | Cost centre, GST, TDS/TCS & bank/cheque details entered inline inside voucher. | **PARTIAL** | `DoubleEntryVoucherPanel.jsx` (inline GST & TDS/TCS, `cost_centre_id` in backend), `PhasePQPanel.jsx` (Cheque/PDC). | Cheque/bank-date details are in separate `PhasePQPanel.jsx` instead of inline inside Receipt/Payment; Cost Centre UI hidden. **Effort: M** |
| **10** | **Alter/Delete/Cancel/Optional/PDC/Search/Audit** | In-place Alter (`Enter`), Cancel (`Alt+X`), Delete (`Alt+D`), Optional, Post-dated, Duplicate (`Alt+2`), Audit/Edit Log. | **PARTIAL** | `voucherService.reverseVoucher` (`REVERSAL` contra entry), `dai_activity_log` audit, Voucher List search (`DoubleEntryVoucherPanel.jsx`). | Missing in-place voucher Alter, `Alt+2` Duplicate voucher, Optional/Post-dated voucher status. **Effort: M** |
| **11** | **Core Books & Financial Statements** | Day Book, Cash/Bank, Ledger, Group Summary, TB, P&L, BS; drill-down at every level, `Alt+F1`, `Ctrl+B`, opening/closing, horizontal/vertical. | **PARTIAL** | `TrialBalancePanel.jsx`, `ProfitLossPanel.jsx`, `BalanceSheetPanel.jsx`, `DayBookPanel.jsx`, `CashBankBookPanel.jsx`, `PartyLedgerPanel.jsx`, `TallyReportShell.jsx` (`Enter` drill-down, `tally_shots/trial_balance.png`, `profit_loss.png`, `balance_sheet.png`). | Missing `Alt+F1` detailed/condensed toggle, `Ctrl+B` column config, standalone Group Summary, auto Closing Stock in P&L/BS when perpetual OFF. **Effort: M** |
| **12** | **Outstandings, Ageing, Interest, Ratios, Cash/Funds Flow** | Receivables/Payables, ageing, overdue interest, Ratio Analysis, Cash Flow, Funds Flow, Stock Summary, Statistics. | **PARTIAL** | `AgeingReportPanel.jsx` (`tally_shots/ageing.png`), `PhaseNOReportsPanel.jsx` (Cash Flow, Profitability, Overdue Interest), `StockValuationPanel.jsx`. | Missing Funds Flow, Statistics report, unified Bills Receivable/Payable split screen; Ratios hidden via `hiddenFeatures`. **Effort: M** |
| **13** | **Export, Print & Email** | Excel, PDF, Print Preview, Email directly from every report. | **PARTIAL** | Backend `xlsx` + `pdfkit` exports across all reports (`accountingReportRoutes.js`), `TallyReportShell.jsx` (`window.print()`). | Missing direct Email report dispatch (SMTP/attach PDF). **Effort: S** |
| **14** | **GST & TDS/TCS Reports** | GSTR-1, GSTR-3B, 2A/2B recon, HSN, E-Invoice, E-Way Bill, TDS/TCS registers & challans. | **PARTIAL** | `GstMasterPanel.jsx` (`tally_shots/gst_hsn.png`), `TdsItcPanel.jsx` (GSTR-1/3B/HSN, 2B CSV/JSON recon, TDS/TCS register). | Missing GSTR-2A live portal pull & TDS Challan (ITNS 281) tracking. E-Invoice hidden via `hiddenFeatures`. **Effort: L** |
| **15** | **Control & Utilities** | Period lock, RBAC, audit, backup/restore, data repair, bank recon, cheque/PDC, budget, consolidation, payroll. | **PARTIAL** | `PeriodLockAndCashClosingPanel.jsx` (`tally_shots/period_lock.png`), `accountingPermission.js`, `dbBackupService.js`, `PhasePQPanel.jsx` (Recon & PDC). | Missing cheque printing layout & DB verification/repair UI; Payroll is N/A for trading ERP. **Effort: M** |
| **16** | **UX Feel, Clicks & 10k TB Speed** | 100% keyboard-first, `Esc` back, minimal clicks/keystrokes, fast TB on 10k vouchers. | **PARTIAL** | `TallyVoucherWorkspace.jsx` (`F4–F9`, `Ctrl+A`, `Esc`, `Enter`), `TallyReportShell.jsx` (`Esc`), `trialBalanceService.js` (`TB_10K_MS: 6` ms). | AntD `<Select>` needs mouse/dropdown interaction; Receipt/Journal ~8–10 actions, Sales+GST ~12–15. 10k non-zero TB aggregation `UNVERIFIED` (see Section 5). **Effort: M** |

---

## 3. Top 15 Gaps Ranked by Impact (Diamond Trading + India GST)

| Rank | Gap | Effort | Files That Would Change |
|---:|---|---|---|
| 1 | **`Alt+C` On-the-Fly Ledger Creation** inside Voucher Entry | **M** | `DoubleEntryVoucherPanel.jsx`, `AccGroup.jsx` (modal reuse) |
| 2 | **Live `Cur Bal` Display** next to each selected ledger row | **S** | `DoubleEntryVoucherPanel.jsx`, `accountGroupLedgerRepository.js` |
| 3 | **In-Place Voucher Alter & `Alt+2` Duplicate** (for non-locked, non-reversed vouchers) | **M** | `voucherService.js`, `voucherRoutes.js`, `DoubleEntryVoucherPanel.jsx` |
| 4 | **Explicit `New Ref` / `Advance` & Bill Due Date** in Receipt/Payment allocation | **M** | `billAllocationService.js`, `DoubleEntryVoucherPanel.jsx` |
| 5 | **`Alt+F1` Detailed / Condensed Toggle** on Trial Balance, P&L & Balance Sheet | **S** | `TrialBalancePanel.jsx`, `ProfitLossPanel.jsx`, `BalanceSheetPanel.jsx` |
| 6 | **Inline Cheque / Bank Date Fields** inside Receipt & Payment vouchers | **M** | `DoubleEntryVoucherPanel.jsx`, `voucherService.js`, `chequeService.js` |
| 7 | **Bill-by-Bill Toggle & Bank Details** on Ledger Master | **M** | `AccGroup.jsx`, `accountGroupLedgerService.js`, `acc_ledgers` migration |
| 8 | **`F2` Global Period / Date-Range Shortcut** across Gateway & Reports | **S** | `AccountingHome.jsx`, `TallyReportShell.jsx` |
| 9 | **Closing Stock Auto-Link in P&L / BS** when perpetual inventory is OFF | **M** | `financialStatementsService.js`, `stockValuationService.js` |
| 10 | **Standalone Group Summary Report** (drillable per group) | **S** | `trialBalanceService.js`, `accountingReportRoutes.js`, new panel |
| 11 | **Keyboard-Fast Searchable Ledger Select** (single-keystroke type-ahead without extra clicks) | **M** | `DoubleEntryVoucherPanel.jsx` |
| 12 | **Direct Email Report (PDF/Excel attachment)** from `TallyReportShell` | **S** | `TallyReportShell.jsx`, backend mail helper |
| 13 | **Optional / Post-Dated / Reversing Journal** voucher flags | **M** | `voucherService.js`, `acc_voucher` migration, `DoubleEntryVoucherPanel.jsx` |
| 14 | **TDS Challan (ITNS 281) & Payment Linking** | **M** | `tdsItcService.js`, `TdsItcPanel.jsx` |
| 15 | **Cheque Printing Layout** from Payment / PDC screen | **M** | `PhasePQPanel.jsx`, `chequeService.js` |

---

## 4. Intentionally Different / Hidden Features (Not Counted as Missing)

- **Stock Items / Units / Godowns (`#5`):** Intentionally `DIFFERENT BY DESIGN` — diamond packets, carats, shapes, and memos live in `dai_product` / `dai_inward` / `dai_outward`.
- **Hidden via `hiddenFeatures.js` (per user approval, code intact in repo):**
  - `consolidation` (Multi-Company Consolidation — 11.6)
  - `ratios_budget` (Budgets & Ratio Analysis — 11.5)
  - `fixed_assets` (Fixed Assets & Depreciation — 11.4)
  - `cost_centre` (Cost Centre Master UI — 11.1)
  - `orders` (Sales/Purchase Order Register — 11.3)
  - `karigar` (Karigar Job Work UI — 11.2)
  - `einvoice` (E-Invoice / E-Way Bill UI — 8.5)
  - `phase-r3` (Legacy `Transaction.jsx` tab)
- **Payroll:** `N/A` for diamond trading ERP scope.

---

## 5. UNVERIFIED List

- **10k Voucher Non-Zero Trial Balance Aggregation Timing:** In the temporary `TEST_CO = 99988` benchmark, `tbService.getTrialBalance` completed in **`6 ms`**, but `TOTAL_DR` printed `0` because the benchmark's `fyId` (`company_year` row) did not match `TEST_CO` or `is_deleted` filter; therefore sub-second aggregation on **non-zero** 10k-voucher totals is **UNVERIFIED**.
- **Actual Keystroke/Click Counts:** Estimated from `DoubleEntryVoucherPanel.jsx` DOM (`~8–10` for Receipt/Journal, `~12–15` for Sales+GST); live timed form-submission keystroke logging was not executed.
