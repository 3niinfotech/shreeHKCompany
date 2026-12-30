const helper = require("../../helper.js");
const { metaQuery } = require("../../tenantHelper.js");
const repo = require("../../repositories/accounting/voucherRepository.js");
const billAllocationRepo = require("../../repositories/accounting/billAllocationRepository.js");
const billAllocationService = require("./billAllocationService.js");
const periodLockService = require("./periodLockAndClosingService.js");
const gstService = require("./gstService.js");
const tdsItcService = require("./tdsItcService.js");
const einvoiceService = require("./einvoiceService.js");
const { seedDefaultSystemLedgers } = require("../../repositories/accounting/accountGroupLedgerRepository.js");
const { logAuditInTx } = require("../auditIntegration.js");
const { toCents, addCents, subCents, centsToNumber } = require("../../utils/moneyMath.js");

function toYmd(val) {
  if (!val) return null;
  if (val instanceof Date) return val.toISOString().slice(0, 10);
  const s = String(val).slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null;
}

async function validateVoucherFiscalYear(fyId, companyId, voucherDate) {
  if (!Number(fyId) || Number(fyId) <= 0) {
    const err = new Error("Valid Financial Year (year_id) is required");
    err.statusCode = 400;
    throw err;
  }

  const fyRows = await metaQuery(
    `SELECT id, year, fromDate, toDate FROM company_year WHERE id = ? AND (deleted = 0 OR deleted IS NULL) LIMIT 1`,
    [Number(fyId)]
  );
  if (!fyRows.length) {
    const err = new Error("Selected Financial Year does not exist");
    err.statusCode = 400;
    throw err;
  }

  const compRows = await metaQuery(
    `SELECT id, branch_id FROM company WHERE id = ? AND (deleted = 0 OR deleted IS NULL) LIMIT 1`,
    [Number(companyId)]
  );
  const branchId = compRows?.[0]?.branch_id;
  if (branchId != null) {
    const byAll = await metaQuery(`SELECT year_id FROM branch_year WHERE branch_id = ?`, [branchId]);
    if (byAll.length > 0 && !byAll.some((r) => Number(r.year_id) === Number(fyId))) {
      const err = new Error("Selected Financial Year does not belong to this company's branch");
      err.statusCode = 400;
      throw err;
    }
  }

  const fyStart = toYmd(fyRows[0].fromDate);
  const fyEnd = toYmd(fyRows[0].toDate);
  if (fyStart && fyEnd && (voucherDate < fyStart || voucherDate > fyEnd)) {
    const err = new Error(`Voucher date (${voucherDate}) is outside Financial Year ${fyRows[0].year || fyId} (${fyStart} to ${fyEnd})`);
    err.statusCode = 400;
    throw err;
  }
}

function buildGroupAncestorsMap(groups = []) {
  const byId = new Map(groups.map((g) => [Number(g.id), g]));
  const getNames = (groupId) => {
    const names = new Set();
    let curr = byId.get(Number(groupId));
    const seen = new Set();
    while (curr && !seen.has(curr.id)) {
      seen.add(curr.id);
      names.add(String(curr.name || "").trim().toLowerCase());
      curr = curr.parent_id ? byId.get(Number(curr.parent_id)) : null;
    }
    return names;
  };
  return getNames;
}

