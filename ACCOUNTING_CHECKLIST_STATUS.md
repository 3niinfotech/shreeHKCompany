# ShreeHK SmartDia — Accounting Master Checklist Status

> *Note: Input checklist truncated at `0.3 JWT secret has no`; Phase 0 (0.1–0.3) and Phases 1–8 below are verified against the codebase and `ACCOUNTING_AUDIT.md`.*

## Summary
- **DONE:** 6 | **PARTIAL:** 13 | **BACKEND-ONLY:** 0 | **FRONTEND-ONLY:** 1 | **BUGGY:** 6 | **MISSING:** 15 (Total: 41 points)
- **Overall Completeness:** ~28% (Strong diamond memo/stock & RBAC/audit base; core double-entry, statements, GST/TDS, and security hardening incomplete).

---

## Phase 0: Security & Integrity
| # | Point | Status | DB | Backend file | Frontend file | Perm | Note |
|---|---|---|---|---|---|---|---|
| 0.1 | `company=1 OR NULL` tenant leak removed (`acc_group`, `acc_subgroup`) | BUGGY | `acc_group`, `acc_subgroup` | `accGroupRoutes.js:13`, `accSubgroupRoutes.js:17` | — | Yes | Still queries `company = ? OR company = 1 OR company IS NULL` |
| 0.2 | No hardcoded `\|\| 1` tenant fallback anywhere | BUGGY | — | `accGroupRoutes.js:23`, `accSubgroupRoutes.js:28`, `balanceBookRoutes.js:201`, `Currency_Rate.js:33` | — | Yes | Still falls back `companyId \|\| 1` when company context missing |
| 0.3 | JWT secret has no hardcoded fallback | BUGGY | — | `authMiddleware.js:32` | — | N/A | Still falls back to `"NitechDigitalServices"` if `JWT_SECRET` unset |

## Phase 1: Foundation & Chart of Accounts
| # | Point | Status | DB | Backend file | Frontend file | Perm | Note |
|---|---|---|---|---|---|---|---|
| 1.1 | Chart of Accounts & Ledger Groups | PARTIAL | `acc_group`, `acc_subgroup` | `accGroupRoutes.js`, `accSubgroupRoutes.js` | `AccGroup.jsx`, `AccSubgroup.jsx` | Yes | 2-level groups only; no Ledger master or Dr/Cr nature |
| 1.2 | Customer / Supplier / Broker Ledgers | PARTIAL | `dai_party` | `PartyWiseTransaction.js` | `AccParty.jsx` | Yes | Customer/Supplier exist; no Broker type or ledger separation |
| 1.3 | Opening Balance (Book & Party/FY) | BUGGY | `dai_book` | `balanceBookRoutes.js:240` | `MyBalance.jsx`, `BalanceBook.jsx` | Yes | Manual book balance overwrite; no party/FY opening balance or tx |
| 1.4 | Financial Year & Period Lock | PARTIAL | `company_year`, `branch_year` | `portalRoutes.js`, `ensureCurrentFiscalYearService.js` | `FiscalYearAdmin.jsx` | Yes | FY DB routing works; no period lock or carry-forward |
| 1.5 | Double-Entry Engine (`Dr = Cr`) | MISSING | — | — | — | — | `acc_transaction` is single-row log; no `voucher_header`/`lines` |
| 1.6 | Voucher Numbering (Atomic) | BUGGY | `dai_incrementid` | `commonRoutes.js:88,123`, `inwardRoutes.js:394`, `outwardService.js:107` | `InwardEntryForm.jsx`, `OutwardEntryForm.jsx` | Yes | Stock/invoice only; `commonRoutes` & `inwardRoutes` lack `FOR UPDATE` |

## Phase 2: Vouchers
| # | Point | Status | DB | Backend file | Frontend file | Perm | Note |
|---|---|---|---|---|---|---|---|
| 2.1 | Payment / Receipt Voucher | BUGGY | `acc_transaction` | `expensePaymentService.js`, `expensePaymentRepository.js:99`, `reportRoutes.js:434` | `Expanse.jsx`, `OutstandingcalculationModal.jsx` | Yes | Single-line `dr`/`cr`; `expensePayment` lacks DB tx & hard-deletes |
| 2.2 | Contra (Bank/Cash Transfer) | FRONTEND-ONLY | — | — | `BankTransfer.jsx:8-21` | No | Hardcoded options + `console.log` stub; no backend route |
| 2.3 | Journal / Credit Note / Debit Note | MISSING | — | — | — | — | No DB tables, routes, or UI for JV, CN, or DN |
| 2.4 | Voucher Edit / Cancel / Approval | PARTIAL | `acc_transaction`, `acc_advance` | `expensePaymentService.js`, `advancePaymentService.js` | `Expanse.jsx`, `AdvancePayment.jsx` | Yes | Direct edit & delete only; no reversal or maker-checker approval |

