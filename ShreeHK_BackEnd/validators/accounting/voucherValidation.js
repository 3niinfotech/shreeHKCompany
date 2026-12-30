const { toCents, addCents, centsToNumber } = require("../../utils/moneyMath.js");

const VALID_VOUCHER_TYPES = new Set([
  "Journal",
  "Payment",
  "Receipt",
  "Contra",
  "Sales",
  "Purchase",
  "Credit Note",
  "Debit Note",
  "Expense",
  "Income",
  "Brokerage",
]);

function validateVoucherPayload(body = {}) {
  const voucherType = String(body.voucher_type || "Journal").trim();
  if (!VALID_VOUCHER_TYPES.has(voucherType)) {
    return { ok: false, error: "Invalid voucher_type" };
  }

  const date = String(body.date || "").trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    return { ok: false, error: "Valid date (YYYY-MM-DD) is required" };
  }

  const gstTax = body.gst_tax && typeof body.gst_tax === "object" ? body.gst_tax : null;
  if (gstTax && !["Sales", "Purchase", "Credit Note", "Debit Note"].includes(voucherType)) {
    return { ok: false, error: "gst_tax is only supported on Sales, Purchase, Credit Note and Debit Note vouchers" };
  }

  const tdsTcs = body.tds_tcs && typeof body.tds_tcs === "object" ? body.tds_tcs : null;
  if (tdsTcs && !["Payment", "Receipt", "Sales", "Purchase"].includes(voucherType)) {
    return { ok: false, error: "tds_tcs is only supported on Payment, Receipt, Sales and Purchase vouchers" };
  }

  const rawEntries = Array.isArray(body.entries) ? body.entries : [];
  if (!gstTax && !tdsTcs && rawEntries.length < 2) {
    return { ok: false, error: "At least 2 voucher lines are required" };
  }

  const dealAmount = body.deal_amount != null ? Number(body.deal_amount) : 0;
  const brkPct = body.brokerage_pct != null ? Number(body.brokerage_pct) : 0;
  const computedBrkCents =
    voucherType === "Brokerage" && dealAmount > 0 && brkPct > 0
      ? (BigInt(Math.round(dealAmount * 100)) * BigInt(Math.round(brkPct * 100)) + 5000n) / 10000n
      : null;

  let totalDrCents = 0n;
  let totalCrCents = 0n;
  const normalized = [];

  for (let i = 0; i < rawEntries.length; i += 1) {
    const line = rawEntries[i] || {};
    const ledgerId = parseInt(line.ledger_id, 10);
    if (!Number.isFinite(ledgerId) || ledgerId <= 0) {
      return { ok: false, error: `Line ${i + 1}: valid ledger_id is required` };
    }

    const currency = line.currency ? String(line.currency).trim().toUpperCase().slice(0, 10) : null;
    const fxRate = line.fx_rate != null && Number(line.fx_rate) > 0 ? Number(line.fx_rate) : null;
    const foreignAmt = line.foreign_amount != null && Number(line.foreign_amount) > 0 ? Number(line.foreign_amount) : null;

    let drCents = toCents(line.debit ?? 0);
    let crCents = toCents(line.credit ?? 0);
    if (computedBrkCents !== null && drCents === 0n && crCents === 0n) {
      if (line.side === "credit") crCents = computedBrkCents;
      else drCents = computedBrkCents;
    }
    if (currency && fxRate && foreignAmt && drCents === 0n && crCents === 0n) {
      const fScaled = BigInt(Math.round(foreignAmt * 10000));
      const rScaled = BigInt(Math.round(fxRate * 1000000));
      const baseCents = (fScaled * rScaled + 50000000n) / 100000000n;
      if (line.side === "credit") crCents = baseCents;
      else drCents = baseCents;
    }

    if (drCents < 0n || crCents < 0n) {
      return { ok: false, error: `Line ${i + 1}: debit/credit cannot be negative` };
    }
    if ((drCents > 0n && crCents > 0n) || (drCents === 0n && crCents === 0n)) {
      return { ok: false, error: `Line ${i + 1}: must have either Debit > 0 or Credit > 0 (not both or neither)` };
    }

    totalDrCents = addCents(totalDrCents, drCents);
    totalCrCents = addCents(totalCrCents, crCents);
    normalized.push({
      ledgerId,
      debit: centsToNumber(drCents),
      credit: centsToNumber(crCents),
      ...(currency ? { currency, fxRate, foreignAmount: foreignAmt } : {}),
      ...(line.packet_ref ? { packetRef: String(line.packet_ref).trim().slice(0, 100) } : {}),
      ...(line.cert_no ? { certNo: String(line.cert_no).trim().slice(0, 100) } : {}),
      ...(line.cost_centre_id ? { costCentreId: parseInt(line.cost_centre_id, 10) || null } : {}),
    });
  }

  if (!gstTax && !tdsTcs && totalDrCents !== totalCrCents) {
    return {
      ok: false,
      error: `Unbalanced voucher: Total Debit (${centsToNumber(totalDrCents)}) != Total Credit (${centsToNumber(totalCrCents)})`,
    };
  }

  const refId = body.reference_voucher_id != null && body.reference_voucher_id !== "" ? parseInt(body.reference_voucher_id, 10) : null;
  const invoiceNo = body.invoice_no != null ? String(body.invoice_no).trim().slice(0, 80) || null : null;
  const auditPartyName = body.audit_party_name != null ? String(body.audit_party_name).trim().slice(0, 255) || null : null;
  const supplierInvoiceDate = body.supplier_invoice_date != null && body.supplier_invoice_date !== "" ? String(body.supplier_invoice_date).trim().slice(0, 10) : null;
  if (supplierInvoiceDate && !/^\d{4}-\d{2}-\d{2}$/.test(supplierInvoiceDate)) {
    return { ok: false, error: "Invalid supplier_invoice_date (expected YYYY-MM-DD)" };
  }
  const dueDate = body.due_date != null && body.due_date !== "" ? String(body.due_date).trim().slice(0, 10) : null;
  if (dueDate && !/^\d{4}-\d{2}-\d{2}$/.test(dueDate)) {
    return { ok: false, error: "Invalid due_date (expected YYYY-MM-DD)" };
  }
  const bankDate = body.bank_date != null && body.bank_date !== "" ? String(body.bank_date).trim().slice(0, 10) : null;
  if (bankDate && !/^\d{4}-\d{2}-\d{2}$/.test(bankDate)) {
    return { ok: false, error: "Invalid bank_date (expected YYYY-MM-DD)" };
  }
  const chequeNo = body.cheque_no != null && String(body.cheque_no).trim() ? String(body.cheque_no).trim().slice(0, 60) : null;
  const chequeDate = body.cheque_date != null && body.cheque_date !== "" ? String(body.cheque_date).trim().slice(0, 10) : null;
  if (chequeDate && !/^\d{4}-\d{2}-\d{2}$/.test(chequeDate)) {
    return { ok: false, error: "Invalid cheque_date (expected YYYY-MM-DD)" };
  }
  const isPdc = Boolean(body.is_pdc);
  if (isPdc && !["Receipt", "Payment"].includes(voucherType)) {
    return { ok: false, error: "PDC is only supported on Receipt and Payment vouchers" };
  }
  if (isPdc && (!chequeNo || !chequeDate)) {
    return { ok: false, error: "PDC requires cheque_no and cheque_date" };
  }
  return {
    ok: true,
    data: {
      voucherType,
      date,
      dueDate,
      bankDate,
      chequeNo,
      chequeDate,
      isPdc,
      narration: body.narration != null ? String(body.narration).trim() : "",
      invoiceNo,
      auditPartyName,
      supplierInvoiceDate,
      referenceVoucherId: Number.isFinite(refId) && refId > 0 ? refId : null,
      entries: normalized,
      ...(gstTax ? { gstTax } : {}),
      ...(tdsTcs ? { tdsTcs } : {}),
    },
  };
}

module.exports = {
  validateVoucherPayload,
};
