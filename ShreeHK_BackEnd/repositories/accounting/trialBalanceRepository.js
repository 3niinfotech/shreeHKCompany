const connection = require("../../connection.js");

function queryAsync(sql, params = []) {
  return new Promise((resolve, reject) => {
    connection.query(sql, params, (err, rows) => (err ? reject(err) : resolve(rows)));
  });
}

async function getAllGroups(companyId) {
  return queryAsync(
    `SELECT id, name, parent_id, nature, is_system
     FROM acc_group
     WHERE company = ? AND (is_deleted = 0 OR is_deleted IS NULL) AND (deleted = 0 OR deleted IS NULL)
     ORDER BY is_system DESC, name ASC`,
    [companyId]
  );
}

/**
 * Single aggregated SQL query for Trial Balance (no N+1).
 * Computes FY opening + pre-period (< from) + period (from..to) per ledger.
 */
async function getTrialBalanceLedgerRows(companyId, fyId, fromDate = null, toDate = null, costCentreId = 0) {
  const hasFy = Number(fyId) > 0;
  const hasCc = Number(costCentreId) > 0;
  const params = [];

  let preDrExpr = "0.00";
  let preCrExpr = "0.00";
  if (fromDate) {
    preDrExpr = "COALESCE(SUM(CASE WHEN v.date < ? THEN ve.debit ELSE 0 END), 0.00)";
    preCrExpr = "COALESCE(SUM(CASE WHEN v.date < ? THEN ve.credit ELSE 0 END), 0.00)";
    params.push(fromDate, fromDate);
  }

  const periodConds = [];
  const periodArgs = [];
  if (fromDate) {
    periodConds.push("v.date >= ?");
    periodArgs.push(fromDate);
  }
  if (toDate) {
    periodConds.push("v.date <= ?");
    periodArgs.push(toDate);
  }
  const periodWhere = periodConds.length ? periodConds.join(" AND ") : "1=1";
  const periodDrExpr = `COALESCE(SUM(CASE WHEN v.id IS NOT NULL AND (${periodWhere}) THEN ve.debit ELSE 0 END), 0.00)`;
  const periodCrExpr = `COALESCE(SUM(CASE WHEN v.id IS NOT NULL AND (${periodWhere}) THEN ve.credit ELSE 0 END), 0.00)`;

  params.push(...periodArgs, ...periodArgs);
  if (hasFy && !hasCc) params.push(Number(fyId));
  if (hasCc) params.push(Number(costCentreId));
  if (hasFy) params.push(Number(fyId));
  params.push(companyId);

  const sql = `
    SELECT l.id AS ledger_id, l.name AS ledger_name, l.code AS ledger_code, l.group_id,
           g.name AS group_name, g.nature AS group_nature,
           ${hasFy && !hasCc ? "COALESCE(ob.opening_debit, 0.00)" : "0.00"} AS fy_opening_debit,
           ${hasFy && !hasCc ? "COALESCE(ob.opening_credit, 0.00)" : "0.00"} AS fy_opening_credit,
           ${preDrExpr} AS pre_debit,
           ${preCrExpr} AS pre_credit,
           ${periodDrExpr} AS period_debit,
           ${periodCrExpr} AS period_credit
    FROM acc_ledgers l
    INNER JOIN acc_group g ON g.id = l.group_id AND g.company = l.company_id
    ${hasFy && !hasCc ? "LEFT JOIN acc_ledger_opening_balances ob ON ob.ledger_id = l.id AND ob.company_id = l.company_id AND ob.year_id = ? AND ob.is_deleted = 0" : ""}
    LEFT JOIN acc_voucher_entry ve ON ve.ledger_id = l.id AND ve.company = l.company_id AND ve.is_deleted = 0 ${hasCc ? "AND ve.cost_centre_id = ?" : ""}
    LEFT JOIN acc_voucher v ON v.id = ve.voucher_id AND v.company = ve.company AND v.is_deleted = 0 AND v.status IN ('POSTED', 'REVERSED') ${hasFy ? "AND v.fy_id = ?" : ""}
    WHERE l.company_id = ? AND l.is_deleted = 0
      AND (ve.id IS NULL OR v.id IS NOT NULL)
    GROUP BY l.id, l.name, l.code, l.group_id, g.name, g.nature${hasFy && !hasCc ? ", ob.opening_debit, ob.opening_credit" : ""}
    ORDER BY g.name ASC, l.name ASC
  `;

  return queryAsync(sql, params);
}

