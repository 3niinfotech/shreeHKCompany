const connection = require("../../connection.js");
const trialBalanceService = require("./trialBalanceService.js");
const { toCents, addCents, subCents, centsToNumber } = require("../../utils/moneyMath.js");

const queryAsync = (sql, params = []) =>
  new Promise((resolve, reject) => connection.query(sql, params, (err, rows) => (err ? reject(err) : resolve(rows))));

async function getReconReport(companyId, { bankLedgerId, asOn = null, fyId = 0, statementBalance = null }) {
  const lid = Number(bankLedgerId);
  if (!lid) throw Object.assign(new Error("Valid bank_ledger_id is required"), { statusCode: 400 });
  const cleanAsOn = asOn || new Date().toISOString().slice(0, 10);

  const drill = await trialBalanceService.getLedgerDrilldown(Number(companyId), lid, Number(fyId) || 0, null, cleanAsOn);
  const bookNetCents = (drill.closing_side === "Cr" ? -1n : 1n) * toCents(drill.closing_balance);

  const params = [Number(companyId), lid, cleanAsOn];
  let fyFilter = "";
  if (Number(fyId) > 0) {
    fyFilter = " AND v.fy_id = ?";
    params.push(Number(fyId));
  }

  const entryRows = await queryAsync(
    `SELECT ve.id AS voucher_entry_id, v.id AS voucher_id, DATE_FORMAT(v.date, '%Y-%m-%d') AS date,
            DATE_FORMAT(v.bank_date, '%Y-%m-%d') AS bank_date,
            COALESCE(DATE_FORMAT(v.bank_date, '%Y-%m-%d'), DATE_FORMAT(v.date, '%Y-%m-%d')) AS match_date,
            v.voucher_no, v.voucher_type, v.narration, ve.debit, ve.credit,
            CASE WHEN r.id IS NOT NULL AND r.is_deleted = 0 THEN 1 ELSE 0 END AS is_reconciled,
            DATE_FORMAT(r.statement_date, '%Y-%m-%d') AS statement_date,
            r.statement_ref
     FROM acc_voucher_entry ve
     INNER JOIN acc_voucher v ON v.id = ve.voucher_id AND v.company = ve.company AND v.is_deleted = 0 AND v.status IN ('POSTED', 'REVERSED')
     LEFT JOIN acc_bank_recon r ON r.company = ve.company AND r.voucher_entry_id = ve.id AND r.is_deleted = 0
     WHERE ve.company = ? AND ve.ledger_id = ? AND ve.is_deleted = 0 AND v.date <= ?${fyFilter}
     ORDER BY v.date ASC, v.id ASC, ve.id ASC`,
    params
  );

  let unrecDrCents = 0n;
  let unrecCrCents = 0n;
  const entries = entryRows.map((e) => {
    const dr = toCents(e.debit);
    const cr = toCents(e.credit);
    if (!Number(e.is_reconciled)) {
      unrecDrCents = addCents(unrecDrCents, dr);
      unrecCrCents = addCents(unrecCrCents, cr);
    }
    return {
      ...e,
      is_reconciled: Number(e.is_reconciled) === 1,
      debit: centsToNumber(dr),
      credit: centsToNumber(cr),
    };
  });

  // Reconciled book balance = bookNet - unrecDr + unrecCr
  const reconciledCents = addCents(subCents(bookNetCents, unrecDrCents), unrecCrCents);
  const stmtCents = statementBalance !== null && statementBalance !== undefined ? toCents(statementBalance) : reconciledCents;
  const diffCents = subCents(reconciledCents, stmtCents);

  return {
    bank_ledger: drill.ledger,
    as_on: cleanAsOn,
    book_balance: centsToNumber(bookNetCents),
    unreconciled_deposits: centsToNumber(unrecDrCents),
    unreconciled_payments: centsToNumber(unrecCrCents),
    reconciled_balance: centsToNumber(reconciledCents),
    statement_balance: centsToNumber(stmtCents),
    difference: centsToNumber(diffCents),
    entries,
  };
}

