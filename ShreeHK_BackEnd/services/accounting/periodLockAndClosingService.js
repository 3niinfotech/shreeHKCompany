const connection = require("../../connection.js");
const helper = require("../../helper.js");
const { logAuditInTx } = require("../auditIntegration.js");
const trialBalanceService = require("./trialBalanceService.js");
const { toCents, subCents, centsToNumber } = require("../../utils/moneyMath.js");

const queryAsync = (sql, params = []) =>
  new Promise((resolve, reject) => connection.query(sql, params, (err, rows) => (err ? reject(err) : resolve(rows))));

function toYmd(val) {
  if (!val) return null;
  if (val instanceof Date) {
    const y = val.getFullYear();
    const m = String(val.getMonth() + 1).padStart(2, "0");
    const d = String(val.getDate()).padStart(2, "0");
    return `${y}-${m}-${d}`;
  }
  const s = String(val).slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null;
}

async function getPeriodLock(companyId, qFn = queryAsync) {
  const rows = await qFn(
    `SELECT company, DATE_FORMAT(lock_upto_date, '%Y-%m-%d') AS lock_upto_date, locked_by, locked_at, reason
     FROM acc_period_lock
     WHERE company = ? LIMIT 1`,
    [Number(companyId)]
  );
  if (!rows.length) {
    return { company_id: Number(companyId), lock_upto_date: null, locked_by: null, locked_at: null, reason: null };
  }
  const r = rows[0];
  return {
    company_id: Number(companyId),
    lock_upto_date: r.lock_upto_date || null,
    locked_by: r.locked_by || null,
    locked_at: r.locked_at || null,
    reason: r.reason || null,
  };
}

async function setPeriodLock(companyId, { lockUptoDate = null, reason = null }, userId = null) {
  const cleanDate = lockUptoDate ? toYmd(lockUptoDate) : null;
  if (lockUptoDate && !cleanDate) {
    const err = new Error("Invalid lock_upto_date (expected YYYY-MM-DD)");
    err.statusCode = 400;
    throw err;
  }
  return helper.runInTransaction(async (q) => {
    const prev = await getPeriodLock(companyId, q);
    await q(
      `INSERT INTO acc_period_lock (company, lock_upto_date, locked_by, locked_at, reason)
       VALUES (?, ?, ?, ${cleanDate ? "NOW()" : "NULL"}, ?)
       ON DUPLICATE KEY UPDATE
         lock_upto_date = VALUES(lock_upto_date),
         locked_by = VALUES(locked_by),
         locked_at = VALUES(locked_at),
         reason = VALUES(reason)`,
      [Number(companyId), cleanDate, userId || null, reason ? String(reason).slice(0, 255) : null]
    );

    const next = await getPeriodLock(companyId, q);
    await logAuditInTx(q, {
      actionType: prev.lock_upto_date ? "UPDATE" : "CREATE",
      moduleName: "Accounting Period Lock",
      recordId: Number(companyId),
      recordReference: cleanDate ? `Locked <= ${cleanDate}` : "Lock lifted",
      oldValue: prev,
      newValue: next,
      companyId: Number(companyId),
    });
    return next;
  });
}

async function assertNotPeriodLocked(companyId, dateStr, qFn = queryAsync) {
  const clean = toYmd(dateStr);
  if (!clean) return;
  const lock = await getPeriodLock(companyId, qFn);
  if (lock.lock_upto_date && clean <= lock.lock_upto_date) {
    const err = new Error(`Period is locked up to ${lock.lock_upto_date}`);
    err.statusCode = 400;
    throw err;
  }
}

async function listCashClosings(companyId, { ledgerId = null, fromDate = null, toDate = null } = {}) {
  const params = [Number(companyId)];
  let where = "c.company = ? AND c.is_deleted = 0";
  if (ledgerId) {
    where += " AND c.ledger_id = ?";
    params.push(Number(ledgerId));
  }
  if (fromDate) {
    where += " AND c.closing_date >= ?";
    params.push(fromDate);
  }
  if (toDate) {
    where += " AND c.closing_date <= ?";
    params.push(toDate);
  }
  return queryAsync(
    `SELECT c.id, c.company, c.ledger_id, l.name AS ledger_name,
            DATE_FORMAT(c.closing_date, '%Y-%m-%d') AS closing_date,
            c.system_balance, c.physical_count, c.difference, c.notes,
            c.created_by, c.updated_by, c.created_at, c.updated_at
     FROM acc_cash_closing c
     INNER JOIN acc_ledgers l ON l.id = c.ledger_id AND l.company_id = c.company
     WHERE ${where}
     ORDER BY c.closing_date DESC, c.id DESC`,
    params
  );
}

