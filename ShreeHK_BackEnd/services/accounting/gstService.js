const connection = require("../../connection.js");
const { toCents, addCents, subCents, centsToNumber } = require("../../utils/moneyMath.js");

const queryAsync = (sql, params = []) =>
  new Promise((resolve, reject) => connection.query(sql, params, (err, rows) => (err ? reject(err) : resolve(rows))));

const GSTIN_REGEX = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$/;

function validateGstinAndState(gstin, stateCode) {
  const cleanGstin = gstin ? String(gstin).trim().toUpperCase() : null;
  let cleanState = stateCode ? String(stateCode).trim().padStart(2, "0").slice(0, 2) : null;
  if (cleanGstin) {
    if (!GSTIN_REGEX.test(cleanGstin)) {
      throw Object.assign(new Error("Invalid GSTIN format (must be 15-character Indian GSTIN)"), { statusCode: 400 });
    }
    const gstState = cleanGstin.slice(0, 2);
    if (cleanState && cleanState !== gstState) {
      throw Object.assign(new Error(`GSTIN state code (${gstState}) does not match state_code (${cleanState})`), { statusCode: 400 });
    }
    cleanState = gstState;
  }
  return { gstin: cleanGstin, state_code: cleanState };
}

function calculateGst({ companyStateCode, partyStateCode, taxableAmount, rate, roundOff = false, isExport = false, exportType = null }) {
  const taxCents = toCents(taxableAmount);
  if (taxCents < 0n) throw Object.assign(new Error("Taxable amount cannot be negative"), { statusCode: 400 });
  const rateBps = BigInt(Math.max(0, Math.round(Number(rate || 0) * 100)));
  const totalTaxCents = (taxCents * rateBps + 5000n) / 10000n;

  const cState = companyStateCode ? String(companyStateCode).trim().padStart(2, "0") : null;
  const pState = partyStateCode ? String(partyStateCode).trim().padStart(2, "0") : null;
  const cleanExpType = isExport ? String(exportType || "LUT_ZERO_RATED").toUpperCase() : null;
  const isIntraState = !isExport && Boolean(cState && pState && cState === pState);

  let cgstCents = 0n;
  let sgstCents = 0n;
  let igstCents = 0n;

  if (isExport) {
    if (cleanExpType === "WITH_PAYMENT") igstCents = totalTaxCents;
  } else if (isIntraState) {
    cgstCents = (taxCents * rateBps + 10000n) / 20000n;
    sgstCents = totalTaxCents - cgstCents;
  } else {
    igstCents = totalTaxCents;
  }

  const rawTotalCents = addCents(taxCents, addCents(addCents(cgstCents, sgstCents), igstCents));
  let roundOffCents = 0n;
  let grandTotalCents = rawTotalCents;
  if (roundOff) {
    const rupees = (rawTotalCents + 50n) / 100n;
    grandTotalCents = rupees * 100n;
    roundOffCents = subCents(grandTotalCents, rawTotalCents);
  }

  return {
    supply_type: isExport ? (cleanExpType === "WITH_PAYMENT" ? "EXPORT_WITH_PAYMENT" : "EXPORT_ZERO_RATED") : (isIntraState ? "INTRA_STATE" : "INTER_STATE"),
    taxable_amount: centsToNumber(taxCents),
    gst_rate: isExport && cleanExpType !== "WITH_PAYMENT" ? 0 : Number(rate || 0),
    cgst_amount: centsToNumber(cgstCents),
    sgst_amount: centsToNumber(sgstCents),
    igst_amount: centsToNumber(igstCents),
    roundoff_amount: centsToNumber(roundOffCents),
    grand_total: centsToNumber(grandTotalCents),
  };
}

async function listHsn(companyId) {
  return queryAsync(
    `SELECT id, company, hsn_code, description, default_rate
     FROM acc_hsn_master
     WHERE company = ? AND is_deleted = 0
     ORDER BY hsn_code ASC`,
    [Number(companyId)]
  );
}

