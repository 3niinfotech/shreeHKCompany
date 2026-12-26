const helper = require("../../helper.js");
const stockPostingService = require("../../services/accounting/stockPostingService.js");
const stockValuationService = require("../../services/accounting/stockValuationService.js");
const voucherService = require("../../services/accounting/voucherService.js");
const billAllocationService = require("../../services/accounting/billAllocationService.js");
const chequeService = require("../../services/accounting/chequeService.js");
const phaseR3Service = require("../../services/accounting/phaseR3Service.js");
const periodLockService = require("../../services/accounting/periodLockAndClosingService.js");
const trialBalanceService = require("../../services/accounting/trialBalanceService.js");
const financialStatementsService = require("../../services/accounting/financialStatementsService.js");
const voucherReportsService = require("../../services/accounting/voucherReportsService.js");
const { q, cleanupCompany, getActiveFy, setupBaseCompany } = require("./testHelpers.js");

async function runE2ETests() {
  const cidA = 99961;
  const cidB = 99962;
  let pass = 0;
  let fail = 0;
  const check = (name, ok, extra = "") => {
    if (ok) pass++;
    else fail++;
    console.log(`[E2E] ${name}: ${ok ? "PASS" : "FAIL"}${extra ? " " + extra : ""}`);
  };

  try {
    const { fyId, fyStart, fyEnd, addDays } = await getActiveFy();
    const d1 = addDays(fyStart, 1);
    const d2 = addDays(fyStart, 3);
    const d3 = addDays(fyStart, 5);
    const d4 = addDays(fyStart, 7);
    const d5 = addDays(fyStart, 9);
    const dLock = addDays(fyStart, 15);
    const depMonth = d4.slice(0, 7);

    const compA = await setupBaseCompany(cidA);
    await setupBaseCompany(cidB);

    // Enable all posting flags for E2E test company
    await q("INSERT INTO acc_company_settings (company_id, accounting_posting_enabled, accounting_perpetual_enabled, accounting_cogs_enabled) VALUES (?, 1, 1, 1)", [cidA]);

    // 1. Opening stock via valuation journal (5000)
    const openProd = await q("INSERT INTO dai_product (sku, company, user, polish_pcs, polish_carat, onhand_pcs, onhand_carat, price, amount, cost, group_type, visibility) VALUES ('E2E-OPEN', ?, 1, 1, 1.000, 1, 1.000, 5000, 5000, 5000, 'single', 1)", [cidA]);
    const valOpen = await stockValuationService.postStockValuationJournal(cidA, { asOnDate: d1, fyId, confirmCogsOverride: true }, 1);
    check("1_OPENING_STOCK_JOURNAL", Boolean(valOpen?.id));

    // 2. Manual Journal opening capital (10000)
    const capV = await voucherService.createVoucher({
      voucherType: "Journal",
      date: d1,
      narration: "Opening Capital",
      entries: [
        { ledgerId: compA.cashId, debit: 10000, credit: 0 },
        { ledgerId: compA.capId, debit: 0, credit: 10000 },
      ],
    }, cidA, fyId, 1);
    check("2_OPENING_CAPITAL_JOURNAL", Boolean(capV?.id));

    // 3. Inward purchase 1000 (cost set -> Stock-in-hand Dr 1000, Supplier Cr 1000)
    const purProd = await q("INSERT INTO dai_product (sku, company, user, polish_pcs, polish_carat, onhand_pcs, onhand_carat, price, amount, cost, group_type, visibility) VALUES ('E2E-PUR', ?, 1, 1, 1.000, 1, 1.000, 1500, 1500, 1000, 'single', 1)", [cidA]);
    const inPur = await q("INSERT INTO dai_inward (company, inward_type, party, date, final_amount, entryno, products) VALUES (?, 'purchase', ?, ?, 1000, 'E2E-IN1', ?)", [cidA, compA.suppPartyId, d2, String(purProd.insertId)]);
    const rPur = await helper.runInTransaction((txQ) => stockPostingService.postInward(txQ, { inwardId: inPur.insertId, companyId: cidA, userId: 1 }));
    check("3_INWARD_PURCHASE_1000", Boolean(rPur?.voucherId));

    // 4. Outward sale 1500 (cost 1000 -> Sale + COGS)
    const outSale = await q("INSERT INTO dai_outward (company, type, status, party, date, final_amount, entryno, products) VALUES (?, 'sale', 'on_sale', ?, ?, 1500, 'E2E-OUT1', ?)", [cidA, compA.custPartyId, d3, String(purProd.insertId)]);
    await q("INSERT INTO dai_outward_item (company, outward_id, product_id, carat, price, amount) VALUES (?, ?, ?, 1.000, 1500, 1500)", [cidA, outSale.insertId, purProd.insertId]);
    const rSale = await helper.runInTransaction((txQ) => stockPostingService.postOutward(txQ, { outwardId: outSale.insertId, companyId: cidA, userId: 1 }));
    const cogsRows = await q("SELECT id FROM acc_voucher WHERE company = ? AND source_table = 'dai_outward_cogs' AND source_id = ? AND status = 'POSTED' AND is_deleted = 0", [cidA, outSale.insertId]);
    const cogsLog = await q("SELECT status, reason FROM acc_posting_log WHERE company = ? AND source_table = 'dai_outward_cogs' AND source_id = ? ORDER BY id DESC LIMIT 1", [cidA, outSale.insertId]);
    check("4_OUTWARD_SALE_1500_AND_COGS", Boolean(rSale?.voucherId && cogsRows.length === 1), `(cogs=${cogsRows.length}, log=${JSON.stringify(cogsLog[0] || null)})`);

    // 5. Receipt 1500 from customer with bill allocation
    const recV = await voucherService.createVoucher({
      voucherType: "Receipt",
      date: d3,
      narration: "Receipt against sale",
      entries: [
        { ledgerId: compA.bankId, debit: 1500, credit: 0 },
        { ledgerId: compA.custLedgerId, debit: 0, credit: 1500 },
      ],
      allocations: [{ bill_voucher_id: rSale.voucherId, amount: 1500 }],
    }, cidA, fyId, 1);
    check("5_RECEIPT_WITH_ALLOCATION", Boolean(recV?.id));

    // 6. Payment 1000 to supplier
    const payV = await voucherService.createVoucher({
      voucherType: "Payment",
      date: d3,
      narration: "Payment to supplier",
      entries: [
        { ledgerId: compA.suppLedgerId, debit: 1000, credit: 0 },
        { ledgerId: compA.bankId, debit: 0, credit: 1000 },
      ],
      allocations: [{ bill_voucher_id: rPur.voucherId, amount: 1000 }],
    }, cidA, fyId, 1);
    check("6_PAYMENT_TO_SUPPLIER", Boolean(payV?.id));

    // 7. Sale return of 1 packet (CRN + COGS reversal)
    const retRes = await helper.runInTransaction((txQ) => stockPostingService.postOutwardReturn(txQ, { outwardId: outSale.insertId, returnAmount: 1500, returnDate: d4, companyId: cidA, userId: 1 }));
    check("7_SALE_RETURN_CRN_COGS", Boolean(retRes?.voucherId));

    // 8. Expense voucher 100
    const expV = await voucherService.createVoucher({
      voucherType: "Expense",
      date: d4,
      narration: "Office expense",
      entries: [
        { ledgerId: compA.expId, debit: 100, credit: 0 },
        { ledgerId: compA.cashId, debit: 0, credit: 100 },
      ],
    }, cidA, fyId, 1);
    check("8_EXPENSE_VOUCHER_100", Boolean(expV?.id));

    // 9. Cheque received and cleared
    const chq = await chequeService.createCheque(cidA, {
      cheque_no: "CHQ-E2E-1",
      bank_ledger_id: compA.bankId,
      party_ledger_id: compA.custLedgerId,
      amount: 500,
      cheque_date: d4,
      type: "received",
    }, 1);
    const chqClr = await chequeService.clearCheque(cidA, chq.id, { clear_date: d4, fy_id: fyId }, 1);
    check("9_CHEQUE_RECEIVE_AND_CLEAR", Boolean(chqClr?.voucher_id));

    // 10. Month-end depreciation
    const faGrp = compA.gMap["Fixed Assets"] || compA.gMap["Capital Account"];
    const faLedgerId = await compA.insLedger("Test Office Equipment", faGrp);
    await phaseR3Service.saveFixedAsset(cidA, {
      name: "Laser Scanner",
      group_ledger_id: faLedgerId,
      purchase_date: d1,
      cost: 1200,
      salvage_value: 0,
      useful_life_months: 12,
      method: "SLM",
      rate_percent: 100,
    });
    const depRes = await phaseR3Service.postMonthlyDepreciation(cidA, depMonth, fyId, 1);
    check("10_DEPRECIATION_POSTED", Boolean(depRes?.voucher_id));

    // 11. Period lock rejects new voucher
    await periodLockService.setPeriodLock(cidA, { lockUptoDate: dLock, reason: "E2E Lock" }, 1);
    let lockRejected = false;
    try {
      await voucherService.createVoucher({
        voucherType: "Journal",
        date: d5,
        narration: "After lock",
        entries: [
          { ledgerId: compA.cashId, debit: 50, credit: 0 },
          { ledgerId: compA.capId, debit: 0, credit: 50 },
        ],
      }, cidA, fyId, 1);
    } catch (_) {
      lockRejected = true;
    }
    check("11_PERIOD_LOCK_REJECTS", lockRejected);

    // 12. Cross-report consistency: TB = 0, BS = 0, Stock-in-hand = Valuation, Party Ledger = Ageing, Tenant B = 0
    const tb = await trialBalanceService.getTrialBalance(cidA, fyId, fyStart, fyEnd);
    const tbDiff = Number(tb?.difference ?? (Number(tb?.totals?.closing_debit || 0) - Number(tb?.totals?.closing_credit || 0)));
    const bs = await financialStatementsService.getBalanceSheet(cidA, fyId, fyEnd);
    const bsDiff = Number(bs?.difference || 0);
    const val = await stockValuationService.getStockValuationReport(cidA, fyEnd);
    const ageing = await billAllocationService.getAgeingReport(cidA, fyEnd, fyId);
    const partyStmt = await voucherReportsService.getPartyLedgerReport(cidA, compA.custLedgerId, fyStart, fyEnd, fyId);
    const tbB = await trialBalanceService.getTrialBalance(cidB, fyId, fyStart, fyEnd);

    const reconOk =
      Math.abs(tbDiff) < 0.01 &&
      Math.abs(bsDiff) < 0.01 &&
      Number(val?.totals?.total_value || 0) === 6000 &&
      Math.abs(Number(ageing?.difference || 0)) < 0.01 &&
      Number(tbB?.totals?.closing_debit || 0) === 0 &&
      Boolean(partyStmt);
    check("12_REPORTS_CONSISTENT_AND_ISOLATED", reconOk, `(tbDiff=${tbDiff}, bsDiff=${bsDiff}, val=${val?.totals?.total_value}, ageDiff=${ageing?.difference})`);

    return { pass, fail };
  } finally {
    await cleanupCompany(cidA);
    await cleanupCompany(cidB);
  }
}

module.exports = { runE2ETests };
