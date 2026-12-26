const connection = require("../../connection.js");
const { toCents, addCents, subCents, centsToNumber } = require("../../utils/moneyMath.js");

const queryAsync = (sql, params = []) =>
  new Promise((resolve, reject) => connection.query(sql, params, (err, rows) => (err ? reject(err) : resolve(rows))));

function calculateTdsTcs({ type, grossAmount, rate }) {
  const grossCents = toCents(grossAmount || 0);
  if (grossCents <= 0n) throw Object.assign(new Error("Gross amount must be positive"), { statusCode: 400 });
  const r = Math.max(0, Number(rate || 0));
  const rateBps = BigInt(Math.round(r * 100));
  const taxCents = (grossCents * rateBps + 5000n) / 10000n;
  const netCents = type === "TDS" ? subCents(grossCents, taxCents) : addCents(grossCents, taxCents);
  return {
    type,
    gross_amount: centsToNumber(grossCents),
    rate: r,
    tax_amount: centsToNumber(taxCents),
    net_amount: centsToNumber(netCents),
  };
}

// 8.6 TDS/TCS Master
async function listTdsSections(companyId) {
  return queryAsync(
    `SELECT id, company, type, section_code, description, rate, threshold_amount
     FROM acc_tds_tcs_master
     WHERE company = ? AND is_deleted = 0
     ORDER BY type ASC, section_code ASC`,
    [Number(companyId)]
  );
}

async function saveTdsSection(companyId, { id, type, section_code, description = null, rate = 0, threshold_amount = 0 }) {
  const t = String(type || "").trim().toUpperCase();
  if (t !== "TDS" && t !== "TCS") throw Object.assign(new Error("type must be TDS or TCS"), { statusCode: 400 });
  const sec = String(section_code || "").trim().toUpperCase().slice(0, 20);
  if (!sec) throw Object.assign(new Error("section_code is required"), { statusCode: 400 });
  const r = Math.max(0, Number(rate || 0));
  const thr = Math.max(0, Number(threshold_amount || 0));
  if (id) {
    await queryAsync(
      `UPDATE acc_tds_tcs_master SET type = ?, section_code = ?, description = ?, rate = ?, threshold_amount = ?
       WHERE id = ? AND company = ? AND is_deleted = 0`,
      [t, sec, description ? String(description).slice(0, 150) : null, r, thr, Number(id), Number(companyId)]
    );
    return { id: Number(id), type: t, section_code: sec, description, rate: r, threshold_amount: thr };
  }
  const res = await queryAsync(
    `INSERT INTO acc_tds_tcs_master (company, type, section_code, description, rate, threshold_amount, is_deleted)
     VALUES (?, ?, ?, ?, ?, ?, 0)
     ON DUPLICATE KEY UPDATE description = VALUES(description), rate = VALUES(rate), threshold_amount = VALUES(threshold_amount), is_deleted = 0`,
    [Number(companyId), t, sec, description ? String(description).slice(0, 150) : null, r, thr]
  );
  return { id: res.insertId, type: t, section_code: sec, description, rate: r, threshold_amount: thr };
}

async function deleteTdsSection(companyId, id) {
  await queryAsync(`UPDATE acc_tds_tcs_master SET is_deleted = 1 WHERE id = ? AND company = ?`, [Number(id), Number(companyId)]);
  return { ok: true };
}