async function saveHsn(companyId, { id, hsn_code, description = null, default_rate = 0 }) {
  const code = String(hsn_code || "").trim().slice(0, 16);
  if (!code) throw Object.assign(new Error("HSN code is required"), { statusCode: 400 });
  const rate = Math.max(0, Number(default_rate || 0));
  if (id) {
    await queryAsync(
      `UPDATE acc_hsn_master SET hsn_code = ?, description = ?, default_rate = ? WHERE id = ? AND company = ? AND is_deleted = 0`,
      [code, description ? String(description).slice(0, 255) : null, rate, Number(id), Number(companyId)]
    );
    return { id: Number(id), hsn_code: code, description, default_rate: rate };
  }
  await queryAsync(
    `INSERT INTO acc_hsn_master (company, hsn_code, description, default_rate, is_deleted)
     VALUES (?, ?, ?, ?, 0)
     ON DUPLICATE KEY UPDATE description = VALUES(description), default_rate = VALUES(default_rate), is_deleted = 0`,
    [Number(companyId), code, description ? String(description).slice(0, 255) : null, rate]
  );
  return { hsn_code: code, description, default_rate: rate };
}

async function deleteHsn(companyId, id) {
  await queryAsync(`UPDATE acc_hsn_master SET is_deleted = 1 WHERE id = ? AND company = ?`, [Number(id), Number(companyId)]);
  return { deleted: true };
}

async function getCompanyGst(companyId) {
  const rows = await queryAsync(
    `SELECT company_id, gstin, state_code, state_name FROM acc_company_settings WHERE company_id = ? LIMIT 1`,
    [Number(companyId)]
  );
  return rows?.[0] || { company_id: Number(companyId), gstin: null, state_code: null, state_name: null };
}

async function saveCompanyGst(companyId, { gstin, state_code, state_name }, userId = null) {
  const valid = validateGstinAndState(gstin, state_code);
  const sName = state_name ? String(state_name).trim().slice(0, 60) : null;
  await queryAsync(
    `INSERT INTO acc_company_settings (company_id, gstin, state_code, state_name, updated_by)
     VALUES (?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE gstin = VALUES(gstin), state_code = VALUES(state_code), state_name = VALUES(state_name), updated_by = VALUES(updated_by)`,
    [Number(companyId), valid.gstin, valid.state_code, sName, userId || null]
  );
  return { company_id: Number(companyId), gstin: valid.gstin, state_code: valid.state_code, state_name: sName };
}

async function getGstVoucherRows(companyId, fyId = 0, fromDate = null, toDate = null) {
  const params = [Number(companyId)];
  let where = `v.company = ? AND v.is_deleted = 0 AND v.status = 'POSTED' AND v.is_reversal = 0
               AND v.voucher_type IN ('Sales', 'Purchase', 'Credit Note', 'Debit Note')
               AND (v.taxable_amount IS NOT NULL OR v.is_export = 1)`;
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
  return queryAsync(
    `SELECT v.id AS voucher_id, DATE_FORMAT(v.date, '%Y-%m-%d') AS date, v.voucher_no, v.voucher_type,
            v.taxable_amount, v.hsn_code, v.gst_rate, v.cgst_amount, v.sgst_amount, v.igst_amount,
            v.is_export, v.export_type, v.shipping_bill_no, DATE_FORMAT(v.shipping_bill_date, '%Y-%m-%d') AS shipping_bill_date,
            MAX(CASE WHEN LOWER(TRIM(g.name)) IN ('sundry debtors', 'sundry creditors') THEN l.id ELSE NULL END) AS party_ledger_id,
            MAX(CASE WHEN LOWER(TRIM(g.name)) IN ('sundry debtors', 'sundry creditors') THEN l.name ELSE NULL END) AS party_name,
            MAX(CASE WHEN LOWER(TRIM(g.name)) IN ('sundry debtors', 'sundry creditors') THEN l.gstin ELSE NULL END) AS party_gstin,
            MAX(CASE WHEN LOWER(TRIM(g.name)) IN ('sundry debtors', 'sundry creditors') THEN l.state_code ELSE NULL END) AS party_state_code
     FROM acc_voucher v
     INNER JOIN acc_voucher_entry ve ON ve.voucher_id = v.id AND ve.company = v.company AND ve.is_deleted = 0
     INNER JOIN acc_ledgers l ON l.id = ve.ledger_id AND l.company_id = ve.company
     INNER JOIN acc_group g ON g.id = l.group_id AND g.company = l.company_id
     WHERE ${where}
     GROUP BY v.id, v.date, v.voucher_no, v.voucher_type, v.taxable_amount, v.hsn_code, v.gst_rate,
              v.cgst_amount, v.sgst_amount, v.igst_amount, v.is_export, v.export_type, v.shipping_bill_no, v.shipping_bill_date
     ORDER BY v.date ASC, v.id ASC`,
    params
  );
}

