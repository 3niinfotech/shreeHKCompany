# Modified Non-Accounting Files Audit (HEAD `d308e80` -> Working Tree)

## Summary
- **Total Changed Files:** `109` (`38` modified tracked + `71` untracked; plus `31` SQL files in gitignored `ShreeHK_BackEnd/migrations/`).
- **Category A (Accounting-Only):** `80` files (`ShreeHK_BackEnd/routes/accounting/*`, `services/accounting/*`, `repositories/accounting/*`, `validators/accounting/*`, `middleware/accountingPermission.js`, `scripts/tests/*`, `scripts/backfillLedgers.js`, `scripts/migrateLegacyTransactions.js`, `scripts/seedSystemLedgers.js`, `utils/moneyMath.js`, `ShreeHK_FrontEnd/src/pages/accounting/*`, `ACCOUNTING_AUDIT.md`, `*_PLAN.md`, `PRODUCTION_CHECKLIST.md`).
- **Category B (Non-Accounting Modified):** `29` files (listed below).

---

## HIGH Risk — Behaviour Changes Even With All Accounting Flags OFF
1. **`ShreeHK_BackEnd/routes/transaction/transactionStockRoutes.js`** (+8 / -0)
   - `BEHAVIOUR CHANGE`: `/transaction/inward-stock/return` and `/transaction/outward-stock/return` now reject requests missing a valid `return_date (YYYY-MM-DD)` with HTTP `400`. Old callers that omit `return_date` fail instead of defaulting to today.
2. **`ShreeHK_BackEnd/config/jwt.js`** (new) + **`authMiddleware.js`**, **`auditPreSnapshot.js`**, **`userRoutes.js`**, **`commonRoutes.js`**, **`notificationRoutes.js`**, **`sessionRoutes.js`** (-1/+1 each)
   - `BEHAVIOUR CHANGE` / `SECURITY FIX`: Removed `"NitechDigitalServices"` JWT secret fallback. App throws at startup if `JWT_SECRET` env var is missing.
3. **`ShreeHK_BackEnd/routes/my_Balance/Currency_Rate.js`** (+6 / -5)
   - `SECURITY FIX` / `BEHAVIOUR CHANGE`: `GET /currency-rate/get` returns `403` instead of `200 { Data: [] }` when `companyId` is missing; `POST /currency-rate` removes `|| 1` fallback and returns `403` if `companyId` is missing.
4. **`ShreeHK_BackEnd/routes/my_Balance/balanceBookRoutes.js`** (+74 / -76)
   - `SECURITY FIX` + `SOFT DELETE / DB TRANSACTION`: Removed `companyId || 1` fallback (returns `403`), wrapped book save/update/delete in `helper.runInTransaction`.
5. **`ShreeHK_BackEnd/routes/product/productRoutes.js`** (+37 / -0)
   - `BEHAVIOUR CHANGE`: `/product/save` rejects non-empty invalid `stone_type` (must be `NATURAL`, `LAB_GROWN`, or `null`/empty) with `400`. Added `POST /product/bulk-stone-type` (`UI ADDITION` backend).

---

## MEDIUM Risk — Security Tightening / Locking / Validation That Can Affect Old Flows
6. **`ShreeHK_BackEnd/routes/common/commonRoutes.js`** (+11 / -11): `SECURITY FIX` (JWT import) + `DB TRANSACTION` (`SELECT ... FOR UPDATE` inside `runInTransaction` on `dai_incrementid` in `/common/getIncrement`).
7. **`ShreeHK_BackEnd/routes/inward/inwardRoutes.js`** (+35 / -6): `DB TRANSACTION` (`SELECT ... FOR UPDATE` on `dai_incrementid` in `/inward/save`, wrapped `/inward/update` in `runInTransaction`) + `ACCOUNTING HOOK` (`postInward` gated by `accounting_posting_enabled`).
8. **`ShreeHK_BackEnd/services/accounting/expensePaymentService.js`** (+49 / -45), **`expensePaymentRepository.js`** (+25 / -16): `SOFT DELETE / DB TRANSACTION` (wrapped in `runInTransaction`, replaced hard `DELETE FROM acc_transaction` with `is_deleted = 1, deleted_at, deleted_by` + `is_deleted = 0` filter).
9. **`ShreeHK_BackEnd/services/accounting/advancePaymentService.js`** (+55 / -52), **`advancePaymentRepository.js`** (+14 / -12): `SOFT DELETE / DB TRANSACTION` (wrapped in `runInTransaction`, `is_deleted = 0` filters).
10. **`ShreeHK_BackEnd/services/accounting/transactionService.js`** (+12 / -11): `BEHAVIOUR CHANGE` (replaced `parseFloat` with `moneyMath` BigInt cents for running balances).
11. **`ShreeHK_BackEnd/routes/accounting/accGroupRoutes.js`** (+115 / -14), **`accSubgroupRoutes.js`** (+8 / -7), **`PartyWiseTransaction.js`** (+1 / -1): `SECURITY FIX` (removed `company = 1 OR company IS NULL` leak and `|| 1` / `?all=1` / `req.query.company_id` overrides; returns `403` if `companyId` missing).
12. **`ShreeHK_FrontEnd/src/components/transaction/stock/MemoConvertModal.jsx`** (+44 / -19): `UI ADDITION` (Return Date `DatePicker`, sends `return_date`) + `BEHAVIOUR CHANGE` (3 `useEffect` state updates deferred via `queueMicrotask` with cancellation guards to satisfy `react-hooks/set-state-in-effect`).
13. **`ShreeHK_FrontEnd/src/pages/transaction/stock/TransactionStockTemplate.jsx`** (+1 / -0): Passes `return_date` in `mode === 'return'` request body.