## Phase 3: Party & Receivables/Payables
| # | Point | Status | DB | Backend file | Frontend file | Perm | Note |
|---|---|---|---|---|---|---|---|
| 3.1 | Party Ledger & Statement | PARTIAL | `acc_transaction` | `Transaction.js`, `transactionService.js:73` | `Transaction.jsx`, `AccPartyReport.jsx` | Yes | Running balance via `parseFloat`; disconnected from sales/purchases |
| 3.2 | Bill-wise Outstanding & Installments | DONE | `dai_inward`, `dai_outward`, `acc_transaction` | `reportRoutes.js:406-455` | `OutStandingReport.jsx`, `OutstandingcalculationModal.jsx` | Yes | Uses `runInTransaction` + `FOR UPDATE`; tracks due/paid/installments |
| 3.3 | Advance & Partial Payment | PARTIAL | `acc_advance` | `advancePaymentRoutes.js`, `advancePaymentService.js` | `AdvancePayment.jsx`, `AdvanceTransaction.jsx` | Yes | Tracks `use_amount`/`balance_amount`; missing `runInTransaction` |
| 3.4 | Credit Limit & Ageing Buckets | MISSING | — | — | — | — | `dai_party` lacks `credit_limit`; no 30/60/90+ ageing report |
| 3.5 | Party Profitability | PARTIAL | `dai_outward`, `dai_product` | `reportRoutes.js` (`/report/sale-stock`) | `SaleStoneReport.jsx` | Yes | Basic stone sale report; no net party profitability |

## Phase 4: Diamond Accounting Integration
| # | Point | Status | DB | Backend file | Frontend file | Perm | Note |
|---|---|---|---|---|---|---|---|
| 4.1 | InMemo / OutMemo & Returns | DONE | `dai_inward`, `dai_outward`, `dai_history` | `inwardRoutes.js`, `outwardRoutes.js`, `transactionStockService.js` | `InMemo.jsx`, `InMemoStock.jsx`, `OutMemoStock.jsx` | Yes | Full memo & return flow; `outwardService` lacks full tx wrapper |
| 4.2 | Memo-to-Sale / Consignment | DONE | `dai_inward`, `dai_outward`, `dai_product` | `transactionStockRoutes.js`, `transactionStockService.js` | `InConsignment.jsx`, `ConsignEntry.jsx`, `OutMemoStock.jsx` | Yes | Converts memo to sale/purchase; does not post accounting voucher |
| 4.3 | Brokerage / Commission | MISSING | — | — | — | — | No broker field, brokerage %, or payable ledger |
| 4.4 | Stone Cost, Profit & Carat Valuation | PARTIAL | `dai_product` | `productRoutes.js`, `reportRoutes.js` | `OnHandStock.jsx`, `SaleStoneReport.jsx` | Yes | `cost`/`purchase_price`/`sell_price` stored; no FIFO/WA valuation |
| 4.5 | Packet/Lot/Stone/Cert & 4C/Rap | DONE | `dai_product`, `dai_product_value`, `lab_certificate_cache` | `productRoutes.js`, `labRoutes.js`, `rapnetRoutes.js` | `DiamondInventoryTable.jsx`, `RapNetPriceList.jsx` | Yes | Full 4C, GIA/IGI cache, RapNet price & discount % |
| 4.6 | Packet Merge / Split | DONE | `dai_product`, `dai_history` | `productRoutes.js`, `boxParcelService.js` | `Box.jsx`, `Parcel.jsx`, `SingleToBox.jsx`, `SingleToParcel.jsx` | Yes | Box/Parcel split & merge supported |
| 4.7 | Stock-to-Ledger Auto Sync | MISSING | — | — | — | — | Inward/Outward/COGS never post to `acc_transaction` |

## Phase 5: Cash & Bank
| # | Point | Status | DB | Backend file | Frontend file | Perm | Note |
|---|---|---|---|---|---|---|---|
| 5.1 | Cash Book & Bank Book | PARTIAL | `dai_book`, `acc_transaction` | `balanceBookRoutes.js`, `Transaction.js` | `BalanceBook.jsx`, `MyBalance.jsx` | Yes | `dai_book.balance` not auto-updated by `acc_transaction` posts |
| 5.2 | Bank Reconciliation / Statement Import | MISSING | — | — | — | — | No BRS, statement upload, or cleared date tracking |
| 5.3 | Cheque / PDC Lifecycle | PARTIAL | `acc_transaction.cheque`, `acc_advance.cheque` | `expensePaymentService.js`, `advancePaymentService.js` | `Expanse.jsx`, `AdvancePayment.jsx` | Yes | Free-text cheque field only; no PDC maturity/bounce |
| 5.4 | Expenses / Income & Daily Cash Closing | PARTIAL | `acc_transaction` | `expensePaymentRoutes.js` | `Expanse.jsx` | Yes | Basic entry works; no daily cash closing/denomination |

