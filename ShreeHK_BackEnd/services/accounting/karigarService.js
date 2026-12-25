const helper = require("../../helper.js");
const connection = require("../../connection.js");
const voucherService = require("./voucherService.js");
const { toCents, addCents, subCents, centsToNumber } = require("../../utils/moneyMath.js");

const queryAsync = (sql, params = []) =>
  new Promise((resolve, reject) => connection.query(sql, params, (err, rows) => (err ? reject(err) : resolve(rows))));

async function isKarigarPostingEnabled(companyId) {
  const rows = await queryAsync(
    `SELECT karigar_posting_enabled, accounting_posting_enabled, accounting_perpetual_enabled
     FROM acc_company_settings WHERE company_id = ? LIMIT 1`,
    [Number(companyId)]
  );
  if (!rows.length) return false;
  return Boolean(Number(rows[0].karigar_posting_enabled)) &&
    Boolean(Number(rows[0].accounting_posting_enabled)) &&
    Boolean(Number(rows[0].accounting_perpetual_enabled));
}

async function ensureKarigarSystemLedgers(companyId, qFn = queryAsync) {
  const groups = await qFn(`SELECT id, name FROM acc_group WHERE company = ? AND is_deleted = 0`, [Number(companyId)]);
  const gMap = new Map(groups.map((g) => [String(g.name || "").trim().toLowerCase(), g.id]));
  const stockGrp = gMap.get("stock-in-hand") || gMap.get("current assets") || groups[0]?.id;

  const ensureOne = async (name, grpId) => {
    const existing = await qFn(
      `SELECT id FROM acc_ledgers WHERE company_id = ? AND name = ? AND is_deleted = 0 LIMIT 1`,
      [Number(companyId), name]
    );
    if (existing.length) return existing[0].id;
    const ins = await qFn(
      `INSERT INTO acc_ledgers (company_id, name, group_id, is_system) VALUES (?, ?, ?, 1)`,
      [Number(companyId), name, grpId]
    );
    return ins.insertId;
  };

  const stockLedgerId = await ensureOne("Stock-in-hand", stockGrp);
  const wipLedgerId = await ensureOne("Work-in-Progress (WIP)", stockGrp);
  return { stockLedgerId, wipLedgerId };
}

async function issueJob(companyId, { karigar_ledger_id, issue_date, issued_product_id = null, issued_carat, issued_cost = 0, fy_id = 0 }, userId = null) {
  const ct = Number(issued_carat || 0);
  const costCents = toCents(issued_cost || 0);
  if (ct <= 0) throw Object.assign(new Error("issued_carat must be > 0"), { statusCode: 400 });
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(issue_date || ""))) throw Object.assign(new Error("Valid issue_date (YYYY-MM-DD) required"), { statusCode: 400 });

  const lRows = await queryAsync(
    `SELECT l.id, g.name AS group_name FROM acc_ledgers l INNER JOIN acc_group g ON g.id = l.group_id
     WHERE l.id = ? AND l.company_id = ? AND l.is_deleted = 0 LIMIT 1`,
    [Number(karigar_ledger_id), Number(companyId)]
  );
  if (!lRows.length) throw Object.assign(new Error("Karigar ledger not found"), { statusCode: 404 });
  if (String(lRows[0].group_name || "").trim().toLowerCase() !== "sundry creditors") {
    throw Object.assign(new Error("Karigar ledger must belong to Sundry Creditors"), { statusCode: 400 });
  }

  const postOn = await isKarigarPostingEnabled(companyId);
  const jobNo = `JOB-${Date.now().toString().slice(-6)}`;

  const ins = await queryAsync(
    `INSERT INTO acc_karigar_job (company, job_no, karigar_ledger_id, issue_date, issued_product_id, issued_carat, issued_cost, status, created_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'ISSUED', ?)`,
    [Number(companyId), jobNo, Number(karigar_ledger_id), issue_date, issued_product_id ? Number(issued_product_id) : null, ct.toFixed(3), centsToNumber(costCents), userId || null]
  );
  const jobId = ins.insertId;

  let issueVoucherId = null;
  if (postOn && costCents > 0n && Number(fy_id) > 0) {
    const { stockLedgerId, wipLedgerId } = await ensureKarigarSystemLedgers(companyId);
    const amt = centsToNumber(costCents);
    const v = await voucherService.createVoucher({
      voucherType: "Journal",
      date: issue_date,
      narration: `Karigar Issue ${jobNo}`,
      entries: [
        { ledgerId: wipLedgerId, debit: amt, credit: 0 },
        { ledgerId: stockLedgerId, debit: 0, credit: amt },
      ],
      skipApproval: true,
    }, Number(companyId), Number(fy_id), userId);
    issueVoucherId = v.id;
    await queryAsync(`UPDATE acc_karigar_job SET issue_voucher_id = ? WHERE id = ?`, [issueVoucherId, jobId]);
  }

  return { id: jobId, job_no: jobNo, issue_voucher_id: issueVoucherId, status: "ISSUED" };
}

