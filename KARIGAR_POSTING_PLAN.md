# PHASE R2-0: KARIGAR / JOB WORK AUDIT & POSTING PLAN

## 1. Current Codebase & DB Audit (No Existing Module Found)
- **Database (`SHOW TABLES`)**: **0 tables** for karigar, job work, manufacturing, rough issue, polish receive, labour, or weight loss.
  - `dai_party.type`: only `'inventory'`, `NULL` (no `'karigar'` master/ledger).
  - `dai_inward.inward_type`: `'purchase'`, `'import'`, `'memo'`, `'inter_transfer'`, `'consign'`.
  - `dai_outward.type`: `'memo'`, `'export'`, `'lab'`, `'sale'`, `'inter_transfer'`, `'consign'`.
  - `dai_product`: has `rought_carat`, `polish_carat`, `mfg_code`, `cost`, `purchase_price`, `parent_id`, but no karigar issue/receive or weight-loss/labour fields.
- **Backend (`ShreeHK_BackEnd/routes`) & Frontend (`ShreeHK_FrontEnd/src/pages`)**: **0 files/functions/screens** for `karigar`, `job_work`, `rough_issue`, `polish_receive`, `weight_loss`, or `labour`.

## 2. Weight Loss & Returned Packets Representation
- Not implemented in existing `dai_*` tables. Recommended design when built:
  - `dai_job_work` (header: `company`, `karigar_party_id`, `issue_date`, `status`: `ISSUED` / `PARTIAL` / `CLOSED`, `labour_rate`, `labour_amount`).
  - `dai_job_work_issue` (issued rough `product_id`, `issued_carat`, `issued_cost`).
  - `dai_job_work_receive` (received polished `product_id` — new child packet with `parent_id` or updated same packet — `received_carat`, `weight_loss_carat = issued_carat - received_carat`).

## 3. Proposed Posting Rules (Under Perpetual Inventory + Flag-Gated)
- **System Ledgers (per company)**: `Work-in-Progress (WIP)` (`Stock-in-hand` / Asset), `Direct Labour / Job Work Expense` (`Direct Expenses`), `Karigar Payable` (Karigar ledger under `Sundry Creditors`).
- **Rough Issue to Karigar**:
  - `WIP (Stock-in-hand)` Dr = issued rough cost | `Stock-in-hand` Cr = issued rough cost (asset reclassification, **no P&L impact**).
- **Polish Receive (from Karigar)**:
  - `Stock-in-hand` Dr = `issued_cost + labour_amount` | `WIP` Cr = `issued_cost` | `Karigar Payable` Cr = `labour_amount` (or if labour is expensed directly: `Direct Labour` Dr / `Karigar Payable` Cr).
- **Weight Loss**: Physical carat reduction (`issued_carat - received_carat`); **no separate write-off voucher** — the full `issued_cost` is absorbed into the surviving polished carat(s) (higher cost per carat), unless abnormal loss is explicitly written off to `Direct Expenses`.

## 4. Risks
- **Partial receive**: WIP must be relieved proportionally by issued cost consumed, never double-relieving the full rough cost.
- **One rough -> many polished packets**: `issued_cost + labour_amount` must be allocated across child packets proportionally by received carats (`moneyMath` BigInt, remainder to last child so sum = exact).
- **Karigar paid in advance**: Advance payments sit as Debit balance in Karigar's `Sundry Creditors` ledger and net off automatically when `Karigar Payable` is credited on receive.
- **Multi-currency**: Foreign-currency karigar labour must be converted at voucher date FX rate (`Dr = Cr` in base currency) or `SKIPPED` if FX is not enabled.

## 5. Single SAVEPOINT-Safe Hook Points (When Module Is Built)
- `issueToKarigar` -> `stockPostingService.postKarigarIssue(q, { jobId, companyId, userId })` at end of transaction inside `runWithSavepoint`.
- `receiveFromKarigar` -> `stockPostingService.postKarigarReceive(q, { receiveId, companyId, userId })` at end of transaction inside `runWithSavepoint`.
- `cancelKarigarIssue` / `cancelKarigarReceive` -> `stockPostingService.reverseStockPosting(q, { sourceTable, sourceId, companyId, userId })`.
