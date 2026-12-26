const connection = require("../../connection.js");
const trialBalanceService = require("./trialBalanceService.js");
const stockValuationService = require("./stockValuationService.js");
const { toCents, addCents, subCents, centsToNumber } = require("../../utils/moneyMath.js");

const queryAsync = (sql, params = []) =>
  new Promise((resolve, reject) => connection.query(sql, params, (err, rows) => (err ? reject(err) : resolve(rows))));

// 5.2 Stone-wise Cost and Profit Report
async function getStoneWiseProfitReport(companyId, { fromDate = null, toDate = null, partyId = null } = {}) {
  const params = [String(companyId)];
  let where = `o.company = ? AND o.type = 'sale' AND o.status IN ('on_sale', 'close_sale')
               AND (o.deleted = 0 OR o.deleted IS NULL) AND (oi.deleted = 0 OR oi.deleted IS NULL)`;
  if (fromDate) {
    where += " AND DATE(COALESCE(o.invoicedate, o.date)) >= ?";
    params.push(fromDate);
  }
  if (toDate) {
    where += " AND DATE(COALESCE(o.invoicedate, o.date)) <= ?";
    params.push(toDate);
  }
  if (partyId && Number(partyId) > 0) {
    where += " AND o.party = ?";
    params.push(String(partyId));
  }

  const rows = await queryAsync(
    `SELECT oi.id AS item_id, o.id AS outward_id, o.invoiceno,
            DATE_FORMAT(COALESCE(o.invoicedate, o.date), '%Y-%m-%d') AS sale_date,
            COALESCE(pt.name, o.party, '-') AS party_name,
            p.id AS product_id, COALESCE(p.sku, oi.sku, CONCAT('#', oi.product_id)) AS sku,
            COALESCE(oi.carat, p.polish_carat, 0) AS carat,
            COALESCE(oi.amount, 0) AS sale_amount,
            COALESCE(NULLIF(p.cost, 0), NULLIF(p.purchase_price, 0), 0) AS unit_cost
     FROM dai_outward_item oi
     INNER JOIN dai_outward o ON o.id = oi.outward_id
     LEFT JOIN dai_product p ON p.id = oi.product_id
     LEFT JOIN dai_party pt ON pt.id = o.party AND pt.company = o.company
     WHERE ${where}
     ORDER BY sale_date ASC, oi.id ASC`,
    params
  );

  let totSaleCents = 0n;
  let totCostCents = 0n;
  let totProfitCents = 0n;
  let missingCostCount = 0;
  let costedCount = 0;

  const items = rows.map((r) => {
    const saleCents = toCents(r.sale_amount || 0);
    const ct = Number(r.carat || 0);
    const unitCost = Number(r.unit_cost || 0);
    const missingCost = unitCost <= 0 || ct <= 0;
    totSaleCents = addCents(totSaleCents, saleCents);

    if (missingCost) {
      missingCostCount += 1;
      return {
        item_id: r.item_id,
        outward_id: r.outward_id,
        invoiceno: r.invoiceno || `#${r.outward_id}`,
        sale_date: r.sale_date,
        party_name: r.party_name,
        sku: r.sku,
        carat: Number(ct.toFixed(3)),
        sale_amount: centsToNumber(saleCents),
        cost_amount: null,
        profit: null,
        margin_pct: null,
        missing_cost: true,
      };
    }

    const ctScaled = BigInt(Math.round(ct * 1000));
    const costScaled = BigInt(Math.round(unitCost * 100));
    const costCents = (ctScaled * costScaled + 500n) / 1000n;
    const profitCents = subCents(saleCents, costCents);
    totCostCents = addCents(totCostCents, costCents);
    totProfitCents = addCents(totProfitCents, profitCents);
    costedCount += 1;
    const marginPct = saleCents > 0n ? Number(((Number(profitCents) / Number(saleCents)) * 100).toFixed(2)) : 0;

    return {
      item_id: r.item_id,
      outward_id: r.outward_id,
      invoiceno: r.invoiceno || `#${r.outward_id}`,
      sale_date: r.sale_date,
      party_name: r.party_name,
      sku: r.sku,
      carat: Number(ct.toFixed(3)),
      sale_amount: centsToNumber(saleCents),
      cost_amount: centsToNumber(costCents),
      profit: centsToNumber(profitCents),
      margin_pct: marginPct,
      missing_cost: false,
    };
  });

  return {
    items,
    totals: {
      total_stones: items.length,
      costed_count: costedCount,
      missing_cost_count: missingCostCount,
      total_sale: centsToNumber(totSaleCents),
      total_cost: centsToNumber(totCostCents),
      total_profit: centsToNumber(totProfitCents),
    },
  };
}

