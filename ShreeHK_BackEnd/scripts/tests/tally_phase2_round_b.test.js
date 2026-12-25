const db = require("../../connection");
const agRepo = require("../../repositories/accounting/accountGroupLedgerRepository");
const agService = require("../../services/accounting/accountGroupLedgerService");
const { validateLedgerPayload } = require("../../validators/accounting/accountGroupLedgerValidation");
const { validateVoucherPayload } = require("../../validators/accounting/voucherValidation");
const voucherService = require("../../services/accounting/voucherService");
const billAllocService = require("../../services/accounting/billAllocationService");
const chequeService = require("../../services/accounting/chequeService");
const bankReconService = require("../../services/accounting/bankReconService");
const periodLockService = require("../../services/accounting/periodLockAndClosingService");
const tbService = require("../../services/accounting/trialBalanceService");

const q = (sql, params = []) => new Promise((res, rej) => db.query(sql, params, (e, r) => (e ? rej(e) : res(r))));
const CO_A = 99973;
const CO_B = 99974;

async function cleanupCompany(cid) {
  await q("DELETE FROM acc_bank_recon WHERE company = ?", [cid]).catch(() => {});
  await q("DELETE FROM acc_cheque WHERE company = ?", [cid]).catch(() => {});
  await q("DELETE FROM acc_voucher_allocation WHERE company = ?", [cid]).catch(() => {});
  await q("DELETE FROM acc_voucher_entry WHERE company = ?", [cid]).catch(() => {});
  await q("DELETE FROM acc_voucher WHERE company = ?", [cid]).catch(() => {});
  await q("DELETE FROM acc_voucher_counters WHERE company = ?", [cid]).catch(() => {});
  await q("DELETE FROM acc_period_lock WHERE company = ?", [cid]).catch(() => {});
  await q("DELETE FROM acc_ledger_opening_balances WHERE company_id = ?", [cid]).catch(() => {});
  await q("DELETE FROM acc_ledgers WHERE company_id = ?", [cid]).catch(() => {});
  await q("DELETE FROM acc_group WHERE company = ?", [cid]).catch(() => {});
  await q("DELETE FROM acc_company_settings WHERE company_id = ?", [cid]).catch(() => {});
}

