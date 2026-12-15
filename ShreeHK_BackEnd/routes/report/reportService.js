const connection = require("../../connection.js");
const productHelper = require("../../productHelper.js");
const moment = require("moment");
const { auditQuery } = require("../../services/auditDb.js");
const { metaQuery, databaseExists } = require("../../tenantHelper.js");

const queryAsync = (sql, values = []) =>
  new Promise((resolve, reject) => {
    connection.query(sql, values, (err, rows) => (err ? reject(err) : resolve(rows)));
  });

let boxHistoryTableExists = null;

async function hasBoxHistoryTable() {
  if (boxHistoryTableExists !== null) return boxHistoryTableExists;
  try {
    const rows = await queryAsync(
      `SELECT 1 AS ok FROM information_schema.tables
       WHERE table_schema = DATABASE() AND table_name = 'dai_boxhistory' LIMIT 1`
    );
    boxHistoryTableExists = rows.length > 0;
  } catch {
    boxHistoryTableExists = false;
  }
  return boxHistoryTableExists;
}

async function getBoxHistoryByProductId(productId) {
  try {
    if (!(await hasBoxHistoryTable())) return [];
    return await queryAsync(
      "SELECT * FROM dai_boxhistory WHERE product_id = ? ORDER BY id",
      [productId]
    );
  } catch (err) {
    if (err.code === "ER_NO_SUCH_TABLE") {
      boxHistoryTableExists = false;
      return [];
    }
    throw err;
  }
}

async function getTransferHistory({ sku, companyId, fromDate, toDate }) {
  if (await hasBoxHistoryTable()) {
    let sql = `SELECT bh.*, p.sku FROM dai_boxhistory bh
      LEFT JOIN dai_product p ON p.id = bh.product_id WHERE 1=1`;
    const values = [];
    if (companyId && Number(companyId) > 0) {
      sql += " AND p.company = ?";
      values.push(companyId);
    }
    if (sku) {
      sql += " AND p.sku = ?";
      values.push(sku);
    }
    if (fromDate) {
      sql += " AND bh.date >= ?";
      values.push(fromDate);
    }
    if (toDate) {
      sql += " AND bh.date <= ?";
      values.push(toDate);
    }
    sql += " ORDER BY bh.id DESC LIMIT 500";

    try {
      const rows = await queryAsync(sql, values);
      if (rows && rows.length > 0) return rows;
    } catch (err) {
      if (err.code === "ER_NO_SUCH_TABLE") {
        boxHistoryTableExists = false;
      } else {
        throw err;
      }
    }
  }

  // Fallback / main store in dai_history
  let sql = `SELECT h.*, COALESCE(h.sku, p.sku) AS sku FROM dai_history h
    LEFT JOIN dai_product p ON p.id = h.product_id WHERE 1=1`;
  const values = [];
  if (companyId && Number(companyId) > 0) {
    sql += " AND p.company = ?";
    values.push(companyId);
  }
  if (sku) {
    sql += " AND (h.sku = ? OR p.sku = ?)";
    values.push(sku, sku);
  }
  if (fromDate) {
    sql += " AND h.date >= ?";
    values.push(fromDate);
  }
  if (toDate) {
    sql += " AND h.date <= ?";
    values.push(toDate);
  }
  sql += " ORDER BY h.id DESC LIMIT 500";

  try {
    return await queryAsync(sql, values);
  } catch (err) {
    throw err;
  }
}

const getCompanyId = (req) => {
  if (req && typeof req === "object") {
    if (req.companyId != null && Number(req.companyId) > 0) return Number(req.companyId);
    if (req.user && req.user.companyId != null && Number(req.user.companyId) > 0) return Number(req.user.companyId);
    if (req.headers && req.headers["x-company-id"] != null && Number(req.headers["x-company-id"]) > 0) {
      return Number(req.headers["x-company-id"]);
    }
  }
  const n = Number(req);
  return n > 0 ? n : 0;
};
const getUserId = (req) => Number(req.user?.user_id) || 1;
const hideUser16 = (userId) => userId !== 16 && userId !== 1;
/** Exclude system user 16 but keep rows with NULL user (older outward history). */
const HISTORY_HIDE_USER16_SQL = " AND (user IS NULL OR user <> 16)";

/** Mirrors PHP Helper::getStoneAction() */
const STONE_ACTION_LABELS = {
  import: "Import",
  in_import: "In Import",
  purchase: "Purchase",
  purchase_return: "Purchase Return",
  lab: "Send To Lab",
  lab_return: "Lab Return",
  memo: "Memo",
  in_memo: "In Memo",
  sale: "Sale",
  sale_return: "Sale Return",
  sale_close: "Sale Close",
  close_memo: "Memo Close",
  close_lab: "Lab Close",
  memo_return: "Memo Return",
  memo_close: "Memo Close",
  lab_close: "Lab Close",
  hold: "Hold",
  unhold: "Unhold",
  price_change: "Price Change",
  unboxing: "Box → Single",
  boxing: "Boxing",
  to_box: "Single → Box",
  box_add: "Single → Box",
  from_box: "Box → Single",
  parcel_add: "Single → Parcel",
  from_parcel: "Parcel → Single",
  export: "Export",
  export_close: "Export Close",
  consign: "Consignment",
  in_consign: "In Consign",
  consign_return: "Consign Return",
  consign_close: "Consign Close",
  sku_change: "Sku Change",
  purchase_delete: "Purchase Delete",
  close_sale: "Sale Close",
  stone_update: "Stone Update",
  remark_change: "Remark Changed",
};

function queryPool(pool, sql, values = []) {
  return new Promise((resolve, reject) => {
    pool.query(sql, values, (err, rows) => (err ? reject(err) : resolve(rows || [])));
  });
}

function isBlankHistoryUser(user) {
  return user == null || String(user).trim() === "" || String(user).trim() === "0";
}

function resolveHistoryUserName(h, userMap = {}) {
  const fromMap =
    userMap[h.user] ||
    userMap[String(h.user)] ||
    userMap[Number(h.user)] ||
    "";
  const existing =
    h.updated_by && String(h.updated_by).trim() !== "—"
      ? String(h.updated_by).trim()
      : "";
  const raw =
    (existing ? (userMap[existing] || userMap[existing.toLowerCase()] || existing) : "") ||
    (h.user_name && (userMap[String(h.user_name).trim()] || userMap[String(h.user_name).trim().toLowerCase()] || String(h.user_name).trim())) ||
    fromMap ||
    (!isBlankHistoryUser(h.user) ? `User #${h.user}` : "");
  return String(raw || "").trim() || "—";
}

/** When dai_history.user is NULL (old sale/memo bugs), recover from outward/inward invoice. */
async function backfillHistoryUsers(history) {
  const need = (history || []).filter((h) => isBlankHistoryUser(h.user) && h.invoice);
  if (!need.length) return history || [];

  const invoices = [...new Set(need.map((h) => String(h.invoice).trim()).filter(Boolean))];
  if (!invoices.length) return history;

  const placeholders = invoices.map(() => "?").join(",");
  const byInvoice = {};
  try {
    const outRows = await queryAsync(
      `SELECT invoiceno, user FROM dai_outward
       WHERE invoiceno IN (${placeholders}) AND user IS NOT NULL AND user <> 0
       ORDER BY id DESC`,
      invoices
    );
    (outRows || []).forEach((r) => {
      const key = String(r.invoiceno || "").trim();
      if (key && byInvoice[key] == null) byInvoice[key] = r.user;
    });
  } catch (_) {
    /* ignore */
  }
  try {
    const inRows = await queryAsync(
      `SELECT invoiceno, user FROM dai_inward
       WHERE invoiceno IN (${placeholders}) AND user IS NOT NULL AND user <> 0
       ORDER BY id DESC`,
      invoices
    );
    (inRows || []).forEach((r) => {
      const key = String(r.invoiceno || "").trim();
      if (key && byInvoice[key] == null) byInvoice[key] = r.user;
    });
  } catch (_) {
    /* ignore */
  }

  const patched = [];
  for (const h of history) {
    if (!isBlankHistoryUser(h.user)) {
      patched.push(h);
      continue;
    }
    const key = String(h.invoice || "").trim();
    const recovered = key ? byInvoice[key] : null;
    if (recovered == null) {
      patched.push(h);
      continue;
    }
    patched.push({ ...h, user: recovered });
    if (h.id != null) {
      try {
        await queryAsync(
          `UPDATE dai_history SET user = ?
           WHERE id = ? AND (user IS NULL OR user = 0 OR user = '')`,
          [recovered, h.id]
        );
      } catch (_) {
        /* non-fatal */
      }
    }
  }
  return patched;
}

function mapStoneHistoryRows(history, partyMap, userMap = {}, isContainer = false, stoneDetail = null) {
  let runningPcs = 0;
  let runningCarat = 0;

  // Initialize runningPrice from the FIRST chronological history entry that has an explicit price,
  // so that previous history rows always preserve their historical price and never get retroactively overwritten by future price changes.
  let initialHistoryPrice = 0;
  for (const item of (history || [])) {
    if (item.price != null && item.price !== "" && Number(item.price) > 0) {
      initialHistoryPrice = Number(item.price);
      break;
    }
  }
  let runningPrice = initialHistoryPrice > 0 ? initialHistoryPrice : (Number(stoneDetail?.purchase_price) || Number(stoneDetail?.price) || 0);
  let runningAmount = Number(stoneDetail?.amount) || Number(stoneDetail?.purchase_amount) || 0;

  return history.map((h, idx) => {
    const pcs = Math.abs(Number(h.pcs) || 0);
    const carat = Math.abs(Number(h.carat) || 0);
    const act = String(h.action || "").toLowerCase().trim();
    const type = String(h.type || "").toLowerCase().trim();
    const isCredit = isContainer
      ? [
          "import",
          "in_import",
          "purchase",
          "in_memo",
          "in_consign",
          "memo_return",
          "sale_return",
          "lab_return",
          "consign_return",
          "hold",
          "unhold",
          "price_change",
          "boxing",
          "box_add",
          "to_box",
          "parcel_add",
          "sku_change",
          "stone_update",
          "remark_change",
        ].includes(act) ||
        (act === "inter_transfer" && type === "cr") ||
        type === "cr"
      : [
          "import",
          "in_import",
          "purchase",
          "in_memo",
          "in_consign",
          "memo_return",
          "sale_return",
          "lab_return",
          "consign_return",
          "hold",
          "unhold",
          "price_change",
          "unboxing",
          "from_box",
          "from_parcel",
          "sku_change",
          "stone_update",
          "remark_change",
        ].includes(act) ||
        (act === "inter_transfer" && type === "cr") ||
        type === "cr";

    let balPcs = h.balance_pcs;
    let balCarat = h.balance_carat;

    if (balPcs != null && balPcs !== "") {
      runningPcs = Number(balPcs);
    } else {
      runningPcs = isCredit ? (idx === 0 ? pcs : runningPcs + pcs) : Math.max(0, runningPcs - pcs);
      balPcs = runningPcs;
    }

    if (balCarat != null && balCarat !== "") {
      runningCarat = Number(balCarat);
    } else {
      runningCarat = isCredit
        ? (idx === 0 ? carat : Number((runningCarat + carat).toFixed(3)))
        : Math.max(0, Number((runningCarat - carat).toFixed(3)));
      balCarat = runningCarat;
    }

    let diffList = h.diff_list;
    if (!diffList || !diffList.length) {
      diffList = extractDiffsFromDesc(h.description);
    }

    // Track price changes from diffList (e.g. price edit in stone_update or price_change)
    const priceDiff = (diffList || []).find(
      (d) => String(d.field || "").toLowerCase() === "price"
    );
    if (priceDiff && priceDiff.new) {
      const pVal = Number(String(priceDiff.new).replace(/[^0-9.]/g, ""));
      if (Number.isFinite(pVal) && pVal > 0) {
        runningPrice = pVal;
      }
    } else if (act === "price_change") {
      const pMatch = String(h.description || "").match(/New Price\s*:\s*([\d.]+)/i);
      if (pMatch && Number(pMatch[1]) > 0) {
        runningPrice = Number(pMatch[1]);
      }
    }

    const hasExplicitPrice = h.price != null && h.price !== "" && Number(h.price) > 0;
    if (hasExplicitPrice) {
      if (!["box_add", "unboxing", "to_box", "from_box", "parcel_add", "from_parcel"].includes(act)) {
        runningPrice = Number(h.price);
      }
    }

    let rowPrice = hasExplicitPrice ? Number(h.price) : null;
    if (!rowPrice && Number(h.amount) > 0 && carat > 0 && ["box_add", "unboxing", "to_box", "from_box", "parcel_add", "from_parcel"].includes(act)) {
      rowPrice = Number((Number(h.amount) / carat).toFixed(2));
    }
    if (!rowPrice) {
      rowPrice = runningPrice > 0
        ? runningPrice
        : (Number(stoneDetail?.price) || Number(stoneDetail?.purchase_price) || null);
    }

    if (runningPrice === 0 && rowPrice > 0) {
      runningPrice = rowPrice;
    }

    const hasExplicitAmount = h.amount != null && h.amount !== "" && Number(h.amount) > 0;
    let rowAmount = null;

    if (hasExplicitAmount) {
      rowAmount = Number(h.amount);
      runningAmount = rowAmount;
    } else {
      // Calculate amount for non-movement actions or rows where amount was missing (e.g. hold, unhold, stone_update, remark_change)
      const effectiveCarat = balCarat > 0
        ? balCarat
        : (carat > 0 ? carat : (Number(stoneDetail?.polish_carat) || 0));
      if (effectiveCarat > 0 && rowPrice > 0) {
        rowAmount = Number((effectiveCarat * rowPrice).toFixed(2));
      } else if (runningAmount > 0) {
        rowAmount = runningAmount;
      } else if (stoneDetail?.amount != null && Number(stoneDetail.amount) > 0) {
        rowAmount = Number(stoneDetail.amount);
      }
    }

    return {
      ...h,
      balance_pcs: balPcs,
      balance_carat: balCarat,
      price: rowPrice,
      amount: rowAmount,
      party_name: partyMap[h.party] || h.party || "",
      action_label: STONE_ACTION_LABELS[h.action] || h.action,
      updated_by: resolveHistoryUserName(h, userMap),
      diff_list: diffList && diffList.length ? diffList : undefined,
    };
  });
}

/**
 * Flexible memo lookup helper that matches exact invoice, stripped prefix, or numeric key.
 */
