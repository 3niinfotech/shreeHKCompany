# Tally Prime Parity Re-Audit (v2) — ShreeHK SmartDia Accounting

> **Mode:** READ-ONLY audit (no app code or real DB modified).  
> **Evidence:** Codebase inspection, `npm run test:accounting` (62/62 PASS), Playwright measurements (`scripts/e2e_browser/e2e_parity_v2_bench.mjs`), and screenshots in `scripts/e2e_browser/tally_shots_v2/`.

---

## 1. Counts per Area & per Class (68 Items)

| Area | Total | MATCH | PARTIAL | MISSING | DIFFERENT BY DESIGN | HIDDEN | UNVERIFIED |
|---|---:|---:|---:|---:|---:|---:|---:|
| **A. Gateway / Masters** | 12 | 7 | 3 | 2 | 0 | 0 | 0 |
| **B. Voucher Entry** | 25 | 20 | 2 | 1 | 1 | 1 | 0 |
| **C. Reports** | 15 | 10 | 0 | 3 | 1 | 1 | 0 |
| **D. GST / Tax** | 7 | 5 | 0 | 0 | 0 | 2 | 0 |
| **E. Control & Utilities** | 7 | 4 | 0 | 1 | 0 | 2 | 0 |
| **F. UX & Performance** | 2 | 1 | 1 | 0 | 0 | 0 | 0 |
| **TOTAL** | **68** | **47** | **6** | **7** | **2** | **6** | **0** |

## 2. Parity Percentage
- **Parity %** `= (MATCH + 0.5 × PARTIAL) / (Total - DIFFERENT BY DESIGN - HIDDEN - UNVERIFIED)`  
  `= (47 + 0.5 × 6) / (68 - 2 - 6 - 0) = 50.0 / 60 =` **83.3%**
- **Parity % (with UNVERIFIED counted as 0):** **83.3%** (`UNVERIFIED = 0`)

