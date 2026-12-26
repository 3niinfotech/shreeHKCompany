const repo = require("../../repositories/accounting/voucherReportsRepository.js");
const trialBalanceService = require("./trialBalanceService.js");
const { toCents, addCents, subCents, centsToNumber } = require("../../utils/moneyMath.js");

function toYmd(val) {
  if (!val) return "";
  if (val instanceof Date) {
    const y = val.getFullYear();
    const m = String(val.getMonth() + 1).padStart(2, "0");
    const d = String(val.getDate()).padStart(2, "0");
    return `${y}-${m}-${d}`;
  }
  return String(val).slice(0, 10);
}

async function getPartyLedgerReport(companyId, ledgerId, fyId = 0, fromDate = null, toDate = null) {
  if (!ledgerId) {
    return {
      ledger: null,
      opening_balance: 0,
      opening_side: "Dr",
      closing_balance: 0,
      closing_side: "Dr",
      total_debit: 0,
      total_credit: 0,
      vouchers: [],
    };
  }
  const data = await trialBalanceService.getLedgerDrilldown(companyId, ledgerId, fyId, fromDate, toDate);
  let totalDr = 0n;
  let totalCr = 0n;
  const vouchers = (data.vouchers || []).map((v) => {
    totalDr = addCents(totalDr, toCents(v.debit));
    totalCr = addCents(totalCr, toCents(v.credit));
    return {
      ...v,
      date: toYmd(v.date),
    };
  });
  return {
    ...data,
    total_debit: centsToNumber(totalDr),
    total_credit: centsToNumber(totalCr),
    vouchers,
  };
}

async function getDayBookReport(companyId, fyId = 0, fromDate = null, toDate = null, voucherType = null) {
  const rows = await repo.getDayBookRows(companyId, fyId, fromDate, toDate, voucherType);
  const dayMap = new Map();
  let grandDr = 0n;
  let grandCr = 0n;

  for (const r of rows) {
    const dateKey = toYmd(r.date);
    if (!dayMap.has(dateKey)) {
      dayMap.set(dateKey, {
        date: dateKey,
        _dr: 0n,
        _cr: 0n,
        voucherMap: new Map(),
      });
    }
    const day = dayMap.get(dateKey);
    if (!day.voucherMap.has(r.voucher_id)) {
      day.voucherMap.set(r.voucher_id, {
        voucher_id: r.voucher_id,
        date: dateKey,
        voucher_no: r.voucher_no,
        voucher_type: r.voucher_type,
        narration: r.narration || "",
        status: r.status,
        is_reversal: Number(r.is_reversal || 0) === 1,
        _dr: 0n,
        _cr: 0n,
        lines: [],
      });
    }
    const v = day.voucherMap.get(r.voucher_id);
    const dr = toCents(r.debit);
    const cr = toCents(r.credit);
    v._dr = addCents(v._dr, dr);
    v._cr = addCents(v._cr, cr);
    day._dr = addCents(day._dr, dr);
    day._cr = addCents(day._cr, cr);
    grandDr = addCents(grandDr, dr);
    grandCr = addCents(grandCr, cr);
    v.lines.push({
      entry_id: r.entry_id,
      ledger_id: r.ledger_id,
      ledger_name: r.ledger_name,
      debit: centsToNumber(dr),
      credit: centsToNumber(cr),
    });
  }

  const days = [];
  for (const d of dayMap.values()) {
    const vouchers = [];
    for (const v of d.voucherMap.values()) {
      vouchers.push({
        voucher_id: v.voucher_id,
        date: v.date,
        voucher_no: v.voucher_no,
        voucher_type: v.voucher_type,
        narration: v.narration,
        status: v.status,
        is_reversal: v.is_reversal,
        total_debit: centsToNumber(v._dr),
        total_credit: centsToNumber(v._cr),
        lines: v.lines,
      });
    }
    days.push({
      date: d.date,
      total_debit: centsToNumber(d._dr),
      total_credit: centsToNumber(d._cr),
      vouchers,
    });
  }

  const diff = subCents(grandDr, grandCr);
  return {
    days,
    totals: {
      total_debit: centsToNumber(grandDr),
      total_credit: centsToNumber(grandCr),
      difference: centsToNumber(diff < 0n ? -diff : diff),
      is_balanced: diff === 0n,
    },
  };
}

async function getCashBankBookReport(companyId, ledgerId = null, fyId = 0, fromDate = null, toDate = null) {
  const ledgers = await repo.getCashBankLedgers(companyId);
  if (!ledgers.length) {
    return {
      ledgers: [],
      selected_ledger: null,
      opening_balance: 0,
      opening_side: "Dr",
      total_receipts: 0,
      total_payments: 0,
      closing_balance: 0,
      closing_side: "Dr",
      days: [],
      vouchers: [],
    };
  }

  const targetId = ledgerId ? Number(ledgerId) : Number(ledgers[0].id);
  const selected = ledgers.find((l) => Number(l.id) === targetId);
  if (!selected) {
    const err = new Error("Cash/Bank ledger not found or not in Cash-in-hand / Bank Accounts");
    err.statusCode = 404;
    throw err;
  }

  const drill = await trialBalanceService.getLedgerDrilldown(companyId, targetId, fyId, fromDate, toDate);
  const opSign = drill.opening_side === "Cr" ? -1n : 1n;
  let runningNet = opSign * toCents(drill.opening_balance);
  let totalReceipts = 0n;
  let totalPayments = 0n;

  const dayMap = new Map();
  const vouchers = (drill.vouchers || []).map((v) => {
    const dStr = toYmd(v.date);
    if (!dayMap.has(dStr)) {
      dayMap.set(dStr, {
        date: dStr,
        _open: runningNet,
        _rec: 0n,
        _pay: 0n,
        _close: runningNet,
        vouchers: [],
      });
    }
    const day = dayMap.get(dStr);
    const dr = toCents(v.debit);
    const cr = toCents(v.credit);
    day._rec = addCents(day._rec, dr);
    day._pay = addCents(day._pay, cr);
    runningNet = subCents(addCents(runningNet, dr), cr);
    day._close = runningNet;
    totalReceipts = addCents(totalReceipts, dr);
    totalPayments = addCents(totalPayments, cr);

    const row = { ...v, date: dStr };
    day.vouchers.push(row);
    return row;
  });

  const days = [];
  for (const d of dayMap.values()) {
    days.push({
      date: d.date,
      opening_balance: centsToNumber(d._open < 0n ? -d._open : d._open),
      opening_side: d._open >= 0n ? "Dr" : "Cr",
      receipts: centsToNumber(d._rec),
      payments: centsToNumber(d._pay),
      closing_balance: centsToNumber(d._close < 0n ? -d._close : d._close),
      closing_side: d._close >= 0n ? "Dr" : "Cr",
      vouchers: d.vouchers,
    });
  }

  return {
    ledgers,
    selected_ledger: drill.ledger,
    opening_balance: drill.opening_balance,
    opening_side: drill.opening_side,
    total_receipts: centsToNumber(totalReceipts),
    total_payments: centsToNumber(totalPayments),
    closing_balance: drill.closing_balance,
    closing_side: drill.closing_side,
    days,
    vouchers,
  };
}

module.exports = {
  getPartyLedgerReport,
  getDayBookReport,
  getCashBankBookReport,
};