async function createCashClosing(companyId, { ledgerId, closingDate, physicalCount, notes = null, fyId = 0 }, userId = null) {
  const lid = Number(ledgerId);
  const cDate = toYmd(closingDate);
  if (!lid || !cDate) {
    const err = new Error("Valid ledger_id and closing_date (YYYY-MM-DD) are required");
    err.statusCode = 400;
    throw err;
  }

  const ledRows = await queryAsync(
    `SELECT l.id, g.name AS group_name
     FROM acc_ledgers l
     INNER JOIN acc_group g ON g.id = l.group_id AND g.company = l.company_id
     WHERE l.id = ? AND l.company_id = ? AND l.is_deleted = 0 LIMIT 1`,
    [lid, Number(companyId)]
  );
  if (!ledRows.length || !["cash-in-hand", "bank accounts"].includes(String(ledRows[0].group_name || "").trim().toLowerCase())) {
    const err = new Error("Cash closing ledger must belong to Cash-in-hand or Bank Accounts");
    err.statusCode = 400;
    throw err;
  }

  const dup = await queryAsync(
    `SELECT id FROM acc_cash_closing WHERE company = ? AND ledger_id = ? AND closing_date = ? AND is_deleted = 0 LIMIT 1`,
    [Number(companyId), lid, cDate]
  );
  if (dup.length) {
    const err = new Error(`Cash closing already exists for this ledger on ${cDate}`);
    err.statusCode = 409;
    throw err;
  }

  const drill = await trialBalanceService.getLedgerDrilldown(Number(companyId), lid, Number(fyId) || 0, null, cDate);
  const sysCents = (drill.closing_side === "Cr" ? -1n : 1n) * toCents(drill.closing_balance);
  const physCents = toCents(physicalCount);
  const diffCents = subCents(physCents, sysCents);

  const ins = await queryAsync(
    `INSERT INTO acc_cash_closing (company, ledger_id, closing_date, system_balance, physical_count, difference, notes, created_by, is_deleted)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0)`,
    [
      Number(companyId),
      lid,
      cDate,
      centsToNumber(sysCents),
      centsToNumber(physCents),
      centsToNumber(diffCents),
      notes ? String(notes).slice(0, 255) : null,
      userId || null,
    ]
  );

  return {
    id: ins.insertId,
    ledger_id: lid,
    closing_date: cDate,
    system_balance: centsToNumber(sysCents),
    physical_count: centsToNumber(physCents),
    difference: centsToNumber(diffCents),
    notes: notes || null,
  };
}

async function updateCashClosing(companyId, id, { physicalCount, notes = null }, userId = null) {
  const rows = await queryAsync(
    `SELECT id, ledger_id, DATE_FORMAT(closing_date, '%Y-%m-%d') AS closing_date, system_balance
     FROM acc_cash_closing WHERE id = ? AND company = ? AND is_deleted = 0 LIMIT 1`,
    [Number(id), Number(companyId)]
  );
  if (!rows.length) {
    const err = new Error("Cash closing record not found");
    err.statusCode = 404;
    throw err;
  }
  const sysCents = toCents(rows[0].system_balance);
  const physCents = toCents(physicalCount);
  const diffCents = subCents(physCents, sysCents);

  await queryAsync(
    `UPDATE acc_cash_closing
     SET physical_count = ?, difference = ?, notes = ?, updated_by = ?
     WHERE id = ? AND company = ?`,
    [
      centsToNumber(physCents),
      centsToNumber(diffCents),
      notes ? String(notes).slice(0, 255) : null,
      userId || null,
      Number(id),
      Number(companyId),
    ]
  );

  return {
    id: Number(id),
    system_balance: centsToNumber(sysCents),
    physical_count: centsToNumber(physCents),
    difference: centsToNumber(diffCents),
    notes: notes || null,
  };
}

module.exports = {
  getPeriodLock,
  setPeriodLock,
  assertNotPeriodLocked,
  listCashClosings,
  createCashClosing,
  updateCashClosing,
};
