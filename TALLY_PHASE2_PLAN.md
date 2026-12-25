# Tally UX Phase 2 — Design Audit & Implementation Plan

> **Scope:** Accounting files only (`src/pages/accounting/`, `routes/accounting/`, `services/accounting/`, `repositories/accounting/`, `validators/accounting/`, `migrations/phase_t2_*.sql`).  
> **Backward Compatibility:** All new columns nullable / default OFF (`0` / `NULL`). Zero change to existing voucher, stock-posting, or report behaviour when unused.

---

## 1. Voucher Alter (Reverse + Repost in One Transaction) — Effort: **M**
- **Design:** Keep immutable audit trail — `POST /accounting/vouchers/:id/alter` runs inside ONE `runInTransaction`:
  1. **Guards (reject 400/403):** Reject if `source_table IS NOT NULL` (stock-posted vouchers stay NON-editable), `status === 'REVERSED'`, `is_reversal === 1`, period locked (`assertNotLocked` on BOTH old voucher date and new date), or `einvoice` IRN active (`status === 'GENERATED'`). Allow `PENDING` approval vouchers only if not yet approved, or reverse & repost as `PENDING` if above threshold.
  2. **Reverse original:** Reuse `reverseVoucherInTx` (creates `REVERSAL` contra voucher, reverses `acc_voucher_allocation` rows, frees duplicate-invoice check).
  3. **Repost new:** Reuse `createVoucherInTx` with new payload + `alter_of_voucher_id = originalId`.
  4. **Voucher Numbering:** Issue a **new** `voucher_no` from `acc_voucher_counters` (preserves `UNIQUE(company, voucher_type, fy_id, voucher_no)` without breaking FY sequence or audit).
  5. **Impact on Reports & Subsystems:**
     - **TB / P&L / BS / Party Ledger / Ageing:** Original + Reversal net to `0`; only the new altered voucher affects balances.
     - **Day Book:** Shows Original (`REVERSED`), Reversal (`REVERSAL`), and Altered (`POSTED`) with `alter_of_voucher_id` badge (or optional "Hide Reversed" filter).
     - **GST / TDS / FX / Bill Allocations:** Reversed cleanly by step 2 and re-created fresh on the new voucher in step 3.
     - **Audit Trail:** `logAuditInTx` logs `VOUCHER_ALTER` with `{ old_voucher_id, reversal_id, new_voucher_id }`.
- **Files:** `voucherService.js`, `voucherRoutes.js`, `voucherRepository.js`, `DoubleEntryVoucherPanel.jsx`.
- **Migration:** `acc_voucher.alter_of_voucher_id INT NULL` + index (`information_schema` guard).
- **Tests:** Alter manual voucher nets old to 0; stock-posted voucher alter rejected (400); period-locked old or new date rejected; reversed/already-altered rejected; bill allocations & GST/TDS re-applied cleanly; view-only user rejected (403).

---

## 2. Duplicate Voucher (`Alt+2`) — Effort: **S**
- **Design:** **Frontend-only (0 backend/DB changes).** In `DoubleEntryVoucherPanel.jsx`, clicking `Duplicate` (or pressing `Alt+2` on a selected row in Voucher List) copies `voucher_type`, `narration`, `entries` (ledgers + Dr/Cr), `currency`/`fx_rate`, `gst_tax`, `tds_tcs` into the entry form state with `date = today` (so user gets a fresh `voucher_no` on save). Clears `reference_voucher_id` / `allocations` / `invoice_no` to prevent accidental duplicate-invoice or over-allocation.
- **Files:** `DoubleEntryVoucherPanel.jsx`, `TallyVoucherWorkspace.jsx` (`Alt+2` shortcut).
- **Tests:** Playwright check: `Alt+2` pre-fills entry mode, clears `invoice_no`, posts as a new voucher.

---

## 3. Explicit Bill References (`New Ref` / `Agst Ref` / `Advance` / `On Account`) & Due Date — Effort: **M**
- **Existing Schema:** `acc_voucher_allocation` (`id, company, payment_voucher_id, bill_voucher_id, amount, is_reversed, created_by, created_at, is_deleted`); `acc_ledgers.credit_days`; `billAllocationService.js` (`due_date` computed on the fly from `voucher.date + credit_days`).
- **New Columns (additive, nullable):**
  - `acc_voucher_allocation`: `ref_type ENUM('AGST_REF','NEW_REF','ADVANCE','ON_ACCOUNT') NULL DEFAULT 'AGST_REF'`, `bill_ref_no VARCHAR(64) NULL`, `due_date DATE NULL`.
  - `acc_voucher`: `due_date DATE NULL` (explicit due date override on Sale/Purchase bills; if NULL, existing `date + ledger.credit_days` rule stays unchanged).
