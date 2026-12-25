const repo = require("../../repositories/accounting/billAllocationRepository.js");
const { seedDefaultSystemLedgers } = require("../../repositories/accounting/accountGroupLedgerRepository.js");
const { toCents, addCents, subCents, centsToNumber } = require("../../utils/moneyMath.js");

function mulForeignToCents(foreignAmount, rate) {
  const fScaled = BigInt(Math.round(Number(foreignAmount || 0) * 10000));
  const rScaled = BigInt(Math.round(Number(rate || 1) * 1000000));
  const prod = fScaled * rScaled;
  return prod >= 0n ? (prod + 50000000n) / 100000000n : (prod - 50000000n) / 100000000n;
}

function expectedBillTypeForVoucher(voucherType) {
  if (voucherType === "Receipt") return "Sales";
  if (voucherType === "Payment") return "Purchase";
  return null;
}

async function getOpenBills(companyId, ledgerId, voucherType) {
  const billType = expectedBillTypeForVoucher(voucherType);
  if (!billType) {
    const err = new Error("Open bills are only supported for Receipt or Payment");
    err.statusCode = 400;
    throw err;
  }
  const rows = await repo.getOpenBillsForLedger(companyId, ledgerId, billType);
  return rows.map((r) => {
    const billCents = toCents(r.bill_amount);
    const allocCents = toCents(r.allocated_amount);
    const outCents = subCents(billCents, allocCents);
    return {
      voucher_id: r.voucher_id,
      voucher_no: r.voucher_no,
      voucher_type: r.voucher_type,
      date: r.date,
      narration: r.narration || "",
      bill_amount: centsToNumber(billCents),
      allocated_amount: centsToNumber(allocCents),
      outstanding_amount: centsToNumber(outCents),
    };
  });
}

