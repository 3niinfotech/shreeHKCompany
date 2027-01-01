const connection = require("../../connection.js");
const helper = require("../../helper.js");
const holdRepository = require("./holdRepository.js");
const { logAuditInTx, logAudit } = require("../../services/auditIntegration.js");
const { diffFields } = require("../../services/auditService.js");
const { buildFullProductAuditSnapshot } = require("../../services/auditProductSnapshot.js");
const stockMovement = require("../../services/stockMovementService.js");
const stockPostingService = require("../../services/accounting/stockPostingService.js");
const { getBranchCompanyIds } = require("../../tenantHelper.js");
const { getAuditFlag, computeExpectedInvoiceTotal } = require("../../services/auditFlagService.js");
const { scheduleImmediateProductSync } = require("../../services/rapnet/rapnetStockSyncService.js");
const { DEFAULT_COMPANY_ID, DEFAULT_USER_ID } = helper;

function normalizeCompanyIds(companyIdOrIds) {
  const raw = Array.isArray(companyIdOrIds) ? companyIdOrIds : [companyIdOrIds];
  const ids = [...new Set(raw.map((c) => Number(c)).filter((c) => c > 0))];
  return ids.length ? ids : [DEFAULT_COMPANY_ID];
}

async function resolveLookupCompanyIds(sessionOrOperatingCompanyId) {
  const base = Number(sessionOrOperatingCompanyId) || DEFAULT_COMPANY_ID;
  const branchIds = await getBranchCompanyIds(base);
  return normalizeCompanyIds(branchIds.length ? branchIds : [base]);
}

const TABLE_OUTWARD = "dai_outward";
const TABLE_PRODUCT = "dai_product";
const TABLE_PRODUCT_VALUE = "dai_product_value";

/** dai_outward columns from shreehkweb_snj2024.sql — no vat_percent / vat_amount. */
function formatDateOnly(value) {
  if (!value) return null;
  const s = String(value);
  return /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : s;
}

function resolveInvoiceFrom(value) {
  if (value === undefined || value === null || value === "" || value === "Invoice From") {
    return 0;
  }
  if (value === "Invoice To") return 1;
  const n = parseInt(value, 10);
  return Number.isNaN(n) ? 0 : n;
}

function toNum(val, def = 0) {
  if (val == null || val === "" || val === "NaN") return def;
  const n = Number(val);
  return Number.isFinite(n) ? n : def;
}

/** Extract numeric sequence from "1", "MEMO-00001", "Outward-12", etc. */
function extractSeqNumber(value) {
  const digits = String(value ?? "").replace(/\D/g, "");
  const n = parseInt(digits, 10);
  return Number.isNaN(n) || n <= 0 ? 1 : n;
}

/**
 * Invoice display: memo/consign/sale/export → INV-1; lab → LAB-1
 * Supports company-specific custom prefixes (e.g. HK-INV-1, HK-MEMO-1)
 * Counter in dai_incrementid.invoice stays numeric.
 */
function formatOutwardInvoiceNo(type, seq, customPrefix = null) {
  const n = extractSeqNumber(seq);
  const t = String(type || "").toLowerCase();
  if (customPrefix && typeof customPrefix === "string" && customPrefix.trim()) {
    const p = customPrefix.trim();
    return p.endsWith("-") ? `${p}${n}` : `${p}-${n}`;
  }
  if (t === "lab") return `LAB-${n}`;
  return `INV-${n}`;
}

/** Entry No display/storage: memo-1, sale-1, lab-1, consign-1, export-1 */
function formatOutwardEntryNo(type, seq) {
  const n = extractSeqNumber(seq);
  const t = String(type || "").toLowerCase();
  let prefix = "sale";
  if (t === "memo") prefix = "memo";
  else if (t === "consign") prefix = "consign";
  else if (t === "lab") prefix = "lab";
  else if (t === "export") prefix = "export";
  return `${prefix}-${n}`;
}

function nextSeqNumber(value) {
  return String(extractSeqNumber(value) + 1);
}

function invoiceTypeGroup(type) {
  const t = String(type || "").toLowerCase();
  if (t === "lab") return ["lab"];
  if (t === "memo" || t === "consign") return ["memo", "consign"];
  return ["sale", "export"];
}

/**
 * Next entryno + invoice for a company.
 * Entry series is per-type (memo-1, sale-1).
 * Invoice INV-n is per group (memo|consign vs sale|export) so each list can start at INV-1.
 */
async function allocateOutwardNumbers(q, companyId, type) {
  const cid = Number(companyId) || DEFAULT_COMPANY_ID;
  const tLower = String(type || "memo").toLowerCase();
  const invGroup = invoiceTypeGroup(tLower);

  let seqRows = await q(
    "SELECT outward, invoice FROM dai_incrementid WHERE company = ? FOR UPDATE",
    [cid]
  );
  if (!seqRows.length) {
    try {
      await q(
        "INSERT INTO dai_incrementid (company, outward, invoice, reference) VALUES (?, '1', '1', '1')",
        [cid]
      );
    } catch (e) {
      if (e?.code !== "ER_DUP_ENTRY") {
        console.error("allocateOutwardNumbers seed:", e?.message || e);
      }
    }
    seqRows = await q(
      "SELECT outward, invoice FROM dai_incrementid WHERE company = ? FOR UPDATE",
      [cid]
    );
  }

  const existing = await q(
    "SELECT entryno, invoiceno, type FROM dai_outward WHERE company = ? OR company = ?",
    [cid, String(cid)]
  );
  let maxEntry = 0;
  let maxInvoice = 0;
  let maxEntryAll = 0;
  let maxInvoiceAll = 0;
  for (const r of existing || []) {
    const rt = String(r.type || "").toLowerCase();
    const e = extractSeqNumber(r.entryno);
    const i = extractSeqNumber(r.invoiceno);
    if (e > maxEntryAll) maxEntryAll = e;
    if (i > maxInvoiceAll) maxInvoiceAll = i;
    if (rt === tLower && e > maxEntry) maxEntry = e;
    if (invGroup.includes(rt) && i > maxInvoice) maxInvoice = i;
  }

  const entryno = maxEntry + 1;
  const invoiceSeq = maxInvoice + 1;

  let compRows = [];
  try {
    compRows = await q(
      "SELECT invoice_prefix, memo_prefix, consign_prefix, purchase_prefix, lab_prefix FROM company WHERE id = ? LIMIT 1",
      [cid]
    );
  } catch (_) {
    /* fallback to default */
  }
  const compPrefix = compRows?.[0] || {};
  let customPrefix = compPrefix.invoice_prefix || "INV-";
  if (tLower === "lab") {
    customPrefix = compPrefix.lab_prefix || "LAB-";
  } else if (tLower === "consign") {
    customPrefix = compPrefix.consign_prefix || compPrefix.memo_prefix || "CONSIGN-";
  } else if (tLower === "memo") {
    customPrefix = compPrefix.memo_prefix || compPrefix.invoice_prefix || "MEMO-";
  }

  return {
    entryno: formatOutwardEntryNo(type, entryno),
    invoiceno: formatOutwardInvoiceNo(type, invoiceSeq, customPrefix),
    // Shared counters track global max so getIncrement stays ahead
    nextOutward: String(Math.max(maxEntryAll, entryno) + 1),
    nextInvoice: String(Math.max(maxInvoiceAll, invoiceSeq) + 1),
  };
}

function buildMemoOutwardRow(post, productsCsv) {
  return {
    entryno: post.entryno || "",
    place: post.place || "",
    date: formatDateOnly(post.date),
    reference: post.reference || "",
    invoiceno: post.invoiceno != null ? String(post.invoiceno) : "",
    invoicedate: formatDateOnly(post.invoicedate),
    terms: post.terms || "",
    duedate: post.duedate ? formatDateOnly(post.duedate) : null,
    party: post.party != null ? String(post.party) : "",
    type: post.type || "memo",
    company: post.company != null ? String(post.company) : String(DEFAULT_COMPANY_ID),
    narretion: post.narretion || "",
    products: productsCsv,
    return_products: "",
    status: post.status || "on_memo",
    paid_amount: toNum(post.paid_amount),
    due_amount: toNum(post.due_amount),
    part: 0,
    user: post.user ?? DEFAULT_USER_ID,
    final_amount: toNum(post.final_amount),
    less_percent: toNum(post.less_percent),
    less_amount: toNum(post.less_amount),
    charge: toNum(post.charge),
    other_less_amount: toNum(post.other_less_amount),
    other_less_percent: toNum(post.other_less_percent),
    shipping_charge: toNum(post.shipping_charge),
    shipping_name: post.shipping_name || "",
    origin_of: post.origin_of || "",
    cif: post.cif || "",
    lab: post.lab || "",
    out_product: "",
    bank: 0,
    invoice_from: resolveInvoiceFrom(post.invoice_from),
    boc: post.boc ? 1 : 0,
    citi: post.citi ? 1 : 0,
    dbs: post.dbs ? 1 : 0,
    sc: post.sc ? 1 : 0,
    boc_sksm: 0,
    citi_sksm: 0,
    other_party: post.other_party != null ? String(post.other_party) : "",
    selected_banks: post.selected_banks
      ? (typeof post.selected_banks === "object" ? JSON.stringify(post.selected_banks) : String(post.selected_banks))
      : null,
  };
}

let outwardTableColumnsCache = null;

