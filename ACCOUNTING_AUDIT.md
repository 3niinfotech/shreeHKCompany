# ShreeHK SmartDia — Accounting Foundation & Reports Audit (Step 0)

## Current State (What Exists vs Broken)
- **Groups (`acc_group`, `acc_subgroup`):** `accGroupRoutes.js`, `accSubgroupRoutes.js`, `AccGroup.jsx`, `AccSubgroup.jsx`. Flat 2-level only; no `nature` (Asset/Liability/Income/Expense), no system-group protection, no tree. **Broken:** `company = 1 OR NULL` tenant leak (`accGroupRoutes.js:13`, `accSubgroupRoutes.js:17`) + `companyId || 1` fallback (`:23`, `:28`).
- **Ledger Master & Opening Balance:** No `acc_ledger` table. `dai_party` (`PartyWiseTransaction.js`, `AccParty.jsx`) and `dai_book` (`balanceBookRoutes.js:240`, `MyBalance.jsx`) store balances directly in columns; `balanceBookRoutes.js:201` & `Currency_Rate.js:33` have `companyId || 1` fallback.
- **Vouchers & `acc_transaction`:** Single-row log (`book`, `party`, `other_party`, `type`, `amount`, `balance`). No `voucher_header` / `voucher_entries` (`debit`/`credit`). `expensePaymentRepository.js:99` hard-deletes `acc_transaction`; `expensePaymentService.js`, `advancePaymentService.js`, `balanceBookRoutes.js` lack DB transactions.
- **JWT & Security:** `JWT_SECRET || "NitechDigitalServices"` in `authMiddleware.js:32` (Do-Not-Touch), `userRoutes.js:17`, `sessionRoutes.js:16`, `notificationRoutes.js:16`, `auditPreSnapshot.js:7`; hardcoded `"NitechDigitalServices"` in `commonRoutes.js:10`.
- **Voucher Numbering & Money:** `dai_incrementid` (`commonRoutes.js:88,123`, `inwardRoutes.js:394`) lacks `FOR UPDATE` (unlike `outwardService.js:107`). `transactionService.js:17,73,102` uses `parseFloat`; `advancePaymentService.js:65-67` & `reportRoutes.js:449` use `Number()`.
- **Reports:** Operational reports exist (`reportRoutes.js`, `GroupReport.jsx`, `OutStandingReport.jsx`, `Transaction.jsx`, `AccPartyReport.jsx`). No Trial Balance, P&L, or Balance Sheet.

