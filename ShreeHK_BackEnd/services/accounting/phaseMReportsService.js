const connection = require("../../connection.js");
const { toCents, addCents, subCents, centsToNumber } = require("../../utils/moneyMath.js");

const queryAsync = (sql, params = []) =>
  new Promise((resolve, reject) => connection.query(sql, params, (err, rows) => (err ? reject(err) : resolve(rows))));

// 5.1 Broker Payable Report (one aggregated SQL)
async function getBrokerPayableReport(companyId, fyId = 0, fromDate = null, toDate = null) {
  const hasFy = Number(fyId) > 0;
  const params = [];
  let vFilter = "";
  if (hasFy) {
    vFilter += " AND v.fy_id = ?";
    params.push(Number(fyId));
  }
  if (fromDate) {
    vFilter += " AND v.date >= ?";
    params.push(fromDate);
  }
  if (toDate) {
    vFilter += " AND v.date <= ?";
    params.push(toDate);
  }
  if (hasFy) params.push(Number(fyId));
  params.push(Number(companyId));

  const rows = await queryAsync(
    `SELECT l.id AS ledger_id, l.name AS ledger_name,
            ${hasFy ? "COALESCE(ob.opening_debit, 0.00)" : "0.00"} AS op_dr,
            ${hasFy ? "COALESCE(ob.opening_credit, 0.00)" : "0.00"} AS op_cr,
            COALESCE(SUM(CASE WHEN v.id IS NOT NULL AND v.voucher_type = 'Brokerage' THEN ve.credit - ve.debit ELSE 0 END), 0.00) AS brokerage_booked,
            COALESCE(SUM(CASE WHEN v.id IS NOT NULL AND v.voucher_type = 'Payment' THEN ve.debit - ve.credit ELSE 0 END), 0.00) AS paid_amount,
            COALESCE(SUM(CASE WHEN v.id IS NOT NULL THEN ve.debit ELSE 0 END), 0.00) AS total_dr,
            COALESCE(SUM(CASE WHEN v.id IS NOT NULL THEN ve.credit ELSE 0 END), 0.00) AS total_cr,
            MAX(CASE WHEN v.voucher_type = 'Brokerage' THEN 1 ELSE 0 END) AS has_brokerage
     FROM acc_ledgers l
     INNER JOIN acc_group g ON g.id = l.group_id AND g.company = l.company_id
     ${hasFy ? "LEFT JOIN acc_ledger_opening_balances ob ON ob.ledger_id = l.id AND ob.company_id = l.company_id AND ob.year_id = ? AND ob.is_deleted = 0" : ""}
     LEFT JOIN acc_voucher_entry ve ON ve.ledger_id = l.id AND ve.company = l.company_id AND ve.is_deleted = 0
     LEFT JOIN acc_voucher v ON v.id = ve.voucher_id AND v.company = ve.company AND v.is_deleted = 0 AND v.status IN ('POSTED', 'REVERSED')${vFilter}
     WHERE l.company_id = ? AND l.is_deleted = 0
       AND LOWER(TRIM(g.name)) IN ('sundry creditors', 'sundry debtors')
       AND (ve.id IS NULL OR v.id IS NOT NULL)
     GROUP BY l.id, l.name${hasFy ? ", ob.opening_debit, ob.opening_credit" : ""}
     HAVING has_brokerage = 1 OR LOWER(l.name) LIKE '%broker%'
     ORDER BY l.name ASC`,
    hasFy
      ? [Number(fyId), ...params.slice(0, params.length - 2), Number(companyId)]
      : params
  );

  // Note: params ordering when hasFy: vFilter params come AFTER ob.year_id!
  return formatBrokerRows(rows);
}

function formatBrokerRows(rows) {
  let totBooked = 0n;
  let totPaid = 0n;
  let totPayable = 0n;
  const brokers = rows.map((r) => {
    const booked = toCents(r.brokerage_booked);
    const paid = toCents(r.paid_amount);
    // Payable net = (op_cr + total_cr) - (op_dr + total_dr)
    const netPayable = subCents(addCents(toCents(r.op_cr), toCents(r.total_cr)), addCents(toCents(r.op_dr), toCents(r.total_dr)));
    totBooked = addCents(totBooked, booked);
    totPaid = addCents(totPaid, paid);
    totPayable = addCents(totPayable, netPayable);
    return {
      ledger_id: r.ledger_id,
      ledger_name: r.ledger_name,
      brokerage_booked: centsToNumber(booked),
      paid_amount: centsToNumber(paid),
      closing_payable: centsToNumber(netPayable < 0n ? -netPayable : netPayable),
      closing_side: netPayable >= 0n ? "Cr" : "Dr",
      net_payable_signed: centsToNumber(netPayable),
    };
  });
  return {
    brokers,
    totals: {
      total_booked: centsToNumber(totBooked),
      total_paid: centsToNumber(totPaid),
      total_payable: centsToNumber(totPayable),
    },
  };
}