## 3. Comparison with Old Audit (53.3% -> 83.3%, +30.0 pp)
Since [TALLY_PARITY_AUDIT.md](file:///d:/Kishan_Ghodasara_Project/shreeHKCompany/TALLY_PARITY_AUDIT.md) (53.3%), the following gaps were closed:
- Live `Cur Bal` next to ledger lines, `Alt+C` inline Create Ledger modal, `F2` period modal + `Alt+F1` Detailed/Condensed across all reports, standalone `GroupSummaryPanel.jsx`.
- Voucher Alter (`POST /accounting/vouchers/:id/alter`), `Alt+2` Duplicate, Ledger `maintain_bill_by_bill` + bank details, Bill Refs (`NEW_REF`/`AGST_REF`/`ADVANCE`/`ON_ACCOUNT` + `due_date`), inline Cheque/`bank_date`/PDC in Receipt/Payment, TDS/TCS voucher UI, and P&L/BS informational Closing Stock row.

---

## 4. Full Item Table (68 Features)

| # | Area | Feature | Class | Evidence | Gap & Effort |
|---:|---|---|---|---|---|
| 1 | A | Gateway of Tally layout | MATCH | `AccountingHome.jsx` (6-section Sider + breadcrumb) | — |
| 2 | A | Company switch | PARTIAL | `AccountingHeaderButton.jsx` modal | Mouse click only; no `Alt+F3` shortcut (S) |
| 3 | A | Financial Year switch | MATCH | `AccountingHome.jsx`, `TrialBalancePanel.jsx` | — |
| 4 | A | `F2` Period selector | MATCH | `TallyPeriodToolbar.jsx`, `useTallyReportShortcuts.js` | — |
| 5 | A | `F3` / `Alt+F3` Company shortcut | MISSING | Grep `F3` = 0 hits | Add global `F3` listener in `AccountingHome.jsx` (S) |
| 6 | A | Predefined groups | PARTIAL | `accountGroupLedgerRepository.js` (12 groups) | Missing Reserves/Investments/Loans in seed (S) |
| 7 | A | Nested groups & cycle guard | MATCH | `accountGroupLedgerService.js` | — |
| 8 | A | Group behaves like sub-ledger | MISSING | Grep `sub-ledger` = 0 hits | Add flag on `acc_group` + TB collapse (M) |
| 9 | A | System group alter/delete lock | MATCH | `AccGroup.jsx:375`, `accountGroupLedgerService.js` | — |
| 10 | A | Ledger master fields | MATCH | `AccGroup.jsx`, `accountGroupLedgerRepository.js` (GSTIN, credit, bill-by-bill, bank) | — |
| 11 | A | `Alt+C` Create Ledger on the fly | MATCH | `DoubleEntryVoucherPanel.jsx:1304` | — |
| 12 | A | Voucher types & auto-numbering | PARTIAL | `voucherService.js` (11 types), `acc_voucher_counters` | No custom types / manual override / voucher class (M) |
| 13 | B | Contra (`F4`) | MATCH | `DoubleEntryVoucherPanel.jsx`, `TallyVoucherWorkspace.jsx` | — |
| 14 | B | Payment (`F5`) | MATCH | `DoubleEntryVoucherPanel.jsx`, `e2e_save_fixes_verify.mjs` | — |
| 15 | B | Receipt (`F6`) | MATCH | `DoubleEntryVoucherPanel.jsx`, `tally_phase2_round_b.test.js` | — |
| 16 | B | Journal (`F7`) | MATCH | `DoubleEntryVoucherPanel.jsx`, `tally_phase2_round_a.test.js` | — |
| 17 | B | Sales (`F8`) | MATCH | `DoubleEntryVoucherPanel.jsx`, `e2e_full_acceptance.mjs` | — |
| 18 | B | Purchase (`F9`) | MATCH | `DoubleEntryVoucherPanel.jsx`, `f1_stock_posting.test.js` | — |
| 19 | B | Credit Note | MATCH | `DoubleEntryVoucherPanel.jsx`, `voucherService.js` | — |
| 20 | B | Debit Note | MATCH | `DoubleEntryVoucherPanel.jsx`, `voucherService.js` | — |
| 21 | B | Dr/Cr & live difference bar | MATCH | `DoubleEntryVoucherPanel.jsx:1055` | — |
| 22 | B | Narration field | MATCH | `DoubleEntryVoucherPanel.jsx` | — |
| 23 | B | Live `Cur Bal` next to ledger | MATCH | `DoubleEntryVoucherPanel.jsx` (`/accounting/ledgers/balances`) | — |
| 24 | B | `Enter` next-field flow | PARTIAL | `TallyVoucherWorkspace.jsx` | Skips AntD Select dropdowns without mouse (M) |
| 25 | B | `Ctrl+A` save & `Esc` back/cancel | MATCH | `DoubleEntryVoucherPanel.jsx`, `e2e_save_fixes_verify.mjs` | — |
| 26 | B | `Alt+2` duplicate voucher | MATCH | `DoubleEntryVoucherPanel.jsx`, `e2e_t2a_alter_dup.mjs` | — |
| 27 | B | Voucher Alter | PARTIAL | `voucherService.alterVoucher`, `DoubleEntryVoucherPanel.jsx` | Reverse+repost vs Tally in-place edit (S) |
| 28 | B | Voucher Cancel / Reverse | MATCH | `voucherService.reverseVoucher` | — |
| 29 | B | Voucher hard-delete rule | DIFFERENT BY DESIGN | Immutable audit trail; reversal used instead | — |
| 30 | B | Bill allocation (4 ref types) | MATCH | `billAllocationService.js`, `DoubleEntryVoucherPanel.jsx` | — |
| 31 | B | Per-bill `due_date` | MATCH | `acc_voucher.due_date`, `tally_phase2_round_b.test.js` | — |
| 32 | B | Inline Cheque & `bank_date` | MATCH | `DoubleEntryVoucherPanel.jsx`, `voucherService.js` | — |
| 33 | B | Post-Dated Cheque (PDC) | MATCH | `voucherService.js`, `chequeService.js`, `e2e_t2b_refs_pdc.mjs` | — |
| 34 | B | Multi-currency & FX gain/loss | MATCH | `currencyService.js`, `CurrencyAndRevalPanel.jsx` | — |
| 35 | B | Inline GST & TDS/TCS | MATCH | `DoubleEntryVoucherPanel.jsx`, `e2e_save_fixes_verify.mjs` | — |
| 36 | B | Cost Centre allocation | HIDDEN | `hiddenFeatures.js` (`cost_centre`), `acc_cost_centres` | — |
| 37 | B | Optional / Memo / Reversing Journal | MISSING | Grep = 0 hits | Add `OPTIONAL` status & auto-reversing date (M) |
| 38 | C | Day Book | MATCH | `DayBookPanel.jsx`, `TallyPeriodToolbar.jsx` | — |
| 39 | C | Cash/Bank Book | MATCH | `CashBankBookPanel.jsx`, `TallyPeriodToolbar.jsx` | — |
| 40 | C | Ledger Vouchers drilldown | MATCH | `TrialBalancePanel.jsx`, `PartyLedgerPanel.jsx` | — |
| 41 | C | Group Summary | MATCH | `GroupSummaryPanel.jsx` | — |
| 42 | C | Trial Balance | MATCH | `TrialBalancePanel.jsx`, `tally_shots_v2/tb_10k.png` | — |
| 43 | C | Profit & Loss | MATCH | `ProfitLossPanel.jsx` | — |
| 44 | C | Balance Sheet | MATCH | `BalanceSheetPanel.jsx` | — |
| 45 | C | Closing stock info in P&L/BS | MATCH | `ProfitLossPanel.jsx`, `BalanceSheetPanel.jsx` | — |
| 46 | C | Outstanding & Ageing | MATCH | `AgeingReportPanel.jsx`, `billAllocationService.js` | — |
| 47 | C | Ratio Analysis | HIDDEN | `hiddenFeatures.js` (`ratios_budget`), `PhaseR3Panel.jsx` | — |
| 48 | C | Cash Flow | MATCH | `PhaseNOReportsPanel.jsx`, `TallyPeriodToolbar.jsx` | — |
| 49 | C | Funds Flow | MISSING | Grep `Funds Flow` = 0 hits | Working-capital movement report (M) |
| 50 | C | Stock Summary / Valuation | DIFFERENT BY DESIGN | `StockValuationPanel.jsx` on `dai_product` | — |
| 51 | C | Statistics report | MISSING | Grep `statistics` = 0 hits | Voucher/master counts summary (S) |
| 52 | C | `F12` config & Vertical/Horizontal | MISSING | Grep `F12` = 0 hits | Column visibility & vertical BS/P&L toggle (M) |
| 53 | D | GSTR-1 | MATCH | `GstMasterPanel.jsx`, `gstService.js` | — |
| 54 | D | GSTR-3B | MATCH | `GstMasterPanel.jsx`, `gstService.js` | — |
| 55 | D | GSTR-2A/2B Reconciliation | MATCH | `TdsItcPanel.jsx`, `tdsItcService.js` | — |
| 56 | D | HSN Summary | MATCH | `gstService.js` | — |
| 57 | D | E-Invoice (IRN/QR) | HIDDEN | `hiddenFeatures.js` (`einvoice`), `EinvoicePanel.jsx` | — |
| 58 | D | E-Way Bill | HIDDEN | `hiddenFeatures.js` (`einvoice`), `einvoiceService.js` | — |
| 59 | D | TDS/TCS Reports | MATCH | `TdsItcPanel.jsx`, `tdsItcService.js` | — |
| 60 | E | Period Lock | MATCH | `PeriodLockAndCashClosingPanel.jsx` | — |
| 61 | E | User Security & Approvals | MATCH | `accountingPermission.js`, `PhasePQPanel.jsx` | — |
| 62 | E | Automated DB Backup | MATCH | `dbBackupService.js`, `PhasePQPanel.jsx` | — |
| 63 | E | Bank Reconciliation | MATCH | `PhasePQPanel.jsx`, `bankReconService.js` | — |
| 64 | E | Cheque Printing | MISSING | Grep `cheque.*print` = 0 hits | PDF template for bank cheque leaf (S) |
| 65 | E | Budgets & Consolidation | HIDDEN | `hiddenFeatures.js` (`ratios_budget`, `consolidation`) | — |
| 66 | E | Overdue Interest | HIDDEN | `hiddenFeatures.js` (`overdue_interest`) | — |
| 67 | F | Keyboard-only voucher entry | PARTIAL | `e2e_parity_v2_bench.mjs` (`completedZeroClicks=false`) | AntD Select/DatePicker stops zero-click flow (M) |
| 68 | F | 10k-voucher TB browser speed | MATCH | `e2e_parity_v2_bench.mjs` (median **296 ms**) | — |

---

## 5. Top 15 Remaining Gaps (Ranked for Diamond Trading + GST)

| Rank | Gap | Effort | Files Affected | Touches Backend? |
|---:|---|---|---|---|
| 1 | Zero-mouse keyboard-only voucher entry (auto-open AntD Select, Enter-to-next-input) | M | `DoubleEntryVoucherPanel.jsx`, `TallyVoucherWorkspace.jsx` | No |
| 2 | Live NIC GSP / E-Invoice API integration (currently file-based JSON + manual IRN) | L | `einvoiceService.js`, `EinvoicePanel.jsx` | Yes |
| 3 | `F12` report configuration & Vertical/Horizontal P&L/BS toggle | M | `ProfitLossPanel.jsx`, `BalanceSheetPanel.jsx`, `TrialBalancePanel.jsx` | No |
| 4 | Direct Email dispatch (PDF statement/invoice to party) | M | `accountingReportRoutes.js`, `PartyLedgerPanel.jsx` | Yes |
| 5 | `F3` / `Alt+F3` keyboard company switch | S | `AccountingHome.jsx`, `AccountingHeaderButton.jsx` | No |
| 6 | Cheque leaf PDF printing | S | `chequeService.js`, `PhasePQPanel.jsx` | Yes |
| 7 | Optional / Reversing Journal vouchers | M | `voucherService.js`, `DoubleEntryVoucherPanel.jsx` | Yes |
| 8 | Custom voucher types & manual voucher numbering override | M | `voucherRepository.js`, `voucherService.js` | Yes |
| 9 | Predefined group seed completeness (Reserves, Investments, Loans) | S | `accountGroupLedgerRepository.js` | Yes |
| 10 | Group behaves like sub-ledger toggle | M | `acc_group`, `trialBalanceService.js`, `AccGroup.jsx` | Yes |
| 11 | Funds Flow report | M | `phaseNOReportsService.js`, `PhaseNOReportsPanel.jsx` | Yes |
| 12 | Statistics report (voucher & master counts) | S | `accountingReportRoutes.js`, `AccountingDashboardLanding.jsx` | Yes |
| 13 | Calculator (`Ctrl+N`) modal in voucher screen | S | `TallyVoucherWorkspace.jsx` | No |
| 14 | GSTR-2B direct portal JSON/API fetch (beyond CSV/JSON upload) | L | `tdsItcService.js`, `TdsItcPanel.jsx` | Yes |
| 15 | Automated bank statement feed (beyond CSV upload) | L | `bankReconService.js`, `PhasePQPanel.jsx` | Yes |

---

## 6. Keyboard-Only Voucher Entry Measurement (`e2e_parity_v2_bench.mjs`)
| Voucher | Key Presses | Mouse Clicks | Fields Filled | Completed w/ 0 Clicks? | Screenshot |
|---|---:|---:|---:|---|---|
| Receipt (`F6`) | 17 | 0 | 0 | **false** (AntD `<Select>`/`DatePicker` blocks pure Tab+ArrowDown) | `tally_shots_v2/kb_receipt.png` |
| GST Sales (`F8`) | 17 | 0 | 0 | **false** | `tally_shots_v2/kb_sales.png` |
| Journal (`F7`) | 17 | 0 | 0 | **false** | `tally_shots_v2/kb_journal.png` |

## 7. Browser Trial Balance Timing (10,000 Balanced Vouchers, TEST Company)
- **Vouchers seeded:** `10,000` (20,000 `acc_voucher_entry` rows)
- **5 Browser Load runs:** `257 ms`, `274 ms`, `296 ms`, `313 ms`, `353 ms`
- **Median of 5:** **296 ms** (`tally_shots_v2/tb_10k.png`)