let selectedBanksColReady = false;
async function ensureSelectedBanksColumn(q) {
  if (selectedBanksColReady) return;
  try {
    await q("ALTER TABLE dai_outward ADD COLUMN selected_banks LONGTEXT NULL");
    outwardTableColumnsCache = null;
  } catch (err) {
    // already exists
  }
  selectedBanksColReady = true;
}

async function getOutwardTableColumns(q) {
  if (outwardTableColumnsCache) return outwardTableColumnsCache;
  const rows = await q("SHOW COLUMNS FROM dai_outward");
  outwardTableColumnsCache = rows.map((r) => r.Field);
  return outwardTableColumnsCache;
}

/** Only insert keys that exist on the connected DB (avoids ER_BAD_FIELD_ERROR). */
function filterRowToExistingColumns(row, columnNames) {
  const safe = {};
  for (const col of columnNames) {
    if (col === "id") continue;
    if (Object.prototype.hasOwnProperty.call(row, col)) {
      safe[col] = row[col];
    }
  }
  return safe;
}

async function insertOutwardRow(q, post, productsCsv) {
  await ensureSelectedBanksColumn(q);
  const full = buildMemoOutwardRow(post, productsCsv);
  const tableColumns = await getOutwardTableColumns(q);
  const safe = filterRowToExistingColumns(full, tableColumns);
  const data = helper.insertString(safe);
  if (!data || !data[0]) throw new Error("Insert failed for dai_outward");
  const sql = `INSERT INTO ${TABLE_OUTWARD} (${data[0]}) VALUES (${data[1]})`;
  const result = await q(sql);
  return result.insertId;
}

function withTransaction(callback) {
  const { auditStorage, getAuditContext } = require("../../middleware/auditContext.js");
  const ctx = getAuditContext();

  return new Promise((resolve, reject) => {
    connection.getConnection((err, conn) => {
      if (err) return reject(err);
      const q = (sql, values = []) =>
        new Promise((res, rej) => {
          conn.query(sql, values, (e, r) => (e ? rej(e) : res(r)));
        });

      const executeInTransaction = async () => {
        try {
          await q("START TRANSACTION");
          const result = await callback(q);
          await q("COMMIT");
          resolve(result);
        } catch (e) {
          try {
            await q("ROLLBACK");
          } catch (_) {
            /* ignore */
          }
          reject(e);
        } finally {
          conn.release();
        }
      };

      if (ctx) {
        auditStorage.run(ctx, executeInTransaction);
      } else {
        executeInTransaction();
      }
    });
  });
}

async function getIncrementEntry(q, field, companyId = DEFAULT_COMPANY_ID) {
  if (!field) return "";
  const allowed = ["outward", "invoice", "memo_invoice", "lab_invoice"];
  if (!allowed.includes(field)) return "";
  const rows = await q(
    `SELECT ${field} FROM dai_incrementid WHERE company = ? LIMIT 1`,
    [companyId]
  );
  return rows.length ? rows[0][field] : "";
}

async function getProductDetail(q, id, companyIdOrIds = DEFAULT_COMPANY_ID) {
  const companyIds = normalizeCompanyIds(companyIdOrIds);
  const placeholders = companyIds.map(() => "?").join(",");
  const rows = await q(
    `SELECT * FROM ${TABLE_PRODUCT} p WHERE p.id = ? AND p.company IN (${placeholders})`,
    [id, ...companyIds]
  );
  if (!rows.length) return null;
  const data = { ...rows[0] };
  const vals = await q(
    `SELECT * FROM ${TABLE_PRODUCT_VALUE} WHERE product_id = ?`,
    [id]
  );
  if (vals.length) data.record = { ...vals[0] };
  return data;
}

function buildSaleContext(post) {
  return {
    party: post.party ?? null,
    invoice: post.invoiceno ?? null,
    reference: post.reference ?? null,
    invoicedate: post.invoicedate ?? null,
  };
}

function buildProductAuditSnapshot(row, extra = {}) {
  return buildFullProductAuditSnapshot(row, extra);
}

async function insertRow(q, table, post) {
  const data = helper.insertString(post);
  if (!data || !data[0]) throw new Error(`Insert failed for ${table}`);
  const sql = `INSERT INTO ${table} (${data[0]}) VALUES (${data[1]})`;
  const result = await q(sql);
  return result.insertId;
}

async function addHistoryTx(q, post) {
  const history = { ...post };
  if (history.description) {
    history.description = String(history.description).toUpperCase();
  }
  // Stone History filters with `user <> 16` — NULL user rows are hidden in SQL.
  // Always stamp user so memo/lab/sale appear like inward history.
  if (history.user == null || history.user === "") {
    history.user = post.user || DEFAULT_USER_ID;
  }
  const data = helper.insertString(history);
  const sql = `INSERT INTO dai_history (${data[0]}) VALUES (${data[1]})`;
  await q(sql);
  return 1;
}

async function addUserTrackTx(q, post) {
  const track = { ...post };
  if (!track.user) track.user = DEFAULT_USER_ID;
  if (!track.company) track.company = DEFAULT_COMPANY_ID;
  if (track.description) track.description = String(track.description).toUpperCase();
  const data = helper.insertString(track);
  const sql = `INSERT INTO user_track (${data[0]}) VALUES (${data[1]})`;
  await q(sql);
}

/**
 * Box/parcel outward on SAME main stock id (no child SKU).
 * Returns { productId, pcs, carat, price, amount, balance_*, sku }.
 */
async function separateSale(q, v, edata, type, post) {
  const saleCtx = buildSaleContext(post);
  const parentBefore = buildProductAuditSnapshot(edata, saleCtx);
  const tp = Number(v.polish_pcs) || 0;
  const tc = Number(v.polish_carat) || 0;
  const availableCarat =
    Number(edata.onhand_carat != null ? edata.onhand_carat : edata.polish_carat) || 0;
  const availablePcs =
    Number(edata.onhand_pcs != null ? edata.onhand_pcs : edata.polish_pcs) || 0;

  if (tc <= 0 || tc > availableCarat) {
    throw new Error(
      `Insufficient stock for SKU ${edata.sku}: available ${availableCarat} ct / ${availablePcs} pcs, requested ${tc} ct / ${tp} pcs`
    );
  }
  if (edata.group_type === "box" && (tp <= 0 || tp > availablePcs)) {
    throw new Error(
      `Insufficient stock for SKU ${edata.sku}: available ${availableCarat} ct / ${availablePcs} pcs, requested ${tc} ct / ${tp} pcs`
    );
  }

  const price = Number(v.price) || 0;
  const sellAmount = Number((price * tc).toFixed(2));
  const bal = await stockMovement.applyOutwardQty(q, edata.id, type, tp, tc);

  const isFull =
    type === "lab" ||
    (Math.abs(availableCarat - tc) < 0.0001 &&
    (edata.group_type !== "box" || Math.abs(availablePcs - tp) < 0.0001));
  if (isFull) {
    const labVal = type === "lab" ? (post.lab || v.lab || "GIA") : null;
    if (labVal) {
      await q(
        `UPDATE ${TABLE_PRODUCT} SET sell_price = ?, sell_amount = ?, outward = ?, lab = ?, site_upload = 0, rapnet_upload = 0 WHERE id = ?`,
        [price, sellAmount, type, labVal, edata.id]
      );
    } else {
      await q(
        `UPDATE ${TABLE_PRODUCT} SET sell_price = ?, sell_amount = ?, outward = ?, site_upload = 0, rapnet_upload = 0 WHERE id = ?`,
        [price, sellAmount, type, edata.id]
      );
    }
  } else {
    await q(`UPDATE ${TABLE_PRODUCT} SET sell_price = ?, sell_amount = ? WHERE id = ?`, [
      price,
      sellAmount,
      edata.id,
    ]);
  }

  const tcLabel = Number(tc.toFixed(3));
  await addHistoryTx(q, {
    product_id: edata.id,
    action: type,
    party: post.party,
    narretion: post.narretion,
    date: post.invoicedate,
    description: `${type} ${tp}pcs / ${tcLabel}ct from main stock ${edata.sku}`,
    pcs: tp,
    carat: tc,
    amount: sellAmount,
    price,
    sku: edata.sku,
    type: "dr",
    invoice: post.invoiceno,
    entry_from: "outward",
    balance_pcs: bal.onhand_pcs,
    balance_carat: bal.onhand_carat,
    user: post.user || DEFAULT_USER_ID,
  });

  const companyId = post.company || DEFAULT_COMPANY_ID;
  const parentAfterRow = await getProductDetail(q, edata.id, companyId);
  const parentAfter = buildProductAuditSnapshot(parentAfterRow, {
    ...saleCtx,
    sale_type: type,
  });
  await logAuditInTx(q, {
    actionType: type === "sale" ? "STOCK_OUT" : "UPDATE",
    moduleName: "Diamond Stock",
    recordId: edata.id,
    recordReference: edata.sku,
    oldValue: parentBefore,
    newValue: parentAfter,
    changedFields: diffFields(parentBefore, parentAfter),
    description: `${type} ${tc} ct from ${edata.sku} (same stock id, no child)`,
    companyId,
  });

  return {
    productId: edata.id,
    pcs: tp,
    carat: tc,
    price,
    amount: sellAmount,
    balance_pcs: bal.onhand_pcs,
    balance_carat: bal.onhand_carat,
    sku: edata.sku,
  };
}

