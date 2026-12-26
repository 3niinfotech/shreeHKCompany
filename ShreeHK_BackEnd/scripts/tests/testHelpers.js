const db = require("../../connection.js");
const { metaQuery } = require("../../tenantHelper.js");
const accountGroupLedgerService = require("../../services/accounting/accountGroupLedgerService.js");

const q = (s, p = []) => new Promise((r, j) => db.query(s, p, (e, x) => (e ? j(e) : r(x))));

async function cleanupCompany(cid) {
  await q("DELETE FROM acc_voucher_entry WHERE voucher_id IN (SELECT id FROM acc_voucher WHERE company = ?)", [cid]).catch(() => {});
  await q("DELETE FROM acc_voucher_allocation WHERE company = ?", [cid]).catch(() => {});
  await q("DELETE FROM acc_voucher_source_packet WHERE company = ?", [cid]).catch(() => {});
  await q("DELETE FROM acc_karigar_receive WHERE company = ?", [cid]).catch(() => {});
  await q("DELETE FROM acc_karigar_job WHERE company = ?", [cid]).catch(() => {});
  await q("DELETE FROM acc_einvoice WHERE company = ?", [cid]).catch(() => {});
  await q("DELETE FROM acc_company_gst WHERE company = ?", [cid]).catch(() => {});
  await q("DELETE FROM acc_cheque WHERE company = ?", [cid]).catch(() => {});
  await q("DELETE FROM acc_asset_depreciation_runs WHERE company = ?", [cid]).catch(() => {});
  await q("DELETE FROM acc_fixed_assets WHERE company = ?", [cid]).catch(() => {});
  await q("DELETE FROM acc_voucher WHERE company = ?", [cid]).catch(() => {});
  await q("DELETE FROM acc_voucher_counters WHERE company = ?", [cid]).catch(() => {});
  await q("DELETE FROM acc_posting_log WHERE company = ?", [cid]).catch(() => {});
  await q("DELETE FROM acc_period_lock WHERE company = ?", [cid]).catch(() => {});
  await q("DELETE FROM acc_ledger_opening_balances WHERE company_id = ?", [cid]).catch(() => {});
  await q("DELETE FROM acc_ledgers WHERE company_id = ?", [cid]).catch(() => {});
  await q("DELETE FROM acc_group WHERE company = ?", [cid]).catch(() => {});
  await q("DELETE FROM acc_company_settings WHERE company_id = ?", [cid]).catch(() => {});
  await q("DELETE FROM dai_inward_item WHERE company = ?", [cid]).catch(() => {});
  await q("DELETE FROM dai_inward WHERE company = ?", [cid]).catch(() => {});
  await q("DELETE FROM dai_outward_item WHERE company = ?", [cid]).catch(() => {});
  await q("DELETE FROM dai_outward WHERE company = ?", [cid]).catch(() => {});
  await q("DELETE FROM dai_product WHERE company = ?", [cid]).catch(() => {});
  await q("DELETE FROM dai_party WHERE company = ?", [cid]).catch(() => {});
}

async function getActiveFy() {
  const [fyRow] = await metaQuery(
    "SELECT id, fromDate, toDate FROM company_year WHERE (deleted = 0 OR deleted IS NULL) ORDER BY id DESC LIMIT 1"
  );
  if (!fyRow) throw new Error("No active company_year row found");
  const fyStart = new Date(fyRow.fromDate).toISOString().slice(0, 10);
  const fyEnd = new Date(fyRow.toDate).toISOString().slice(0, 10);
  const addDays = (d, n) => new Date(new Date(d).getTime() + n * 86400000).toISOString().slice(0, 10);
  return { fyId: fyRow.id, fyStart, fyEnd, addDays };
}

async function setupBaseCompany(cid) {
  await cleanupCompany(cid);
  await accountGroupLedgerService.getGroupTree(cid);
  const groups = await q("SELECT id, name FROM acc_group WHERE company = ?", [cid]);
  const gMap = Object.fromEntries(groups.map((g) => [g.name, g.id]));
  const insLedger = async (name, grpId, partyId = null) => {
    const r = await q(
      "INSERT INTO acc_ledgers (company_id, name, group_id, party_id, is_system) VALUES (?, ?, ?, ?, 0)",
      [cid, name, grpId, partyId]
    );
    return r.insertId;
  };
  const capGrp = gMap["Capital Account"] || gMap["Capital"] || groups.find((g) => /capital/i.test(g.name))?.id;
  const cashId = await insLedger("Test Cash", gMap["Cash-in-hand"]);
  const bankId = await insLedger("Test Bank", gMap["Bank Accounts"]);
  const capId = await insLedger("Test Capital", capGrp);
  const expId = await insLedger("Test Office Expense", gMap["Indirect Expenses"]);

  const pCust = await q("INSERT INTO dai_party (company, name, type) VALUES (?, 'Test Customer', 'customer')", [cid]);
  const pSupp = await q("INSERT INTO dai_party (company, name, type) VALUES (?, 'Test Supplier', 'supplier')", [cid]);
  const custLedgerId = await insLedger("Test Customer", gMap["Sundry Debtors"], pCust.insertId);
  const suppLedgerId = await insLedger("Test Supplier", gMap["Sundry Creditors"], pSupp.insertId);

  return {
    gMap,
    cashId,
    bankId,
    capId,
    expId,
    custPartyId: pCust.insertId,
    suppPartyId: pSupp.insertId,
    custLedgerId,
    suppLedgerId,
    insLedger,
  };
}

module.exports = { q, cleanupCompany, getActiveFy, setupBaseCompany };
