const connection = require("../../connection.js");
const { metaQuery } = require("../../tenantHelper.js");
const voucherRepo = require("../../repositories/accounting/voucherRepository.js");
const { seedDefaultSystemLedgers } = require("../../repositories/accounting/accountGroupLedgerRepository.js");
const { toCents, addCents, centsToNumber } = require("../../utils/moneyMath.js");
const periodLockService = require("./periodLockAndClosingService.js");

const queryAsync = (sql, params = []) =>
  new Promise((resolve, reject) => connection.query(sql, params, (err, rows) => (err ? reject(err) : resolve(rows))));

function toYmd(val) {
  if (!val) return null;
  if (val instanceof Date) {
    const y = val.getFullYear();
    const m = String(val.getMonth() + 1).padStart(2, "0");
    const d = String(val.getDate()).padStart(2, "0");
    return `${y}-${m}-${d}`;
  }
  const s = String(val).slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null;
}

async function isPerpetualEnabled(companyId, qFn = queryAsync) {
  const rows = await qFn(
    `SELECT accounting_perpetual_enabled FROM acc_company_settings WHERE company_id = ? LIMIT 1`,
    [Number(companyId)]
  );
  return Number(rows?.[0]?.accounting_perpetual_enabled || 0) === 1;
}

async function isCogsEnabled(companyId, qFn = queryAsync) {
  const rows = await qFn(
    `SELECT accounting_cogs_enabled FROM acc_company_settings WHERE company_id = ? LIMIT 1`,
    [Number(companyId)]
  );
  return Number(rows?.[0]?.accounting_cogs_enabled || 0) === 1;
}

async function isPostingEnabled(companyId, qFn = queryAsync) {
  const rows = await qFn(
    `SELECT accounting_posting_enabled FROM acc_company_settings WHERE company_id = ? LIMIT 1`,
    [Number(companyId)]
  );
  return Number(rows?.[0]?.accounting_posting_enabled || 0) === 1;
}