// 5.6 Packet Merge/Split Cost Allocation (Read-Only)
async function getPacketMergeSplitReport(companyId) {
  const rows = await queryAsync(
    `SELECT c.id AS child_id, c.sku AS child_sku,
            COALESCE(c.polish_carat, c.onhand_carat, 0) AS child_carat,
            COALESCE(NULLIF(c.cost, 0), NULLIF(c.purchase_price, 0), 0) AS child_unit_cost,
            p.id AS parent_id, p.sku AS parent_sku, p.group_type AS parent_type,
            COALESCE(p.polish_carat, p.onhand_carat, 0) AS parent_carat,
            COALESCE(NULLIF(p.cost, 0), NULLIF(p.purchase_price, 0), 0) AS parent_unit_cost
     FROM dai_product c
     INNER JOIN dai_product p
       ON p.id = COALESCE(NULLIF(c.parent_id, 0), NULLIF(c.box_id, 0), NULLIF(c.parcel_id, 0), NULLIF(c.outward_parent, 0))
     WHERE c.company = ? AND (c.deleted = 0 OR c.deleted IS NULL)
       AND (p.deleted = 0 OR p.deleted IS NULL)
     ORDER BY p.id ASC, c.id ASC`,
    [String(companyId)]
  );

  const byParent = new Map();
  for (const r of rows) {
    if (!byParent.has(r.parent_id)) {
      const pCt = BigInt(Math.round(Number(r.parent_carat || 0) * 1000));
      const pCost = BigInt(Math.round(Number(r.parent_unit_cost || 0) * 100));
      byParent.set(r.parent_id, {
        parent_id: r.parent_id,
        parent_sku: r.parent_sku || `#${r.parent_id}`,
        parent_type: r.parent_type || "single",
        parent_carat: Number(Number(r.parent_carat || 0).toFixed(3)),
        _parentCostCents: (pCt * pCost + 500n) / 1000n,
        children: [],
      });
    }
    const g = byParent.get(r.parent_id);
    const cCt = BigInt(Math.round(Number(r.child_carat || 0) * 1000));
    const cCost = BigInt(Math.round(Number(r.child_unit_cost || 0) * 100));
    g.children.push({
      child_id: r.child_id,
      child_sku: r.child_sku || `#${r.child_id}`,
      child_carat: Number(Number(r.child_carat || 0).toFixed(3)),
      _ctScaled: cCt,
      _actualCostCents: (cCt * cCost + 500n) / 1000n,
    });
  }

  const parents = [];
  for (const g of byParent.values()) {
    const sumChildCt = g.children.reduce((s, c) => s + c._ctScaled, 0n);
    let sumActualCost = 0n;
    const children = g.children.map((c) => {
      sumActualCost = addCents(sumActualCost, c._actualCostCents);
      const expectedCents = sumChildCt > 0n ? (g._parentCostCents * c._ctScaled) / sumChildCt : 0n;
      return {
        child_id: c.child_id,
        child_sku: c.child_sku,
        child_carat: c.child_carat,
        expected_allocated_cost: centsToNumber(expectedCents),
        actual_child_cost: centsToNumber(c._actualCostCents),
        difference: centsToNumber(subCents(expectedCents, c._actualCostCents)),
      };
    });
    const diffCents = subCents(g._parentCostCents, sumActualCost);
    parents.push({
      parent_id: g.parent_id,
      parent_sku: g.parent_sku,
      parent_type: g.parent_type,
      parent_carat: g.parent_carat,
      parent_total_cost: centsToNumber(g._parentCostCents),
      children_total_cost: centsToNumber(sumActualCost),
      difference: centsToNumber(diffCents),
      children,
    });
  }
  return { parents };
}

