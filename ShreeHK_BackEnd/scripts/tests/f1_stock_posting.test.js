const helper = require("../../helper.js");
const stockPostingService = require("../../services/accounting/stockPostingService.js");
const trialBalanceService = require("../../services/accounting/trialBalanceService.js");
const { q, cleanupCompany, getActiveFy, setupBaseCompany } = require("./testHelpers.js");

async function runF1Tests() {
  const cidA = 99961;
  const cidB = 99962;
  let pass = 0;
  let fail = 0;
  const check = (name, ok, extra = "") => {
    if (ok) pass++;
    else fail++;
    console.log(`[F1] ${name}: ${ok ? "PASS" : "FAIL"}${extra ? " " + extra : ""}`);
  };

  try {
    const { fyId, fyStart, fyEnd, addDays } = await getActiveFy();
    const d1 = addDays(fyStart, 2);
    const d2 = addDays(fyStart, 5);
    const compA = await setupBaseCompany(cidA);
    await setupBaseCompany(cidB);

    // 1. Flag OFF -> identical, no voucher
    await q("INSERT INTO acc_company_settings (company_id, accounting_posting_enabled, accounting_perpetual_enabled, accounting_cogs_enabled) VALUES (?, 0, 0, 0)", [cidA]);
    const inOff = await q("INSERT INTO dai_inward (company, inward_type, party, date, final_amount, entryno) VALUES (?, 'purchase', ?, ?, 500, 'F1-OFF')", [cidA, compA.suppPartyId, d1]);
    const rOff = await helper.runInTransaction((txQ) => stockPostingService.postInward(txQ, { inwardId: inOff.insertId, companyId: cidA, userId: 1 }));
    check("1_FLAG_OFF_IDENTICAL", Boolean(rOff?.skipped && rOff?.reason === "flag_off"));

    // Enable posting (non-perpetual first)
    await q("UPDATE acc_company_settings SET accounting_posting_enabled = 1 WHERE company_id = ?", [cidA]);

    // 2. Inward purchase posting
    const prod1 = await q("INSERT INTO dai_product (sku, company, user, polish_pcs, polish_carat, onhand_pcs, onhand_carat, price, amount, cost, group_type, visibility) VALUES ('F1-P1', ?, 1, 1, 1.000, 1, 1.000, 1500, 1500, 1000, 'single', 1)", [cidA]);
    const inPur = await q("INSERT INTO dai_inward (company, inward_type, party, date, final_amount, entryno, products) VALUES (?, 'purchase', ?, ?, 1000, 'F1-IN1', ?)", [cidA, compA.suppPartyId, d1, String(prod1.insertId)]);
    const rIn = await helper.runInTransaction((txQ) => stockPostingService.postInward(txQ, { inwardId: inPur.insertId, companyId: cidA, userId: 1 }));
    check("2_INWARD_PURCHASE_POSTS", Boolean(rIn?.voucherId));

    // 3. Outward sale posting
    const outSale = await q("INSERT INTO dai_outward (company, type, status, party, date, final_amount, entryno, products) VALUES (?, 'sale', 'on_sale', ?, ?, 1500, 'F1-OUT1', ?)", [cidA, compA.custPartyId, d2, String(prod1.insertId)]);
    const rOut = await helper.runInTransaction((txQ) => stockPostingService.postOutward(txQ, { outwardId: outSale.insertId, companyId: cidA, userId: 1 }));
    check("3_OUTWARD_SALE_POSTS", Boolean(rOut?.voucherId));

    // 4. Missing party skipped + logged
    const inNoParty = await q("INSERT INTO dai_inward (company, inward_type, party, date, final_amount, entryno) VALUES (?, 'purchase', 999999, ?, 500, 'F1-NOPTY')", [cidA, d1]);
    const rNoPty = await helper.runInTransaction((txQ) => stockPostingService.postInward(txQ, { inwardId: inNoParty.insertId, companyId: cidA, userId: 1 }));
    check("4_MISSING_PARTY_SKIPPED", Boolean(rNoPty?.skipped));

    // 5. Savepoint rollback on posting error -> stock still saves
    const inErr = await q("INSERT INTO dai_inward (company, inward_type, party, date, final_amount, entryno) VALUES (?, 'purchase', ?, ?, 700, 'F1-SP')", [cidA, compA.suppPartyId, d1]);
    const spRes = await helper.runInTransaction(async (txQ) => {
      const badQ = async (sql, params) => {
        if (String(sql).includes("INSERT INTO acc_voucher ")) throw new Error("Simulated voucher failure");
        return txQ(sql, params);
      };
      return stockPostingService.postInward(badQ, { inwardId: inErr.insertId, companyId: cidA, userId: 1 });
    });
    const [savedInErr] = await q("SELECT id FROM dai_inward WHERE id = ?", [inErr.insertId]);
    check("5_SAVEPOINT_ROLLBACK_STOCK_SAVES", Boolean(spRes?.failed && savedInErr?.id));

    // 6. Reversal on cancel/delete
    const revOut = await helper.runInTransaction((txQ) => stockPostingService.reverseStockPosting(txQ, { sourceTable: "dai_outward", sourceId: outSale.insertId, companyId: cidA, userId: 1 }));
    check("6_REVERSAL_ON_CANCEL", Boolean(revOut?.reversed));

    // 7. Edit 3x in a row leaves 1 active voucher
    const prodEdit = await q("INSERT INTO dai_product (sku, company, user, polish_pcs, polish_carat, onhand_pcs, onhand_carat, price, amount, cost, group_type, visibility) VALUES ('F1-PE', ?, 1, 1, 1.000, 1, 1.000, 800, 800, 800, 'single', 1)", [cidA]);
    const inEdit = await q("INSERT INTO dai_inward (company, inward_type, party, date, final_amount, entryno, products) VALUES (?, 'purchase', ?, ?, 800, 'F1-ED', ?)", [cidA, compA.suppPartyId, d1, String(prodEdit.insertId)]);
    for (let i = 1; i <= 3; i++) {
      await q("UPDATE dai_inward SET final_amount = ? WHERE id = ?", [800 + i * 10, inEdit.insertId]);
      await helper.runInTransaction((txQ) => stockPostingService.postInward(txQ, { inwardId: inEdit.insertId, companyId: cidA, userId: 1, mode: i === 1 ? "create" : "edit" }));
    }
    const activeEdits = await q("SELECT id FROM acc_voucher WHERE company = ? AND source_table = 'dai_inward' AND source_id = ? AND status = 'POSTED' AND is_reversal = 0 AND is_deleted = 0", [cidA, inEdit.insertId]);
    check("7_EDIT_3X_ONE_ACTIVE", activeEdits.length === 1);

    // 8. Idempotent re-post (same source create called twice)
    const rIdem = await helper.runInTransaction((txQ) => stockPostingService.postInward(txQ, { inwardId: inEdit.insertId, companyId: cidA, userId: 1, mode: "create" }));
    check("8_IDEMPOTENT_REPOST", Boolean(rIdem?.skipped));

    // 9. Import & Export skipped + logged
    const inImp = await q("INSERT INTO dai_inward (company, inward_type, party, date, final_amount, entryno) VALUES (?, 'import', ?, ?, 500, 'F1-IMP')", [cidA, compA.suppPartyId, d1]);
    const outExp = await q("INSERT INTO dai_outward (company, type, status, party, date, final_amount, entryno) VALUES (?, 'export', 'on_sale', ?, ?, 500, 'F1-EXP')", [cidA, compA.custPartyId, d1]);
    const rImp = await helper.runInTransaction((txQ) => stockPostingService.postInward(txQ, { inwardId: inImp.insertId, companyId: cidA, userId: 1 }));
    const rExp = await helper.runInTransaction((txQ) => stockPostingService.postOutward(txQ, { outwardId: outExp.insertId, companyId: cidA, userId: 1 }));
    check("9_IMPORT_EXPORT_SKIPPED", Boolean(rImp?.skipped && rExp?.skipped));

    // 10. on_sale -> close_sale status_change does not repost
    const outSt = await q("INSERT INTO dai_outward (company, type, status, party, date, final_amount, entryno) VALUES (?, 'sale', 'on_sale', ?, ?, 900, 'F1-ST')", [cidA, compA.custPartyId, d2]);
    await helper.runInTransaction((txQ) => stockPostingService.postOutward(txQ, { outwardId: outSt.insertId, companyId: cidA, userId: 1 }));
    const rStChg = await helper.runInTransaction((txQ) => stockPostingService.postOutward(txQ, { outwardId: outSt.insertId, companyId: cidA, userId: 1, mode: "status_change" }));
    check("10_STATUS_CHANGE_NO_REPOST", Boolean(rStChg?.skipped));

    // 11. Memo skipped
    const inMemo = await q("INSERT INTO dai_inward (company, inward_type, party, date, final_amount, entryno) VALUES (?, 'memo', ?, ?, 500, 'F1-MEMO')", [cidA, compA.suppPartyId, d1]);
    const rMemo = await helper.runInTransaction((txQ) => stockPostingService.postInward(txQ, { inwardId: inMemo.insertId, companyId: cidA, userId: 1 }));
    check("11_MEMO_SKIPPED", Boolean(rMemo?.skipped));

    // 12. Date outside FY skipped
    const inOfy = await q("INSERT INTO dai_inward (company, inward_type, party, date, final_amount, entryno) VALUES (?, 'purchase', ?, '2019-05-01', 500, 'F1-OFY')", [cidA, compA.suppPartyId]);
    const rOfy = await helper.runInTransaction((txQ) => stockPostingService.postInward(txQ, { inwardId: inOfy.insertId, companyId: cidA, userId: 1 }));
    check("12_OUTSIDE_FY_SKIPPED", Boolean(rOfy?.skipped));

    // 13. Parallel inward saves in same company succeed with no deadlock
    const inPar1 = await q("INSERT INTO dai_inward (company, inward_type, party, date, final_amount, entryno) VALUES (?, 'purchase', ?, ?, 300, 'F1-PAR1')", [cidA, compA.suppPartyId, d1]);
    const inPar2 = await q("INSERT INTO dai_inward (company, inward_type, party, date, final_amount, entryno) VALUES (?, 'purchase', ?, ?, 400, 'F1-PAR2')", [cidA, compA.suppPartyId, d1]);
    const [rp1, rp2] = await Promise.all([
      helper.runInTransaction((txQ) => stockPostingService.postInward(txQ, { inwardId: inPar1.insertId, companyId: cidA, userId: 1 })),
      helper.runInTransaction((txQ) => stockPostingService.postInward(txQ, { inwardId: inPar2.insertId, companyId: cidA, userId: 1 })),
    ]);
    check("13_PARALLEL_INWARD_NO_DEADLOCK", Boolean(rp1?.voucherId && rp2?.voucherId));

    // 14. Tenant A vs B isolation
    const tbB = await trialBalanceService.getTrialBalance(cidB, fyId, fyStart, fyEnd);
    const bHasZero = Number(tbB?.totals?.closing_debit || 0) === 0 && Number(tbB?.totals?.closing_credit || 0) === 0;
    check("14_TENANT_A_VS_B_ISOLATED", bHasZero);

    // 15. Trial Balance diff = 0
    const tbA = await trialBalanceService.getTrialBalance(cidA, fyId, fyStart, fyEnd);
    const tbDiff = Number(tbA?.difference ?? (Number(tbA?.totals?.closing_debit || 0) - Number(tbA?.totals?.closing_credit || 0)));
    check("15_TRIAL_BALANCE_DIFF_ZERO", Math.abs(tbDiff) < 0.01);

    return { pass, fail };
  } finally {
    await cleanupCompany(cidA);
    await cleanupCompany(cidB);
  }
}

module.exports = { runF1Tests };
