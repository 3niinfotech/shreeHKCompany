# Final Non-Accounting Integrity Report (`HEAD d308e80` -> Current)

## 1. Scope & Method
- **Inventory:** `git diff --name-status HEAD` = `38` modified tracked files (`0` deleted, `0` renamed), `71` untracked files (`109` total), plus `31` SQL files in gitignored `ShreeHK_BackEnd/migrations/` (`29` Category B non-accounting modified files; `80` Category A accounting files).
- **Non-Accounting DB Migrations:** Only `phase_m_stone_type.sql` touches `dai_product` (nullable `stone_type ENUM('NATURAL','LAB_GROWN') NULL DEFAULT NULL`, 0 existing rows modified); `create_company_bank_details.sql` creates `company_bank_details` if missing.
- **Method:** Side-by-side Express comparison against `HEAD d308e80` worktree on test companies `99963`/`99964` with all accounting flags OFF, 1,000-case money stress test, 3x 10-run median latency benchmark, ESLint/build comparison, and route import check.

## 2. Verified Identical (Evidence)
- **ERP Side-by-Side Regression (`run_erp_regression.js`, 25 flows x 2 runs):** `21` flows `SAME` (`auth_missing` 401, `auth_invalid` 403, `notifications` 404, `roles_list` 404, `currency_valid` 200, `acc_group_valid` 200, `balance_book_no_comp` 404, `inventory_list` 200, `product_save` 201, `box_merge_unbox` 200/200, `increment_parallel` 200,200, `inward_update` 200, `inward_delete` 404, `outward_return_with_date` 200, `outward_delete` 404, `company_transfer_list` 200, `report_outstanding` 404, `party_wise_txn` 404, `expense_svc_loaded`, `advance_svc_loaded`, `db_inward_outward_after_del` `1/1`).
- **Dashboard Widgets (`verify_dashboard.js`):** `/dashboard/summary`, `/dashboard/trends`, `/dashboard/quick-notes`, `/dashboard/quick-notes/today-reminders` all `SAME (200:Data,Message,status)`.
- **Money Stress (`final_integrity_bench.js`):** `1,000` random `(a + b).toFixed(2)` cases: `SAME_FIXED=1000 DRIFT=0`.
- **Performance & `acc_*` Isolation (3 runs x 10 iterations):**
  - `RUN_1`: `pre(save=207.24ms, ret=7.75ms, acc=0)` vs `cur(save=173.41ms, ret=6.48ms, acc=0)`
  - `RUN_2`: `pre(save=186.01ms, ret=3.99ms, acc=0)` vs `cur(save=196.63ms, ret=3.19ms, acc=0)`
  - `RUN_3`: `pre(save=182.07ms, ret=3.48ms, acc=0)` vs `cur(save=165.27ms, ret=4.44ms, acc=0)`
- **Frontend Build & Routing:** `routes.config.jsx` diff empty; `70` lazy route imports resolved (`MISSING: []`); `npm run build` `BUILD_EXIT=0`; `0` new ESLint errors in `MemoConvertModal.jsx`, `TransactionStockTemplate.jsx`, `InventoryActionPanel.jsx`, `StoneUpdate.jsx`.

## 3. Intended Behaviour Changes (Old vs New)
1. **Return Date Required (`transactionStockRoutes.js`):** `/transaction/inward-stock/return` & `/transaction/outward-stock/return` reject missing/invalid `return_date` with `400` (old: `200` defaulting to today). Affected callers: `TransactionStockTemplate.jsx` + `MemoConvertModal.jsx` (updated to send `return_date`).
2. **Tenant Security Tightening (`Currency_Rate.js`, `accGroupRoutes.js`, `accSubgroupRoutes.js`, `balanceBookRoutes.js`, `PartyWiseTransaction.js`):** Removed `|| 1`, `company = 1 OR NULL`, `?all=1`, `req.query.company_id`; missing `companyId` returns `403` (old: `200`).
3. **JWT Secret (`config/jwt.js` + 6 files):** Removed `"NitechDigitalServices"` fallback; throws at startup if `JWT_SECRET` unset.
4. **Product Growth Type (`productRoutes.js`):** `/product/save` rejects non-empty invalid `stone_type` with `400`.
5. **Soft Delete & Decimal (`expensePaymentRepository.js`, `transactionService.js`):** Soft delete `is_deleted = 1` replaces hard `DELETE` on `acc_transaction`; `moneyMath` replaces `parseFloat`.

## 4. Unintended Differences
- **None observed** across all tested backend routes, benchmarks, and static frontend checks.

## 5. UNVERIFIED / NOT TESTABLE
- **Headless Browser UI Render (`42` menu-bar pages):** Not testable without an active authenticated browser session; requires manual click-through on the `25` touched entries listed in `NAVBAR_PAGE_MAP.md`.
- **Route Groups Returning `404` in Isolated Router Mounts or Not Executed End-to-End Against Live Master/Report Tables:** `Master` CRUD (shipping/origin/lab/category/rapnet/bulk/import-format/integrations), `Reports` data exports (`/report/transaction`, `/report/outstanding`, `/report/group-report`, `/report/stone-history`, `/report/transfer-history`, `/report/sale-stock`), `Admin` (`/admin/branch`, `/admin/fiscal-year`, `/admin/activity-history`, `/admin/legacy-apps`), `Task Manager` (`/tasks/*`), and full `inward/save` + `outward/sendTo` HTTP payloads (mounted routers returned `404` where sub-routers or full `index.js` prefixes/params were not invoked).

## 6. Residual Risks
- Any external script/API caller hitting `/transaction/*-stock/return` without `return_date` will now receive HTTP `400`.
- Server startup fails if `JWT_SECRET` is omitted from `.env`.
- `FOR UPDATE` on `dai_incrementid` is scoped per `company = ?` (does not serialize across different companies), but parallel saves within the same company wait for row lock release.

## 7. Verdict Per Area
- **Dashboard:** `CONFIRMED SAME` (`/dashboard/summary`, `/trends`, `/quick-notes`, `/today-reminders` all `SAME 200`).
- **Inventory:** `SAME EXCEPT` additive `stone_type` validation on `/product/save` & bulk UI (`inventory_list`, `product_save`, `box_merge_unbox` `SAME`).
- **Returns:** `SAME EXCEPT` mandatory `return_date` (`400` if omitted; `200` with `return_date` `SAME`).
- **Auth:** `SAME EXCEPT` startup failure if `JWT_SECRET` unset (`401`/`403` `SAME`).
- **Masters, Inward, Outward, Memo, Transfers, Reports, Admin:** `UNVERIFIED` for full live-payload HTTP parity on sub-routes not exercised end-to-end against `HEAD` (verified `SAME` on `currency_valid`, `acc_group_valid`, `increment_parallel`, `inward_update`, `company_transfer_list`, `db_inward_outward_after_del`).