// 8.3 GSTR-1 Report
async function getGstr1Report(companyId, fyId = 0, fromDate = null, toDate = null) {
  const [compGst, rows] = await Promise.all([
    getCompanyGst(companyId),
    getGstVoucherRows(companyId, fyId, fromDate, toDate),
  ]);

  const b2b = [], b2c = [], exports = [], cdn = [], warnings = [];
  const hsnMap = new Map();
  let totTaxable = 0n, totCgst = 0n, totSgst = 0n, totIgst = 0n, totZeroRated = 0n;

  for (const r of rows) {
    if (r.voucher_type !== "Sales" && r.voucher_type !== "Credit Note") continue;
    const sign = r.voucher_type === "Credit Note" ? -1n : 1n;
    const taxC = sign * toCents(r.taxable_amount || 0);
    const cgstC = sign * toCents(r.cgst_amount || 0);
    const sgstC = sign * toCents(r.sgst_amount || 0);
    const igstC = sign * toCents(r.igst_amount || 0);

    if (!r.hsn_code) warnings.push(`${r.voucher_no}: missing HSN code`);
    if (!r.is_export && !r.party_gstin) warnings.push(`${r.voucher_no} (${r.party_name || "Party"}): missing GSTIN (treated as B2C)`);
    if (!r.is_export && (!compGst.state_code || !r.party_state_code)) warnings.push(`${r.voucher_no}: missing company/party state code (place of supply)`);

    const item = {
      voucher_id: r.voucher_id,
      date: r.date,
      voucher_no: r.voucher_no,
      voucher_type: r.voucher_type,
      party_name: r.party_name || "-",
      party_gstin: r.party_gstin || "",
      hsn_code: r.hsn_code || "",
      gst_rate: Number(r.gst_rate || 0),
      taxable_amount: centsToNumber(taxC),
      cgst_amount: centsToNumber(cgstC),
      sgst_amount: centsToNumber(sgstC),
      igst_amount: centsToNumber(igstC),
      is_export: Number(r.is_export) === 1,
      export_type: r.export_type || null,
      shipping_bill_no: r.shipping_bill_no || null,
      shipping_bill_date: r.shipping_bill_date || null,
    };

    if (r.voucher_type === "Credit Note") cdn.push(item);
    else if (Number(r.is_export) === 1) {
      exports.push(item);
      if (String(r.export_type || "").toUpperCase() !== "WITH_PAYMENT") {
        totZeroRated = addCents(totZeroRated, taxC);
      }
    } else if (r.party_gstin) b2b.push(item);
    else b2c.push(item);

    totTaxable = addCents(totTaxable, taxC);
    totCgst = addCents(totCgst, cgstC);
    totSgst = addCents(totSgst, sgstC);
    totIgst = addCents(totIgst, igstC);

    const hKey = r.hsn_code || "UNSPECIFIED";
    const h = hsnMap.get(hKey) || { hsn_code: hKey, _tax: 0n, _c: 0n, _s: 0n, _i: 0n };
    h._tax = addCents(h._tax, taxC);
    h._c = addCents(h._c, cgstC);
    h._s = addCents(h._s, sgstC);
    h._i = addCents(h._i, igstC);
    hsnMap.set(hKey, h);
  }

  const hsn_summary = [...hsnMap.values()].map((h) => ({
    hsn_code: h.hsn_code,
    taxable_amount: centsToNumber(h._tax),
    cgst_amount: centsToNumber(h._c),
    sgst_amount: centsToNumber(h._s),
    igst_amount: centsToNumber(h._i),
  }));

  return {
    b2b,
    b2c,
    exports,
    cdn,
    hsn_summary,
    warnings,
    totals: {
      total_taxable: centsToNumber(totTaxable),
      zero_rated_total: centsToNumber(totZeroRated),
      total_cgst: centsToNumber(totCgst),
      total_sgst: centsToNumber(totSgst),
      total_igst: centsToNumber(totIgst),
      total_tax: centsToNumber(addCents(addCents(totCgst, totSgst), totIgst)),
    },
  };
}