function validateLedgerGroupsForVoucherType(voucherType, entries, ledgerMap, getGroupNames, hasGstTax = false) {
  const isCashOrBank = (lid) => {
    const l = ledgerMap.get(Number(lid));
    if (!l) return false;
    const names = getGroupNames(l.group_id);
    return names.has("cash-in-hand") || names.has("bank accounts");
  };
  const isPartyGroup = (lid) => {
    const l = ledgerMap.get(Number(lid));
    if (!l) return false;
    const names = getGroupNames(l.group_id);
    return names.has("sundry debtors") || names.has("sundry creditors");
  };
  const isSalesGroup = (lid) => {
    const l = ledgerMap.get(Number(lid));
    if (!l) return false;
    const names = getGroupNames(l.group_id);
    return names.has("sales accounts") || l.group_nature === "Income";
  };
  const isPurchaseGroup = (lid) => {
    const l = ledgerMap.get(Number(lid));
    if (!l) return false;
    const names = getGroupNames(l.group_id);
    return names.has("purchase accounts") || l.group_nature === "Expense";
  };

  const isTaxOrRoundOff = (lid) => {
    const l = ledgerMap.get(Number(lid));
    if (!l) return false;
    const names = getGroupNames(l.group_id);
    return names.has("duties & taxes") || String(l.name || "").toLowerCase() === "round-off";
  };
  const isRoundOff = (lid) => {
    const l = ledgerMap.get(Number(lid));
    return l ? String(l.name || "").toLowerCase() === "round-off" : false;
  };

  const drLines = entries.filter((e) => e.debit > 0);
  const crLines = entries.filter((e) => e.credit > 0);

  if (voucherType === "Receipt") {
    const drOk = hasGstTax
      ? drLines.every((e) => isCashOrBank(e.ledgerId) || isTaxOrRoundOff(e.ledgerId))
      : drLines.every((e) => isCashOrBank(e.ledgerId));
    if (!drOk) {
      throw Object.assign(new Error("Receipt Debit line must be a Cash-in-hand or Bank Accounts ledger"), { statusCode: 400 });
    }
    if (!crLines.every((e) => isPartyGroup(e.ledgerId))) {
      throw Object.assign(new Error("Receipt Credit line must be a Party (Sundry Debtors / Sundry Creditors) ledger"), { statusCode: 400 });
    }
  } else if (voucherType === "Payment") {
    const crOk = hasGstTax
      ? crLines.every((e) => isCashOrBank(e.ledgerId) || isTaxOrRoundOff(e.ledgerId))
      : crLines.every((e) => isCashOrBank(e.ledgerId));
    if (!crOk) {
      throw Object.assign(new Error("Payment Credit line must be a Cash-in-hand or Bank Accounts ledger"), { statusCode: 400 });
    }
    if (drLines.some((e) => isCashOrBank(e.ledgerId))) {
      throw Object.assign(new Error("Payment Debit line cannot be Cash/Bank (use Contra for Cash <-> Bank)"), { statusCode: 400 });
    }
  } else if (voucherType === "Contra") {
    if (!entries.every((e) => isCashOrBank(e.ledgerId))) {
      throw Object.assign(new Error("Contra voucher allows only Cash-in-hand or Bank Accounts ledgers"), { statusCode: 400 });
    }
    if (drLines.some((d) => crLines.some((c) => Number(c.ledgerId) === Number(d.ledgerId)))) {
      throw Object.assign(new Error("Contra cannot use the same ledger on both Debit and Credit"), { statusCode: 400 });
    }
  } else if (voucherType === "Credit Note") {
    const drOk = hasGstTax
      ? drLines.some((e) => isSalesGroup(e.ledgerId)) && drLines.every((e) => isSalesGroup(e.ledgerId) || isTaxOrRoundOff(e.ledgerId))
      : drLines.every((e) => isSalesGroup(e.ledgerId));
    const crOk = hasGstTax
      ? crLines.some((e) => isPartyGroup(e.ledgerId)) && crLines.every((e) => isPartyGroup(e.ledgerId) || isRoundOff(e.ledgerId))
      : crLines.every((e) => isPartyGroup(e.ledgerId));
    if (!drOk || !crOk) {
      throw Object.assign(new Error("Credit Note requires Sales/Income ledger on Debit and Party (Debtor/Creditor) ledger on Credit"), { statusCode: 400 });
    }
  } else if (voucherType === "Debit Note") {
    const drOk = hasGstTax
      ? drLines.some((e) => isPartyGroup(e.ledgerId)) && drLines.every((e) => isPartyGroup(e.ledgerId) || isRoundOff(e.ledgerId))
      : drLines.every((e) => isPartyGroup(e.ledgerId));
    const crOk = hasGstTax
      ? crLines.some((e) => isPurchaseGroup(e.ledgerId)) && crLines.every((e) => isPurchaseGroup(e.ledgerId) || isTaxOrRoundOff(e.ledgerId))
      : crLines.every((e) => isPurchaseGroup(e.ledgerId));
    if (!drOk || !crOk) {
      throw Object.assign(new Error("Debit Note requires Party (Creditor/Debtor) ledger on Debit and Purchase/Expense ledger on Credit"), { statusCode: 400 });
    }
  } else if (voucherType === "Expense") {
    if (!drLines.every((e) => ledgerMap.get(Number(e.ledgerId))?.group_nature === "Expense") || !crLines.every((e) => isCashOrBank(e.ledgerId))) {
      throw Object.assign(new Error("Expense voucher requires Expense ledger on Debit and Cash/Bank ledger on Credit"), { statusCode: 400 });
    }
  } else if (voucherType === "Income") {
    if (!drLines.every((e) => isCashOrBank(e.ledgerId)) || !crLines.every((e) => ledgerMap.get(Number(e.ledgerId))?.group_nature === "Income")) {
      throw Object.assign(new Error("Income voucher requires Cash/Bank ledger on Debit and Income ledger on Credit"), { statusCode: 400 });
    }
  } else if (voucherType === "Brokerage") {
    const isCreditor = (lid) => {
      const l = ledgerMap.get(Number(lid));
      return l ? getGroupNames(l.group_id).has("sundry creditors") : false;
    };
    if (!drLines.every((e) => ledgerMap.get(Number(e.ledgerId))?.group_nature === "Expense") || !crLines.every((e) => isCreditor(e.ledgerId))) {
      throw Object.assign(new Error("Brokerage voucher requires Expense ledger on Debit and Broker (Sundry Creditors) ledger on Credit"), { statusCode: 400 });
    }
  }
}