// Fix SQL param order in getBrokerPayableReport cleanly
async function getBrokerPayableReportClean(companyId, fyId = 0, fromDate = null, toDate = null) {
  const hasFy = Number(fyId) > 0;
  const params = [];
  if (hasFy) params.push(Number(fyId));
  let vFilter = "";
  if (hasFy) {
    vFilter += " AND v.fy_id = ?";
    params.push(Number(fyId));
  }
  if (fromDate) {
    vFilter += " AND v.date >= ?";
    params.push(fromDate);
  }
  if (toDate) {
    vFilter += " AND v.date <= ?";
    params.push(toDate);
  }
  params.push(Number(companyId));

  const rows = await queryAsync(
    `SELECT l.id AS ledger_id, l.name AS ledger_name,
            ${hasFy ? "COALESCE(ob.opening_debit, 0.00)" : "0.00"} AS op_dr,
            ${hasFy ? "COALESCE(ob.opening_credit, 0.00)" : "0.00"} AS op_cr,
            COALESCE(SUM(CASE WHEN v.id IS NOT NULL AND v.voucher_type = 'Brokerage' THEN ve.credit - ve.debit ELSE 0 END), 0.00) AS brokerage_booked,
            COALESCE(SUM(CASE WHEN v.id IS NOT NULL AND v.voucher_type = 'Payment' THEN ve.debit - ve.credit ELSE 0 END), 0.00) AS paid_amount,
            COALESCE(SUM(CASE WHEN v.id IS NOT NULL THEN ve.debit ELSE 0 END), 0.00) AS total_dr,
            COALESCE(SUM(CASE WHEN v.id IS NOT NULL THEN ve.credit ELSE 0 END), 0.00) AS total_cr,
            MAX(CASE WHEN v.voucher_type = 'Brokerage' THEN 1 ELSE 0 END) AS has_brokerage
     FROM acc_ledgers l
     INNER JOIN acc_group g ON g.id = l.group_id AND g.company = l.company_id
     ${hasFy ? "LEFT JOIN acc_ledger_opening_balances ob ON ob.ledger_id = l.id AND ob.company_id = l.company_id AND ob.year_id = ? AND ob.is_deleted = 0" : ""}
     LEFT JOIN acc_voucher_entry ve ON ve.ledger_id = l.id AND ve.company = l.company_id AND ve.is_deleted = 0
     LEFT JOIN acc_voucher v ON v.id = ve.voucher_id AND v.company = ve.company AND v.is_deleted = 0 AND v.status IN ('POSTED', 'REVERSED')${vFilter}
     WHERE l.company_id = ? AND l.is_deleted = 0
       AND LOWER(TRIM(g.name)) IN ('sundry creditors', 'sundry debtors')
       AND (ve.id IS NULL OR v.id IS NOT NULL)
     GROUP BY l.id, l.name${hasFy ? ", ob.opening_debit, ob.opening_credit" : ""}
     HAVING has_brokerage = 1 OR LOWER(l.name) LIKE '%broker%'
     ORDER BY l.name ASC`,
    params
  );

  return formatBrokerRows(rows);
}

