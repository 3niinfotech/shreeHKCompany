const connection = require("../../connection.js");
const { seedDefaultSystemLedgers } = require("../../repositories/accounting/accountGroupLedgerRepository.js");
const trialBalanceService = require("./trialBalanceService.js");
const financialStatementsService = require("./financialStatementsService.js");
const stockValuationService = require("./stockValuationService.js");
const periodLockService = require("./periodLockAndClosingService.js");
const voucherService = require("./voucherService.js");
const { validateVoucherPayload } = require("../../validators/accounting/voucherValidation.js");
const { toCents, addCents, subCents, centsToNumber } = require("../../utils/moneyMath.js");

const queryAsync = (sql, params = []) =>
  new Promise((resolve, reject) => connection.query(sql, params, (err, rows) => (err ? reject(err) : resolve(rows))));

// 11.4 Fixed Assets & Monthly Depreciation
function computeAssetMonthlyDepCents(asset) {
  const costCents = toCents(asset.cost || 0);
  const salvageCents = toCents(asset.salvage_value || 0);
  const accumCents = toCents(asset.accumulated_dep || 0);
  const bookCents = subCents(costCents, accumCents);
  if (bookCents <= salvageCents) return 0n;

  let annualCents = 0n;
  const ratePct = Number(asset.rate_pct || 0);
  const life = Number(asset.useful_life_years || 0);
  if (asset.method === "WDV") {
    if (ratePct > 0) {
      const rateBps = BigInt(Math.round(ratePct * 100));
      annualCents = (bookCents * rateBps + 5000n) / 10000n;
    }
  } else {
    if (ratePct > 0) {
      const rateBps = BigInt(Math.round(ratePct * 100));
      annualCents = (costCents * rateBps + 5000n) / 10000n;
    } else if (life > 0) {
      const depreciable = subCents(costCents, salvageCents);
      const lifeScaled = BigInt(Math.round(life * 100));
      annualCents = (depreciable * 100n + lifeScaled / 2n) / lifeScaled;
    }
  }
  let monthlyCents = (annualCents + 6n) / 12n;
  const maxAllowed = subCents(bookCents, salvageCents);
  if (monthlyCents > maxAllowed) monthlyCents = maxAllowed;
  return monthlyCents > 0n ? monthlyCents : 0n;
}

async function listFixedAssets(companyId) {
  return queryAsync(
    `SELECT a.id, a.name, a.asset_ledger_id, l.name AS asset_ledger_name,
            DATE_FORMAT(a.purchase_date, '%Y-%m-%d') AS purchase_date,
            a.cost, a.salvage_value, a.useful_life_years, a.method, a.rate_pct, a.accumulated_dep
     FROM acc_fixed_assets a
     LEFT JOIN acc_ledgers l ON l.id = a.asset_ledger_id AND l.company_id = a.company
     WHERE a.company = ? AND a.is_deleted = 0
     ORDER BY a.purchase_date ASC, a.id ASC`,
    [Number(companyId)]
  );
}

async function saveFixedAsset(companyId, data) {
  const name = String(data.name || "").trim().slice(0, 150);
  if (!name) throw Object.assign(new Error("Asset name is required"), { statusCode: 400 });
  const purchaseDate = String(data.purchase_date || "").trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(purchaseDate)) throw Object.assign(new Error("Valid purchase_date (YYYY-MM-DD) required"), { statusCode: 400 });
  const method = String(data.method || "SLM").toUpperCase();
  if (method !== "SLM" && method !== "WDV") throw Object.assign(new Error("method must be SLM or WDV"), { statusCode: 400 });
  const cost = centsToNumber(toCents(data.cost || 0));
  const salvage = centsToNumber(toCents(data.salvage_value || 0));
  const life = Math.max(0.01, Number(data.useful_life_years || 1));
  const rate = Math.max(0, Number(data.rate_pct || 0));
  const ledgerId = data.asset_ledger_id ? Number(data.asset_ledger_id) : null;

  if (data.id) {
    await queryAsync(
      `UPDATE acc_fixed_assets SET name = ?, asset_ledger_id = ?, purchase_date = ?, cost = ?, salvage_value = ?, useful_life_years = ?, method = ?, rate_pct = ?
       WHERE id = ? AND company = ? AND is_deleted = 0`,
      [name, ledgerId, purchaseDate, cost, salvage, life, method, rate, Number(data.id), Number(companyId)]
    );
    return { id: Number(data.id), name, method, cost, salvage_value: salvage, rate_pct: rate };
  }
  const res = await queryAsync(
    `INSERT INTO acc_fixed_assets (company, name, asset_ledger_id, purchase_date, cost, salvage_value, useful_life_years, method, rate_pct, accumulated_dep, is_deleted)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0)`,
    [Number(companyId), name, ledgerId, purchaseDate, cost, salvage, life, method, rate]
  );
  return { id: res.insertId, name, method, cost, salvage_value: salvage, rate_pct: rate };
}

