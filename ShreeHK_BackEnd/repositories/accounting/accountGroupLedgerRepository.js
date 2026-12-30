const connection = require("../../connection.js");

const DEFAULT_SYSTEM_GROUPS = [
  { name: "Bank Accounts", nature: "Asset" },
  { name: "Cash-in-hand", nature: "Asset" },
  { name: "Sundry Debtors", nature: "Asset" },
  { name: "Sundry Creditors", nature: "Liability" },
  { name: "Sales Accounts", nature: "Income" },
  { name: "Direct Incomes", nature: "Income" },
  { name: "Indirect Incomes", nature: "Income" },
  { name: "Purchase Accounts", nature: "Expense" },
  { name: "Direct Expenses", nature: "Expense" },
  { name: "Indirect Expenses", nature: "Expense" },
  { name: "Duties & Taxes", nature: "Liability" },
  { name: "Stock-in-hand", nature: "Asset" },
  { name: "Capital", nature: "Liability" },
  { name: "Loans", nature: "Liability" },
  { name: "Fixed Assets", nature: "Asset" },
];

function queryAsync(sql, params = []) {
  return new Promise((resolve, reject) => {
    connection.query(sql, params, (err, rows) => (err ? reject(err) : resolve(rows)));
  });
}

async function seedDefaultGroups(companyId, qFn = queryAsync) {
  const existing = await qFn(
    `SELECT LOWER(TRIM(name)) AS lname FROM acc_group WHERE company = ? AND (is_deleted = 0 OR is_deleted IS NULL) AND (deleted = 0 OR deleted IS NULL)`,
    [companyId]
  );
  const existingSet = new Set((existing || []).map((r) => r.lname));

  for (const grp of DEFAULT_SYSTEM_GROUPS) {
    if (!existingSet.has(grp.name.toLowerCase())) {
      await qFn(
        `INSERT INTO acc_group (name, parent_id, nature, is_system, company, deleted, is_deleted)
         VALUES (?, NULL, ?, 1, ?, 0, 0)`,
        [grp.name, grp.nature, companyId]
      );
    }
  }
}

async function getGroupsByCompany(companyId, qFn = queryAsync) {
  return qFn(
    `SELECT id, name, parent_id, nature, is_system, company
     FROM acc_group
     WHERE company = ? AND (is_deleted = 0 OR is_deleted IS NULL) AND (deleted = 0 OR deleted IS NULL)
     ORDER BY is_system DESC, name ASC`,
    [companyId]
  );
}

async function getGroupById(id, companyId, qFn = queryAsync) {
  const rows = await qFn(
    `SELECT id, name, parent_id, nature, is_system, company
     FROM acc_group
     WHERE id = ? AND company = ? AND (is_deleted = 0 OR is_deleted IS NULL) AND (deleted = 0 OR deleted IS NULL)
     LIMIT 1`,
    [id, companyId]
  );
  return rows?.[0] || null;
}

async function insertGroup({ name, parentId, nature, companyId }, qFn = queryAsync) {
  const res = await qFn(
    `INSERT INTO acc_group (name, parent_id, nature, is_system, company, deleted, is_deleted)
     VALUES (?, ?, ?, 0, ?, 0, 0)`,
    [name, parentId || null, nature, companyId]
  );
  return res.insertId;
}

async function updateGroup({ id, name, parentId, nature, companyId }, qFn = queryAsync) {
  return qFn(
    `UPDATE acc_group SET name = ?, parent_id = ?, nature = ?
     WHERE id = ? AND company = ? AND (is_deleted = 0 OR is_deleted IS NULL) AND (deleted = 0 OR deleted IS NULL)`,
    [name, parentId || null, nature, id, companyId]
  );
}

async function countChildGroups(groupId, companyId, qFn = queryAsync) {
  const rows = await qFn(
    `SELECT COUNT(*) AS cnt FROM acc_group
     WHERE parent_id = ? AND company = ? AND (is_deleted = 0 OR is_deleted IS NULL) AND (deleted = 0 OR deleted IS NULL)`,
    [groupId, companyId]
  );
  return Number(rows?.[0]?.cnt || 0);
}

async function countLedgersInGroup(groupId, companyId, qFn = queryAsync) {
  const rows = await qFn(
    `SELECT COUNT(*) AS cnt FROM acc_ledgers
     WHERE group_id = ? AND company_id = ? AND is_deleted = 0`,
    [groupId, companyId]
  );
  return Number(rows?.[0]?.cnt || 0);
}

