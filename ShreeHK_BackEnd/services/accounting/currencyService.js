const connection = require("../../connection.js");
const helper = require("../../helper.js");
const { seedDefaultSystemLedgers } = require("../../repositories/accounting/accountGroupLedgerRepository.js");
const periodLockService = require("./periodLockAndClosingService.js");
const voucherService = require("./voucherService.js");
const { toCents, addCents, subCents, centsToNumber } = require("../../utils/moneyMath.js");

const queryAsync = (sql, params = []) =>
  new Promise((resolve, reject) => connection.query(sql, params, (err, rows) => (err ? reject(err) : resolve(rows))));

const DEFAULT_CURRENCIES = [
  { code: "USD", name: "US Dollar", is_base: 1 },
  { code: "HKD", name: "Hong Kong Dollar", is_base: 0 },
  { code: "INR", name: "Indian Rupee", is_base: 0 },
];

async function seedDefaultCurrencies(companyId, qFn = queryAsync) {
  const existingAny = await qFn(`SELECT id FROM acc_currency WHERE company = ? LIMIT 1`, [Number(companyId)]);
  if (existingAny.length > 0) return;
  for (const c of DEFAULT_CURRENCIES) {
    await qFn(
      `INSERT INTO acc_currency (company, code, name, is_base, is_active, is_deleted)
       VALUES (?, ?, ?, ?, 1, 0)
       ON DUPLICATE KEY UPDATE is_deleted = 0`,
      [Number(companyId), c.code, c.name, c.is_base]
    );
  }
}

async function listCurrencies(companyId) {
  await seedDefaultCurrencies(companyId);
  return queryAsync(
    `SELECT id, company, code, name, is_base, is_active
     FROM acc_currency
     WHERE company = ? AND is_deleted = 0
     ORDER BY is_base DESC, code ASC`,
    [Number(companyId)]
  );
}

async function saveCurrency(companyId, { id = null, code, name, is_base = false }) {
  const cleanCode = String(code || "").trim().toUpperCase().slice(0, 10);
  const cleanName = String(name || cleanCode).trim().slice(0, 60);
  if (!cleanCode) throw Object.assign(new Error("Currency code is required"), { statusCode: 400 });

  return helper.runInTransaction(async (q) => {
    if (is_base) {
      await q(`UPDATE acc_currency SET is_base = 0 WHERE company = ?`, [Number(companyId)]);
    }
    if (id && Number(id) > 0) {
      const [existing] = await q(
        `SELECT id, is_base FROM acc_currency WHERE id = ? AND company = ? AND is_deleted = 0 LIMIT 1`,
        [Number(id), Number(companyId)]
      );
      if (!existing) throw Object.assign(new Error("Currency not found"), { statusCode: 404 });
      if (Number(existing.is_base) === 1 && !is_base) {
        throw Object.assign(
          new Error("At least one Base Currency is required. To change Base Currency, edit another currency and check Base Currency."),
          { statusCode: 400 }
        );
      }
      await q(
        `UPDATE acc_currency SET code = ?, name = ?, is_base = ?, is_active = 1 WHERE id = ? AND company = ?`,
        [cleanCode, cleanName, is_base ? 1 : 0, Number(id), Number(companyId)]
      );
      return q(`SELECT id, company, code, name, is_base, is_active FROM acc_currency WHERE id = ? LIMIT 1`, [Number(id)]);
    }
    await q(
      `INSERT INTO acc_currency (company, code, name, is_base, is_active, is_deleted)
       VALUES (?, ?, ?, ?, 1, 0)
       ON DUPLICATE KEY UPDATE name = VALUES(name), is_base = VALUES(is_base), is_active = 1, is_deleted = 0`,
      [Number(companyId), cleanCode, cleanName, is_base ? 1 : 0]
    );
    return q(`SELECT id, company, code, name, is_base, is_active FROM acc_currency WHERE company = ? AND code = ? LIMIT 1`, [Number(companyId), cleanCode]);
  });
}

async function deleteCurrency(companyId, id) {
  const [row] = await queryAsync(
    `SELECT id, code, is_base FROM acc_currency WHERE id = ? AND company = ? AND is_deleted = 0 LIMIT 1`,
    [Number(id), Number(companyId)]
  );
  if (!row) throw Object.assign(new Error("Currency not found"), { statusCode: 404 });
  if (Number(row.is_base) === 1) {
    throw Object.assign(new Error("Cannot delete active Base Currency. Set another currency as Base first."), { statusCode: 400 });
  }
  await queryAsync(
    `UPDATE acc_currency SET is_deleted = 1, is_active = 0 WHERE id = ? AND company = ?`,
    [Number(id), Number(companyId)]
  );
  return { id: row.id, code: row.code, deleted: true };
}

