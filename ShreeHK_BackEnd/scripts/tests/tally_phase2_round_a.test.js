const db = require("../../connection");
const agRepo = require("../../repositories/accounting/accountGroupLedgerRepository");
const agService = require("../../services/accounting/accountGroupLedgerService");
const { validateLedgerPayload } = require("../../validators/accounting/accountGroupLedgerValidation");
const voucherService = require("../../services/accounting/voucherService");
const tbService = require("../../services/accounting/trialBalanceService");
const periodLockService = require("../../services/accounting/periodLockAndClosingService");
const { requireAccountingPerm } = require("../../middleware/accountingPermission");

const q = (sql, params = []) => new Promise((res, rej) => db.query(sql, params, (e, r) => (e ? rej(e) : res(r))));
const CO_A = 99971;
const CO_B = 99972;

async function cleanupCompany(cid) {
  await q("DELETE FROM acc_einvoice WHERE company = ?", [cid]).catch(() => {});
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

async function runTallyPhase2RoundATests() {
  let pass = 0;
  let fail = 0;
  const check = (name, ok, extra = "") => {
    if (ok) {
      pass++;
      console.log(`[T2A] ${name}: PASS${extra ? " " + extra : ""}`);
    } else {
      fail++;
      console.log(`[T2A] ${name}: FAIL${extra ? " " + extra : ""}`);
    }
  };

  let fyA = null;
  let fyB = null;
  let testRollId = null;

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

    // 1. Ledger bank fields saved & IFSC validation
    const badIfsc = validateLedgerPayload({ name: "Bad IFSC", group_id: gByName.get("Bank Accounts"), bank_ifsc: "SHORT" });
    check("1_LEDGER_IFSC_VALIDATION", !badIfsc.ok);

    const goodParsed = validateLedgerPayload({
      name: "HDFC Test Bank",
      group_id: gByName.get("Bank Accounts"),
      maintain_bill_by_bill: 1,
      bank_name: "HDFC Bank",
      bank_account_no: "1234567890",
      bank_ifsc: "HDFC0001234",
      bank_branch: "Surat",
    });
    const bankRes = await agService.saveLedger(goodParsed.data, CO_A, fyA, 1);
    const [bankRow] = await q("SELECT * FROM acc_ledgers WHERE id = ?", [bankRes.id]);
    check(
      "2_LEDGER_BANK_FIELDS_SAVED",
      bankRow && Number(bankRow.maintain_bill_by_bill) === 1 && bankRow.bank_ifsc === "HDFC0001234" && bankRow.bank_name === "HDFC Bank"
    );

    const partyParsed = validateLedgerPayload({ name: "Test Customer A", group_id: gByName.get("Sundry Debtors"), maintain_bill_by_bill: 1 });
    const partyId = (await agService.saveLedger(partyParsed.data, CO_A, fyA, 1)).id;
    const [salesLed] = await q("SELECT id FROM acc_ledgers WHERE company_id = ? AND name = 'Sales Account'", [CO_A]);
    const [cashLed] = await q("SELECT id FROM acc_ledgers WHERE company_id = ? AND name = 'Cash-in-hand' LIMIT 1", [CO_A]);
    const cashId = cashLed
      ? cashLed.id
      : (await agService.saveLedger(validateLedgerPayload({ name: "Cash A", group_id: gByName.get("Cash-in-hand") }).data, CO_A, fyA, 1)).id;

    // 2. Alter Journal voucher: changes amount & TB balances net correctly (Dr = Cr, TB diff = 0)
    const j1 = await voucherService.createVoucher(
      { voucherType: "Journal", date: "2026-06-10", narration: "Orig", entries: [{ ledgerId: cashId, debit: 500, credit: 0 }, { ledgerId: partyId, debit: 0, credit: 500 }] },
      CO_A, fyA, 1
    );
    const jAlt = await voucherService.alterVoucher(
      j1.id,
      { voucherType: "Journal", date: "2026-06-11", narration: "Altered", entries: [{ ledgerId: cashId, debit: 750, credit: 0 }, { ledgerId: partyId, debit: 0, credit: 750 }] },
      CO_A, fyA, 1
    );
    const tbAfterAlter = await tbService.getTrialBalance(CO_A, fyA, null, null);
    const [altRow] = await q("SELECT alter_of_voucher_id FROM acc_voucher WHERE id = ?", [jAlt.id]);
    check(
      "3_ALTER_NETS_BALANCES_AND_LINKS",
      Number(altRow?.alter_of_voucher_id) === j1.id && tbAfterAlter.totals.is_balanced && Number(tbAfterAlter.totals.closing_debit) === 750
    );

    // 3. Alter blocked for already-reversed voucher (409) & reversal voucher (409)
    let revBlocked = false;
    try { await voucherService.alterVoucher(j1.id, { voucherType: "Journal", date: "2026-06-12", entries: [{ ledgerId: cashId, debit: 100, credit: 0 }, { ledgerId: partyId, debit: 0, credit: 100 }] }, CO_A, fyA, 1); }
    catch (e) { revBlocked = e.statusCode === 409; }
    let revLineBlocked = false;
    try { await voucherService.alterVoucher(jAlt.reversal_id, { voucherType: "Journal", date: "2026-06-12", entries: [{ ledgerId: cashId, debit: 100, credit: 0 }, { ledgerId: partyId, debit: 0, credit: 100 }] }, CO_A, fyA, 1); }
    catch (e) { revLineBlocked = e.statusCode === 409; }
    check("4_ALTER_BLOCKED_REVERSED_AND_REVERSAL", revBlocked && revLineBlocked);

    // 4. Parallel alter: only 1 succeeds
    const jPar = await voucherService.createVoucher(
      { voucherType: "Journal", date: "2026-06-12", narration: "Par", entries: [{ ledgerId: cashId, debit: 200, credit: 0 }, { ledgerId: partyId, debit: 0, credit: 200 }] },
      CO_A, fyA, 1
    );
    const pPayload = { voucherType: "Journal", date: "2026-06-12", narration: "Par2", entries: [{ ledgerId: cashId, debit: 250, credit: 0 }, { ledgerId: partyId, debit: 0, credit: 250 }] };
    const [r1, r2] = await Promise.allSettled([
      voucherService.alterVoucher(jPar.id, pPayload, CO_A, fyA, 1),
      voucherService.alterVoucher(jPar.id, pPayload, CO_A, fyA, 1),
    ]);
    const okCount = [r1, r2].filter((r) => r.status === "fulfilled").length;
    const failCount = [r1, r2].filter((r) => r.status === "rejected").length;
    check("5_PARALLEL_ALTER_ONE_SUCCEEDS", okCount === 1 && failCount === 1);

    // 5. Receipt alter keeps allocation & bill outstanding right + Sale bill with allocations blocked from alter
    const sale1 = await voucherService.createVoucher(
      { voucherType: "Sales", date: "2026-06-15", invoiceNo: "INV-T2A-1", narration: "Sale", entries: [{ ledgerId: partyId, debit: 1000, credit: 0 }, { ledgerId: salesLed.id, debit: 0, credit: 1000 }] },
      CO_A, fyA, 1
    );
    const rec1 = await voucherService.createVoucher(
      { voucherType: "Receipt", date: "2026-06-16", narration: "Rec", entries: [{ ledgerId: cashId, debit: 400, credit: 0 }, { ledgerId: partyId, debit: 0, credit: 400 }], allocations: [{ bill_voucher_id: sale1.id, amount: 400 }] },
      CO_A, fyA, 1
    );
    let billAllocBlocked = false;
    try { await voucherService.alterVoucher(sale1.id, { voucherType: "Sales", date: "2026-06-15", invoiceNo: "INV-T2A-1", entries: [{ ledgerId: partyId, debit: 900, credit: 0 }, { ledgerId: salesLed.id, debit: 0, credit: 900 }] }, CO_A, fyA, 1); }
    catch (e) { billAllocBlocked = e.statusCode === 400; }

    const recAlt = await voucherService.alterVoucher(
      rec1.id,
      { voucherType: "Receipt", date: "2026-06-16", narration: "RecAlt", entries: [{ ledgerId: cashId, debit: 600, credit: 0 }, { ledgerId: partyId, debit: 0, credit: 600 }], allocations: [{ bill_voucher_id: sale1.id, amount: 600 }] },
      CO_A, fyA, 1
    );
    const [allocRow] = await q("SELECT amount FROM acc_voucher_allocation WHERE payment_voucher_id = ? AND is_reversed = 0 AND is_deleted = 0", [recAlt.id]);
    check("6_RECEIPT_ALTER_ALLOCATION_AND_BILL_BLOCKED", billAllocBlocked && Number(allocRow?.amount) === 600);

    // 6. Stock-posted, PENDING, active e-invoice, referenced, period-locked (old & new date), tenant A vs B, non-write 403
    const stkV = await q("INSERT INTO acc_voucher (company, voucher_type, voucher_no, fy_id, date, status, source_table, source_id, is_deleted) VALUES (?, 'Purchase', 'STK-1', ?, '2026-06-15', 'POSTED', 'dai_inward', 999, 0)", [CO_A, fyA]);
    let stkBlocked = false;
    try { await voucherService.alterVoucher(stkV.insertId, { voucherType: "Purchase", date: "2026-06-15", entries: [{ ledgerId: cashId, debit: 10, credit: 0 }, { ledgerId: partyId, debit: 0, credit: 10 }] }, CO_A, fyA, 1); }
    catch (e) { stkBlocked = e.statusCode === 400; }

    const pendV = await q("INSERT INTO acc_voucher (company, voucher_type, voucher_no, fy_id, date, status, is_deleted) VALUES (?, 'Journal', 'PND-1', ?, '2026-06-15', 'PENDING', 0)", [CO_A, fyA]);
    let pendBlocked = false;
    try { await voucherService.alterVoucher(pendV.insertId, { voucherType: "Journal", date: "2026-06-15", entries: [{ ledgerId: cashId, debit: 10, credit: 0 }, { ledgerId: partyId, debit: 0, credit: 10 }] }, CO_A, fyA, 1); }
    catch (e) { pendBlocked = e.statusCode === 400; }

    const einvV = await voucherService.createVoucher(
      { voucherType: "Sales", date: "2026-06-18", invoiceNo: "INV-T2A-E", entries: [{ ledgerId: partyId, debit: 100, credit: 0 }, { ledgerId: salesLed.id, debit: 0, credit: 100 }] },
      CO_A, fyA, 1
    );
    await q("INSERT INTO acc_einvoice (company, voucher_id, irn, status) VALUES (?, ?, 'TESTIRN123456', 'GENERATED')", [CO_A, einvV.id]);
    let einvBlocked = false;
    try { await voucherService.alterVoucher(einvV.id, { voucherType: "Sales", date: "2026-06-18", invoiceNo: "INV-T2A-E", entries: [{ ledgerId: partyId, debit: 120, credit: 0 }, { ledgerId: salesLed.id, debit: 0, credit: 120 }] }, CO_A, fyA, 1); }
    catch (e) { einvBlocked = e.statusCode === 400; }

    const crnRef = await voucherService.createVoucher(
      { voucherType: "Credit Note", date: "2026-06-19", referenceVoucherId: jAlt.id, entries: [{ ledgerId: salesLed.id, debit: 50, credit: 0 }, { ledgerId: partyId, debit: 0, credit: 50 }] },
      CO_A, fyA, 1
    );
    let refBlocked = false;
    try { await voucherService.alterVoucher(jAlt.id, { voucherType: "Journal", date: "2026-06-19", entries: [{ ledgerId: cashId, debit: 800, credit: 0 }, { ledgerId: partyId, debit: 0, credit: 800 }] }, CO_A, fyA, 1); }
    catch (e) { refBlocked = e.statusCode === 400; }
    check("7_ALTER_BLOCKED_STK_PEND_EINV_REF", stkBlocked && pendBlocked && einvBlocked && refBlocked && crnRef.id > 0);

    // Period lock old & new date + tenant B isolation
    const jLock = await voucherService.createVoucher(
      { voucherType: "Journal", date: "2026-05-10", entries: [{ ledgerId: cashId, debit: 100, credit: 0 }, { ledgerId: partyId, debit: 0, credit: 100 }] },
      CO_A, fyA, 1
    );
    await periodLockService.setPeriodLock(CO_A, { lockUptoDate: "2026-05-15", reason: "Test lock" }, 1);
    let lockOldBlocked = false;
    try { await voucherService.alterVoucher(jLock.id, { voucherType: "Journal", date: "2026-06-20", entries: [{ ledgerId: cashId, debit: 120, credit: 0 }, { ledgerId: partyId, debit: 0, credit: 120 }] }, CO_A, fyA, 1); }
    catch (e) { lockOldBlocked = e.statusCode === 400; }
    const jNewLock = await voucherService.createVoucher(
      { voucherType: "Journal", date: "2026-06-20", entries: [{ ledgerId: cashId, debit: 100, credit: 0 }, { ledgerId: partyId, debit: 0, credit: 100 }] },
      CO_A, fyA, 1
    );
    let lockNewBlocked = false;
    try { await voucherService.alterVoucher(jNewLock.id, { voucherType: "Journal", date: "2026-05-12", entries: [{ ledgerId: cashId, debit: 120, credit: 0 }, { ledgerId: partyId, debit: 0, credit: 120 }] }, CO_A, fyA, 1); }
    catch (e) { lockNewBlocked = e.statusCode === 400; }

    let tenantBlocked = false;
    try { await voucherService.alterVoucher(jAlt.id, { voucherType: "Journal", date: "2026-06-20", entries: [{ ledgerId: cashId, debit: 100, credit: 0 }, { ledgerId: partyId, debit: 0, credit: 100 }] }, CO_B, fyB, 1); }
    catch (e) { tenantBlocked = e.statusCode === 404; }

    const rl = await q("INSERT INTO roll (name, resource, company, deleted) VALUES ('T2A_VIEW', ?, ?, 0)", [JSON.stringify(["accounting.vouchers_view"]), String(CO_A)]);
    testRollId = rl.insertId;
    let statusCode = 200;
    await requireAccountingPerm("vouchers", "write")(
      { user: { roll: testRollId } },
      { status: (c) => ({ json: () => { statusCode = c; } }) },
      () => {}
    );
    check(
      "8_LOCK_TENANT_AND_VIEW_ONLY_403",
      lockOldBlocked && lockNewBlocked && tenantBlocked && statusCode === 403,
      `old=${lockOldBlocked} new=${lockNewBlocked} tenant=${tenantBlocked} sc=${statusCode}`
    );
  } finally {
    await cleanupCompany(CO_A);
    await cleanupCompany(CO_B);
    if (fyA) await q("DELETE FROM company_year WHERE id = ?", [fyA]).catch(() => {});
    if (fyB) await q("DELETE FROM company_year WHERE id = ?", [fyB]).catch(() => {});
    if (testRollId) await q("DELETE FROM roll WHERE id = ?", [testRollId]).catch(() => {});
  }

  return { pass, fail };
}

module.exports = { runTallyPhase2RoundATests };