// 11.1 Cost Centres
async function listCostCentres(companyId) {
  return queryAsync(
    `SELECT id, company, name, code FROM acc_cost_centres WHERE company = ? AND is_deleted = 0 ORDER BY name ASC`,
    [Number(companyId)]
  );
}

async function saveCostCentre(companyId, { id, name, code = null }) {
  const cleanName = String(name || "").trim().slice(0, 100);
  if (!cleanName) throw Object.assign(new Error("Cost centre name is required"), { statusCode: 400 });
  const cleanCode = code ? String(code).trim().slice(0, 30) : null;
  if (id) {
    await queryAsync(
      `UPDATE acc_cost_centres SET name = ?, code = ? WHERE id = ? AND company = ? AND is_deleted = 0`,
      [cleanName, cleanCode, Number(id), Number(companyId)]
    );
    return { id: Number(id), name: cleanName, code: cleanCode };
  }
  const res = await queryAsync(
    `INSERT INTO acc_cost_centres (company, name, code, is_deleted) VALUES (?, ?, ?, 0)
     ON DUPLICATE KEY UPDATE code = VALUES(code), is_deleted = 0`,
    [Number(companyId), cleanName, cleanCode]
  );
  return { id: res.insertId, name: cleanName, code: cleanCode };
}

async function deleteCostCentre(companyId, id) {
  await queryAsync(`UPDATE acc_cost_centres SET is_deleted = 1 WHERE id = ? AND company = ?`, [Number(id), Number(companyId)]);
  return { ok: true };
}

// 11.3 Sales Order / Purchase Order Register (no posting)
async function listOrders(companyId, orderType = null) {
  const params = [Number(companyId)];
  let where = "o.company = ? AND o.is_deleted = 0";
  if (orderType) {
    where += " AND o.order_type = ?";
    params.push(String(orderType).toUpperCase());
  }
  return queryAsync(
    `SELECT o.id, o.order_type, o.order_no, o.party_ledger_id, l.name AS party_name,
            DATE_FORMAT(o.order_date, '%Y-%m-%d') AS order_date, o.items_text, o.amount,
            o.status, o.voucher_id, v.voucher_no AS linked_voucher_no
     FROM acc_orders o
     LEFT JOIN acc_ledgers l ON l.id = o.party_ledger_id AND l.company_id = o.company
     LEFT JOIN acc_voucher v ON v.id = o.voucher_id AND v.company = o.company AND v.is_deleted = 0
     WHERE ${where}
     ORDER BY o.order_date DESC, o.id DESC`,
    params
  );
}

