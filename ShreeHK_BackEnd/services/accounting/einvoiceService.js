const connection = require("../../connection.js");
const { toCents, addCents, centsToNumber } = require("../../utils/moneyMath.js");

const queryAsync = (sql, params = []) =>
  new Promise((resolve, reject) => connection.query(sql, params, (err, rows) => (err ? reject(err) : resolve(rows))));

async function isEinvoiceEnabled(companyId) {
  const rows = await queryAsync(
    `SELECT einvoice_enabled FROM acc_company_settings WHERE company_id = ? LIMIT 1`,
    [Number(companyId)]
  );
  return rows.length > 0 && Boolean(Number(rows[0].einvoice_enabled));
}

async function setEinvoiceEnabled(companyId, enabled, userId = null) {
  await queryAsync(
    `INSERT INTO acc_company_settings (company_id, einvoice_enabled, updated_by)
     VALUES (?, ?, ?)
     ON DUPLICATE KEY UPDATE einvoice_enabled = VALUES(einvoice_enabled), updated_by = VALUES(updated_by)`,
    [Number(companyId), enabled ? 1 : 0, userId || null]
  );
  return { einvoice_enabled: Boolean(enabled) };
}

async function loadVoucherTaxContext(companyId, voucherId) {
  const vRows = await queryAsync(
    `SELECT * FROM acc_voucher WHERE id = ? AND company = ? AND is_deleted = 0 LIMIT 1`,
    [Number(voucherId), Number(companyId)]
  );
  if (!vRows.length) throw Object.assign(new Error("Voucher not found"), { statusCode: 404 });
  const v = vRows[0];
  if (!["Sale", "Credit Note", "Debit Note"].includes(v.voucher_type)) {
    throw Object.assign(new Error("E-Invoice / E-Way applies only to Sale, Credit Note, or Debit Note vouchers"), { statusCode: 400 });
  }
  if (v.status !== "POSTED") {
    throw Object.assign(new Error(`Voucher must be POSTED (current: ${v.status})`), { statusCode: 400 });
  }

  const entries = await queryAsync(
    `SELECT ve.*, l.name AS ledger_name, l.gstin AS party_gstin, l.state_code AS party_state_code,
            l.state_name AS party_state_name, g.name AS group_name
     FROM acc_voucher_entry ve
     INNER JOIN acc_ledgers l ON l.id = ve.ledger_id
     INNER JOIN acc_group g ON g.id = l.group_id
     WHERE ve.voucher_id = ? AND ve.company = ? AND ve.is_deleted = 0
     ORDER BY ve.id ASC`,
    [Number(voucherId), Number(companyId)]
  );

  const compGstRows = await queryAsync(
    `SELECT gstin, state_code, state_name FROM acc_company_settings WHERE company_id = ? LIMIT 1`,
    [Number(companyId)]
  ).catch(() => []);
  const seller = compGstRows[0] || {};
  const partyLine = entries.find((e) => ["sundry debtors", "sundry creditors"].includes(String(e.group_name || "").toLowerCase()));
  const taxLines = entries.filter((e) => String(e.group_name || "").toLowerCase() === "duties & taxes");
  const itemLines = entries.filter((e) => {
    const gn = String(e.group_name || "").toLowerCase();
    return gn !== "sundry debtors" && gn !== "sundry creditors" && gn !== "duties & taxes" && String(e.ledger_name || "").toLowerCase() !== "round-off";
  });

  return { v, seller, partyLine, taxLines, itemLines, entries };
}

function formatNicDate(d) {
  const s = d instanceof Date ? d.toISOString().slice(0, 10) : String(d || "").slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return "";
  const [y, m, day] = s.split("-");
  return `${day}/${m}/${y}`;
}