---

## LOW Risk — Additive, Flag-Gated Hooks & UI Additions (No Change When Flags OFF)
14. **`ShreeHK_BackEnd/index.js`** (+5 / -0): Registered `voucherRouter`, `accountingReportRouter`, and `dbBackupService.startDailyBackupSchedule()`.
15. **`ShreeHK_BackEnd/package.json`** (+1 / -0): Added `"test:accounting"` script.
16. **`ShreeHK_BackEnd/config/permissionRegistry.js`** (+6 / -0): Added `accounting.vouchers_view/write/approve`, `accounting.ledgers_view/write`, `accounting.reports_view` entries.
17. **`ShreeHK_BackEnd/routes/admin/tenantCompanyRoutes.js`** (+51 / -20): Wrapped company creation + `seedIncrementId` + `seedDefaultSystemLedgers` + `seedDefaultCurrencies` in a single meta transaction.
18. **`ShreeHK_BackEnd/routes/master/companyRoutes.js`** (+1 / -1): Added `is_deleted = 0` check on `acc_transaction` delete guard.
19. **`ShreeHK_BackEnd/routes/outward/outwardService.js`** (+21 / -0): `ACCOUNTING HOOK` (`postOutward` in `sendTo`/`updateOutward`, gated by `accounting_posting_enabled`).
20. **`ShreeHK_BackEnd/routes/transaction/transactionStockService.js`** (+55 / -4): `ACCOUNTING HOOK` (`postInwardReturn`, `postOutwardReturn`, `postOutward`, `postInward`, `reverseStockPosting`, all flag-gated) + `is_deleted = 0` filter on `acc_transaction`.
21. **`ShreeHK_BackEnd/routes/product/boxParcelService.js`** (+95 / -15): Added `allocateSplitCosts` + `SUM_OF_SINGLES` merge cost carry (both gated by `accounting_perpetual_enabled` / `box_cost_mode`, default OFF).
22. **`ShreeHK_FrontEnd/src/api/endpoints.js`** (+130 / -0): Added new accounting & `/product/bulk-stone-type` endpoint constants.
23. **`ShreeHK_FrontEnd/src/components/inventory/InventoryActionPanel.jsx`** (+1 / -0), **`inventoryActionConfig.js`** (+14 / -0), **`DiamondInventoryTable.jsx`** (+12 / -0): `UI ADDITION` (`Set Growth Type` bulk action).
24. **`ShreeHK_FrontEnd/src/pages/transaction/StoneUpdate.jsx`** (+9 / -0), **`stoneUpdateMappers.js`** (+2 / -0): `UI ADDITION` (`Growth Type` select field).
25. **`ShreeHK_FrontEnd/src/pages/accounting/AccGroup.jsx`** (+400 / -88), **`Transaction.jsx`** (+120 / -18): `UI ADDITION` (accounting tabs/tree).

---

## Non-Accounting Table Migrations Check
- `dai_product`: `phase_m_stone_type.sql` adds nullable `stone_type ENUM('NATURAL','LAB_GROWN') NULL DEFAULT NULL` + index. Existing rows remain `NULL` (no rows updated, no existing defaults changed).
- `company_bank_details` (`create_company_bank_details.sql`): `CREATE TABLE IF NOT EXISTS` + `UPDATE ... SET is_primary = 1` where no primary bank exists.
- All other `phase_*.sql` migrations only create or alter `acc_*` tables.