// 8.6 TDS/TCS Register
async function getTdsTcsRegister(companyId, fyId = 0, fromDate = null, toDate = null, type = null, section = null) {
  const params = [Number(companyId)];
  let where = `v.company = ? AND v.is_deleted = 0 AND v.status = 'POSTED' AND v.is_reversal = 0 AND v.tds_tcs_type IS NOT NULL`;
  if (Number(fyId) > 0) { where += " AND v.fy_id = ?"; params.push(Number(fyId)); }
  if (fromDate) { where += " AND v.date >= ?"; params.push(fromDate); }
  if (toDate) { where += " AND v.date <= ?"; params.push(toDate); }
  if (type) { where += " AND v.tds_tcs_type = ?"; params.push(String(type).toUpperCase()); }
  if (section) { where += " AND v.tds_tcs_section = ?"; params.push(String(section).toUpperCase()); }

  const rows = await queryAsync(
    `SELECT v.id AS voucher_id, DATE_FORMAT(v.date, '%Y-%m-%d') AS date, v.voucher_no, v.voucher_type,
            v.tds_tcs_type, v.tds_tcs_section, v.tds_tcs_rate, v.tds_tcs_amount,
            MAX(CASE WHEN LOWER(TRIM(g.name)) IN ('sundry debtors', 'sundry creditors') THEN l.name ELSE NULL END) AS party_name,
            MAX(CASE WHEN LOWER(TRIM(g.name)) IN ('sundry debtors', 'sundry creditors') THEN GREATEST(ve.debit, ve.credit) ELSE 0 END) AS party_amount
     FROM acc_voucher v
     INNER JOIN acc_voucher_entry ve ON ve.voucher_id = v.id AND ve.company = v.company AND ve.is_deleted = 0
     INNER JOIN acc_ledgers l ON l.id = ve.ledger_id AND l.company_id = ve.company
     INNER JOIN acc_group g ON g.id = l.group_id AND g.company = l.company_id
     WHERE ${where}
     GROUP BY v.id, v.date, v.voucher_no, v.voucher_type, v.tds_tcs_type, v.tds_tcs_section, v.tds_tcs_rate, v.tds_tcs_amount
     ORDER BY v.date ASC, v.id ASC`,
    params
  );

  let totalTdsCents = 0n;
  let totalTcsCents = 0n;
  const secMap = new Map();
  const formatted = rows.map((r) => {
    const amtCents = toCents(r.tds_tcs_amount || 0);
    if (r.tds_tcs_type === "TDS") totalTdsCents = addCents(totalTdsCents, amtCents);
    else totalTcsCents = addCents(totalTcsCents, amtCents);
    const key = `${r.tds_tcs_type}:${r.tds_tcs_section || "-"}`;
    const cur = secMap.get(key) || { type: r.tds_tcs_type, section_code: r.tds_tcs_section || "-", count: 0, _cents: 0n };
    cur.count += 1;
    cur._cents = addCents(cur._cents, amtCents);
    secMap.set(key, cur);
    return {
      ...r,
      party_name: r.party_name || "-",
      tds_tcs_rate: Number(r.tds_tcs_rate || 0),
      tds_tcs_amount: centsToNumber(amtCents),
      party_amount: Number(r.party_amount || 0),
    };
  });

  const section_summary = [...secMap.values()].map((s) => ({
    type: s.type,
    section_code: s.section_code,
    count: s.count,
    total_amount: centsToNumber(s._cents),
  }));

  return {
    rows: formatted,
    section_summary,
    totals: {
      total_tds: centsToNumber(totalTdsCents),
      total_tcs: centsToNumber(totalTcsCents),
      total_count: formatted.length,
    },
  };
}

// 8.4 ITC Register (from Purchase & Debit Note vouchers)
async function getItcRegister(companyId, fyId = 0, fromDate = null, toDate = null) {
  const params = [Number(companyId)];
  let where = `v.company = ? AND v.is_deleted = 0 AND v.status = 'POSTED' AND v.is_reversal = 0
               AND v.voucher_type IN ('Purchase', 'Debit Note') AND v.taxable_amount IS NOT NULL`;
  if (Number(fyId) > 0) { where += " AND v.fy_id = ?"; params.push(Number(fyId)); }
  if (fromDate) { where += " AND v.date >= ?"; params.push(fromDate); }
  if (toDate) { where += " AND v.date <= ?"; params.push(toDate); }

  const rows = await queryAsync(
    `SELECT v.id AS voucher_id, DATE_FORMAT(v.date, '%Y-%m-%d') AS date, v.voucher_no, v.voucher_type,
            v.invoice_no, v.hsn_code, v.gst_rate, v.taxable_amount, v.cgst_amount, v.sgst_amount, v.igst_amount,
            MAX(CASE WHEN LOWER(TRIM(g.name)) IN ('sundry debtors', 'sundry creditors') THEN l.name ELSE NULL END) AS party_name,
            MAX(CASE WHEN LOWER(TRIM(g.name)) IN ('sundry debtors', 'sundry creditors') THEN l.gstin ELSE NULL END) AS party_gstin
     FROM acc_voucher v
     INNER JOIN acc_voucher_entry ve ON ve.voucher_id = v.id AND ve.company = v.company AND ve.is_deleted = 0
     INNER JOIN acc_ledgers l ON l.id = ve.ledger_id AND l.company_id = ve.company
     INNER JOIN acc_group g ON g.id = l.group_id AND g.company = l.company_id
     WHERE ${where}
     GROUP BY v.id, v.date, v.voucher_no, v.voucher_type, v.invoice_no, v.hsn_code, v.gst_rate, v.taxable_amount, v.cgst_amount, v.sgst_amount, v.igst_amount
     ORDER BY v.date ASC, v.id ASC`,
    params
  );

  let totTaxable = 0n, totC = 0n, totS = 0n, totI = 0n;
  const formatted = rows.map((r) => {
    const sign = r.voucher_type === "Debit Note" ? -1n : 1n;
    const tC = sign * toCents(r.taxable_amount || 0);
    const cC = sign * toCents(r.cgst_amount || 0);
    const sC = sign * toCents(r.sgst_amount || 0);
    const iC = sign * toCents(r.igst_amount || 0);
    totTaxable = addCents(totTaxable, tC);
    totC = addCents(totC, cC);
    totS = addCents(totS, sC);
    totI = addCents(totI, iC);
    return {
      voucher_id: r.voucher_id,
      date: r.date,
      voucher_no: r.voucher_no,
      voucher_type: r.voucher_type,
      invoice_no: r.invoice_no || r.voucher_no,
      party_name: r.party_name || "-",
      party_gstin: r.party_gstin || "",
      taxable_amount: centsToNumber(tC),
      cgst_amount: centsToNumber(cC),
      sgst_amount: centsToNumber(sC),
      igst_amount: centsToNumber(iC),
      total_itc: centsToNumber(addCents(addCents(cC, sC), iC)),
    };
  });

  return {
    rows: formatted,
    totals: {
      taxable_amount: centsToNumber(totTaxable),
      cgst_amount: centsToNumber(totC),
      sgst_amount: centsToNumber(totS),
      igst_amount: centsToNumber(totI),
      total_itc: centsToNumber(addCents(addCents(totC, totS), totI)),
    },
  };
}