async function generateEinvoiceJson(companyId, voucherId, opts = {}, userId = null) {
  if (!(await isEinvoiceEnabled(companyId))) {
    throw Object.assign(new Error("E-Invoice is disabled in company settings (einvoice_enabled = 0)"), { statusCode: 400 });
  }

  const { v, seller, partyLine, taxLines, itemLines } = await loadVoucherTaxContext(companyId, voucherId);
  const sellerPin = String(opts.seller_pincode || "").trim();
  const buyerPin = String(opts.buyer_pincode || "").trim();

  const errors = [];
  if (!seller.gstin) errors.push("Seller GSTIN is missing in Company GST settings");
  if (!seller.state_code) errors.push("Seller state code is missing");
  if (!/^\d{6}$/.test(sellerPin)) errors.push("Seller 6-digit pincode is required");
  if (!partyLine) errors.push("Party ledger line is missing on voucher");
  const isExport = Boolean(v.is_export);
  if (!isExport && !partyLine?.party_gstin) errors.push("Buyer GSTIN is missing on party ledger (required for B2B E-Invoice)");
  if (!isExport && !partyLine?.party_state_code) errors.push("Buyer place of supply (state_code) is missing");
  if (!isExport && !/^\d{6}$/.test(buyerPin)) errors.push("Buyer 6-digit pincode is required");
  if (!v.hsn_code) errors.push("HSN code is missing on voucher");
  if (errors.length) {
    throw Object.assign(new Error(`E-Invoice validation failed: ${errors.join("; ")}`), { statusCode: 400, validationErrors: errors });
  }

  let cgst = 0n;
  let sgst = 0n;
  let igst = 0n;
  for (const t of taxLines) {
    const amt = toCents(t.credit > 0 ? t.credit : t.debit);
    const nm = String(t.ledger_name || "").toLowerCase();
    if (nm.includes("cgst")) cgst = addCents(cgst, amt);
    else if (nm.includes("sgst")) sgst = addCents(sgst, amt);
    else if (nm.includes("igst")) igst = addCents(igst, amt);
  }
  let assVal = 0n;
  for (const it of itemLines) {
    assVal = addCents(assVal, toCents(it.credit > 0 ? it.credit : it.debit));
  }
  const totInvVal = addCents(assVal, addCents(cgst, addCents(sgst, igst)));
  const docType = v.voucher_type === "Credit Note" ? "CRN" : v.voucher_type === "Debit Note" ? "DBN" : "INV";

  const nicJson = {
    Version: "1.1",
    TranDtls: {
      TaxSch: "GST",
      SupTyp: isExport ? (v.export_type === "WITH_PAYMENT" ? "EXPWP" : "EXPWOP") : "B2B",
    },
    DocDtls: {
      Typ: docType,
      No: v.invoice_no || v.voucher_no,
      Dt: formatNicDate(v.date),
    },
    SellerDtls: {
      Gstin: seller.gstin,
      LglNm: opts.seller_name || `Company ${companyId}`,
      Addr1: opts.seller_addr || "Address",
      Loc: opts.seller_city || seller.state_name || "City",
      Pin: Number(sellerPin),
      Stcd: String(seller.state_code),
    },
    BuyerDtls: {
      Gstin: isExport ? "URP" : partyLine.party_gstin,
      LglNm: partyLine.ledger_name,
      Pos: isExport ? "96" : String(partyLine.party_state_code),
      Addr1: opts.buyer_addr || "Address",
      Loc: opts.buyer_city || partyLine.party_state_name || "City",
      Pin: isExport ? 999999 : Number(buyerPin),
      Stcd: isExport ? "96" : String(partyLine.party_state_code),
    },
    ItemList: [
      {
        SlNo: "1",
        PrdDesc: v.narration || "Diamonds",
        IsServc: "N",
        HsnCd: String(v.hsn_code),
        Qty: 1,
        Unit: "PCS",
        UnitPrice: centsToNumber(assVal),
        TotAmt: centsToNumber(assVal),
        AssAmt: centsToNumber(assVal),
        GstRt: Number(v.gst_rate || 0),
        IgstAmt: centsToNumber(igst),
        CgstAmt: centsToNumber(cgst),
        SgstAmt: centsToNumber(sgst),
        TotItemVal: centsToNumber(totInvVal),
      },
    ],
    ValDtls: {
      AssVal: centsToNumber(assVal),
      CgstVal: centsToNumber(cgst),
      SgstVal: centsToNumber(sgst),
      IgstVal: centsToNumber(igst),
      TotInvVal: centsToNumber(totInvVal),
    },
  };

  const snap = JSON.stringify(nicJson, null, 2);
  await queryAsync(
    `INSERT INTO acc_einvoice (company, voucher_id, status, json_snapshot, created_by)
     VALUES (?, ?, 'GENERATED', ?, ?)
     ON DUPLICATE KEY UPDATE json_snapshot = VALUES(json_snapshot), status = IF(status = 'IRN_ENTERED', status, 'GENERATED')`,
    [Number(companyId), Number(voucherId), snap, userId || null]
  );

  return { voucher_id: Number(voucherId), status: "GENERATED", json: nicJson };
}

