const connection = require("../../connection.js");

const VOUCHER_PREFIX = {
  Journal: "JV",
  Payment: "PAY",
  Receipt: "REC",
  Contra: "CON",
  Sales: "SAL",
  Purchase: "PUR",
  "Credit Note": "CRN",
  "Debit Note": "DBN",
  Expense: "EXP",
  Income: "INC",
  Brokerage: "BRK",
};

function queryAsync(sql, params = []) {
  return new Promise((resolve, reject) => {
    connection.query(sql, params, (err, rows) => (err ? reject(err) : resolve(rows)));
  });
}

async function allocateVoucherNo(companyId, voucherType, fyId, qFn) {
  await qFn(
    `INSERT INTO acc_voucher_counters (company, voucher_type, fy_id, last_no)
     VALUES (?, ?, ?, 0)
     ON DUPLICATE KEY UPDATE id = id`,
    [companyId, voucherType, fyId]
  );

  const rows = await qFn(
    `SELECT id, last_no FROM acc_voucher_counters
     WHERE company = ? AND voucher_type = ? AND fy_id = ?
     FOR UPDATE`,
    [companyId, voucherType, fyId]
  );

  const nextNo = Number(rows?.[0]?.last_no || 0) + 1;
  await qFn(`UPDATE acc_voucher_counters SET last_no = ? WHERE id = ?`, [nextNo, rows[0].id]);

  const prefix = VOUCHER_PREFIX[voucherType] || "VCH";
  return `${prefix}-${String(nextNo).padStart(4, "0")}`;
}

async function getLedgersByIds(companyId, ledgerIds, qFn) {
  if (!ledgerIds.length) return [];
  const placeholders = ledgerIds.map(() => "?").join(",");
  return qFn(
    `SELECT l.id, l.name, l.group_id, g.name AS group_name, g.nature AS group_nature
     FROM acc_ledgers l
     INNER JOIN acc_group g ON g.id = l.group_id AND g.company = l.company_id
     WHERE l.company_id = ? AND l.is_deleted = 0 AND l.id IN (${placeholders})`,
    [companyId, ...ledgerIds]
  );
}

async function getCompanyGroupsForLookup(companyId, qFn) {
  return qFn(
    `SELECT id, name, parent_id, nature FROM acc_group
     WHERE company = ? AND (is_deleted = 0 OR is_deleted IS NULL) AND (deleted = 0 OR deleted IS NULL)`,
    [companyId]
  );
}

async function insertVoucher({ companyId, voucherType, voucherNo, fyId, date, dueDate = null, bankDate = null, narration, invoiceNo = null, auditPartyName = null, supplierInvoiceDate = null, status = "POSTED", referenceVoucherId, alterOfVoucherId = null, sourceTable, sourceId, isReversal, createdBy, gstMeta = null, tdsMeta = null }, qFn) {
  const res = await qFn(
    `INSERT INTO acc_voucher (company, voucher_type, voucher_no, fy_id, date, due_date, bank_date, narration, invoice_no, audit_party_name, supplier_invoice_date, status, reference_voucher_id, alter_of_voucher_id, source_table, source_id, is_reversal, created_by, taxable_amount, hsn_code, gst_rate, cgst_amount, sgst_amount, igst_amount, roundoff_amount, is_export, export_type, shipping_bill_no, shipping_bill_date, tds_tcs_type, tds_tcs_section, tds_tcs_rate, tds_tcs_amount, is_deleted)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`,
    [
      companyId,
      voucherType,
      voucherNo,
      fyId,
      date,
      dueDate || null,
      bankDate || null,
      narration || null,
      invoiceNo || null,
      auditPartyName || null,
      supplierInvoiceDate || null,
      status || "POSTED",
      referenceVoucherId || null,
      alterOfVoucherId || null,
      sourceTable || null,
      sourceId || null,
      isReversal ? 1 : 0,
      createdBy || null,
      gstMeta?.taxable_amount ?? null,
      gstMeta?.hsn_code ?? null,
      gstMeta?.gst_rate ?? null,
      gstMeta?.cgst_amount ?? null,
      gstMeta?.sgst_amount ?? null,
      gstMeta?.igst_amount ?? null,
      gstMeta?.roundoff_amount ?? null,
      gstMeta?.is_export ? 1 : 0,
      gstMeta?.export_type ?? null,
      gstMeta?.shipping_bill_no ?? null,
      gstMeta?.shipping_bill_date ?? null,
      tdsMeta?.type ?? null,
      tdsMeta?.section ?? null,
      tdsMeta?.rate ?? null,
      tdsMeta?.amount ?? null,
    ]
  );
  return res.insertId;
}

async function insertVoucherEntries(voucherId, companyId, entries, qFn) {
  for (const e of entries) {
    await qFn(
      `INSERT INTO acc_voucher_entry (voucher_id, company, ledger_id, debit, credit, currency, fx_rate, foreign_amount, packet_ref, cert_no, cost_centre_id, is_deleted)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`,
      [
        voucherId,
        companyId,
        e.ledgerId,
        e.debit,
        e.credit,
        e.currency || null,
        e.fxRate != null ? Number(e.fxRate) : null,
        e.foreignAmount != null ? Number(e.foreignAmount) : null,
        e.packetRef || null,
        e.certNo || null,
        e.costCentreId || null,
      ]
    );
  }
}