async function deleteFixedAsset(companyId, id) {
  await queryAsync(`UPDATE acc_fixed_assets SET is_deleted = 1 WHERE id = ? AND company = ?`, [Number(id), Number(companyId)]);
  return { ok: true };
}

async function previewMonthlyDepreciation(companyId, depMonth) {
  if (!/^\d{4}-\d{2}$/.test(String(depMonth || ""))) {
    throw Object.assign(new Error("dep_month (YYYY-MM) is required"), { statusCode: 400 });
  }
  const [assets, runs] = await Promise.all([
    listFixedAssets(companyId),
    queryAsync(`SELECT id, voucher_id, total_amount FROM acc_asset_depreciation_runs WHERE company = ? AND dep_month = ? LIMIT 1`, [Number(companyId), depMonth]),
  ]);

  let totalCents = 0n;
  const items = assets.map((a) => {
    const depCents = computeAssetMonthlyDepCents(a);
    totalCents = addCents(totalCents, depCents);
    return {
      id: a.id,
      name: a.name,
      method: a.method,
      cost: Number(a.cost),
      accumulated_dep: Number(a.accumulated_dep),
      monthly_depreciation: centsToNumber(depCents),
    };
  });

  return {
    dep_month: depMonth,
    already_run: runs.length > 0,
    existing_run: runs[0] || null,
    items,
    total_depreciation: centsToNumber(totalCents),
  };
}

async function postMonthlyDepreciation(companyId, depMonth, fyId, userId = null) {
  const prev = await previewMonthlyDepreciation(companyId, depMonth);
  if (prev.already_run) {
    throw Object.assign(new Error(`Depreciation already posted for ${depMonth}`), { statusCode: 400 });
  }
  const totCents = toCents(prev.total_depreciation);
  if (totCents <= 0n) {
    throw Object.assign(new Error("No depreciation amount to post"), { statusCode: 400 });
  }

  const [y, m] = depMonth.split("-").map(Number);
  const lastDay = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
  await periodLockService.assertNotPeriodLocked(companyId, lastDay);

  await seedDefaultSystemLedgers(companyId);
  const sysRows = await queryAsync(
    `SELECT id, name FROM acc_ledgers WHERE company_id = ? AND is_deleted = 0 AND name IN ('Depreciation Expense', 'Accumulated Depreciation')`,
    [Number(companyId)]
  );
  const byName = new Map(sysRows.map((r) => [r.name, r.id]));
  const depExpId = byName.get("Depreciation Expense");
  const accDepId = byName.get("Accumulated Depreciation");
  if (!depExpId || !accDepId) throw new Error("System depreciation ledgers missing");

  const totAmt = centsToNumber(totCents);
  const parsed = validateVoucherPayload({
    voucher_type: "Journal",
    date: lastDay,
    narration: `Monthly Depreciation for ${depMonth}`,
    entries: [
      { ledger_id: depExpId, debit: totAmt, credit: 0 },
      { ledger_id: accDepId, debit: 0, credit: totAmt },
    ],
  });
  if (!parsed.ok) throw Object.assign(new Error(parsed.error), { statusCode: 400 });

  const vRes = await voucherService.createVoucher(parsed.data, companyId, fyId, userId);
  await queryAsync(
    `INSERT INTO acc_asset_depreciation_runs (company, dep_month, fy_id, voucher_id, total_amount, created_by)
     VALUES (?, ?, ?, ?, ?, ?)`,
    [Number(companyId), depMonth, Number(fyId), vRes.id, totAmt, userId]
  );

  for (const it of prev.items) {
    if (Number(it.monthly_depreciation) > 0) {
      await queryAsync(
        `UPDATE acc_fixed_assets SET accumulated_dep = accumulated_dep + ? WHERE id = ? AND company = ?`,
        [it.monthly_depreciation, it.id, Number(companyId)]
      );
    }
  }
  return { ok: true, dep_month: depMonth, voucher_id: vRes.id, voucher_no: vRes.voucher_no, total_depreciation: totAmt };
}