async function createVoucherInTx(q, data, companyId, fyId, userId, { alterOfVoucherId = null } = {}) {
    await periodLockService.assertNotPeriodLocked(companyId, data.date, q);

    let entries = data.entries || [];
    let gstMeta = null;
    if (data.gstTax) {
      const gt = data.gstTax;
      const partyId = Number(gt.party_ledger_id);
      const baseId = Number(gt.base_ledger_id);
      if (!partyId || !baseId) throw Object.assign(new Error("gst_tax requires party_ledger_id and base_ledger_id"), { statusCode: 400 });

      await seedDefaultSystemLedgers(companyId, q);
      const compRows = await q(`SELECT state_code FROM acc_company_settings WHERE company_id = ? LIMIT 1`, [companyId]);
      const partyRows = await q(`SELECT state_code FROM acc_ledgers WHERE id = ? AND company_id = ? AND is_deleted = 0 LIMIT 1`, [partyId, companyId]);
      if (!partyRows.length) throw Object.assign(new Error("Party ledger not found"), { statusCode: 400 });

      const isExport = Boolean(gt.is_export);
      const calc = gstService.calculateGst({
        companyStateCode: compRows?.[0]?.state_code || null,
        partyStateCode: partyRows[0].state_code || null,
        taxableAmount: gt.taxable_amount,
        rate: gt.rate,
        roundOff: Boolean(gt.round_off),
        isExport,
        exportType: gt.export_type || null,
      });
      gstMeta = {
        taxable_amount: calc.taxable_amount,
        hsn_code: gt.hsn_code ? String(gt.hsn_code).trim().slice(0, 16) : null,
        gst_rate: calc.gst_rate,
        cgst_amount: calc.cgst_amount,
        sgst_amount: calc.sgst_amount,
        igst_amount: calc.igst_amount,
        roundoff_amount: calc.roundoff_amount,
        is_export: isExport,
        export_type: isExport ? String(gt.export_type || "LUT_ZERO_RATED").toUpperCase() : null,
        shipping_bill_no: gt.shipping_bill_no ? String(gt.shipping_bill_no).trim().slice(0, 60) : null,
        shipping_bill_date: gt.shipping_bill_date ? toYmd(gt.shipping_bill_date) : null,
      };

      const sysLeds = await q(
        `SELECT id, name FROM acc_ledgers WHERE company_id = ? AND is_deleted = 0 AND name IN ('Output CGST','Output SGST','Output IGST','Input CGST','Input SGST','Input IGST','Round-off')`,
        [companyId]
      );
      const byName = new Map(sysLeds.map((l) => [l.name, l.id]));
      const vt = data.voucherType;
      entries = [];
      if (vt === "Sales") {
        entries.push({ ledgerId: partyId, debit: calc.grand_total, credit: 0 });
        entries.push({ ledgerId: baseId, debit: 0, credit: calc.taxable_amount });
        if (calc.cgst_amount > 0) entries.push({ ledgerId: byName.get("Output CGST"), debit: 0, credit: calc.cgst_amount });
        if (calc.sgst_amount > 0) entries.push({ ledgerId: byName.get("Output SGST"), debit: 0, credit: calc.sgst_amount });
        if (calc.igst_amount > 0) entries.push({ ledgerId: byName.get("Output IGST"), debit: 0, credit: calc.igst_amount });
        if (calc.roundoff_amount > 0) entries.push({ ledgerId: byName.get("Round-off"), debit: 0, credit: calc.roundoff_amount });
        else if (calc.roundoff_amount < 0) entries.push({ ledgerId: byName.get("Round-off"), debit: Math.abs(calc.roundoff_amount), credit: 0 });
      } else if (vt === "Credit Note") {
        entries.push({ ledgerId: baseId, debit: calc.taxable_amount, credit: 0 });
        if (calc.cgst_amount > 0) entries.push({ ledgerId: byName.get("Output CGST"), debit: calc.cgst_amount, credit: 0 });
        if (calc.sgst_amount > 0) entries.push({ ledgerId: byName.get("Output SGST"), debit: calc.sgst_amount, credit: 0 });
        if (calc.igst_amount > 0) entries.push({ ledgerId: byName.get("Output IGST"), debit: calc.igst_amount, credit: 0 });
        if (calc.roundoff_amount > 0) entries.push({ ledgerId: byName.get("Round-off"), debit: calc.roundoff_amount, credit: 0 });
        else if (calc.roundoff_amount < 0) entries.push({ ledgerId: byName.get("Round-off"), debit: 0, credit: Math.abs(calc.roundoff_amount) });
        entries.push({ ledgerId: partyId, debit: 0, credit: calc.grand_total });
      } else if (vt === "Debit Note") {
        entries.push({ ledgerId: partyId, debit: calc.grand_total, credit: 0 });
        entries.push({ ledgerId: baseId, debit: 0, credit: calc.taxable_amount });
        if (calc.cgst_amount > 0) entries.push({ ledgerId: byName.get("Input CGST"), debit: 0, credit: calc.cgst_amount });
        if (calc.sgst_amount > 0) entries.push({ ledgerId: byName.get("Input SGST"), debit: 0, credit: calc.sgst_amount });
        if (calc.igst_amount > 0) entries.push({ ledgerId: byName.get("Input IGST"), debit: 0, credit: calc.igst_amount });
        if (calc.roundoff_amount > 0) entries.push({ ledgerId: byName.get("Round-off"), debit: 0, credit: calc.roundoff_amount });
        else if (calc.roundoff_amount < 0) entries.push({ ledgerId: byName.get("Round-off"), debit: Math.abs(calc.roundoff_amount), credit: 0 });
      } else {
        entries.push({ ledgerId: baseId, debit: calc.taxable_amount, credit: 0 });
        if (calc.cgst_amount > 0) entries.push({ ledgerId: byName.get("Input CGST"), debit: calc.cgst_amount, credit: 0 });
        if (calc.sgst_amount > 0) entries.push({ ledgerId: byName.get("Input SGST"), debit: calc.sgst_amount, credit: 0 });
        if (calc.igst_amount > 0) entries.push({ ledgerId: byName.get("Input IGST"), debit: calc.igst_amount, credit: 0 });
        if (calc.roundoff_amount > 0) entries.push({ ledgerId: byName.get("Round-off"), debit: calc.roundoff_amount, credit: 0 });
        else if (calc.roundoff_amount < 0) entries.push({ ledgerId: byName.get("Round-off"), debit: 0, credit: Math.abs(calc.roundoff_amount) });
        entries.push({ ledgerId: partyId, debit: 0, credit: calc.grand_total });
      }
      let drC = 0n, crC = 0n;
      for (const e of entries) { drC = addCents(drC, toCents(e.debit)); crC = addCents(crC, toCents(e.credit)); }
      if (drC !== crC) throw Object.assign(new Error("GST voucher entries unbalanced"), { statusCode: 400 });
    }

    let tdsMeta = null;
    if (data.tdsTcs) {
      const tt = data.tdsTcs;
      const partyId = Number(tt.party_ledger_id);
      const counterId = Number(tt.counter_ledger_id);
      if (!partyId || !counterId) throw Object.assign(new Error("tds_tcs requires party_ledger_id and counter_ledger_id"), { statusCode: 400 });
      const ttType = String(tt.type || (["Payment", "Receipt"].includes(data.voucherType) ? "TDS" : "TCS")).toUpperCase();
      const secCode = tt.section_code ? String(tt.section_code).trim().toUpperCase().slice(0, 20) : null;
      let rateNum = tt.rate != null ? Number(tt.rate) : null;
      if (rateNum == null && secCode) {
        const secRows = await q(
          `SELECT rate FROM acc_tds_tcs_master WHERE company = ? AND type = ? AND section_code = ? AND is_deleted = 0 LIMIT 1`,
          [companyId, ttType, secCode]
        );
        if (!secRows.length) throw Object.assign(new Error(`TDS/TCS section '${secCode}' not found in master`), { statusCode: 400 });
        rateNum = Number(secRows[0].rate || 0);
      }
      if (rateNum == null) throw Object.assign(new Error("TDS/TCS rate or valid section_code is required"), { statusCode: 400 });

      await seedDefaultSystemLedgers(companyId, q);
      const calcTds = tdsItcService.calculateTdsTcs({ type: ttType, grossAmount: tt.gross_amount, rate: rateNum });
      const sysLeds = await q(
        `SELECT id, name FROM acc_ledgers WHERE company_id = ? AND is_deleted = 0 AND name IN ('TDS Payable','TDS Receivable','TCS Payable','TCS Receivable')`,
        [companyId]
      );
      const byName = new Map(sysLeds.map((l) => [l.name, l.id]));
      tdsMeta = { type: ttType, section: secCode, rate: calcTds.rate, amount: calcTds.tax_amount };

      if (data.gstTax && (data.voucherType === "Sales" || data.voucherType === "Purchase")) {
        const partyLine = entries.find((e) => Number(e.ledgerId) === partyId);
        if (data.voucherType === "Sales") {
          if (partyLine) partyLine.debit = centsToNumber(addCents(toCents(partyLine.debit), toCents(calcTds.tax_amount)));
          if (calcTds.tax_amount > 0) entries.push({ ledgerId: byName.get("TCS Payable"), debit: 0, credit: calcTds.tax_amount });
        } else {
          if (partyLine) partyLine.credit = centsToNumber(addCents(toCents(partyLine.credit), toCents(calcTds.tax_amount)));
          if (calcTds.tax_amount > 0) entries.push({ ledgerId: byName.get("TCS Receivable"), debit: calcTds.tax_amount, credit: 0 });
        }
      } else {
        entries = [];
        if (data.voucherType === "Payment") {
          entries.push({ ledgerId: partyId, debit: calcTds.gross_amount, credit: 0 });
          entries.push({ ledgerId: counterId, debit: 0, credit: calcTds.net_amount });
          if (calcTds.tax_amount > 0) entries.push({ ledgerId: byName.get("TDS Payable"), debit: 0, credit: calcTds.tax_amount });
        } else if (data.voucherType === "Receipt") {
          entries.push({ ledgerId: counterId, debit: calcTds.net_amount, credit: 0 });
          if (calcTds.tax_amount > 0) entries.push({ ledgerId: byName.get("TDS Receivable"), debit: calcTds.tax_amount, credit: 0 });
          entries.push({ ledgerId: partyId, debit: 0, credit: calcTds.gross_amount });
        } else if (data.voucherType === "Sales") {
          entries.push({ ledgerId: partyId, debit: calcTds.net_amount, credit: 0 });
          entries.push({ ledgerId: counterId, debit: 0, credit: calcTds.gross_amount });
          if (calcTds.tax_amount > 0) entries.push({ ledgerId: byName.get("TCS Payable"), debit: 0, credit: calcTds.tax_amount });
        } else if (data.voucherType === "Purchase") {
          entries.push({ ledgerId: counterId, debit: calcTds.gross_amount, credit: 0 });
          if (calcTds.tax_amount > 0) entries.push({ ledgerId: byName.get("TCS Receivable"), debit: calcTds.tax_amount, credit: 0 });
          entries.push({ ledgerId: partyId, debit: 0, credit: calcTds.net_amount });
        }
      }
    }

    const uniqueLedgerIds = [...new Set(entries.map((e) => e.ledgerId))];
    const foundLedgers = await repo.getLedgersByIds(companyId, uniqueLedgerIds, q);
    if (foundLedgers.length !== uniqueLedgerIds.length) {
      const err = new Error("One or more ledgers do not exist or belong to another company");
      err.statusCode = 400;
      throw err;
    }

    const groups = await repo.getCompanyGroupsForLookup(companyId, q);
    const getGroupNames = buildGroupAncestorsMap(groups);
    const ledgerMap = new Map(foundLedgers.map((l) => [Number(l.id), l]));
    validateLedgerGroupsForVoucherType(data.voucherType, entries, ledgerMap, getGroupNames, Boolean(gstMeta || tdsMeta));

    // 2.8 Duplicate invoice check for Sale/Purchase with invoice_no
    if (["Sales", "Purchase"].includes(data.voucherType) && data.invoiceNo) {
      const partyLedgerIds = entries
        .filter((e) => {
          const l = ledgerMap.get(Number(e.ledgerId));
          if (!l) return false;
          const names = getGroupNames(l.group_id);
          return names.has("sundry debtors") || names.has("sundry creditors");
        })
        .map((e) => Number(e.ledgerId));
      if (partyLedgerIds.length) {
        const dupRows = await q(
          `SELECT v.id, v.voucher_no
           FROM acc_voucher v
           INNER JOIN acc_voucher_entry ve ON ve.voucher_id = v.id AND ve.is_deleted = 0
           WHERE v.company = ? AND v.voucher_type = ? AND v.fy_id = ? AND v.invoice_no = ?
             AND ve.ledger_id IN (?) AND v.status IN ('POSTED', 'PENDING') AND v.is_reversal = 0 AND v.is_deleted = 0
           LIMIT 1`,
          [companyId, data.voucherType, fyId, data.invoiceNo, partyLedgerIds]
        );
        if (dupRows.length) {
          throw Object.assign(
            new Error(`Duplicate invoice_no '${data.invoiceNo}' for this party in FY (${dupRows[0].voucher_no})`),
            { statusCode: 400 }
          );
        }
      }
    }

    // 5.7 Verify packet_ref exists in dai_product
    const packetRefs = [...new Set(entries.map((e) => e.packetRef).filter(Boolean))];
    for (const pktRef of packetRefs) {
      const pRows = await q(
        `SELECT id FROM dai_product WHERE company = ? AND (sku = ? OR diamond_no = ? OR mfg_code = ?) AND (deleted = 0 OR deleted IS NULL) LIMIT 1`,
        [companyId, pktRef, pktRef, pktRef]
      );
      if (!pRows.length) {
        const err = new Error(`Packet reference '${pktRef}' does not exist in dai_product`);
        err.statusCode = 400;
        throw err;
      }
    }

    if (data.referenceVoucherId) {
      const refRows = await q(
        `SELECT id FROM acc_voucher WHERE id = ? AND company = ? AND is_deleted = 0 LIMIT 1`,
        [data.referenceVoucherId, companyId]
      );
      if (!refRows.length) {
        const err = new Error("Referenced original voucher not found for this company");
        err.statusCode = 400;
        throw err;
      }
    }

    // 2.7 Approval workflow (maker-checker)
    let voucherStatus = "POSTED";
    const appRows = await q(
      `SELECT approval_enabled, COALESCE(approval_threshold, 0.00) AS approval_threshold FROM acc_company_settings WHERE company_id = ? LIMIT 1`,
      [companyId]
    );
    if (Number(appRows?.[0]?.approval_enabled || 0) === 1 && !data.skipApproval) {
      const totalCents = entries.reduce((acc, e) => addCents(acc, toCents(e.debit)), 0n);
      const threshCents = toCents(appRows[0].approval_threshold);
      if (totalCents > threshCents) {
        voucherStatus = "PENDING";
      }
    }

    const voucherNo = await repo.allocateVoucherNo(companyId, data.voucherType, Number(fyId), q);
    const voucherId = await repo.insertVoucher(
      {
        companyId,
        voucherType: data.voucherType,
        voucherNo,
        fyId: Number(fyId),
        date: data.date,
        dueDate: data.dueDate || null,
        bankDate: data.bankDate || null,
        narration: data.narration,
        invoiceNo: data.invoiceNo || null,
        auditPartyName: data.auditPartyName || null,
        supplierInvoiceDate: data.supplierInvoiceDate || null,
        status: voucherStatus,
        referenceVoucherId: data.referenceVoucherId || null,
        alterOfVoucherId: alterOfVoucherId || null,
        createdBy: userId,
        gstMeta,
        tdsMeta,
      },
      q
    );

    await repo.insertVoucherEntries(voucherId, companyId, entries, q);

    // 4.4 Credit Limit check on Sales / Journal debit to party ledgers
    const warnings = [];
    if (data.voucherType === "Sales" || data.voucherType === "Journal") {
      const partyDrIds = [
        ...new Set(
          entries
            .filter((e) => Number(e.debit || 0) > 0)
            .map((e) => Number(e.ledgerId))
            .filter((lid) => {
              const l = ledgerMap.get(lid);
              const names = l ? getGroupNames(l.group_id) : new Set();
              return names.has("sundry debtors") || names.has("sundry creditors");
            })
        ),
      ];
      if (partyDrIds.length) {
        const settingRows = await q(
          `SELECT credit_limit_mode FROM acc_company_settings WHERE company_id = ? LIMIT 1`,
          [companyId]
        );
        const mode = String(settingRows?.[0]?.credit_limit_mode || "WARN").toUpperCase();
        const limRows = await q(
          `SELECT l.id, l.name, COALESCE(l.credit_limit, 0.00) AS credit_limit,
                  COALESCE(ob.opening_debit, 0.00) - COALESCE(ob.opening_credit, 0.00) AS op_net,
                  COALESCE(SUM(ve.debit - ve.credit), 0.00) AS entry_net
           FROM acc_ledgers l
           LEFT JOIN acc_ledger_opening_balances ob ON ob.ledger_id = l.id AND ob.company_id = l.company_id AND ob.year_id = ? AND ob.is_deleted = 0
           LEFT JOIN acc_voucher_entry ve ON ve.ledger_id = l.id AND ve.company = l.company_id AND ve.is_deleted = 0
           LEFT JOIN acc_voucher v ON v.id = ve.voucher_id AND v.company = ve.company AND v.is_deleted = 0 AND v.fy_id = ?
           WHERE l.company_id = ? AND l.id IN (?) AND l.is_deleted = 0 AND COALESCE(l.credit_limit, 0) > 0
             AND (ve.id IS NULL OR v.id IS NOT NULL)
           GROUP BY l.id, l.name, l.credit_limit, ob.opening_debit, ob.opening_credit`,
          [Number(fyId), Number(fyId), companyId, partyDrIds]
        );
        for (const lr of limRows) {
          const limitCents = toCents(lr.credit_limit);
          const projCents = addCents(toCents(lr.op_net), toCents(lr.entry_net));
          if (projCents > limitCents) {
            const msg = `Credit limit exceeded for ${lr.name}: balance ${centsToNumber(projCents)} > limit ${centsToNumber(limitCents)}`;
            if (mode === "BLOCK") {
              const err = new Error(msg);
              err.statusCode = 400;
              throw err;
            }
            warnings.push(msg);
          }
        }
      }
    }

    if (Array.isArray(data.allocations) && data.allocations.length) {
      await billAllocationService.applyAllocationsInTx(
        q,
        companyId,
        voucherId,
        data.voucherType,
        data.entries,
        data.allocations,
        userId
      );
    }

    if ((data.voucherType === "Receipt" || data.voucherType === "Payment") && data.chequeNo && !data.isPdc) {
      const isRec = data.voucherType === "Receipt";
      const bankLine = entries.find((e) => (isRec ? Number(e.debit || 0) > 0 : Number(e.credit || 0) > 0));
      const partyLine = entries.find((e) => (isRec ? Number(e.credit || 0) > 0 : Number(e.debit || 0) > 0));
      const amtCents = entries.reduce((acc, e) => addCents(acc, toCents(isRec ? e.credit : e.debit)), 0n);
      if (bankLine && partyLine && amtCents > 0n) {
        await q(
          `INSERT INTO acc_cheque (company, cheque_no, bank_ledger_id, party_ledger_id, amount, cheque_date, bank_date, type, status, voucher_id, notes, created_by, is_deleted)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'cleared', ?, ?, ?, 0)`,
          [
            companyId,
            String(data.chequeNo).slice(0, 60),
            Number(bankLine.ledgerId),
            Number(partyLine.ledgerId),
            centsToNumber(amtCents),
            data.chequeDate || data.date,
            data.bankDate || null,
            isRec ? "received" : "issued",
            voucherId,
            data.narration ? String(data.narration).slice(0, 255) : null,
            userId || null,
          ]
        );
      }
    }

    await logAuditInTx(q, {
      actionType: "CREATE",
      moduleName: "Accounting Voucher",
      recordId: voucherId,
      recordReference: voucherNo,
      newValue: { id: voucherId, voucher_no: voucherNo, voucher_type: data.voucherType, entries: data.entries },
      companyId,
    });

    return {
      id: voucherId,
      voucher_no: voucherNo,
      status: voucherStatus,
      message: voucherStatus === "PENDING" ? "Voucher submitted for approval" : "Voucher posted successfully",
      ...(warnings.length ? { warnings } : {}),
    };
}

