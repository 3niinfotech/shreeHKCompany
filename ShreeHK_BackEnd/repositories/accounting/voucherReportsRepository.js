const connection = require("../../connection.js");

function queryAsync(sql, params = []) {
  return new Promise((resolve, reject) => {
    connection.query(sql, params, (err, rows) => (err ? reject(err) : resolve(rows)));
  });
}

async function getDayBookRows(companyId, fyId = 0, fromDate = null, toDate = null, voucherType = null) {
  const params = [companyId];
  let where = "v.company = ? AND v.is_deleted = 0 AND v.status IN ('POSTED', 'REVERSED')";

  if (Number(fyId) > 0) {
    where += " AND v.fy_id = ?";
    params.push(Number(fyId));
  }
  if (fromDate) {
    where += " AND v.date >= ?";
    params.push(fromDate);
  }
  if (toDate) {
    where += " AND v.date <= ?";
    params.push(toDate);
  }
  if (voucherType && String(voucherType).trim()) {
    where += " AND v.voucher_type = ?";
    params.push(String(voucherType).trim());
  }

  return queryAsync(
    `SELECT v.id AS voucher_id, DATE_FORMAT(v.date, '%Y-%m-%d') AS date,
            v.voucher_no, v.voucher_type, v.narration, v.status, v.is_reversal,
            ve.id AS entry_id, ve.ledger_id, l.name AS ledger_name,
            ve.debit, ve.credit
     FROM acc_voucher v
     INNER JOIN acc_voucher_entry ve ON ve.voucher_id = v.id AND ve.company = v.company AND ve.is_deleted = 0
     INNER JOIN acc_ledgers l ON l.id = ve.ledger_id AND l.company_id = ve.company
     WHERE ${where}
     ORDER BY v.date ASC, v.id ASC, ve.id ASC`,
    params
  );
}

async function getCashBankLedgers(companyId) {
  return queryAsync(
    `SELECT l.id, l.name, l.code, g.name AS group_name
     FROM acc_ledgers l
     INNER JOIN acc_group g ON g.id = l.group_id AND g.company = l.company_id
     WHERE l.company_id = ? AND l.is_deleted = 0
       AND (g.is_deleted = 0 OR g.is_deleted IS NULL)
       AND LOWER(TRIM(g.name)) IN ('cash-in-hand', 'bank accounts')
     ORDER BY g.name ASC, l.name ASC`,
    [companyId]
  );
}

module.exports = {
  getDayBookRows,
  getCashBankLedgers,
};