function recordToArray(record) {
  if (!record) return [];
  if (Array.isArray(record)) return record;
  return Object.values(record);
}

/**
 * Validate products before sendTo (memo / inventory).
 * companyIdOrIds: operating company or full branch company id list.
 */
async function validateProductsForMemo(productIds, companyIdOrIds = DEFAULT_COMPANY_ID) {
  if (!productIds || !productIds.length) {
    return "Please Select Item";
  }
  const q = (sql, vals) => helper.query(sql, vals);
  for (const pid of productIds) {
    const edata = await getProductDetail(q, pid, companyIdOrIds);
    if (!edata) {
      return `Product id ${pid} not found`;
    }
    if (edata.hold == 1) {
      return `SKU ${edata.sku} is on hold`;
    }
    let onhandCarat =
      Number(edata.onhand_carat != null ? edata.onhand_carat : edata.polish_carat) || 0;
    let onhandPcs =
      Number(edata.onhand_pcs != null ? edata.onhand_pcs : edata.polish_pcs) || 0;
    if (
      onhandCarat <= 0.0001 &&
      onhandPcs <= 0 &&
      !edata.outward &&
      Number(edata.sold_pcs || 0) === 0 &&
      Number(edata.memo_pcs || 0) === 0
    ) {
      onhandCarat = Number(edata.polish_carat) || 0;
      onhandPcs = Number(edata.polish_pcs) || 0;
    }
    if (onhandCarat <= 0.0001 && onhandPcs <= 0) {
      return `SKU ${edata.sku} has no available stock (0 pcs / 0 ct)`;
    }
  }
  return null;
}

/**
 * Validate products for memo -> sale conversion.
 */
async function validateProductsForMemoSale(productIds, companyIdOrIds = DEFAULT_COMPANY_ID) {
  if (!productIds || !productIds.length) {
    return "Please Select Item";
  }
  const q = (sql, vals) => helper.query(sql, vals);
  for (const pid of productIds) {
    const edata = await getProductDetail(q, pid, companyIdOrIds);
    if (!edata) {
      return `Product id ${pid} not found`;
    }
    if (edata.hold == 1) {
      return `SKU ${edata.sku} is on hold`;
    }
    const outward = String(edata.outward || "").toLowerCase();
    if (outward && outward !== "memo" && outward !== "consign") {
      return `SKU ${edata.sku} is already on ${edata.outward}`;
    }
    let onhandCarat =
      Number(edata.onhand_carat != null ? edata.onhand_carat : edata.polish_carat) || 0;
    let onhandPcs =
      Number(edata.onhand_pcs != null ? edata.onhand_pcs : edata.polish_pcs) || 0;
    if (
      onhandCarat <= 0.0001 &&
      onhandPcs <= 0 &&
      !outward &&
      Number(edata.sold_pcs || 0) === 0 &&
      Number(edata.memo_pcs || 0) === 0
    ) {
      onhandCarat = Number(edata.polish_carat) || 0;
      onhandPcs = Number(edata.polish_pcs) || 0;
    }
    if (outward !== "memo" && onhandCarat <= 0.0001 && onhandPcs <= 0) {
      return `SKU ${edata.sku} has no available stock (0 pcs / 0 ct)`;
    }
  }
  return null;
}

/** Stock outward (lab / export) — stone must be available on hand. */
async function validateProductsForStockOut(productIds, companyIdOrIds = DEFAULT_COMPANY_ID) {
  if (!productIds || !productIds.length) {
    return "Please Select Item";
  }
  const q = (sql, vals) => helper.query(sql, vals);
  for (const pid of productIds) {
    const edata = await getProductDetail(q, pid, companyIdOrIds);
    if (!edata) {
      return `Product id ${pid} not found`;
    }
    if (edata.hold == 1) {
      return `SKU ${edata.sku} is on hold`;
    }
    const outward = String(edata.outward || "").toLowerCase();
    if (outward && outward !== "") {
      return `SKU ${edata.sku} is already on ${edata.outward}`;
    }
  }
  return null;
}

const OUTWARD_STATUS_BY_TYPE = {
  memo: "on_memo",
  sale: "on_sale",
  consign: "on_consign",
  lab: "on_lab",
  export: "on_export",
};

/**
 * Port of outwardModel::sendTo — memo and memo->sale.
 */
