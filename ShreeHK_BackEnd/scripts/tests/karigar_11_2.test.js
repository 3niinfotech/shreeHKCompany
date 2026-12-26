const karigarService = require("../../services/accounting/karigarService.js");
const trialBalanceService = require("../../services/accounting/trialBalanceService.js");
const { q, cleanupCompany, getActiveFy, setupBaseCompany } = require("./testHelpers.js");

async function runKarigar112Tests() {
  const cidA = 99961;
  const cidB = 99962;
  let pass = 0;
  let fail = 0;
  const check = (name, ok, extra = "") => {
    if (ok) pass++;
    else fail++;
    console.log(`[11.2] ${name}: ${ok ? "PASS" : "FAIL"}${extra ? " " + extra : ""}`);
  };

  try {
    const { fyId, fyStart, fyEnd, addDays } = await getActiveFy();
    const d1 = addDays(fyStart, 2);
    const d2 = addDays(fyStart, 5);
    const compA = await setupBaseCompany(cidA);
    await setupBaseCompany(cidB);

    // 1. Flag OFF -> job saves with 0 vouchers
    await q("INSERT INTO acc_company_settings (company_id, accounting_posting_enabled, accounting_perpetual_enabled, karigar_posting_enabled) VALUES (?, 1, 1, 0)", [cidA]);
    const jOff = await karigarService.issueJob(cidA, { karigar_ledger_id: compA.suppLedgerId, issue_date: d1, issued_carat: 2.0, issued_cost: 1000, fy_id: fyId }, 1);
    check("1_FLAG_OFF_NO_VOUCHER", Boolean(jOff.id && jOff.issue_voucher_id === null));

    // Enable karigar_posting_enabled
    await q("UPDATE acc_company_settings SET karigar_posting_enabled = 1 WHERE company_id = ?", [cidA]);

    // 2. Issue posts WIP Dr / Stock-in-hand Cr
    const jOn = await karigarService.issueJob(cidA, { karigar_ledger_id: compA.suppLedgerId, issue_date: d1, issued_carat: 2.0, issued_cost: 1000, fy_id: fyId }, 1);
    check("2_ISSUE_POSTS_WIP", Boolean(jOn.issue_voucher_id));

    // 3. Over-receive rejected
    let overErr = false;
    try {
      await karigarService.receiveJob(cidA, jOn.id, { receive_date: d2, received_carat: 2.5, labour_amount: 100, fy_id: fyId }, 1);
    } catch (_) {
      overErr = true;
    }
    check("3_OVER_RECEIVE_REJECTED", overErr);

    // 4. Receive with weight loss & labour
    const rec = await karigarService.receiveJob(cidA, jOn.id, { receive_date: d2, received_carat: 1.6, labour_amount: 200, fy_id: fyId }, 1);
    check("4_RECEIVE_WITH_LOSS_AND_LABOUR", rec.status === "CLOSED" && rec.weight_loss_carat === 0.4 && Boolean(rec.voucher_id));

    // 5. Trial Balance diff = 0 & Tenant A vs B
    const tbA = await trialBalanceService.getTrialBalance(cidA, fyId, fyStart, fyEnd);
    const tbDiff = Number(tbA?.difference ?? (Number(tbA?.totals?.closing_debit || 0) - Number(tbA?.totals?.closing_credit || 0)));
    const jobsB = await karigarService.listJobs(cidB);
    check("5_TB_ZERO_AND_TENANT_AB", Math.abs(tbDiff) < 0.01 && jobsB.length === 0);

    // 6. Cancel reverses posted vouchers
    const jCan = await karigarService.issueJob(cidA, { karigar_ledger_id: compA.suppLedgerId, issue_date: d1, issued_carat: 1.0, issued_cost: 500, fy_id: fyId }, 1);
    await karigarService.cancelJob(cidA, jCan.id, 1);
    const [vRow] = await q("SELECT status FROM acc_voucher WHERE id = ?", [jCan.issue_voucher_id]);
    check("6_CANCEL_REVERSES_VOUCHER", vRow?.status === "REVERSED");

    // 7. Packet link: carat mismatch warning, duplicate link rejected, unlinked list
    const pktRes = await q("INSERT INTO dai_product (company, diamond_no, polish_carat, deleted) VALUES (?, 'KG-PKT-1', 1.250, 0)", [cidA]);
    const pktId = pktRes.insertId;
    const pkts = await karigarService.searchPackets(cidA, "KG-PKT");
    const jLnk1 = await karigarService.issueJob(cidA, { karigar_ledger_id: compA.suppLedgerId, issue_date: d1, issued_carat: 2.0, issued_cost: 400, fy_id: fyId }, 1);
    const recLnk1 = await karigarService.receiveJob(cidA, jLnk1.id, { receive_date: d2, received_carat: 1.5, labour_amount: 50, received_product_id: pktId, fy_id: fyId }, 1);
    const jLnk2 = await karigarService.issueJob(cidA, { karigar_ledger_id: compA.suppLedgerId, issue_date: d1, issued_carat: 2.0, issued_cost: 400, fy_id: fyId }, 1);
    let dupErr = false;
    try {
      await karigarService.receiveJob(cidA, jLnk2.id, { receive_date: d2, received_carat: 1.5, labour_amount: 50, received_product_id: pktId, fy_id: fyId }, 1);
    } catch (e) { dupErr = e.statusCode === 409; }
    let otherCoErr = false;
    try {
      await karigarService.receiveJob(cidB, (await karigarService.issueJob(cidB, { karigar_ledger_id: (await q("SELECT id FROM acc_ledgers WHERE company_id = ? LIMIT 1", [cidB]))[0].id, issue_date: d1, issued_carat: 1.0, issued_cost: 0, fy_id: fyId }, 1)).id, { receive_date: d2, received_carat: 1.0, received_product_id: pktId, fy_id: fyId }, 1);
    } catch (_) { otherCoErr = true; }
    const unlinked = await karigarService.listUnlinkedReceives(cidA);
    check(
      "7_PACKET_LINK_MISMATCH_DUP_AND_UNLINKED",
      pkts.some((p) => p.id === pktId) && Boolean(recLnk1.carat_mismatch_warning) && dupErr && otherCoErr && unlinked.length >= 1
    );

    return { pass, fail };
  } finally {
    await cleanupCompany(cidA);
    await cleanupCompany(cidB);
  }
}

module.exports = { runKarigar112Tests };