async function getLedgerVouchers(companyId, ledgerId, fyId, fromDate = null, toDate = null) {
  const hasFy = Number(fyId) > 0;
  const ledRows = await queryAsync(
    `SELECT l.id, l.name, l.code, g.name AS group_name, g.nature AS group_nature,
            ${hasFy ? "COALESCE(ob.opening_debit, 0.00)" : "0.00"} AS fy_opening_debit,
            ${hasFy ? "COALESCE(ob.opening_credit, 0.00)" : "0.00"} AS fy_opening_credit
     FROM acc_ledgers l
     INNER JOIN acc_group g ON g.id = l.group_id AND g.company = l.company_id
     ${hasFy ? "LEFT JOIN acc_ledger_opening_balances ob ON ob.ledger_id = l.id AND ob.company_id = l.company_id AND ob.year_id = ? AND ob.is_deleted = 0" : ""}
     WHERE l.id = ? AND l.company_id = ? AND l.is_deleted = 0
     LIMIT 1`,
    hasFy ? [Number(fyId), ledgerId, companyId] : [ledgerId, companyId]
  );
  if (!ledRows.length) return null;

  let preDebit = "0.00";
  let preCredit = "0.00";
  if (fromDate) {
    const preParams = [companyId, ledgerId];
    let preFy = "";
    if (hasFy) {
      preFy = " AND v.fy_id = ?";
      preParams.push(Number(fyId));
    }
    preParams.push(fromDate);
    const preRows = await queryAsync(
      `SELECT COALESCE(SUM(ve.debit), 0.00) AS pre_dr, COALESCE(SUM(ve.credit), 0.00) AS pre_cr
       FROM acc_voucher_entry ve
       INNER JOIN acc_voucher v ON v.id = ve.voucher_id AND v.company = ve.company AND v.is_deleted = 0 AND v.status IN ('POSTED', 'REVERSED')
       WHERE ve.company = ? AND ve.ledger_id = ? AND ve.is_deleted = 0${preFy} AND v.date < ?`,
      preParams
    );
    preDebit = preRows?.[0]?.pre_dr ?? "0.00";
    preCredit = preRows?.[0]?.pre_cr ?? "0.00";
  }

  const vParams = [companyId, ledgerId];
  let vWhere = "";
  if (hasFy) {
    vWhere += " AND v.fy_id = ?";
    vParams.push(Number(fyId));
  }
  if (fromDate) {
    vWhere += " AND v.date >= ?";
    vParams.push(fromDate);
  }
  if (toDate) {
    vWhere += " AND v.date <= ?";
    vParams.push(toDate);
  }

  const vouchers = await queryAsync(
    `SELECT v.id AS voucher_id, v.date, v.voucher_no, v.voucher_type, v.narration, v.status,
            v.invoice_no, v.audit_party_name,
            ve.id AS entry_id, ve.debit, ve.credit
     FROM acc_voucher_entry ve
     INNER JOIN acc_voucher v ON v.id = ve.voucher_id AND v.company = ve.company AND v.is_deleted = 0 AND v.status IN ('POSTED', 'REVERSED')
     WHERE ve.company = ? AND ve.ledger_id = ? AND ve.is_deleted = 0${vWhere}
     ORDER BY v.date ASC, v.id ASC, ve.id ASC`,
    vParams
  );

  const voucherIds = [...new Set(vouchers.map((v) => v.voucher_id))];
  const allEntriesByVoucher = new Map();
  if (voucherIds.length) {
    const placeholders = voucherIds.map(() => "?").join(",");
    const entryRows = await queryAsync(
      `SELECT ve.id AS entry_id, ve.voucher_id, ve.ledger_id, l.name AS ledger_name, ve.debit, ve.credit
       FROM acc_voucher_entry ve
       INNER JOIN acc_ledgers l ON l.id = ve.ledger_id AND l.company_id = ve.company
       WHERE ve.company = ? AND ve.is_deleted = 0 AND ve.voucher_id IN (${placeholders})
       ORDER BY ve.id ASC`,
      [companyId, ...voucherIds]
    );
    for (const er of entryRows) {
      if (!allEntriesByVoucher.has(er.voucher_id)) allEntriesByVoucher.set(er.voucher_id, []);
      allEntriesByVoucher.get(er.voucher_id).push(er);
    }
  }

  const enrichedVouchers = vouchers.map((v) => {
    const allLines = allEntriesByVoucher.get(v.voucher_id) || [];
    const oppositeEntries = allLines.filter((line) => Number(line.entry_id) !== Number(v.entry_id));
    return {
      ...v,
      opposite_entries: oppositeEntries,
    };
  });

  return {
    ledger: ledRows[0],
    preDebit,
    preCredit,
    vouchers: enrichedVouchers,
  };
}

module.exports = {
  getAllGroups,
  getTrialBalanceLedgerRows,
  getLedgerVouchers,
};
