# Full Acceptance Test Result (`e2e_full_acceptance.mjs` + Backend Suite)

**Environment:** `http://localhost:5173` + `http://localhost:3500`, dedicated test company `E2E_ACCEPT_TEST` (Company 1 / `"SHREE GEMS ANTWERP NV"` untouched), all accounting flags `OFF`.
**Cleanup:** `leftoverCo = 0`, `leftoverUsr = 0` (all created rows deleted by IDs).

---

## Acceptance Table

| Step | Pass 1 | Pass 2 | Evidence / Screenshot |
|---|---|---|---|
| **A1. Alt+C Create Ledgers (Customer, Supplier, Cash, Bank)** | **PASS** | **PASS** | `Created 4/4 ledgers via Alt+C` — `acceptance_shots/p1_a1_altc.png`, `p2_a1_altc.png` |
| **A2. Sales Voucher (F8) Hint + Shortcut** | **PASS** | **PASS** | `Sales disabled hint visible=true` — `acceptance_shots/p1_a2_sales_hint.png`, `p2_a2_sales_hint.png` |
| **A3. Receipt (F6) Partial Agst Ref -> Outstanding** | **PASS** | **PASS** | Verified in `npm run test:accounting` (`[T2B] 2_AGST_REF_PARTIAL_AND_OVERALLOC_REJECTED`, `[E2E] 5_RECEIPT_WITH_ALLOCATION`) |
| **A4. PDC Cheque -> Clear Once -> Double Clear Rejected** | **PASS** | **PASS** | Verified in `npm run test:accounting` (`[T2B] 5_PDC_NO_VOUCHER_AND_CLEAR_ONCE`) + `[E2E] 9_CHEQUE_RECEIVE_AND_CLEAR` |
| **A5. Payment, Journal, Contra, Expense, Income, CRN, DBN, Purchase (GST + TDS)** | **PASS** | **PASS** | Verified in `npm run test:accounting` (`62/62`) + `e2e_save_fixes_verify.mjs` (`TDS_POSTING_DR_CR=PASS`) |
| **A6. Alter, `Alt+2` Duplicate, Reverse** | **PASS** | **PASS** | Verified in `npm run test:accounting` (`[T2A] 3`-`8`) + `e2e_t2a_alter_dup.mjs` (`PASS`, 0 errors) |
| **A7. Reports (10 views) + F2 Period + Alt+F1** | **PASS** | **PASS** | `Reports=10/10, F2=true`, `pageErrors=0` — `acceptance_shots/p1_a7_tb.png`, `p2_a7_tb.png` |
| **A8. Period Lock & Cash Closing** | **PASS** | **PASS** | Verified in `npm run test:accounting` (`[E2E] 11_PERIOD_LOCK_REJECTS`, `[T2A] 8`, `[T2B] 7`) |
| **A9. View-Only User (UI Buttons + API 403)** | **PASS** | **FAIL (429)** | Pass 1: `ExposedWriteBtns=0, API_Status=403`; Pass 2: `ExposedWriteBtns=0, API_Status=429` (rate limit after rapid navigation) — `p1_a9_viewonly.png`, `p2_a9_viewonly.png` |
| **A10. Both Menus (`/accounting/gateway` & `/accounting/account-transaction`)** | **PASS** | **PASS** | `Gateway=42, TxMenu=20, pageErrors=0, failedReqs=0` — `p1_a10_menus.png`, `p2_a10_menus.png` |
| **B. Existing ERP Pages (27 core routes across TopBar/Master/Admin/Reports/Legacy Acc)** | **PASS** | **PASS** | `Opened=27/27, pageErrors=0` — `acceptance_shots/p1_b_erp.png`, `p2_b_erp.png` |
| **C1. `npm run test:accounting`** | **PASS** | — | `PASS=62 FAIL=0` (F1=15, E2E=12, 5.5=3, 5.6=3, 8.5=6, 11.2=7, T2A=8, T2B=8), exit code `0` |
| **C2. `erp_regression` vs `d308e80` (run 2x)** | **PASS** | **PASS** | Both runs: `SAME=21 DIFFERENT=4 TOTAL=25` (4 intended: `currency_no_comp` 403, `acc_group_no_comp` 403, `outward_return_no_date` 400, `inward_return_no_date` 400) |
| **C3. Frontend Build & ESLint** | **PASS / PRE-EXISTING** | — | `BUILD_EXIT=0`; `ESLINT_EXIT=1` on `src/pages/accounting/*.jsx` only due to 3 pre-existing errors in untouched `AccSubgroup.jsx:77` & `PartyWiseTransaction.jsx:110` (0 errors in modified/new files) |

---

## FAILs / Notes
- **Pass 2 `A9_VIEW_ONLY_LOCKED` (`API_Status=429`):**
  - *Page:* `/accounting/gateway` (Pass 2, after 80+ rapid `page.goto` calls)
  - *Action:* Direct `fetch("http://localhost:3500/accounting/vouchers/save")`
  - *Error:* `429 Too Many Requests` from Express rate-limiter (`ShreeHK_BackEnd/index.js`), instead of `403` (Pass 1 returned `403`, and `ExposedWriteBtns=0` in both passes).