// 11.5 Budgets & Ratio Analysis
async function listBudgets(companyId, fyId = 0) {
  const params = [Number(companyId)];
  let where = "b.company = ? AND b.is_deleted = 0";
  if (Number(fyId) > 0) { where += " AND b.fy_id = ?"; params.push(Number(fyId)); }
  return queryAsync(
    `SELECT b.id, b.fy_id, b.target_type, b.target_id, b.month_no, b.amount,
            CASE WHEN b.target_type = 'LEDGER' THEN l.name ELSE g.name END AS target_name
     FROM acc_budgets b
     LEFT JOIN acc_ledgers l ON b.target_type = 'LEDGER' AND l.id = b.target_id AND l.company_id = b.company
     LEFT JOIN acc_group g ON b.target_type = 'GROUP' AND g.id = b.target_id AND g.company = b.company
     WHERE ${where}
     ORDER BY b.fy_id DESC, b.target_type ASC, b.month_no ASC`,
    params
  );
}

async function saveBudget(companyId, { id, fy_id, target_type, target_id, month_no = 0, amount = 0 }) {
  const tType = String(target_type || "").toUpperCase();
  if (tType !== "LEDGER" && tType !== "GROUP") throw Object.assign(new Error("target_type must be LEDGER or GROUP"), { statusCode: 400 });
  const fyId = Number(fy_id);
  const targetId = Number(target_id);
  const monthNo = Math.max(0, Math.min(12, parseInt(month_no, 10) || 0));
  const amt = centsToNumber(toCents(amount || 0));
  if (!fyId || !targetId) throw Object.assign(new Error("fy_id and target_id are required"), { statusCode: 400 });

  if (id) {
    await queryAsync(
      `UPDATE acc_budgets SET fy_id = ?, target_type = ?, target_id = ?, month_no = ?, amount = ? WHERE id = ? AND company = ? AND is_deleted = 0`,
      [fyId, tType, targetId, monthNo, amt, Number(id), Number(companyId)]
    );
    return { id: Number(id), fy_id: fyId, target_type: tType, target_id: targetId, month_no: monthNo, amount: amt };
  }
  const res = await queryAsync(
    `INSERT INTO acc_budgets (company, fy_id, target_type, target_id, month_no, amount, is_deleted)
     VALUES (?, ?, ?, ?, ?, ?, 0)
     ON DUPLICATE KEY UPDATE amount = VALUES(amount), is_deleted = 0`,
    [Number(companyId), fyId, tType, targetId, monthNo, amt]
  );
  return { id: res.insertId, fy_id: fyId, target_type: tType, target_id: targetId, month_no: monthNo, amount: amt };
}

async function deleteBudget(companyId, id) {
  await queryAsync(`UPDATE acc_budgets SET is_deleted = 1 WHERE id = ? AND company = ?`, [Number(id), Number(companyId)]);
  return { ok: true };
}

async function getBudgetVsActualReport(companyId, fyId, fromDate = null, toDate = null) {
  const [budgets, tb] = await Promise.all([
    listBudgets(companyId, fyId),
    trialBalanceService.getTrialBalance(companyId, fyId, fromDate, toDate),
  ]);

  const ledgerMap = new Map();
  const groupMap = new Map();
  const walk = (nodes) => {
    for (const n of nodes || []) {
      if (n.row_type === "ledger") {
        const net = subCents(toCents(n.period_debit || 0), toCents(n.period_credit || 0));
        ledgerMap.set(Number(n.ledger_id), net < 0n ? -net : net);
      } else {
        const net = subCents(toCents(n.period_debit || 0), toCents(n.period_credit || 0));
        groupMap.set(Number(n.group_id), net < 0n ? -net : net);
        walk(n.children);
      }
    }
  };
  walk(tb.tree);

  let totBudget = 0n;
  let totActual = 0n;
  const rows = budgets.map((b) => {
    const bCents = toCents(b.amount || 0);
    const aCents = b.target_type === "LEDGER"
      ? (ledgerMap.get(Number(b.target_id)) || 0n)
      : (groupMap.get(Number(b.target_id)) || 0n);
    totBudget = addCents(totBudget, bCents);
    totActual = addCents(totActual, aCents);
    const varCents = subCents(bCents, aCents);
    return {
      ...b,
      budget_amount: centsToNumber(bCents),
      actual_amount: centsToNumber(aCents),
      variance: centsToNumber(varCents),
      utilization_pct: bCents > 0n ? Number(((Number(aCents) / Number(bCents)) * 100).toFixed(2)) : null,
    };
  });

  return {
    rows,
    totals: {
      budget_amount: centsToNumber(totBudget),
      actual_amount: centsToNumber(totActual),
      variance: centsToNumber(subCents(totBudget, totActual)),
    },
  };
}