## Phase 6: GST, Compliance & Financial Reports
| # | Point | Status | DB | Backend file | Frontend file | Perm | Note |
|---|---|---|---|---|---|---|---|
| 6.1 | GST / ITC / GSTR-1,2B,3B | MISSING | — | — | — | — | No tax columns, HSN/SAC, or GSTR reports |
| 6.2 | E-Invoice & E-Way Bill | MISSING | — | — | — | — | No IRN/QR or NIC integration |
| 6.3 | Trial Balance / P&L / Balance Sheet | MISSING | — | — | — | — | Core financial statements not implemented |
| 6.4 | Cash Flow & Day Book | MISSING | — | — | — | — | Not implemented |
| 6.5 | Sales / Purchase / Outstanding Reports | PARTIAL | `dai_inward`, `dai_outward`, `acc_transaction` | `reportRoutes.js`, `reportService.js` | `GroupReport.jsx`, `TransactionReport.jsx`, `OutStandingReport.jsx` | Yes | Operational reports exist with frontend Excel export |

## Phase 7: Security, Audit & Exports
| # | Point | Status | DB | Backend file | Frontend file | Perm | Note |
|---|---|---|---|---|---|---|---|
| 7.1 | Audit Trail & Role Permissions | DONE | `dai_activity_log`, `roll`, `resource` | `auditService.js`, `authMiddleware.js`, `rollRoutes.js` | `ActivityHistory.jsx`, `AdvancedRollPage.jsx` | Yes | Centralized RBAC + pre/post audit snapshots |
| 7.2 | Approval Workflow & Reversal Entries | MISSING | — | — | — | — | No maker-checker or reversal voucher mechanism |
| 7.3 | Excel / PDF Export | PARTIAL | — | `exportInventoryService.js`, `labelA4Service.js` | `ExportExcelButton.jsx`, `reportExcelExport.js` | Yes | Excel works; PDF limited to labels/invoices |

## Phase 8: Extras
| # | Point | Status | DB | Backend file | Frontend file | Perm | Note |
|---|---|---|---|---|---|---|---|
| 8.1 | Multi-Currency & FX Gain/Loss | PARTIAL | `dai_currencyrate` | `Currency_Rate.js` | `CurrancyRate.jsx`, `Live_Rate.jsx` | Yes | Static rate master only; no FX revaluation or gain/loss |
| 8.2 | Job Work / Karigar & Fixed Assets | MISSING | — | — | — | — | Not implemented |
| 8.3 | TDS / TCS, Cost Centre, SO / PO, Interest | MISSING | — | — | — | — | Not implemented |
| 8.4 | Dashboard & Automated DB Backup | PARTIAL | — | `dashboardRoutes.js`, `dashboardTrendsService.js` | `DashBoard.jsx` | Yes | Operational KPIs exist; **no auto backup** |

---

## (a) Reusable As-Is
- `authMiddleware.js` + `permissionRegistry.js` + `rollRoutes.js` (RBAC), `tenantHelper.js` (multi-tenant DB pools), `auditService.js` (`dai_activity_log`), `OutStandingReport` installment flow (`3.2`), Memo/Consignment & Packet Merge/Split (`4.1`, `4.2`, `4.5`, `4.6`), `ActivityHistory` (`7.1`).

## (b) Needs Rewrite
- `accGroupRoutes.js` / `accSubgroupRoutes.js` (`0.1`, `0.2`), `acc_transaction` & `dai_book` schema/services (`1.5`, `2.1`, `5.1`), `balanceBookRoutes.js` (`1.3`), `advancePaymentService.js` (add DB tx), `BankTransfer.jsx` (`2.2`), `transactionStockService.js` hard-delete paths.

## (c) Top 10 Next Tasks
1. Fix Phase 0 security bugs: remove `company = 1 OR NULL` leaks, `|| 1` fallbacks, and hardcoded JWT fallback secret.
2. Replace hard `DELETE FROM` in `expensePaymentRepository.js` & `transactionStockService.js` with soft-delete/reversal.
3. Wrap `expensePaymentService`, `advancePaymentService`, `balanceBookRoutes`, and `outwardService` in `helper.runInTransaction`.
4. Build normalized double-entry tables (`ledgers`, `vouchers`, `voucher_entries` with `SUM(Dr)=SUM(Cr)` enforcement).
5. Add `company_year` period lock + atomic `FOR UPDATE` voucher numbering across all modules.
6. Auto-post balanced vouchers + COGS on Inward Purchase, Outward Sale, Memo-to-Sale, and Installments.
7. Implement Contra (`BankTransfer.jsx` backend), Journal, Credit Note, and Debit Note vouchers.
8. Replace `dai_book.balance` manual edits with ledger-computed book balances + Bank Reconciliation.
9. Build Trial Balance, P&L, Balance Sheet, Cash Flow, and Day Book reports.
10. Add GST/HSN/Tax engine (CGST/SGST/IGST, ITC, GSTR) and automated DB backup cron.