async function createVoucher(data, companyId, fyId, userId) {
  await validateVoucherFiscalYear(fyId, companyId, data.date);
  if ((data.voucherType === "Receipt" || data.voucherType === "Payment") && data.isPdc) {
    if (!data.chequeNo || !data.chequeDate) {
      throw Object.assign(new Error("PDC requires cheque_no and cheque_date"), { statusCode: 400 });
    }
    await periodLockService.assertNotPeriodLocked(companyId, data.date);
    await periodLockService.assertNotPeriodLocked(companyId, data.chequeDate);
    const isRec = data.voucherType === "Receipt";
    const entries = data.entries || [];
    const bankLine = entries.find((e) => (isRec ? Number(e.debit || 0) > 0 : Number(e.credit || 0) > 0));
    const partyLine = entries.find((e) => (isRec ? Number(e.credit || 0) > 0 : Number(e.debit || 0) > 0));
    const amtCents = entries.reduce((acc, e) => addCents(acc, toCents(isRec ? e.credit : e.debit)), 0n);
    if (!bankLine || !partyLine || amtCents <= 0n) {
      throw Object.assign(new Error("PDC requires valid bank and party ledger lines with amount > 0"), { statusCode: 400 });
    }
    const chequeService = require("./chequeService.js");
    const chq = await chequeService.createCheque(
      companyId,
      {
        cheque_no: data.chequeNo,
        bank_ledger_id: Number(bankLine.ledgerId),
        party_ledger_id: Number(partyLine.ledgerId),
        amount: centsToNumber(amtCents),
        cheque_date: data.chequeDate,
        type: isRec ? "received" : "issued",
        notes: data.narration || null,
      },
      userId
    );
    return {
      id: null,
      cheque_id: chq.id,
      cheque_no: chq.cheque_no,
      voucher_id: null,
      status: "pending",
      is_pdc: true,
      message: "Post-dated cheque recorded (no voucher until cleared)",
    };
  }
  return helper.runInTransaction((q) => createVoucherInTx(q, data, companyId, fyId, userId));
}