async function softDeleteGroup(id, companyId, userId, qFn = queryAsync) {
  return qFn(
    `UPDATE acc_group
     SET is_deleted = 1, deleted = 1, deleted_at = NOW(), deleted_by = ?
     WHERE id = ? AND company = ? AND is_system = 0 AND (is_deleted = 0 OR is_deleted IS NULL)`,
    [userId || null, id, companyId]
  );
}

async function getLedgersByCompany(companyId, yearId, qFn = queryAsync) {
  const hasYear = Number(yearId) > 0;
  const sql = `
    SELECT l.id, l.company_id, l.group_id, l.name, l.code, l.party_id, l.is_system,
           COALESCE(l.credit_limit, 0.00) AS credit_limit, COALESCE(l.credit_days, 0) AS credit_days,
           l.gstin, l.state_code, l.state_name,
           COALESCE(l.maintain_bill_by_bill, 0) AS maintain_bill_by_bill,
           l.bank_name, l.bank_account_no, l.bank_ifsc, l.bank_branch,
           g.name AS group_name, g.nature AS group_nature,
           ${hasYear ? "COALESCE(ob.opening_debit, 0.00)" : "0.00"} AS opening_debit,
           ${hasYear ? "COALESCE(ob.opening_credit, 0.00)" : "0.00"} AS opening_credit
    FROM acc_ledgers l
    INNER JOIN acc_group g ON g.id = l.group_id AND g.company = l.company_id
    ${hasYear ? "LEFT JOIN acc_ledger_opening_balances ob ON ob.ledger_id = l.id AND ob.company_id = l.company_id AND ob.year_id = ? AND ob.is_deleted = 0" : ""}
    WHERE l.company_id = ? AND l.is_deleted = 0
    ORDER BY g.name ASC, l.name ASC
  `;
  const params = hasYear ? [yearId, companyId] : [companyId];
  return qFn(sql, params);
}

async function getLedgerById(id, companyId, qFn = queryAsync) {
  const rows = await qFn(
    `SELECT id, company_id, group_id, name, code, party_id, is_system
     FROM acc_ledgers
     WHERE id = ? AND company_id = ? AND is_deleted = 0
     LIMIT 1`,
    [id, companyId]
  );
  return rows?.[0] || null;
}

async function insertLedger({ companyId, groupId, name, code, partyId, creditLimit = 0, creditDays = 0, gstin = null, stateCode = null, stateName = null, maintainBillByBill = 0, bankName = null, bankAccountNo = null, bankIfsc = null, bankBranch = null }, qFn = queryAsync) {
  const res = await qFn(
    `INSERT INTO acc_ledgers (company_id, group_id, name, code, party_id, credit_limit, credit_days, gstin, state_code, state_name, maintain_bill_by_bill, bank_name, bank_account_no, bank_ifsc, bank_branch, is_system, is_deleted)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0)`,
    [companyId, groupId, name, code || null, partyId || null, Number(creditLimit || 0), Number(creditDays || 0), gstin || null, stateCode || null, stateName || null, maintainBillByBill ? 1 : 0, bankName || null, bankAccountNo || null, bankIfsc || null, bankBranch || null]
  );
  return res.insertId;
}

async function updateLedger({ id, companyId, groupId, name, code, partyId, creditLimit = 0, creditDays = 0, gstin = null, stateCode = null, stateName = null, maintainBillByBill = 0, bankName = null, bankAccountNo = null, bankIfsc = null, bankBranch = null }, qFn = queryAsync) {
  return qFn(
    `UPDATE acc_ledgers
     SET group_id = ?, name = ?, code = ?, party_id = ?, credit_limit = ?, credit_days = ?, gstin = ?, state_code = ?, state_name = ?, maintain_bill_by_bill = ?, bank_name = ?, bank_account_no = ?, bank_ifsc = ?, bank_branch = ?
     WHERE id = ? AND company_id = ? AND is_deleted = 0`,
    [groupId, name, code || null, partyId || null, Number(creditLimit || 0), Number(creditDays || 0), gstin || null, stateCode || null, stateName || null, maintainBillByBill ? 1 : 0, bankName || null, bankAccountNo || null, bankIfsc || null, bankBranch || null, id, companyId]
  );
}

async function softDeleteLedger(id, companyId, userId, qFn = queryAsync) {
  return qFn(
    `UPDATE acc_ledgers
     SET is_deleted = 1, deleted_at = NOW(), deleted_by = ?
     WHERE id = ? AND company_id = ? AND is_system = 0 AND is_deleted = 0`,
    [userId || null, id, companyId]
  );
}