// 8.3 GSTR-3B Summary
async function getGstr3bReport(companyId, fyId = 0, fromDate = null, toDate = null) {
  const rows = await getGstVoucherRows(companyId, fyId, fromDate, toDate);
  let outTaxable = 0n, zeroRated = 0n, outCgst = 0n, outSgst = 0n, outIgst = 0n;
  let inCgst = 0n, inSgst = 0n, inIgst = 0n;

  for (const r of rows) {
    const t = toCents(r.taxable_amount || 0);
    const c = toCents(r.cgst_amount || 0);
    const s = toCents(r.sgst_amount || 0);
    const i = toCents(r.igst_amount || 0);

    if (r.voucher_type === "Sales") {
      if (Number(r.is_export) === 1 && String(r.export_type || "").toUpperCase() !== "WITH_PAYMENT") {
        zeroRated = addCents(zeroRated, t);
      } else {
        outTaxable = addCents(outTaxable, t);
      }
      outCgst = addCents(outCgst, c);
      outSgst = addCents(outSgst, s);
      outIgst = addCents(outIgst, i);
    } else if (r.voucher_type === "Credit Note") {
      outTaxable = subCents(outTaxable, t);
      outCgst = subCents(outCgst, c);
      outSgst = subCents(outSgst, s);
      outIgst = subCents(outIgst, i);
    } else if (r.voucher_type === "Purchase") {
      inCgst = addCents(inCgst, c);
      inSgst = addCents(inSgst, s);
      inIgst = addCents(inIgst, i);
    } else if (r.voucher_type === "Debit Note") {
      inCgst = subCents(inCgst, c);
      inSgst = subCents(inSgst, s);
      inIgst = subCents(inIgst, i);
    }
  }

  const netC = subCents(outCgst, inCgst);
  const netS = subCents(outSgst, inSgst);
  const netI = subCents(outIgst, inIgst);
  return {
    outward_taxable: centsToNumber(outTaxable),
    zero_rated: centsToNumber(zeroRated),
    output_tax: { cgst: centsToNumber(outCgst), sgst: centsToNumber(outSgst), igst: centsToNumber(outIgst) },
    input_itc: { cgst: centsToNumber(inCgst), sgst: centsToNumber(inSgst), igst: centsToNumber(inIgst) },
    net_payable: {
      cgst: centsToNumber(netC),
      sgst: centsToNumber(netS),
      igst: centsToNumber(netI),
      total: centsToNumber(addCents(addCents(netC, netS), netI)),
    },
  };
}

module.exports = {
  validateGstinAndState,
  calculateGst,
  listHsn,
  saveHsn,
  deleteHsn,
  getCompanyGst,
  saveCompanyGst,
  getGstr1Report,
  getGstr3bReport,
};