async function sendTo(rawPost, userContext = {}) {
  const post = { ...rawPost };
  const type = post.type || "memo";
  const allowedTypes = ["memo", "sale", "consign", "lab", "export"];
  if (!allowedTypes.includes(type)) {
    return { ok: false, message: `Unsupported outward type: ${type}` };
  }

  const companyId = userContext.companyId || DEFAULT_COMPANY_ID;
  const userId = userContext.userId || userContext.user_id || DEFAULT_USER_ID;
  // Inventory is branch-scoped; product may belong to sibling company under same branch
  const lookupCompanyIds = await resolveLookupCompanyIds(companyId);

  const recordList = recordToArray(post.record);
  if (!recordList.length) {
    return { ok: false, message: "Please Select at least one stone for process." };
  }

  const productIds = recordList.map((r) => r.id).filter(Boolean);
  const preCheck =
    type === "sale"
      ? await validateProductsForMemoSale(productIds, lookupCompanyIds)
      : type === "memo" || type === "consign"
        ? await validateProductsForMemo(productIds, lookupCompanyIds)
        : await validateProductsForStockOut(productIds, lookupCompanyIds);
  if (preCheck) {
    return { ok: false, message: preCheck };
  }

  if (type === "lab" && !String(post.lab || "").trim()) {
    return { ok: false, message: "Please select lab type" };
  }

  if (type === "export") {
    const qRead = (sql, vals) => helper.query(sql, vals);
    for (const pid of productIds) {
      const edata = await getProductDetail(qRead, pid, lookupCompanyIds);
      const inward = String(edata?.inward || "").toLowerCase();
      if (inward === "memo" || inward === "consign") {
        return {
          ok: false,
          message: `SKU ${edata.sku} is IN Memo. Please purchase first`,
        };
      }
    }
  }

  if (!post.party) {
    return { ok: false, message: "Please select party" };
  }

  // Inter-Company Transfer Detection for Direct Sell:
  // If a stone belonging to Company A is sold to Company B (via Company dropdown or Party match),
  // automatically process as an Inter-Company Transfer with dual Sale Bill + Purchase Bill + Target Stock creation.
  let isInterCompanyCustomerSale = false;
  let transferPayloads = [];
  let toComp = null;

  if (type === "sale" || type === "memo") {
    const qRead = (sql, vals) => helper.query(sql, vals);
    const ph = productIds.map(() => "?").join(",");
    const stoneRows = await qRead(
      `SELECT id, sku, company, polish_pcs, polish_carat, onhand_pcs, onhand_carat, price, amount FROM ${TABLE_PRODUCT} WHERE id IN (${ph}) AND (deleted = 0 OR deleted IS NULL)`,
      productIds
    );

    const sourceCompanyIds = [...new Set(stoneRows.map((s) => Number(s.company)).filter(Boolean))];
    const sourceCompanyId = sourceCompanyIds[0] || companyId;
    let targetCompanyId = Number(companyId);

    // If source company equals target company, check if party matches another branch company
    if (sourceCompanyId && targetCompanyId === sourceCompanyId && post.party) {
      const partyStr = String(post.party).trim();
      const otherComps = await qRead(
        "SELECT id, name FROM company WHERE id <> ?",
        [sourceCompanyId]
      );
      const matchedComp = otherComps.find(
        (c) => String(c.id) === partyStr || c.name.toLowerCase() === partyStr.toLowerCase()
      );
      if (matchedComp) {
        targetCompanyId = Number(matchedComp.id);
      }
    }

    // Inter-Company Transfer condition: stones belonging to other companies need transfer into targetCompanyId
    const foreignCompanyIds = [
      ...new Set(
        stoneRows
          .map((s) => Number(s.company))
          .filter((cid) => cid && cid !== targetCompanyId)
      ),
    ];

    if (foreignCompanyIds.length > 0) {
      const involvedCompanyIds = [targetCompanyId, ...foreignCompanyIds];
      const compRows = await qRead(
        `SELECT id, name FROM company WHERE id IN (${involvedCompanyIds.map(() => "?").join(",")})`,
        involvedCompanyIds
      );
      toComp = compRows.find((c) => Number(c.id) === targetCompanyId);

      if (!toComp) {
        return {
          ok: false,
          message: "Target company for inter-company transfer not found.",
        };
      }

      for (const srcCompId of foreignCompanyIds) {
        const fromComp = compRows.find((c) => Number(c.id) === srcCompId);
        const fromCompName = fromComp?.name || `Company #${srcCompId}`;
        const itemsForSourceComp = recordList.filter((r) => {
          const stone = stoneRows.find((s) => Number(s.id) === Number(r.id));
          return Number(stone?.company) === srcCompId;
        });

        transferPayloads.push({
          from_company_id: srcCompId,
          to_company_id: targetCompanyId,
          to_party: toComp.name,
          transfer_date: formatDateOnly(post.date) || formatDateOnly(post.invoicedate) || new Date().toISOString().slice(0, 10),
          transfer_mode: type === "memo" ? "memo" : "sale",
          notes: post.narretion || `Direct ${type === "memo" ? "Memo" : "Sale"} from Inventory (${fromCompName} -> ${toComp.name})`,
          keepOriginalSku: true,
          items: itemsForSourceComp.map((r) => {
            const stone = stoneRows.find((s) => Number(s.id) === Number(r.id));
            const pcs = Number(
              (r.polish_pcs != null && Number(r.polish_pcs) > 0 ? r.polish_pcs : null) ??
              (stone?.onhand_pcs != null && Number(stone.onhand_pcs) > 0 ? stone.onhand_pcs : (stone?.polish_pcs ?? 1))
            );
            const carat = Number(
              (r.polish_carat != null && Number(r.polish_carat) > 0 ? r.polish_carat : null) ??
              (stone?.onhand_carat != null && Number(stone.onhand_carat) > 0 ? stone.onhand_carat : (stone?.polish_carat ?? 0))
            );
            const price = Number(r.price ?? stone?.price ?? 0);
            const amount = Number((r.amount != null && Number(r.amount) > 0) ? r.amount : (Math.round(carat * price * 100) / 100));
            return {
              product_id: Number(r.id),
              sku: stone?.sku || r.sku,
              pcs,
              carat,
              price,
              amount,
            };
          }),
        });
      }

      const partyStr = String(post.party || "").trim();
      const isPartyTheTargetCompany =
        partyStr === String(toComp.id) ||
        partyStr.toLowerCase() === toComp.name.toLowerCase();

      if (isPartyTheTargetCompany) {
        // Direct 2-leg transfer only (party is target company itself, no 3rd party customer)
        const companyTransferService = require("../../services/transaction/companyTransferService.js");
        const transferResults = [];
        for (const payload of transferPayloads) {
          const transferResult = await companyTransferService.executeTransfer(payload, {
            ...userContext,
            userId,
          });
          transferResults.push(transferResult);
        }

        const transferNos = transferResults.map((t) => t.transfer_no).filter(Boolean);
        const lastResult = transferResults[transferResults.length - 1];

        return {
          ok: true,
          message: `Direct Sale to ${toComp.name} processed as Inter-Company Transfer (Transfer No: ${transferNos.join(", ")})`,
          id: lastResult?.source_outward_id,
          transfer_id: lastResult?.transfer_id,
          transfer_no: transferNos.join(", "),
          is_inter_transfer: true,
        };
      }

      // 3-legged sale: Leg 1 (Source Sale to Target) + Leg 2 (Target Purchase from Source) + Leg 3 (Target Sale to Customer Party)
      // Execute atomic in withTransaction below
      isInterCompanyCustomerSale = true;
    }
  }

  try {
    await ensureSelectedBanksColumn(helper.query);
    await stockMovement.ensureStockItemSchema(helper.query);
    const outwardId = await withTransaction(async (q) => {
      await stockMovement.ensureStockItemSchema(q);

      let transferResults = [];
      let effectiveRecordList = recordList;

      if (isInterCompanyCustomerSale && transferPayloads.length > 0) {
        const companyTransferService = require("../../services/transaction/companyTransferService.js");
        const allTargetItemMap = {};

        for (const payload of transferPayloads) {
          const transferResult = await companyTransferService.executeTransferWithQuery(q, payload, {
            ...userContext,
            userId,
          });
          transferResults.push(transferResult);
          if (transferResult.target_item_map) {
            Object.assign(allTargetItemMap, transferResult.target_item_map);
          }
        }

        // Remap recordList so each transferred stone points to newly created targetProductId in targetCompany
        effectiveRecordList = recordList.map((r) => {
          const targetId = allTargetItemMap[r.id];
          return {
            ...r,
            id: targetId || r.id,
          };
        });
      }

      const allocated = await allocateOutwardNumbers(q, companyId, type);

      const today = new Date().toISOString().slice(0, 10);
      // Keep Date and Invoice Date independent (form sends both)
      post.date = formatDateOnly(post.date) || formatDateOnly(post.invoicedate) || today;
      post.invoicedate = formatDateOnly(post.invoicedate) || formatDateOnly(post.date) || today;
      post.company = companyId;
      post.user = userId;
      // Always allocate server-side (form values ignored — prevents all rows stuck at #1)
      post.entryno = allocated.entryno;
      post.invoiceno = allocated.invoiceno;
      post.type = type;
      post.status = post.status || OUTWARD_STATUS_BY_TYPE[type] || `on_${type}`;
      post.duedate = formatDateOnly(post.duedate);

      const OutProducts = [];
      const Productsku = [];
      const lineItems = [];
      let amount = 0;

      for (const rec of effectiveRecordList) {
        const pid = rec.id;
        const edata = await getProductDetail(q, pid, lookupCompanyIds);
        if (!edata) {
          throw new Error(`Product id ${pid} not found`);
        }

        const recCarat =
          rec.polish_carat !== undefined && rec.polish_carat !== ""
            ? Number(rec.polish_carat)
            : null;
        const stockCarat =
          Number(edata.onhand_carat) > 0
            ? Number(edata.onhand_carat)
            : Number(edata.polish_carat) || 0;
        const stockPcs =
          Number(edata.onhand_pcs) > 0
            ? Number(edata.onhand_pcs)
            : Number(edata.polish_pcs) || 0;

        const isContainer =
          edata.group_type === "box" || edata.group_type === "parcel";
        if (isContainer && recCarat !== null && recCarat !== stockCarat) {
          if (
            rec.price === "NaN" ||
            rec.price === "" ||
            rec.price == null ||
            rec.amount === "" ||
            rec.amount == null
          ) {
            throw new Error(
              `Please Enter price and amount of carat for SKU : ${edata.sku}`
            );
          }
          if (Number(rec.polish_pcs) > stockPcs && edata.group_type === "box") {
            throw new Error(`Pcs is exceed than stock PCS For SKU : ${edata.sku}`);
          }
          if (recCarat > stockCarat) {
            throw new Error(`Carat is exceed than stock carat For SKU : ${edata.sku}`);
          }
        }
      }

      for (const rec of effectiveRecordList) {
        const pid = rec.id;
        const edata = await getProductDetail(q, pid, lookupCompanyIds);
        const productCompanyId = Number(edata.company) || companyId;
        const recCarat =
          rec.polish_carat !== undefined && rec.polish_carat !== ""
            ? Number(rec.polish_carat)
            : null;
        const stockCarat =
          Number(edata.onhand_carat) > 0
            ? Number(edata.onhand_carat)
            : Number(edata.polish_carat) || 0;
        const stockPcs =
          Number(edata.onhand_pcs) > 0
            ? Number(edata.onhand_pcs)
            : Number(edata.polish_pcs) || 0;

        const isBoxParcelOutward =
          rec.group_type &&
          rec.polish_carat !== "" &&
          rec.polish_carat != null &&
          (edata.group_type === "box" || edata.group_type === "parcel");

        if (isBoxParcelOutward) {
          if (rec.price === "" || rec.price == null || rec.amount === "" || rec.amount == null) {
            throw new Error("Please Enter price and amount of carat");
          }
          const line = await separateSale(q, rec, edata, type, { ...post, company: productCompanyId });
          OutProducts.push(line.productId);
          Productsku.push(line.sku);
          lineItems.push(line);
          amount += line.amount;
        } else {
          OutProducts.push(pid);
          Productsku.push(edata.sku);
          const sprice = Number(rec.price) || 0;
          // Use form sold qty — never remaining onhand (e.g. sell 2 of 6 must record 2, not 4)
          const formPcs =
            rec.polish_pcs != null && rec.polish_pcs !== "" ? Number(rec.polish_pcs) : null;
          const formCarat =
            rec.polish_carat != null && rec.polish_carat !== "" ? Number(rec.polish_carat) : null;
          const movePcs = formPcs != null && !Number.isNaN(formPcs) && formPcs > 0 ? formPcs : stockPcs;
          const moveCarat =
            formCarat != null && !Number.isNaN(formCarat) && formCarat > 0 ? formCarat : stockCarat;
          if (movePcs > stockPcs + 0.0001) {
            throw new Error(
              `Pcs exceed stock for SKU ${edata.sku}: available ${stockPcs}, requested ${movePcs}`
            );
          }
          if (moveCarat > stockCarat + 0.0001) {
            throw new Error(
              `Carat exceed stock for SKU ${edata.sku}: available ${stockCarat}, requested ${moveCarat}`
            );
          }
          const samount = Number((sprice * moveCarat).toFixed(2));
          const saleCtx = buildSaleContext(post);
          const stoneBefore = buildProductAuditSnapshot(edata, saleCtx);
          const bal = await stockMovement.applyOutwardQty(q, pid, type, movePcs, moveCarat);
          // Same as box/parcel separateSale: flag whole row only when onhand fully consumed
          const isFullOut =
            type === "lab" ||
            ((Number(bal.onhand_carat) || 0) <= 0.0001 &&
            (Number(bal.onhand_pcs) || 0) <= 0.0001);
          let updateResult;
          if (isFullOut) {
            const labVal = type === "lab" ? (post.lab || rec.lab || "GIA") : null;
            if (labVal) {
              updateResult = await q(
                `UPDATE ${TABLE_PRODUCT} SET sell_price = ?, sell_amount = ?, outward = ?, lab = ?, site_upload = 0, rapnet_upload = 0 WHERE id = ? AND company = ? AND (outward IS NULL OR outward = '' OR outward = 'memo' OR outward = 'consign')`,
                [sprice, samount, type, labVal, pid, productCompanyId]
              );
            } else {
              updateResult = await q(
                `UPDATE ${TABLE_PRODUCT} SET sell_price = ?, sell_amount = ?, outward = ?, site_upload = 0, rapnet_upload = 0 WHERE id = ? AND company = ? AND (outward IS NULL OR outward = '' OR outward = 'memo' OR outward = 'consign')`,
                [sprice, samount, type, pid, productCompanyId]
              );
            }
          } else {
            // Remaining onhand must stay visible in inventory (memo qty lives in memo_* balances)
            updateResult = await q(
              `UPDATE ${TABLE_PRODUCT} SET sell_price = ?, sell_amount = ?, outward = '', site_upload = 0, rapnet_upload = 0 WHERE id = ? AND company = ? AND (outward IS NULL OR outward = '' OR outward = 'memo' OR outward = 'consign')`,
              [sprice, samount, pid, productCompanyId]
            );
          }
          if (updateResult.affectedRows === 0) {
            throw new Error(`Stone ${edata.sku || pid} is already dispatched or on memo, please refresh and try again`);
          }

          await addHistoryTx(q, {
            product_id: pid,
            action: type,
            party: post.party,
            narretion: post.narretion,
            date: post.invoicedate,
            description: ` Stone ${type}  with reference no is ${post.reference || ""}`,
            pcs: movePcs,
            carat: moveCarat,
            balance_pcs: bal.onhand_pcs,
            balance_carat: bal.onhand_carat,
            amount: samount,
            price: sprice,
            sku: edata.sku,
            type: "dr",
            invoice: post.invoiceno,
            entry_from: "outward",
            user: userId || post.user || DEFAULT_USER_ID,
          });
          lineItems.push({
            productId: pid,
            pcs: movePcs,
            carat: moveCarat,
            price: sprice,
            amount: samount,
            balance_pcs: bal.onhand_pcs,
            balance_carat: bal.onhand_carat,
            sku: edata.sku,
          });
          const stoneAfterRow = await getProductDetail(q, pid, lookupCompanyIds);
          const stoneAfter = buildProductAuditSnapshot(stoneAfterRow, {
            ...saleCtx,
            sale_type: type,
          });
          await logAuditInTx(q, {
            actionType: type === "sale" ? "STOCK_OUT" : type === "lab" ? "SEND_TO_LAB" : "UPDATE",
            moduleName: type === "lab" ? "GIA Lab Stock" : "Diamond Stock",
            recordId: pid,
            recordReference: edata.sku,
            oldValue: stoneBefore,
            newValue: stoneAfter,
            changedFields: diffFields(stoneBefore, stoneAfter),
            description:
              type === "sale"
                ? `Inventory sale — ${edata.sku} memo → sale (invoice ${post.invoiceno || post.reference || "—"})`
                : type === "lab"
                  ? `Stone ${edata.sku} sent to Lab (${post.lab || "GIA"}) — Invoice #${post.invoiceno || post.reference || "—"}`
                  : `Updated stone ${edata.sku} (${type})`,
            companyId: productCompanyId,
          });
          amount += samount;
        }
      }

      const mappedFinalAmount =
        post.final_amount != null && post.final_amount !== ""
          ? Number(post.final_amount)
          : post.finalAmount != null && post.finalAmount !== ""
            ? Number(post.finalAmount)
            : amount;
      post.final_amount = Number.isFinite(mappedFinalAmount) ? mappedFinalAmount : amount;
      post.due_amount = post.final_amount;
      post.paid_amount = 0;

      const verifyTotalsFlag = getAuditFlag("FLAG_VERIFY_INVOICE_TOTALS");
      if (verifyTotalsFlag === "LOG_ONLY") {
        try {
          const expected = computeExpectedInvoiceTotal(amount, post);
          const diff = Math.abs(post.final_amount - expected);
          if (diff > 0.05) {
            console.warn("[AUDIT_FLAG:FLAG_VERIFY_INVOICE_TOTALS] Invoice total mismatch in sendTo:", {
              type,
              invoiceno: post.invoiceno,
              storedFinalAmount: post.final_amount,
              expectedFinalAmount: expected,
              difference: Number(diff.toFixed(2)),
              subtotal: amount,
            });
          }
        } catch (_) {}
      }

      if (!OutProducts.length) {
        throw new Error("Please select item or enter required value for box/parcel ");
      }

      const productsCsv = [...new Set(OutProducts.map(String))].join(",");
      const outwardPayload = buildMemoOutwardRow(post, productsCsv);

      const Oid = await insertOutwardRow(q, post, productsCsv);

      for (const line of lineItems) {
        await stockMovement.insertOutwardItem(q, {
          company: companyId,
          outward_id: Oid,
          product_id: line.productId,
          sku: line.sku,
          party: post.party || "",
          outward_type: type,
          pcs: line.pcs,
          carat: line.carat,
          price: line.price,
          amount: line.amount,
          balance_pcs: line.balance_pcs,
          balance_carat: line.balance_carat,
          entry_date: post.invoicedate,
          invoice_no: post.invoiceno || "",
          reference: post.reference || "",
          narretion: post.narretion || "",
          status: post.status || `on_${type}`,
          user: userId,
        });
      }

      const sku = Productsku.join(",");
      await addUserTrackTx(q, {
        product_id: outwardPayload.products,
        action: type,
        date: new Date().toISOString().slice(0, 19).replace("T", " "),
        description: `${sku} send to ${type} with Outward id ${Oid}`,
        user: userId,
        company: companyId,
      });

      // Persist next counters (numeric); invoice display uses MEMO-00001 etc.
      await q(
        `UPDATE dai_incrementid SET outward = ?, invoice = ? WHERE company = ?`,
        [allocated.nextOutward, allocated.nextInvoice, companyId]
      );

      const outwardRows = await q(`SELECT * FROM ${TABLE_OUTWARD} WHERE id = ?`, [Oid]);
      const saleCtx = buildSaleContext(post);
      await logAuditInTx(q, {
        actionType:
          type === "sale"
            ? "STOCK_OUT"
            : type === "consign"
              ? "MEMO_CREATE"
              : type === "lab"
                ? "SEND_TO_LAB"
                : "MEMO_CREATE",
        moduleName:
          type === "sale"
            ? "Sale"
            : type === "consign"
              ? "Consignment"
              : type === "lab"
                ? "GIA Lab Stock"
                : "Memo",
        recordId: Oid,
        recordReference: String(post.invoiceno || post.reference || Oid),
        oldValue:
          type === "sale"
            ? {
              outward_status: "memo",
              skus: Productsku,
              ...saleCtx,
            }
            : null,
        newValue: {
          ...(outwardRows[0] || { products: productsCsv, skus: sku }),
          skus: Productsku,
          ...saleCtx,
        },
        changedFields:
          type === "sale"
            ? ["outward_status", "type", "skus", "final_amount"]
            : type === "lab"
              ? ["lab", "products", "status"]
              : undefined,
        description:
          type === "sale"
            ? `Inventory sale invoice ${post.invoiceno || post.reference || Oid} — ${Productsku.join(", ")}`
            : type === "lab"
              ? `Sent ${Productsku.length} stone(s) to Lab (${post.lab || "GIA"}) — Invoice #${post.invoiceno || post.reference || Oid}`
              : `Created ${type === "consign" ? "Consignment" : "Memo"} #${post.invoiceno || post.reference || Oid}`,
        companyId,
      });

      await stockPostingService.postOutward(q, {
        outwardId: Oid,
        companyId,
        userId,
        mode: "create",
      });

      return { Oid, sku, invoiceno: post.invoiceno, transferResults };
    });

    if (type === "sale" || type === "memo") {
      try {
        await helper.notifyStoneSale({
          sellerName: userContext.username,
          sellerId: userId,
          skus: outwardId.sku,
          outwardId: outwardId.Oid,
          invoiceNo: outwardId.invoiceno,
          companyId,
        });
      } catch (notificationError) {
        console.error("Stone sale notification error:", notificationError);
      }
    }

    const allTransfers = outwardId.transferResults || (outwardId.transferResult ? [outwardId.transferResult] : []);
    if (allTransfers.length > 0) {
      scheduleImmediateProductSync({ reason: `outward_${type}`, userId });
      const tNos = allTransfers.map((t) => t.transfer_no).filter(Boolean).join(", ");
      const firstTransfer = allTransfers[0];
      const fromNames = [
        ...new Set(allTransfers.map((t) => t.source_company_name).filter(Boolean)),
      ].join(", ");
      return {
        ok: true,
        id: outwardId.Oid,
        invoice_no: outwardId.invoiceno,
        transfer_id: firstTransfer?.transfer_id,
        transfer_no: tNos,
        is_inter_transfer: true,
        message: `Sale completed for ${toComp?.name || "Company"} with Inter-Company Transfer from ${fromNames || "Source Company"} (Transfer No: ${tNos})`,
      };
    }

    scheduleImmediateProductSync({ reason: `outward_${type}`, userId });
    return {
      ok: true,
      id: outwardId.Oid,
      invoice_no: outwardId.invoiceno,
      message:
        type === "sale"
          ? "Sale saved successfully"
          : type === "consign"
            ? "Consignment saved successfully"
            : "Memo saved successfully",
    };
  } catch (err) {
    const msg =
      typeof err === "string"
        ? err
        : err.message || "Error saving outward transaction";
    return { ok: false, message: msg };
  }
}