async function upsertOpeningBalance({ companyId, yearId, ledgerId, openingDebit, openingCredit }, qFn = queryAsync) {
  return qFn(
    `INSERT INTO acc_ledger_opening_balances (company_id, year_id, ledger_id, opening_debit, opening_credit, is_deleted)
     VALUES (?, ?, ?, ?, ?, 0)
     ON DUPLICATE KEY UPDATE
       opening_debit = VALUES(opening_debit),
       opening_credit = VALUES(opening_credit),
       is_deleted = 0,
       deleted_at = NULL,
       deleted_by = NULL`,
    [companyId, yearId, ledgerId, openingDebit, openingCredit]
  );
}

const DEFAULT_SYSTEM_LEDGERS = [
  { name: "Purchase Account", groupName: "Purchase Accounts", code: "SYS-PUR" },
  { name: "Sales Account", groupName: "Sales Accounts", code: "SYS-SAL" },
  { name: "Round-off", groupName: "Indirect Expenses", code: "SYS-RND" },
  { name: "Exchange Gain/Loss", groupName: "Indirect Expenses", code: "SYS-FX" },
  { name: "Bank Currency Conversion Exp", groupName: "Indirect Expenses", code: "SYS-FXCONV" },
  { name: "Brokerage Expense", groupName: "Indirect Expenses", code: "SYS-BRK" },
  { name: "Stock-in-hand", groupName: "Stock-in-hand", code: "SYS-STK" },
  { name: "Stock Adjustment", groupName: "Direct Expenses", code: "SYS-STKADJ" },
  { name: "COGS", groupName: "Direct Expenses", code: "SYS-COGS" },
  { name: "Output CGST", groupName: "Duties & Taxes", code: "SYS-OCGST" },
  { name: "Output SGST", groupName: "Duties & Taxes", code: "SYS-OSGST" },
  { name: "Output IGST", groupName: "Duties & Taxes", code: "SYS-OIGST" },
  { name: "Input CGST", groupName: "Duties & Taxes", code: "SYS-ICGST" },
  { name: "Input SGST", groupName: "Duties & Taxes", code: "SYS-ISGST" },
  { name: "Input IGST", groupName: "Duties & Taxes", code: "SYS-IIGST" },
  { name: "TDS Payable", groupName: "Duties & Taxes", code: "SYS-TDSP" },
  { name: "TDS Receivable", groupName: "Duties & Taxes", code: "SYS-TDSR" },
  { name: "TCS Payable", groupName: "Duties & Taxes", code: "SYS-TCSP" },
  { name: "TCS Receivable", groupName: "Duties & Taxes", code: "SYS-TCSR" },
  { name: "Depreciation Expense", groupName: "Indirect Expenses", code: "SYS-DEPEXP" },
  { name: "Accumulated Depreciation", groupName: "Fixed Assets", code: "SYS-ACCDEP" },
];

async function seedDefaultSystemLedgers(companyId, qFn = queryAsync) {
  await seedDefaultGroups(companyId, qFn);
  const groups = await getGroupsByCompany(companyId, qFn);
  const groupByName = new Map(groups.map((g) => [String(g.name).trim().toLowerCase(), g.id]));
  const existing = await qFn(
    `SELECT LOWER(TRIM(name)) AS lname FROM acc_ledgers WHERE company_id = ? AND is_deleted = 0`,
    [companyId]
  );
  const existingSet = new Set((existing || []).map((l) => l.lname));

  for (const sl of DEFAULT_SYSTEM_LEDGERS) {
    if (!existingSet.has(sl.name.toLowerCase())) {
      const gid = groupByName.get(sl.groupName.toLowerCase());
      if (gid) {
        await qFn(
          `INSERT INTO acc_ledgers (company_id, group_id, name, code, is_system, is_deleted)
           VALUES (?, ?, ?, ?, 1, 0)`,
          [companyId, gid, sl.name, sl.code]
        );
      }
    }
  }
}

module.exports = {
  DEFAULT_SYSTEM_GROUPS,
  DEFAULT_SYSTEM_LEDGERS,
  seedDefaultGroups,
  seedDefaultSystemLedgers,
  getGroupsByCompany,
  getGroupById,
  insertGroup,
  updateGroup,
  countChildGroups,
  countLedgersInGroup,
  softDeleteGroup,
  getLedgersByCompany,
  getLedgerById,
  insertLedger,
  updateLedger,
  softDeleteLedger,
  upsertOpeningBalance,
};
