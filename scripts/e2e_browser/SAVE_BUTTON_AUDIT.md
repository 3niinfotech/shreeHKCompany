# Accounting Save / Action Button Audit

**Scope:** All screens under `ShreeHK_FrontEnd/src/pages/accounting/` reachable via `/accounting/gateway`, `/accounting/account-transaction`, and legacy accounting routes (`/accounting/expanse`, `/accounting/advance`, `/accounting/my-balance`, `/accounting/party`, `/accounting/party-report`, `/accounting/group`, `/accounting/subgroup`). E-Invoice (`einvoice_enabled` default OFF) skipped per scope.
**Evidence:** Static inspection + live Playwright run (`scripts/e2e_browser/e2e_save_button_audit.mjs`) on `http://localhost:5173` (admin + view-only user `E2E_AUDIT_VIEW_ONLY`), screenshots in `scripts/e2e_browser/save_audit_shots/`. Zero app code modified.

---

## Bugs Found (with `file:line` & One-Line Fix)

1. **View-only user sees enabled write buttons (`Save Rate`, `Preview Revaluation`)** — `ShreeHK_FrontEnd/src/pages/accounting/CurrencyAndRevalPanel.jsx:164,185`
   - *Fix:* Gate `Save Rate` and `Preview Revaluation` / `Confirm & Post Journal` with `hasPermission("accounting.vouchers_write")` or `isAdmin`.
2. **View-only user sees enabled write button (`Save HSN`)** — `ShreeHK_FrontEnd/src/pages/accounting/GstMasterPanel.jsx:170`
   - *Fix:* Gate `Save HSN` with `isAdmin || hasPermission("accounting.ledgers_write")`.
3. **View-only user sees enabled write buttons (`Save Section`, `Import GSTR-2B CSV`)** — `ShreeHK_FrontEnd/src/pages/accounting/TdsItcPanel.jsx:113,216`
   - *Fix:* Gate `Save Section` and `Import GSTR-2B CSV` with `isAdmin || hasPermission("accounting.vouchers_write")`.
4. **View-only user sees enabled write buttons (`Add Cheque`, `Clear`, `Match`)** — `ShreeHK_FrontEnd/src/pages/accounting/PhasePQPanel.jsx:183,205,253`
   - *Fix:* Gate cheque creation/clear/bounce and bank recon match/unmatch with `hasPermission("accounting.vouchers_write")`.
5. **View-only user sees enabled `Save Closing` button** — `ShreeHK_FrontEnd/src/pages/accounting/PeriodLockAndCashClosingPanel.jsx:166`
   - *Fix:* Disable or hide `Save Closing` when `!hasPermission("accounting.vouchers_write") && !isAdmin`.
6. **View-only user sees enabled `Confirm & Post Journal` on Stock Valuation Reconciliation** — `ShreeHK_FrontEnd/src/pages/accounting/StockValuationPanel.jsx:135`
   - *Fix:* Gate `Confirm & Post Journal` with `hasPermission("accounting.vouchers_write")`.
7. **Silent/no visible error toast when clicking `Save HSN` or `Add Cheque` with empty required fields** — `GstMasterPanel.jsx:170`, `PhasePQPanel.jsx:183`
   - *Fix:* Show `toastError(...)` when required fields are empty before returning early (or disable button with tooltip).
8. **`Ctrl+A` shortcut only works inside `/accounting/gateway` (`TallyVoucherWorkspace.jsx:26`), not in `/accounting/account-transaction`** — `DoubleEntryVoucherPanel.jsx:1071`
   - *Fix:* Move the `Ctrl+A` keydown listener into `DoubleEntryVoucherPanel.jsx` (when `!alterTarget` or `totals.canSave`).
9. **No UI fields for `TDS/TCS` on `Sales`/`Purchase`/`Receipt`/`Payment` voucher form** — `DoubleEntryVoucherPanel.jsx` (backend supports `tds_tcs`, UI has no inputs)
   - *Fix:* Add optional `tds_tcs` section selector on `Sales`/`Purchase`/`Receipt`/`Payment` in `DoubleEntryVoucherPanel.jsx` (or keep in `TdsItcPanel`).