async function applyAllocationsInTx(qFn, companyId, paymentVoucherId, voucherType, entries, allocations, userId) {
  if (!Array.isArray(allocations) || !allocations.length) return;
  const expectedBillType = expectedBillTypeForVoucher(voucherType);
  if (!expectedBillType) {
    const err = new Error("Bill allocations are only allowed on Receipt or Payment vouchers");
    err.statusCode = 400;
    throw err;
  }

  // Sum party line amount on this Receipt/Payment
  // Receipt: Credit is party; Payment: Debit is party
  let partyLineCents = 0n;
  for (const e of entries) {
    partyLineCents = addCents(partyLineCents, voucherType === "Receipt" ? toCents(e.credit) : toCents(e.debit));
  }

  const VALID_REF_TYPES = new Set(["NEW_REF", "AGST_REF", "ADVANCE", "ON_ACCOUNT"]);
  const seenBills = new Set();
  const rawItems = [];
  for (const item of allocations) {
    const refType = item.ref_type ? String(item.ref_type).trim().toUpperCase() : null;
    if (refType && !VALID_REF_TYPES.has(refType)) {
      const err = new Error(`Invalid allocation ref_type: ${refType}`);
      err.statusCode = 400;
      throw err;
    }
    const billRefNo = item.bill_ref_no ? String(item.bill_ref_no).trim().slice(0, 80) : null;
    const isAgst = refType === "AGST_REF" || (!refType && item.bill_voucher_id != null && Number(item.bill_voucher_id) > 0);
    const billId = isAgst ? Number(item.bill_voucher_id) : null;
    const fAmt = item.foreign_amount != null && Number(item.foreign_amount) > 0 ? Number(item.foreign_amount) : null;
    const amtCents = toCents(item.amount || 0);
    if ((isAgst && !billId) || (amtCents <= 0n && !fAmt)) {
      const err = new Error(isAgst ? "AGST_REF allocation requires valid bill_voucher_id and amount > 0" : "Each allocation must have amount > 0");
      err.statusCode = 400;
      throw err;
    }
    if (isAgst) {
      if (seenBills.has(billId)) {
        const err = new Error(`Duplicate bill_voucher_id ${billId} in allocations`);
        err.statusCode = 400;
        throw err;
      }
      seenBills.add(billId);
    }
    rawItems.push({ bill_voucher_id: billId, ref_type: refType, bill_ref_no: billRefNo, isAgst, amtCents, foreign_amount: fAmt });
  }

  const billRows = seenBills.size ? await repo.getBillsForAllocationLock(companyId, [...seenBills], qFn) : [];
  const billMap = new Map(billRows.map((b) => [Number(b.voucher_id), b]));

  const partyLine = entries.find((e) => (voucherType === "Receipt" ? toCents(e.credit) > 0n : toCents(e.debit) > 0n));
  const settleRate = partyLine?.fxRate || null;

  const normalized = [];
  let totalSettleBaseCents = 0n;
  let totalFxGainCents = 0n;

  for (const item of rawItems) {
    if (!item.isAgst) {
      totalSettleBaseCents = addCents(totalSettleBaseCents, item.amtCents);
      normalized.push({
        bill_voucher_id: null,
        ref_type: item.ref_type,
        bill_ref_no: item.bill_ref_no,
        amtCents: item.amtCents,
        amount: centsToNumber(item.amtCents),
      });
      continue;
    }
    const bill = billMap.get(item.bill_voucher_id);
    if (!bill || bill.status !== "POSTED" || Number(bill.is_reversal) === 1 || bill.voucher_type !== expectedBillType) {
      const err = new Error(`Bill #${item.bill_voucher_id} is not an open posted ${expectedBillType} voucher in this company`);
      err.statusCode = 400;
      throw err;
    }

    let billSettleCents = item.amtCents;
    let paySettleCents = item.amtCents;
    if (item.foreign_amount && bill.bill_fx_rate && settleRate) {
      billSettleCents = mulForeignToCents(item.foreign_amount, Number(bill.bill_fx_rate));
      paySettleCents = mulForeignToCents(item.foreign_amount, Number(settleRate));
      const gain = voucherType === "Receipt"
        ? subCents(paySettleCents, billSettleCents)
        : subCents(billSettleCents, paySettleCents);
      totalFxGainCents = addCents(totalFxGainCents, gain);
    }

    const outstandingCents = subCents(toCents(bill.bill_amount), toCents(bill.allocated_amount));
    if (billSettleCents > outstandingCents) {
      const err = new Error(
        `Over-allocation rejected for ${bill.voucher_no}: requested ${centsToNumber(billSettleCents)}, outstanding ${centsToNumber(outstandingCents)}`
      );
      err.statusCode = 400;
      throw err;
    }

    totalSettleBaseCents = addCents(totalSettleBaseCents, paySettleCents);
    normalized.push({
      bill_voucher_id: item.bill_voucher_id,
      ref_type: item.ref_type,
      bill_ref_no: item.bill_ref_no,
      amtCents: billSettleCents,
      amount: centsToNumber(billSettleCents),
    });
  }

  if (totalSettleBaseCents > partyLineCents) {
    const err = new Error("Total allocated amount cannot exceed Receipt/Payment party amount");
    err.statusCode = 400;
    throw err;
  }

  if (totalFxGainCents !== 0n && partyLine) {
    await seedDefaultSystemLedgers(companyId, qFn);
    const fxRows = await qFn(
      `SELECT id FROM acc_ledgers WHERE company_id = ? AND name = 'Exchange Gain/Loss' AND is_deleted = 0 LIMIT 1`,
      [companyId]
    );
    if (!fxRows.length) throw new Error("System Exchange Gain/Loss ledger missing");
    const fxLedgerId = fxRows[0].id;

    if (voucherType === "Receipt") {
      // Adjust party Credit from payBase to billBase (= payBase - gain)
      const newPartyCr = subCents(toCents(partyLine.credit), totalFxGainCents);
      await qFn(
        `UPDATE acc_voucher_entry SET credit = ? WHERE voucher_id = ? AND company = ? AND ledger_id = ? AND credit > 0 AND is_deleted = 0 LIMIT 1`,
        [centsToNumber(newPartyCr), paymentVoucherId, companyId, partyLine.ledgerId]
      );
    } else {
      // Payment: adjust party Debit from payBase to billBase (= payBase + gain)
      const newPartyDr = addCents(toCents(partyLine.debit), totalFxGainCents);
      await qFn(
        `UPDATE acc_voucher_entry SET debit = ? WHERE voucher_id = ? AND company = ? AND ledger_id = ? AND debit > 0 AND is_deleted = 0 LIMIT 1`,
        [centsToNumber(newPartyDr), paymentVoucherId, companyId, partyLine.ledgerId]
      );
    }
    await qFn(
      `INSERT INTO acc_voucher_entry (voucher_id, company, ledger_id, debit, credit, is_deleted) VALUES (?, ?, ?, ?, ?, 0)`,
      [
        paymentVoucherId,
        companyId,
        fxLedgerId,
        totalFxGainCents < 0n ? centsToNumber(-totalFxGainCents) : 0,
        totalFxGainCents > 0n ? centsToNumber(totalFxGainCents) : 0,
      ]
    );
  }

  await repo.insertAllocations(companyId, paymentVoucherId, normalized, userId, qFn);
}