function findMemoInLedger(memoLedger, memoRef) {
  if (!memoRef || !memoLedger) return null;
  const rawKey = String(memoRef).trim().toLowerCase();
  if (memoLedger.has(rawKey)) return memoLedger.get(rawKey);

  const cleanKey = rawKey.replace(/^memo\s*#?\s*/i, "").trim();
  if (memoLedger.has(cleanKey)) return memoLedger.get(cleanKey);

  for (const [k, entry] of memoLedger.entries()) {
    if (k === cleanKey) return entry;
    const strippedK = k.replace(/^[a-z0-9]+-/i, "");
    const strippedClean = cleanKey.replace(/^[a-z0-9]+-/i, "");
    if (strippedK && strippedClean && strippedK === strippedClean) return entry;
  }

  const numMatch = cleanKey.match(/\d+$/);
  if (numMatch) {
    const num = numMatch[0];
    for (const [k, entry] of memoLedger.entries()) {
      const entryNum = k.match(/\d+$/);
      if (entryNum && entryNum[0] === num) return entry;
    }
  }

  return null;
}

/**
 * Comprehensive Memo Lifecycle & Stock Movement Enrichment.
 * Tracks every memo invoice: issued carat/pcs, returned, sold from memo, and remaining pending balance.
 * Enriches Memo rows with their full resolution, and Return/Sale rows with direct parent links.
 * Distinguishes initial purchase vs subsequent inward additions to the same SKU.
 */
function enrichMemoReturnContext(history, memoRefMap = {}, voucherStonesMap = {}) {
  const rows = Array.isArray(history) ? history : [];

  // Pass 1: Build the complete ledger for every memo invoice
  const memoLedger = new Map();

  // First pass: register all outward memo records
  rows.forEach((h, idx) => {
    const act = String(h.action || "").toLowerCase().trim();
    const inv = String(h.invoice || "").trim();
    const pcs = Math.abs(Number(h.pcs) || 0);
    const carat = Math.abs(Number(h.carat) || 0);
    const key = inv ? inv.toLowerCase() : "";

    if (!key) return;

    if (act === "memo" || act === "consign" || act === "in_memo" || act === "in_consign") {
      if (!memoLedger.has(key)) {
        memoLedger.set(key, {
          invoice: inv,
          party_name: h.party_name || h.party || "",
          party: h.party,
          memo_rows: [],
          return_rows: [],
          sale_rows: [],
          total_memo_pcs: 0,
          total_memo_carat: 0,
          total_return_pcs: 0,
          total_return_carat: 0,
          total_sale_pcs: 0,
          total_sale_carat: 0,
        });
      }

      const entry = memoLedger.get(key);
      entry.memo_rows.push({
        id: h.id,
        row_index: idx,
        pcs,
        carat,
        date: h.date,
        invoice: inv,
        party: h.party_name || h.party,
      });
      entry.total_memo_pcs += pcs;
      entry.total_memo_carat = Number((entry.total_memo_carat + carat).toFixed(3));
      if (h.party_name) entry.party_name = h.party_name;
    }
  });

  // Second pass: track returns and sales linked to their parent memos
  rows.forEach((h, idx) => {
    const act = String(h.action || "").toLowerCase().trim();
    const inv = String(h.invoice || "").trim();
    const pcs = Math.abs(Number(h.pcs) || 0);
    const carat = Math.abs(Number(h.carat) || 0);
    const key = inv ? inv.toLowerCase() : "";

    if (act === "memo_return" || act === "consign_return") {
      let targetEntry = key ? findMemoInLedger(memoLedger, key) : null;
      if (!targetEntry) {
        const descMatch = String(h.description || "").match(/(?:from|against|of)?\s*Memo\s*#?\s*([A-Za-z0-9_-]+)/i);
        if (descMatch) {
          targetEntry = findMemoInLedger(memoLedger, descMatch[1]);
        }
      }
      if (!targetEntry) {
        const partyStr = String(h.party_name || h.party || "").trim().toLowerCase();
        const precedingPartyMemos = [];
        for (const [, entry] of memoLedger.entries()) {
          const entryParty = String(entry.party_name || entry.party || "").trim().toLowerCase();
          const occurredBefore = entry.memo_rows.some((mr) => mr.row_index < idx || mr.id < h.id);
          if (occurredBefore && partyStr && (partyStr === entryParty || entryParty.includes(partyStr) || partyStr.includes(entryParty))) {
            precedingPartyMemos.push(entry);
          }
        }
        if (precedingPartyMemos.length > 0) {
          const withBalance = precedingPartyMemos.filter(
            (e) => (e.total_memo_carat - e.total_return_carat - e.total_sale_carat) > 0.0001
          );
          targetEntry = withBalance.length > 0 ? withBalance[withBalance.length - 1] : precedingPartyMemos[precedingPartyMemos.length - 1];
        }
      }
      if (targetEntry) {
        targetEntry.return_rows.push({
          id: h.id,
          row_index: idx,
          pcs,
          carat,
          date: h.date,
          invoice: inv,
        });
        targetEntry.total_return_pcs += pcs;
        targetEntry.total_return_carat = Number((targetEntry.total_return_carat + carat).toFixed(3));
        h._parent_memo_invoice = targetEntry.invoice;
      }
    } else if (
      act === "sale" ||
      act === "export" ||
      act === "sale_close" ||
      act === "close_sale" ||
      act === "memo_to_sale"
    ) {
      const descLower = String(h.description || "").toLowerCase();
      const mappedMemoInv = memoRefMap && (memoRefMap[inv] || memoRefMap[key]);
      const isExplicitMemoSale =
        descLower.includes("from memo") ||
        descLower.includes("memo to sale") ||
        act === "memo_to_sale" ||
        String(h.narretion || "").toLowerCase().includes("from memo") ||
        Boolean(mappedMemoInv);

      if (isExplicitMemoSale) {
        let parentEntry = null;
        // 0. Exact database reference map from dai_outward / dai_outward_item
        if (mappedMemoInv) {
          parentEntry = findMemoInLedger(memoLedger, mappedMemoInv);
        }

        // 1. Check if description has an explicit memo invoice that exists in memoLedger (and is NOT this sale's invoice)
        if (!parentEntry) {
          const descMemoMatch = String(h.description || "").match(/(?:from|against|of)?\s*Memo\s*#?\s*([A-Za-z0-9_-]+)/i);
          if (descMemoMatch && descMemoMatch[1].toLowerCase() !== key) {
            parentEntry = findMemoInLedger(memoLedger, descMemoMatch[1]);
          }
        }

        // 2. If inv matches a real memo in memoLedger that occurred before this sale
        if (!parentEntry && key) {
          const directMemo = memoLedger.get(key);
          if (directMemo && directMemo.memo_rows.some((mr) => mr.row_index < idx || mr.id < h.id)) {
            parentEntry = directMemo;
          }
        }

        // 3. Match memo for the same party that occurred before this sale
        // When stone had multiple memos: prioritize the most recent preceding memo that still had open balance!
        if (!parentEntry) {
          const partyStr = String(h.party_name || h.party || "").trim().toLowerCase();
          const precedingPartyMemos = [];
          for (const [, entry] of memoLedger.entries()) {
            const entryParty = String(entry.party_name || entry.party || "").trim().toLowerCase();
            const occurredBefore = entry.memo_rows.some((mr) => mr.row_index < idx || mr.id < h.id);
            if (occurredBefore && partyStr && (partyStr === entryParty || entryParty.includes(partyStr) || partyStr.includes(entryParty))) {
              precedingPartyMemos.push(entry);
            }
          }
          if (precedingPartyMemos.length > 0) {
            const withBalance = precedingPartyMemos.filter(
              (e) => (e.total_memo_carat - e.total_return_carat - e.total_sale_carat) > 0.0001
            );
            parentEntry = withBalance.length > 0 ? withBalance[withBalance.length - 1] : precedingPartyMemos[precedingPartyMemos.length - 1];
          }
        }

        // 4. Fallback: if multiple memos exist before this sale, pick the latest open memo
        if (!parentEntry) {
          const precedingMemos = Array.from(memoLedger.values()).filter((e) =>
            e.memo_rows.some((mr) => mr.row_index < idx || mr.id < h.id)
          );
          if (precedingMemos.length === 1) {
            parentEntry = precedingMemos[0];
          } else if (precedingMemos.length > 1) {
            const withBalance = precedingMemos.filter(
              (e) => (e.total_memo_carat - e.total_return_carat - e.total_sale_carat) > 0.0001
            );
            if (withBalance.length > 0) {
              parentEntry = withBalance[withBalance.length - 1];
            } else {
              parentEntry = precedingMemos[precedingMemos.length - 1];
            }
          }
        }

        if (parentEntry) {
          parentEntry.sale_rows.push({
            id: h.id,
            row_index: idx,
            pcs,
            carat,
            date: h.date,
            invoice: inv,
          });
          parentEntry.total_sale_pcs += pcs;
          parentEntry.total_sale_carat = Number((parentEntry.total_sale_carat + carat).toFixed(3));
          h._parent_memo_invoice = parentEntry.invoice;
        }
      }
    }
  });

  // Calculate pending balances and settlement statuses
  for (const [, entry] of memoLedger.entries()) {
    entry.pending_carat = Math.max(
      0,
      Number((entry.total_memo_carat - entry.total_return_carat - entry.total_sale_carat).toFixed(3))
    );
    entry.pending_pcs = Math.max(0, entry.total_memo_pcs - entry.total_return_pcs - entry.total_sale_pcs);
    entry.is_settled = entry.pending_carat <= 0.0001 && entry.pending_pcs <= 0;
    entry.status = entry.is_settled ? "CLOSED" : "OPEN";
  }

  // Pass 2: Enrich every single row with clear lifecycle data and interactive links
  let inwardCount = 0;

  return rows.map((h, idx) => {
    const action = String(h.action || "").toLowerCase().trim();
    const invoice = String(h.invoice || "").trim();
    const invKey = invoice ? invoice.toLowerCase() : "";
    const pcs = Math.abs(Number(h.pcs) || 0);
    const carat = Math.abs(Number(h.carat) || 0);
    const memoInfo = invKey ? memoLedger.get(invKey) : null;
    const existingDesc = String(h.description || "").trim();

    const vsList =
      (voucherStonesMap && (
        voucherStonesMap[invoice] ||
        voucherStonesMap[invKey] ||
        voucherStonesMap[h.entryno] ||
        (h.entryno && voucherStonesMap[String(h.entryno).toLowerCase()]) ||
        voucherStonesMap[h.reference]
      )) || null;

    // 1. Inward / Purchase / Import movements
    if (["import", "in_import", "purchase", "in_memo", "in_consign"].includes(action)) {
      inwardCount++;
      const isInwardAdd = inwardCount > 1;
      let desc = existingDesc;
      if (!desc || desc.toLowerCase().includes("new stone import") || desc.toLowerCase().includes("stock add import")) {
        desc = isInwardAdd
          ? `Additional Stock Inward: +${pcs}pcs / +${carat.toFixed(3)}ct (Ref: ${invoice || h.entryno || "—"}) — Added to existing SKU stock`
          : `Initial Stock Inward (Purchase): +${pcs}pcs / +${carat.toFixed(3)}ct (Ref: ${invoice || h.entryno || "—"})`;
      }
      return {
        ...h,
        description: desc,
        is_inward_addition: isInwardAdd,
        inward_seq: inwardCount,
        action_label: isInwardAdd ? "Stock Addition" : (h.action_label || "Inward Purchase"),
        impacts_onhand_stock: true,
      };
    }

    // 2. Outward Memo / Consign
    if (action === "memo" || action === "consign") {
      let memo_lifecycle = null;
      let desc = existingDesc;
      if (memoInfo) {
        memo_lifecycle = {
          invoice,
          party_name: memoInfo.party_name,
          issued_carat: memoInfo.total_memo_carat,
          issued_pcs: memoInfo.total_memo_pcs,
          returned_carat: memoInfo.total_return_carat,
          returned_pcs: memoInfo.total_return_pcs,
          sold_carat: memoInfo.total_sale_carat,
          sold_pcs: memoInfo.total_sale_pcs,
          pending_carat: memoInfo.pending_carat,
          pending_pcs: memoInfo.pending_pcs,
          status: memoInfo.status,
          is_settled: memoInfo.is_settled,
          linked_returns: memoInfo.return_rows,
          linked_sales: memoInfo.sale_rows,
        };

        const statusNote = memoInfo.is_settled
          ? `[✓ Memo Settled: ${memoInfo.total_return_carat.toFixed(3)}ct Returned, ${memoInfo.total_sale_carat.toFixed(3)}ct Sold]`
          : `[⏳ Active Memo: ${memoInfo.pending_carat.toFixed(3)}ct Pending | ${memoInfo.total_return_carat.toFixed(3)}ct Ret, ${memoInfo.total_sale_carat.toFixed(3)}ct Sold]`;

        if (!existingDesc.includes("[✓ Memo Settled") && !existingDesc.includes("[⏳ Active Memo")) {
          desc = `Outward Memo ${pcs}pcs / ${carat.toFixed(3)}ct to ${h.party_name || h.party || "Party"} (Memo #${invoice}) — ${statusNote}`;
        }
      }

      return {
        ...h,
        description: desc,
        memo_lifecycle,
        voucher_stones: vsList,
        impacts_onhand_stock: true,
      };
    }

    // 3. Return from Memo / Consign
    if (action === "memo_return" || action === "consign_return") {
      let linked_memo = null;
      let desc = existingDesc;
      const parentInv = h._parent_memo_invoice || (memoInfo && memoInfo.memo_rows.length > 0 ? invoice : null);
      const retMemo = parentInv ? findMemoInLedger(memoLedger, parentInv) : memoInfo;

      if (retMemo) {
        const memoInv = retMemo.invoice;
        linked_memo = {
          invoice: memoInv,
          parent_row_id: retMemo.memo_rows[0]?.id || null,
          total_memo_carat: retMemo.total_memo_carat,
          total_memo_pcs: retMemo.total_memo_pcs,
          pending_carat: retMemo.pending_carat,
          status: retMemo.status,
          is_settled: retMemo.is_settled,
        };

        if (!existingDesc.includes("of Memo #") && !existingDesc.includes(`against Memo #${memoInv}`)) {
          desc = `Memo Return ${pcs}pcs / ${carat.toFixed(3)}ct against Memo #${memoInv} (Original: ${retMemo.total_memo_carat.toFixed(3)}ct) — [Memo Left: ${retMemo.pending_carat.toFixed(3)}ct]`;
        }
      }

      return {
        ...h,
        description: desc,
        linked_memo,
        memo_of_pcs: retMemo ? retMemo.total_memo_pcs : null,
        memo_of_carat: retMemo ? retMemo.total_memo_carat : null,
        is_partial_memo_return: retMemo ? retMemo.pending_carat > 0.0001 : false,
        impacts_onhand_stock: true,
      };
    }

    // 4. Sale / Export (check if from memo)
    if (
      action === "sale" ||
      action === "export" ||
      action === "sale_close" ||
      action === "close_sale" ||
      action === "memo_to_sale"
    ) {
      const descLower = existingDesc.toLowerCase();
      const isExplicitMemoSale =
        descLower.includes("from memo") ||
        descLower.includes("memo to sale") ||
        action === "memo_to_sale" ||
        String(h.narretion || "").toLowerCase().includes("from memo") ||
        Boolean(h._parent_memo_invoice);

      const parentInv = h._parent_memo_invoice || (memoInfo && memoInfo.memo_rows.length > 0 ? invoice : null);
      const parentMemo = parentInv ? findMemoInLedger(memoLedger, parentInv) : null;

      if (isExplicitMemoSale && parentMemo) {
        const memoInv = parentMemo.invoice;
        let desc = existingDesc;
        if (!existingDesc.includes(`from Memo #${memoInv}`) || existingDesc.includes(`from Memo #${invoice}`)) {
          desc = `Sold ${pcs}pcs / ${carat.toFixed(3)}ct from Memo #${memoInv} (Original: ${parentMemo.total_memo_carat.toFixed(3)}ct) — [Memo Left: ${parentMemo.pending_carat.toFixed(3)}ct]`;
        }

        return {
          ...h,
          description: desc,
          is_from_memo: true,
          linked_memo: {
            invoice: memoInv,
            parent_row_id: parentMemo.memo_rows[0]?.id || null,
            total_memo_carat: parentMemo.total_memo_carat,
            total_memo_pcs: parentMemo.total_memo_pcs,
            pending_carat: parentMemo.pending_carat,
            status: parentMemo.status,
            is_settled: parentMemo.is_settled,
          },
          impacts_onhand_stock: false,
          memo_invoice: memoInv,
          action_label: "Sale (From Memo)",
          balance_note: `Sold from Memo #${memoInv}. This carat was already debited from on-hand stock when Memo was issued, so B.Carat does not deduct again.`,
        };
      }

      return {
        ...h,
        is_from_memo: false,
        voucher_stones: vsList,
        impacts_onhand_stock: true,
      };
    }

    // 5. Box / Parcel / Container movements
    if (["box_add", "to_box", "boxing"].includes(action)) {
      return {
        ...h,
        action_label: "Single → Box",
        impacts_onhand_stock: false,
      };
    }
    if (["unboxing", "from_box"].includes(action)) {
      return {
        ...h,
        action_label: "Box → Single",
        impacts_onhand_stock: false,
      };
    }
    if (action === "parcel_add") {
      return {
        ...h,
        action_label: "Single → Parcel",
        impacts_onhand_stock: false,
      };
    }
    if (action === "sku_change") {
      return {
        ...h,
        action_label: "SKU Renamed",
        impacts_onhand_stock: false,
      };
    }

    return {
      ...h,
      voucher_stones: vsList || undefined,
      impacts_onhand_stock: !["hold", "unhold", "price_change"].includes(action),
    };
  });
}

function buildDateFilter(from, to, column = "date") {
  if (from && to) {
    const ff = moment(from, ["DD-MM-YYYY", "YYYY-MM-DD"]).format("YYYY/MM/DD");
    const ft = moment(to, ["DD-MM-YYYY", "YYYY-MM-DD"]).format("YYYY/MM/DD");
    return { sql: ` AND o.${column} BETWEEN ? AND ?`, values: [ff, ft] };
  }
  if (from) {
    const ff = moment(from, ["DD-MM-YYYY", "YYYY-MM-DD"]).format("YYYY/MM/DD");
    return { sql: ` AND o.${column} BETWEEN ? AND ?`, values: [ff, "2050/12/31"] };
  }
  if (to) {
    const ft = moment(to, ["DD-MM-YYYY", "YYYY-MM-DD"]).format("YYYY/MM/DD");
    return { sql: ` AND o.${column} BETWEEN ? AND ?`, values: ["2010/01/01", ft] };
  }
  return { sql: "", values: [] };
}

async function getPartyMap() {
  const rows = await queryAsync("SELECT id, name FROM dai_party");
  const map = {};
  rows.forEach((r) => {
    map[r.id] = r.name;
  });
  return map;
}

async function getCompanyMap() {
  const rows = await queryAsync("SELECT id, name, shortcutName FROM company");
  const map = {};
  rows.forEach((r) => {
    map[r.id] = {
      name: r.name || r.shortcutName || "",
      code: r.shortcutName || r.name || "",
    };
  });
  return map;
}

/** Map user_id → display name (first+last, else user_name). Prefer meta DB. */
async function getUserMap() {
  const map = {};
  const addRows = (rows) => {
    (rows || []).forEach((r) => {
      const full = `${r.first_name || ""} ${r.last_name || ""}`.trim();
      const name = full || r.user_name || String(r.user_id);
      map[r.user_id] = name;
      map[String(r.user_id)] = name;
      if (r.user_name) {
        const uname = String(r.user_name).trim();
        map[uname] = name;
        map[uname.toLowerCase()] = name;
      }
    });
  };
  try {
    addRows(
      await metaQuery(
        "SELECT user_id, first_name, last_name, user_name FROM user"
      )
    );
  } catch (_) {
    /* fall through to tenant */
  }
  if (!Object.keys(map).length) {
    try {
      addRows(
        await queryAsync(
          "SELECT user_id, first_name, last_name, user_name FROM user"
        )
      );
    } catch (_) {
      /* leave empty */
    }
  }
  return map;
}

async function getGroupReport(post, companyId, userId) {
  const report = post.report || post.reportType;
  if (!report) return [];

  const partyFilter =
    post.party && post.party !== "0" && post.party !== ""
      ? { sql: " AND party = ?", values: [post.party] }
      : { sql: "", values: [] };

  const mainGroup =
    post.main_group || post.mainGroup
      ? { sql: " AND p.main_group = ?", values: [post.main_group || post.mainGroup] }
      : { sql: "", values: [] };

  const subGroup =
    post.sub_group || post.subGroup
      ? { sql: " AND p.sub_group = ?", values: [post.sub_group || post.subGroup] }
      : { sql: "", values: [] };

  const dateCol = buildDateFilter(post.cfrom || post.fromDate, post.cto || post.toDate, "date");
  const userFilter = hideUser16(userId) ? HISTORY_HIDE_USER16_SQL : "";
  const data = [];

  const outwardReports = ["memo", "lab", "sale", "export", "close_memo", "close_sale"];
  if (outwardReports.includes(report)) {
    let typeSql = " AND type = ?";
    let typeVal = report;
    if (["sale", "export", "close_sale"].includes(report)) {
      typeSql = " AND type IN ('sale','export')";
      typeVal = null;
    }
    if (["memo", "close_memo", "consign"].includes(report)) {
      typeSql = " AND type IN ('memo','consign')";
      typeVal = null;
    }

    let statusSql =
      " AND status NOT IN ('sale_close','close_sale','close_memo','close_lab','close_export')";
    if (report === "close_memo") statusSql = " AND status IN ('close_memo','close_consign')";
    if (report === "close_sale") statusSql = " AND status IN ('sale_close','close_export')";

    const productsClause =
      report === "close_memo" || report === "close_sale" ? "" : " AND products <> ''";

    let sql = `SELECT * FROM dai_outward WHERE company = ? AND (deleted = 0 OR deleted IS NULL)${userFilter}${statusSql}${typeSql}${partyFilter.sql}${dateCol.sql}${productsClause} ORDER BY date DESC, id DESC`;
    const values = [companyId];
    if (typeVal) values.push(typeVal);
    values.push(...partyFilter.values, ...dateCol.values);

    if (!typeVal) {
      sql = `SELECT * FROM dai_outward WHERE company = ? AND (deleted = 0 OR deleted IS NULL)${userFilter}${statusSql}${typeSql}${partyFilter.sql}${dateCol.sql}${productsClause} ORDER BY date DESC, id DESC`;
    }

    // perf: outward rows and party map are independent reads
    const [outwardRows, partyMap] = await Promise.all([
      queryAsync(sql, values),
      getPartyMap(),
    ]);

    // Batch fetch products and return records to eliminate N+1 loop queries
    const allProductIds = [];
    const allReturnIds = [];
    for (const row of outwardRows) {
      const ids = (row.products || "").split(",").map((s) => s.trim()).filter(Boolean);
      allProductIds.push(...ids);

      if ((report === "close_memo" || report === "close_sale") && !row.products && row.out_product) {
        const retIds = (row.out_product || "").split(",").map((s) => s.trim()).filter(Boolean);
        allReturnIds.push(...retIds);
      }
    }

    const uniqueProductIds = [...new Set(allProductIds)];
    const uniqueReturnIds = [...new Set(allReturnIds)];

    const productMap = {};
    if (uniqueProductIds.length > 0) {
      const placeholders = uniqueProductIds.map(() => "?").join(",");
      const prodSql = `SELECT p.*, pv.* FROM dai_product p JOIN dai_product_value pv ON p.id = pv.product_id WHERE p.id IN (${placeholders})${mainGroup.sql}${subGroup.sql}`;
      const prodRows = await queryAsync(prodSql, [...uniqueProductIds, ...mainGroup.values, ...subGroup.values]);
      for (const p of prodRows) {
        productMap[p.id] = p;
      }
    }

    const returnMap = {};
    if (uniqueReturnIds.length > 0) {
      const placeholders = uniqueReturnIds.map(() => "?").join(",");
      const retSql = `SELECT pr.price AS r_price, pr.amount AS r_amount, pr.*, p.*, pv.*
        FROM dai_product_return pr
        INNER JOIN dai_product p ON p.id = pr.product_id
        INNER JOIN dai_product_value pv ON pr.product_id = pv.product_id
        WHERE pr.id IN (${placeholders})${mainGroup.sql}${subGroup.sql}`;
      const retRows = await queryAsync(retSql, [...uniqueReturnIds, ...mainGroup.values, ...subGroup.values]);
      for (const r of retRows) {
        returnMap[r.id] = r;
      }
    }

    for (const row of outwardRows) {
      const ids = (row.products || "").split(",").map((s) => s.trim()).filter(Boolean);
      for (const id of ids) {
        const p = productMap[id];
        if (p) {
          data.push({
            ...p,
            party: row.party,
            party_name: partyMap[row.party] || "",
            out_date: row.date,
            invoicedate: row.invoicedate,
            entryno: row.entryno,
            invoiceno: row.invoiceno,
          });
        }
      }

      if ((report === "close_memo" || report === "close_sale") && !row.products && row.out_product) {
        const retIds = (row.out_product || "").split(",").map((s) => s.trim()).filter(Boolean);
        for (const rid of retIds) {
          const p = returnMap[rid];
          if (p) {
            data.push({
              ...p,
              party: row.party,
              party_name: partyMap[row.party] || "",
              out_date: row.date,
              invoicedate: row.invoicedate,
              entryno: row.entryno,
              invoiceno: row.invoiceno,
            });
          }
        }
      }
    }
  } else if (report === "purchase" || report === "import") {
    const sql = `SELECT * FROM dai_inward WHERE deleted = 0 AND company = ?${userFilter}
      AND inward_type IN ('purchase','import')${partyFilter.sql}${dateCol.sql} ORDER BY date DESC, id DESC`;
    // perf: inward rows and party map are independent reads
    const [inwardRows, partyMap] = await Promise.all([
      queryAsync(sql, [companyId, ...partyFilter.values, ...dateCol.values]),
      getPartyMap(),
    ]);

    const inwardIds = inwardRows.map((r) => r.id).filter(Boolean);
    const inwardProductsByInwardId = {};
    if (inwardIds.length > 0) {
      const placeholders = inwardIds.map(() => "?").join(",");
      const prodSql = `SELECT p.*, pv.* FROM dai_product p JOIN dai_product_value pv ON p.id = pv.product_id
        WHERE p.inward_id IN (${placeholders})${mainGroup.sql}${subGroup.sql}`;
      const prods = await queryAsync(prodSql, [...inwardIds, ...mainGroup.values, ...subGroup.values]);
      for (const p of prods) {
        if (!inwardProductsByInwardId[p.inward_id]) inwardProductsByInwardId[p.inward_id] = [];
        inwardProductsByInwardId[p.inward_id].push(p);
      }
    }

    for (const row of inwardRows) {
      const prods = inwardProductsByInwardId[row.id] || [];
      prods.forEach((p) => {
        data.push({
          ...p,
          party: row.party,
          party_name: partyMap[row.party] || "",
          out_date: row.date,
          invoicedate: row.invoicedate,
          entryno: row.entryno,
          invoiceno: row.invoiceno,
        });
      });
    }
  }

  return data.map((row, idx) => formatGroupRow(row, report, idx + 1));
}

function formatGroupRow(row, report, no) {
  let polish_pcs, polish_carat, price, amount;
  if (report === "close_memo" || report === "close_sale") {
    polish_carat = row.carat;
    polish_pcs = row.pcs;
    price = parseFloat(row.r_price || 0);
    amount = parseFloat(row.r_amount || 0);
  } else {
    polish_carat =
      parseFloat(row.purchase_carat) === 0 ? row.polish_carat : row.purchase_carat;
    polish_pcs = parseFloat(row.purchase_pcs) === 0 ? row.polish_pcs : row.purchase_pcs;
    if (report === "purchase") {
      price = parseFloat(row.purchase_price) === 0 ? row.price : row.purchase_price;
      amount = parseFloat(row.purchase_amount) === 0 ? row.amount : row.purchase_amount;
    } else {
      price = parseFloat(row.sell_price) === 0 ? row.price : row.sell_price;
      amount = parseFloat(row.sell_amount) === 0 ? row.amount : row.sell_amount;
    }
  }

  const rawDate =
    row.out_date && row.out_date !== "0000-00-00" && row.out_date !== "0000-00-00 00:00:00"
      ? row.out_date
      : row.invoicedate && row.invoicedate !== "0000-00-00" && row.invoicedate !== "0000-00-00 00:00:00"
        ? row.invoicedate
        : null;
  const formattedDate = rawDate && moment(rawDate).isValid() ? moment(rawDate).format("DD-MM-YYYY") : "";

  return {
    no,
    company: row.party_name || "",
    company_id: row.company || "",
    date: formattedDate,
    invoice: row.invoiceno || "",
    sku: row.sku || "",
    lab: row.lab || "",
    reportNo: row.report_no || "",
    pcs: polish_pcs,
    carat: polish_carat,
    price,
    amount,
    shape: row.shape || "",
    color: row.color || "",
    clarity: row.clarity || "",
    remark: row.remark || "",
    mainGroup: row.main_group || "",
    subGroup: row.sub_group || "",
  };
}

async function getStoneSaleReport(post, companyId) {
  const limit = parseInt(post.limit, 10) || 100;
  const allCompanies = companyId == null || companyId === "" || Number(companyId) <= 0;

  let partySql = "";
  const values = [];
  let companySql = "";
  if (!allCompanies) {
    companySql = " AND company = ?";
    values.push(companyId);
  }
  if (post.party && post.party !== "0" && post.party !== "") {
    partySql = " AND party = ?";
    values.push(post.party);
  }

  let dateSql = "";
  const fd = post.cfrom || post.fromDate;
  const td = post.cto || post.toDate;
  if (fd && td) {
    dateSql = " AND invoicedate BETWEEN ? AND ?";
    values.push(fd, td);
  } else if (fd) {
    dateSql = " AND invoicedate >= ?";
    values.push(fd);
  } else if (td) {
    dateSql = " AND invoicedate <= ?";
    values.push(td);
  }

  let giaSql = "";
  if (post.gia && post["non-gia"]) {
    giaSql = " AND (p.lab = 'gia' OR p.lab IS NULL OR p.lab = '')";
  } else if (post.gia) {
    giaSql = " AND p.lab = 'gia'";
  } else if (post["non-gia"]) {
    giaSql = " AND (p.lab IS NULL OR p.lab = '')";
  }

  let invoiceSql = "";
  if (post.invoice || post.invoiceNo) {
    invoiceSql = " AND invoiceno = ?";
    values.push(post.invoice || post.invoiceNo);
  }

  const outwardSql = `SELECT * FROM dai_outward WHERE products <> '' AND (deleted = 0 OR deleted IS NULL)${companySql}
    AND status NOT IN ('sale_close','close_sale','close_export')
    AND type IN ('sale','export')${partySql}${dateSql}${invoiceSql}
    ORDER BY date DESC, id DESC LIMIT ?`;
  values.push(limit);

  // perf: party map and outward rows are independent
  const [partyList, outwardRows] = await Promise.all([
    getPartyMap(),
    queryAsync(outwardSql, values),
  ]);
  const productIds = [];
  outwardRows.forEach((row) => {
    (row.products || "").split(",").forEach((id) => {
      if (id) productIds.push(parseInt(id, 10));
    });
  });

  const uniqueIds = [...new Set(productIds.filter(Boolean))];
  if (!uniqueIds.length) return [];

  const productRows = await queryAsync(
    `SELECT p.id, p.sku, p.lab, p.polish_pcs, p.polish_carat, p.sell_price, p.sell_amount,
      pv.shape, pv.clarity, pv.color, pv.report_no
     FROM dai_product p JOIN dai_product_value pv ON p.id = pv.product_id
     WHERE p.id IN (${uniqueIds.map(() => "?").join(",")})${giaSql}`,
    uniqueIds
  );

  const productMap = {};
  productRows.forEach((p) => {
    productMap[p.id] = p;
  });

  const data = [];
  outwardRows.forEach((row) => {
    (row.products || "").split(",").forEach((id) => {
      const pid = parseInt(id, 10);
      const product = productMap[pid];
      if (!product) return;
      data.push({
        sku: product.sku,
        lab: product.lab,
        report_no: product.report_no,
        polish_pcs: product.polish_pcs,
        polish_carat: product.polish_carat,
        sell_price: product.sell_price,
        sell_amount: product.sell_amount,
        shape: product.shape,
        color: product.color,
        clarity: product.clarity,
        party: partyList[row.party] || "",
        out_date: row.invoicedate ? moment(row.invoicedate).format("DD-MM-YYYY") : "",
        entryno: row.entryno,
        invoiceno: row.invoiceno,
        terms: row.terms,
        due_date: row.duedate ? moment(row.duedate).format("DD-MM-YYYY") : "",
        paid_amount: row.paid_amount,
        received_date: row.received_date ? moment(row.received_date).format("DD-MM-YYYY") : "",
        received_book: row.received_book || "",
        remark: row.remark || product.remark || "",
        company: row.company,
        outward: row.type || "sale",
        status: String(row.type || "sale").toUpperCase(),
      });
    });
  });

  return data;
}

async function getStonePurchaseReport(post, companyId) {
  const limit = parseInt(post.limit, 10) || 100;
  const allCompanies = companyId == null || companyId === "" || Number(companyId) <= 0;

  let partySql = "";
  const values = [];
  let companySql = "";
  if (!allCompanies) {
    companySql = " AND company = ?";
    values.push(companyId);
  }
  if (post.party && post.party !== "0" && post.party !== "") {
    partySql = " AND party = ?";
    values.push(post.party);
  }

  let dateSql = "";
  const fd = post.cfrom || post.fromDate;
  const td = post.cto || post.toDate;
  if (fd && td) {
    dateSql = " AND invoicedate BETWEEN ? AND ?";
    values.push(fd, td);
  } else if (fd) {
    dateSql = " AND invoicedate >= ?";
    values.push(fd);
  } else if (td) {
    dateSql = " AND invoicedate <= ?";
    values.push(td);
  }

  let invoiceSql = "";
  if (post.invoice || post.invoiceNo) {
    invoiceSql = " AND invoiceno = ?";
    values.push(post.invoice || post.invoiceNo);
  }

  const inwardSql = `SELECT * FROM dai_inward
    WHERE (deleted = 0 OR deleted IS NULL)${companySql}
    AND inward_type IN ('purchase','import')${partySql}${dateSql}${invoiceSql}
    ORDER BY date DESC, id DESC LIMIT ?`;
  values.push(limit);

  // perf: party map and inward rows are independent
  const [partyList, inwardRows] = await Promise.all([
    getPartyMap(),
    queryAsync(inwardSql, values),
  ]);
  if (!inwardRows.length) return [];

  const inwardIds = inwardRows.map((r) => r.id);
  const productRows = await queryAsync(
    `SELECT p.id, p.inward_id, p.sku, p.lab, p.polish_pcs, p.polish_carat,
      p.purchase_pcs, p.purchase_carat, p.price, p.amount, p.purchase_price, p.purchase_amount,
      p.outward, p.group_type, p.outward_parent,
      pv.shape, pv.clarity, pv.color, pv.report_no
     FROM dai_product p JOIN dai_product_value pv ON p.id = pv.product_id
     WHERE p.inward_id IN (${inwardIds.map(() => "?").join(",")})`,
    inwardIds
  );

  const productsByInwardId = {};
  productRows.forEach((prod) => {
    if (!productsByInwardId[prod.inward_id]) productsByInwardId[prod.inward_id] = [];
    productsByInwardId[prod.inward_id].push(prod);
  });

  const data = [];
  inwardRows.forEach((row) => {
    (productsByInwardId[row.id] || []).forEach((prod) => {
      if (
        (prod.outward === "memo" || prod.outward === "sale") &&
        (prod.group_type !== "single" ||
          (prod.group_type === "single" && prod.outward_parent))
      ) {
        return;
      }
      data.push({
        sku: prod.sku,
        lab: prod.lab,
        report_no: prod.report_no,
        polish_pcs: parseFloat(prod.purchase_pcs) === 0 ? prod.polish_pcs : prod.purchase_pcs,
        polish_carat: parseFloat(prod.purchase_carat) === 0 ? prod.polish_carat : prod.purchase_carat,
        sell_price: parseFloat(prod.purchase_price) === 0 ? prod.price : prod.purchase_price,
        sell_amount: parseFloat(prod.purchase_amount) === 0 ? prod.amount : prod.purchase_amount,
        shape: prod.shape,
        color: prod.color,
        clarity: prod.clarity,
        party: partyList[row.party] || "",
        out_date: row.invoicedate ? moment(row.invoicedate).format("DD-MM-YYYY") : "",
        entryno: row.entryno,
        invoiceno: row.invoiceno,
        terms: row.terms,
        due_date: row.duedate && row.duedate !== "0000-00-00" ? moment(row.duedate).format("DD-MM-YYYY") : "",
        paid_amount: row.paid_amount,
        received_date: row.received_date ? moment(row.received_date).format("DD-MM-YYYY") : "",
        received_book: row.received_book || "",
        remark: row.remark || prod.remark || "",
        company: row.company,
        outward: row.inward_type || "purchase",
        status: String(row.inward_type || "purchase").toUpperCase(),
      });
    });
  });

  return data;
}

function formatStoneDateTime(value) {
  if (!value || value === "0000-00-00" || value === "0000-00-00 00:00:00") return "";
  const m = moment(value);
  if (!m.isValid()) return String(value);
  return m.format("DD-MM-YYYY HH:mm:ss");
}

function parseActivityDiffList(log) {
  const diffs = [];
  let oldObj = {};
  let newObj = {};
  try {
    if (typeof log.old_value === "string") oldObj = JSON.parse(log.old_value);
    else if (typeof log.old_value === "object" && log.old_value) oldObj = log.old_value;
  } catch (_) {}
  try {
    if (typeof log.new_value === "string") newObj = JSON.parse(log.new_value);
    else if (typeof log.new_value === "object" && log.new_value) newObj = log.new_value;
  } catch (_) {}

  let fields = [];
  try {
    if (typeof log.changed_fields === "string") fields = JSON.parse(log.changed_fields);
    else if (Array.isArray(log.changed_fields)) fields = log.changed_fields;
  } catch (_) {}

  if (!fields.length) {
    const keys = new Set([...Object.keys(oldObj), ...Object.keys(newObj)]);
    fields = Array.from(keys);
  }

  const ignoreKeys = new Set([
    "requestPath", "requestMethod", "pageContext", "statusCode",
    "queryParams", "record", "id", "product_id", "company_id", "created_at", "updated_at"
  ]);

  fields.forEach((f) => {
    if (ignoreKeys.has(f)) return;
    const oldV = oldObj[f] != null ? oldObj[f] : "";
    const newV = newObj[f] != null ? newObj[f] : "";
    if (String(oldV) !== String(newV)) {
      diffs.push({
        field: f,
        old: oldV !== "" ? oldV : "—",
        new: newV !== "" ? newV : "—",
      });
    }
  });

  return diffs;
}

function extractDiffsFromDesc(desc) {
  if (!desc) return [];
  const text = String(desc).trim();
  const diffs = [];

  const priceMatch = text.match(/old price\s*:\s*([\d.]+)\s*,\s*new price\s*:\s*([\d.]+)/i);
  if (priceMatch) {
    diffs.push({ field: "Price", old: priceMatch[1], new: priceMatch[2] });
    return diffs;
  }

  const remarkMatch = text.match(/remark changed:\s*"([^"]*)"\s*→\s*"([^"]*)"/i);
  if (remarkMatch) {
    diffs.push({ field: "Remark", old: remarkMatch[1] || "—", new: remarkMatch[2] || "—" });
    return diffs;
  }

  const cleanText = text.replace(/^stone detail updated:\s*/i, "");
  const fieldRegex = /([A-Za-z0-9_ ]+):\s*([^→;]+)\s*→\s*([^;]+)/g;
  let m;
  while ((m = fieldRegex.exec(cleanText)) !== null) {
    diffs.push({ field: m[1].trim(), old: m[2].trim(), new: m[3].trim() });
  }

  return diffs;
}

async function getActivityLogForStone(sku, productId, companyId, extraSkus = []) {
  try {
    const skuSet = new Set(
      [String(sku || "").trim(), ...extraSkus.map((s) => String(s || "").trim())].filter(Boolean)
    );
    const skuList = Array.from(skuSet);
    const params = [String(productId)];
    let cond = "record_id = ?";
    if (skuList.length > 0) {
      cond += ` OR record_reference IN (${skuList.map(() => "?").join(",")})`;
      params.push(...skuList);
      cond += ` OR (${skuList.map(() => "description LIKE ?").join(" OR ")})`;
      params.push(...skuList.map((s) => `%${s}%`));
    }
    const rows = await auditQuery(
      `SELECT id, company_id, action_type, module_name, description, user_name, user_role,
              changed_fields, old_value, new_value,
              COALESCE(CONVERT_TZ(created_at, '+00:00', '+05:30'), created_at) AS created_at
       FROM dai_activity_log
       WHERE ${cond}
       ORDER BY id ASC`,
      params
    );

    // Filter out rows matched only due to substring (e.g. 'HKDMG-123' substring-matching 'HKDMG-1234')
    return (rows || []).filter((log) => {
      const recId = String(log.record_id || "").trim();
      if (recId && recId === String(productId)) return true;
      const ref = String(log.record_reference || "").trim();
      if (ref && skuSet.has(ref)) return true;
      const desc = String(log.description || "");
      return skuList.some((s) => {
        const escaped = s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        return new RegExp(`(?:^|[^A-Za-z0-9_-])${escaped}(?:[^A-Za-z0-9_-]|$)`, "i").test(desc);
      });
    });
  } catch {
    return [];
  }
}


function enrichHistoryDates(history, activityLogs) {
  return history.map((h) => {
    const updatedBy =
      (h.updated_by && String(h.updated_by).trim() !== "—" ? String(h.updated_by).trim() : "") || "—";
    return {
      ...h,
      updated_by: updatedBy,
      date_display: h.date_display || formatStoneDateTime(h.updated_at || h.date),
    };
  });
}

async function resolveStoneDetail(sku, companyId) {
  const trimmed = String(sku || "").trim();
  if (!trimmed) return null;

  let detail = null;
  if (companyId) {
    detail = await productHelper.getDetailBySku(trimmed, companyId);
  }
  if (!detail) {
    detail = await productHelper.getDetail(trimmed, "p.sku");
  }
  // Case-insensitive global fallback (sale-stock allCompanies → History)
  if (!detail || !detail.id) {
    const rows = await queryAsync(
      `SELECT p.*, v.report_no, v.shape, v.clarity, v.size, v.f_intensity, v.cut, v.polish, v.symmentry, v.table_pc, v.depth_pc, v.mesurment, v.gridle, v.intensity, v.overtone, v.color, v.package, v.bgm, v.eyeclean
       FROM dai_product p
       LEFT JOIN dai_product_value v ON p.id = v.product_id
       WHERE UPPER(TRIM(p.sku)) = UPPER(?)
       LIMIT 1`,
      [trimmed]
    );
    detail = rows?.[0] || null;
  }
  if (!detail || !detail.id) return null;
  // Do not reject company mismatch: sale-stock / reports may show stones from other
  // companies the user can already list via allCompanies.
  return detail;
}

function computeStockSummary(detail, enrichedHistory) {
  let initialCarat = 0;
  let initialPcs = 0;
  let additionalInwardCarat = 0;
  let additionalInwardPcs = 0;
  let inwardCount = 0;

  const memoMap = new Map();

  enrichedHistory.forEach((h) => {
    const act = String(h.action || "").toLowerCase().trim();
    const inv = String(h.invoice || "").trim();
    const c = Math.abs(Number(h.carat) || 0);
    const p = Math.abs(Number(h.pcs) || 0);

    if (["import", "in_import", "purchase", "in_memo", "in_consign"].includes(act)) {
      inwardCount++;
      if (inwardCount === 1) {
        initialCarat = c;
        initialPcs = p;
      } else {
        additionalInwardCarat = Number((additionalInwardCarat + c).toFixed(3));
        additionalInwardPcs += p;
      }
    }

    if (inv) {
      const invKey = inv.toLowerCase();
      if (!memoMap.has(invKey)) {
        memoMap.set(invKey, {
          invoice: inv,
          party_name: h.party_name || h.party || "—",
          date: h.date,
          memo_carat: 0,
          memo_pcs: 0,
          return_carat: 0,
          return_pcs: 0,
          sold_carat: 0,
          sold_pcs: 0,
          row_id: null,
        });
      }
      const m = memoMap.get(invKey);

      if (act === "memo" || act === "consign" || act === "in_memo" || act === "in_consign") {
        if (!m.row_id) m.row_id = h.id;
        m.memo_carat = Number((m.memo_carat + c).toFixed(3));
        m.memo_pcs += p;
        if (h.party_name) m.party_name = h.party_name;
      } else if (act === "memo_return" || act === "consign_return") {
        m.return_carat = Number((m.return_carat + c).toFixed(3));
        m.return_pcs += p;
      } else if (h.is_from_memo || act === "memo_to_sale") {
        m.sold_carat = Number((m.sold_carat + c).toFixed(3));
        m.sold_pcs += p;
      }
    }
  });

  if (initialCarat === 0 && detail) {
    initialCarat = Number(detail.purchase_carat || detail.polish_carat || 0);
    initialPcs = Number(detail.purchase_pcs || detail.polish_pcs || 0);
  }

  const memoLedger = [];
  let totalMemoOutCarat = 0;
  let totalMemoReturnCarat = 0;
  let totalSoldFromMemoCarat = 0;
  let totalDirectSaleCarat = 0;
  let totalDirectSalePcs = 0;
  let openMemoCarat = 0;
  let openMemoPcs = 0;

  for (const [, m] of memoMap.entries()) {
    if (m.memo_carat > 0) {
      const pendingCarat = Math.max(0, Number((m.memo_carat - m.return_carat - m.sold_carat).toFixed(3)));
      const pendingPcs = Math.max(0, m.memo_pcs - m.return_pcs - m.sold_pcs);
      const isSettled = pendingCarat <= 0.0001 && pendingPcs <= 0;
      const status = isSettled ? "CLOSED" : "OPEN";

      totalMemoOutCarat = Number((totalMemoOutCarat + m.memo_carat).toFixed(3));
      totalMemoReturnCarat = Number((totalMemoReturnCarat + m.return_carat).toFixed(3));
      totalSoldFromMemoCarat = Number((totalSoldFromMemoCarat + m.sold_carat).toFixed(3));

      if (!isSettled) {
        openMemoCarat = Number((openMemoCarat + pendingCarat).toFixed(3));
        openMemoPcs += pendingPcs;
      }

      memoLedger.push({
        invoice: m.invoice,
        party_name: m.party_name,
        date: m.date,
        memo_carat: m.memo_carat,
        memo_pcs: m.memo_pcs,
        return_carat: m.return_carat,
        return_pcs: m.return_pcs,
        sold_carat: m.sold_carat,
        sold_pcs: m.sold_pcs,
        pending_carat: pendingCarat,
        pending_pcs: pendingPcs,
        status,
        row_id: m.row_id,
      });
    }
  }

  enrichedHistory.forEach((h) => {
    const act = String(h.action || "").toLowerCase();
    const c = Math.abs(Number(h.carat) || 0);
    const p = Math.abs(Number(h.pcs) || 0);
    if (!h.is_from_memo && (act === "sale" || act === "export")) {
      totalDirectSaleCarat += c;
      totalDirectSalePcs += p;
    }
  });

  const onhandCarat = Number(detail.polish_carat != null ? detail.polish_carat : detail.onhand_carat || 0);
  const onhandPcs = Number(detail.polish_pcs != null ? detail.polish_pcs : detail.onhand_pcs || 0);
  const totalInwardCarat = Number((initialCarat + additionalInwardCarat).toFixed(3));
  const totalInwardPcs = initialPcs + additionalInwardPcs;
  const totalSoldCarat = Number((totalSoldFromMemoCarat + totalDirectSaleCarat).toFixed(3));

  let formulaText = "";
  if (additionalInwardCarat > 0) {
    formulaText = `Total Inward (${totalInwardCarat.toFixed(3)} ct = ${initialCarat.toFixed(3)} initial + ${additionalInwardCarat.toFixed(3)} add) - Memo (${totalMemoOutCarat.toFixed(3)} ct) + Memo Ret (${totalMemoReturnCarat.toFixed(3)} ct) = On-Hand (${onhandCarat.toFixed(3)} ct).`;
  } else if (totalMemoOutCarat > 0) {
    formulaText = `Initial (${initialCarat.toFixed(3)} ct) - Memo (${totalMemoOutCarat.toFixed(3)} ct) + Memo Ret (${totalMemoReturnCarat.toFixed(3)} ct) = On-Hand (${onhandCarat.toFixed(3)} ct).`;
  } else {
    formulaText = `On-Hand Stock: ${onhandCarat.toFixed(3)} ct (${onhandPcs} pcs).`;
  }

  return {
    initial_carat: Number(initialCarat.toFixed(3)),
    initial_pcs: initialPcs,
    additional_inward_carat: Number(additionalInwardCarat.toFixed(3)),
    additional_inward_pcs: additionalInwardPcs,
    total_inward_carat: totalInwardCarat,
    total_inward_pcs: totalInwardPcs,
    onhand_carat: Number(onhandCarat.toFixed(3)),
    onhand_pcs: onhandPcs,
    memo_out_carat: totalMemoOutCarat,
    memo_return_carat: totalMemoReturnCarat,
    sold_from_memo_carat: totalSoldFromMemoCarat,
    sold_from_memo_pcs: memoLedger.reduce((acc, m) => acc + m.sold_pcs, 0),
    direct_sold_carat: Number(totalDirectSaleCarat.toFixed(3)),
    total_sold_carat: totalSoldCarat,
    open_memo_carat: openMemoCarat,
    open_memo_pcs: openMemoPcs,
    has_from_memo_sale: totalSoldFromMemoCarat > 0,
    active_memos: memoLedger.filter((m) => m.status === "OPEN"),
    memo_ledger: memoLedger,
    formula_text: formulaText,
  };
}

async function getStoneLineageTree(detail, history, companyId) {
  const current = {
    id: detail.id,
    sku: detail.sku,
    group_type: detail.group_type || "single",
    polish_pcs: detail.polish_pcs || 0,
    polish_carat: detail.polish_carat || 0,
    price: detail.price || 0,
    amount: detail.amount || 0,
    outward: detail.outward || "",
    status: !detail.outward ? "AVAILABLE" : String(detail.outward).toUpperCase(),
    shape: detail.shape || "",
    color: detail.color || detail.main_color || "",
    clarity: detail.clarity || "",
    location: detail.location || "",
  };

  const parentId = Number(detail.parent_id || detail.box_id || detail.parcel_id || 0);
  let parent = null;
  if (parentId > 0 && parentId !== detail.id) {
    try {
      const parentRows = await queryAsync(
        `SELECT p.id, p.sku, p.group_type, p.polish_pcs, p.polish_carat, p.price, p.amount,
                p.outward, p.location, p.company, pv.shape, pv.color, pv.clarity
         FROM dai_product p
         LEFT JOIN dai_product_value pv ON p.id = pv.product_id
         WHERE p.id = ? LIMIT 1`,
        [parentId]
      );
      if (parentRows?.length) {
        const pr = parentRows[0];
        parent = {
          id: pr.id,
          sku: pr.sku,
          group_type: pr.group_type || "box",
          polish_pcs: pr.polish_pcs || 0,
          polish_carat: pr.polish_carat || 0,
          price: pr.price || 0,
          amount: pr.amount || 0,
          outward: pr.outward || "",
          status: !pr.outward ? "AVAILABLE" : String(pr.outward).toUpperCase(),
          shape: pr.shape || "",
          color: pr.color || "",
          clarity: pr.clarity || "",
        };
      }
    } catch (_) {}
  }

  let children = [];
  const childIdSet = new Set(
    String(detail.box_products || detail.parcel_products || "")
      .split(",")
      .map((s) => Number(s.trim()))
      .filter((n) => Number.isFinite(n) && n > 0 && n !== detail.id)
  );

  try {
    let childQuery = `SELECT p.id, p.sku, p.group_type, p.polish_pcs, p.polish_carat, p.price, p.amount,
                             p.outward, p.visibility, p.location, p.company,
                             pv.shape, pv.color, pv.clarity, pv.cut, pv.report_no
                      FROM dai_product p
                      LEFT JOIN dai_product_value pv ON p.id = pv.product_id
                      WHERE (p.parent_id = ? OR p.box_id = ? OR p.parcel_id = ?) AND p.id <> ?`;
    const childParams = [detail.id, detail.id, detail.id, detail.id];
    if (childIdSet.size > 0) {
      childQuery += ` OR p.id IN (${[...childIdSet].map(() => "?").join(",")})`;
      childParams.push(...childIdSet);
    }
    childQuery += ` ORDER BY p.id ASC LIMIT 200`;
    const childRows = await queryAsync(childQuery, childParams);
    children = (childRows || []).map((cr) => ({
      id: cr.id,
      sku: cr.sku,
      group_type: cr.group_type || "single",
      polish_pcs: cr.polish_pcs || 0,
      polish_carat: cr.polish_carat || 0,
      price: cr.price || 0,
      amount: cr.amount || 0,
      outward: cr.outward || "",
      status: !cr.outward ? "AVAILABLE" : String(cr.outward).toUpperCase(),
      shape: cr.shape || "",
      color: cr.color || "",
      clarity: cr.clarity || "",
      cut: cr.cut || "",
      report_no: cr.report_no || "",
      visibility: cr.visibility,
    }));
  } catch (_) {}

  let siblings = [];
  if (parentId > 0 && parentId !== detail.id) {
    try {
      const sibRows = await queryAsync(
        `SELECT p.id, p.sku, p.group_type, p.polish_pcs, p.polish_carat, p.price, p.amount,
                p.outward, pv.shape, pv.color, pv.clarity
         FROM dai_product p
         LEFT JOIN dai_product_value pv ON p.id = pv.product_id
         WHERE (p.parent_id = ? OR p.box_id = ? OR p.parcel_id = ?) AND p.id <> ?
         ORDER BY p.id ASC LIMIT 50`,
        [parentId, parentId, parentId, detail.id]
      );
      siblings = (sibRows || []).map((sr) => ({
        id: sr.id,
        sku: sr.sku,
        group_type: sr.group_type || "single",
        polish_pcs: sr.polish_pcs || 0,
        polish_carat: sr.polish_carat || 0,
        status: !sr.outward ? "AVAILABLE" : String(sr.outward).toUpperCase(),
        shape: sr.shape || "",
        color: sr.color || "",
        clarity: sr.clarity || "",
      }));
    } catch (_) {}
  }

  let pair = null;
  if (detail.pair && String(detail.pair).trim()) {
    try {
      const pairRows = await queryAsync(
        `SELECT p.id, p.sku, p.group_type, p.polish_pcs, p.polish_carat, p.price, p.amount,
                p.outward, pv.shape, pv.color, pv.clarity
         FROM dai_product p
         LEFT JOIN dai_product_value pv ON p.id = pv.product_id
         WHERE UPPER(TRIM(p.sku)) = UPPER(?) LIMIT 1`,
        [String(detail.pair).trim()]
      );
      if (pairRows?.length) {
        const pr = pairRows[0];
        pair = {
          id: pr.id,
          sku: pr.sku,
          group_type: pr.group_type,
          polish_pcs: pr.polish_pcs,
          polish_carat: pr.polish_carat,
          status: !pr.outward ? "AVAILABLE" : String(pr.outward).toUpperCase(),
        };
      }
    } catch (_) {}
  }

  const transformations = [];
  (history || []).forEach((h) => {
    const act = String(h.action || "").toLowerCase().trim();
    const desc = String(h.description || "").trim();
    if (
      [
        "in_import", "import", "purchase", "in_memo", "in_consign",
        "box_add", "to_box", "boxing", "unboxing", "from_box",
        "parcel_add", "sku_change", "price_change", "hold", "unhold",
        "memo", "memo_return", "sale", "export", "lab", "lab_return"
      ].includes(act)
    ) {
      let typeLabel = "Movement";
      let iconType = "arrow";
      if (act === "in_import" || act === "purchase" || act === "import") {
        typeLabel = "Inward Creation";
        iconType = "inward";
      } else if (act === "box_add" || act === "to_box" || act === "boxing") {
        typeLabel = "Single → Box";
        iconType = "box";
      } else if (act === "unboxing" || act === "from_box") {
        typeLabel = "Box → Single";
        iconType = "unbox";
      } else if (act === "parcel_add") {
        typeLabel = "Single → Parcel";
        iconType = "parcel";
      } else if (act === "sku_change") {
        typeLabel = "SKU Renamed";
        iconType = "sku";
      } else if (act === "price_change") {
        typeLabel = "Price Changed";
        iconType = "price";
      } else if (act === "hold" || act === "unhold") {
        typeLabel = act === "hold" ? "Put On Hold" : "Released from Hold";
        iconType = "hold";
      } else if (act === "memo") {
        typeLabel = "Outward Memo";
        iconType = "memo";
      } else if (act === "memo_return") {
        typeLabel = "Memo Return";
        iconType = "return";
      } else if (act === "sale") {
        typeLabel = h.is_from_memo ? "Sale (from Memo)" : "Direct Sale";
        iconType = "sale";
      }

      transformations.push({
        id: h.id,
        action: act,
        type_label: typeLabel,
        icon_type: iconType,
        date: h.date_display || h.date,
        description: desc,
        invoice: h.invoice,
        party: h.party_name || h.party,
        pcs: h.pcs,
        carat: h.carat,
        balance_carat: h.balance_carat,
        updated_by: h.updated_by,
        is_from_memo: Boolean(h.is_from_memo),
      });
    }
  });

  return {
    current,
    parent,
    children,
    siblings,
    pair,
    transformations,
    has_lineage: Boolean(parent || children.length > 0 || siblings.length > 0 || pair),
  };
}

async function getStoneDetail(sku, companyId, userId) {
  const detail = await resolveStoneDetail(sku, companyId);
  if (!detail || !detail.id) return null;

  const isContainer = detail.group_type === "box" || detail.group_type === "parcel";

  const childIds = String(detail.box_products || detail.parcel_products || "")
    .split(",")
    .map((s) => Number(s.trim()))
    .filter((n) => Number.isFinite(n) && n > 0 && n !== detail.id);

  let historySql = "SELECT * FROM dai_history WHERE product_id = ?";
  const historyValues = [detail.id];

  if (isContainer) {
    historySql = `
      SELECT * FROM dai_history 
      WHERE product_id = ? 
         OR (
           action IN ('box_add', 'to_box', 'parcel_add') 
           AND (
             description LIKE ? 
             ${childIds.length > 0 ? `OR product_id IN (${childIds.map(() => "?").join(",")})` : ""}
           )
         )
    `;
    historyValues.push(`%${detail.sku}%`, ...childIds);
  }

  if (hideUser16(userId)) {
    historySql += HISTORY_HIDE_USER16_SQL;
  }
  historySql += " ORDER BY id ASC";
  const activityCompanyId = detail.company != null ? detail.company : companyId;
  const stockCompanyId = Number(detail.company) || Number(companyId) || 0;
  const allProductIds = [detail.id, ...childIds];
  const [rawHistory, transfer, partyMap, userMap, companyRows, outwardRefRows] = await Promise.all([
    queryAsync(historySql, historyValues),
    getBoxHistoryByProductId(detail.id),
    getPartyMap(),
    getUserMap(),
    stockCompanyId > 0
      ? metaQuery(
          "SELECT id, name, shortcutName FROM company WHERE id = ? LIMIT 1",
          [stockCompanyId]
        ).catch(() => [])
      : Promise.resolve([]),
    queryAsync(
      `SELECT id, invoiceno, entryno, type, reference, products FROM dai_outward
       WHERE (
         FIND_IN_SET(?, products) OR FIND_IN_SET(?, return_products) OR FIND_IN_SET(?, out_product)
         ${childIds.length > 0 ? `OR ${childIds.map(() => "FIND_IN_SET(?, products)").join(" OR ")}` : ""}
       )`,
      [detail.id, detail.id, detail.id, ...childIds]
    ).catch(() => []),
  ]);

  const knownSkus = Array.from(
    new Set([
      detail.sku,
      sku,
      ...(rawHistory || []).map((h) => h.sku).filter(Boolean),
    ])
  ).filter(Boolean);

  const activityLogs = await getActivityLogForStone(sku, detail.id, activityCompanyId, knownSkus);


  const outwardIds = (outwardRefRows || []).map((r) => r.id).filter(Boolean);
  const outwardItemRows = outwardIds.length > 0
    ? await queryAsync(
        `SELECT outward_id, product_id, sku, pcs, carat, price, amount, invoice_no, reference, status, outward_type 
         FROM dai_outward_item 
         WHERE outward_id IN (${outwardIds.map(() => "?").join(",")})
            OR product_id IN (${allProductIds.map(() => "?").join(",")})`,
        [...outwardIds, ...allProductIds]
      ).catch(() => [])
    : [];

  const voucherStonesMap = {};
  (outwardRefRows || []).forEach((r) => {
    const co = (outwardItemRows || []).filter(
      (it) => it.outward_id === r.id && it.product_id !== detail.id && !childIds.includes(it.product_id)
    );
    if (co.length > 0) {
      const coList = co.map((c) => ({
        sku: c.sku,
        carat: Number(c.carat) || 0,
        pcs: Number(c.pcs) || 0,
        price: Number(c.price) || 0,
        amount: Number(c.amount) || 0,
        product_id: c.product_id,
        status: c.status,
      }));
      const keys = [r.invoiceno, r.entryno, r.reference, String(r.id)].filter(Boolean);
      keys.forEach((k) => {
        const str = String(k).trim();
        voucherStonesMap[str] = coList;
        voucherStonesMap[str.toLowerCase()] = coList;
      });
    }
  });

  const memoRefMap = {};
  (outwardRefRows || []).forEach((r) => {
    const inv = String(r.invoiceno || "").trim();
    const ref = String(r.reference || "").trim();
    const memoInv = ref.replace(/^memo\s*#?\s*/i, "").trim();
    if (inv && memoInv) {
      memoRefMap[inv] = memoInv;
      memoRefMap[inv.toLowerCase()] = memoInv;
    }
  });
  (outwardItemRows || []).forEach((r) => {
    const inv = String(r.invoice_no || "").trim();
    const ref = String(r.reference || "").trim();
    const memoInv = ref.replace(/^memo\s*#?\s*/i, "").trim();
    if (inv && memoInv) {
      memoRefMap[inv] = memoInv;
      memoRefMap[inv.toLowerCase()] = memoInv;
    }
  });

  const isHoldOrUnholdDesc = (desc) => {
    if (!desc) return false;
    const descUpper = String(desc).toUpperCase();
    return (
      descUpper.includes("HOLD: 0 → 1") ||
      descUpper.includes("HOLD: 1 → 0") ||
      descUpper.includes("STONE PUT UNHOLD") ||
      descUpper.includes("STONE PUT ON HOLD") ||
      /\bHOLD:\s*[01]\s*→\s*[01]\b/i.test(descUpper) ||
      /\b(?:PUT ON HOLD|PUT UNHOLD|SHOW IN INVENTORY)\b/i.test(descUpper)
    );
  };

  let normalizedHistory = [];
  if (isContainer) {
    const seenChildAddKeys = new Set();
    // Register container's own box_add/parcel_add entries
    (rawHistory || []).forEach((h) => {
      if (h.product_id === detail.id && ["box_add", "to_box", "parcel_add"].includes(h.action)) {
        const key = `${h.action}_${moment(h.date).format("YYYY-MM-DD HH:mm")}_${Math.abs(Number(h.pcs) || 0)}_${Math.abs(Number(h.carat) || 0)}`;
        seenChildAddKeys.add(key);
      }
    });

    (rawHistory || []).forEach((h) => {
      const isChildAdd = h.product_id !== detail.id;
      if (isChildAdd) {
        const key = `${h.action}_${moment(h.date).format("YYYY-MM-DD HH:mm")}_${Math.abs(Number(h.pcs) || 0)}_${Math.abs(Number(h.carat) || 0)}`;
        if (seenChildAddKeys.has(key)) return;
        seenChildAddKeys.add(key);

        const stoneSku = h.sku || "";
        normalizedHistory.push({
          ...h,
          product_id: detail.id,
          sku: detail.sku,
          description: h.description && h.description.includes(stoneSku)
            ? h.description
            : `Added 1 stone(s) (${stoneSku})`,
        });
      } else {
        if (h.action === "stone_update" && isHoldOrUnholdDesc(h.description)) {
          return;
        }
        normalizedHistory.push(h);
      }
    });
  } else {
    (rawHistory || []).forEach((h) => {
      if (h.action === "stone_update" && isHoldOrUnholdDesc(h.description)) {
        return;
      }
      normalizedHistory.push(h);
    });
  }

  const enrichedActivityLogs = (activityLogs || []).map((log) => {
    const diffList = parseActivityDiffList(log);
    return {
      ...log,
      diff_list: diffList,
      created_at_display: formatStoneDateTime(log.created_at),
    };
  });

  // Helper to determine if a diff or change is purely price-related
  const PRICE_FIELD_NAMES = new Set([
    "price",
    "cost",
    "rap_price",
    "amount",
    "rap_amount",
    "rap",
    "discount",
    "back",
    "asking_price",
    "sell_price",
    "rate",
  ]);

  const isPurePriceChange = (diffList, desc = "") => {
    if (Array.isArray(diffList) && diffList.length > 0) {
      return diffList.every((d) => PRICE_FIELD_NAMES.has(String(d.field || "").toLowerCase().trim()));
    }
    const text = String(desc || "").toLowerCase();
    if (text.includes("price") || text.includes("cost") || text.includes("rap")) {
      const nonPrice = [
        "shape",
        "color",
        "clarity",
        "cut",
        "polish",
        "symm",
        "lab",
        "carat",
        "weight",
        "pcs",
        "location",
        "package",
        "remark",
        "sku",
      ];
      return !nonPrice.some((w) => text.includes(w));
    }
    return false;
  };

  // 1. Initial pass: convert any dai_history row that was labeled stone_update but only changed price/cost into price_change
  (normalizedHistory || []).forEach((h) => {
    if (h.action === "stone_update" && isPurePriceChange(h.diff_list, h.description)) {
      h.action = "price_change";
      h.action_label = "Price Change";
    }
  });

  // 2. Accurate action & invoice matching between dai_history and enrichedActivityLogs
  const usedLogIds = new Set();

  function logMatchesAction(h, l) {
    const d = String(l.description || "").toLowerCase();
    const m = String(l.module_name || "").toLowerCase();
    const act = String(h.action || "").toLowerCase().trim();

    if (act === "unhold") {
      return (
        d.includes("unhold") ||
        (l.diff_list && l.diff_list.some((x) => String(x.field || "").toLowerCase() === "hold" && String(x.new) === "0"))
      );
    }
    if (act === "hold") {
      return (
        d.includes("on hold") ||
        (d.includes("hold") && !d.includes("unhold")) ||
        (l.diff_list && l.diff_list.some((x) => String(x.field || "").toLowerCase() === "hold" && String(x.new) === "1"))
      );
    }
    if (act === "lab_return") {
      return d.includes("lab return") || (m.includes("lab") && d.includes("return"));
    }
    if (act === "lab") {
      return (
        (d.includes("lab") || m.includes("lab")) &&
        !d.includes("lab return") &&
        !d.includes("return")
      );
    }
    if (act === "memo_return") {
      return d.includes("memo return") || (m.includes("memo") && d.includes("return"));
    }
    if (act === "consign_return") {
      return d.includes("consign return") || (m.includes("consign") && d.includes("return"));
    }
    if (act === "consign") {
      return d.includes("consign") && !d.includes("consign return") && !d.includes("return");
    }
    if (act === "export_close") {
      return (
        d.includes("export clos") ||
        (d.includes("export") && (d.includes("closing") || d.includes("deleting")))
      );
    }
    if (act === "export") {
      return d.includes("export") && !d.includes("closing") && !d.includes("deleting");
    }
    if (act === "memo") {
      return d.includes("memo") && !d.includes("memo return") && !d.includes("return");
    }
    if (act === "sale") {
      return d.includes("sale") || l.action_type === "STOCK_OUT";
    }
    if (act === "sku_change") {
      return d.includes("new sku") || (l.diff_list && l.diff_list.some((x) => String(x.field || "").toLowerCase() === "sku"));
    }
    if (act === "price_change") {
      return d.includes("new price") || isPurePriceChange(l.diff_list, l.description);
    }
    if (act === "box_add" || act === "to_box" || act === "parcel_add") {
      const isBoxAdd = (m.includes("box") || m.includes("parcel")) && (d.includes("added") || d.includes("add"));
      if (!isBoxAdd) return false;
      const childMatch = String(h.description || "").match(/\(([^)]+)\)/);
      if (childMatch && childMatch[1]) {
        const childSku = childMatch[1].trim().toLowerCase();
        const lRef = String(l.record_reference || "").toLowerCase();
        return lRef.includes(childSku) || d.includes(childSku);
      }
      return true;
    }
    if (act === "unboxing" || act === "parcel_remove") {
      const isUnbox = (m.includes("box") || m.includes("parcel")) && (d.includes("unboxed") || d.includes("remove"));
      if (!isUnbox) return false;
      const childMatch = String(h.description || "").match(/\(([^)]+)\)/);
      if (childMatch && childMatch[1]) {
        const childSku = childMatch[1].trim().toLowerCase();
        const lRef = String(l.record_reference || "").toLowerCase();
        return lRef.includes(childSku) || d.includes(childSku);
      }
      return true;
    }
    if (act === "in_import") {
      return (
        l.action_type === "CREATE" ||
        d.includes("created") ||
        d.includes("inward") ||
        d.includes("import") ||
        d.includes("purchase")
      );
    }
    return false;
  }

  // Step 2A: Match each dai_history row to its corresponding activity log
  (normalizedHistory || []).forEach((h) => {
    let bestLog = null;
    const inv = String(h.invoice || "").trim();
    const hDateStr = moment(h.date).format("YYYY-MM-DD");

    // Priority 1: Match by action AND invoice
    if (inv && inv !== "null" && inv !== "—") {
      bestLog = enrichedActivityLogs.find(
        (l) =>
          !usedLogIds.has(l.id) &&
          logMatchesAction(h, l) &&
          String(l.description || "").toLowerCase().includes(inv.toLowerCase())
      );
    }

    // Priority 1.5: If h describes a specific child stone (e.g. TRF-303981), match the log for that stone
    if (!bestLog) {
      const childMatch = String(h.description || "").match(/\(([^)]+)\)/);
      if (childMatch && childMatch[1]) {
        const childSku = childMatch[1].trim().toLowerCase();
        bestLog = enrichedActivityLogs.find(
          (l) =>
            !usedLogIds.has(l.id) &&
            logMatchesAction(h, l) &&
            (String(l.record_reference || "").toLowerCase().includes(childSku) ||
             String(l.description || "").toLowerCase().includes(childSku))
        );
      }
    }

    // Priority 2: Match by action on the same calendar day
    if (!bestLog) {
      bestLog = enrichedActivityLogs.find(
        (l) =>
          !usedLogIds.has(l.id) &&
          logMatchesAction(h, l) &&
          moment(l.created_at).format("YYYY-MM-DD") === hDateStr
      );
    }

    // Priority 3: Fallback match by action within 1 day window
    if (!bestLog) {
      bestLog = enrichedActivityLogs.find(
        (l) =>
          !usedLogIds.has(l.id) &&
          logMatchesAction(h, l) &&
          Math.abs(moment(l.created_at).diff(moment(h.date), "days")) <= 1
      );
    }

    if (bestLog) {
      usedLogIds.add(bestLog.id);
      h._matchedLog = true;
      h.updated_at = bestLog.created_at;
      h.date = bestLog.created_at;
      h.date_display = formatStoneDateTime(bestLog.created_at);
      const rawLogUser = bestLog.user_name && String(bestLog.user_name).trim();
      const mappedLogUser = rawLogUser
        ? (userMap[rawLogUser] || userMap[rawLogUser.toLowerCase()] || rawLogUser)
        : "";
      h.updated_by = mappedLogUser || h.updated_by || "—";
    }
  });

  // Step 2B: Activity logs are kept separate in the Activity Logs tab / page.
  // Stone History table strictly displays real ledger records from dai_history table only.


  // 3. Final deduplication and enforcement pass:
  // - Enforce: any pure price change row MUST have action='price_change' & action_label='Price Change'
  // - Eliminate all duplicate price change rows and duplicate stone update rows
  const cleanFinalHistory = [];
  const seenEventKeys = new Set();

  (normalizedHistory || []).forEach((h) => {
    if (h.action === "stone_update") {
      const desc = String(h.description || "").toLowerCase();
      if (
        desc.includes("sale_type") ||
        desc.includes("sell_amount") ||
        (h.diff_list && h.diff_list.some((d) => ["sale_type", "outward", "sell_amount"].includes(String(d.field || "").toLowerCase().trim())))
      ) {
        return; // Drop fake stone_update created by outward movement!
      }
      if (
        isHoldOrUnholdDesc(h.description) ||
        (h.diff_list &&
          h.diff_list.length > 0 &&
          h.diff_list.every((d) => ["hold", "site_upload", "rapnet_upload"].includes(String(d.field || "").toLowerCase().trim())))
      ) {
        return; // Drop fake stone_update created by hold / unhold!
      }
    }

    if (h.action === "stone_update" && isPurePriceChange(h.diff_list, h.description)) {
      h.action = "price_change";
      h.action_label = "Price Change";
    }

    const act = String(h.action || "").toLowerCase().trim();
    const day = moment(h.date).format("YYYY-MM-DD");
    const cleanDesc = String(h.description || "").replace(/\s+/g, " ").trim().toLowerCase();

    let dedupKey = null;
    if (act === "price_change") {
      const pVal = Number(h.price) || 0;
      dedupKey = `price_change_${day}_${pVal}_${cleanDesc}`;
    } else if (act === "stone_update") {
      dedupKey = `stone_update_${day}_${cleanDesc}`;
    } else if (act === "sku_change") {
      dedupKey = `sku_change_${cleanDesc}`;
    } else if (act === "remark_change") {
      dedupKey = `remark_change_${day}_${cleanDesc}`;
    }

    if (dedupKey) {
      if (seenEventKeys.has(dedupKey)) {
        return; // Skip duplicate!
      }
      seenEventKeys.add(dedupKey);
    }

    cleanFinalHistory.push(h);
  });

  normalizedHistory = cleanFinalHistory;

  // Sort normalizedHistory chronologically so updates sit at exact timeline position
  normalizedHistory.sort((a, b) => {
    const dayA = moment(a.updated_at || a.date || a.created_at).format("YYYY-MM-DD");
    const dayB = moment(b.updated_at || b.date || b.created_at).format("YYYY-MM-DD");
    if (dayA !== dayB) return dayA.localeCompare(dayB);

    const numIdA = typeof a.id === "number" ? a.id : (typeof a.id === "string" && /^\d+$/.test(a.id) ? Number(a.id) : null);
    const numIdB = typeof b.id === "number" ? b.id : (typeof b.id === "string" && /^\d+$/.test(b.id) ? Number(b.id) : null);

    if (numIdA != null && numIdB != null) {
      return numIdA - numIdB;
    }

    const timeA = new Date(a.date || a.created_at || a.updated_at || 0).getTime();
    const timeB = new Date(b.date || b.created_at || b.updated_at || 0).getTime();
    if (timeA !== timeB) return timeA - timeB;
    return 0;
  });

  const historyWithUsers = await backfillHistoryUsers(normalizedHistory);
  const mappedHistory = mapStoneHistoryRows(historyWithUsers, partyMap, userMap, isContainer, detail);
  const withMemoContext = enrichMemoReturnContext(mappedHistory, memoRefMap, voucherStonesMap);
  const enrichedHistory = enrichHistoryDates(withMemoContext, enrichedActivityLogs);

  // Clean up _matchedLog and sort enrichedHistory in strict chronological step-by-step sequence
  enrichedHistory.forEach((h) => delete h._matchedLog);
  enrichedHistory.sort((a, b) => {
    const dayA = moment(a.updated_at || a.date || a.created_at).format("YYYY-MM-DD");
    const dayB = moment(b.updated_at || b.date || b.created_at).format("YYYY-MM-DD");
    if (dayA !== dayB) return dayA.localeCompare(dayB);

    const numIdA = typeof a.id === "number" ? a.id : (typeof a.id === "string" && /^\d+$/.test(a.id) ? Number(a.id) : null);
    const numIdB = typeof b.id === "number" ? b.id : (typeof b.id === "string" && /^\d+$/.test(b.id) ? Number(b.id) : null);

    // If both originate from dai_history, their auto-increment ID is the absolute ground truth sequence of operations
    if (numIdA != null && numIdB != null) {
      return numIdA - numIdB;
    }

    const timeA = new Date(a.updated_at || a.date || a.created_at || 0).getTime();
    const timeB = new Date(b.updated_at || b.date || b.created_at || 0).getTime();
    if (timeA !== timeB) return timeA - timeB;
    return 0;
  });
  const lineageTree = await getStoneLineageTree(detail, enrichedHistory, stockCompanyId);
  const stockSummary = computeStockSummary(detail, enrichedHistory);

  const lastUpdatedAt =
    enrichedActivityLogs.length > 0
      ? enrichedActivityLogs[enrichedActivityLogs.length - 1].created_at
      : detail.date;

  const companyMeta = companyRows?.[0] || null;
  const companyName = companyMeta?.name || "";
  const companyCode = companyMeta?.shortcutName || "";

  let purchaseCompanyName = companyName;
  let purchaseCompanyCode = companyCode;
  let purchaseCompanyId = stockCompanyId;
  try {
    const purchaseRows = await queryAsync(
      `SELECT p.id, p.company, i.id as inward_id, i.inward_type, i.company as inward_company
       FROM dai_product p
       LEFT JOIN dai_inward i ON p.inward_id = i.id
       WHERE UPPER(TRIM(p.sku)) = UPPER(?)
       ORDER BY CASE WHEN i.inward_type IN ('purchase', 'import') THEN 0 ELSE 1 END, p.id ASC
       LIMIT 1`,
      [detail.sku || sku]
    );
    const pRow = purchaseRows?.[0];
    const resolvedCompId = Number(pRow?.inward_company || pRow?.company);
    if (resolvedCompId > 0 && resolvedCompId !== stockCompanyId) {
      const pCompanyRows = await metaQuery(
        "SELECT id, name, shortcutName FROM company WHERE id = ? LIMIT 1",
        [resolvedCompId]
      ).catch(() => []);
      if (pCompanyRows?.[0]) {
        purchaseCompanyId = resolvedCompId;
        purchaseCompanyName = pCompanyRows[0].name || "";
        purchaseCompanyCode = pCompanyRows[0].shortcutName || "";
      }
    }
  } catch (_) {}

  // Group history by distinct party for party-wise history
  const partyIds = await queryAsync(
    "SELECT DISTINCT party FROM dai_history WHERE product_id = ? AND party IS NOT NULL AND party <> ''",
    [detail.id]
  );
  const memoActions = ["memo", "memo_return", "memo_close", "consign", "consign_return", "consign_close"];
  const saleActions = ["sale", "sale_return", "sale_close", "export", "export_close"];

  const byParty = [];
  for (const { party } of partyIds) {
    let sql = `SELECT * FROM dai_history WHERE product_id = ? AND party = ?`;
    const vals = [detail.id, party];
    if (hideUser16(userId)) sql += HISTORY_HIDE_USER16_SQL;
    sql += " ORDER BY date";
    const rows = await queryAsync(sql, vals);

    byParty.push({
      party_id: party,
      party_name: partyMap[party] || party,
      memoHistory: rows.filter((r) => memoActions.includes(r.action)),
      saleHistory: rows.filter((r) => saleActions.includes(r.action)),
    });
  }

  return {
    detail: {
      ...detail,
      is_container: isContainer,
      company_name: companyName,
      company_code: companyCode,
      purchase_company_id: purchaseCompanyId,
      purchase_company_name: purchaseCompanyName,
      purchase_company_code: purchaseCompanyCode,
      last_updated_at: lastUpdatedAt,
      last_updated_display: formatStoneDateTime(lastUpdatedAt),
    },
    company_name: companyName,
    company_code: companyCode,
    purchase_company_id: purchaseCompanyId,
    purchase_company_name: purchaseCompanyName,
    purchase_company_code: purchaseCompanyCode,
    history: enrichedHistory,
    transfer,
    status: !detail.outward ? "AVAILABLE" : String(detail.outward).toUpperCase(),
    stock_summary: stockSummary,
    lineage: lineageTree,
    activity_logs: enrichedActivityLogs,
    byParty,
  };
}

async function getStoneOldHistory(sku, companyId, userId, currentDbName) {
  const detail = await resolveStoneDetail(sku, companyId);
  if (!detail || !detail.id) return null;

  const currentDb = currentDbName || connection.getTenantStore()?.dbName || connection.META_DB;
  let years = [];
  try {
    years = await metaQuery(
      "SELECT db_name FROM company_year WHERE db_name IS NOT NULL AND db_name <> ''"
    );
  } catch {
    years = [];
  }

  const otherDbs = [...new Set(
    (years || [])
      .map((y) => String(y.db_name || "").trim())
      .filter((db) => db && db !== currentDb)
  )];

  const userFilter = hideUser16(userId) ? HISTORY_HIDE_USER16_SQL : "";
  const sql = `SELECT * FROM dai_history WHERE product_id = ?${userFilter} ORDER BY date, id`;
  const rows = [];

  for (const dbName of otherDbs) {
    try {
      if (!(await databaseExists(dbName))) continue;
      const pool = connection.getPoolForDb(dbName);
      const yearRows = await queryPool(pool, sql, [detail.id]);
      yearRows.forEach((row) => rows.push({ ...row, year_db: dbName }));
    } catch {
      // Skip year DBs that are missing or unreachable, same as PHP skip-on-fail intent.
    }
  }

  const [partyMap, userMap] = await Promise.all([getPartyMap(), getUserMap()]);
  return {
    sku: detail.sku,
    product_id: detail.id,
    history: enrichMemoReturnContext(mapStoneHistoryRows(rows, partyMap, userMap, false, detail)),
  };
}

async function getFilterOptions(companyId) {
  // perf: main/sub group DISTINCT queries are independent
  const [mainGroups, subGroups] = await Promise.all([
    queryAsync(
      "SELECT DISTINCT main_group AS value FROM dai_product WHERE company = ? AND (deleted = 0 OR deleted IS NULL) AND main_group <> ''",
      [companyId]
    ),
    queryAsync(
      "SELECT DISTINCT sub_group AS value FROM dai_product WHERE company = ? AND (deleted = 0 OR deleted IS NULL) AND sub_group <> ''",
      [companyId]
    ),
  ]);
  return {
    mainGroups: mainGroups.map((r) => ({ value: r.value, label: r.value })),
    subGroups: subGroups.map((r) => ({ value: r.value, label: r.value })),
  };
}

function buildInvoiceDateFilter(from, to) {
  if (from && to) {
    const ff = moment(from, ["DD-MM-YYYY", "YYYY-MM-DD"]).format("YYYY/MM/DD");
    const ft = moment(to, ["DD-MM-YYYY", "YYYY-MM-DD"]).format("YYYY/MM/DD");
    return { sql: " AND invoicedate BETWEEN ? AND ?", values: [ff, ft] };
  }
  if (from) {
    const ff = moment(from, ["DD-MM-YYYY", "YYYY-MM-DD"]).format("YYYY/MM/DD");
    return { sql: " AND invoicedate BETWEEN ? AND ?", values: [ff, "2050/12/31"] };
  }
  if (to) {
    const ft = moment(to, ["DD-MM-YYYY", "YYYY-MM-DD"]).format("YYYY/MM/DD");
    return { sql: " AND invoicedate BETWEEN ? AND ?", values: ["2010/01/01", ft] };
  }
  return { sql: "", values: [] };
}

function buildGiaFilter(post) {
  const hasGia = post.gia === true || post.gia === "on" || post.gia === 1 || post.gia === "1";
  const hasNonGia =
    post["non-gia"] === true ||
    post["non-gia"] === "on" ||
    post.nonGia === true ||
    post.nonGia === "on" ||
    post.nonGia === 1 ||
    post.nonGia === "1";

  if (hasGia && hasNonGia) {
    return " AND (p.lab = 'gia' OR p.lab IS NULL OR p.lab = '')";
  }
  if (hasGia) return " AND p.lab = 'gia'";
  if (hasNonGia) return " AND (p.lab IS NULL OR p.lab = '')";
  return "";
}

function formatOutwardDate(value) {
  if (!value || value === "0000-00-00") return "";
  return moment(value).format("DD/MM/YY");
}

function resolveTransactionReport(post) {
  if (post.report) return post.report;
  const status = String(post.saleStatus || "").trim();
  if (status === "close") return "close_sale";
  if (status === "open") return "sale";
  // "report" is UI placeholder — treat as open sale
  if (status === "report") return "sale";
  if (
    [
      "memo",
      "lab",
      "sale",
      "purchase",
      "import",
      "export",
      "close_memo",
      "close_sale",
      "consign",
    ].includes(status)
  ) {
    return status;
  }
  return "";
}

async function getOutwardTransactionRows(post, companyId, userId) {
  const report = resolveTransactionReport(post);
  const type = post.type || "party";
  if (!report || !type) return [];

  const partyVal = post.party ?? post.company;
  const partyFilter =
    partyVal && partyVal !== "0" && partyVal !== "all" && partyVal !== ""
      ? { sql: " AND party = ?", values: [partyVal] }
      : { sql: "", values: [] };

  const dateFilter = buildInvoiceDateFilter(post.cfrom || post.fromDate, post.cto || post.toDate);

  let invoiceFilter = { sql: "", values: [] };
  const invoiceNo = (post.invoice || post.invoiceNo || "").trim();
  if (invoiceNo) {
    invoiceFilter = { sql: " AND invoiceno = ?", values: [invoiceNo] };
  }

  const limit = parseInt(post.limit, 10) || 500;
  const userFilter = hideUser16(userId) ? HISTORY_HIDE_USER16_SQL : "";
  const giaSql = buildGiaFilter(post);

  let typeSql = " AND type = ?";
  const typeValues = [report];
  if (["sale", "export", "close_sale"].includes(report)) {
    typeSql = " AND type IN ('sale','export')";
    typeValues.length = 0;
  } else if (["memo", "close_memo", "consign"].includes(report)) {
    typeSql = " AND type IN ('memo','consign')";
    typeValues.length = 0;
  }

  let statusSql =
    " AND status NOT IN ('sale_close','close_sale','close_memo','close_consign','close_lab','close_export')";
  if (report === "close_memo") statusSql = " AND status IN ('close_memo','close_consign')";
  if (report === "close_sale") statusSql = " AND status IN ('close_sale','close_export')";

  const productsClause =
    report === "close_memo" || report === "close_sale" ? "" : " AND products <> ''";

  const outwardSql = `SELECT * FROM dai_outward WHERE company = ? AND (deleted = 0 OR deleted IS NULL)${userFilter}${statusSql}${typeSql}${partyFilter.sql}${dateFilter.sql}${invoiceFilter.sql}${productsClause} ORDER BY date DESC, id DESC LIMIT ?`;
  const outwardValues = [
    companyId,
    ...typeValues,
    ...partyFilter.values,
    ...dateFilter.values,
    ...invoiceFilter.values,
    limit,
  ];
  // perf: party map, company map and outward rows are independent
  const [partyMap, companyMap, outwardRows] = await Promise.all([
    getPartyMap(),
    getCompanyMap(),
    queryAsync(outwardSql, outwardValues),
  ]);

  if (type === "packet") {
    return getTransactionPacketRows(outwardRows, report, partyMap, giaSql, companyMap);
  }

  return getTransactionPartyRows(outwardRows, report, partyMap, giaSql, companyMap);
}

async function getTransactionPacketRows(outwardRows, report, partyMap, giaSql, companyMap = {}) {
  const productIds = [];
  const returnIds = [];
  const rowsData = [];

  outwardRows.forEach((row) => {
    const product_ids = (row.products || "").split(",").filter(Boolean);
    const return_ids = (row.out_product || "").split(",").filter(Boolean);

    if (["close_memo", "close_sale"].includes(report) && return_ids.length) {
      return_ids.forEach((id) => returnIds.push(parseInt(id, 10)));
    }
    if (["memo", "lab", "sale", "export"].includes(report) && product_ids.length) {
      product_ids.forEach((id) => productIds.push(parseInt(id, 10)));
    }

    rowsData.push({ row, product_ids, return_ids });
  });

  const returnData = {};
  const uniqueReturnIds = [...new Set(returnIds.filter(Boolean))];
  if (uniqueReturnIds.length) {
    const placeholders = uniqueReturnIds.map(() => "?").join(",");
    const sql = `SELECT pr.price AS r_price, pr.amount AS r_amount, pr.*, p.*, pv.*
      FROM dai_product_return pr
      INNER JOIN dai_product p ON p.id = pr.product_id
      INNER JOIN dai_product_value pv ON pr.product_id = pv.product_id
      WHERE pr.id IN (${placeholders})${giaSql}`;
    const rows = await queryAsync(sql, uniqueReturnIds);
    rows.forEach((r) => {
      returnData[r.id] = r;
    });
  }

  const productData = {};
  const uniqueProductIds = [...new Set(productIds.filter(Boolean))];
  if (uniqueProductIds.length) {
    const placeholders = uniqueProductIds.map(() => "?").join(",");
    const sql = `SELECT p.*, pv.*
      FROM dai_product p
      JOIN dai_product_value pv ON p.id = pv.product_id
      WHERE p.id IN (${placeholders})${giaSql}`;
    const rows = await queryAsync(sql, uniqueProductIds);
    rows.forEach((r) => {
      productData[r.id] = r;
    });
  }

  const data = [];
  rowsData.forEach(({ row, product_ids, return_ids }) => {
    if (["close_memo", "close_sale"].includes(report) && return_ids.length) {
      return_ids.forEach((id) => {
        const r = returnData[parseInt(id, 10)];
        if (!r) return;
        const comp = companyMap[row.company] || {};
        data.push({
          type: (row.type || report || "").toUpperCase(),
          out_date: formatOutwardDate(row.invoicedate),
          sku: r.sku || "",
          lab: r.lab || "",
          report_no: r.report_no || "",
          polish_pcs: r.pcs,
          polish_carat: r.carat,
          sell_price: r.r_price,
          sell_amount: r.r_amount,
          shape: r.shape || "",
          color: r.color || "",
          clarity: r.clarity || "",
          company: comp.code || comp.name || "",
          company_name: comp.name || "",
          company_code: comp.code || "",
          party: partyMap[row.party] || "",
          party_name: partyMap[row.party] || "",
          remark: r.remark || "",
          entryno: row.entryno,
        });
      });
    }

    if (["memo", "lab", "sale", "export"].includes(report) && product_ids.length) {
      product_ids.forEach((id) => {
        const r = productData[parseInt(id, 10)];
        if (!r) return;
        const comp = companyMap[row.company] || {};
        const price = parseFloat(r.sell_price) === 0 ? r.price : r.sell_price;
        const amount = parseFloat(r.sell_amount) === 0 ? r.amount : r.sell_amount;
        data.push({
          out_date: formatOutwardDate(row.invoicedate),
          sku: r.sku || "",
          lab: r.lab || "",
          report_no: r.report_no || "",
          polish_pcs: r.polish_pcs,
          polish_carat: r.polish_carat,
          sell_price: price,
          sell_amount: amount,
          shape: r.shape || "",
          color: r.color || "",
          clarity: r.clarity || "",
          company: comp.code || comp.name || "",
          company_name: comp.name || "",
          company_code: comp.code || "",
          party: partyMap[row.party] || "",
          party_name: partyMap[row.party] || "",
          remark: r.remark || "",
          entryno: row.entryno,
        });
      });
    }
  });

  return data.map((row, idx) => ({ ...row, no: idx + 1, key: idx + 1 }));
}

async function getTransactionPartyRows(outwardRows, report, partyMap, giaSql, companyMap = {}) {
  const productIds = [];
  const returnIds = [];
  const rowsData = [];

  outwardRows.forEach((row) => {
    const product_ids = (row.products || "").split(",").filter(Boolean);
    const return_ids = (row.out_product || "").split(",").filter(Boolean);

    if (["close_memo", "close_sale"].includes(report) && !product_ids.length && return_ids.length) {
      return_ids.forEach((id) => returnIds.push(parseInt(id, 10)));
    } else if (product_ids.length) {
      product_ids.forEach((id) => productIds.push(parseInt(id, 10)));
    }

    const duedate =
      row.duedate && row.duedate !== "0000-00-00"
        ? moment(row.duedate).format("DD/MM/YY")
        : "";

    const comp = companyMap[row.company] || {};
    rowsData.push({
      ...row,
      product_ids,
      return_ids,
      party: partyMap[row.party] || "",
      company_name: comp.name || "",
      company_code: comp.code || "",
      out_date: formatOutwardDate(row.invoicedate),
      duedate,
    });
  });

  const partyIds = [...new Set(rowsData.map((row) => row.party).filter((id) => id != null && id !== ""))];
  const contactMap = {};
  if (partyIds.length) {
    const contactPlaceholders = partyIds.map(() => "?").join(",");
    const contactRows = await queryAsync(
      `SELECT id, contact_person FROM dai_party WHERE id IN (${contactPlaceholders})`,
      partyIds
    );
    contactRows.forEach((r) => {
      contactMap[r.id] = r.contact_person || "";
    });
  }

  const returnData = {};
  const uniqueReturnIds = [...new Set(returnIds.filter(Boolean))];
  if (uniqueReturnIds.length) {
    const placeholders = uniqueReturnIds.map(() => "?").join(",");
    const sql = `SELECT r.*, p.id AS product_id,
        p.sku AS product_sku, p.report_no AS product_report_no,
        p.shape AS product_shape, p.color AS product_color,
        p.main_color AS product_main_color, p.clarity AS product_clarity,
        p.remark AS product_remark
      FROM dai_product AS p
      JOIN dai_product_return AS r ON p.id = r.product_id
      WHERE r.id IN (${placeholders})${giaSql}`;
    const rows = await queryAsync(sql, uniqueReturnIds);
    rows.forEach((r) => {
      returnData[r.id] = r;
    });
  }

  const productData = {};
  const uniqueProductIds = [...new Set(productIds.filter(Boolean))];
  if (uniqueProductIds.length) {
    const placeholders = uniqueProductIds.map(() => "?").join(",");
    const sql = `SELECT p.*, pv.*
      FROM dai_product AS p
      JOIN dai_product_value AS pv ON p.id = pv.product_id
      WHERE p.id IN (${placeholders})${giaSql}`;
    const rows = await queryAsync(sql, uniqueProductIds);
    rows.forEach((r) => {
      productData[r.id] = r;
    });
  }

  const data = [];
  rowsData.forEach((row) => {
    let tpp = 0;
    let tpc = 0;
    let ta = 0;

    const items = [];

    if (
      ["close_memo", "close_sale"].includes(report) &&
      !row.product_ids.length &&
      row.return_ids.length
    ) {
      row.return_ids.forEach((id) => {
        const jData = returnData[parseInt(id, 10)];
        if (!jData) return;
        const pcs = parseFloat(jData.pcs) || 0;
        const carat = parseFloat(jData.carat) || 0;
        const amount = parseFloat(jData.amount) || 0;
        tpp += pcs;
        tpc += carat;
        ta += amount;
        items.push({
          sku: jData.product_sku || jData.sku || "",
          report_no: jData.product_report_no || jData.report_no || jData.certificate || "",
          polish_pcs: pcs,
          polish_carat: carat,
          price: parseFloat(jData.price) || 0,
          amount,
          shape: jData.product_shape || jData.shape || "",
          color: jData.product_color || jData.product_main_color || jData.color || jData.main_color || "",
          clarity: jData.product_clarity || jData.clarity || "",
          remark: jData.product_remark || jData.remark || "",
        });
      });
    } else if (row.product_ids.length) {
      row.product_ids.forEach((id) => {
        const jData = productData[parseInt(id, 10)];
        if (!jData) return;
        const pcs = parseFloat(jData.polish_pcs) || 0;
        const carat = parseFloat(jData.polish_carat) || 0;
        const amount =
          parseFloat(jData.sell_amount) === 0 ? jData.amount : jData.sell_amount;
        const amountNum = parseFloat(amount) || 0;
        tpp += pcs;
        tpc += carat;
        ta += amountNum;
        items.push({
          sku: jData.sku || "",
          report_no: jData.report_no || jData.certificate || "",
          polish_pcs: pcs,
          polish_carat: carat,
          price: parseFloat(jData.sell_price) || parseFloat(jData.price) || 0,
          amount: amountNum,
          shape: jData.shape || "",
          color: jData.color || jData.main_color || "",
          clarity: jData.clarity || "",
          remark: jData.remark || "",
        });
      });
    }

    const tp = tpc > 0 ? ta / tpc : 0;

    data.push({
      id: row.id,
      type: (row.type || report || "").toUpperCase(),
      invoiceno: row.invoiceno || "",
      out_date: row.out_date,
      party: row.party,
      company_name: row.company_name,
      company_code: row.company_code,
      tpp,
      tpc: Number(tpc.toFixed(3)),
      tp: Number(tp.toFixed(2)),
      ta: Number(ta.toFixed(2)),
      terms: row.terms || "",
      duedate: row.duedate,
      reference: row.reference || "",
      paid_amount: Number(row.paid_amount) || 0,
      contact_person: contactMap[row.party] || "",
      items,
    });
  });

  return data.map((row, idx) => {
    const paid = Number(row.paid_amount) || 0;
    const amount = Number(row.ta) || 0;
    return {
      no: idx + 1,
      key: idx + 1,
      type: (row.type || "").toUpperCase(),
      invoice: row.invoiceno,
      date: row.out_date,
      company: row.company_code || row.company_name || "",
      company_name: row.company_name || "",
      company_code: row.company_code || "",
      party: row.party || "",
      party_name: row.party || "",
      pcs: row.tpp,
      carat: row.tpc,
      price: row.tp,
      amount,
      term: row.terms,
      dueDate: row.duedate,
      reference: row.reference,
      paid_amount: paid,
      due_amount: Number((amount - paid).toFixed(2)),
      contact_person: row.contact_person || "",
      items: Array.isArray(row.items) ? row.items : [],
    };
  });
}

async function getPurchaseTransactionRows(post, companyId, userId) {
  const report = resolveTransactionReport(post);
  const type = post.type || "party";
  if (!report || !type) return [];

  const partyVal = post.party ?? post.company;
  const partyFilter =
    partyVal && partyVal !== "0" && partyVal !== "all" && partyVal !== ""
      ? { sql: " AND party = ?", values: [partyVal] }
      : { sql: "", values: [] };

  const dateFilter = buildInvoiceDateFilter(post.cfrom || post.fromDate, post.cto || post.toDate);

  let invoiceFilter = { sql: "", values: [] };
  const invoiceNo = (post.invoice || post.invoiceNo || "").trim();
  if (invoiceNo) {
    invoiceFilter = { sql: " AND invoiceno = ?", values: [invoiceNo] };
  }

  const limit = parseInt(post.limit, 10) || 500;
  const userFilter = hideUser16(userId) ? HISTORY_HIDE_USER16_SQL : "";
  const giaSql = buildGiaFilter(post);

  const inwardSql = `SELECT * FROM dai_inward
    WHERE (deleted = 0 OR deleted IS NULL) AND company = ?${userFilter}
    AND inward_type IN ('purchase','import')${partyFilter.sql}${dateFilter.sql}${invoiceFilter.sql}
    ORDER BY date DESC, id DESC LIMIT ?`;
  // perf: party map, company map and inward rows are independent
  const [partyMap, companyMap, inwardRows] = await Promise.all([
    getPartyMap(),
    getCompanyMap(),
    queryAsync(inwardSql, [
      companyId,
      ...partyFilter.values,
      ...dateFilter.values,
      ...invoiceFilter.values,
      limit,
    ]),
  ]);

  if (!inwardRows.length) return [];

  const inwardIds = inwardRows.map((r) => r.id);
  const placeholders = inwardIds.map(() => "?").join(",");
  const productSql = `SELECT p.*, pv.*
    FROM dai_product p
    JOIN dai_product_value pv ON p.id = pv.product_id
    WHERE p.inward_id IN (${placeholders})${giaSql}`;
  const productRows = await queryAsync(productSql, inwardIds);

  const productsByInwardId = {};
  productRows.forEach((prod) => {
    if (!productsByInwardId[prod.inward_id]) productsByInwardId[prod.inward_id] = [];
    productsByInwardId[prod.inward_id].push(prod);
  });

  const data = [];
  inwardRows.forEach((row) => {
    const products = (productsByInwardId[row.id] || []).filter((prod) => {
      if (
        (prod.outward === "memo" || prod.outward === "sale") &&
        (prod.group_type !== "single" ||
          (prod.group_type === "single" && prod.outward_parent))
      ) {
        return false;
      }
      return true;
    });

    if (type === "packet") {
      products.forEach((prod) => {
        const polishCarat =
          parseFloat(prod.purchase_carat) === 0 ? prod.polish_carat : prod.purchase_carat;
        const polishPcs =
          parseFloat(prod.purchase_pcs) === 0 ? prod.polish_pcs : prod.purchase_pcs;
        const price =
          parseFloat(prod.purchase_price) === 0 ? prod.price : prod.purchase_price;
        const amount =
          parseFloat(prod.purchase_amount) === 0 ? prod.amount : prod.purchase_amount;
        const comp = companyMap[row.company] || {};
        data.push({
          type: (row.type || report || "").toUpperCase(),
          out_date: formatOutwardDate(row.invoicedate),
          sku: prod.sku || "",
          lab: prod.lab || "",
          report_no: prod.report_no || "",
          polish_pcs: polishPcs,
          polish_carat: polishCarat,
          purchase_price: price,
          purchase_amount: amount,
          shape: prod.shape || "",
          color: prod.color || "",
          clarity: prod.clarity || "",
          company: comp.code || comp.name || "",
          company_name: comp.name || "",
          company_code: comp.code || "",
          party: partyMap[row.party] || "",
          party_name: partyMap[row.party] || "",
          remark: prod.remark || "",
          entryno: row.entryno,
        });
      });
      return;
    }

    let tpp = 0;
    let tpc = 0;
    let ta = 0;

    products.forEach((prod) => {
      const polishCarat =
        parseFloat(prod.purchase_carat) === 0 ? prod.polish_carat : prod.purchase_carat;
      const polishPcs =
        parseFloat(prod.purchase_pcs) === 0 ? prod.polish_pcs : prod.purchase_pcs;
      const amount =
        parseFloat(prod.purchase_amount) === 0 ? prod.amount : prod.purchase_amount;
      tpp += parseFloat(polishPcs) || 0;
      tpc += parseFloat(polishCarat) || 0;
      ta += parseFloat(amount) || 0;
    });

    if (tpc <= 0 || ta <= 0) return;

    const finalPcs = parseFloat(row.pcs) === 0 ? tpp : row.pcs;
    const finalCarat = parseFloat(row.carat) === 0 ? tpc : row.carat;
    const tp = tpc > 0 ? ta / tpc : 0;

    const comp = companyMap[row.company] || {};
    data.push({
      no: 0,
      key: 0,
      type: (row.inward_type || report || "purchase").toUpperCase(),
      invoice: row.invoiceno || "",
      date: formatOutwardDate(row.invoicedate),
      company: comp.code || comp.name || "",
      company_name: comp.name || "",
      company_code: comp.code || "",
      party: partyMap[row.party] || "",
      party_name: partyMap[row.party] || "",
      pcs: finalPcs,
      carat: Number(parseFloat(finalCarat).toFixed(3)),
      price: Number(tp.toFixed(2)),
      amount: Number(ta.toFixed(2)),
      term: row.terms || "",
      dueDate:
        row.duedate && row.duedate !== "0000-00-00"
          ? moment(row.duedate).format("DD/MM/YY")
          : "",
      reference: row.reference || "",
      paid_amount: Number(row.paid_amount) || 0,
      due_amount: Number((Number(ta.toFixed(2)) - (Number(row.paid_amount) || 0)).toFixed(2)),
    });
  });

  return data.map((row, idx) => ({ ...row, no: idx + 1, key: idx + 1 }));
}

async function getTransactionReport(post, companyId, userId) {
  const report = resolveTransactionReport(post);
  const type = post.type || "party";
  if (!report || !type) return [];

  if (report === "purchase" || report === "import") {
    return getPurchaseTransactionRows(post, companyId, userId);
  }

  const outwardReports = ["memo", "lab", "sale", "export", "close_memo", "close_sale"];
  if (outwardReports.includes(report)) {
    return getOutwardTransactionRows(post, companyId, userId);
  }

  return [];
}

module.exports = {
  getGroupReport,
  getStoneSaleReport,
  getStonePurchaseReport,
  getStoneDetail,
  getStoneOldHistory,
  getUserMap,
  getFilterOptions,
  getPartyMap,
  getTransferHistory,
  getTransactionReport,
};
