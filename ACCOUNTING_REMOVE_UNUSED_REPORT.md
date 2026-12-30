# Accounting Unused / Duplicate Tabs & Pages Report

**Scope:** Diamond Trading Accounting (`ShreeHK_FrontEnd/src/pages/accounting/` + `routes.config.jsx`)  
**Status:** Read-only audit report (no app code modified).

---

## 1. Keep — Highly Usable for Diamond Accounting

| Area | Screen / Tab | File / Route | Why Keep |
|---|---|---|---|
| **Masters** | Groups, Ledgers, Currency & Rates | `AccountingHome.jsx` (`groups`, `ledgers`, `currency`) | Core Chart of Accounts + multi-currency (`USD`/`HKD` FX) |
| **Vouchers** | Receipt (`F6`), Payment (`F5`), Contra (`F4`), Journal (`F7`), Sales (`F8`), Purchase (`F9`), Credit Note, Debit Note, Expense, Income, Brokerage, Voucher List | `AccountingHome.jsx` -> `DoubleEntryVoucherPanel.jsx` | Core double-entry, bill-by-bill (`AGST_REF`/`NEW_REF`), PDC, brokerage |
| **Books** | Day Book, Cash/Bank Book, Party Ledger, Group Summary | `AccountingHome.jsx` -> `AccountingReports` | Daily audit & party reconciliation |
| **Core Reports** | Dashboard, Trial Balance, Profit & Loss, Balance Sheet, Ageing, Cash Flow, Sales/Purchase/Outstanding | `AccountingHome.jsx` | Core financials & receivable/payable ageing |
| **Diamond Reports** | Stock Valuation (Packet & Carat-wise), Stone Profit, Broker Payable, Certificate Cost | `StockValuationPanel.jsx`, `DiamondReportsPanel.jsx` | Diamond-specific costing & broker payable |
| **Utilities** | Period Lock, Cash Closing, Cheque/PDC, Bank Reconciliation, Posting Settings & Logs, Backup | `AccountingHome.jsx`, `PhasePQPanel.jsx` | Period control, PDC/bank recon, DB backups |

---

## 2. Duplicate Routes & "Tabs Inside Tabs" (Simplify / Consolidate)

1. **Duplicate Accounting Shell (`Transaction.jsx` vs `AccountingHome.jsx`)**
   - `/accounting/account-transaction` (`Transaction.jsx`, lines 400–455) duplicates almost the entire `/accounting/gateway` sidebar (`TrialBalancePanel`, `ProfitLossPanel`, `BalanceSheetPanel`, `AgeingReportPanel`, `DoubleEntryVoucherPanel`, `PhasePQPanel`, `GstMasterPanel`, `PhaseNOReportsPanel`, `StockValuationPanel`, `DiamondReportsPanel`, `PostingSettingsAndLogsPanel`).
   - **Action:** Keep `/accounting/gateway` as the single Accounting hub; keep `/accounting/account-transaction` only as the legacy `Transaction Ledger` view (or redirect to Gateway).
2. **Legacy Grouping Routes vs Gateway Groups**
   - `/accounting/group` (`AccGroup.jsx`) and `/accounting/subgroup` (`AccSubgroup.jsx`) duplicate Gateway `Groups` (`AccountGroupsPanel`).
3. **Nested `<Tabs>` Inside Panels (Tabs-in-Tabs):**
   - `GstMasterPanel.jsx` (lines 152–162): 5 inner tabs (`GSTIN & HSN Master`, `GSTR-1`, `GSTR-3B`, `TDS/TCS & ITC 2B`, `E-Invoice / E-Way`) — duplicates Gateway sidebar items, and **`einvoice` is still visible here even though hidden in `hiddenFeatures.js`**.
   - `TdsItcPanel.jsx` (lines 118–196): 2 inner tabs (`TDS/TCS Master & Register`, `ITC Register & GSTR-2B`).
   - `PhasePQPanel.jsx` (lines 165–175): 4 inner tabs (`Cheques / PDC`, `Bank Reconciliation`, `Approvals`, `DB Backups`) — Gateway has 4 separate sidebar items that all open this same 4-tab view.
   - `PhaseNOReportsPanel.jsx` (lines 173–186): 4 inner tabs (`Party Profitability`, `Overdue Interest`, `Cash Flow`, `Sales / Purchase / Outstanding`) — Gateway already lists `Cash Flow` and `Sales/Purchase/Outstanding` separately.
   - `DiamondReportsPanel.jsx` (lines 139–152): 4 inner tabs (`Broker Payable`, `Certificate Cost`, `Lab-Grown vs Natural`, `Karigar / Job Work`) — **`karigar` is still visible here even though hidden in `hiddenFeatures.js`**.

---

## 3. Unused / Not Needed for HK Diamond Accounting (Remove / Hide)

| Item | Location | Reason to Remove / Hide |
|---|---|---|
| `consolidation`, `ratios_budget`, `fixed_assets`, `cost_centre`, `orders` | `AccountingHome.jsx`, `hiddenFeatures.js`, `PhaseR3Panel.jsx` | Already hidden; unused corporate/manufacturing modules |
| `karigar` (inner tab) | `DiamondReportsPanel.jsx` (line 149) | Hidden in Gateway, but still exposed as an inner tab |
| `einvoice` (inner tab) | `GstMasterPanel.jsx` (line 160) | Hidden in Gateway; India NIC E-Invoice not used in HK |
| `gst_hsn`, `gstr_1_3b`, `itc_2b`, `tds_tcs`, `tds_reg` | `AccountingHome.jsx`, `GstMasterPanel.jsx`, `TdsItcPanel.jsx` | Indian GST/TDS compliance — not applicable for HK-only companies (`SHREE`, `SKSM`) |
| `lab_natural` | `DiamondReportsPanel.jsx` (line 148) | Not needed if trading natural diamonds only |
| `overdue_interest` | `PhaseNOReportsPanel.jsx` (line 181) | Rarely used; `approval_enabled = 0` & `approvals` in `PhasePQPanel.jsx` also unused by default |
| `approvals` | `AccountingHome.jsx`, `PhasePQPanel.jsx` (line 171) | Maker-checker workflow (`approval_enabled = 0` by default) |