async function getRatioAnalysis(companyId, fyId) {
  const [tb, pnl, val] = await Promise.all([
    trialBalanceService.getTrialBalance(companyId, fyId, null, null),
    financialStatementsService.getProfitAndLoss(companyId, fyId, null, null),
    stockValuationService.getStockValuationReport(companyId),
  ]);

  const groupNet = (name, isAsset) => {
    const walk = (nodes) => {
      for (const n of nodes || []) {
        if (String(n.name || "").trim().toLowerCase() === name.toLowerCase()) {
          const dr = toCents(n.closing_debit || 0);
          const cr = toCents(n.closing_credit || 0);
          return centsToNumber(isAsset ? subCents(dr, cr) : subCents(cr, dr));
        }
        if (n.children?.length) {
          const r = walk(n.children);
          if (r !== null) return r;
        }
      }
      return null;
    };
    return walk(tb.tree) ?? 0;
  };

  const cash = groupNet("Cash-in-hand", true);
  const bank = groupNet("Bank Accounts", true);
  const debtors = groupNet("Sundry Debtors", true);
  const stock = groupNet("Stock-in-hand", true) || Number(val.totals?.total_value || 0);
  const creditors = groupNet("Sundry Creditors", false);
  const duties = groupNet("Duties & Taxes", false);
  const currentAssets = cash + bank + debtors + stock;
  const currentLiabilities = creditors + duties;

  const sales = Number(pnl.summary?.sales || 0);
  const purchase = Number(pnl.summary?.purchase || 0);
  const grossProfit = Number(pnl.summary?.gross_profit || 0);
  const netProfit = Number(pnl.summary?.net_profit || 0);

  return {
    ratios: [
      {
        key: "current_ratio",
        label: "Current Ratio",
        value: currentLiabilities > 0 ? Number((currentAssets / currentLiabilities).toFixed(2)) : null,
        note: currentLiabilities > 0 ? `CA (${currentAssets.toFixed(2)}) / CL (${currentLiabilities.toFixed(2)})` : "Current Liabilities = 0 (cannot compute)",
      },
      {
        key: "quick_ratio",
        label: "Quick Ratio",
        value: currentLiabilities > 0 ? Number(((currentAssets - stock) / currentLiabilities).toFixed(2)) : null,
        note: currentLiabilities > 0 ? `(CA - Stock) / CL` : "Current Liabilities = 0 (cannot compute)",
      },
      {
        key: "gross_profit_pct",
        label: "Gross Profit %",
        value: sales > 0 ? Number(((grossProfit / sales) * 100).toFixed(2)) : null,
        note: sales > 0 ? "Gross Profit / Sales * 100" : "Sales = 0 (cannot compute)",
      },
      {
        key: "net_profit_pct",
        label: "Net Profit %",
        value: sales > 0 ? Number(((netProfit / sales) * 100).toFixed(2)) : null,
        note: sales > 0 ? "Net Profit / Sales * 100" : "Sales = 0 (cannot compute)",
      },
      {
        key: "receivable_days",
        label: "Receivable Days",
        value: sales > 0 ? Number(((debtors / sales) * 365).toFixed(1)) : null,
        note: sales > 0 ? "(Debtors / Sales) * 365" : "Sales = 0 (cannot compute)",
      },
      {
        key: "payable_days",
        label: "Payable Days",
        value: purchase > 0 ? Number(((creditors / purchase) * 365).toFixed(1)) : null,
        note: purchase > 0 ? "(Creditors / Purchase) * 365" : "Purchase = 0 (cannot compute)",
      },
    ],
  };
}