// 5.7 Certificate Cost Report per Packet
async function getCertificateCostReport(companyId, fyId = 0, fromDate = null, toDate = null, packetRef = null) {
  const params = [Number(companyId)];
  let where = `ve.company = ? AND ve.packet_ref IS NOT NULL AND ve.packet_ref <> '' AND ve.is_deleted = 0 AND v.is_deleted = 0 AND v.status IN ('POSTED', 'REVERSED')`;
  if (Number(fyId) > 0) {
    where += " AND v.fy_id = ?";
    params.push(Number(fyId));
  }
  if (fromDate) {
    where += " AND v.date >= ?";
    params.push(fromDate);
  }
  if (toDate) {
    where += " AND v.date <= ?";
    params.push(toDate);
  }
  if (packetRef && String(packetRef).trim()) {
    where += " AND ve.packet_ref LIKE ?";
    params.push(`%${String(packetRef).trim()}%`);
  }

  const rows = await queryAsync(
    `SELECT ve.packet_ref,
            MAX(ve.cert_no) AS cert_no,
            COUNT(*) AS entry_count,
            COALESCE(SUM(ve.debit - ve.credit), 0.00) AS total_cost,
            MIN(DATE_FORMAT(v.date, '%Y-%m-%d')) AS first_date,
            MAX(DATE_FORMAT(v.date, '%Y-%m-%d')) AS last_date,
            MAX(v.id) AS last_voucher_id,
            MAX(v.voucher_no) AS last_voucher_no
     FROM acc_voucher_entry ve
     INNER JOIN acc_voucher v ON v.id = ve.voucher_id AND v.company = ve.company
     WHERE ${where}
     GROUP BY ve.packet_ref
     ORDER BY ve.packet_ref ASC`,
    params
  );

  let grandCost = 0n;
  const packets = rows.map((r) => {
    const c = toCents(r.total_cost);
    grandCost = addCents(grandCost, c);
    return {
      packet_ref: r.packet_ref,
      cert_no: r.cert_no || "",
      entry_count: Number(r.entry_count || 0),
      total_cost: centsToNumber(c),
      first_date: r.first_date,
      last_date: r.last_date,
      last_voucher_id: r.last_voucher_id,
      last_voucher_no: r.last_voucher_no,
    };
  });

  return {
    packets,
    totals: {
      total_packets: packets.length,
      total_cost: centsToNumber(grandCost),
    },
  };
}