async function reverseVoucherInTx(q, orig, companyId, userId) {
    const voucherId = orig.id;
    const origEntries = await repo.getVoucherEntries(voucherId, companyId, q);
    if (origEntries.length < 2) {
      const err = new Error("Cannot reverse voucher with fewer than 2 entries");
      err.statusCode = 400;
      throw err;
    }

    const reversedEntries = origEntries.map((e) => ({
      ledgerId: e.ledger_id,
      debit: centsToNumber(toCents(e.credit)),
      credit: centsToNumber(toCents(e.debit)),
      ...(e.currency ? { currency: e.currency, fxRate: e.fx_rate, foreignAmount: e.foreign_amount } : {}),
    }));

    const reversalNo = await repo.allocateVoucherNo(companyId, orig.voucher_type, orig.fy_id, q);
    const today = new Date().toISOString().slice(0, 10);
    await periodLockService.assertNotPeriodLocked(companyId, orig.date, q);
    await periodLockService.assertNotPeriodLocked(companyId, today, q);
    const reversalId = await repo.insertVoucher(
      {
        companyId,
        voucherType: orig.voucher_type,
        voucherNo: reversalNo,
        fyId: orig.fy_id,
        date: today,
        narration: `Reversal of ${orig.voucher_no}`,
        createdBy: userId,
        isReversal: true,
      },
      q
    );

    await repo.insertVoucherEntries(reversalId, companyId, reversedEntries, q);
    await repo.markVoucherReversed(voucherId, reversalId, companyId, q);
    await billAllocationRepo.reverseAllocationsByPayment(companyId, voucherId, q);
    await einvoiceService.markEinvoiceForCancellation(companyId, voucherId, q);

    await logAuditInTx(q, {
      actionType: "UPDATE",
      moduleName: "Accounting Voucher",
      recordId: voucherId,
      recordReference: `${orig.voucher_no} -> ${reversalNo}`,
      oldValue: { status: orig.status },
      newValue: { status: "REVERSED", reversed_voucher_id: reversalId, reversal_no: reversalNo },
      companyId,
    });

    return { id: reversalId, voucher_no: reversalNo, message: `Voucher reversed as ${reversalNo}` };
}