async function receiveJob(companyId, jobId, { receive_date, received_carat, labour_amount = 0, received_product_id = null, fy_id = 0 }, userId = null) {
  const recCt = Number(received_carat || 0);
  const labCents = toCents(labour_amount || 0);
  if (recCt <= 0) throw Object.assign(new Error("received_carat must be > 0"), { statusCode: 400 });
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(receive_date || ""))) throw Object.assign(new Error("Valid receive_date (YYYY-MM-DD) required"), { statusCode: 400 });

  const jobs = await queryAsync(
    `SELECT * FROM acc_karigar_job WHERE id = ? AND company = ? AND is_deleted = 0 LIMIT 1`,
    [Number(jobId), Number(companyId)]
  );
  if (!jobs.length) throw Object.assign(new Error("Job not found"), { statusCode: 404 });
  const job = jobs[0];
  if (job.status === "CANCELLED" || job.status === "CLOSED") {
    throw Object.assign(new Error(`Cannot receive on ${job.status} job`), { statusCode: 400 });
  }

  const alreadyRec = Number(job.received_carat || 0);
  const issuedCt = Number(job.issued_carat || 0);
  const remainingCt = Number((issuedCt - alreadyRec).toFixed(3));
  if (recCt > remainingCt + 0.0001) {
    throw Object.assign(new Error(`received_carat (${recCt}) exceeds remaining issued carat (${remainingCt})`), { statusCode: 400 });
  }

  const newRecTotal = Number((alreadyRec + recCt).toFixed(3));
  const weightLoss = Math.max(0, Number((issuedCt - newRecTotal).toFixed(3)));
  const nextStatus = "CLOSED";

  const postOn = await isKarigarPostingEnabled(companyId);
  const wipCostCents = toCents(job.issued_cost || 0);
  let voucherId = null;

  if (postOn && (wipCostCents > 0n || labCents > 0n) && Number(fy_id) > 0) {
    const { stockLedgerId, wipLedgerId } = await ensureKarigarSystemLedgers(companyId);
    const totalStockDr = addCents(wipCostCents, labCents);
    const entries = [{ ledgerId: stockLedgerId, debit: centsToNumber(totalStockDr), credit: 0 }];
    if (wipCostCents > 0n) entries.push({ ledgerId: wipLedgerId, debit: 0, credit: centsToNumber(wipCostCents) });
    if (labCents > 0n) entries.push({ ledgerId: job.karigar_ledger_id, debit: 0, credit: centsToNumber(labCents) });

    const v = await voucherService.createVoucher({
      voucherType: "Journal",
      date: receive_date,
      narration: `Karigar Receive ${job.job_no} (Loss ${weightLoss} ct)`,
      entries,
      skipApproval: true,
    }, Number(companyId), Number(fy_id), userId);
    voucherId = v.id;
  }

  const prodId = received_product_id ? Number(received_product_id) : null;
  let caratMismatchWarning = null;
  if (prodId) {
    const pRows = await queryAsync(
      `SELECT id, diamond_no, COALESCE(polish_carat, onhand_carat, purchase_carat, rought_carat, 0) AS carat
       FROM dai_product WHERE id = ? AND company = ? AND (deleted = 0 OR deleted IS NULL) LIMIT 1`,
      [prodId, Number(companyId)]
    );
    if (!pRows.length) throw Object.assign(new Error("Linked polished product not found in this company"), { statusCode: 400 });
    const dupRows = await queryAsync(
      `SELECT id FROM acc_karigar_receive WHERE company = ? AND received_product_id = ? AND is_deleted = 0 LIMIT 1`,
      [Number(companyId), prodId]
    );
    if (dupRows.length) throw Object.assign(new Error("Packet is already linked to another Karigar receive"), { statusCode: 409 });
    const pktCt = Number(pRows[0].carat || 0);
    if (pktCt > 0 && Math.abs(recCt - pktCt) > 0.001) {
      caratMismatchWarning = `Carat mismatch: received ${recCt.toFixed(3)} ct vs packet ${pRows[0].diamond_no || prodId} (${pktCt.toFixed(3)} ct)`;
    }
  }

  await queryAsync(
    `INSERT INTO acc_karigar_receive (company, job_id, receive_date, received_carat, weight_loss_carat, labour_amount, voucher_id, received_product_id, created_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [Number(companyId), Number(jobId), receive_date, recCt.toFixed(3), weightLoss.toFixed(3), centsToNumber(labCents), voucherId, prodId, userId || null]
  );

  await queryAsync(
    `UPDATE acc_karigar_job SET received_carat = ?, weight_loss_carat = ?, labour_amount = ?, status = ?, receive_voucher_id = COALESCE(?, receive_voucher_id)
     WHERE id = ? AND company = ?`,
    [newRecTotal.toFixed(3), weightLoss.toFixed(3), centsToNumber(addCents(toCents(job.labour_amount || 0), labCents)), nextStatus, voucherId, Number(jobId), Number(companyId)]
  );

  return {
    job_id: Number(jobId),
    status: nextStatus,
    weight_loss_carat: weightLoss,
    voucher_id: voucherId,
    received_product_id: prodId,
    ...(caratMismatchWarning ? { carat_mismatch_warning: caratMismatchWarning } : {}),
  };
}

async function cancelJob(companyId, jobId, userId = null) {
  const jobs = await queryAsync(
    `SELECT * FROM acc_karigar_job WHERE id = ? AND company = ? AND is_deleted = 0 LIMIT 1`,
    [Number(jobId), Number(companyId)]
  );
  if (!jobs.length) throw Object.assign(new Error("Job not found"), { statusCode: 404 });
  const job = jobs[0];
  if (job.status === "CANCELLED") throw Object.assign(new Error("Job already cancelled"), { statusCode: 400 });

  if (job.receive_voucher_id) {
    await voucherService.reverseVoucher(job.receive_voucher_id, Number(companyId), userId).catch(() => {});
  }
  if (job.issue_voucher_id) {
    await voucherService.reverseVoucher(job.issue_voucher_id, Number(companyId), userId).catch(() => {});
  }
  await queryAsync(`UPDATE acc_karigar_job SET status = 'CANCELLED' WHERE id = ? AND company = ?`, [Number(jobId), Number(companyId)]);
  return { job_id: Number(jobId), status: "CANCELLED" };
}

async function listJobs(companyId) {
  return queryAsync(
    `SELECT j.*, l.name AS karigar_name,
            (SELECT COUNT(*) FROM acc_karigar_receive r WHERE r.job_id = j.id AND r.company = j.company AND r.is_deleted = 0 AND r.received_product_id IS NULL) AS unlinked_receives
     FROM acc_karigar_job j
     LEFT JOIN acc_ledgers l ON l.id = j.karigar_ledger_id
     WHERE j.company = ? AND j.is_deleted = 0
     ORDER BY j.id DESC
     LIMIT 200`,
    [Number(companyId)]
  );
}

async function searchPackets(companyId, qStr = "") {
  const s = String(qStr || "").trim();
  const like = `%${s}%`;
  return queryAsync(
    `SELECT id, diamond_no, sku,
            COALESCE(polish_carat, onhand_carat, purchase_carat, rought_carat, 0) AS carat
     FROM dai_product
     WHERE company = ? AND (deleted = 0 OR deleted IS NULL)
       AND id NOT IN (SELECT received_product_id FROM acc_karigar_receive WHERE company = ? AND received_product_id IS NOT NULL AND is_deleted = 0)
       AND (? = '' OR diamond_no LIKE ? OR sku LIKE ?)
     ORDER BY id DESC
     LIMIT 50`,
    [Number(companyId), Number(companyId), s, like, like]
  );
}

async function listUnlinkedReceives(companyId) {
  return queryAsync(
    `SELECT r.id, r.job_id, j.job_no, l.name AS karigar_name,
            DATE_FORMAT(r.receive_date, '%Y-%m-%d') AS receive_date,
            r.received_carat, r.labour_amount
     FROM acc_karigar_receive r
     INNER JOIN acc_karigar_job j ON j.id = r.job_id AND j.company = r.company
     LEFT JOIN acc_ledgers l ON l.id = j.karigar_ledger_id
     WHERE r.company = ? AND r.is_deleted = 0 AND r.received_product_id IS NULL
     ORDER BY r.id DESC
     LIMIT 100`,
    [Number(companyId)]
  );
}

module.exports = {
  isKarigarPostingEnabled,
  issueJob,
  receiveJob,
  cancelJob,
  listJobs,
  searchPackets,
  listUnlinkedReceives,
};
