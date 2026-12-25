# Legacy `acc_transaction` -> Double-Entry Voucher Migration Plan (1.7 Step 1)

## 1. Legacy Tables Audit (Read-Only)
- **`acc_transaction`:** Columns: `id, book (varchar), currency, party (varchar), other_party, cheque, amount:decimal(25,2), type (dr/cr), balance:decimal(25,2), date, under_group, under_subgroup, sale_id, purchase_id, cross_id, company, deleted, is_deleted, deleted_at, deleted_by`.
  - **Counts:** Company 1 has **1 active** row (`id=1`, `type='dr'`, `amount=96000.00`, `date=2026-10-14`, FY `2026-27` [id 1], `book=''`, `party='4'`, `sale_id=NULL`, `purchase_id=NULL`) + **1 deleted** row (`is_deleted=1`). Company 2 has **0** rows.
- **`acc_advance`:** Columns: `id, party (int), date, amount:decimal(25,2), use_amount, balance_amount, type (dr/cr), book (int), invoice, invoice_id, company, deleted`.
  - **Counts:** Company 1 has **2 active** rows (`id=1`: `party=4, type='cr', amount=8500, book=0, date=2026-10-22`; `id=7`: `party=0, type='dr', amount=5000, book=0, date=2026-11-03`).
- **`dai_book`:** Company 1 has **4 active** cash/bank books (`total_bal=691500.00`). Note: book opening balances belong in `acc_ledger_opening_balances` (not `acc_voucher`), paired with an Opening Balance Offset/Capital ledger to keep `Dr = Cr`.

## 2. Proposed Double-Entry Mapping
| Legacy Source & Condition | Voucher Type | Dr Ledger | Cr Ledger | Safety / Flag |
|---|---|---|---|---|
| `acc_transaction` (`sale_id > 0`, `type='cr'`) | `Receipt` | Book ledger (`dai_book` -> `acc_ledgers`) | Party ledger (`dai_party` -> `acc_ledgers`) | Safe if `book` & `party` resolve |
| `acc_transaction` (`purchase_id > 0`, `type='dr'`) | `Payment` | Party ledger (`dai_party` -> `acc_ledgers`) | Book ledger (`dai_book` -> `acc_ledgers`) | Safe if `book` & `party` resolve |
| `acc_transaction` (no invoice, `type='dr'`, has `book` + `party`/`subgroup`) | `Payment` | Party or Expense (`under_subgroup`) ledger | Book ledger (`dai_book`) | **FLAGGED** if `book` is blank (`id=1` has `book=''`) |
| `acc_transaction` (no invoice, `type='cr'`, has `book` + `party`/`subgroup`) | `Receipt` | Book ledger (`dai_book`) | Party or Income (`under_subgroup`) ledger | **FLAGGED** if `book` or `party`/`subgroup` missing |
| `acc_advance` (`type='cr'`, has `book` + `party`) | `Receipt` | Book ledger (`dai_book`) | Party ledger (`dai_party`) | **FLAGGED** if `book=0` or `party=0` (`id=1,7`) |
| `acc_advance` (`type='dr'`, has `book` + `party`) | `Payment` | Party ledger (`dai_party`) | Book ledger (`dai_book`) | **FLAGGED** if `book=0` or `party=0` (`id=7`) |
| `acc_transaction` with missing `book`/`party`/`amount<=0` | — | — | — | **Cannot map safely** — skip & report |

## 3. Idempotent Migration Script Design (`scripts/migrateLegacyTransactions.js`)
- **Source Tracking:** Add `legacy_table VARCHAR(40) NULL`, `legacy_id BIGINT NULL`, and `UNIQUE KEY uq_voucher_legacy (company, legacy_table, legacy_id)` on `acc_voucher` (on `--apply` only) so re-running never creates duplicates.
- **Safety:** Runs inside `helper.runInTransaction` per company; skips `is_deleted=1` / `deleted=1` rows; **never** modifies or deletes legacy rows; supports `--dry-run` (default) and `--company=<id>`.

## 4. Dry-Run Output (No Writes)
- **Company 1:** `acc_transaction` active: `1`, `acc_advance` active: `2` -> **Mappable: `0`**, **Unmappable: `3`** (`acc_transaction#1` missing `book`; `acc_advance#1` `book=0`; `acc_advance#7` `party=0, book=0`), **Total Dr: `0.00`**, **Total Cr: `0.00`**, **Expected TB Difference: `0.00`**.
- **Company 2:** `0` legacy rows -> Mappable: `0`, Unmappable: `0`, Total Dr: `0.00`, Total Cr: `0.00`, Expected TB Difference: `0.00`.
