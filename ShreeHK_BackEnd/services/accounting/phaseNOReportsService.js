const connection = require("../../connection.js");
const billAllocationService = require("./billAllocationService.js");
const billAllocationRepo = require("../../repositories/accounting/billAllocationRepository.js");
const { toCents, addCents, subCents, centsToNumber } = require("../../utils/moneyMath.js");

const queryAsync = (sql, params = []) =>
  new Promise((resolve, reject) => connection.query(sql, params, (err, rows) => (err ? reject(err) : resolve(rows))));

async function getCreditLimitSettings(companyId) {
  const rows = await queryAsync(
    `SELECT credit_limit_mode FROM acc_company_settings WHERE company_id = ? LIMIT 1`,
    [Number(companyId)]
  );
  return {
    company_id: Number(companyId),
    credit_limit_mode: String(rows?.[0]?.credit_limit_mode || "WARN").toUpperCase(),
  };
}

async function setCreditLimitSettings(companyId, mode, userId = null) {
  const clean = String(mode || "WARN").toUpperCase() === "BLOCK" ? "BLOCK" : "WARN";
  await queryAsync(
    `INSERT INTO acc_company_settings (company_id, credit_limit_mode, updated_by)
     VALUES (?, ?, ?)
     ON DUPLICATE KEY UPDATE credit_limit_mode = VALUES(credit_limit_mode), updated_by = VALUES(updated_by)`,
    [Number(companyId), clean, userId || null]
  );
  return { company_id: Number(companyId), credit_limit_mode: clean };
}

// 4.6 Party Profitability (Sales - Purchase per party, date range)
async function getPartyProfitability(companyId, fyId = 0, fromDate = null, toDate = null) {
  const params = [];
  let vJoinExtra = "";
  if (Number(fyId) > 0) {
    vJoinExtra += " AND v.fy_id = ?";
    params.push(Number(fyId));
  }
  if (fromDate) {
    vJoinExtra += " AND v.date >= ?";
    params.push(fromDate);
  }
  if (toDate) {
    vJoinExtra += " AND v.date <= ?";
    params.push(toDate);
  }
  params.push(Number(companyId));

  const rows = await queryAsync(
    `SELECT l.id AS ledger_id, l.name AS ledger_name, g.name AS group_name,
            COALESCE(SUM(CASE WHEN v.id IS NOT NULL AND v.voucher_type IN ('Sales', 'Credit Note') THEN ve.debit - ve.credit ELSE 0 END), 0.00) AS sales_amount,
            COALESCE(SUM(CASE WHEN v.id IS NOT NULL AND v.voucher_type IN ('Purchase', 'Debit Note') THEN ve.credit - ve.debit ELSE 0 END), 0.00) AS purchase_amount
     FROM acc_ledgers l
     INNER JOIN acc_group g ON g.id = l.group_id AND g.company = l.company_id
     LEFT JOIN acc_voucher_entry ve ON ve.ledger_id = l.id AND ve.company = l.company_id AND ve.is_deleted = 0
     LEFT JOIN acc_voucher v ON v.id = ve.voucher_id AND v.company = ve.company AND v.is_deleted = 0 AND v.status IN ('POSTED', 'REVERSED')${vJoinExtra}
     WHERE l.company_id = ? AND l.is_deleted = 0
       AND LOWER(TRIM(g.name)) IN ('sundry debtors', 'sundry creditors')
       AND (ve.id IS NULL OR v.id IS NOT NULL)
     GROUP BY l.id, l.name, g.name
     ORDER BY l.name ASC`,
    params
  );

  let totSales = 0n;
  let totPurchase = 0n;
  const parties = [];
  for (const r of rows) {
    const sCents = toCents(r.sales_amount);
    const pCents = toCents(r.purchase_amount);
    const netCents = subCents(sCents, pCents);
    if (sCents === 0n && pCents === 0n) continue;
    totSales = addCents(totSales, sCents);
    totPurchase = addCents(totPurchase, pCents);
    parties.push({
      ledger_id: r.ledger_id,
      ledger_name: r.ledger_name,
      group_name: r.group_name,
      sales: centsToNumber(sCents),
      purchase: centsToNumber(pCents),
      net: centsToNumber(netCents),
    });
  }

  return {
    parties,
    totals: {
      total_sales: centsToNumber(totSales),
      total_purchase: centsToNumber(totPurchase),
      total_net: centsToNumber(subCents(totSales, totPurchase)),
    },
  };
}

