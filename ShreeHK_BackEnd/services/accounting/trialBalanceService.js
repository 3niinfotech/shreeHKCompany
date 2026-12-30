const repo = require("../../repositories/accounting/trialBalanceRepository.js");
const { toCents, addCents, subCents, centsToNumber } = require("../../utils/moneyMath.js");

const NATURE_ORDER = ["Asset", "Liability", "Income", "Expense"];

async function getTrialBalance(companyId, fyId, fromDate = null, toDate = null, costCentreId = 0) {
  const [groups, ledgerRows] = await Promise.all([
    repo.getAllGroups(companyId),
    repo.getTrialBalanceLedgerRows(companyId, fyId, fromDate, toDate, costCentreId),
  ]);

  const ledgersByGroup = new Map();
  let grandOpeningDr = 0n;
  let grandOpeningCr = 0n;
  let grandPeriodDr = 0n;
  let grandPeriodCr = 0n;
  let grandClosingDr = 0n;
  let grandClosingCr = 0n;
  let fyOpeningOnlyDr = 0n;
  let fyOpeningOnlyCr = 0n;

  for (const r of ledgerRows) {
    const fyOpDr = toCents(r.fy_opening_debit);
    const fyOpCr = toCents(r.fy_opening_credit);
    fyOpeningOnlyDr = addCents(fyOpeningOnlyDr, fyOpDr);
    fyOpeningOnlyCr = addCents(fyOpeningOnlyCr, fyOpCr);

    const preDr = toCents(r.pre_debit);
    const preCr = toCents(r.pre_credit);
    const opNet = subCents(addCents(fyOpDr, preDr), addCents(fyOpCr, preCr));
    const openingDr = opNet > 0n ? opNet : 0n;
    const openingCr = opNet < 0n ? -opNet : 0n;

    const periodDr = toCents(r.period_debit);
    const periodCr = toCents(r.period_credit);

    const closeNet = subCents(addCents(openingDr, periodDr), addCents(openingCr, periodCr));
    const closingDr = closeNet > 0n ? closeNet : 0n;
    const closingCr = closeNet < 0n ? -closeNet : 0n;

    grandOpeningDr = addCents(grandOpeningDr, openingDr);
    grandOpeningCr = addCents(grandOpeningCr, openingCr);
    grandPeriodDr = addCents(grandPeriodDr, periodDr);
    grandPeriodCr = addCents(grandPeriodCr, periodCr);
    grandClosingDr = addCents(grandClosingDr, closingDr);
    grandClosingCr = addCents(grandClosingCr, closingCr);

    const item = {
      key: `ledger-${r.ledger_id}`,
      row_type: "ledger",
      ledger_id: r.ledger_id,
      name: r.ledger_name,
      code: r.ledger_code || "",
      group_id: r.group_id,
      nature: r.group_nature,
      _opDr: openingDr,
      _opCr: openingCr,
      _pDr: periodDr,
      _pCr: periodCr,
      _clDr: closingDr,
      _clCr: closingCr,
      opening_debit: centsToNumber(openingDr),
      opening_credit: centsToNumber(openingCr),
      period_debit: centsToNumber(periodDr),
      period_credit: centsToNumber(periodCr),
      closing_debit: centsToNumber(closingDr),
      closing_credit: centsToNumber(closingCr),
    };

    if (!ledgersByGroup.has(r.group_id)) ledgersByGroup.set(r.group_id, []);
    ledgersByGroup.get(r.group_id).push(item);
  }

  const groupMap = new Map();
  for (const g of groups) {
    groupMap.set(Number(g.id), {
      key: `group-${g.id}`,
      row_type: "group",
      group_id: g.id,
      parent_id: g.parent_id ? Number(g.parent_id) : null,
      name: g.name,
      nature: g.nature,
      is_system: g.is_system,
      _childGroups: [],
      _ledgers: ledgersByGroup.get(g.id) || [],
    });
  }

  const topGroups = [];
  for (const node of groupMap.values()) {
    if (node.parent_id && groupMap.has(node.parent_id)) {
      groupMap.get(node.parent_id)._childGroups.push(node);
    } else {
      topGroups.push(node);
    }
  }

  const rollupNode = (node) => {
    const subRows = node._childGroups.map(rollupNode);
    let opDr = 0n;
    let opCr = 0n;
    let pDr = 0n;
    let pCr = 0n;
    let clDr = 0n;
    let clCr = 0n;

    for (const c of subRows) {
      opDr = addCents(opDr, c._opDr);
      opCr = addCents(opCr, c._opCr);
      pDr = addCents(pDr, c._pDr);
      pCr = addCents(pCr, c._pCr);
      clDr = addCents(clDr, c._clDr);
      clCr = addCents(clCr, c._clCr);
    }
    for (const l of node._ledgers) {
      opDr = addCents(opDr, l._opDr);
      opCr = addCents(opCr, l._opCr);
      pDr = addCents(pDr, l._pDr);
      pCr = addCents(pCr, l._pCr);
      clDr = addCents(clDr, l._clDr);
      clCr = addCents(clCr, l._clCr);
    }

    const stripInternal = ({ _opDr, _opCr, _pDr, _pCr, _clDr, _clCr, ...rest }) => rest;
    const children = [
      ...subRows.map(stripInternal),
      ...node._ledgers.map(stripInternal),
    ];

    return {
      key: node.key,
      row_type: "group",
      group_id: node.group_id,
      name: node.name,
      nature: node.nature,
      is_system: node.is_system,
      _opDr: opDr,
      _opCr: opCr,
      _pDr: pDr,
      _pCr: pCr,
      _clDr: clDr,
      _clCr: clCr,
      opening_debit: centsToNumber(opDr),
      opening_credit: centsToNumber(opCr),
      period_debit: centsToNumber(pDr),
      period_credit: centsToNumber(pCr),
      closing_debit: centsToNumber(clDr),
      closing_credit: centsToNumber(clCr),
      ...(children.length ? { children } : {}),
    };
  };

  const rolledTop = topGroups.map(rollupNode);

  // Top-level grouping by Nature (Asset / Liability / Income / Expense)
  const natureTree = NATURE_ORDER.map((nature) => {
    const kids = rolledTop.filter((g) => g.nature === nature);
    let opDr = 0n;
    let opCr = 0n;
    let pDr = 0n;
    let pCr = 0n;
    let clDr = 0n;
    let clCr = 0n;
    for (const k of kids) {
      opDr = addCents(opDr, k._opDr);
      opCr = addCents(opCr, k._opCr);
      pDr = addCents(pDr, k._pDr);
      pCr = addCents(pCr, k._pCr);
      clDr = addCents(clDr, k._clDr);
      clCr = addCents(clCr, k._clCr);
    }
    const cleanKids = kids.map(({ _opDr, _opCr, _pDr, _pCr, _clDr, _clCr, ...rest }) => rest);
    return {
      key: `nature-${nature}`,
      row_type: "nature",
      name: nature === "Asset" ? "Assets" : nature === "Liability" ? "Liabilities" : nature === "Income" ? "Income" : "Expenses",
      nature,
      opening_debit: centsToNumber(opDr),
      opening_credit: centsToNumber(opCr),
      period_debit: centsToNumber(pDr),
      period_credit: centsToNumber(pCr),
      closing_debit: centsToNumber(clDr),
      closing_credit: centsToNumber(clCr),
      ...(cleanKids.length ? { children: cleanKids } : {}),
    };
  });

  const openingDiff = subCents(fyOpeningOnlyDr, fyOpeningOnlyCr);
  const closingDiff = subCents(grandClosingDr, grandClosingCr);

  return {
    tree: natureTree,
    totals: {
      opening_debit: centsToNumber(grandOpeningDr),
      opening_credit: centsToNumber(grandOpeningCr),
      period_debit: centsToNumber(grandPeriodDr),
      period_credit: centsToNumber(grandPeriodCr),
      closing_debit: centsToNumber(grandClosingDr),
      closing_credit: centsToNumber(grandClosingCr),
      difference: centsToNumber(closingDiff < 0n ? -closingDiff : closingDiff),
      is_balanced: closingDiff === 0n,
      opening_difference: centsToNumber(openingDiff < 0n ? -openingDiff : openingDiff),
      opening_imbalance: openingDiff !== 0n,
    },
  };
}