async function reverseVoucher(voucherId, companyId, userId) {
  return helper.runInTransaction(async (q) => {
    const orig = await repo.getVoucherByIdForUpdate(voucherId, companyId, q);
    if (!orig) {
      const err = new Error("Voucher not found or access denied");
      err.statusCode = 404;
      throw err;
    }
    if (orig.status === "REVERSED") {
      const err = new Error("Voucher is already reversed");
      err.statusCode = 400;
      throw err;
    }
    return reverseVoucherInTx(q, orig, companyId, userId);
  });
}

async function alterVoucher(voucherId, data, companyId, fyId, userId) {
  await validateVoucherFiscalYear(fyId, companyId, data.date);

  return helper.runInTransaction(async (q) => {
    const orig = await repo.getVoucherByIdForUpdate(voucherId, companyId, q);
    if (!orig) {
      throw Object.assign(new Error("Voucher not found or access denied"), { statusCode: 404 });
    }
    if (orig.source_table) {
      throw Object.assign(new Error("Stock-posted vouchers cannot be altered"), { statusCode: 400 });
    }
    if (orig.status === "REVERSED" || Number(orig.is_reversal) === 1) {
      throw Object.assign(new Error("Already reversed or reversal voucher cannot be altered"), { statusCode: 409 });
    }
    if (orig.status === "PENDING") {
      throw Object.assign(new Error("Pending approval voucher cannot be altered"), { statusCode: 400 });
    }

    await periodLockService.assertNotPeriodLocked(companyId, orig.date, q);
    await periodLockService.assertNotPeriodLocked(companyId, data.date, q);

    const einvRows = await q(
      `SELECT id FROM acc_einvoice WHERE voucher_id = ? AND company = ? AND status = 'GENERATED' LIMIT 1`,
      [orig.id, companyId]
    );
    if (einvRows.length) {
      throw Object.assign(new Error("Voucher with active e-invoice cannot be altered"), { statusCode: 400 });
    }

    const billAllocRows = await q(
      `SELECT id FROM acc_voucher_allocation WHERE bill_voucher_id = ? AND company = ? AND is_reversed = 0 AND is_deleted = 0 LIMIT 1`,
      [orig.id, companyId]
    );
    if (billAllocRows.length) {
      throw Object.assign(new Error("Bill has active allocations against it and cannot be altered"), { statusCode: 400 });
    }

    const refRows = await q(
      `SELECT id FROM acc_voucher WHERE reference_voucher_id = ? AND company = ? AND is_deleted = 0 AND status != 'REVERSED' LIMIT 1`,
      [orig.id, companyId]
    );
    if (refRows.length) {
      throw Object.assign(new Error("Voucher is referenced by another active voucher and cannot be altered"), { statusCode: 400 });
    }

    const rev = await reverseVoucherInTx(q, orig, companyId, userId);
    const created = await createVoucherInTx(q, data, companyId, fyId, userId, { alterOfVoucherId: orig.id });

    await logAuditInTx(q, {
      actionType: "UPDATE",
      moduleName: "Accounting Voucher Alter",
      recordId: orig.id,
      recordReference: `${orig.voucher_no} -> ${created.voucher_no}`,
      oldValue: { id: orig.id, voucher_no: orig.voucher_no },
      newValue: { reversal_id: rev.id, new_id: created.id, new_voucher_no: created.voucher_no },
      companyId,
    });

    return {
      ...created,
      altered_voucher_id: orig.id,
      reversal_id: rev.id,
      reversal_no: rev.voucher_no,
      message: `Voucher ${orig.voucher_no} altered to ${created.voucher_no}`,
    };
  });
}

