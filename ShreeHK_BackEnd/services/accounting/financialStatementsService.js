const trialBalanceService = require("./trialBalanceService.js");
const { toCents, addCents, subCents, centsToNumber } = require("../../utils/moneyMath.js");

function mapPeriodSubtree(nodes = [], isIncome = true) {
  return nodes.map((n) => {
    const pDr = toCents(n.period_debit);
    const pCr = toCents(n.period_credit);
    const netCents = isIncome ? subCents(pCr, pDr) : subCents(pDr, pCr);
    const children = Array.isArray(n.children) ? mapPeriodSubtree(n.children, isIncome) : undefined;
    return {
      key: n.key,
      row_type: n.row_type,
      group_id: n.group_id,
      ledger_id: n.ledger_id,
      name: n.name,
      nature: n.nature,
      period_debit: centsToNumber(pDr),
      period_credit: centsToNumber(pCr),
      amount: centsToNumber(netCents),
      ...(children ? { children } : {}),
    };
  });
}

function mapClosingSubtree(nodes = [], isAsset = true) {
  return nodes.map((n) => {
    const clDr = toCents(n.closing_debit);
    const clCr = toCents(n.closing_credit);
    const netCents = isAsset ? subCents(clDr, clCr) : subCents(clCr, clDr);
    const children = Array.isArray(n.children) ? mapClosingSubtree(n.children, isAsset) : undefined;
    return {
      key: n.key,
      row_type: n.row_type,
      group_id: n.group_id,
      ledger_id: n.ledger_id,
      name: n.name,
      nature: n.nature,
      closing_debit: centsToNumber(clDr),
      closing_credit: centsToNumber(clCr),
      amount: centsToNumber(netCents),
      ...(children ? { children } : {}),
    };
  });
}

function findTopGroupAmount(nodes = [], targetName) {
  const lower = targetName.toLowerCase();
  let sum = 0n;
  for (const n of nodes) {
    if (String(n.name || "").trim().toLowerCase() === lower) {
      sum = addCents(sum, toCents(n.amount));
    }
  }
  return sum;
}

async function getProfitAndLoss(companyId, fyId, fromDate = null, toDate = null, costCentreId = 0) {
  const tb = await trialBalanceService.getTrialBalance(companyId, fyId, fromDate, toDate, costCentreId);
  const incomeNature = tb.tree.find((n) => n.nature === "Income");
  const expenseNature = tb.tree.find((n) => n.nature === "Expense");

  const incomeTree = mapPeriodSubtree(incomeNature?.children || [], true);
  const expenseTree = mapPeriodSubtree(expenseNature?.children || [], false);

  const totalIncomeCents = subCents(toCents(incomeNature?.period_credit || 0), toCents(incomeNature?.period_debit || 0));
  const totalExpenseCents = subCents(toCents(expenseNature?.period_debit || 0), toCents(expenseNature?.period_credit || 0));

  const salesCents = findTopGroupAmount(incomeTree, "Sales Accounts");
  const directIncCents = findTopGroupAmount(incomeTree, "Direct Incomes");
  const indirectIncCents = findTopGroupAmount(incomeTree, "Indirect Incomes");
  const purchaseCents = findTopGroupAmount(expenseTree, "Purchase Accounts");
  const directExpCents = findTopGroupAmount(expenseTree, "Direct Expenses");
  const indirectExpCents = findTopGroupAmount(expenseTree, "Indirect Expenses");

  const isTradingExp = (n) => ["purchase accounts", "direct expenses"].includes(String(n.name || "").trim().toLowerCase());
  const isTradingInc = (n) => ["sales accounts", "direct incomes"].includes(String(n.name || "").trim().toLowerCase());
  const tradingExpenseTree = expenseTree.filter(isTradingExp);
  const plExpenseTree = expenseTree.filter((n) => !isTradingExp(n));
  const tradingIncomeTree = incomeTree.filter(isTradingInc);
  const plIncomeTree = incomeTree.filter((n) => !isTradingInc(n));

  const grossProfitCents = subCents(addCents(salesCents, directIncCents), addCents(purchaseCents, directExpCents));
  const netProfitCents = subCents(totalIncomeCents, totalExpenseCents);

  return {
    income_tree: incomeTree,
    expense_tree: expenseTree,
    trading_income_tree: tradingIncomeTree,
    trading_expense_tree: tradingExpenseTree,
    pl_income_tree: plIncomeTree,
    pl_expense_tree: plExpenseTree,
    summary: {
      sales: centsToNumber(salesCents),
      direct_incomes: centsToNumber(directIncCents),
      indirect_incomes: centsToNumber(indirectIncCents),
      purchase: centsToNumber(purchaseCents),
      direct_expenses: centsToNumber(directExpCents),
      indirect_expenses: centsToNumber(indirectExpCents),
      gross_profit: centsToNumber(grossProfitCents),
      total_income: centsToNumber(totalIncomeCents),
      total_expense: centsToNumber(totalExpenseCents),
      net_profit: centsToNumber(netProfitCents),
      is_profit: netProfitCents >= 0n,
    },
  };
}

async function getBalanceSheet(companyId, fyId, asOnDate = null) {
  const [tb, pnl] = await Promise.all([
    trialBalanceService.getTrialBalance(companyId, fyId, null, asOnDate),
    getProfitAndLoss(companyId, fyId, null, asOnDate),
  ]);

  const assetNature = tb.tree.find((n) => n.nature === "Asset");
  const liabNature = tb.tree.find((n) => n.nature === "Liability");

  const assetsTree = mapClosingSubtree(assetNature?.children || [], true);
  const liabilitiesTree = mapClosingSubtree(liabNature?.children || [], false);

  const totalAssetsCents = subCents(toCents(assetNature?.closing_debit || 0), toCents(assetNature?.closing_credit || 0));
  const baseLiabilitiesCents = subCents(toCents(liabNature?.closing_credit || 0), toCents(liabNature?.closing_debit || 0));
  const netProfitCents = toCents(pnl.summary.net_profit);

  const liabilitiesWithProfit = [
    ...liabilitiesTree,
    {
      key: "profit-for-period",
      row_type: "summary",
      name: netProfitCents >= 0n ? "Profit for the period" : "Loss for the period",
      nature: "Liability",
      closing_debit: netProfitCents < 0n ? centsToNumber(-netProfitCents) : 0,
      closing_credit: netProfitCents >= 0n ? centsToNumber(netProfitCents) : 0,
      amount: centsToNumber(netProfitCents),
    },
  ];

  const totalLiabilitiesAndCapitalCents = addCents(baseLiabilitiesCents, netProfitCents);
  const diffCents = subCents(totalAssetsCents, totalLiabilitiesAndCapitalCents);
  const absDiff = diffCents < 0n ? -diffCents : diffCents;

  const stockCents = findTopGroupAmount(assetsTree, "Stock-in-hand");

  return {
    assets_tree: assetsTree,
    liabilities_tree: liabilitiesWithProfit,
    totals: {
      total_assets: centsToNumber(totalAssetsCents),
      total_liabilities_base: centsToNumber(baseLiabilitiesCents),
      profit_for_period: centsToNumber(netProfitCents),
      total_liabilities_and_capital: centsToNumber(totalLiabilitiesAndCapitalCents),
      difference: centsToNumber(absDiff),
      is_balanced: absDiff === 0n,
      opening_imbalance: tb.totals.opening_imbalance,
      opening_difference: tb.totals.opening_difference,
      stock_not_posted: stockCents === 0n,
    },
  };
}

module.exports = {
  getProfitAndLoss,
  getBalanceSheet,
};