async function manualMatch(companyId, { bankLedgerId, voucherEntryId, statementDate, statementRef = null, statementDebit = 0, statementCredit = 0 }, userId = null) {
  const eRows = await queryAsync(
    `SELECT id FROM acc_voucher_entry WHERE id = ? AND company = ? AND ledger_id = ? AND is_deleted = 0 LIMIT 1`,
    [Number(voucherEntryId), Number(companyId), Number(bankLedgerId)]
  );
  if (!eRows.length) throw Object.assign(new Error("Voucher entry not found for this bank ledger"), { statusCode: 404 });

  await queryAsync(
    `INSERT INTO acc_bank_recon (company, bank_ledger_id, voucher_entry_id, statement_date, statement_ref, statement_debit, statement_credit, matched_by, is_deleted)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0)
     ON DUPLICATE KEY UPDATE
       statement_date = VALUES(statement_date),
       statement_ref = VALUES(statement_ref),
       statement_debit = VALUES(statement_debit),
       statement_credit = VALUES(statement_credit),
       matched_by = VALUES(matched_by),
       is_deleted = 0`,
    [
      Number(companyId),
      Number(bankLedgerId),
      Number(voucherEntryId),
      statementDate || null,
      statementRef ? String(statementRef).slice(0, 120) : null,
      Number(statementDebit || 0),
      Number(statementCredit || 0),
      userId || null,
    ]
  );
  return { matched: true, voucher_entry_id: Number(voucherEntryId) };
}

async function unmatch(companyId, voucherEntryId) {
  await queryAsync(
    `UPDATE acc_bank_recon SET is_deleted = 1 WHERE company = ? AND voucher_entry_id = ?`,
    [Number(companyId), Number(voucherEntryId)]
  );
  return { unmatched: true, voucher_entry_id: Number(voucherEntryId) };
}

async function autoMatchCsv(companyId, { bankLedgerId, rows = [], dateWindowDays = 3, fyId = 0 }, userId = null) {
  if (!Array.isArray(rows)) throw Object.assign(new Error("CSV rows must be an array"), { statusCode: 400 });
  if (rows.length > 5000) throw Object.assign(new Error("CSV oversize: max 5000 rows allowed"), { statusCode: 400 });
  for (let i = 0; i < rows.length; i += 1) {
    const r = rows[i] || {};
    const sDate = String(r.date || "").slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(sDate) || isNaN(Number(r.debit ?? 0)) || isNaN(Number(r.credit ?? 0)) || Number(r.debit ?? 0) < 0 || Number(r.credit ?? 0) < 0) {
      throw Object.assign(new Error(`Invalid CSV row at index ${i}: expected YYYY-MM-DD date and non-negative numeric debit/credit`), { statusCode: 400 });
    }
  }
  const report = await getReconReport(companyId, { bankLedgerId, fyId });
  const unmatched = report.entries.filter((e) => !e.is_reconciled);
  const usedIds = new Set();
  let matchedCount = 0;

  for (const sRow of rows) {
    const sDate = String(sRow.date || "").slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(sDate)) continue;
    const sDrCents = toCents(sRow.debit || 0);
    const sCrCents = toCents(sRow.credit || 0);
    const sTime = new Date(`${sDate}T00:00:00Z`).getTime();

    const hit = unmatched.find((e) => {
      if (usedIds.has(e.voucher_entry_id)) return false;
      const eTime = new Date(`${e.match_date || e.date}T00:00:00Z`).getTime();
      const diffDays = Math.abs(Math.floor((eTime - sTime) / 86400000));
      if (diffDays > Number(dateWindowDays || 3)) return false;
      const eDr = toCents(e.debit);
      const eCr = toCents(e.credit);
      // Bank statement credit = book debit (deposit); bank statement debit = book credit (payment)
      return (eDr > 0n && eDr === sCrCents) || (eCr > 0n && eCr === sDrCents);
    });

    if (hit) {
      usedIds.add(hit.voucher_entry_id);
      await manualMatch(
        companyId,
        {
          bankLedgerId,
          voucherEntryId: hit.voucher_entry_id,
          statementDate: sDate,
          statementRef: sRow.ref || null,
          statementDebit: centsToNumber(sDrCents),
          statementCredit: centsToNumber(sCrCents),
        },
        userId
      );
      matchedCount += 1;
    }
  }

  return { matched_count: matchedCount };
}

module.exports = {
  getReconReport,
  manualMatch,
  unmatch,
  autoMatchCsv,
};