async function listVouchers(companyId, fyId, filters = {}) {
  return repo.getVouchers(companyId, fyId, filters);
}

async function getLedgerBalances(companyId, fyId) {
  const rows = await repo.getLedgerBalancesRaw(companyId, fyId);
  return rows.map((r) => {
    const opDr = toCents(r.opening_debit);
    const opCr = toCents(r.opening_credit);
    const pDr = toCents(r.period_debit);
    const pCr = toCents(r.period_credit);

    const netCents = subCents(addCents(opDr, pDr), addCents(opCr, pCr));
    const closingDr = netCents > 0n ? centsToNumber(netCents) : 0;
    const closingCr = netCents < 0n ? centsToNumber(-netCents) : 0;

    return {
      ledger_id: r.ledger_id,
      ledger_name: r.ledger_name,
      ledger_code: r.ledger_code,
      group_id: r.group_id,
      group_name: r.group_name,
      group_nature: r.group_nature,
      opening_debit: centsToNumber(opDr),
      opening_credit: centsToNumber(opCr),
      period_debit: centsToNumber(pDr),
      period_credit: centsToNumber(pCr),
      closing_debit: closingDr,
      closing_credit: closingCr,
      net_balance: centsToNumber(netCents),
    };
  });
}

async function approveVoucher(voucherId, companyId, userId) {
  return helper.runInTransaction(async (q) => {
    const orig = await repo.getVoucherByIdForUpdate(voucherId, companyId, q);
    if (!orig) throw Object.assign(new Error("Voucher not found or access denied"), { statusCode: 404 });
    if (orig.status !== "PENDING") throw Object.assign(new Error(`Only PENDING vouchers can be approved (current: ${orig.status})`), { statusCode: 400 });
    if (orig.created_by && userId && Number(orig.created_by) === Number(userId)) {
      throw Object.assign(new Error("Maker cannot approve their own voucher"), { statusCode: 403 });
    }
    await q(
      `UPDATE acc_voucher SET status = 'POSTED', approved_by = ?, approved_at = NOW() WHERE id = ? AND company = ?`,
      [userId || null, voucherId, companyId]
    );
    await logAuditInTx(q, {
      actionType: "UPDATE",
      moduleName: "Accounting Voucher Approval",
      recordId: voucherId,
      recordReference: orig.voucher_no,
      oldValue: { status: "PENDING" },
      newValue: { status: "POSTED", approved_by: userId },
      companyId,
    });
    return { id: voucherId, voucher_no: orig.voucher_no, status: "POSTED", message: "Voucher approved and posted" };
  });
}