## Phase Checklist Status
| ID | Item | Status | Proof / Gap |
|---|---|---|---|
| 0.1 | Remove `company = 1 OR NULL` leak | Done | Fixed in `accGroupRoutes.js:17`, `accSubgroupRoutes.js:19`; 0 NULL rows in DB |
| 0.2 | Remove `\|\| 1` company fallback | Done | Removed from `accGroupRoutes`, `accSubgroupRoutes`, `balanceBookRoutes`, `Currency_Rate` (returns 403 if missing) |
| 0.3 | Remove JWT secret fallback | Done | Shared `config/jwt.js` throws if `JWT_SECRET` missing; imported in all 6 files |
| 0.4 | Soft delete everywhere + filter | Done | `migrations/add_acc_transaction_soft_delete.sql` + `expensePaymentRepository.js` soft-delete & `is_deleted = 0` filter |
| 0.5 | `FOR UPDATE` voucher numbering | Done | Added `FOR UPDATE` inside `runInTransaction` in `commonRoutes.js` & `inwardRoutes.js` |
| 0.6 | DB transactions in accounting | Done | Wrapped `expensePaymentService.js`, `advancePaymentService.js`, `balanceBookRoutes.js` in `runInTransaction` |
| 0.7 | Decimal math (no `parseFloat`) | Done | `utils/moneyMath.js` (`BigInt` cents) used in `transactionService.js` |
| 1.1 | Account Groups tree + nature + seed | Done | `acc_group` (`parent_id`, `nature`, `is_system`) + 12 default groups seeded per company |
| 1.2 | Ledger -> Group + Group Master UI | Done | `acc_ledgers` + `AccGroup.jsx` Tree & Ledger Master with Group dropdown |
| 1.3 | Opening balance (Dr/Cr) per FY | Done | `acc_ledger_opening_balances` per `(company_id, year_id, ledger_id)` |
| 1.4 | Double-entry voucher (`Dr = Cr`) | Done | `acc_voucher` + `acc_voucher_entry`, `moneyMath` Dr=Cr check + Journal UI |
| 1.5 | Voucher numbering (type/FY/company) | Done | `acc_voucher_counters` with `FOR UPDATE` + `UNIQUE(company, voucher_type, fy_id, voucher_no)` |
| 1.6 | Computed ledger balance (no stored col) | Done | `GET /accounting/ledgers/balances` + `LedgerBalancesPanel.jsx` (opening + entries) |
| 1.7 | Legacy `acc_transaction` migration | Done | Closed - no migratable data (3 unmappable 0-amount rows; `migrateLegacyTransactions.js` kept dry-run only) |
| 2.1 | Receipt & Payment Vouchers (REC/PAY) | Done | `voucherService` (`Receipt`/`Payment`, `REC`/`PAY` counters, multi-line party) + `DoubleEntryVoucherPanel.jsx` |
| 2.2 | Contra Voucher (Cash <-> Bank) | Done | `voucherService` (`Contra` + `CON` counter, Cash/Bank group validation) + `DoubleEntryVoucherPanel.jsx` |
| 2.3 | Journal Voucher (JV) | Done | `voucherService` (`Journal` + `JRN` counter) + `DoubleEntryVoucherPanel.jsx` |
| 2.4 | Sales & Purchase Vouchers (Manual + GST) | Done | `voucherService` (`Sale`/`Purchase` + `SAL`/`PUR` counters + GST/TDS) + `DoubleEntryVoucherPanel.jsx` |
| 2.5 | Credit Note & Debit Note (CRN/DBN) | Done | `voucherService` (`Credit Note`/`Debit Note`, `CRN`/`DBN` counters, `reference_voucher_id`) + `DoubleEntryVoucherPanel.jsx` |
| 2.6 | Voucher Edit / Cancel / Reversal | Done | `voucherService.reverseVoucher` (`REVERSAL` contra entry, never hard-deleted) + Voucher List Reverse button |
| 7.1 | Trial Balance (group-wise + drill) | Done | `GET /accounting/reports/trial-balance*` + `TrialBalancePanel.jsx` (Excel/PDF + drill) |
| 7.2 | Profit & Loss (Income/Expense) | Done | `GET /accounting/reports/profit-loss*` + `ProfitLossPanel.jsx` (Gross & Net Profit) |
| 7.3 | Balance Sheet (Assets/Liabilities) | Done | `GET /accounting/reports/balance-sheet*` + `BalanceSheetPanel.jsx` (Assets vs Liab+Profit) |
| 3.1 | Stock-to-Ledger: Inward Purchase | Done | `stockPostingService.postInward` (SAVEPOINT, flag `accounting_posting_enabled` default OFF; debits `Stock-in-hand` when `accounting_perpetual_enabled=1`) |
| 3.2 | Stock-to-Ledger: Outward Sale | Done | `stockPostingService.postOutward` (SAVEPOINT, skips `import`/`export`/memo-converted) |
| 3.8 | Stock Cancel/Edit Reversal | Done | `reverseStockPosting` + edit reverse+repost (`uq_voucher_active_source`) |
| 4.1 | Party Ledger / Party Statement | Done | `voucherReportsService.getPartyLedgerReport` + `PartyLedgerPanel.jsx` + backend Excel/PDF |
| 4.2 | Bill-Wise Outstanding & Installments | Done | `OutStandingReport.jsx` + `billAllocationService.getOpenBills` (bill-wise due/paid/outstanding) |
| 4.3 | Advance & Partial Payment Adjustment | Done | `acc_voucher_allocation` + `billAllocationService` + Receipt/Payment bill allocation UI |
| 4.5 | Ageing Report (0-30/31-60/61-90/90+) | Done | `billAllocationService.getAgeingReport` + `AgeingReportPanel.jsx` + backend Excel/PDF |
| 6.4 | Expense & Income Vouchers (EXP/INC) | Done | `voucherService` (`Expense`/`Income` + `EXP`/`INC` counters) + `DoubleEntryVoucherPanel.jsx` |
| 6.5 | Daily Cash Closing | Done | `acc_cash_closing` + `periodLockAndClosingService` + `PeriodLockAndCashClosingPanel.jsx` |
| 10.1 | Period Lock (Admin + Audit + Posting Skip) | Done | `acc_period_lock` + `periodLockAndClosingService` + `voucherService` + `stockPostingService` |
| 10.2 | Accounting Role & Permission Enforcement | Done | `accountingPermission.js` + `permissionRegistry.js` (view/create/reverse/approve enforced on backend & UI) |
| 10.3 | Accounting Audit Trail | Done | `logAuditInTx` / `dai_activity_log` on vouchers, reversals, period locks, approvals, and cash closings |
| 10.4 | Reversal entries | Done | `voucherService.reverseVoucher` + `stockPostingService.reverseStockPosting` (reversal contra vouchers) |
| 6.1 | Cash Book & Bank Book | Done | `voucherReportsService.getCashBankBookReport` + `CashBankBookPanel.jsx` + backend Excel/PDF |
| 7.4 | Day Book | Done | `voucherReportsService.getDayBookReport` + `DayBookPanel.jsx` + backend Excel/PDF |
| 4.4 | Credit Limit & Credit Days | Done | `acc_ledgers.credit_limit/credit_days` + WARN/BLOCK check in `voucherService` |
| 4.6 | Party Profitability Report | Done | `phaseNOReportsService.getPartyProfitability` + `PhaseNOReportsPanel.jsx` |
| 4.7 | Interest on Overdue (Report Only) | Done | `phaseNOReportsService.getOverdueInterestReport` + `PhaseNOReportsPanel.jsx` |
| 7.5 | Cash Flow Report | Done | `phaseNOReportsService.getCashFlowReport` + `PhaseNOReportsPanel.jsx` |
| 7.6 | Sales / Purchase / Outstanding Reports | Done | `phaseNOReportsService.getRegisterReport` + `PhaseNOReportsPanel.jsx` |
| 7.8 | Backend Excel & PDF Exports | Done | `xlsx` + `pdfkit` endpoints for all accounting reports (incl. packet-cost-allocation, ratios, gstr2b/reconcile) |
| 9.1 | Currency Master, Rates & Multi-Currency Vouchers | Done | `acc_currency`, `acc_currency_rate`, `acc_voucher_entry` FX columns + `currencyService` |
| 9.2 | FX Gain/Loss on Bill Settlement | Done | `Exchange Gain/Loss` system ledger + auto FX entry in `billAllocationService` |
| 9.3 | Month-End FX Revaluation | Done | `currencyService.getRevaluationPreview`/`postRevaluation` + `CurrencyAndRevalPanel.jsx` |
| 5.1 | Brokerage Voucher & Payable Report | Done | `voucherService` (`Brokerage` + `BRK` counter) + `phaseMReportsService.getBrokerPayableReport` |
| 5.7 | Certificate Cost per Packet | Done | `acc_voucher_entry.packet_ref/cert_no` + `phaseMReportsService.getCertificateCostReport` |
| 6.2 | Bank Reconciliation (CSV & Match) | Done | `acc_bank_recon` + `bankReconService` + `PhasePQPanel.jsx` |
| 6.3 | Cheque / PDC Management | Done | `acc_cheque` + `chequeService` (clear/bounce/PDC) + `PhasePQPanel.jsx` |
| 2.7 | Approval Workflow (Maker-Checker) | Done | `acc_company_settings.approval_enabled/threshold` + `approveVoucher`/`rejectVoucher` |
| 10.5 | Auto DB Backup (Daily + Keep 7) | Done | `dbBackupService` + admin backup list/run in `PhasePQPanel.jsx` |
| 3.9 | Stock-in-Hand Valuation Report | Done | `stockValuationService.getStockValuationReport` + `StockValuationPanel.jsx` + Excel/PDF |
| 7.7 | Stock-to-Ledger Reconciliation & Journal | Done | `stockValuationService.getStockReconciliation` + `postStockValuationJournal` |
| 8.1 | GST Master, HSN & Place of Supply | Done | `acc_hsn_master` + company/party GSTIN & state + 6 GST system ledgers + `gstService` |
| 8.2 | Tax Lines on Sale/Purchase Vouchers | Done | `gst_tax` auto-split (CGST+SGST / IGST + Round-off) in `voucherService` |
| 8.3 | GSTR-1 & GSTR-3B Reports | Done | `gstService.getGstr1Report`/`getGstr3bReport` + Excel/PDF + warnings |
| 8.7 | Export Invoice (LUT/Zero-Rated & SB) | Done | `acc_voucher.is_export/export_type/shipping_bill_*` + zero-rated in GSTR-1/3B |
| 3.3 | Auto COGS on Sale (Flag-Gated) | Done | `accounting_cogs_enabled` + `accounting_perpetual_enabled` (default OFF, coupled) -> `COGS` Dr / `Stock-in-hand` Cr |
| 3.4 | Memo In/Out: register only, no accounting | Done | `inwardRoutes.js`, `outwardRoutes.js`, `transactionStockService.js` — memo register without accounting posting |
| 5.3 | Carat-Wise Stock Valuation Report | Done | `stockValuationService.getCaratWiseValuationReport` + Excel/PDF + `StockValuationPanel.jsx` |
| 5.4 | InMemo / OutMemo reconciliation | Done | `transactionStockService.js` + `InMemoStock.jsx` / `OutMemoStock.jsx` memo tracking & return/conversion reconciliation |
| 2.8 | Duplicate Invoice Check | Done | `acc_voucher.invoice_no` unique per `(company, voucher_type, fy_id, party)`; `SKIPPED`+log on stock posting |
| 3.5 | Memo-to-Sale / Memo-to-Purchase | Done | `outwardMemoToSale` & `inwardMemoToPurchase` hooked with packet guard (`acc_voucher_source_packet`) |
| 3.6 | Sale Return & Purchase Return Posting | Done | `postOutwardReturn` (CRN + COGS reversal) & `postInwardReturn` (DBN crediting original ledger), cumulative cap |
| 3.7 | Consignment Settlement Posting | Done | Consign-out posts nothing; settlement via memo-to-sale/purchase path |
| 8.4 | ITC Register & GSTR-2B Reconciliation | Done | `tdsItcService` ITC register + 2B CSV/JSON import, auto/manual match (read-only) |
| 8.6 | TDS / TCS Master, Deduction & Register | Done | `acc_tds_tcs_master` + voucher `tds_tcs` + register Excel/PDF + `TdsItcPanel.jsx` |
| 5.2 | Stone-Wise Cost & Profit Report | Done | `phaseJ3R1Service.getStoneWiseProfitReport` + Excel/PDF (flags missing cost) |
| 5.5 | Lab-Grown vs Natural Report | Done | `dai_product.stone_type` (`NATURAL`/`LAB_GROWN`/NULL) + `/product/bulk-stone-type` + `getLabVsNaturalReport` Excel/PDF & `DiamondReportsPanel.jsx` |
| 5.6 | Packet Merge/Split Cost Allocation | Done | `boxParcelService` (`allocateSplitCosts` on `/product/mixing/separate` + `SUM_OF_SINGLES` merge cost carry on `/product/box/add-stones` & `/unbox`) + `getPacketMergeSplitReport` Excel/PDF |
| 8.5 | E-Invoice / E-Way Bill (IRN/QR) | Done | `acc_einvoice` + `einvoiceService` (flag `einvoice_enabled` default OFF, NIC v1.1 JSON, manual IRN/Ack, E-Way Part-A JSON, cancel mark on reversal) + `EinvoicePanel.jsx` |
| 11.2 | Karigar / Job Work Accounting | Done (polished packets are created manually in stock, job receive can be linked) | `karigarService` + `KarigarJobWorkPanel` (`received_product_id` packet picker, carat mismatch warning, duplicate-link guard, unlinked receives list) |
| 11.1 | Cost Centre Master & Report Filter | Done | `acc_cost_centres` + `cost_centre_id` on `acc_voucher_entry` + TB/P&L filter |
| 11.3 | Sales / Purchase Order Register | Done | `acc_orders` CRUD register with optional voucher link (no auto-posting) |
| 11.7 | Accounting Dashboard | Done | `phaseJ3R1Service.getAccountingDashboard` reusing TB, stock valuation, recon & PDC |
| 11.4 | Fixed Assets & Monthly Depreciation | Done | `acc_fixed_assets` + SLM/WDV preview & single Journal confirm (`Depreciation Expense` / `Accumulated Depreciation`) |
| 11.5 | Budget vs Actual & Ratio Analysis | Done | `acc_budgets` + TB variance + 6 ratios (null + note if denominator 0) + Excel/PDF |
| 11.6 | Multi-Company Consolidation (Read-Only) | Done | `getRollCompanyIds` JWT-scoped TB & P&L consolidation (no eliminations) + Excel/PDF |