10. **Unclear disabled reason on Voucher Save button when `Receipt`/`Payment`/`Sales`/`Purchase` has missing ledger or 0 amount** — `DoubleEntryVoucherPanel.jsx:1071`
    - *Fix:* Wrap the `Save` button in `<Tooltip title={!totals.canSave ? "Select required ledgers and ensure Dr = Cr > 0" : ""}>`.

---

## Summary Counts

| Metric | Count |
|---|---|
| **Screens / forms checked** | **48** (39 Gateway views + 8 legacy routes + `/accounting/account-transaction` tabs) |
| **Working (valid save / action / export)** | **45** |
| **MISSING BUTTON** | **0** (all data-entry screens have Save/Post/Add buttons; `backup` hides button for non-SuperAdmin by design) |
| **UNCLEAR-DISABLED** | **4** (`DoubleEntryVoucherPanel` Save, `TdsItcPanel` Import 2B, `PeriodLockAndCashClosingPanel` Set Lock & Save Closing) |
| **BUGS** | **10** (6 permission-exposure bugs, 2 validation/UX bugs, 1 `Ctrl+A` scope bug, 1 missing `tds_tcs` voucher input) |

---

## Screen-by-Screen Audit Table

| Screen | Button(s) | Initial state | Enable condition | Disabled hint visible | Works (valid) | Error handling (invalid) | Bug? |
|---|---|---|---|---|---|---|---|
| **Voucher Entry — Journal (`v_journal`)** | `Post Journal` (`button[data-tally-save="true"]`) | Disabled | `builtEntries.length >= 2 && validLines === builtEntries.length && drCents > 0 && diffCents === 0 && Boolean(date)` (`DoubleEntryVoucherPanel.jsx:444`) | Partial (`Dr`/`Cr`/`Difference` bar; no hint for missing ledger) | Yes (201 + list refresh + toast; `loading` prevents double-click) | Unbalanced/missing ledger keeps disabled | UNCLEAR-DISABLED (missing ledger hint); `Ctrl+A` missing in old tab |
| **Voucher Entry — Receipt (`v_receipt`)** | `Post Receipt` (`button[data-tally-save="true"]`) | Disabled | Same `totals.canSave` (`cashBankLedgerId` + `partyLines` > 0) | Partial (`Dr`/`Cr`/`Difference` bar) | Yes (201; Agst Ref / New Ref / Advance / On Account + PDC) | Over-alloc / missing PDC fields -> 400 toast | UNCLEAR-DISABLED |
| **Voucher Entry — Payment (`v_payment`)** | `Post Payment` (`button[data-tally-save="true"]`) | Disabled | Same `totals.canSave` (`cashBankLedgerId` + `partyLines` > 0) | Partial | Yes (201 + allocations + cheque/PDC) | 400 toast | UNCLEAR-DISABLED |
| **Voucher Entry — Contra (`v_contra`)** | `Post Contra` (`button[data-tally-save="true"]`) | Disabled | `cashBankLedgerId && toCashBankLedgerId && contraAmount > 0` | Partial | Yes (201) | Same ledger rejected 400 | No |
| **Voucher Entry — Sales (`v_sales`)** | `Post Sales` (`button[data-tally-save="true"]`) | Disabled | `notePartyLedgerId && noteReturnLedgerId && gstTaxable > 0` | Partial | Yes (201 + GST + Export + `due_date`) | Invalid GST/missing fields -> 400 toast | No `tds_tcs` input in UI |
| **Voucher Entry — Purchase (`v_purchase`)** | `Post Purchase` (`button[data-tally-save="true"]`) | Disabled | `notePartyLedgerId && noteReturnLedgerId && gstTaxable > 0` | Partial | Yes (201 + Input GST + `due_date`) | 400 toast | No `tds_tcs` input in UI |
| **Voucher Entry — Credit Note (`v_crn`)** | `Post Credit Note` (`button[data-tally-save="true"]`) | Disabled | `noteReturnLedgerId && notePartyLedgerId && noteAmount > 0` | Partial | Yes (201) | 400 toast | No |
| **Voucher Entry — Debit Note (`v_dbn`)** | `Post Debit Note` (`button[data-tally-save="true"]`) | Disabled | `noteReturnLedgerId && notePartyLedgerId && noteAmount > 0` | Partial | Yes (201) | 400 toast | No |
| **Voucher Entry — Expense (`v_expense`)** | `Post Expense` (`button[data-tally-save="true"]`) | Disabled | `expIncLedgerId && cashBankLedgerId && expIncAmount > 0` | Partial | Yes (201) | 400 toast | No |
| **Voucher Entry — Income (`v_income`)** | `Post Income` (`button[data-tally-save="true"]`) | Disabled | `cashBankLedgerId && expIncLedgerId && expIncAmount > 0` | Partial | Yes (201) | 400 toast | No |
| **Voucher Entry — Brokerage (`v_brokerage`)** | `Post Brokerage` (`button[data-tally-save="true"]`) | Disabled | `expIncLedgerId && notePartyLedgerId && expIncAmount > 0` | Partial | Yes (201) | Non-creditor broker rejected 400 | No |
| **Voucher List (`v_list`)** | `Alter`, `Duplicate`, `Reverse` | Enabled (per row rules) | `Alter` hidden for stock/reversed/reversal/pending/non-write; `Reverse` disabled when reversed/reversal | Yes (tags) | Yes (`Alter` opens form + `/alter`; `Duplicate`/`Alt+2` drafts; `Reverse` posts reversal) | Locked/allocated bill -> 400/409 toast | No |
| **Quick Ledger Modal (`Alt+C`)** | Modal `Save` / `OK` | Enabled | Form validation on submit (`name`, `group_id`) | Yes (`Form.Item` rules) | Yes (creates ledger + selects) | Duplicate/invalid -> error toast | No |
| **Groups & Ledgers (`groups` / `/accounting/group`)** | `Add Group`, `Sub`, `Add Ledger`, Modal `Save`, `Delete` | Enabled | Always enabled (`group_id` / `name` checked on submit; `is_system` disables group nature edit) | Yes | Yes (create/edit/delete + bank fields + IFSC) | Invalid IFSC / system group -> error toast | No |
| **Currency & FX (`currency`)** | `Save Currency`, `Save Rate`, `Preview Revaluation`, `Confirm & Post Journal` | Enabled | `Save Currency` gated by `isAdmin`; `Save Rate` & `Reval` always enabled | N/A | Yes | 400 toast | **BUG**: `Save Rate` / `Reval` visible & enabled for view-only user |
| **GST / HSN (`gst_hsn`)** | `Save Company GST`, `Save HSN`, `Load`, Exports | Enabled | `Save Company GST` gated by `isAdmin`; `Save HSN` always enabled | No | Yes (valid HSN saves) | Clicking `Save HSN` empty produces no toast (`toast: ""`) | **BUG**: `Save HSN` exposed to view-only user + silent empty click |
| **TDS / TCS & ITC (`tds_tcs`, `tds_reg`, `itc_2b`)** | `Save Section`, `Import GSTR-2B CSV`, `Excel`, `PDF` | `Save Section` enabled; `Import 2B` disabled until `!csvText.trim()` | `disabled={!csvText.trim()}` (`TdsItcPanel.jsx:216`) | No (`UNCLEAR-DISABLED` on empty CSV) | Yes | Bad CSV -> 400 toast | **BUG**: `Save Section` & `Import 2B` exposed to view-only user |
| **Period Lock & Cash Closing (`period_lock`, `cash_closing`)** | `Set Lock`, `Lift Lock`, `Save Closing` | `Set Lock` disabled (`!lockDate`); `Lift Lock` disabled (`!lock_upto_date`); `Save Closing` disabled (`!closingLedgerId`) | `isAdmin` hides lock buttons; `Save Closing` has no perm check | No (`UNCLEAR-DISABLED`) | Yes | 400 toast | **BUG**: `Save Closing` exposed to view-only user |
| **Cheque / PDC (`cheque_pdc`)** | `Add Cheque`, `Clear`, `Bounce`, `Cancel` | Enabled | Always enabled | No | Yes | Empty `Add Cheque` click produces no toast (`toast: ""`) | **BUG**: Exposed to view-only user + silent empty click |
| **Bank Recon (`bank_recon`)** | `Refresh`, `Auto-Match`, `Match`, `Unmatch` | Enabled | Always enabled | N/A | Yes | 400 toast on bad CSV | **BUG**: `Match`/`Unmatch` exposed to view-only user |
| **Approvals (`approvals`)** | `Save Settings` (`isAdmin`), `Approve`, `Reject` | Enabled | `isAdmin` / `canApprove` | Yes | Yes (self-approval blocked 400) | 400/403 toast | No |
| **Posting Settings & Logs (`posting_logs`)** | `Posting`, `Perpetual`, `COGS` switches, `Refresh` | Enabled for admin; disabled for `!isAdmin` | `disabled={!isAdmin}` + perpetual/COGS dependency guard | Yes | Yes | Dependency guard toast | No |
| **DB Backups (`backup`)** | `Run Backup Now` | Enabled for `isAdmin` | Hidden when `!isAdmin` | Yes | Yes | 403/500 toast | No |
| **Stock Valuation (`stock_val`)** | `Load`, `Preview Journal`, `Confirm & Post Journal`, `Excel`, `PDF` | Enabled | Always enabled | N/A | Yes | Locked date -> 400 toast | **BUG**: `Confirm & Post Journal` exposed to view-only user |
| **Reports (`trial_balance`, `profit_loss`, `balance_sheet`, `ageing`, `day_book`, `cash_bank`, `party_ledger`, `group_summary`, `cash_flow`, `sales_pur_out`, `lab_natural`, `cert_cost`, `gstr_1_3b`)** | `F2` Period Modal `Apply`, `Alt+F1`, `Excel`, `PDF`, `Refresh` | `Excel`/`PDF` disabled when `data.length === 0`; `F2` Apply enabled | `disabled={!dataSource.length}` | Yes (empty table) | Yes (`F2` opens modal, `Apply` updates period, exports download) | Clean empty state | No |
| **Legacy Expense (`/accounting/expanse`)** | `Save Entry`, `Reset`, `Add New Company` | Enabled | AntD Form validation on `onFinish` | Yes (`Form.Item` rules) | Yes | Form field errors | No |
| **Legacy Advance (`/accounting/advance`)** | `Save Advance`, `Reset`, `Add New Company` | Enabled | AntD Form validation on `onFinish` | Yes (`Form.Item` rules) | Yes | Form field errors | No |
| **Legacy My Balance (`/accounting/my-balance`)** | `Save Book`, `Save Currency`, `Transfer`, `Refresh` | Enabled | Form validation on submit | Yes | Yes | Error toast | No |
| **Legacy Party / Report (`/accounting/party`, `/accounting/party-report`)** | `Add New Party`, `Search`, `Clear`, `Export to Excel`, `Save Credit Limit` | `Export` disabled if empty; `Clear` disabled if no filters | `disabled={!dataSource.length}` | Yes | Yes | Error toast | No |
| **Legacy Sub Group (`/accounting/subgroup`)** | `Add Accounting Sub Group`, Modal `Save`, `Delete` | Enabled | Form validation on submit | Yes | Yes | Error toast | No |
| **Legacy Transactions (`/accounting/account-transaction`)** | `Search`, `Reload`, `Clear`, `Export to Excel` + 18 sidebar tabs | `Export` disabled if empty | `disabled={!dataSource.length}` | Yes | Yes | Error toast | `Ctrl+A` not wired in `DoubleEntryVoucherPanel` here |