async function rejectVoucher(voucherId, companyId, userId, reason = null) {
  return helper.runInTransaction(async (q) => {
    const orig = await repo.getVoucherByIdForUpdate(voucherId, companyId, q);
    if (!orig) throw Object.assign(new Error("Voucher not found or access denied"), { statusCode: 404 });
    if (orig.status !== "PENDING") throw Object.assign(new Error(`Only PENDING vouchers can be rejected (current: ${orig.status})`), { statusCode: 400 });
    await q(
      `UPDATE acc_voucher SET status = 'CANCELLED', reject_reason = ?, approved_by = ?, approved_at = NOW() WHERE id = ? AND company = ?`,
      [reason ? String(reason).slice(0, 255) : "Rejected", userId || null, voucherId, companyId]
    );
    await logAuditInTx(q, {
      actionType: "UPDATE",
      moduleName: "Accounting Voucher Approval",
      recordId: voucherId,
      recordReference: orig.voucher_no,
      oldValue: { status: "PENDING" },
      newValue: { status: "CANCELLED", reject_reason: reason || "Rejected" },
      companyId,
    });
    return { id: voucherId, voucher_no: orig.voucher_no, status: "CANCELLED", message: "Voucher rejected and cancelled" };
  });
}

module.exports = {
  createVoucher,
  reverseVoucher,
  alterVoucher,
  approveVoucher,
  rejectVoucher,
  listVouchers,
  getLedgerBalances,
};
