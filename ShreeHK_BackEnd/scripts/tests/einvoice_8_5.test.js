const einvoiceService = require("../../services/accounting/einvoiceService.js");
const voucherService = require("../../services/accounting/voucherService.js");
const accountGroupLedgerService = require("../../services/accounting/accountGroupLedgerService.js");
const { q, cleanupCompany, getActiveFy, setupBaseCompany } = require("./testHelpers.js");

async function runEinvoice85Tests() {
  const cidA = 99961;
  const cidB = 99962;
  let pass = 0;
  let fail = 0;
  const check = (name, ok, extra = "") => {
    if (ok) pass++;
    else fail++;
    console.log(`[8.5] ${name}: ${ok ? "PASS" : "FAIL"}${extra ? " " + extra : ""}`);
  };

  try {
    const { fyId, fyStart, addDays } = await getActiveFy();
    const d1 = addDays(fyStart, 2);
    const compA = await setupBaseCompany(cidA);
    await setupBaseCompany(cidB);

    // Ensure system ledgers (Sales Account, Output CGST/SGST/IGST)
    await accountGroupLedgerService.getGroupTree(cidA);
    const salesGrp = compA.gMap["Sales Accounts"];
    const salesLedgerId = await compA.insLedger("Test Sales 85", salesGrp);
    const taxGrp = compA.gMap["Duties & Taxes"];
    const igstLedgerId = await compA.insLedger("Output IGST", taxGrp);

    // Set buyer GSTIN on custLedger
    await q("UPDATE acc_ledgers SET gstin = '27AAACB1234F1Z5', state_code = '27', state_name = 'Maharashtra' WHERE id = ?", [compA.custLedgerId]);

    // Create a taxed Sale voucher
    const vSale = await voucherService.createVoucher({
      voucherType: "Sale",
      date: d1,
      invoice_no: "INV-85-1",
      hsn_code: "7102",
      gst_rate: 1.5,
      narration: "Polished Diamond",
      entries: [
        { ledgerId: compA.custLedgerId, debit: 1015, credit: 0 },
        { ledgerId: salesLedgerId, debit: 0, credit: 1000 },
        { ledgerId: igstLedgerId, debit: 0, credit: 15 },
      ],
    }, cidA, fyId, 1);

    // 1. einvoice_enabled default OFF -> rejected
    let offErr = false;
    try {
      await einvoiceService.generateEinvoiceJson(cidA, vSale.id, { seller_pincode: "395003", buyer_pincode: "400051" }, 1);
    } catch (_) {
      offErr = true;
    }
    check("1_DEFAULT_OFF_REJECTED", offErr);

    // Enable einvoice_enabled
    await einvoiceService.setEinvoiceEnabled(cidA, true, 1);

    // 2. Missing seller GSTIN -> explicit validation error (never guessed)
    let valErr = null;
    try {
      await einvoiceService.generateEinvoiceJson(cidA, vSale.id, { seller_pincode: "395003", buyer_pincode: "400051" }, 1);
    } catch (e) {
      valErr = e;
    }
    check("2_MISSING_GSTIN_REJECTED", Boolean(valErr && Array.isArray(valErr.validationErrors) && valErr.validationErrors.length > 0));

    // Set company GSTIN & voucher HSN
    await q("UPDATE acc_company_settings SET gstin = '24AAACS1234A1Z5', state_code = '24', state_name = 'Gujarat' WHERE company_id = ?", [cidA]);
    await q("UPDATE acc_voucher SET hsn_code = '7102', gst_rate = 1.5 WHERE id = ?", [vSale.id]);

    // 3. Valid taxed Sale -> generates NIC v1.1 JSON
    const gen = await einvoiceService.generateEinvoiceJson(cidA, vSale.id, { seller_pincode: "395003", buyer_pincode: "400051" }, 1);
    check("3_GENERATE_NIC_JSON", gen.json?.Version === "1.1" && gen.json?.ValDtls?.TotInvVal === 1015 && gen.json?.ItemList?.[0]?.HsnCd === "7102");

    // 4. Manual IRN/Ack entry
    const irnRes = await einvoiceService.saveManualIrn(cidA, vSale.id, { irn: "a".repeat(64), ack_no: "11223344", ack_date: `${d1} 10:00:00`, qr_text: "QR" });
    check("4_MANUAL_IRN_SAVED", irnRes.status === "IRN_ENTERED");

    // 5. E-Way Bill Part-A JSON
    const eway = await einvoiceService.generateEwayJson(cidA, vSale.id, { vehicle_no: "GJ05AB1234", distance_km: 260 });
    check("5_EWAY_JSON_GENERATED", eway.eway_json?.vehicleNo === "GJ05AB1234" && eway.eway_json?.transDistance === "260");

    // 6. Reversing voucher marks e-invoice CANCEL_PENDING + Tenant B sees 0
    await voucherService.reverseVoucher(vSale.id, cidA, 1);
    const listA = await einvoiceService.listEinvoices(cidA);
    const listB = await einvoiceService.listEinvoices(cidB);
    check("6_CANCEL_PENDING_ON_REVERSE_AND_TENANT_AB", listA[0]?.status === "CANCEL_PENDING" && listB.length === 0);

    return { pass, fail };
  } finally {
    await cleanupCompany(cidA);
    await cleanupCompany(cidB);
  }
}

module.exports = { runEinvoice85Tests };