async function runTallyPhase2RoundBTests() {
  let pass = 0;
  let fail = 0;
  const check = (name, ok, extra = "") => {
    if (ok) {
      pass++;
      console.log(`[T2B] ${name}: PASS${extra ? " " + extra : ""}`);
    } else {
      fail++;
      console.log(`[T2B] ${name}: FAIL${extra ? " " + extra : ""}`);
    }
  };

  let fyA = null;
  let fyB = null;

  try {
    await cleanupCompany(CO_A);
    await cleanupCompany(CO_B);

    const yrA = await q("INSERT INTO company_year (year, db_name, fromDate, toDate, deleted) VALUES ('2026-27', 'shreehkweb_snj2024_test', '2026-04-01', '2027-03-31', 0)");
    fyA = yrA.insertId;
    const yrB = await q("INSERT INTO company_year (year, db_name, fromDate, toDate, deleted) VALUES ('2026-27', 'shreehkweb_snj2024_test', '2026-04-01', '2027-03-31', 0)");
    fyB = yrB.insertId;

    await agRepo.seedDefaultGroups(CO_A, q);
    await agRepo.seedDefaultSystemLedgers(CO_A, q);
    await agRepo.seedDefaultGroups(CO_B, q);
    await agRepo.seedDefaultSystemLedgers(CO_B, q);

    const groupsA = await q("SELECT id, name FROM acc_group WHERE company = ?", [CO_A]);
    const gByName = new Map(groupsA.map((g) => [g.name, g.id]));

    const custId = (await agService.saveLedger(validateLedgerPayload({ name: "Cust T2B", group_id: gByName.get("Sundry Debtors"), credit_days: 0 }).data, CO_A, fyA, 1)).id;
    const bankId = (await agService.saveLedger(validateLedgerPayload({ name: "HDFC T2B", group_id: gByName.get("Bank Accounts") }).data, CO_A, fyA, 1)).id;
    const [salesLed] = await q("SELECT id FROM acc_ledgers WHERE company_id = ? AND name = 'Sales Account'", [CO_A]);

    // 1. Each ref type posts correctly (AGST_REF, NEW_REF, ADVANCE, ON_ACCOUNT)
    const saleBill = await voucherService.createVoucher(
      {
        voucherType: "Sales",
        date: "2026-05-01",
        dueDate: "2026-05-01",
        invoiceNo: "INV-T2B-1",
        entries: [{ ledgerId: custId, debit: 1000, credit: 0 }, { ledgerId: salesLed.id, debit: 0, credit: 1000 }],
      },
      CO_A, fyA, 1
    );
    const rAgst = await voucherService.createVoucher(
      {
        voucherType: "Receipt",
        date: "2026-05-05",
        entries: [{ ledgerId: bankId, debit: 400, credit: 0 }, { ledgerId: custId, debit: 0, credit: 400 }],
        allocations: [{ bill_voucher_id: saleBill.id, ref_type: "AGST_REF", amount: 400 }],
      },
      CO_A, fyA, 1
    );
    const rNew = await voucherService.createVoucher(
      {
        voucherType: "Receipt",
        date: "2026-05-06",
        entries: [{ ledgerId: bankId, debit: 100, credit: 0 }, { ledgerId: custId, debit: 0, credit: 100 }],
        allocations: [{ ref_type: "NEW_REF", bill_ref_no: "NR-01", amount: 100 }],
      },
      CO_A, fyA, 1
    );
    const rAdv = await voucherService.createVoucher(
      {
        voucherType: "Receipt",
        date: "2026-05-07",
        entries: [{ ledgerId: bankId, debit: 100, credit: 0 }, { ledgerId: custId, debit: 0, credit: 100 }],
        allocations: [{ ref_type: "ADVANCE", bill_ref_no: "ADV-01", amount: 100 }],
      },
      CO_A, fyA, 1
    );
    const rOnAcc = await voucherService.createVoucher(
      {
        voucherType: "Receipt",
        date: "2026-05-08",
        entries: [{ ledgerId: bankId, debit: 100, credit: 0 }, { ledgerId: custId, debit: 0, credit: 100 }],
        allocations: [{ ref_type: "ON_ACCOUNT", amount: 100 }],
      },
      CO_A, fyA, 1
    );
    const refRows = await q("SELECT ref_type, bill_ref_no, bill_voucher_id FROM acc_voucher_allocation WHERE company = ? AND payment_voucher_id IN (?,?,?,?)", [CO_A, rAgst.id, rNew.id, rAdv.id, rOnAcc.id]);
    const refSet = new Set(refRows.map((r) => r.ref_type));
    const ageing1 = await billAllocService.getAgeingReport(CO_A, "2026-06-15", fyA);
    check(
      "1_REF_TYPES_POST_CORRECTLY",
      refSet.has("AGST_REF") && refSet.has("NEW_REF") && refSet.has("ADVANCE") && refSet.has("ON_ACCOUNT") && Number(ageing1.summary?.total_reconciliation_diff || 0) === 0
    );

    // 2. Agst Ref partial leaves 600 outstanding; over-allocation (>600) rejected
    const openBills = await billAllocService.getOpenBills(CO_A, custId, "Receipt");
    const b1 = openBills.find((b) => b.voucher_id === saleBill.id);
    let overBlocked = false;
    try {
      await voucherService.createVoucher(
        {
          voucherType: "Receipt",
          date: "2026-05-09",
          entries: [{ ledgerId: bankId, debit: 700, credit: 0 }, { ledgerId: custId, debit: 0, credit: 700 }],
          allocations: [{ bill_voucher_id: saleBill.id, ref_type: "AGST_REF", amount: 700 }],
        },
        CO_A, fyA, 1
      );
    } catch (e) { overBlocked = e.statusCode === 400; }
    check("2_AGST_REF_PARTIAL_AND_OVERALLOC_REJECTED", Number(b1?.outstanding_amount) === 600 && overBlocked);

    // 3. Parallel allocation to one bill: only 1 succeeds
    const parPayload = {
      voucherType: "Receipt",
      date: "2026-05-10",
      entries: [{ ledgerId: bankId, debit: 600, credit: 0 }, { ledgerId: custId, debit: 0, credit: 600 }],
      allocations: [{ bill_voucher_id: saleBill.id, ref_type: "AGST_REF", amount: 600 }],
    };
    const [p1, p2] = await Promise.allSettled([
      voucherService.createVoucher(parPayload, CO_A, fyA, 1),
      voucherService.createVoucher(parPayload, CO_A, fyA, 1),
    ]);
    const pOk = [p1, p2].filter((r) => r.status === "fulfilled").length;
    const pFail = [p1, p2].filter((r) => r.status === "rejected").length;
    check("3_PARALLEL_ALLOCATION_ONE_SUCCEEDS", pOk === 1 && pFail === 1);

    // 4. due_date changes ageing bucket; no due_date = old bucket (date + credit_days)
    const sNoDue = await voucherService.createVoucher(
      {
        voucherType: "Sales",
        date: "2026-05-01",
        invoiceNo: "INV-T2B-NODUE",
        entries: [{ ledgerId: custId, debit: 500, credit: 0 }, { ledgerId: salesLed.id, debit: 0, credit: 500 }],
      },
      CO_A, fyA, 1
    );
    const sWithDue = await voucherService.createVoucher(
      {
        voucherType: "Sales",
        date: "2026-05-01",
        dueDate: "2026-06-10",
        invoiceNo: "INV-T2B-DUE",
        entries: [{ ledgerId: custId, debit: 500, credit: 0 }, { ledgerId: salesLed.id, debit: 0, credit: 500 }],
      },
      CO_A, fyA, 1
    );
    const ageing2 = await billAllocService.getAgeingReport(CO_A, "2026-06-15", fyA);
    const partyAge = ageing2.parties.find((p) => p.ledger_id === custId);
    const billNoDue = partyAge?.bills.find((b) => b.voucher_id === sNoDue.id);
    const billWithDue = partyAge?.bills.find((b) => b.voucher_id === sWithDue.id);
    check(
      "4_DUE_DATE_CHANGES_AGEING_BUCKET",
      billNoDue?.bucket === "31-60" && billWithDue?.bucket === "0-30"
    );

    // 5. PDC creates no voucher; clearing creates exactly one voucher; double clear rejected
    const vCountBefore = (await q("SELECT COUNT(id) AS c FROM acc_voucher WHERE company = ?", [CO_A]))[0].c;
    const pdcParsed = validateVoucherPayload({
      voucher_type: "Receipt",
      date: "2026-05-15",
      cheque_no: "PDC-101",
      cheque_date: "2026-06-20",
      is_pdc: true,
      entries: [{ ledger_id: bankId, debit: 250, credit: 0 }, { ledger_id: custId, debit: 0, credit: 250 }],
    });
    const pdcRes = await voucherService.createVoucher(pdcParsed.data, CO_A, fyA, 1);
    const vCountAfterPdc = (await q("SELECT COUNT(id) AS c FROM acc_voucher WHERE company = ?", [CO_A]))[0].c;
    const clrRes = await chequeService.clearCheque(CO_A, pdcRes.cheque_id, { clear_date: "2026-06-20", fy_id: fyA }, 1);
    const vCountAfterClear = (await q("SELECT COUNT(id) AS c FROM acc_voucher WHERE company = ?", [CO_A]))[0].c;
    let dblClrBlocked = false;
    try { await chequeService.clearCheque(CO_A, pdcRes.cheque_id, { clear_date: "2026-06-20", fy_id: fyA }, 1); }
    catch (e) { dblClrBlocked = e.statusCode === 400; }
    check(
      "5_PDC_NO_VOUCHER_AND_CLEAR_ONCE",
      pdcRes.is_pdc && pdcRes.voucher_id === null && vCountBefore === vCountAfterPdc && vCountAfterClear === vCountAfterPdc + 1 && clrRes.voucher_id > 0 && dblClrBlocked
    );

    // 6. Normal cheque links + bank_date feeds Bank Reconciliation matching
    const chqNormParsed = validateVoucherPayload({
      voucher_type: "Receipt",
      date: "2026-05-15",
      cheque_no: "CHQ-202",
      cheque_date: "2026-05-15",
      bank_date: "2026-05-25",
      is_pdc: false,
      entries: [{ ledger_id: bankId, debit: 333, credit: 0 }, { ledger_id: custId, debit: 0, credit: 333 }],
    });
    const normRes = await voucherService.createVoucher(chqNormParsed.data, CO_A, fyA, 1);
    const [chqLink] = await q("SELECT status, voucher_id, DATE_FORMAT(bank_date, '%Y-%m-%d') AS bank_date FROM acc_cheque WHERE company = ? AND cheque_no = 'CHQ-202'", [CO_A]);
    // Auto-match CSV at bank_date 2026-05-25 with window=0 (v.date 2026-05-15 would fail window=0, only bank_date matches!)
    const reconMatch = await bankReconService.autoMatchCsv(CO_A, { bankLedgerId: bankId, dateWindowDays: 0, fyId: fyA, rows: [{ date: "2026-05-25", ref: "CHQ-202", debit: 0, credit: 333 }] }, 1);
    check(
      "6_NORMAL_CHEQUE_LINKS_AND_BANK_DATE_RECON",
      chqLink?.status === "cleared" && Number(chqLink.voucher_id) === normRes.id && chqLink.bank_date === "2026-05-25" && reconMatch.matched_count === 1
    );

    // 7. Period lock rejects PDC/cheque & tenant B isolation
    await periodLockService.setPeriodLock(CO_A, { lockUptoDate: "2026-05-10", reason: "Lock" }, 1);
    let lockPdcBlocked = false;
    try {
      await voucherService.createVoucher(
        validateVoucherPayload({
          voucher_type: "Receipt",
          date: "2026-05-09",
          cheque_no: "PDC-LOCK",
          cheque_date: "2026-06-20",
          is_pdc: true,
          entries: [{ ledger_id: bankId, debit: 50, credit: 0 }, { ledger_id: custId, debit: 0, credit: 50 }],
        }).data,
        CO_A, fyA, 1
      );
    } catch (e) { lockPdcBlocked = e.statusCode === 400; }
    let tenantBlocked = false;
    try { await chequeService.clearCheque(CO_B, pdcRes.cheque_id, { fy_id: fyB }, 1); }
    catch (e) { tenantBlocked = e.statusCode === 404; }
    check("7_PERIOD_LOCK_AND_TENANT_ISOLATION", lockPdcBlocked && tenantBlocked);

    // 8. Legacy voucher without new fields unchanged & TB diff = 0
    const legRes = await voucherService.createVoucher(
      validateVoucherPayload({
        voucher_type: "Journal",
        date: "2026-05-20",
        narration: "Legacy",
        entries: [{ ledger_id: bankId, debit: 75, credit: 0 }, { ledger_id: custId, debit: 0, credit: 75 }],
      }).data,
      CO_A, fyA, 1
    );
    const tb = await tbService.getTrialBalance(CO_A, fyA, null, null);
    check("8_LEGACY_VOUCHER_UNCHANGED_AND_TB_ZERO", legRes.id > 0 && tb.totals.is_balanced);
  } finally {
    await cleanupCompany(CO_A);
    await cleanupCompany(CO_B);
    if (fyA) await q("DELETE FROM company_year WHERE id = ?", [fyA]).catch(() => {});
    if (fyB) await q("DELETE FROM company_year WHERE id = ?", [fyB]).catch(() => {});
  }

  return { pass, fail };
}

module.exports = { runTallyPhase2RoundBTests };