function mapRequestBody(body) {
  const type = body.type || "memo";
  let record = body.record;
  let products = body.products;

  if (
    !record &&
    Array.isArray(body.products) &&
    body.products.length &&
    typeof body.products[0] === "object"
  ) {
    products = body.products.map((p) => p.id);
    record = {};
    body.products.forEach((p, i) => {
      const key = `${p.id}${i}`;
      record[key] = {
        id: p.id,
        price: p.price,
        amount: p.amount,
        polish_carat: p.polishCarat ?? p.polish_carat ?? p.carat,
        polish_pcs: p.polishPcs ?? p.polish_pcs,
        group_type: p.groupType ?? p.group_type,
      };
    });
  } else if (Array.isArray(record)) {
    const recObj = {};
    record.forEach((r, i) => {
      recObj[`${r.id}${i}`] = r;
    });
    record = recObj;
  }

  if (Array.isArray(products) && typeof products[0] !== "object") {
    /* ids only */
  } else if (!products && record) {
    products = Object.values(record).map((r) => r.id);
  }

  return {
    type,
    status: body.status || `on_${type}`,
    party: body.party ?? body.company,
    date: body.date ?? body.invoicedate,
    invoicedate: body.invoicedate ?? body.date,
    narretion: body.narretion ?? body.narration ?? "",
    reference: body.reference ?? "",
    entryno: body.entryno,
    invoiceno: body.invoiceno,
    other_party: body.other_party ?? "",
    invoice_from: body.invoice_from ?? body.invoiceType ?? body.invoice_type,
    boc: body.boc ? 1 : 0,
    citi: body.citi ? 1 : 0,
    dbs: body.dbs ? 1 : 0,
    sc: body.sc ? 1 : 0,
    selected_banks: body.selected_banks ?? body.selectedBanks ?? null,
    less_percent: body.less_percent ?? body.lessPercent ?? 0,
    less_amount: body.less_amount ?? body.lessAmount ?? 0,
    other_less_percent: body.other_less_percent ?? body.otherLessPercent ?? 0,
    other_less_amount: body.other_less_amount ?? body.otherLessAmount ?? 0,
    charge: body.charge ?? body.extraCharge ?? 0,
    terms: body.terms ?? "",
    duedate: body.duedate,
    final_amount: body.final_amount ?? body.finalAmount ?? 0,
    lab: body.lab || "",
    shipping_name: body.shipping_name || "",
    origin_of: body.origin_of || "",
    shipping_charge: body.shipping_charge ?? 0,
    cif: body.cif || "",
    vat_percent: body.vat_percent ?? body.vatPercent ?? 0,
    vat_amount: body.vat_amount ?? body.vatAmount ?? 0,
    products,
    record,
  };
}