// 11.6 Multi-Company Consolidation (Read-Only, no eliminations)
async function getConsolidatedReports(companyIds, fyId, fromDate = null, toDate = null) {
  const cleanIds = [...new Set((companyIds || []).map(Number).filter((n) => n > 0))];
  if (!cleanIds.length) {
    return {
      companies: [],
      trial_balance_groups: [],
      pnl_summary: { per_company: [], consolidated: { sales: 0, purchase: 0, gross_profit: 0, net_profit: 0 } },
      eliminations_note: "Read-only aggregation: inter-company eliminations are not posted.",
    };
  }

  const compRows = await queryAsync(`SELECT id, name FROM company WHERE id IN (?) AND (deleted = 0 OR deleted IS NULL) ORDER BY id ASC`, [cleanIds]);
  const results = await Promise.all(
    compRows.map(async (c) => {
      const [tb, pnl] = await Promise.all([
        trialBalanceService.getTrialBalance(c.id, fyId, fromDate, toDate),
        financialStatementsService.getProfitAndLoss(c.id, fyId, fromDate, toDate),
      ]);
      return { company_id: c.id, company_name: c.name, tb, pnl };
    })
  );

  const groupRowsMap = new Map();
  for (const r of results) {
    const walk = (nodes) => {
      for (const n of nodes || []) {
        if (n.row_type === "group") {
          const key = `${n.nature}:${n.name}`;
          if (!groupRowsMap.has(key)) {
            groupRowsMap.set(key, { key, nature: n.nature, group_name: n.name, by_company: {}, _dr: 0n, _cr: 0n });
          }
          const entry = groupRowsMap.get(key);
          const dr = toCents(n.closing_debit || 0);
          const cr = toCents(n.closing_credit || 0);
          entry.by_company[r.company_id] = { closing_debit: centsToNumber(dr), closing_credit: centsToNumber(cr) };
          entry._dr = addCents(entry._dr, dr);
          entry._cr = addCents(entry._cr, cr);
          walk(n.children);
        }
      }
    };
    walk(r.tb.tree);
  }

  const trial_balance_groups = [...groupRowsMap.values()].map((g) => ({
    key: g.key,
    nature: g.nature,
    group_name: g.group_name,
    by_company: g.by_company,
    total_closing_debit: centsToNumber(g._dr),
    total_closing_credit: centsToNumber(g._cr),
  }));

  let totSales = 0n, totPur = 0n, totGp = 0n, totNp = 0n;
  const pnl_per_company = results.map((r) => {
    const s = toCents(r.pnl.summary?.sales || 0);
    const p = toCents(r.pnl.summary?.purchase || 0);
    const gp = toCents(r.pnl.summary?.gross_profit || 0);
    const np = toCents(r.pnl.summary?.net_profit || 0);
    totSales = addCents(totSales, s);
    totPur = addCents(totPur, p);
    totGp = addCents(totGp, gp);
    totNp = addCents(totNp, np);
    return {
      company_id: r.company_id,
      company_name: r.company_name,
      sales: centsToNumber(s),
      purchase: centsToNumber(p),
      gross_profit: centsToNumber(gp),
      net_profit: centsToNumber(np),
    };
  });

  return {
    companies: compRows.map((c) => ({ company_id: c.id, company_name: c.name })),
    trial_balance_groups,
    pnl_summary: {
      per_company: pnl_per_company,
      consolidated: {
        sales: centsToNumber(totSales),
        purchase: centsToNumber(totPur),
        gross_profit: centsToNumber(totGp),
        net_profit: centsToNumber(totNp),
      },
    },
    eliminations_note: "Read-only aggregation: inter-company eliminations are not posted.",
  };
}

module.exports = {
  listFixedAssets,
  saveFixedAsset,
  deleteFixedAsset,
  previewMonthlyDepreciation,
  postMonthlyDepreciation,
  listBudgets,
  saveBudget,
  deleteBudget,
  getBudgetVsActualReport,
  getRatioAnalysis,
  getConsolidatedReports,
};
