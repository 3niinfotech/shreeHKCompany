const connection = require("../../connection.js");

function queryAsync(sql, params = []) {
  return new Promise((resolve, reject) => {
    connection.query(sql, params, (err, rows) => (err ? reject(err) : resolve(rows)));
  });
}

async function getOpenBillsForLedger(companyId, ledgerId, billVoucherType, qFn = queryAsync) {
  return qFn(
    `SELECT v.id AS voucher_id,
            v.voucher_no,
            v.voucher_type,
            DATE_FORMAT(v.date, '%Y-%m-%d') AS date,
            v.narration,
            COALESCE(SUM(CASE WHEN v.voucher_type = 'Sales' THEN ve.debit ELSE ve.credit END), 0.00) AS bill_amount,
            COALESCE((
              SELECT SUM(a.amount)
              FROM acc_voucher_allocation a
              INNER JOIN acc_voucher pv ON pv.id = a.payment_voucher_id AND pv.company = a.company AND pv.is_deleted = 0 AND pv.status = 'POSTED'
              WHERE a.company = v.company
                AND a.bill_voucher_id = v.id
                AND a.is_reversed = 0
                AND a.is_deleted = 0
            ), 0.00) AS allocated_amount
     FROM acc_voucher v
     INNER JOIN acc_voucher_entry ve ON ve.voucher_id = v.id AND ve.company = v.company AND ve.is_deleted = 0
     WHERE v.company = ?
       AND ve.ledger_id = ?
       AND v.voucher_type = ?
       AND v.status = 'POSTED'
       AND v.is_reversal = 0
       AND v.is_deleted = 0
     GROUP BY v.id, v.voucher_no, v.voucher_type, v.date, v.narration
     HAVING bill_amount > allocated_amount
     ORDER BY v.date ASC, v.id ASC`,
    [companyId, ledgerId, billVoucherType]
  );
}

async function getBillsForAllocationLock(companyId, billIds, qFn) {
  if (!billIds.length) return [];
  const bills = await qFn(
    `SELECT v.id AS voucher_id,
            v.voucher_no,
            v.voucher_type,
            v.status,
            v.is_reversal,
            MAX(ve.currency) AS bill_currency,
            MAX(ve.fx_rate) AS bill_fx_rate,
            COALESCE(SUM(CASE WHEN v.voucher_type = 'Sales' THEN ve.debit ELSE ve.credit END), 0.00) AS bill_amount
     FROM acc_voucher v
     INNER JOIN acc_voucher_entry ve ON ve.voucher_id = v.id AND ve.company = v.company AND ve.is_deleted = 0
     INNER JOIN acc_ledgers l ON l.id = ve.ledger_id AND l.company_id = ve.company
     INNER JOIN acc_group g ON g.id = l.group_id AND g.company = l.company_id
     WHERE v.company = ?
       AND v.id IN (?)
       AND v.is_deleted = 0
       AND LOWER(TRIM(g.name)) IN ('sundry debtors', 'sundry creditors')
     GROUP BY v.id, v.voucher_no, v.voucher_type, v.status, v.is_reversal
     FOR UPDATE`,
    [companyId, billIds]
  );

  // Locking read directly on acc_voucher_allocation so InnoDB reads latest committed rows (not stale snapshot)
  const allocRows = await qFn(
    `SELECT bill_voucher_id, amount
     FROM acc_voucher_allocation
     WHERE company = ? AND bill_voucher_id IN (?) AND is_reversed = 0 AND is_deleted = 0
     FOR UPDATE`,
    [companyId, billIds]
  );

  const allocMap = new Map();
  for (const a of allocRows) {
    const k = Number(a.bill_voucher_id);
    allocMap.set(k, (allocMap.get(k) || 0) + Number(a.amount || 0));
  }

  return bills.map((b) => ({
    ...b,
    allocated_amount: allocMap.get(Number(b.voucher_id)) || 0,
  }));
}