function parseGstr2bCsv(csvText) {
  const lines = String(csvText || "").split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (lines.length < 2) throw Object.assign(new Error("CSV must contain header and at least 1 row"), { statusCode: 400 });
  const headers = lines[0].split(",").map((h) => h.trim().toLowerCase());
  const idx = (name) => headers.indexOf(name);
  if (idx("supplier_gstin") < 0 || idx("invoice_no") < 0) {
    throw Object.assign(new Error("CSV requires supplier_gstin and invoice_no columns"), { statusCode: 400 });
  }
  return lines.slice(1).map((line) => {
    const cols = line.split(",").map((c) => c.trim());
    return {
      supplier_gstin: cols[idx("supplier_gstin")] || "",
      supplier_name: idx("supplier_name") >= 0 ? cols[idx("supplier_name")] : "",
      invoice_no: cols[idx("invoice_no")] || "",
      invoice_date: idx("invoice_date") >= 0 ? cols[idx("invoice_date")] : null,
      taxable_amount: idx("taxable_amount") >= 0 ? cols[idx("taxable_amount")] : 0,
      cgst_amount: idx("cgst_amount") >= 0 ? cols[idx("cgst_amount")] : 0,
      sgst_amount: idx("sgst_amount") >= 0 ? cols[idx("sgst_amount")] : 0,
      igst_amount: idx("igst_amount") >= 0 ? cols[idx("igst_amount")] : 0,
    };
  });
}

