# ShreeHK SmartDia — Accounting Production Readiness Checklist

## 1. Pre-Deployment Security & Backup
- **Full DB Backup:** Take a full `mysqldump` of both meta & tenant DBs before running migrations.
- **JWT Secret:** Ensure `JWT_SECRET` is set in `ShreeHK_BackEnd/.env` (strong random 32+ chars). App throws at startup if missing (`config/jwt.js`).
- **Auto DB Backup Env Vars (`dbBackupService.js`):**
  - `DB_BACKUP_DIR` (absolute path outside web root; default `../../backups`, keeps last 7 daily backups)
  - `DB_HOST` (default `127.0.0.1`), `DB_USER` (default `root`), `DB_PASSWORD` / `DB_PASS`, `DB_NAME` / `META_DB`

## 2. Feature Flags (Default OFF in `acc_company_settings`)
Verified in DB (`acc_company_settings` has 0 rows for real companies; all default OFF):
- `accounting_posting_enabled` = `0` (OFF — stock saves never auto-post until enabled per company)
- `accounting_perpetual_enabled` = `0` (OFF — must be ON together with COGS only at period start after opening stock journal)
- `accounting_cogs_enabled` = `0` (OFF — cannot be ON while `accounting_perpetual_enabled` = `0`)
- `approval_enabled` = `0` (OFF — maker-checker `PENDING` workflow; `approval_threshold` = `0.00`)
- `credit_limit_mode` = `'WARN'` (default `'WARN'`; optional `'BLOCK'`)

## 3. Migration Run Order (`ShreeHK_BackEnd/migrations/` — All 26 Idempotent)
Run in exact chronological order (safe to re-run):
1. `full_database_schema.sql`
2. `add_acc_transaction_soft_delete.sql`
3. `add_hot_path_indexes.sql`
4. `create_company_bank_details.sql`
5. `create_dai_activity_log.sql`, `create_dai_ai_conversation.sql`, `create_dai_boxhistory.sql`, `create_lab_certificate_tables.sql`
6. `phase_b_groups_ledgers_opening.sql`
7. `phase_c_vouchers.sql`
8. `phase_e_voucher_reference.sql`
9. `phase_f1_stock_posting.sql`
10. `phase_h1_bill_allocation.sql`, `phase_i1_lock_and_cash_closing.sql`, `phase_no_credit_limit.sql`, `phase_k_currency.sql`
11. `phase_m_brokerage_cert.sql`, `phase_pq_cheque_recon_approval.sql`, `phase_l1_gst.sql`, `phase_l2_gst_reports.sql`
12. `phase_j2_cogs.sql`, `phase_j2_perpetual.sql`, `phase_f2_memo_return_dup.sql`, `phase_l3_tds_itc.sql`
13. `phase_j3_r1.sql`, `phase_r3.sql`, `phase_m_stone_type.sql`, `phase_m_box_cost_mode.sql`, `phase_l4_einvoice_eway.sql`, `phase_r2_karigar.sql`, `phase_r2_karigar_link.sql`, `phase_t2_round_a.sql`, `phase_t2_round_b.sql`

## 4. Data & Master Readiness (CA / Admin Tasks Before Go-Live)
- **Zero-Cost Available Packets (Current DB):**
  - Company 1: `7` / `17` packets have `0`/NULL cost (fill `cost`/`purchase_price` before enabling COGS)
  - Company 2: `0` / `3` | Company 3: `0` / `6` | Company 4: `0` / `51`
- **Masters to Populate (None Hardcoded):**
  - GST HSN Master (`acc_hsn_master`) + Company/Party 15-char GSTIN & State
  - TDS / TCS Master (`acc_tds_tcs_master` sections, rates, thresholds)
  - Fixed Assets (`acc_fixed_assets` SLM/WDV rates)
  - Opening Stock Valuation Journal (post before turning `accounting_perpetual_enabled` + `accounting_cogs_enabled` ON)
- **Pre-Deployment Smoke Test:** Run `npm run test:accounting` in `ShreeHK_BackEnd` (self-cleaning test companies `99961`/`99962`, zero impact on real data).
- **Period Lock (`acc_period_lock`):** set lock date for closed prior periods