async function insertAllocations(companyId, paymentVoucherId, allocations, userId, qFn) {
  if (!allocations.length) return;
  const values = allocations.map((a) => [
    companyId,
    paymentVoucherId,
    a.bill_voucher_id || null,
    a.ref_type || null,
    a.bill_ref_no || null,
    a.amount,
    0,
    userId || null,
    0,
  ]);
  await qFn(
    `INSERT INTO acc_voucher_allocation
     (company, payment_voucher_id, bill_voucher_id, ref_type, bill_ref_no, amount, is_reversed, created_by, is_deleted)
     VALUES ?`,
    [values]
  );
}

async function reverseAllocationsByPayment(companyId, paymentVoucherId, qFn) {
  await qFn(
    `UPDATE acc_voucher_allocation
     SET is_reversed = 1
     WHERE company = ? AND payment_voucher_id = ? AND is_reversed = 0 AND is_deleted = 0`,
    [companyId, paymentVoucherId]
  );
}

async function getAgeingBillRows(companyId, asOnDate, fyId = 0, qFn = queryAsync) {
  const params = [asOnDate, companyId, asOnDate];
  let fyFilter = "";
  if (Number(fyId) > 0) {
    fyFilter = " AND v.fy_id = ?";
    params.push(Number(fyId));
  }
  return qFn(
    `SELECT l.id AS ledger_id,
            l.name AS ledger_name,
            COALESCE(l.credit_days, 0) AS ledger_credit_days,
            g.name AS group_name,
            v.id AS voucher_id,
            v.voucher_no,
            v.voucher_type,
            DATE_FORMAT(v.date, '%Y-%m-%d') AS date,
            DATE_FORMAT(v.due_date, '%Y-%m-%d') AS due_date,
            COALESCE(SUM(CASE WHEN v.voucher_type = 'Sales' THEN ve.debit ELSE ve.credit END), 0.00) AS bill_amount,
            COALESCE((
              SELECT SUM(a.amount)
              FROM acc_voucher_allocation a
              INNER JOIN acc_voucher pv ON pv.id = a.payment_voucher_id AND pv.company = a.company AND pv.is_deleted = 0 AND pv.status = 'POSTED'
              WHERE a.company = v.company
                AND a.bill_voucher_id = v.id
                AND a.is_reversed = 0
                AND a.is_deleted = 0
                AND pv.date <= ?
            ), 0.00) AS allocated_amount
     FROM acc_voucher v
     INNER JOIN acc_voucher_entry ve ON ve.voucher_id = v.id AND ve.company = v.company AND ve.is_deleted = 0
     INNER JOIN acc_ledgers l ON l.id = ve.ledger_id AND l.company_id = ve.company AND l.is_deleted = 0
     INNER JOIN acc_group g ON g.id = l.group_id AND g.company = l.company_id
     WHERE v.company = ?
       AND v.voucher_type IN ('Sales', 'Purchase')
       AND v.status = 'POSTED'
       AND v.is_reversal = 0
       AND v.is_deleted = 0
       AND v.date <= ?
       ${fyFilter}
       AND LOWER(TRIM(g.name)) IN ('sundry debtors', 'sundry creditors')
     GROUP BY l.id, l.name, g.name, v.id, v.voucher_no, v.voucher_type, v.date, v.due_date
     ORDER BY l.name ASC, v.date ASC, v.id ASC`,
    params
  );
}

