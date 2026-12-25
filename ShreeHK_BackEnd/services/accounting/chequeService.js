const connection = require("../../connection.js");
const helper = require("../../helper.js");
const periodLockService = require("./periodLockAndClosingService.js");
const voucherService = require("./voucherService.js");
const { toCents, centsToNumber } = require("../../utils/moneyMath.js");

const queryAsync = (sql, params = []) =>
  new Promise((resolve, reject) => connection.query(sql, params, (err, rows) => (err ? reject(err) : resolve(rows))));

async function listCheques(companyId, { status = null, type = null, pdcOnly = false, asOn = null } = {}) {
  const params = [Number(companyId)];
  let where = "c.company = ? AND c.is_deleted = 0";
  if (status) {
    where += " AND c.status = ?";
    params.push(String(status).toLowerCase());
  }
  if (type) {
    where += " AND c.type = ?";
    params.push(String(type).toLowerCase());
  }
  if (pdcOnly) {
    const refDate = asOn || new Date().toISOString().slice(0, 10);
    where += " AND c.status = 'pending' AND c.cheque_date > ?";
    params.push(refDate);
  }
  return queryAsync(
    `SELECT c.id, c.company, c.cheque_no, c.bank_ledger_id, bl.name AS bank_ledger_name,
            c.party_ledger_id, pl.name AS party_ledger_name, c.amount,
            DATE_FORMAT(c.cheque_date, '%Y-%m-%d') AS cheque_date,
            c.type, c.status, c.voucher_id, v.voucher_no, c.notes, c.created_at
     FROM acc_cheque c
     INNER JOIN acc_ledgers bl ON bl.id = c.bank_ledger_id AND bl.company_id = c.company
     INNER JOIN acc_ledgers pl ON pl.id = c.party_ledger_id AND pl.company_id = c.company
     LEFT JOIN acc_voucher v ON v.id = c.voucher_id AND v.company = c.company
     WHERE ${where}
     ORDER BY c.cheque_date ASC, c.id DESC`,
    params
  );
}

async function createCheque(companyId, { cheque_no, bank_ledger_id, party_ledger_id, amount, cheque_date, type, notes = null }, userId = null) {
  const cNo = String(cheque_no || "").trim();
  const cDate = String(cheque_date || "").slice(0, 10);
  const cType = String(type || "").toLowerCase();
  const amtCents = toCents(amount);
  if (!cNo || !/^\d{4}-\d{2}-\d{2}$/.test(cDate) || !["received", "issued"].includes(cType) || amtCents <= 0n) {
    throw Object.assign(new Error("Valid cheque_no, cheque_date, type (received/issued), and amount > 0 are required"), { statusCode: 400 });
  }
  const bRows = await queryAsync(
    `SELECT l.id, g.name AS group_name FROM acc_ledgers l INNER JOIN acc_group g ON g.id = l.group_id AND g.company = l.company_id
     WHERE l.id = ? AND l.company_id = ? AND l.is_deleted = 0 LIMIT 1`,
    [Number(bank_ledger_id), Number(companyId)]
  );
  if (!bRows.length || !["cash-in-hand", "bank accounts"].includes(String(bRows[0].group_name).trim().toLowerCase())) {
    throw Object.assign(new Error("Bank ledger must belong to Cash-in-hand or Bank Accounts"), { statusCode: 400 });
  }
  const pRows = await queryAsync(
    `SELECT l.id, g.name AS group_name FROM acc_ledgers l INNER JOIN acc_group g ON g.id = l.group_id AND g.company = l.company_id
     WHERE l.id = ? AND l.company_id = ? AND l.is_deleted = 0 LIMIT 1`,
    [Number(party_ledger_id), Number(companyId)]
  );
  if (!pRows.length || !["sundry debtors", "sundry creditors"].includes(String(pRows[0].group_name).trim().toLowerCase())) {
    throw Object.assign(new Error("Party ledger must belong to Sundry Debtors or Sundry Creditors"), { statusCode: 400 });
  }

  const ins = await queryAsync(
    `INSERT INTO acc_cheque (company, cheque_no, bank_ledger_id, party_ledger_id, amount, cheque_date, type, status, notes, created_by, is_deleted)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, 0)`,
    [Number(companyId), cNo, Number(bank_ledger_id), Number(party_ledger_id), centsToNumber(amtCents), cDate, cType, notes ? String(notes).slice(0, 255) : null, userId || null]
  );
  return { id: ins.insertId, cheque_no: cNo, status: "pending", voucher_id: null };
}