async function listRates(companyId, code = null) {
  const params = [Number(companyId)];
  let extra = "";
  if (code) {
    extra = " AND currency_code = ?";
    params.push(String(code).trim().toUpperCase());
  }
  return queryAsync(
    `SELECT id, company, currency_code, DATE_FORMAT(rate_date, '%Y-%m-%d') AS rate_date, rate
     FROM acc_currency_rate
     WHERE company = ? AND is_deleted = 0${extra}
     ORDER BY rate_date DESC, currency_code ASC`,
    params
  );
}

async function saveRate(companyId, { currency_code, rate_date, rate }, userId = null) {
  const code = String(currency_code || "").trim().toUpperCase();
  const rDate = String(rate_date || "").slice(0, 10);
  const numRate = Number(rate || 0);
  if (!code || !/^\d{4}-\d{2}-\d{2}$/.test(rDate) || numRate <= 0) {
    throw Object.assign(new Error("Valid currency_code, rate_date (YYYY-MM-DD), and rate > 0 are required"), { statusCode: 400 });
  }
  await queryAsync(
    `INSERT INTO acc_currency_rate (company, currency_code, rate_date, rate, created_by, is_deleted)
     VALUES (?, ?, ?, ?, ?, 0)
     ON DUPLICATE KEY UPDATE rate = VALUES(rate), is_deleted = 0`,
    [Number(companyId), code, rDate, numRate, userId || null]
  );
  return { company_id: Number(companyId), currency_code: code, rate_date: rDate, rate: numRate };
}

async function lookupRate(companyId, code, date) {
  const cleanCode = String(code || "").trim().toUpperCase();
  if (!cleanCode) return { currency_code: null, rate: 1, is_base: true };
  await seedDefaultCurrencies(companyId);
  const curRows = await queryAsync(
    `SELECT code, is_base FROM acc_currency WHERE company = ? AND code = ? AND is_deleted = 0 LIMIT 1`,
    [Number(companyId), cleanCode]
  );
  if (curRows?.[0]?.is_base) return { currency_code: cleanCode, rate: 1, is_base: true };

  const rDate = String(date || new Date().toISOString().slice(0, 10)).slice(0, 10);
  const rRows = await queryAsync(
    `SELECT rate, DATE_FORMAT(rate_date, '%Y-%m-%d') AS rate_date
     FROM acc_currency_rate
     WHERE company = ? AND currency_code = ? AND rate_date <= ? AND is_deleted = 0
     ORDER BY rate_date DESC LIMIT 1`,
    [Number(companyId), cleanCode, rDate]
  );
  return {
    currency_code: cleanCode,
    rate: rRows.length ? Number(rRows[0].rate) : 1,
    rate_date: rRows?.[0]?.rate_date || null,
    is_base: false,
  };
}

function mulForeignToCents(foreignAmount, rate) {
  // foreignAmount up to 4 decimals, rate up to 6 decimals -> convert cleanly to integer cents
  const fScaled = BigInt(Math.round(Number(foreignAmount || 0) * 10000)); // 10^4
  const rScaled = BigInt(Math.round(Number(rate || 1) * 1000000)); // 10^6
  // product is scaled by 10^10; cents is 10^2 -> divide by 10^8 with rounding
  const prod = fScaled * rScaled;
  const half = 50000000n;
  return prod >= 0n ? (prod + half) / 100000000n : (prod - half) / 100000000n;
}