async function getLedgerDrilldown(companyId, ledgerId, fyId, fromDate = null, toDate = null) {
  const res = await repo.getLedgerVouchers(companyId, ledgerId, fyId, fromDate, toDate);
  if (!res) {
    const err = new Error("Ledger not found or access denied");
    err.statusCode = 404;
    throw err;
  }

  const fyOpDr = toCents(res.ledger.fy_opening_debit);
  const fyOpCr = toCents(res.ledger.fy_opening_credit);
  const preDr = toCents(res.preDebit);
  const preCr = toCents(res.preCredit);
  let runningCents = subCents(addCents(fyOpDr, preDr), addCents(fyOpCr, preCr));
  const openingNet = runningCents;

  const vouchers = res.vouchers.map((v) => {
    const dr = toCents(v.debit);
    const cr = toCents(v.credit);
    runningCents = subCents(addCents(runningCents, dr), cr);
    const opp = Array.isArray(v.opposite_entries)
      ? v.opposite_entries.map((o) => ({
          ledger_id: o.ledger_id,
          ledger_name: o.ledger_name,
          debit: Number(o.debit || 0),
          credit: Number(o.credit || 0),
        }))
      : [];
    const particulars = opp.length === 1 ? opp[0].ledger_name : opp.length > 1 ? "(as per details)" : v.narration || "-";
    return {
      voucher_id: v.voucher_id,
      date: v.date,
      voucher_no: v.voucher_no,
      voucher_type: v.voucher_type,
      narration: v.narration || "",
      invoice_no: v.invoice_no || "",
      audit_party_name: v.audit_party_name || "",
      particulars,
      opposite_entries: opp,
      status: v.status,
      debit: centsToNumber(dr),
      credit: centsToNumber(cr),
      running_balance: centsToNumber(runningCents < 0n ? -runningCents : runningCents),
      running_side: runningCents >= 0n ? "Dr" : "Cr",
    };
  });

  return {
    ledger: res.ledger,
    opening_balance: centsToNumber(openingNet < 0n ? -openingNet : openingNet),
    opening_side: openingNet >= 0n ? "Dr" : "Cr",
    closing_balance: centsToNumber(runningCents < 0n ? -runningCents : runningCents),
    closing_side: runningCents >= 0n ? "Dr" : "Cr",
    vouchers,
  };
}

module.exports = {
  getTrialBalance,
  getLedgerDrilldown,
};
