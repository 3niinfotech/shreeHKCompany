const connection = require("../../connection.js");
const { seedDefaultSystemLedgers } = require("../../repositories/accounting/accountGroupLedgerRepository.js");
const trialBalanceService = require("./trialBalanceService.js");
const periodLockService = require("./periodLockAndClosingService.js");
const voucherService = require("./voucherService.js");
const stockPostingService = require("./stockPostingService.js");
const { toCents, addCents, subCents, centsToNumber } = require("../../utils/moneyMath.js");

const queryAsync = (sql, params = []) =>
  new Promise((resolve, reject) => connection.query(sql, params, (err, rows) => (err ? reject(err) : resolve(rows))));

// 3.9 Stock-in-hand Valuation Report (read-only from dai_product, available stock only)
async function getStockValuationReport(companyId, asOnDate = null) {
  const cleanAsOn = asOnDate || new Date().toISOString().slice(0, 10);
  const rows = await queryAsync(
    `SELECT p.id AS product_id,
            p.sku,
            p.group_type,
            COALESCE(p.onhand_pcs, 0) AS onhand_pcs,
            COALESCE(p.onhand_carat, 0) AS onhand_carat,
            COALESCE(NULLIF(p.cost, 0), NULLIF(p.purchase_price, 0), 0) AS unit_cost,
            DATE_FORMAT(p.date, '%Y-%m-%d') AS stock_date
     FROM dai_product p
     WHERE p.company = ?
       AND (p.deleted = 0 OR p.deleted IS NULL)
       AND COALESCE(p.onhand_carat, 0) > 0
       AND (p.outward IS NULL OR p.outward = '' OR p.outward = '0')
       AND (p.date IS NULL OR DATE(p.date) <= ?)
     ORDER BY p.id ASC`,
    [String(companyId), cleanAsOn]
  );

  let totalValueCents = 0n;
  let totalCaratScaled = 0n;
  let zeroCostCount = 0;
  const items = rows.map((r) => {
    const ctScaled = BigInt(Math.round(Number(r.onhand_carat || 0) * 1000));
    const unitCostNum = Number(r.unit_cost || 0);
    if (unitCostNum <= 0) zeroCostCount += 1;
    const costScaled = BigInt(Math.round(unitCostNum * 100));
    // valueCents = (ct * 10^3 * cost * 10^2) / 10^3 rounded
    const valCents = (ctScaled * costScaled + 500n) / 1000n;
    totalCaratScaled += ctScaled;
    totalValueCents = addCents(totalValueCents, valCents);
    return {
      product_id: r.product_id,
      sku: r.sku || `#${r.product_id}`,
      group_type: r.group_type || "-",
      stock_date: r.stock_date || null,
      onhand_pcs: Number(r.onhand_pcs || 0),
      onhand_carat: Number((Number(ctScaled) / 1000).toFixed(3)),
      unit_cost: Number(r.unit_cost || 0),
      value: centsToNumber(valCents),
    };
  });

  return {
    as_on: cleanAsOn,
    items,
    totals: {
      total_packets: items.length,
      zero_cost_count: zeroCostCount,
      total_carat: Number((Number(totalCaratScaled) / 1000).toFixed(3)),
      total_value: centsToNumber(totalValueCents),
    },
  };
}

// 7.7 Stock Valuation vs Stock-in-hand Ledger Reconciliation
async function getStockReconciliation(companyId, { asOnDate = null, fyId = 0 } = {}) {
  const cleanAsOn = asOnDate || new Date().toISOString().slice(0, 10);
  const valuation = await getStockValuationReport(companyId, cleanAsOn);

  const ledRows = await queryAsync(
    `SELECT id FROM acc_ledgers WHERE company_id = ? AND name = 'Stock-in-hand' AND is_deleted = 0 LIMIT 1`,
    [Number(companyId)]
  );

  let ledgerBalCents = 0n;
  let stockLedgerId = null;
  if (ledRows.length) {
    stockLedgerId = ledRows[0].id;
    const drill = await trialBalanceService.getLedgerDrilldown(Number(companyId), stockLedgerId, Number(fyId) || 0, null, cleanAsOn);
    ledgerBalCents = (drill.closing_side === "Cr" ? -1n : 1n) * toCents(drill.closing_balance);
  }

  const valCents = toCents(valuation.totals.total_value);
  const diffCents = subCents(valCents, ledgerBalCents);

  return {
    as_on: cleanAsOn,
    stock_ledger_id: stockLedgerId,
    stock_valuation_total: centsToNumber(valCents),
    ledger_balance: centsToNumber(ledgerBalCents),
    difference: centsToNumber(diffCents),
    is_reconciled: diffCents === 0n,
    valuation,
  };
}

async function previewStockValuationJournal(companyId, { asOnDate = null, fyId = 0 } = {}) {
  const [rec, cogsEnabled] = await Promise.all([
    getStockReconciliation(companyId, { asOnDate, fyId }),
    stockPostingService.isCogsEnabled(companyId),
  ]);
  return {
    as_on: rec.as_on,
    stock_valuation_total: rec.stock_valuation_total,
    ledger_balance: rec.ledger_balance,
    adjustment_amount: rec.difference,
    already_reconciled: rec.is_reconciled,
    cogs_enabled: cogsEnabled,
    cogs_warning: cogsEnabled
      ? "Auto COGS is enabled for this company. Posting a manual Stock Valuation Journal may double-count inventory adjustments."
      : null,
  };
}