async function importGstr2b(companyId, payload, userId = null) {
  let items = Array.isArray(payload) ? payload : null;
  if (!items && typeof payload === "string") items = parseGstr2bCsv(payload);
  if (!items || !items.length) throw Object.assign(new Error("No GSTR-2B rows provided"), { statusCode: 400 });
  if (items.length > 2000) throw Object.assign(new Error("Upload exceeds maximum 2000 rows"), { statusCode: 400 });

  const itc = await getItcRegister(companyId, 0, null, null);
  const bookPurchases = itc.rows.filter((r) => r.voucher_type === "Purchase");

  const inserted = [];
  for (const r of items) {
    const gstin = String(r.supplier_gstin || "").trim().toUpperCase().slice(0, 20);
    const invNo = String(r.invoice_no || "").trim().slice(0, 80);
    if (!gstin || !invNo) throw Object.assign(new Error("Each GSTR-2B row requires supplier_gstin and invoice_no"), { statusCode: 400 });
    const tax = centsToNumber(toCents(r.taxable_amount || 0));
    const c = centsToNumber(toCents(r.cgst_amount || 0));
    const s = centsToNumber(toCents(r.sgst_amount || 0));
    const i = centsToNumber(toCents(r.igst_amount || 0));
    const tot2bCents = addCents(addCents(toCents(c), toCents(s)), toCents(i));
    const invDate = r.invoice_date && /^\d{4}-\d{2}-\d{2}$/.test(String(r.invoice_date)) ? String(r.invoice_date) : null;

    const book = bookPurchases.find(
      (b) => String(b.party_gstin || "").toUpperCase() === gstin && String(b.invoice_no || "").toUpperCase() === invNo.toUpperCase()
    );
    let status = "MISSING_IN_BOOKS";
    let matchedVoucherId = null;
    if (book) {
      matchedVoucherId = book.voucher_id;
      const bookTotCents = toCents(book.total_itc || 0);
      const bookTaxCents = toCents(book.taxable_amount || 0);
      status = bookTotCents === tot2bCents && bookTaxCents === toCents(tax) ? "MATCHED" : "MISMATCH";
    }

    const res = await queryAsync(
      `INSERT INTO acc_gstr2b_entries (company, supplier_gstin, supplier_name, invoice_no, invoice_date, taxable_amount, cgst_amount, sgst_amount, igst_amount, matched_voucher_id, match_status, uploaded_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [Number(companyId), gstin, r.supplier_name ? String(r.supplier_name).slice(0, 150) : null, invNo, invDate, tax, c, s, i, matchedVoucherId, status, userId || null]
    );
    inserted.push({ id: res.insertId, match_status: status, matched_voucher_id: matchedVoucherId });
  }
  return { imported: inserted.length, rows: inserted };
}

async function getGstr2bReconciliation(companyId, fyId = 0, fromDate = null, toDate = null) {
  const [itc, entries] = await Promise.all([
    getItcRegister(companyId, fyId, fromDate, toDate),
    queryAsync(
      `SELECT id, supplier_gstin, supplier_name, invoice_no, DATE_FORMAT(invoice_date, '%Y-%m-%d') AS invoice_date,
              taxable_amount, cgst_amount, sgst_amount, igst_amount, matched_voucher_id, match_status
       FROM acc_gstr2b_entries WHERE company = ? ORDER BY id DESC`,
      [Number(companyId)]
    ),
  ]);

  const matchedIds = new Set(entries.map((e) => e.matched_voucher_id).filter(Boolean).map(Number));
  const missing_in_2b = itc.rows.filter((b) => b.voucher_type === "Purchase" && !matchedIds.has(Number(b.voucher_id)));
  const matched = entries.filter((e) => e.match_status === "MATCHED" || e.match_status === "MANUAL_MATCHED");
  const mismatch = entries.filter((e) => e.match_status === "MISMATCH");
  const missing_in_books = entries.filter((e) => e.match_status === "MISSING_IN_BOOKS");

  return {
    matched,
    mismatch,
    missing_in_books,
    missing_in_2b,
    summary: {
      matched_count: matched.length,
      mismatch_count: mismatch.length,
      missing_in_books_count: missing_in_books.length,
      missing_in_2b_count: missing_in_2b.length,
    },
  };
}

async function manualMatchGstr2b(companyId, gstr2bId, voucherId) {
  const [gRows, vRows] = await Promise.all([
    queryAsync(`SELECT id FROM acc_gstr2b_entries WHERE id = ? AND company = ? LIMIT 1`, [Number(gstr2bId), Number(companyId)]),
    queryAsync(`SELECT id FROM acc_voucher WHERE id = ? AND company = ? AND voucher_type = 'Purchase' AND status = 'POSTED' AND is_reversal = 0 AND is_deleted = 0 LIMIT 1`, [Number(voucherId), Number(companyId)]),
  ]);
  if (!gRows.length) throw Object.assign(new Error("GSTR-2B entry not found"), { statusCode: 404 });
  if (!vRows.length) throw Object.assign(new Error("Posted Purchase voucher not found"), { statusCode: 404 });
  await queryAsync(
    `UPDATE acc_gstr2b_entries SET matched_voucher_id = ?, match_status = 'MANUAL_MATCHED' WHERE id = ? AND company = ?`,
    [Number(voucherId), Number(gstr2bId), Number(companyId)]
  );
  return { ok: true, id: Number(gstr2bId), matched_voucher_id: Number(voucherId), match_status: "MANUAL_MATCHED" };
}

module.exports = {
  calculateTdsTcs,
  listTdsSections,
  saveTdsSection,
  deleteTdsSection,
  getTdsTcsRegister,
  getItcRegister,
  importGstr2b,
  getGstr2bReconciliation,
  manualMatchGstr2b,
};