- **Ageing Impact:** `billAllocationService.getAgeingReport` uses `COALESCE(v.due_date, DATE_ADD(v.date, INTERVAL ledger.credit_days DAY))`. Existing rows have `NULL` -> identical ageing buckets as today.
- **Files:** `billAllocationService.js`, `voucherService.js`, `DoubleEntryVoucherPanel.jsx`, `AgeingReportPanel.jsx`.
- **Tests:** `NEW_REF` saves custom `bill_ref_no` + `due_date`; `AGST_REF` adjusts against it; `ADVANCE`/`ON_ACCOUNT` tracked separately; Ageing uses explicit `due_date` when set and falls back to `credit_days` when NULL.

---

## 4. Inline Cheque / Bank Date Fields inside Receipt & Payment — Effort: **M**
- **Current Rule:** `chequeService.js` (`acc_cheque`: `cheque_no, bank_ledger_id, party_ledger_id, amount, cheque_date, type, status, voucher_id`) creates **no voucher** until `clearCheque` is called.
- **Design (Preserves Current Rule):**
  - In `DoubleEntryVoucherPanel.jsx` (Receipt / Payment), add optional collapsible **"Cheque / Bank Details"** fields (`cheque_no`, `cheque_date`, `is_pdc` checkbox, `bank_date` for recon).
  - **If `is_pdc` (Post-Dated / Un-cleared) is checked:** Frontend routes the submit to `POST /accounting/cheques` (`acc_cheque`, `status='PENDING'`, **no voucher created** until cleared in `PhasePQPanel.jsx`!).
  - **If `is_pdc` is unchecked (Immediate Cleared Receipt/Payment):** Posts the Receipt/Payment voucher as today AND (optionally inside same tx) inserts a `CLEARED` row in `acc_cheque` with `voucher_id` + optional `acc_bank_recon` cleared `bank_date`.
- **Files:** `DoubleEntryVoucherPanel.jsx`, `voucherService.js`, `chequeService.js`.
- **Migration:** `acc_cheque.bank_date DATE NULL` (optional).
- **Tests:** PDC checked creates `acc_cheque` with `voucher_id = NULL` (0 vouchers); immediate cleared creates voucher + linked `acc_cheque` (`CLEARED`).

---

## 5. Ledger Master: Bill-by-Bill Flag & Bank Details — Effort: **S**
- **New Columns on `acc_ledgers` (additive, nullable/default):**
  - `maintain_bill_by_bill TINYINT(1) NOT NULL DEFAULT 0` (UI only prompts bill allocation when enabled or on Sundry Debtors/Creditors; backend `billAllocationService` keeps working identically when 0).
  - `bank_name VARCHAR(120) NULL`, `bank_account_no VARCHAR(64) NULL`, `bank_ifsc VARCHAR(20) NULL`, `bank_branch VARCHAR(120) NULL`.
- **Files:** `accountGroupLedgerRepository.js`, `accountGroupLedgerService.js`, `accountGroupLedgerValidation.js`, `AccGroup.jsx`.
- **Tests:** Create/edit ledger without bank fields behaves identically; create/edit with bank details + `maintain_bill_by_bill=1` persists and displays.

---

## 6. Recommended Implementation Order & Risk Summary

| Order | Item | Effort | Risk to Existing Flows (Feature Unused) |
|---:|---|---|---|
| 1 | **#2 Duplicate (`Alt+2`)** | **S** | **NONE** (pure UI pre-fill) |
| 2 | **#5 Ledger Master Bill-by-Bill + Bank Details** | **S** | **NONE** (nullable columns, default `0`) |
| 3 | **#1 Voucher Alter (Reverse + Repost)** | **M** | **NONE** (new `/alter` endpoint; stock vouchers blocked) |
| 4 | **#3 Explicit Bill Refs (`New Ref`/`Agst Ref`/`Advance`) + Due Date** | **M** | **NONE** (`DEFAULT 'AGST_REF'`, `due_date NULL` fallback) |
| 5 | **#4 Inline Cheque / PDC in Receipt & Payment** | **M** | **NONE** (optional section; PDC path reuses `chequeService`) |