async function postStockValuationJournal(companyId, { asOnDate = null, fyId = 0, confirmCogsOverride = false } = {}, userId = null) {
  const cleanAsOn = asOnDate || new Date().toISOString().slice(0, 10);
  const cogsEnabled = await stockPostingService.isCogsEnabled(companyId);
  if (cogsEnabled && !confirmCogsOverride) {
    throw Object.assign(
      new Error("Auto COGS is enabled; explicit confirmation (confirm_cogs_override=true) is required to post manual valuation journal"),
      { statusCode: 400 }
    );
  }
  await periodLockService.assertNotPeriodLocked(companyId, cleanAsOn);

  const dup = await queryAsync(
    `SELECT id, voucher_no FROM acc_voucher
     WHERE company = ? AND voucher_type = 'Journal' AND date = ?
       AND narration LIKE 'Stock Valuation Adjustment%'
       AND status IN ('POSTED', 'PENDING') AND is_deleted = 0
     LIMIT 1`,
    [Number(companyId), cleanAsOn]
  );
  if (dup.length) {
    throw Object.assign(new Error(`Stock valuation journal already posted for ${cleanAsOn} (${dup[0].voucher_no})`), { statusCode: 400 });
  }

  await seedDefaultSystemLedgers(companyId);
  const rec = await getStockReconciliation(companyId, { asOnDate: cleanAsOn, fyId });
  const diffCents = toCents(rec.difference);
  if (diffCents === 0n) {
    throw Object.assign(new Error("No stock valuation difference to post"), { statusCode: 400 });
  }

  const stkRows = await queryAsync(
    `SELECT id FROM acc_ledgers WHERE company_id = ? AND name = 'Stock-in-hand' AND is_deleted = 0 LIMIT 1`,
    [Number(companyId)]
  );
  const adjRows = await queryAsync(
    `SELECT id FROM acc_ledgers WHERE company_id = ? AND name = 'Stock Adjustment' AND is_deleted = 0 LIMIT 1`,
    [Number(companyId)]
  );
  if (!stkRows.length || !adjRows.length) {
    throw new Error("System Stock-in-hand / Stock Adjustment ledgers missing");
  }

  const amt = centsToNumber(diffCents < 0n ? -diffCents : diffCents);
  const entries =
    diffCents > 0n
      ? [
          { ledgerId: stkRows[0].id, debit: amt, credit: 0 },
          { ledgerId: adjRows[0].id, debit: 0, credit: amt },
        ]
      : [
          { ledgerId: adjRows[0].id, debit: amt, credit: 0 },
          { ledgerId: stkRows[0].id, debit: 0, credit: amt },
        ];

  return voucherService.createVoucher(
    {
      voucherType: "Journal",
      date: cleanAsOn,
      narration: `Stock Valuation Adjustment as on ${cleanAsOn}`,
      entries,
      skipApproval: true,
    },
    Number(companyId),
    Number(fyId) || 0,
    userId
  );
}

// 5.3 Carat-wise Stock Valuation Report (reuses getStockValuationReport)
const CARAT_BANDS = [
  { label: "< 0.30 ct", min: 0, max: 0.30 },
  { label: "0.30 - 0.49 ct", min: 0.30, max: 0.50 },
  { label: "0.50 - 0.99 ct", min: 0.50, max: 1.00 },
  { label: "1.00 - 1.99 ct", min: 1.00, max: 2.00 },
  { label: "2.00 - 2.99 ct", min: 2.00, max: 3.00 },
  { label: "3.00+ ct", min: 3.00, max: Infinity },
];

async function getCaratWiseValuationReport(companyId, asOnDate = null) {
  const val = await getStockValuationReport(companyId, asOnDate);
  const buckets = CARAT_BANDS.map((b) => ({
    carat_range: b.label,
    _min: b.min,
    _max: b.max,
    packet_count: 0,
    total_pcs: 0,
    _ctScaled: 0n,
    _valCents: 0n,
    zero_cost_count: 0,
  }));

  for (const item of val.items) {
    const ct = Number(item.onhand_carat || 0);
    const b = buckets.find((x) => ct >= x._min && ct < x._max) || buckets[buckets.length - 1];
    b.packet_count += 1;
    b.total_pcs += Number(item.onhand_pcs || 0);
    b._ctScaled += BigInt(Math.round(ct * 1000));
    b._valCents = addCents(b._valCents, toCents(item.value || 0));
    if (Number(item.unit_cost || 0) <= 0) b.zero_cost_count += 1;
  }

  const ranges = buckets
    .filter((b) => b.packet_count > 0)
    .map((b) => {
      const totalCarat = Number((Number(b._ctScaled) / 1000).toFixed(3));
      const totalValue = centsToNumber(b._valCents);
      const avgRate = b._ctScaled > 0n ? Number(((Number(b._valCents) * 10) / Number(b._ctScaled)).toFixed(2)) : 0;
      return {
        carat_range: b.carat_range,
        packet_count: b.packet_count,
        total_pcs: b.total_pcs,
        total_carat: totalCarat,
        total_value: totalValue,
        avg_rate_per_carat: avgRate,
        zero_cost_count: b.zero_cost_count,
      };
    });

  const totCt = Number(val.totals.total_carat || 0);
  const totVal = Number(val.totals.total_value || 0);
  return {
    as_on: val.as_on,
    ranges,
    totals: {
      ...val.totals,
      avg_rate_per_carat: totCt > 0 ? Number((totVal / totCt).toFixed(2)) : 0,
    },
  };
}

module.exports = {
  getStockValuationReport,
  getCaratWiseValuationReport,
  getStockReconciliation,
  previewStockValuationJournal,
  postStockValuationJournal,
};