/**
 * Port of venya outwardModel::hold() — outwardModel.php L1151–1208.
 * No DB transaction (PHP mysqli); fail-fast on first SQL error; partial updates possible.
 *
 * @param {{ ids: number[], status: 0|1, date?: string, description?: string }} post
 * @param {{ userId?: number, companyId?: number }} userContext
 */
async function holdProducts(post, userContext = {}) {
  const status = Number(post.status) === 1 ? 1 : 0;
  const ids = Array.isArray(post.ids) ? post.ids : [];
  const holdDate = post.date != null ? String(post.date).trim() : "";
  const description = post.description != null ? String(post.description) : "";
  const trimmedDesc = description ? String(description).trim() : "";
  const userId = userContext.userId || userContext.user_id || DEFAULT_USER_ID;
  const companyId = userContext.companyId || DEFAULT_COMPANY_ID;
  const lookupCompanyIds = await resolveLookupCompanyIds(companyId);

  const q = (sql, values = []) => helper.query(sql, values);

  const pidList = [];
  const skuList = [];
  const now = new Date().toISOString().slice(0, 19).replace("T", " ");

  for (const v of ids) {
    const productId = parseInt(v, 10);
    if (!productId) continue;

    const productBefore = await getProductDetail(q, productId, lookupCompanyIds);
    if (!productBefore) {
      return { ok: false, message: `Product id ${productId} not found` };
    }

    try {
      await q(
        `UPDATE ${TABLE_PRODUCT} SET hold = ?, site_upload = 0, rapnet_upload = 0 WHERE id = ?`,
        [status, productId]
      );
    } catch (err) {
      return { ok: false, message: err.message || String(err) };
    }

    const productAfter = await getProductDetail(q, productId, lookupCompanyIds);
    pidList.push(productId);
    skuList.push(productBefore.sku);

    const historyDescription = status
      ? trimmedDesc
      : `Stone put unhold and show in inventory. User Description:${trimmedDesc}`;

    const beforeSnap = buildFullProductAuditSnapshot(productBefore);
    const afterSnap = buildFullProductAuditSnapshot(productAfter);

    try {
      await addHistoryTx(q, {
        product_id: productId,
        sku: productBefore.sku,
        action: status ? "hold" : "unhold",
        date: now,
        description: historyDescription,
        user: userId,
        price: productBefore.price || productAfter?.price || null,
        amount: productBefore.amount || productAfter?.amount || null,
        pcs: productBefore.polish_pcs ?? null,
        carat: productBefore.polish_carat ?? null,
        balance_pcs: productBefore.polish_pcs ?? null,
        balance_carat: productBefore.polish_carat ?? null,
      });
      await logAudit({
        actionType: "UPDATE",
        moduleName: "Diamond Stock",
        recordId: productId,
        recordReference: productBefore.sku,
        oldValue: beforeSnap,
        newValue: afterSnap,
        changedFields: diffFields(beforeSnap, afterSnap),
        description: historyDescription,
        companyId,
      }).catch(console.error);
    } catch (err) {
      return { ok: false, message: err.message || String(err) };
    }

    // L1174–1191: dai_hold when status=1 and date or description provided
    if (status === 1 && (holdDate !== "" || trimmedDesc !== "")) {
      try {
        await holdRepository.upsertHoldRow(q, {
          product_id: productId,
          date: holdDate || now.slice(0, 10),
          description: trimmedDesc,
          user: userId,
        });
      } catch (err) {
        return { ok: false, message: err.message || String(err) };
      }
    }

    // L1193–1196: delete dai_hold on unhold
    if (status === 0) {
      try {
        await holdRepository.deleteHoldByProductId(q, productId);
      } catch (err) {
        return { ok: false, message: err.message || String(err) };
      }
    }
  }

  // L1198–1207: batch user_track
  const alsku = skuList.join(",");
  const alpid = pidList.join(",");
  const trackDescription = status
    ? trimmedDesc
    : `${alsku} put unhold and show in inventory. User Description:${trimmedDesc}`;

  try {
    await addUserTrackTx(q, {
      product_id: alpid,
      action: status ? "hold" : "unhold",
      date: now,
      description: trackDescription,
      company: companyId,
      user: userId,
    });
  } catch (err) {
    return { ok: false, message: err.message || String(err) };
  }

  scheduleImmediateProductSync({ reason: status ? "hold" : "unhold", userId });
  return { ok: true, message: "Hold updated successfully" };
}

/**
 * Port of outwardModel::getHoldDetail — outwardModel.php L3205–3215.
 */
async function getHoldDetail(productId) {
  const q = (sql, values = []) => helper.query(sql, values);
  const row = await holdRepository.getHoldByProductId(q, productId);
  if (!row) return null;
  const user_name = await holdRepository.getUserName(q, row.user);
  return { ...row, user_name };
}

function normalizeHoldIds(body) {
  let ids = body?.ids;
  if (typeof ids === "string") {
    ids = ids.split(",").map((s) => s.trim()).filter(Boolean);
  }
  if (!Array.isArray(ids)) return [];
  return ids.map((id) => parseInt(id, 10)).filter((n) => n > 0);
}

/**
 * Port of outwardModel::updateOutward — product returns, box splits, history, acc_transaction sync.
 */