async function getRevaluationPreview(companyId, { asOn, currency, rate, fyId = 0 }) {
  const cleanCurr = String(currency || "").trim().toUpperCase();
  const numRate = Number(rate || 0);
  const cleanAsOn = String(asOn || new Date().toISOString().slice(0, 10)).slice(0, 10);
  if (!cleanCurr || numRate <= 0) {
    throw Object.assign(new Error("Valid currency and rate > 0 are required"), { statusCode: 400 });
  }

  const params = [Number(companyId), cleanCurr, cleanAsOn];
  let fyFilter = "";
  if (Number(fyId) > 0) {
    fyFilter = " AND v.fy_id = ?";
    params.push(Number(fyId));
  }

  const rows = await queryAsync(
    `SELECT l.id AS ledger_id, l.name AS ledger_name, g.name AS group_name,
            COALESCE(SUM(CASE WHEN ve.debit > 0 THEN ve.foreign_amount ELSE -ve.foreign_amount END), 0.0000) AS foreign_net,
            COALESCE(SUM(ve.debit - ve.credit), 0.00) AS base_net
     FROM acc_voucher_entry ve
     INNER JOIN acc_voucher v ON v.id = ve.voucher_id AND v.company = ve.company
     INNER JOIN acc_ledgers l ON l.id = ve.ledger_id AND l.company_id = ve.company
     INNER JOIN acc_group g ON g.id = l.group_id AND g.company = l.company_id
     WHERE v.company = ? AND ve.currency = ? AND v.is_deleted = 0 AND v.status IN ('POSTED', 'REVERSED') AND ve.is_deleted = 0
       AND v.date <= ?${fyFilter}
       AND LOWER(TRIM(g.name)) IN ('sundry debtors', 'sundry creditors')
     GROUP BY l.id, l.name, g.name`,
    params
  );

  let totalDiffCents = 0n;
  const parties = [];
  for (const r of rows) {
    const fNet = Number(r.foreign_net || 0);
    if (Math.abs(fNet) < 0.0001) continue;
    const baseNetCents = toCents(r.base_net);
    const revalBaseCents = mulForeignToCents(fNet, numRate);
    const diffCents = subCents(revalBaseCents, baseNetCents);
    if (diffCents === 0n) continue;
    totalDiffCents = addCents(totalDiffCents, diffCents);
    parties.push({
      ledger_id: r.ledger_id,
      ledger_name: r.ledger_name,
      group_name: r.group_name,
      foreign_balance: Number(fNet.toFixed(4)),
      current_base_balance: centsToNumber(baseNetCents),
      revalued_base_balance: centsToNumber(revalBaseCents),
      fx_diff: centsToNumber(diffCents), // +ve means Dr party / Cr FX Gain; -ve means Cr party / Dr FX Loss
    });
  }

  return {
    as_on: cleanAsOn,
    currency: cleanCurr,
    rate: numRate,
    parties,
    total_fx_diff: centsToNumber(totalDiffCents),
  };
}

async function postRevaluation(companyId, { asOn, currency, rate, fyId = 0 }, userId = null) {
  const cleanAsOn = String(asOn || new Date().toISOString().slice(0, 10)).slice(0, 10);
  await periodLockService.assertNotPeriodLocked(companyId, cleanAsOn);
  const preview = await getRevaluationPreview(companyId, { asOn: cleanAsOn, currency, rate, fyId });
  if (!preview.parties.length) {
    throw Object.assign(new Error("No foreign-currency revaluation difference to post"), { statusCode: 400 });
  }

  await seedDefaultSystemLedgers(companyId);
  const fxRows = await queryAsync(
    `SELECT id FROM acc_ledgers WHERE company_id = ? AND name = 'Exchange Gain/Loss' AND is_deleted = 0 LIMIT 1`,
    [Number(companyId)]
  );
  if (!fxRows.length) throw new Error("System Exchange Gain/Loss ledger missing");
  const fxLedgerId = fxRows[0].id;

  const entries = [];
  let netFxCents = 0n;
  for (const p of preview.parties) {
    const dCents = toCents(p.fx_diff);
    netFxCents = addCents(netFxCents, dCents);
    if (dCents > 0n) {
      entries.push({ ledgerId: p.ledger_id, debit: centsToNumber(dCents), credit: 0, currency: preview.currency, fxRate: preview.rate, foreignAmount: 0 });
    } else {
      entries.push({ ledgerId: p.ledger_id, debit: 0, credit: centsToNumber(-dCents), currency: preview.currency, fxRate: preview.rate, foreignAmount: 0 });
    }
  }
  if (netFxCents > 0n) {
    entries.push({ ledgerId: fxLedgerId, debit: 0, credit: centsToNumber(netFxCents) });
  } else if (netFxCents < 0n) {
    entries.push({ ledgerId: fxLedgerId, debit: centsToNumber(-netFxCents), credit: 0 });
  }

  return voucherService.createVoucher(
    {
      voucherType: "Journal",
      date: cleanAsOn,
      narration: `FX Revaluation ${preview.currency} @ ${preview.rate} as on ${cleanAsOn}`,
      entries,
    },
    Number(companyId),
    Number(fyId) || 0,
    userId
  );
}

module.exports = {
  seedDefaultCurrencies,
  listCurrencies,
  saveCurrency,
  deleteCurrency,
  listRates,
  saveRate,
  lookupRate,
  mulForeignToCents,
  getRevaluationPreview,
  postRevaluation,
};