async function saveManualIrn(companyId, voucherId, { irn, ack_no, ack_date, qr_text = null }) {
  const cleanIrn = String(irn || "").trim();
  const cleanAck = String(ack_no || "").trim();
  if (!cleanIrn) throw Object.assign(new Error("IRN is required"), { statusCode: 400 });
  if (!cleanAck) throw Object.assign(new Error("Ack No is required"), { statusCode: 400 });
  const rows = await queryAsync(
    `SELECT id FROM acc_einvoice WHERE company = ? AND voucher_id = ? AND is_deleted = 0 LIMIT 1`,
    [Number(companyId), Number(voucherId)]
  );
  if (!rows.length) throw Object.assign(new Error("Generate E-Invoice JSON first before entering IRN"), { statusCode: 404 });

  await queryAsync(
    `UPDATE acc_einvoice SET irn = ?, ack_no = ?, ack_date = ?, qr_text = ?, status = 'IRN_ENTERED'
     WHERE company = ? AND voucher_id = ? AND is_deleted = 0`,
    [cleanIrn, cleanAck, ack_date || null, qr_text || null, Number(companyId), Number(voucherId)]
  );
  return { voucher_id: Number(voucherId), irn: cleanIrn, ack_no: cleanAck, status: "IRN_ENTERED" };
}

async function markEinvoiceForCancellation(companyId, voucherId, qFn = queryAsync) {
  await qFn(
    `UPDATE acc_einvoice SET status = 'CANCEL_PENDING'
     WHERE company = ? AND voucher_id = ? AND is_deleted = 0 AND status IN ('GENERATED', 'IRN_ENTERED')`,
    [Number(companyId), Number(voucherId)]
  );
}

async function generateEwayJson(companyId, voucherId, { transporter_id = "", transporter_name = "", vehicle_no = "", distance_km = 0, mode = "1" }) {
  if (!(await isEinvoiceEnabled(companyId))) {
    throw Object.assign(new Error("E-Invoice / E-Way is disabled in company settings (einvoice_enabled = 0)"), { statusCode: 400 });
  }
  const dist = Number(distance_km || 0);
  if (!Number.isFinite(dist) || dist <= 0) {
    throw Object.assign(new Error("Valid distance_km (> 0) is required for E-Way Bill"), { statusCode: 400 });
  }
  if (!String(vehicle_no || "").trim() && !String(transporter_id || "").trim()) {
    throw Object.assign(new Error("Vehicle No or Transporter ID is required"), { statusCode: 400 });
  }

  const { v, seller, partyLine } = await loadVoucherTaxContext(companyId, voucherId);
  const ewayJson = {
    supplyType: "O",
    subSupplyType: "1",
    docType: v.voucher_type === "Credit Note" ? "CN" : "INV",
    docNo: v.invoice_no || v.voucher_no,
    docDate: formatNicDate(v.date),
    fromGstin: seller.gstin || "",
    fromStateCode: Number(seller.state_code || 0),
    toGstin: v.is_export ? "URP" : (partyLine?.party_gstin || ""),
    toStateCode: Number(partyLine?.party_state_code || 0),
    transMode: String(mode || "1"),
    transDistance: String(Math.round(dist)),
    transporterId: String(transporter_id || "").trim(),
    transporterName: String(transporter_name || "").trim(),
    vehicleNo: String(vehicle_no || "").trim().toUpperCase(),
  };

  await queryAsync(
    `INSERT INTO acc_einvoice (company, voucher_id, eway_json)
     VALUES (?, ?, ?)
     ON DUPLICATE KEY UPDATE eway_json = VALUES(eway_json)`,
    [Number(companyId), Number(voucherId), JSON.stringify(ewayJson, null, 2)]
  );

  return { voucher_id: Number(voucherId), eway_json: ewayJson };
}

async function listEinvoices(companyId) {
  return queryAsync(
    `SELECT e.id, e.voucher_id, v.voucher_no, v.voucher_type, v.date, v.invoice_no, e.irn, e.ack_no, e.ack_date, e.status, e.created_at
     FROM acc_einvoice e
     INNER JOIN acc_voucher v ON v.id = e.voucher_id AND v.company = e.company
     WHERE e.company = ? AND e.is_deleted = 0
     ORDER BY e.id DESC
     LIMIT 200`,
    [Number(companyId)]
  );
}

module.exports = {
  isEinvoiceEnabled,
  setEinvoiceEnabled,
  generateEinvoiceJson,
  saveManualIrn,
  markEinvoiceForCancellation,
  generateEwayJson,
  listEinvoices,
};