// 4.7 Interest on Overdue (report only, no auto voucher)
async function getOverdueInterestReport(companyId, asOnDate, fyId = 0, ratePercent = 12, creditDays = 0) {
  const rateBps = BigInt(Math.max(0, Math.round(Number(ratePercent || 0) * 100))); // e.g. 12% -> 1200 bps
  const ageing = await billAllocationService.getAgeingReport(companyId, asOnDate, fyId, creditDays);

  let totalPrincipal = 0n;
  let totalInterest = 0n;
  const items = [];

  for (const p of ageing.parties || []) {
    for (const b of p.bills || []) {
      if (Number(b.age_days) <= 0 || Number(b.outstanding_amount) <= 0) continue;
      const outCents = toCents(b.outstanding_amount);
      const days = BigInt(b.age_days);
      // interest = outCents * (rateBps / 10000) * (days / 365) rounded to nearest cent
      const intCents = (outCents * rateBps * days + 1825000n) / 3650000n;
      totalPrincipal = addCents(totalPrincipal, outCents);
      totalInterest = addCents(totalInterest, intCents);
      items.push({
        ledger_id: p.ledger_id,
        ledger_name: p.ledger_name,
        type: p.type,
        voucher_id: b.voucher_id,
        voucher_no: b.voucher_no,
        voucher_type: b.voucher_type,
        bill_date: b.date,
        due_date: b.due_date,
        overdue_days: b.age_days,
        outstanding_amount: centsToNumber(outCents),
        rate_percent: Number(ratePercent || 0),
        interest_amount: centsToNumber(intCents),
      });
    }
  }

  return {
    as_on: ageing.as_on,
    rate_percent: Number(ratePercent || 0),
    credit_days: ageing.credit_days,
    items,
    totals: {
      total_principal: centsToNumber(totalPrincipal),
      total_interest: centsToNumber(totalInterest),
    },
  };
}

// 7.5 Cash Flow (receipts vs payments by cash/bank ledgers, grouped by voucher type)
async function getCashFlowReport(companyId, fyId = 0, fromDate = null, toDate = null) {
  const params = [Number(companyId)];
  let where = `v.company = ? AND v.is_deleted = 0 AND v.status IN ('POSTED', 'REVERSED') AND LOWER(TRIM(g.name)) IN ('cash-in-hand', 'bank accounts')`;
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

  const rows = await queryAsync(
    `SELECT v.voucher_type,
            COALESCE(SUM(ve.debit), 0.00) AS receipts,
            COALESCE(SUM(ve.credit), 0.00) AS payments
     FROM acc_voucher_entry ve
     INNER JOIN acc_voucher v ON v.id = ve.voucher_id AND v.company = ve.company
     INNER JOIN acc_ledgers l ON l.id = ve.ledger_id AND l.company_id = ve.company
     INNER JOIN acc_group g ON g.id = l.group_id AND g.company = l.company_id
     WHERE ${where} AND ve.is_deleted = 0
     GROUP BY v.voucher_type
     ORDER BY v.voucher_type ASC`,
    params
  );

  let totRec = 0n;
  let totPay = 0n;
  const groups = rows.map((r) => {
    const rec = toCents(r.receipts);
    const pay = toCents(r.payments);
    totRec = addCents(totRec, rec);
    totPay = addCents(totPay, pay);
    return {
      voucher_type: r.voucher_type,
      receipts: centsToNumber(rec),
      payments: centsToNumber(pay),
      net: centsToNumber(subCents(rec, pay)),
    };
  });

  return {
    groups,
    totals: {
      total_receipts: centsToNumber(totRec),
      total_payments: centsToNumber(totPay),
      net_cash_flow: centsToNumber(subCents(totRec, totPay)),
    },
  };
}