async function getVouchers(companyId, fyId, filters = {}, qFn = queryAsync) {
  const params = [companyId];
  let whereExtra = "";
  if (Number(fyId) > 0) {
    whereExtra += " AND v.fy_id = ?";
    params.push(Number(fyId));
  }
  if (filters.voucherType) {
    whereExtra += " AND v.voucher_type = ?";
    params.push(filters.voucherType);
  }
  if (filters.fromDate) {
    whereExtra += " AND v.date >= ?";
    params.push(filters.fromDate);
  }
  if (filters.toDate) {
    whereExtra += " AND v.date <= ?";
    params.push(filters.toDate);
  }
  const vouchers = await qFn(
    `SELECT v.id, v.company, v.voucher_type, v.voucher_no, v.fy_id, v.date, v.due_date, v.bank_date, v.narration, v.invoice_no, v.status, v.reversed_voucher_id, v.reference_voucher_id, v.alter_of_voucher_id, v.source_table, v.is_reversal, v.created_at
     FROM acc_voucher v
     WHERE v.company = ? AND v.is_deleted = 0${whereExtra}
     ORDER BY v.date DESC, v.id DESC
     LIMIT 200`,
    params
  );
  if (!vouchers.length) return [];

  const ids = vouchers.map((v) => v.id);
  const placeholders = ids.map(() => "?").join(",");
  const entries = await qFn(
    `SELECT ve.id, ve.voucher_id, ve.ledger_id, l.name AS ledger_name, ve.debit, ve.credit
     FROM acc_voucher_entry ve
     INNER JOIN acc_ledgers l ON l.id = ve.ledger_id AND l.company_id = ve.company
     WHERE ve.company = ? AND ve.is_deleted = 0 AND ve.voucher_id IN (${placeholders})
     ORDER BY ve.id ASC`,
    [companyId, ...ids]
  );

  const byVoucher = new Map();
  for (const e of entries) {
    if (!byVoucher.has(e.voucher_id)) byVoucher.set(e.voucher_id, []);
    byVoucher.get(e.voucher_id).push(e);
  }
  return vouchers.map((v) => ({ ...v, entries: byVoucher.get(v.id) || [] }));
}

async function getVoucherByIdForUpdate(id, companyId, qFn) {
  const rows = await qFn(
    `SELECT * FROM acc_voucher WHERE id = ? AND company = ? AND is_deleted = 0 FOR UPDATE`,
    [id, companyId]
  );
  return rows?.[0] || null;
}

async function getVoucherEntries(voucherId, companyId, qFn) {
  return qFn(
    `SELECT ledger_id, debit, credit FROM acc_voucher_entry
     WHERE voucher_id = ? AND company = ? AND is_deleted = 0
     ORDER BY id ASC`,
    [voucherId, companyId]
  );
}

async function markVoucherReversed(id, reversalId, companyId, qFn) {
  return qFn(
    `UPDATE acc_voucher SET status = 'REVERSED', reversed_voucher_id = ?
     WHERE id = ? AND company = ? AND is_deleted = 0`,
    [reversalId, id, companyId]
  );
}

async function getLedgerBalancesRaw(companyId, fyId, qFn = queryAsync) {
  const hasFy = Number(fyId) > 0;
  const sql = `
    SELECT l.id AS ledger_id, l.name AS ledger_name, l.code AS ledger_code,
           g.id AS group_id, g.name AS group_name, g.nature AS group_nature,
           ${hasFy ? "COALESCE(ob.opening_debit, 0.00)" : "0.00"} AS opening_debit,
           ${hasFy ? "COALESCE(ob.opening_credit, 0.00)" : "0.00"} AS opening_credit,
           COALESCE(SUM(ve.debit), 0.00) AS period_debit,
           COALESCE(SUM(ve.credit), 0.00) AS period_credit
    FROM acc_ledgers l
    INNER JOIN acc_group g ON g.id = l.group_id AND g.company = l.company_id
    ${hasFy ? "LEFT JOIN acc_ledger_opening_balances ob ON ob.ledger_id = l.id AND ob.company_id = l.company_id AND ob.year_id = ? AND ob.is_deleted = 0" : ""}
    LEFT JOIN acc_voucher_entry ve ON ve.ledger_id = l.id AND ve.company = l.company_id AND ve.is_deleted = 0
    LEFT JOIN acc_voucher v ON v.id = ve.voucher_id AND v.company = ve.company AND v.is_deleted = 0 AND v.status IN ('POSTED', 'REVERSED') ${hasFy ? "AND v.fy_id = ?" : ""}
    WHERE l.company_id = ? AND l.is_deleted = 0
      AND (ve.id IS NULL OR v.id IS NOT NULL)
    GROUP BY l.id, l.name, l.code, g.id, g.name, g.nature${hasFy ? ", ob.opening_debit, ob.opening_credit" : ""}
    ORDER BY g.name ASC, l.name ASC
  `;
  const params = hasFy ? [Number(fyId), Number(fyId), companyId] : [companyId];
  return qFn(sql, params);
}

module.exports = {
  allocateVoucherNo,
  getLedgersByIds,
  getCompanyGroupsForLookup,
  insertVoucher,
  insertVoucherEntries,
  getVouchers,
  getVoucherByIdForUpdate,
  getVoucherEntries,
  markVoucherReversed,
  getLedgerBalancesRaw,
};