async function saveOrder(companyId, data, userId = null) {
  const oType = String(data.order_type || "").toUpperCase();
  if (oType !== "SALES_ORDER" && oType !== "PURCHASE_ORDER") {
    throw Object.assign(new Error("order_type must be SALES_ORDER or PURCHASE_ORDER"), { statusCode: 400 });
  }
  const orderNo = String(data.order_no || "").trim().slice(0, 60);
  if (!orderNo) throw Object.assign(new Error("order_no is required"), { statusCode: 400 });
  const partyId = Number(data.party_ledger_id);
  const pRows = await queryAsync(`SELECT id FROM acc_ledgers WHERE id = ? AND company_id = ? AND is_deleted = 0 LIMIT 1`, [partyId, Number(companyId)]);
  if (!pRows.length) throw Object.assign(new Error("Party ledger not found"), { statusCode: 400 });

  const orderDate = String(data.order_date || "").trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(orderDate)) throw Object.assign(new Error("Valid order_date (YYYY-MM-DD) required"), { statusCode: 400 });
  const amt = centsToNumber(toCents(data.amount || 0));
  const status = ["OPEN", "CLOSED", "CANCELLED"].includes(String(data.status || "OPEN").toUpperCase())
    ? String(data.status || "OPEN").toUpperCase()
    : "OPEN";
  let voucherId = data.voucher_id ? Number(data.voucher_id) : null;
  if (voucherId) {
    const vRows = await queryAsync(`SELECT id FROM acc_voucher WHERE id = ? AND company = ? AND is_deleted = 0 LIMIT 1`, [voucherId, Number(companyId)]);
    if (!vRows.length) throw Object.assign(new Error("Linked voucher not found in this company"), { statusCode: 400 });
  }

  if (data.id) {
    await queryAsync(
      `UPDATE acc_orders SET order_type = ?, order_no = ?, party_ledger_id = ?, order_date = ?, items_text = ?, amount = ?, status = ?, voucher_id = ?
       WHERE id = ? AND company = ? AND is_deleted = 0`,
      [oType, orderNo, partyId, orderDate, data.items_text || null, amt, status, voucherId, Number(data.id), Number(companyId)]
    );
    return { id: Number(data.id), order_type: oType, order_no: orderNo, amount: amt, status };
  }
  const res = await queryAsync(
    `INSERT INTO acc_orders (company, order_type, order_no, party_ledger_id, order_date, items_text, amount, status, voucher_id, created_by, is_deleted)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`,
    [Number(companyId), oType, orderNo, partyId, orderDate, data.items_text || null, amt, status, voucherId, userId]
  );
  return { id: res.insertId, order_type: oType, order_no: orderNo, amount: amt, status };
}

async function deleteOrder(companyId, id) {
  await queryAsync(`UPDATE acc_orders SET is_deleted = 1 WHERE id = ? AND company = ?`, [Number(id), Number(companyId)]);
  return { ok: true };
}