async function updateOutward(rawPost) {
  const post = { ...rawPost };
  const id = parseInt(post.id, 10);
  if (!id) return { ok: false, message: "Invalid id" };

  try {
    return await withTransaction(async (q) => {
      const rows = await q("SELECT * FROM dai_outward WHERE id = ?", [id]);
      if (!rows.length) return { ok: false, message: "Record not found" };
      const existing = rows[0];
      const otype = existing.type;
      const companyId = existing.company || DEFAULT_COMPANY_ID;

      const saleProducts = String(post.sproducts || existing.products || "")
        .split(",")
        .filter(Boolean);
      const productList = Array.isArray(post.products) ? post.products : [];

      const recordMap = {};
      if (productList.length) {
        productList.forEach((p) => {
          if (!p.id) return;
          recordMap[p.id] = {
            id: p.id,
            sku: p.sku,
            polish_pcs: p.polish_pcs ?? p.polishPcs,
            polish_carat: p.polish_carat ?? p.polishCarat,
            sell_price: p.sell_price ?? p.sellPrice ?? p.price,
            sell_amount: p.sell_amount ?? p.sellAmount ?? p.amount,
            price: p.price ?? p.sell_price,
            amount: p.amount ?? p.sell_amount,
            group_type: p.group_type ?? p.groupType,
          };
        });
      } else if (post.record && typeof post.record === "object") {
        Object.assign(recordMap, post.record);
      }

      const keptIds = productList.map((p) => String(p.id)).filter(Boolean);
      const headerParty = post.party != null ? String(post.party) : existing.party;
      const headerRef = post.reference ?? existing.reference;
      const headerInvoice = post.invoiceno ?? existing.invoiceno;
      const headerNarration = post.narretion ?? post.narration ?? existing.narretion;

      const lookupCompanyIds = await resolveLookupCompanyIds(companyId);

      for (const pidStr of saleProducts) {
        if (!pidStr || keptIds.includes(pidStr)) continue;
        const pid = parseInt(pidStr, 10);
        const pdata = await getProductDetail(q, pid, lookupCompanyIds);
        if (!pdata) continue;

        if (pdata.outward_parent && pdata.outward_parent !== 0) {
          const edata = await getProductDetail(q, pdata.outward_parent, lookupCompanyIds);
          if (edata) {
            const parentPcs =
              edata.group_type === "box"
                ? (Number(edata.polish_pcs) || 0) + (Number(pdata.polish_pcs) || 0)
                : Number(edata.polish_pcs) || 0;
            const parentCarat = (Number(edata.polish_carat) || 0) + (Number(pdata.polish_carat) || 0);
            const parentPrice = Number(edata.price) || 0;
            const parentAmount = Number((parentCarat * parentPrice).toFixed(2));
            await q(`UPDATE ${TABLE_PRODUCT} SET polish_pcs=?, polish_carat=?, amount=?, outward='' WHERE id = ?`, [
              parentPcs,
              parentCarat,
              parentAmount,
              edata.id,
            ]);
            await addHistoryTx(q, {
              product_id: edata.id,
              action: `${otype}_return`,
              party: headerParty,
              narretion: headerNarration,
              date: new Date().toISOString().slice(0, 19).replace("T", " "),
              description: `Stone ${otype} return with reference no is ${headerRef}`,
              pcs: pdata.polish_pcs,
              carat: pdata.polish_carat,
              balance_pcs: parentPcs,
              balance_carat: parentCarat,
              amount: pdata.sell_amount == 0 ? pdata.amount : pdata.sell_amount,
              price: pdata.sell_price == 0 ? pdata.price : pdata.sell_price,
              sku: pdata.sku,
              type: "cr",
              invoice: headerInvoice,
              entry_from: "outward",
              entryno: id,
              user: existing.user || DEFAULT_USER_ID,
            });
          }
          await q(
            `UPDATE ${TABLE_PRODUCT} SET outward = '', visibility = 0, outward_parent = 0, site_upload = 0, rapnet_upload = 0 WHERE id = ?`,
            [pid]
          );
        } else {
          await q(
            `UPDATE ${TABLE_PRODUCT} SET outward = '', site_upload = 0, rapnet_upload = 0 WHERE id = ?`,
            [pid]
          );
          await addHistoryTx(q, {
            product_id: pid,
            action: `${otype}_return`,
            party: headerParty,
            narretion: headerNarration,
            date: new Date().toISOString().slice(0, 19).replace("T", " "),
            description: `Stone ${otype} return with reference no is ${headerRef}`,
            pcs: pdata.polish_pcs,
            carat: pdata.polish_carat,
            balance_pcs: pdata.polish_pcs,
            balance_carat: pdata.polish_carat,
            amount: pdata.sell_amount == 0 ? pdata.amount : pdata.sell_amount,
            price: pdata.sell_price == 0 ? pdata.price : pdata.sell_price,
            sku: pdata.sku,
            type: "cr",
            invoice: headerInvoice,
            entry_from: "outward",
            entryno: id,
            user: existing.user || DEFAULT_USER_ID,
          });
        }
        await stockMovement.markOutwardItemReturned(q, id, pid, pdata.polish_pcs, pdata.polish_carat).catch(() => {});
      }

      const invoiceDate = formatDateOnly(post.invoicedate || existing.invoicedate || post.date) || new Date().toISOString().slice(0, 10);
      const updatedProductIds = [];
      let amount = 0;

      for (const pdata of Object.values(recordMap)) {
        if (!pdata.sku && !pdata.polish_carat) continue;
        const pid = parseInt(pdata.id, 10);
        if (!pid) continue;

        amount += Number(
          pdata.sell_amount == 0 || pdata.sell_amount == null
            ? pdata.amount || 0
            : pdata.sell_amount
        );

        let Tpcs = 0;
        let Tcarat = 0;
        let BaseData = null;

        if (saleProducts.includes(String(pid))) {
          // EXISTING STONE in the transaction
          const oldData = await getProductDetail(q, pid, lookupCompanyIds);
          if (oldData?.outward_parent) {
            BaseData = await getProductDetail(q, oldData.outward_parent, lookupCompanyIds);
            if (BaseData?.group_type === "box") {
              Tpcs = (Number(oldData.polish_pcs) || 0) - (Number(pdata.polish_pcs) || 0);
              BaseData.polish_pcs = (Number(BaseData.polish_pcs) || 0) + Tpcs;
            }
            Tcarat = (Number(oldData.polish_carat) || 0) - (Number(pdata.polish_carat) || 0);
            BaseData.polish_carat = (Number(BaseData.polish_carat) || 0) + Tcarat;

            if (BaseData && BaseData.id) {
              const baseValues = helper.updateString({
                polish_pcs: BaseData.polish_pcs,
                polish_carat: BaseData.polish_carat,
                onhand_pcs: BaseData.polish_pcs,
                onhand_carat: BaseData.polish_carat,
              });
              if (baseValues) {
                await q(`UPDATE ${TABLE_PRODUCT} SET ${baseValues} WHERE id = ?`, [BaseData.id]);
              }
            }
          }

          const sprice = Number(pdata.sell_price || pdata.price || oldData?.sell_price || oldData?.price || 0);
          const samount = Number((pdata.sell_amount || pdata.amount || (sprice * Number(pdata.polish_carat || oldData?.polish_carat || 0))).toFixed(2));

          const productUpdate = {
            polish_pcs: pdata.polish_pcs,
            polish_carat: pdata.polish_carat,
            sell_price: sprice,
            sell_amount: samount,
            price: pdata.price,
            amount: pdata.amount,
            sku: pdata.sku,
            outward: otype,
            site_upload: 0,
            rapnet_upload: 0,
          };
          if (otype === "memo" || otype === "consign") {
            productUpdate.memo_pcs = pdata.polish_pcs;
            productUpdate.memo_carat = pdata.polish_carat;
          } else if (otype === "sale" || otype === "export") {
            productUpdate.sold_pcs = pdata.polish_pcs;
            productUpdate.sold_carat = pdata.polish_carat;
          }
          const values = helper.updateString(productUpdate);
          if (values) await q(`UPDATE ${TABLE_PRODUCT} SET ${values} WHERE id = ?`, [pid]);
          updatedProductIds.push(pid);

          // Update line item in dai_outward_item including pcs and carat
          await q(
            `UPDATE dai_outward_item SET pcs = ?, carat = ?, price = ?, amount = ?, party = ?, reference = ?, invoice_no = ? WHERE outward_id = ? AND product_id = ?`,
            [Number(pdata.polish_pcs) || 0, Number(pdata.polish_carat) || 0, sprice, samount, headerParty, headerRef, headerInvoice, id, pid]
          ).catch(() => {});

          // Only write to dai_history if price or carat actually changed
          const priceChanged = oldData && sprice && Number(oldData.sell_price || oldData.price) !== sprice;
          const caratChanged = oldData && Number(pdata.polish_carat) && Number(oldData.polish_carat) !== Number(pdata.polish_carat);
          if (priceChanged || caratChanged) {
            await addHistoryTx(q, {
              product_id: pid,
              action: otype,
              type: "dr",
              description: `Stone updated in ${otype} (Invoice: ${headerInvoice})`,
              party: headerParty,
              narretion: headerNarration,
              date: invoiceDate,
              pcs: pdata.polish_pcs,
              carat: pdata.polish_carat,
              amount: samount,
              price: sprice,
              sku: pdata.sku || oldData?.sku,
              invoice: headerInvoice,
              entry_from: "outward",
              entryno: id,
              user: existing.user || DEFAULT_USER_ID,
            });
          }
        } else {
          // NEWLY ADDED STONE in the transaction
          const oldData = await getProductDetail(q, pid, lookupCompanyIds);
          if (
            oldData &&
            (oldData.group_type === "box" || oldData.group_type === "parcel")
          ) {
            const line = await separateSale(q, pdata, oldData, otype, {
              ...post,
              party: headerParty,
              narretion: headerNarration,
              invoiceno: headerInvoice,
              reference: headerRef,
              company: companyId,
              user: post.user ?? DEFAULT_USER_ID,
            });
            if (line && line.productId) {
              await stockMovement.insertOutwardItem(q, {
                company: oldData?.company || companyId,
                outward_id: id,
                product_id: line.productId,
                sku: line.sku,
                party: headerParty || "",
                outward_type: otype,
                pcs: line.pcs,
                carat: line.carat,
                price: line.price,
                amount: line.amount,
                balance_pcs: line.balance_pcs,
                balance_carat: line.balance_carat,
                entry_date: invoiceDate,
                invoice_no: headerInvoice,
                reference: headerRef || "",
                narretion: headerNarration || "",
                status: existing.status || (otype === "memo" ? "on_memo" : otype === "sale" ? "on_sale" : otype),
                user: existing.user || DEFAULT_USER_ID,
              });
              updatedProductIds.push(line.productId);
              continue;
            }
            return { ok: false, message: "Failed to process box/parcel outward line" };
          }

          // Single stone outward movement
          const movePcs = Math.max(1, Number(pdata.polish_pcs || oldData?.polish_pcs || 1));
          const moveCarat = Number(pdata.polish_carat || oldData?.polish_carat || 0);
          const sprice = Number(pdata.sell_price || pdata.price || oldData?.sell_price || oldData?.price || 0);
          const samount = Number((pdata.sell_amount || pdata.amount || (sprice * moveCarat)).toFixed(2));
          const stoneCompanyId = oldData?.company || companyId;

          const bal = await stockMovement.applyOutwardQty(q, pid, otype, movePcs, moveCarat);
          const isFullOut = (Number(bal.onhand_carat) || 0) <= 0.0001 && (Number(bal.onhand_pcs) || 0) <= 0.0001;

          await q(
            `UPDATE ${TABLE_PRODUCT} SET polish_pcs = ?, polish_carat = ?, sell_price = ?, sell_amount = ?, outward = ?, site_upload = 0, rapnet_upload = 0 WHERE id = ?`,
            [pdata.polish_pcs, pdata.polish_carat, sprice, samount, isFullOut ? otype : '', pid]
          );
          updatedProductIds.push(pid);

          await stockMovement.insertOutwardItem(q, {
            company: stoneCompanyId,
            outward_id: id,
            product_id: pid,
            sku: pdata.sku || oldData?.sku,
            party: headerParty || "",
            outward_type: otype,
            pcs: movePcs,
            carat: moveCarat,
            price: sprice,
            amount: samount,
            balance_pcs: bal.onhand_pcs,
            balance_carat: bal.onhand_carat,
            entry_date: invoiceDate,
            invoice_no: headerInvoice,
            reference: headerRef || "",
            narretion: headerNarration || "",
            status: existing.status || (otype === "memo" ? "on_memo" : otype === "sale" ? "on_sale" : otype),
            user: existing.user || DEFAULT_USER_ID,
          });

          await addHistoryTx(q, {
            product_id: pid,
            action: otype,
            type: "dr",
            description: `Stone ${otype} with reference no is ${headerRef || headerInvoice || ""}`,
            party: headerParty,
            narretion: headerNarration,
            date: invoiceDate,
            pcs: movePcs,
            carat: moveCarat,
            balance_pcs: bal.onhand_pcs,
            balance_carat: bal.onhand_carat,
            amount: samount,
            price: sprice,
            sku: pdata.sku || oldData?.sku,
            invoice: headerInvoice,
            entry_from: "outward",
            entryno: id,
            user: existing.user || DEFAULT_USER_ID,
          });

          await logAuditInTx(q, {
            actionType: otype === "sale" ? "STOCK_OUT" : "UPDATE",
            moduleName: "Diamond Stock",
            recordId: pid,
            recordReference: pdata.sku || oldData?.sku,
            description: `Inventory ${otype} — ${pdata.sku || oldData?.sku} added to ${otype} (invoice ${headerInvoice || headerRef || "—"})`,
            companyId: stoneCompanyId,
          }).catch(() => {});
        }

        if (BaseData) {
          delete BaseData.record;
          const baseValues = helper.updateString(BaseData);
          if (baseValues) {
            await q(`UPDATE ${TABLE_PRODUCT} SET ${baseValues} WHERE id = ?`, [BaseData.id]);
          }
          if (Tcarat !== 0) {
            await addHistoryTx(q, {
              product_id: BaseData.id,
              action: Tcarat < 0 ? otype : `${otype}_return`,
              type: Tcarat < 0 ? "dr" : "cr",
              description:
                Tcarat < 0
                  ? `Stone ${otype} with reference no is ${headerRef}`
                  : `Stone ${otype} return with reference no is ${headerRef}`,
              party: headerParty,
              narretion: headerNarration,
              date: invoiceDate,
              pcs: Math.abs(Tpcs),
              carat: Math.abs(Tcarat),
              amount: pdata.sell_amount == 0 ? pdata.amount : pdata.sell_amount,
              price: pdata.sell_price == 0 ? pdata.price : pdata.sell_price,
              sku: BaseData.sku,
              invoice: headerInvoice,
              entry_from: "outward",
              entryno: id,
              user: existing.user || DEFAULT_USER_ID,
            });
          }
        }
      }

      const finalProductIds = updatedProductIds.length
        ? updatedProductIds
        : keptIds.map((x) => parseInt(x, 10)).filter(Boolean);

      if (!finalProductIds.length) {
        for (const pid of saleProducts) {
          const p = await getProductDetail(q, parseInt(pid, 10), lookupCompanyIds);
          if (p) amount += Number(p.sell_amount || p.amount || 0);
        }
      }

      if (post.shipping_charge) {
        amount += Number(post.shipping_charge) || 0;
      }

      const paidAmount = Number(post.paid_amount ?? existing.paid_amount ?? 0);
      const finalAmount = amount;
      const dueAmount = finalAmount - paidAmount;

      const skuList = [];
      for (const ps of finalProductIds) {
        const skuData = await getProductDetail(q, ps, lookupCompanyIds);
        if (skuData?.sku) skuList.push(skuData.sku);
      }

      const productsCsv = finalProductIds.join(",");
      const status = finalProductIds.length ? existing.status : `close_${otype}`;

      const headerUpdate = {
        place: post.place ?? existing.place,
        date: formatDateOnly(post.date) ?? existing.date,
        reference: headerRef,
        invoicedate: formatDateOnly(post.invoicedate) ?? existing.invoicedate,
        terms: post.terms ?? existing.terms,
        duedate: formatDateOnly(post.duedate) ?? existing.duedate,
        party: headerParty,
        other_party: post.other_party != null ? String(post.other_party) : existing.other_party,
        paid_amount: paidAmount,
        final_amount: finalAmount,
        due_amount: dueAmount,
        narretion: headerNarration,
        products: productsCsv,
        status,
        boc: post.boc ? 1 : 0,
        citi: post.citi ? 1 : 0,
        dbs: post.dbs ? 1 : 0,
        sc: post.sc ? 1 : 0,
        boc_sksm: post.boc_sksm ? 1 : 0,
        citi_sksm: post.citi_sksm ? 1 : 0,
        shipping_name: post.shipping_name != null ? String(post.shipping_name) : (existing.shipping_name || ""),
        origin_of: post.origin_of != null ? String(post.origin_of) : (existing.origin_of || ""),
        shipping_charge: post.shipping_charge != null ? toNum(post.shipping_charge) : toNum(existing.shipping_charge),
        cif: post.cif != null ? String(post.cif) : (existing.cif || ""),
      };

      // Optional Venya columns — only if present on this DB
      await ensureSelectedBanksColumn(q);
      const outwardCols = await getOutwardTableColumns(q);
      if (outwardCols.includes("selected_banks")) {
        headerUpdate.selected_banks = post.selected_banks
          ? (typeof post.selected_banks === "object" ? JSON.stringify(post.selected_banks) : String(post.selected_banks))
          : (existing.selected_banks || null);
      }
      if (outwardCols.includes("manufacture_origin")) {
        headerUpdate.manufacture_origin =
          post.manufacture_origin != null
            ? String(post.manufacture_origin)
            : (existing.manufacture_origin || "");
      }
      if (outwardCols.includes("vat_percent")) {
        headerUpdate.vat_percent = post.vat_percent != null ? toNum(post.vat_percent) : toNum(existing.vat_percent);
      }
      if (outwardCols.includes("vat_amount")) {
        headerUpdate.vat_amount = post.vat_amount != null ? toNum(post.vat_amount) : toNum(existing.vat_amount);
      }

      const safeHeader = filterRowToExistingColumns(headerUpdate, outwardCols);
      const headerValues = helper.updateString(safeHeader);
      await q(`UPDATE dai_outward SET ${headerValues} WHERE id = ?`, [id]);

      await q(
        "UPDATE acc_transaction SET party = ?, other_party = ? WHERE type = 'cr' AND sale_id = ?",
        [headerParty, headerUpdate.other_party, id]
      );

      await addUserTrackTx(q, {
        product_id: productsCsv,
        action: otype,
        date: new Date().toISOString().slice(0, 19).replace("T", " "),
        description: `${otype} Updated with ${skuList.join(",")} of Outward id ${id}`,
        company: companyId,
        user: post.user ?? DEFAULT_USER_ID,
      });

      const isStatusOnlyTransition =
        String(existing.status || "").toLowerCase() === "on_sale" &&
        String(status || "").toLowerCase() === "close_sale" &&
        Number(existing.final_amount || 0) === Number(finalAmount || 0) &&
        String(existing.party || "") === String(headerParty || "");

      await stockPostingService.postOutward(q, {
        outwardId: id,
        companyId,
        userId: post.user ?? DEFAULT_USER_ID,
        mode: isStatusOnlyTransition ? "status_change" : "edit",
      });

      return { ok: true, message: "Updated successfully" };
    });
  } catch (error) {
    console.error("updateOutward error:", error);
    return { ok: false, message: error.message || "Update failed" };
  }
}

module.exports = {
  sendTo,
  mapRequestBody,
  validateProductsForMemo,
  validateProductsForMemoSale,
  getProductDetail,
  getIncrementEntry,
  withTransaction,
  holdProducts,
  getHoldDetail,
  normalizeHoldIds,
  updateOutward,
  separateSale,
};