function addDaysYmd(ymd, days) {
  if (!days || days <= 0) return ymd;
  const dt = new Date(`${ymd}T00:00:00Z`);
  dt.setUTCDate(dt.getUTCDate() + Number(days));
  return dt.toISOString().slice(0, 10);
}

function diffDaysYmd(asOnYmd, fromYmd) {
  const a = new Date(`${asOnYmd}T00:00:00Z`).getTime();
  const b = new Date(`${fromYmd}T00:00:00Z`).getTime();
  return Math.floor((a - b) / 86400000);
}

async function getAgeingReport(companyId, asOnDate, fyId = 0, creditDays = null) {
  const asOn = asOnDate || new Date().toISOString().slice(0, 10);
  const hasExplicitCreditDays = creditDays !== null && creditDays !== undefined && Number(creditDays) > 0;
  const cDays = hasExplicitCreditDays ? Math.max(0, parseInt(creditDays, 10) || 0) : 0;

  const [billRows, partyRows] = await Promise.all([
    repo.getAgeingBillRows(companyId, asOn, fyId),
    repo.getAgeingPartySummaryRows(companyId, asOn, fyId),
  ]);

  const billsByLedger = new Map();
  for (const b of billRows) {
    const billCents = toCents(b.bill_amount);
    const allocCents = toCents(b.allocated_amount);
    const outCents = subCents(billCents, allocCents);
    if (outCents <= 0n) continue;

    const effDays = hasExplicitCreditDays ? cDays : Math.max(0, Number(b.ledger_credit_days || 0));
    const dueDate = b.due_date || addDaysYmd(b.date, effDays);
    const ageDays = diffDaysYmd(asOn, dueDate);
    let bucket = "0-30";
    if (ageDays > 90) bucket = "90+";
    else if (ageDays > 60) bucket = "61-90";
    else if (ageDays > 30) bucket = "31-60";

    const list = billsByLedger.get(b.ledger_id) || [];
    list.push({
      voucher_id: b.voucher_id,
      voucher_no: b.voucher_no,
      voucher_type: b.voucher_type,
      date: b.date,
      due_date: dueDate,
      age_days: ageDays,
      bucket,
      bill_amount: centsToNumber(billCents),
      allocated_amount: centsToNumber(allocCents),
      outstanding_amount: centsToNumber(outCents),
      _outCents: outCents,
    });
    billsByLedger.set(b.ledger_id, list);
  }

  const parties = [];
  let grandReceivable = 0n;
  let grandPayable = 0n;
  let grandUnallocatedAdv = 0n;
  let grandDiff = 0n;

  for (const p of partyRows) {
    const openBills = billsByLedger.get(p.ledger_id) || [];
    let b0_30 = 0n, b31_60 = 0n, b61_90 = 0n, b90p = 0n;
    let openSalesCents = 0n;
    let openPurchaseCents = 0n;

    for (const ob of openBills) {
      if (ob.voucher_type === "Sales") openSalesCents = addCents(openSalesCents, ob._outCents);
      else openPurchaseCents = addCents(openPurchaseCents, ob._outCents);

      if (ob.bucket === "0-30") b0_30 = addCents(b0_30, ob._outCents);
      else if (ob.bucket === "31-60") b31_60 = addCents(b31_60, ob._outCents);
      else if (ob.bucket === "61-90") b61_90 = addCents(b61_90, ob._outCents);
      else b90p = addCents(b90p, ob._outCents);
    }

    const unallocRecCents = subCents(toCents(p.receipt_credit), toCents(p.allocated_receipt));
    const unallocPayCents = subCents(toCents(p.payment_debit), toCents(p.allocated_payment));
    const unallocAdvNetCents = subCents(unallocPayCents, unallocRecCents); // +Dr advance paid, -Cr advance received

    const ledgerNetCents = subCents(
      addCents(toCents(p.fy_opening_debit), toCents(p.total_debit)),
      addCents(toCents(p.fy_opening_credit), toCents(p.total_credit))
    );

    const isDebtor = String(p.group_name || "").toLowerCase().includes("debtor");
    const billTotalCents = addCents(addCents(b0_30, b31_60), addCents(b61_90, b90p));
    const billNetCents = subCents(openSalesCents, openPurchaseCents);
    const ageingPlusAdvCents = addCents(billNetCents, unallocAdvNetCents);
    const diffCents = subCents(ledgerNetCents, ageingPlusAdvCents);

    if (billTotalCents === 0n && unallocAdvNetCents === 0n && ledgerNetCents === 0n) continue;

    if (isDebtor) grandReceivable = addCents(grandReceivable, billTotalCents);
    else grandPayable = addCents(grandPayable, billTotalCents);
    grandUnallocatedAdv = addCents(grandUnallocatedAdv, unallocAdvNetCents);
    grandDiff = addCents(grandDiff, diffCents);

    parties.push({
      ledger_id: p.ledger_id,
      ledger_name: p.ledger_name,
      group_name: p.group_name,
      type: isDebtor ? "Receivable" : "Payable",
      bucket_0_30: centsToNumber(b0_30),
      bucket_31_60: centsToNumber(b31_60),
      bucket_61_90: centsToNumber(b61_90),
      bucket_90_plus: centsToNumber(b90p),
      total_bill_outstanding: centsToNumber(billTotalCents),
      unallocated_advance: centsToNumber(unallocAdvNetCents < 0n ? -unallocAdvNetCents : unallocAdvNetCents),
      unallocated_advance_side: unallocAdvNetCents >= 0n ? "Dr" : "Cr",
      ledger_balance: centsToNumber(ledgerNetCents < 0n ? -ledgerNetCents : ledgerNetCents),
      ledger_balance_side: ledgerNetCents >= 0n ? "Dr" : "Cr",
      difference: centsToNumber(diffCents),
      bills: openBills.map(({ _outCents, ...rest }) => rest),
    });
  }

  return {
    as_on: asOn,
    credit_days: cDays,
    parties,
    totals: {
      total_receivable: centsToNumber(grandReceivable),
      total_payable: centsToNumber(grandPayable),
      unallocated_advance_net: centsToNumber(grandUnallocatedAdv),
      difference: centsToNumber(grandDiff),
      is_reconciled: grandDiff === 0n,
    },
  };
}

module.exports = {
  getOpenBills,
  applyAllocationsInTx,
  getAgeingReport,
};