// 11.7 Accounting Dashboard
async function getAccountingDashboard(companyId, fyId = 0) {
  const monthPrefix = new Date().toISOString().slice(0, 7);
  const monthFrom = `${monthPrefix}-01`;
  const monthTo = `${monthPrefix}-31`;

  const [tb, val, monthSalesPur, unrecRows, pdcRows] = await Promise.all([
    trialBalanceService.getTrialBalance(companyId, fyId, null, null),
    stockValuationService.getStockValuationReport(companyId),
    queryAsync(
      `SELECT v.voucher_type, COALESCE(SUM(ve.debit), 0) AS amt
       FROM acc_voucher v
       INNER JOIN acc_voucher_entry ve ON ve.voucher_id = v.id AND ve.company = v.company AND ve.is_deleted = 0
       WHERE v.company = ? ${Number(fyId) > 0 ? "AND v.fy_id = ?" : ""}
         AND v.status = 'POSTED' AND v.is_reversal = 0 AND v.is_deleted = 0
         AND v.voucher_type IN ('Sales', 'Purchase')
         AND v.date >= ? AND v.date <= ?
       GROUP BY v.voucher_type`,
      Number(fyId) > 0 ? [Number(companyId), Number(fyId), monthFrom, monthTo] : [Number(companyId), monthFrom, monthTo]
    ),
    queryAsync(
      `SELECT COUNT(*) AS cnt
       FROM acc_voucher_entry ve
       INNER JOIN acc_voucher v ON v.id = ve.voucher_id AND v.company = ve.company AND v.is_deleted = 0 AND v.status = 'POSTED'
       INNER JOIN acc_ledgers l ON l.id = ve.ledger_id AND l.company_id = ve.company
       INNER JOIN acc_group g ON g.id = l.group_id AND g.company = l.company_id
       LEFT JOIN acc_bank_recon r ON r.voucher_entry_id = ve.id AND r.company = ve.company
       WHERE ve.company = ? AND ve.is_deleted = 0 AND LOWER(TRIM(g.name)) = 'bank accounts' AND r.id IS NULL`,
      [Number(companyId)]
    ).catch(() => [{ cnt: 0 }]),
    queryAsync(
      `SELECT COUNT(*) AS cnt, COALESCE(SUM(amount), 0) AS amt
       FROM acc_cheque WHERE company = ? AND status = 'PENDING'`,
      [Number(companyId)]
    ).catch(() => [{ cnt: 0, amt: 0 }]),
  ]);

  const findGroupNet = (nodes, targetName, isAsset) => {
    for (const n of nodes || []) {
      if (String(n.name || "").trim().toLowerCase() === targetName.toLowerCase()) {
        const dr = toCents(n.closing_debit || 0);
        const cr = toCents(n.closing_credit || 0);
        return centsToNumber(isAsset ? subCents(dr, cr) : subCents(cr, dr));
      }
      if (n.children?.length) {
        const found = findGroupNet(n.children, targetName, isAsset);
        if (found !== null) return found;
      }
    }
    return null;
  };

  const collectLedgersInGroup = (nodes, targetName, out = []) => {
    for (const n of nodes || []) {
      if (String(n.name || "").trim().toLowerCase() === targetName.toLowerCase()) {
        const walk = (sub) => {
          for (const c of sub.children || []) {
            if (c.row_type === "ledger") out.push(c);
            else walk(c);
          }
        };
        walk(n);
      } else if (n.children?.length) {
        collectLedgersInGroup(n.children, targetName, out);
      }
    }
    return out;
  };

  const cashBalance = findGroupNet(tb.tree, "Cash-in-hand", true) ?? 0;
  const bankBalance = findGroupNet(tb.tree, "Bank Accounts", true) ?? 0;
  const receivable = findGroupNet(tb.tree, "Sundry Debtors", true) ?? 0;
  const payable = findGroupNet(tb.tree, "Sundry Creditors", false) ?? 0;

  const debtorLedgers = collectLedgersInGroup(tb.tree, "Sundry Debtors", [])
    .map((l) => ({
      ledger_id: l.ledger_id,
      name: l.name,
      balance: centsToNumber(subCents(toCents(l.closing_debit || 0), toCents(l.closing_credit || 0))),
    }))
    .filter((l) => l.balance !== 0)
    .sort((a, b) => Math.abs(b.balance) - Math.abs(a.balance))
    .slice(0, 5);

  const monthSales = Number(monthSalesPur.find((r) => r.voucher_type === "Sales")?.amt || 0);
  const monthPurchase = Number(monthSalesPur.find((r) => r.voucher_type === "Purchase")?.amt || 0);

  return {
    cash_balance: cashBalance,
    bank_balance: bankBalance,
    receivable,
    payable,
    stock_value: Number(val.totals?.total_value || 0),
    stock_zero_cost_count: Number(val.totals?.zero_cost_count || 0),
    month_sales: monthSales,
    month_purchase: monthPurchase,
    top_parties: debtorLedgers,
    unreconciled_bank_items: Number(unrecRows[0]?.cnt || 0),
    pending_cheques_count: Number(pdcRows[0]?.cnt || 0),
    pending_cheques_amount: Number(pdcRows[0]?.amt || 0),
  };
}

module.exports = {
  getStoneWiseProfitReport,
  getPacketMergeSplitReport,
  listCostCentres,
  saveCostCentre,
  deleteCostCentre,
  listOrders,
  saveOrder,
  deleteOrder,
  getAccountingDashboard,
};