async function getAgeingPartySummaryRows(companyId, asOnDate, fyId = 0, qFn = queryAsync) {
  const hasFy = Number(fyId) > 0;
  const params = [];
  params.push(asOnDate);
  if (hasFy) params.push(Number(fyId));
  params.push(asOnDate);
  if (hasFy) params.push(Number(fyId));
  if (hasFy) params.push(Number(fyId));
  params.push(asOnDate);
  if (hasFy) params.push(Number(fyId));
  params.push(companyId);

  return qFn(
    `SELECT l.id AS ledger_id,
            l.name AS ledger_name,
            COALESCE(l.credit_days, 0) AS ledger_credit_days,
            g.name AS group_name,
            ${hasFy ? "COALESCE(ob.opening_debit, 0.00)" : "0.00"} AS fy_opening_debit,
            ${hasFy ? "COALESCE(ob.opening_credit, 0.00)" : "0.00"} AS fy_opening_credit,
            COALESCE(SUM(CASE WHEN v.id IS NOT NULL THEN ve.debit ELSE 0 END), 0.00) AS total_debit,
            COALESCE(SUM(CASE WHEN v.id IS NOT NULL THEN ve.credit ELSE 0 END), 0.00) AS total_credit,
            COALESCE(SUM(CASE WHEN v.id IS NOT NULL AND v.voucher_type = 'Receipt' AND v.is_reversal = 0 AND v.status = 'POSTED' THEN ve.credit ELSE 0 END), 0.00) AS receipt_credit,
            COALESCE(SUM(CASE WHEN v.id IS NOT NULL AND v.voucher_type = 'Payment' AND v.is_reversal = 0 AND v.status = 'POSTED' THEN ve.debit ELSE 0 END), 0.00) AS payment_debit,
            COALESCE((
              SELECT SUM(a.amount)
              FROM acc_voucher_allocation a
              INNER JOIN acc_voucher pv ON pv.id = a.payment_voucher_id AND pv.company = a.company AND pv.is_deleted = 0 AND pv.status = 'POSTED'
              INNER JOIN acc_voucher_entry pve ON pve.voucher_id = pv.id AND pve.company = pv.company AND pve.ledger_id = l.id AND pve.is_deleted = 0
              WHERE a.company = l.company_id AND a.bill_voucher_id IS NOT NULL AND a.is_reversed = 0 AND a.is_deleted = 0 AND pv.date <= ?
                AND pv.voucher_type = 'Receipt' ${hasFy ? "AND pv.fy_id = ?" : ""}
            ), 0.00) AS allocated_receipt,
            COALESCE((
              SELECT SUM(a.amount)
              FROM acc_voucher_allocation a
              INNER JOIN acc_voucher pv ON pv.id = a.payment_voucher_id AND pv.company = a.company AND pv.is_deleted = 0 AND pv.status = 'POSTED'
              INNER JOIN acc_voucher_entry pve ON pve.voucher_id = pv.id AND pve.company = pv.company AND pve.ledger_id = l.id AND pve.is_deleted = 0
              WHERE a.company = l.company_id AND a.bill_voucher_id IS NOT NULL AND a.is_reversed = 0 AND a.is_deleted = 0 AND pv.date <= ?
                AND pv.voucher_type = 'Payment' ${hasFy ? "AND pv.fy_id = ?" : ""}
            ), 0.00) AS allocated_payment
     FROM acc_ledgers l
     INNER JOIN acc_group g ON g.id = l.group_id AND g.company = l.company_id
     ${hasFy ? "LEFT JOIN acc_ledger_opening_balances ob ON ob.ledger_id = l.id AND ob.company_id = l.company_id AND ob.year_id = ? AND ob.is_deleted = 0" : ""}
     LEFT JOIN acc_voucher_entry ve ON ve.ledger_id = l.id AND ve.company = l.company_id AND ve.is_deleted = 0
     LEFT JOIN acc_voucher v ON v.id = ve.voucher_id AND v.company = ve.company AND v.is_deleted = 0 AND v.status IN ('POSTED', 'REVERSED') AND v.date <= ? ${hasFy ? "AND v.fy_id = ?" : ""}
     WHERE l.company_id = ? AND l.is_deleted = 0
       AND LOWER(TRIM(g.name)) IN ('sundry debtors', 'sundry creditors')
     GROUP BY l.id, l.name, g.name${hasFy ? ", ob.opening_debit, ob.opening_credit" : ""}
     ORDER BY l.name ASC`,
    params
  );
}

module.exports = {
  getOpenBillsForLedger,
  getBillsForAllocationLock,
  insertAllocations,
  reverseAllocationsByPayment,
  getAgeingBillRows,
  getAgeingPartySummaryRows,
};