// 7.6 Sales / Purchase / Outstanding Register
async function getRegisterReport(companyId, mode = "sales", fyId = 0, fromDate = null, toDate = null, ledgerId = null) {
  const m = String(mode || "sales").toLowerCase();
  if (m === "outstanding") {
    const asOn = toDate || new Date().toISOString().slice(0, 10);
    const rows = await billAllocationRepo.getAgeingBillRows(Number(companyId), asOn, Number(fyId) || 0);
    let totBill = 0n, totAlloc = 0n, totOut = 0n;
    const items = [];
    for (const r of rows) {
      if (ledgerId && Number(r.ledger_id) !== Number(ledgerId)) continue;
      const bCents = toCents(r.bill_amount);
      const aCents = toCents(r.allocated_amount);
      const oCents = subCents(bCents, aCents);
      if (oCents <= 0n) continue;
      totBill = addCents(totBill, bCents);
      totAlloc = addCents(totAlloc, aCents);
      totOut = addCents(totOut, oCents);
      items.push({
        voucher_id: r.voucher_id,
        date: r.date,
        voucher_no: r.voucher_no,
        voucher_type: r.voucher_type,
        ledger_id: r.ledger_id,
        ledger_name: r.ledger_name,
        amount: centsToNumber(bCents),
        allocated_amount: centsToNumber(aCents),
        outstanding_amount: centsToNumber(oCents),
      });
    }
    return {
      mode: "outstanding",
      items,
      totals: {
        total_amount: centsToNumber(totBill),
        total_allocated: centsToNumber(totAlloc),
        total_outstanding: centsToNumber(totOut),
      },
    };
  }

  const vType = m === "purchase" ? "Purchase" : "Sales";
  const params = [Number(companyId), vType];
  let where = `v.company = ? AND v.voucher_type = ? AND v.is_deleted = 0 AND v.status = 'POSTED' AND v.is_reversal = 0
               AND LOWER(TRIM(g.name)) IN ('sundry debtors', 'sundry creditors')`;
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
  if (ledgerId) {
    where += " AND l.id = ?";
    params.push(Number(ledgerId));
  }

  const rows = await queryAsync(
    `SELECT v.id AS voucher_id, DATE_FORMAT(v.date, '%Y-%m-%d') AS date, v.voucher_no, v.voucher_type,
            v.narration, l.id AS ledger_id, l.name AS ledger_name,
            COALESCE(SUM(CASE WHEN v.voucher_type = 'Sales' THEN ve.debit ELSE ve.credit END), 0.00) AS amount
     FROM acc_voucher v
     INNER JOIN acc_voucher_entry ve ON ve.voucher_id = v.id AND ve.company = v.company AND ve.is_deleted = 0
     INNER JOIN acc_ledgers l ON l.id = ve.ledger_id AND l.company_id = ve.company
     INNER JOIN acc_group g ON g.id = l.group_id AND g.company = l.company_id
     WHERE ${where}
     GROUP BY v.id, v.date, v.voucher_no, v.voucher_type, v.narration, l.id, l.name
     ORDER BY v.date ASC, v.id ASC`,
    params
  );

  let totAmt = 0n;
  const items = rows.map((r) => {
    const aCents = toCents(r.amount);
    totAmt = addCents(totAmt, aCents);
    return {
      voucher_id: r.voucher_id,
      date: r.date,
      voucher_no: r.voucher_no,
      voucher_type: r.voucher_type,
      narration: r.narration || "",
      ledger_id: r.ledger_id,
      ledger_name: r.ledger_name,
      amount: centsToNumber(aCents),
    };
  });

  return {
    mode: m,
    items,
    totals: { total_amount: centsToNumber(totAmt) },
  };
}

module.exports = {
  getCreditLimitSettings,
  setCreditLimitSettings,
  getPartyProfitability,
  getOverdueInterestReport,
  getCashFlowReport,
  getRegisterReport,
};