async function clearCheque(companyId, chequeId, { clear_date = null, fy_id = 0 } = {}, userId = null) {
  const row = await helper.runInTransaction(async (q) => {
    const rows = await q(`SELECT * FROM acc_cheque WHERE id = ? AND company = ? AND is_deleted = 0 FOR UPDATE`, [Number(chequeId), Number(companyId)]);
    if (!rows.length) throw Object.assign(new Error("Cheque not found"), { statusCode: 404 });
    const chq = rows[0];
    if (chq.status !== "pending") {
      throw Object.assign(new Error(`Cannot clear cheque in status '${chq.status}'`), { statusCode: 400 });
    }
    const cDate = clear_date || new Date(chq.cheque_date).toISOString().slice(0, 10);
    await periodLockService.assertNotPeriodLocked(companyId, cDate, q);
    return { chq, cDate };
  });

  const { chq, cDate } = row;
  const amt = Number(chq.amount);
  const vType = chq.type === "received" ? "Receipt" : "Payment";
  const entries =
    chq.type === "received"
      ? [{ ledgerId: chq.bank_ledger_id, debit: amt, credit: 0 }, { ledgerId: chq.party_ledger_id, debit: 0, credit: amt }]
      : [{ ledgerId: chq.party_ledger_id, debit: amt, credit: 0 }, { ledgerId: chq.bank_ledger_id, debit: 0, credit: amt }];

  const vRes = await voucherService.createVoucher(
    { voucherType: vType, date: cDate, narration: `Cheque #${chq.cheque_no} cleared`, entries, skipApproval: true },
    Number(companyId),
    Number(fy_id) || 0,
    userId
  );

  await queryAsync(
    `UPDATE acc_cheque SET status = 'cleared', voucher_id = ? WHERE id = ? AND company = ?`,
    [vRes.id, Number(chequeId), Number(companyId)]
  );
  return { id: Number(chequeId), status: "cleared", voucher_id: vRes.id, voucher_no: vRes.voucher_no };
}

async function bounceCheque(companyId, chequeId, { reason = null } = {}, userId = null) {
  const rows = await queryAsync(`SELECT * FROM acc_cheque WHERE id = ? AND company = ? AND is_deleted = 0 LIMIT 1`, [Number(chequeId), Number(companyId)]);
  if (!rows.length) throw Object.assign(new Error("Cheque not found"), { statusCode: 404 });
  const chq = rows[0];
  if (chq.status === "bounced" || chq.status === "cancelled") {
    throw Object.assign(new Error(`Cheque is already '${chq.status}'`), { statusCode: 400 });
  }

  let reversalId = null;
  if (chq.status === "cleared" && chq.voucher_id) {
    const rev = await voucherService.reverseVoucher(chq.voucher_id, Number(companyId), userId);
    reversalId = rev.id;
  }

  await queryAsync(
    `UPDATE acc_cheque SET status = 'bounced', notes = COALESCE(?, notes) WHERE id = ? AND company = ?`,
    [reason ? String(reason).slice(0, 255) : null, Number(chequeId), Number(companyId)]
  );
  return { id: Number(chequeId), status: "bounced", reversal_voucher_id: reversalId };
}

async function cancelCheque(companyId, chequeId) {
  const rows = await queryAsync(`SELECT status FROM acc_cheque WHERE id = ? AND company = ? AND is_deleted = 0 LIMIT 1`, [Number(chequeId), Number(companyId)]);
  if (!rows.length) throw Object.assign(new Error("Cheque not found"), { statusCode: 404 });
  if (rows[0].status !== "pending") throw Object.assign(new Error("Only pending cheques can be cancelled"), { statusCode: 400 });
  await queryAsync(`UPDATE acc_cheque SET status = 'cancelled' WHERE id = ? AND company = ?`, [Number(chequeId), Number(companyId)]);
  return { id: Number(chequeId), status: "cancelled" };
}

module.exports = {
  listCheques,
  createCheque,
  clearCheque,
  bounceCheque,
  cancelCheque,
};