// 5.5 Lab-Grown vs Natural Report (Sales, Purchase & Stock Value Split; Unspecified never hidden)
async function getLabVsNaturalReport(companyId, { fromDate = null, toDate = null, partyId = null } = {}) {
  const compStr = String(companyId);
  const saleParams = [compStr];
  let saleWhere = `o.company = ? AND o.type = 'sale' AND o.status IN ('on_sale', 'close_sale')
                   AND (o.deleted = 0 OR o.deleted IS NULL) AND (oi.deleted = 0 OR oi.deleted IS NULL)`;
  if (fromDate) {
    saleWhere += " AND DATE(COALESCE(o.invoicedate, o.date)) >= ?";
    saleParams.push(fromDate);
  }
  if (toDate) {
    saleWhere += " AND DATE(COALESCE(o.invoicedate, o.date)) <= ?";
    saleParams.push(toDate);
  }
  if (partyId && Number(partyId) > 0) {
    saleWhere += " AND o.party = ?";
    saleParams.push(String(partyId));
  }

  const saleRows = await queryAsync(
    `SELECT COALESCE(p.stone_type, 'UNSPECIFIED') AS bucket,
            COUNT(oi.id) AS item_count,
            COALESCE(SUM(COALESCE(oi.carat, p.polish_carat, 0)), 0) AS total_carat,
            COALESCE(SUM(COALESCE(oi.amount, 0)), 0) AS total_amount
     FROM dai_outward_item oi
     INNER JOIN dai_outward o ON o.id = oi.outward_id
     LEFT JOIN dai_product p ON p.id = oi.product_id
     WHERE ${saleWhere}
     GROUP BY COALESCE(p.stone_type, 'UNSPECIFIED')`,
    saleParams
  );

  const purParams = [compStr];
  let purWhere = `i.company = ? AND i.inward_type = 'purchase'
                  AND (i.deleted = 0 OR i.deleted IS NULL) AND (ii.deleted = 0 OR ii.deleted IS NULL)`;
  if (fromDate) {
    purWhere += " AND DATE(COALESCE(i.invoicedate, i.date)) >= ?";
    purParams.push(fromDate);
  }
  if (toDate) {
    purWhere += " AND DATE(COALESCE(i.invoicedate, i.date)) <= ?";
    purParams.push(toDate);
  }
  if (partyId && Number(partyId) > 0) {
    purWhere += " AND i.party = ?";
    purParams.push(String(partyId));
  }

  const purRows = await queryAsync(
    `SELECT COALESCE(p.stone_type, 'UNSPECIFIED') AS bucket,
            COUNT(ii.id) AS item_count,
            COALESCE(SUM(COALESCE(ii.carat, p.polish_carat, 0)), 0) AS total_carat,
            COALESCE(SUM(COALESCE(ii.amount, 0)), 0) AS total_amount
     FROM dai_inward_item ii
     INNER JOIN dai_inward i ON i.id = ii.inward_id
     LEFT JOIN dai_product p ON p.id = ii.product_id
     WHERE ${purWhere}
     GROUP BY COALESCE(p.stone_type, 'UNSPECIFIED')`,
    purParams
  );

  const stkRows = await queryAsync(
    `SELECT COALESCE(p.stone_type, 'UNSPECIFIED') AS bucket,
            COUNT(p.id) AS packet_count,
            COALESCE(SUM(COALESCE(p.onhand_carat, p.polish_carat, 0)), 0) AS total_carat,
            COALESCE(SUM(COALESCE(p.onhand_carat, p.polish_carat, 0) * COALESCE(NULLIF(p.cost, 0), NULLIF(p.purchase_price, 0), 0)), 0) AS total_value
     FROM dai_product p
     WHERE p.company = ? AND (p.deleted = 0 OR p.deleted IS NULL)
       AND p.visibility = 1 AND (p.outward IS NULL OR p.outward = '')
     GROUP BY COALESCE(p.stone_type, 'UNSPECIFIED')`,
    [compStr]
  );

  const saleMap = new Map(saleRows.map((r) => [r.bucket, r]));
  const purMap = new Map(purRows.map((r) => [r.bucket, r]));
  const stkMap = new Map(stkRows.map((r) => [r.bucket, r]));

  const BUCKETS = [
    { key: "NATURAL", label: "Natural" },
    { key: "LAB_GROWN", label: "Lab-grown" },
    { key: "UNSPECIFIED", label: "Unspecified" },
  ];

  let totSales = 0n;
  let totSalesCt = 0;
  let totSalesCnt = 0;
  let totPur = 0n;
  let totPurCt = 0;
  let totPurCnt = 0;
  let totStkVal = 0n;
  let totStkCt = 0;
  let totStkPkt = 0;

  const rows = BUCKETS.map((b) => {
    const sr = saleMap.get(b.key) || {};
    const pr = purMap.get(b.key) || {};
    const kr = stkMap.get(b.key) || {};

    const sAmt = toCents(sr.total_amount || 0);
    const pAmt = toCents(pr.total_amount || 0);
    const kVal = toCents(kr.total_value || 0);
    const sCt = Number(Number(sr.total_carat || 0).toFixed(3));
    const pCt = Number(Number(pr.total_carat || 0).toFixed(3));
    const kCt = Number(Number(kr.total_carat || 0).toFixed(3));
    const sCnt = Number(sr.item_count || 0);
    const pCnt = Number(pr.item_count || 0);
    const kPkt = Number(kr.packet_count || 0);

    totSales = addCents(totSales, sAmt);
    totPur = addCents(totPur, pAmt);
    totStkVal = addCents(totStkVal, kVal);
    totSalesCt = Number((totSalesCt + sCt).toFixed(3));
    totPurCt = Number((totPurCt + pCt).toFixed(3));
    totStkCt = Number((totStkCt + kCt).toFixed(3));
    totSalesCnt += sCnt;
    totPurCnt += pCnt;
    totStkPkt += kPkt;

    return {
      stone_type: b.key,
      label: b.label,
      sales_count: sCnt,
      sales_carat: sCt,
      sales_amount: centsToNumber(sAmt),
      purchase_count: pCnt,
      purchase_carat: pCt,
      purchase_amount: centsToNumber(pAmt),
      stock_packets: kPkt,
      stock_carat: kCt,
      stock_value: centsToNumber(kVal),
    };
  });

  return {
    rows,
    totals: {
      total_sales_count: totSalesCnt,
      total_sales_carat: totSalesCt,
      total_sales: centsToNumber(totSales),
      total_purchase_count: totPurCnt,
      total_purchase_carat: totPurCt,
      total_purchases: centsToNumber(totPur),
      total_stock_packets: totStkPkt,
      total_stock_carat: totStkCt,
      total_stock_value: centsToNumber(totStkVal),
    },
  };
}

module.exports = {
  getBrokerPayableReport: getBrokerPayableReportClean,
  getCertificateCostReport,
  getLabVsNaturalReport,
};