async function writePostingLog({ companyId, sourceTable, sourceId, eventType, status, reason = null, voucherId = null }, qFn = queryAsync) {
  try {
    await qFn(
      `INSERT INTO acc_posting_log (company, source_table, source_id, event_type, status, reason, voucher_id)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [companyId, sourceTable, sourceId, eventType, status, reason, voucherId]
    );
  } catch (_) {
    /* non-fatal logging */
  }
}

async function resolveFyForDate(dateStr, qFn) {
  const rows = await metaQuery(
    `SELECT id, fromDate, toDate FROM company_year WHERE (deleted = 0 OR deleted IS NULL) ORDER BY id DESC`
  );
  for (const r of rows || []) {
    const s = toYmd(r.fromDate);
    const e = toYmd(r.toDate);
    if (s && e && dateStr >= s && dateStr <= e) return r.id;
  }
  return null;
}

async function resolvePartyLedger(qFn, companyId, partyRaw, expectedGroupName) {
  const pStr = String(partyRaw ?? "").trim();
  if (!pStr || pStr === "0") return { ledgerId: null, warning: null };

  let rows = [];
  if (/^\d+$/.test(pStr)) {
    rows = await qFn(
      `SELECT l.id, g.name AS group_name FROM acc_ledgers l
       INNER JOIN acc_group g ON g.id = l.group_id AND g.company = l.company_id
       WHERE l.company_id = ? AND l.party_id = ? AND l.is_deleted = 0 LIMIT 1`,
      [companyId, Number(pStr)]
    );
  }
  if (!rows.length) {
    rows = await qFn(
      `SELECT l.id, g.name AS group_name FROM acc_ledgers l
       INNER JOIN acc_group g ON g.id = l.group_id AND g.company = l.company_id
       WHERE l.company_id = ? AND LOWER(TRIM(l.name)) = LOWER(?) AND l.is_deleted = 0 LIMIT 1`,
      [companyId, pStr]
    );
  }

  if (rows.length) {
    const grp = String(rows[0].group_name || "").trim();
    const warning =
      grp.toLowerCase() !== expectedGroupName.toLowerCase()
        ? `Party ledger #${rows[0].id} is in '${grp}' instead of '${expectedGroupName}'`
        : null;
    return { ledgerId: rows[0].id, warning };
  }

  // Look up dai_party to auto-create ledger under expectedGroupName
  const partyRows = /^\d+$/.test(pStr)
    ? await qFn(`SELECT id, name FROM dai_party WHERE id = ? AND company = ? AND (deleted = 0 OR deleted IS NULL) LIMIT 1`, [Number(pStr), companyId])
    : await qFn(`SELECT id, name FROM dai_party WHERE LOWER(TRIM(name)) = LOWER(?) AND company = ? AND (deleted = 0 OR deleted IS NULL) LIMIT 1`, [pStr, companyId]);

  if (!partyRows.length) return { ledgerId: null, warning: null };

  const grpRows = await qFn(
    `SELECT id FROM acc_group WHERE company = ? AND LOWER(TRIM(name)) = LOWER(?) AND (is_deleted = 0 OR is_deleted IS NULL) LIMIT 1`,
    [companyId, expectedGroupName]
  );
  if (!grpRows.length) return { ledgerId: null, warning: null };

  const ins = await qFn(
    `INSERT INTO acc_ledgers (company_id, group_id, name, party_id, is_system, is_deleted)
     VALUES (?, ?, ?, ?, 0, 0)`,
    [companyId, grpRows[0].id, partyRows[0].name.trim(), partyRows[0].id]
  );
  return { ledgerId: ins.insertId, warning: null };
}

async function reverseActiveSourceVoucher(qFn, companyId, sourceTable, sourceId, userId) {
  const activeRows = await qFn(
    `SELECT * FROM acc_voucher
     WHERE company = ? AND source_table = ? AND source_id = ? AND status = 'POSTED' AND is_reversal = 0 AND is_deleted = 0
     FOR UPDATE`,
    [companyId, sourceTable, sourceId]
  );
  if (!activeRows.length) return null;

  const orig = activeRows[0];
  const entries = await voucherRepo.getVoucherEntries(orig.id, companyId, qFn);
  const reversedEntries = entries.map((e) => ({
    ledgerId: e.ledger_id,
    debit: centsToNumber(toCents(e.credit)),
    credit: centsToNumber(toCents(e.debit)),
  }));
  const revNo = await voucherRepo.allocateVoucherNo(companyId, orig.voucher_type, orig.fy_id, qFn);
  const today = toYmd(new Date());
  const revId = await voucherRepo.insertVoucher(
    {
      companyId,
      voucherType: orig.voucher_type,
      voucherNo: revNo,
      fyId: orig.fy_id,
      date: today,
      narration: `Reversal of ${orig.voucher_no}`,
      sourceTable,
      sourceId,
      isReversal: true,
      createdBy: userId,
    },
    qFn
  );
  await voucherRepo.insertVoucherEntries(revId, companyId, reversedEntries, qFn);
  await voucherRepo.markVoucherReversed(orig.id, revId, companyId, qFn);
  await qFn(`UPDATE acc_voucher_source_packet SET is_active = 0 WHERE company = ? AND voucher_id = ?`, [companyId, orig.id]);
  return revId;
}

async function getPacketIdsForSource(qFn, companyId, sourceTable, sourceId, productsCsv) {
  const itemTable = sourceTable === "dai_inward" ? "dai_inward_item" : "dai_outward_item";
  const fkCol = sourceTable === "dai_inward" ? "inward_id" : "outward_id";
  const rows = await qFn(
    `SELECT DISTINCT product_id FROM ${itemTable} WHERE ${fkCol} = ? AND company = ? AND (deleted = 0 OR deleted IS NULL) AND product_id IS NOT NULL`,
    [sourceId, companyId]
  ).catch(() => []);
  const ids = rows.map((r) => Number(r.product_id)).filter((n) => Number.isFinite(n) && n > 0);
  if (ids.length) return ids;
  return String(productsCsv || "")
    .split(",")
    .map((s) => parseInt(s.trim(), 10))
    .filter((n) => Number.isFinite(n) && n > 0);
}

async function findAlreadyPostedPacket(qFn, companyId, sourceTable, packetIds) {
  if (!packetIds.length) return null;
  const rows = await qFn(
    `SELECT packet_id FROM acc_voucher_source_packet WHERE company = ? AND source_table = ? AND packet_id IN (?) AND is_active = 1 LIMIT 1`,
    [companyId, sourceTable, packetIds]
  );
  return rows[0]?.packet_id || null;
}

async function insertSourcePackets(qFn, companyId, voucherId, sourceTable, sourceId, packetIds) {
  for (const pid of [...new Set(packetIds)]) {
    await qFn(
      `INSERT INTO acc_voucher_source_packet (company, voucher_id, source_table, source_id, packet_id, is_active) VALUES (?, ?, ?, ?, ?, 1)`,
      [companyId, voucherId, sourceTable, sourceId, pid]
    );
  }
}

async function hasDuplicateInvoiceForStock(qFn, companyId, voucherType, fyId, invoiceNo, partyLedgerId) {
  if (!invoiceNo) return false;
  const rows = await qFn(
    `SELECT v.id
     FROM acc_voucher v
     INNER JOIN acc_voucher_entry ve ON ve.voucher_id = v.id AND ve.is_deleted = 0
     WHERE v.company = ? AND v.voucher_type = ? AND v.fy_id = ? AND v.invoice_no = ?
       AND ve.ledger_id = ? AND v.status IN ('POSTED', 'PENDING') AND v.is_reversal = 0 AND v.is_deleted = 0
     LIMIT 1`,
    [companyId, voucherType, fyId, String(invoiceNo).trim(), partyLedgerId]
  );
  return rows.length > 0;
}

async function runWithSavepoint(qFn, companyId, sourceTable, sourceId, eventType, workFn) {
  const enabled = await isPostingEnabled(companyId, qFn);
  if (!enabled) return { skipped: true, reason: "flag_off" };

  await qFn("SAVEPOINT sp_acc_post");
  try {
    const res = await workFn();
    await qFn("RELEASE SAVEPOINT sp_acc_post");
    return res;
  } catch (err) {
    try {
      await qFn("ROLLBACK TO SAVEPOINT sp_acc_post");
      await qFn("RELEASE SAVEPOINT sp_acc_post");
    } catch (_) {
      /* deadlock/lock-wait aborts entire tx */
    }
    await writePostingLog(
      { companyId, sourceTable, sourceId, eventType, status: "FAILED", reason: err?.message || "Posting error" },
      qFn
    );
    return { failed: true, error: err?.message };
  }
}

async function postInward(qFn, { inwardId, companyId, userId = null, mode = "create" }) {
  return runWithSavepoint(qFn, companyId, "dai_inward", inwardId, `inward_${mode}`, async () => {
    const rows = await qFn(`SELECT * FROM dai_inward WHERE id = ? AND company = ? LIMIT 1`, [inwardId, companyId]);
    const row = rows?.[0];
    if (!row || Number(row.deleted) === 1) return { skipped: true };

    const iType = String(row.inward_type || "").trim().toLowerCase();
    if (iType === "import") {
      await writePostingLog({ companyId, sourceTable: "dai_inward", sourceId: inwardId, eventType: "inward_import", status: "SKIPPED", reason: "multi-currency, later" }, qFn);
      return { skipped: true };
    }
    if (iType !== "purchase") {
      await writePostingLog({ companyId, sourceTable: "dai_inward", sourceId: inwardId, eventType: `inward_${iType}`, status: "SKIPPED", reason: "only purchase posted in F1" }, qFn);
      return { skipped: true };
    }

    if (mode === "edit") {
      await reverseActiveSourceVoucher(qFn, companyId, "dai_inward", inwardId, userId);
    } else {
      const existing = await qFn(
        `SELECT id FROM acc_voucher WHERE company = ? AND source_table = 'dai_inward' AND source_id = ? AND status = 'POSTED' AND is_reversal = 0 AND is_deleted = 0 LIMIT 1`,
        [companyId, inwardId]
      );
      if (existing.length) return { skipped: true, voucherId: existing[0].id };
    }

    const amtCents = toCents(row.final_amount);
    if (amtCents <= 0n) {
      await writePostingLog({ companyId, sourceTable: "dai_inward", sourceId: inwardId, eventType: "inward_purchase", status: "SKIPPED", reason: "zero or missing final_amount" }, qFn);
      return { skipped: true };
    }

    const dateStr = toYmd(row.invoicedate || row.date);
    const fyId = dateStr ? await resolveFyForDate(dateStr, qFn) : null;
    if (!fyId) {
      await writePostingLog({ companyId, sourceTable: "dai_inward", sourceId: inwardId, eventType: "inward_purchase", status: "SKIPPED", reason: `date (${dateStr}) outside FY or no FY found` }, qFn);
      return { skipped: true };
    }
    const lockIn = await periodLockService.getPeriodLock(companyId, qFn);
    if (lockIn.lock_upto_date && dateStr <= lockIn.lock_upto_date) {
      await writePostingLog({ companyId, sourceTable: "dai_inward", sourceId: inwardId, eventType: "inward_purchase", status: "SKIPPED", reason: `period locked up to ${lockIn.lock_upto_date}` }, qFn);
      return { skipped: true };
    }

    await seedDefaultSystemLedgers(companyId, qFn);
    const { ledgerId: partyLedgerId, warning } = await resolvePartyLedger(qFn, companyId, row.party, "Sundry Creditors");
    if (!partyLedgerId) {
      await writePostingLog({ companyId, sourceTable: "dai_inward", sourceId: inwardId, eventType: "inward_purchase", status: "SKIPPED", reason: "missing or unmapped party ledger" }, qFn);
      return { skipped: true };
    }

    const packetIds = await getPacketIdsForSource(qFn, companyId, "dai_inward", inwardId, row.products);
    const dupPkt = await findAlreadyPostedPacket(qFn, companyId, "dai_inward", packetIds);
    if (dupPkt) {
      await writePostingLog({ companyId, sourceTable: "dai_inward", sourceId: inwardId, eventType: "inward_purchase", status: "SKIPPED", reason: `packet #${dupPkt} already posted` }, qFn);
      return { skipped: true };
    }
    const invNo = row.invoiceno ? String(row.invoiceno).trim().slice(0, 80) : null;
    if (await hasDuplicateInvoiceForStock(qFn, companyId, "Purchase", fyId, invNo, partyLedgerId)) {
      await writePostingLog({ companyId, sourceTable: "dai_inward", sourceId: inwardId, eventType: "inward_purchase", status: "SKIPPED", reason: `duplicate invoice_no '${invNo}'` }, qFn);
      return { skipped: true };
    }

    const perpOn = await isPerpetualEnabled(companyId, qFn);
    const debitLedgerName = perpOn ? "Stock-in-hand" : "Purchase Account";
    const purLedger = (await qFn(`SELECT id FROM acc_ledgers WHERE company_id = ? AND name = ? AND is_deleted = 0 LIMIT 1`, [companyId, debitLedgerName]))?.[0];
    if (!purLedger) throw new Error(`System ${debitLedgerName} ledger missing`);

    const amt = centsToNumber(amtCents);
    const vNo = await voucherRepo.allocateVoucherNo(companyId, "Purchase", fyId, qFn);
    const vId = await voucherRepo.insertVoucher(
      {
        companyId,
        voucherType: "Purchase",
        voucherNo: vNo,
        fyId,
        date: dateStr,
        narration: `Purchase ${row.invoiceno || row.entryno || `#${inwardId}`}`,
        invoiceNo: invNo,
        sourceTable: "dai_inward",
        sourceId: inwardId,
        isReversal: false,
        createdBy: userId,
      },
      qFn
    );
    await voucherRepo.insertVoucherEntries(
      vId,
      companyId,
      [
        { ledgerId: purLedger.id, debit: amt, credit: 0 },
        { ledgerId: partyLedgerId, debit: 0, credit: amt },
      ],
      qFn
    );
    await insertSourcePackets(qFn, companyId, vId, "dai_inward", inwardId, packetIds);

    await writePostingLog(
      { companyId, sourceTable: "dai_inward", sourceId: inwardId, eventType: "inward_purchase", status: warning ? "WARNING" : "POSTED", reason: warning, voucherId: vId },
      qFn
    );
    return { posted: true, voucherId: vId, voucherNo: vNo };
  });
}

async function postOutward(qFn, { outwardId, companyId, userId = null, mode = "create", isMemoConverted = false }) {
  return runWithSavepoint(qFn, companyId, "dai_outward", outwardId, `outward_${mode}`, async () => {
    const rows = await qFn(`SELECT * FROM dai_outward WHERE id = ? AND company = ? LIMIT 1`, [outwardId, companyId]);
    const row = rows?.[0];
    if (!row || Number(row.deleted) === 1) return { skipped: true };

    const oType = String(row.type || "").trim().toLowerCase();
    if (oType === "export") {
      await writePostingLog({ companyId, sourceTable: "dai_outward", sourceId: outwardId, eventType: "outward_export", status: "SKIPPED", reason: "multi-currency, later" }, qFn);
      return { skipped: true };
    }
    if (oType !== "sale") {
      await writePostingLog({ companyId, sourceTable: "dai_outward", sourceId: outwardId, eventType: `outward_${oType}`, status: "SKIPPED", reason: "only sale posted in F1/F2" }, qFn);
      return { skipped: true };
    }

    const st = String(row.status || "").trim().toLowerCase();
    if (st && st !== "on_sale" && st !== "close_sale") {
      await writePostingLog({ companyId, sourceTable: "dai_outward", sourceId: outwardId, eventType: "outward_sale", status: "SKIPPED", reason: `status '${st}' is not a final sale` }, qFn);
      return { skipped: true };
    }

    const existing = await qFn(
      `SELECT id FROM acc_voucher WHERE company = ? AND source_table = 'dai_outward' AND source_id = ? AND status = 'POSTED' AND is_reversal = 0 AND is_deleted = 0 LIMIT 1`,
      [companyId, outwardId]
    );
    if (mode === "status_change" && existing.length) return { skipped: true, voucherId: existing[0].id };
    if (mode === "edit") {
      await reverseActiveSourceVoucher(qFn, companyId, "dai_outward", outwardId, userId);
      await reverseActiveSourceVoucher(qFn, companyId, "dai_outward_cogs", outwardId, userId);
    } else if (existing.length) {
      return { skipped: true, voucherId: existing[0].id };
    }

    const amtCents = toCents(row.final_amount);
    if (amtCents <= 0n) {
      await writePostingLog({ companyId, sourceTable: "dai_outward", sourceId: outwardId, eventType: "outward_sale", status: "SKIPPED", reason: "zero or missing final_amount" }, qFn);
      return { skipped: true };
    }

    const dateStr = toYmd(row.invoicedate || row.date);
    const fyId = dateStr ? await resolveFyForDate(dateStr, qFn) : null;
    if (!fyId) {
      await writePostingLog({ companyId, sourceTable: "dai_outward", sourceId: outwardId, eventType: "outward_sale", status: "SKIPPED", reason: `date (${dateStr}) outside FY or no FY found` }, qFn);
      return { skipped: true };
    }
    const lockOut = await periodLockService.getPeriodLock(companyId, qFn);
    if (lockOut.lock_upto_date && dateStr <= lockOut.lock_upto_date) {
      await writePostingLog({ companyId, sourceTable: "dai_outward", sourceId: outwardId, eventType: "outward_sale", status: "SKIPPED", reason: `period locked up to ${lockOut.lock_upto_date}` }, qFn);
      return { skipped: true };
    }

    await seedDefaultSystemLedgers(companyId, qFn);
    const { ledgerId: partyLedgerId, warning } = await resolvePartyLedger(qFn, companyId, row.party, "Sundry Debtors");
    if (!partyLedgerId) {
      await writePostingLog({ companyId, sourceTable: "dai_outward", sourceId: outwardId, eventType: "outward_sale", status: "SKIPPED", reason: "missing or unmapped party ledger" }, qFn);
      return { skipped: true };
    }

    const packetIds = await getPacketIdsForSource(qFn, companyId, "dai_outward", outwardId, row.products);
    const dupPkt = await findAlreadyPostedPacket(qFn, companyId, "dai_outward", packetIds);
    if (dupPkt) {
      await writePostingLog({ companyId, sourceTable: "dai_outward", sourceId: outwardId, eventType: "outward_sale", status: "SKIPPED", reason: `packet #${dupPkt} already posted` }, qFn);
      return { skipped: true };
    }
    const invNo = row.invoiceno ? String(row.invoiceno).trim().slice(0, 80) : null;
    if (await hasDuplicateInvoiceForStock(qFn, companyId, "Sales", fyId, invNo, partyLedgerId)) {
      await writePostingLog({ companyId, sourceTable: "dai_outward", sourceId: outwardId, eventType: "outward_sale", status: "SKIPPED", reason: `duplicate invoice_no '${invNo}'` }, qFn);
      return { skipped: true };
    }

    const salLedger = (await qFn(`SELECT id FROM acc_ledgers WHERE company_id = ? AND name = 'Sales Account' AND is_deleted = 0 LIMIT 1`, [companyId]))?.[0];
    if (!salLedger) throw new Error("System Sales Account ledger missing");

    const amt = centsToNumber(amtCents);
    const vNo = await voucherRepo.allocateVoucherNo(companyId, "Sales", fyId, qFn);
    const vId = await voucherRepo.insertVoucher(
      {
        companyId,
        voucherType: "Sales",
        voucherNo: vNo,
        fyId,
        date: dateStr,
        narration: `Sale ${row.invoiceno || row.entryno || `#${outwardId}`}`,
        invoiceNo: invNo,
        sourceTable: "dai_outward",
        sourceId: outwardId,
        isReversal: false,
        createdBy: userId,
      },
      qFn
    );
    await voucherRepo.insertVoucherEntries(
      vId,
      companyId,
      [
        { ledgerId: partyLedgerId, debit: amt, credit: 0 },
        { ledgerId: salLedger.id, debit: 0, credit: amt },
      ],
      qFn
    );
    await insertSourcePackets(qFn, companyId, vId, "dai_outward", outwardId, packetIds);

    await writePostingLog(
      { companyId, sourceTable: "dai_outward", sourceId: outwardId, eventType: "outward_sale", status: warning ? "WARNING" : "POSTED", reason: warning, voucherId: vId },
      qFn
    );

    const cogsOn = await isCogsEnabled(companyId, qFn);
    if (cogsOn) {
      await postOutwardCogs(qFn, { outwardId, companyId, userId, dateStr, fyId, row });
    }
    return { posted: true, voucherId: vId, voucherNo: vNo };
  });
}

async function postOutwardCogs(qFn, { outwardId, companyId, userId = null, dateStr, fyId, row }) {
  await qFn("SAVEPOINT sp_acc_cogs");
  try {
    const existingCogs = await qFn(
      `SELECT id FROM acc_voucher WHERE company = ? AND source_table = 'dai_outward_cogs' AND source_id = ? AND status = 'POSTED' AND is_reversal = 0 AND is_deleted = 0 LIMIT 1`,
      [companyId, outwardId]
    );
    if (existingCogs.length) {
      await qFn("RELEASE SAVEPOINT sp_acc_cogs");
      return { skipped: true, voucherId: existingCogs[0].id };
    }

    const items = await qFn(
      `SELECT oi.id, oi.product_id, p.sku, COALESCE(oi.carat, 0) AS carat,
              COALESCE(NULLIF(p.cost, 0), NULLIF(p.purchase_price, 0), 0) AS unit_cost
       FROM dai_outward_item oi
       LEFT JOIN dai_product p ON p.id = oi.product_id
       WHERE oi.outward_id = ? AND oi.company = ? AND (oi.deleted = 0 OR oi.deleted IS NULL)`,
      [outwardId, companyId]
    );
    const missingItems = items.filter((it) => Number(it.unit_cost || 0) <= 0 || Number(it.carat || 0) <= 0);
    if (!items.length || missingItems.length) {
      const saleRef = row.invoiceno || row.entryno || `#${outwardId}`;
      const pktRef = missingItems.length
        ? missingItems.map((m) => m.sku || `#${m.product_id}`).slice(0, 5).join(", ")
        : "no items";
      await writePostingLog(
        { companyId, sourceTable: "dai_outward_cogs", sourceId: outwardId, eventType: "outward_cogs", status: "SKIPPED", reason: `missing cost (Sale ${saleRef}; packets: ${pktRef})` },
        qFn
      );
      await qFn("RELEASE SAVEPOINT sp_acc_cogs");
      return { skipped: true, reason: "missing cost" };
    }

    let totalCogsCents = 0n;
    for (const it of items) {
      const ctScaled = BigInt(Math.round(Number(it.carat) * 1000));
      const costScaled = BigInt(Math.round(Number(it.unit_cost) * 100));
      const valCents = (ctScaled * costScaled + 500n) / 1000n;
      totalCogsCents = addCents(totalCogsCents, valCents);
    }
    if (totalCogsCents <= 0n) {
      await writePostingLog(
        { companyId, sourceTable: "dai_outward_cogs", sourceId: outwardId, eventType: "outward_cogs", status: "SKIPPED", reason: "missing cost" },
        qFn
      );
      await qFn("RELEASE SAVEPOINT sp_acc_cogs");
      return { skipped: true, reason: "missing cost" };
    }

    const cogsLedger = (await qFn(`SELECT id FROM acc_ledgers WHERE company_id = ? AND name = 'COGS' AND is_deleted = 0 LIMIT 1`, [companyId]))?.[0];
    const stkLedger = (await qFn(`SELECT id FROM acc_ledgers WHERE company_id = ? AND name = 'Stock-in-hand' AND is_deleted = 0 LIMIT 1`, [companyId]))?.[0];
    if (!cogsLedger || !stkLedger) throw new Error("System COGS or Stock-in-hand ledger missing");

    const cogsAmt = centsToNumber(totalCogsCents);
    const vNo = await voucherRepo.allocateVoucherNo(companyId, "Journal", fyId, qFn);
    const vId = await voucherRepo.insertVoucher(
      {
        companyId,
        voucherType: "Journal",
        voucherNo: vNo,
        fyId,
        date: dateStr,
        narration: `COGS for Sale ${row.invoiceno || row.entryno || `#${outwardId}`}`,
        sourceTable: "dai_outward_cogs",
        sourceId: outwardId,
        isReversal: false,
        createdBy: userId,
      },
      qFn
    );
    await voucherRepo.insertVoucherEntries(
      vId,
      companyId,
      [
        { ledgerId: cogsLedger.id, debit: cogsAmt, credit: 0 },
        { ledgerId: stkLedger.id, debit: 0, credit: cogsAmt },
      ],
      qFn
    );
    await writePostingLog(
      { companyId, sourceTable: "dai_outward_cogs", sourceId: outwardId, eventType: "outward_cogs", status: "POSTED", voucherId: vId },
      qFn
    );
    await qFn("RELEASE SAVEPOINT sp_acc_cogs");
    return { posted: true, voucherId: vId, voucherNo: vNo };
  } catch (err) {
    try {
      await qFn("ROLLBACK TO SAVEPOINT sp_acc_cogs");
      await qFn("RELEASE SAVEPOINT sp_acc_cogs");
    } catch (_) {
      /* deadlock/lock-wait aborts entire tx */
    }
    await writePostingLog(
      { companyId, sourceTable: "dai_outward_cogs", sourceId: outwardId, eventType: "outward_cogs", status: "FAILED", reason: err?.message || "COGS posting error" },
      qFn
    );
    return { failed: true, error: err?.message };
  }
}

async function postOutwardReturn(qFn, { outwardId, returnedProductIds = [], returnAmount = null, returnDate = null, companyId, userId = null }) {
  return runWithSavepoint(qFn, companyId, "dai_outward_return", outwardId, "outward_sale_return", async () => {
    const rows = await qFn(`SELECT * FROM dai_outward WHERE id = ? AND company = ? LIMIT 1`, [outwardId, companyId]);
    const row = rows?.[0];
    if (!row || Number(row.deleted) === 1) return { skipped: true };

    const oType = String(row.type || "").trim().toLowerCase();
    if (oType === "export") {
      await writePostingLog({ companyId, sourceTable: "dai_outward_return", sourceId: outwardId, eventType: "outward_export_return", status: "SKIPPED", reason: "multi-currency, later" }, qFn);
      return { skipped: true };
    }
    if (oType !== "sale") {
      return { skipped: true };
    }

    const origRows = await qFn(
      `SELECT id, fy_id, voucher_no FROM acc_voucher WHERE company = ? AND source_table = 'dai_outward' AND source_id = ? AND status = 'POSTED' AND is_reversal = 0 AND is_deleted = 0 LIMIT 1`,
      [companyId, outwardId]
    );
    if (!origRows.length) {
      await writePostingLog({ companyId, sourceTable: "dai_outward_return", sourceId: outwardId, eventType: "outward_sale_return", status: "SKIPPED", reason: "original voucher not posted" }, qFn);
      return { skipped: true };
    }
    const origSale = origRows[0];
    const origEntries = await voucherRepo.getVoucherEntries(origSale.id, companyId, qFn);
    const partyEntry = origEntries.find((e) => Number(e.debit) > 0);
    const salesEntry = origEntries.find((e) => Number(e.credit) > 0);
    if (!partyEntry || !salesEntry) return { skipped: true };
    const origSaleCents = toCents(partyEntry.debit);

    const retDate = returnDate ? toYmd(returnDate) : toYmd(new Date());
    const lockOut = await periodLockService.getPeriodLock(companyId, qFn);
    if (lockOut.lock_upto_date && retDate <= lockOut.lock_upto_date) {
      await writePostingLog({ companyId, sourceTable: "dai_outward_return", sourceId: outwardId, eventType: "outward_sale_return", status: "SKIPPED", reason: `period locked up to ${lockOut.lock_upto_date}` }, qFn);
      return { skipped: true };
    }
    const fyId = (await resolveFyForDate(retDate, qFn)) || origSale.fy_id;

    let retAmtCents = returnAmount != null ? toCents(returnAmount) : 0n;
    if (retAmtCents <= 0n && returnedProductIds.length) {
      const amtRows = await qFn(
        `SELECT SUM(COALESCE(oi.amount, p.sell_amount, p.amount, 0)) AS tot
         FROM dai_product p
         LEFT JOIN dai_outward_item oi ON oi.outward_id = ? AND oi.product_id = p.id
         WHERE p.id IN (?)`,
        [outwardId, returnedProductIds]
      );
      retAmtCents = toCents(amtRows[0]?.tot || 0);
    }
    if (retAmtCents <= 0n) {
      await writePostingLog({ companyId, sourceTable: "dai_outward_return", sourceId: outwardId, eventType: "outward_sale_return", status: "SKIPPED", reason: "zero return amount" }, qFn);
      return { skipped: true };
    }

    const earlierRows = await qFn(
      `SELECT COALESCE(SUM(ve.debit), 0) AS prev_ret
       FROM acc_voucher v
       INNER JOIN acc_voucher_entry ve ON ve.voucher_id = v.id AND ve.is_deleted = 0
       WHERE v.company = ? AND v.voucher_type = 'Credit Note' AND v.reference_voucher_id = ?
         AND v.status = 'POSTED' AND v.is_reversal = 0 AND v.is_deleted = 0`,
      [companyId, origSale.id]
    );
    const earlierCents = toCents(earlierRows[0]?.prev_ret || 0);
    if (earlierCents + retAmtCents > origSaleCents) {
      await writePostingLog({ companyId, sourceTable: "dai_outward_return", sourceId: outwardId, eventType: "outward_sale_return", status: "SKIPPED", reason: "return amount exceeds original sale" }, qFn);
      return { skipped: true, reason: "return exceeds original" };
    }

    const retAmt = centsToNumber(retAmtCents);
    const cnNo = await voucherRepo.allocateVoucherNo(companyId, "Credit Note", fyId, qFn);
    const cnId = await voucherRepo.insertVoucher(
      {
        companyId,
        voucherType: "Credit Note",
        voucherNo: cnNo,
        fyId,
        date: retDate,
        narration: `Sale Return against ${origSale.voucher_no}`,
        referenceVoucherId: origSale.id,
        sourceTable: "dai_outward_return",
        sourceId: null,
        isReversal: false,
        createdBy: userId,
      },
      qFn
    );
    await voucherRepo.insertVoucherEntries(
      cnId,
      companyId,
      [
        { ledgerId: salesEntry.ledger_id, debit: retAmt, credit: 0 },
        { ledgerId: partyEntry.ledger_id, debit: 0, credit: retAmt },
      ],
      qFn
    );
    await writePostingLog({ companyId, sourceTable: "dai_outward_return", sourceId: outwardId, eventType: "outward_sale_return", status: "POSTED", voucherId: cnId }, qFn);

    // Reverse COGS if original COGS voucher exists
    const origCogsRows = await qFn(
      `SELECT id, voucher_no FROM acc_voucher WHERE company = ? AND source_table = 'dai_outward_cogs' AND source_id = ? AND status = 'POSTED' AND is_reversal = 0 AND is_deleted = 0 LIMIT 1`,
      [companyId, outwardId]
    );
    if (origCogsRows.length) {
      const origCogs = origCogsRows[0];
      const cogsEntries = await voucherRepo.getVoucherEntries(origCogs.id, companyId, qFn);
      const cogsDr = cogsEntries.find((e) => Number(e.debit) > 0);
      const stkCr = cogsEntries.find((e) => Number(e.credit) > 0);
      if (cogsDr && stkCr) {
        const origCogsCents = toCents(cogsDr.debit);
        const prevCogsRetRows = await qFn(
          `SELECT COALESCE(SUM(ve.debit), 0) AS prev_cogs
           FROM acc_voucher v
           INNER JOIN acc_voucher_entry ve ON ve.voucher_id = v.id AND ve.is_deleted = 0
           WHERE v.company = ? AND v.source_table = 'dai_outward_cogs_return' AND v.reference_voucher_id = ?
             AND v.status = 'POSTED' AND v.is_reversal = 0 AND v.is_deleted = 0`,
          [companyId, origCogs.id]
        );
        const prevCogsCents = toCents(prevCogsRetRows[0]?.prev_cogs || 0);
        let retCogsCents = 0n;
        if (returnedProductIds.length) {
          const itemCostRows = await qFn(
            `SELECT COALESCE(oi.carat, p.polish_carat, 0) AS carat,
                    COALESCE(NULLIF(p.cost, 0), NULLIF(p.purchase_price, 0), 0) AS unit_cost
             FROM dai_product p
             LEFT JOIN dai_outward_item oi ON oi.outward_id = ? AND oi.product_id = p.id
             WHERE p.id IN (?)`,
            [outwardId, returnedProductIds]
          );
          for (const it of itemCostRows) {
            const ctScaled = BigInt(Math.round(Number(it.carat || 0) * 1000));
            const costScaled = BigInt(Math.round(Number(it.unit_cost || 0) * 100));
            retCogsCents = addCents(retCogsCents, (ctScaled * costScaled + 500n) / 1000n);
          }
        }
        if (retCogsCents <= 0n && origSaleCents > 0n) {
          retCogsCents = (origCogsCents * retAmtCents) / origSaleCents;
        }
        if (retCogsCents > origCogsCents - prevCogsCents) {
          retCogsCents = origCogsCents - prevCogsCents;
        }
        if (retCogsCents > 0n) {
          const cogsRetAmt = centsToNumber(retCogsCents);
          const jvNo = await voucherRepo.allocateVoucherNo(companyId, "Journal", fyId, qFn);
          const jvId = await voucherRepo.insertVoucher(
            {
              companyId,
              voucherType: "Journal",
              voucherNo: jvNo,
              fyId,
              date: retDate,
              narration: `COGS Reversal for Sale Return against ${origCogs.voucher_no}`,
              referenceVoucherId: origCogs.id,
              sourceTable: "dai_outward_cogs_return",
              sourceId: null,
              isReversal: false,
              createdBy: userId,
            },
            qFn
          );
          await voucherRepo.insertVoucherEntries(
            jvId,
            companyId,
            [
              { ledgerId: stkCr.ledger_id, debit: cogsRetAmt, credit: 0 },
              { ledgerId: cogsDr.ledger_id, debit: 0, credit: cogsRetAmt },
            ],
            qFn
          );
          await writePostingLog({ companyId, sourceTable: "dai_outward_cogs_return", sourceId: outwardId, eventType: "outward_cogs_return", status: "POSTED", voucherId: jvId }, qFn);
        }
      }
    }

    return { posted: true, voucherId: cnId, voucherNo: cnNo };
  });
}

async function postInwardReturn(qFn, { inwardId, returnedProductIds = [], returnAmount = null, returnDate = null, companyId, userId = null }) {
  return runWithSavepoint(qFn, companyId, "dai_inward_return", inwardId, "inward_purchase_return", async () => {
    const rows = await qFn(`SELECT * FROM dai_inward WHERE id = ? AND company = ? LIMIT 1`, [inwardId, companyId]);
    const row = rows?.[0];
    if (!row || Number(row.deleted) === 1) return { skipped: true };

    const iType = String(row.inward_type || "").trim().toLowerCase();
    if (iType === "import") {
      await writePostingLog({ companyId, sourceTable: "dai_inward_return", sourceId: inwardId, eventType: "inward_import_return", status: "SKIPPED", reason: "multi-currency, later" }, qFn);
      return { skipped: true };
    }
    if (iType !== "purchase") {
      return { skipped: true };
    }

    const origRows = await qFn(
      `SELECT id, fy_id, voucher_no FROM acc_voucher WHERE company = ? AND source_table = 'dai_inward' AND source_id = ? AND status = 'POSTED' AND is_reversal = 0 AND is_deleted = 0 LIMIT 1`,
      [companyId, inwardId]
    );
    if (!origRows.length) {
      await writePostingLog({ companyId, sourceTable: "dai_inward_return", sourceId: inwardId, eventType: "inward_purchase_return", status: "SKIPPED", reason: "original voucher not posted" }, qFn);
      return { skipped: true };
    }
    const origPur = origRows[0];
    const origEntries = await voucherRepo.getVoucherEntries(origPur.id, companyId, qFn);
    const purDebitEntry = origEntries.find((e) => Number(e.debit) > 0);
    const partyEntry = origEntries.find((e) => Number(e.credit) > 0);
    if (!purDebitEntry || !partyEntry) return { skipped: true };
    const origPurCents = toCents(purDebitEntry.debit);

    const retDate = returnDate ? toYmd(returnDate) : toYmd(new Date());
    const lockIn = await periodLockService.getPeriodLock(companyId, qFn);
    if (lockIn.lock_upto_date && retDate <= lockIn.lock_upto_date) {
      await writePostingLog({ companyId, sourceTable: "dai_inward_return", sourceId: inwardId, eventType: "inward_purchase_return", status: "SKIPPED", reason: `period locked up to ${lockIn.lock_upto_date}` }, qFn);
      return { skipped: true };
    }
    const fyId = (await resolveFyForDate(retDate, qFn)) || origPur.fy_id;

    let retAmtCents = returnAmount != null ? toCents(returnAmount) : 0n;
    if (retAmtCents <= 0n && returnedProductIds.length) {
      const amtRows = await qFn(`SELECT SUM(COALESCE(purchase_amount, amount, 0)) AS tot FROM dai_product WHERE id IN (?)`, [returnedProductIds]);
      retAmtCents = toCents(amtRows[0]?.tot || 0);
    }
    if (retAmtCents <= 0n) {
      await writePostingLog({ companyId, sourceTable: "dai_inward_return", sourceId: inwardId, eventType: "inward_purchase_return", status: "SKIPPED", reason: "zero return amount" }, qFn);
      return { skipped: true };
    }

    const earlierRows = await qFn(
      `SELECT COALESCE(SUM(ve.debit), 0) AS prev_ret
       FROM acc_voucher v
       INNER JOIN acc_voucher_entry ve ON ve.voucher_id = v.id AND ve.is_deleted = 0
       WHERE v.company = ? AND v.voucher_type = 'Debit Note' AND v.reference_voucher_id = ?
         AND v.status = 'POSTED' AND v.is_reversal = 0 AND v.is_deleted = 0`,
      [companyId, origPur.id]
    );
    const earlierCents = toCents(earlierRows[0]?.prev_ret || 0);
    if (earlierCents + retAmtCents > origPurCents) {
      await writePostingLog({ companyId, sourceTable: "dai_inward_return", sourceId: inwardId, eventType: "inward_purchase_return", status: "SKIPPED", reason: "return amount exceeds original purchase" }, qFn);
      return { skipped: true, reason: "return exceeds original" };
    }

    const retAmt = centsToNumber(retAmtCents);
    const dbnNo = await voucherRepo.allocateVoucherNo(companyId, "Debit Note", fyId, qFn);
    const dbnId = await voucherRepo.insertVoucher(
      {
        companyId,
        voucherType: "Debit Note",
        voucherNo: dbnNo,
        fyId,
        date: retDate,
        narration: `Purchase Return against ${origPur.voucher_no}`,
        referenceVoucherId: origPur.id,
        sourceTable: "dai_inward_return",
        sourceId: null,
        isReversal: false,
        createdBy: userId,
      },
      qFn
    );
    await voucherRepo.insertVoucherEntries(
      dbnId,
      companyId,
      [
        { ledgerId: partyEntry.ledger_id, debit: retAmt, credit: 0 },
        { ledgerId: purDebitEntry.ledger_id, debit: 0, credit: retAmt },
      ],
      qFn
    );
    await writePostingLog({ companyId, sourceTable: "dai_inward_return", sourceId: inwardId, eventType: "inward_purchase_return", status: "POSTED", voucherId: dbnId }, qFn);
    return { posted: true, voucherId: dbnId, voucherNo: dbnNo };
  });
}

async function reverseStockPosting(qFn, { sourceTable, sourceId, companyId, userId = null }) {
  return runWithSavepoint(qFn, companyId, sourceTable, sourceId, `${sourceTable}_reverse`, async () => {
    const revId = await reverseActiveSourceVoucher(qFn, companyId, sourceTable, sourceId, userId);
    if (revId) {
      await writePostingLog({ companyId, sourceTable, sourceId, eventType: `${sourceTable}_reverse`, status: "POSTED", reason: "reversed on cancel/delete", voucherId: revId }, qFn);
    }
    let revCogsId = null;
    if (sourceTable === "dai_outward") {
      revCogsId = await reverseActiveSourceVoucher(qFn, companyId, "dai_outward_cogs", sourceId, userId);
      if (revCogsId) {
        await writePostingLog({ companyId, sourceTable: "dai_outward_cogs", sourceId, eventType: "dai_outward_cogs_reverse", status: "POSTED", reason: "reversed on cancel/delete", voucherId: revCogsId }, qFn);
      }
    }
    return { reversed: Boolean(revId || revCogsId), voucherId: revId, cogsVoucherId: revCogsId };
  });
}

async function getPostingSettings(companyId) {
  const [enabled, cogsEnabled, perpetualEnabled] = await Promise.all([
    isPostingEnabled(companyId),
    isCogsEnabled(companyId),
    isPerpetualEnabled(companyId),
  ]);
  return {
    company_id: Number(companyId),
    accounting_posting_enabled: enabled,
    accounting_cogs_enabled: cogsEnabled,
    accounting_perpetual_enabled: perpetualEnabled,
  };
}

async function setPostingSettings(companyId, enabled, userId, cogsEnabled = undefined, perpetualEnabled = undefined) {
  const cur = await getPostingSettings(companyId);
  const nextPosting = enabled !== undefined ? Boolean(enabled) : cur.accounting_posting_enabled;
  const nextCogs = cogsEnabled !== undefined ? Boolean(cogsEnabled) : cur.accounting_cogs_enabled;
  const nextPerp = perpetualEnabled !== undefined ? Boolean(perpetualEnabled) : cur.accounting_perpetual_enabled;

  if (nextCogs && !nextPerp) {
    if (cur.accounting_perpetual_enabled && !nextPerp) {
      throw Object.assign(new Error("Cannot disable Perpetual Inventory while Auto COGS is ON. Disable Auto COGS first."), { statusCode: 400 });
    }
    throw Object.assign(new Error("Cannot enable Auto COGS while Perpetual Inventory is OFF. Enable Perpetual Inventory first."), { statusCode: 400 });
  }

  await queryAsync(
    `INSERT INTO acc_company_settings (company_id, accounting_posting_enabled, accounting_cogs_enabled, accounting_perpetual_enabled, updated_by)
     VALUES (?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE
       accounting_posting_enabled = VALUES(accounting_posting_enabled),
       accounting_cogs_enabled = VALUES(accounting_cogs_enabled),
       accounting_perpetual_enabled = VALUES(accounting_perpetual_enabled),
       updated_by = VALUES(updated_by)`,
    [Number(companyId), nextPosting ? 1 : 0, nextCogs ? 1 : 0, nextPerp ? 1 : 0, userId || null]
  );
  return getPostingSettings(companyId);
}

async function getPostingLogs(companyId, { status = null, reason = null } = {}) {
  const params = [Number(companyId)];
  let where = "company = ?";
  if (status) {
    where += " AND status = ?";
    params.push(String(status).trim().toUpperCase());
  }
  if (reason) {
    where += " AND reason LIKE ?";
    params.push(`%${String(reason).trim()}%`);
  }
  return queryAsync(
    `SELECT id, company, source_table, source_id, event_type, status, reason, voucher_id, created_at
     FROM acc_posting_log
     WHERE ${where}
     ORDER BY id DESC
     LIMIT 200`,
    params
  );
}

module.exports = {
  isPostingEnabled,
  isCogsEnabled,
  isPerpetualEnabled,
  postInward,
  postOutward,
  postInwardReturn,
  postOutwardReturn,
  reverseStockPosting,
  getPostingSettings,
  setPostingSettings,
  getPostingLogs,
};
