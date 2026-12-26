const express = require("express");
const connection = require("../../connection.js");
const helper = require("../../helper.js");
const productHelper = require("../../productHelper.js");
const { authenticateToken } = require("../../authMiddleware.js");
const { buildUserContext } = require("../../tenantHelper.js");
const stockMovement = require("../../services/stockMovementService.js");
const stockPostingService = require("../../services/accounting/stockPostingService.js");
const { logAudit } = require("../../services/auditIntegration.js");
const { getAuditFlag } = require("../../services/auditFlagService.js");

const INWARD_HEADER_BLACKLIST = [
  "id",
  "company",
  "entryno",
  "user",
  "deleted",
  "deleted_at",
  "deleted_by",
];

const INWARD_PRODUCT_BLACKLIST = [
  "id",
  "company",
  "inward_id",
  "visibility",
  "outward",
  "outward_parent",
  "purchased_pcs",
  "purchased_carat",
  "memo_pcs",
  "memo_carat",
  "sold_pcs",
  "sold_carat",
  "onhand_pcs",
  "onhand_carat",
  "site_upload",
  "rapnet_upload",
  "is_uploadsite",
  "is_uploadrapnet",
  "deleted",
  "deleted_at",
  "deleted_by",
];

const inwardRouter = express.Router();
const moment = require("moment");
inwardRouter.use(express.json({ limit: "150mb" }));
inwardRouter.use(express.urlencoded({ extended: true, limit: "150mb" }));

const isBlank = (value) => value === undefined || value === null || String(value).trim() === "";

const SAFE_COLUMN_REGEX = /^[a-zA-Z0-9_]+$/;

function safeVal(val) {
  if (val === undefined || val === null) return "NULL";
  if (typeof val === "number" && (Number.isNaN(val) || !Number.isFinite(val))) return "NULL";
  if (val === "NaN" || val === "undefined") return "NULL";
  return connection.escape(val);
}

async function bulkInsertRecords(q, tableName, items) {
  if (!items || items.length === 0) return;
  const keySet = new Set();
  for (const item of items) {
    for (const k of Object.keys(item)) {
      if (k !== "id" && k !== "NaN" && SAFE_COLUMN_REGEX.test(k)) {
        keySet.add(k);
      }
    }
  }
  const keys = Array.from(keySet);
  if (keys.length === 0) return;

  const valueRows = items.map((item) => {
    return "(" + keys.map((k) => safeVal(item[k])).join(",") + ")";
  });

  const sql = `INSERT INTO ${tableName} (${keys.join(",")}) VALUES ${valueRows.join(",")}`;
  await q(sql);
}

inwardRouter.post("/inward/checkExist", authenticateToken, async (req, res) => {
  const { products } = req.body;

  if (!Array.isArray(products) || products.length === 0) {
    return res.status(400).json({ status: false, error: "Products are required" });
  }

  try {
    const { resolveOperatingCompanyId } = require("../../tenantHelper.js");
    let targetCompanyId = null;
    try {
      targetCompanyId = await resolveOperatingCompanyId(
        req,
        req.body.operating_company_id ?? req.body.operating_company ?? req.body.tenant_company_id
      );
    } catch {
      targetCompanyId = Number(buildUserContext(req).companyId) || 0;
    }

    let targetCompanyName = `Company #${targetCompanyId}`;
    if (targetCompanyId) {
      try {
        const compRows = await helper.query("SELECT name FROM company WHERE id = ? LIMIT 1", [targetCompanyId]);
        if (compRows?.[0]?.name) targetCompanyName = compRows[0].name;
      } catch (_) {}
    }

    let existData = [];
    let conflicts = [];
    let status = true;
    let checkedCount = 0;

    const validProducts = [];
    const uniqueSkuSet = new Set();
    for (const r of products) {
      if (r.id || isBlank(r.sku) || isBlank(r.polish_carat) || isBlank(r.price) || isBlank(r.amount)) {
        continue;
      }
      validProducts.push(r);
      uniqueSkuSet.add(String(r.sku).trim().toUpperCase());
    }
    checkedCount = validProducts.length;

    // Fast batch pre-fetch in chunks of 2,000 SKUs instead of N+1 individual queries
    const uniqueSkus = Array.from(uniqueSkuSet);
    const skuFoundMap = new Map();
    const BATCH_SIZE = 2000;

    for (let i = 0; i < uniqueSkus.length; i += BATCH_SIZE) {
      const skuChunk = uniqueSkus.slice(i, i + BATCH_SIZE);
      const prodRows = await helper.query(
        `SELECT p.id, p.sku, p.company, p.polish_pcs, p.polish_carat, p.price, p.amount,
                c.name AS company_name
         FROM dai_product p
         LEFT JOIN company c ON c.id = p.company
         WHERE UPPER(TRIM(p.sku)) IN (?)
         ORDER BY p.id ASC`,
        [skuChunk]
      );
      for (const row of (prodRows || [])) {
        const k = String(row.sku || "").trim().toUpperCase();
        if (!skuFoundMap.has(k)) {
          skuFoundMap.set(k, row);
        }
      }

      const remainingSkus = skuChunk.filter((s) => !skuFoundMap.has(s));
      if (remainingSkus.length > 0) {
        const itemRows = await helper.query(
          `SELECT ii.id, ii.sku, ii.company, c.name AS company_name
           FROM dai_inward_item ii
           LEFT JOIN company c ON c.id = ii.company
           WHERE UPPER(TRIM(ii.sku)) IN (?)
           ORDER BY ii.id DESC`,
          [remainingSkus]
        );
        for (const row of (itemRows || [])) {
          const k = String(row.sku || "").trim().toUpperCase();
          if (!skuFoundMap.has(k)) {
            skuFoundMap.set(k, row);
          }
        }
      }
    }

    for (const r of validProducts) {
      const skuKey = String(r.sku).trim();
      const found = skuFoundMap.get(skuKey.toUpperCase()) || null;

      if (found) {
        const ownerCompanyId = Number(found.company) || 0;
        const isSameCompany = targetCompanyId && ownerCompanyId === Number(targetCompanyId);

        if (isSameCompany) {
          // Allowed: Same company inwarding or adding stock to same SKU
          existData.push({
            sku: found.sku || skuKey,
            polish_carat: found.polish_carat,
            polish_pcs: found.polish_pcs,
            price: found.price,
            amount: found.amount,
          });
          status = false;
        } else {
          // Blocked: SKU belongs to a different company!
          const ownerName = found.company_name || `Company #${ownerCompanyId}`;
          conflicts.push({
            sku: skuKey,
            ownerCompanyId,
            ownerCompanyName: ownerName,
          });
        }
      }
    }

    if (checkedCount === 0) {
      return res.status(400).json({
        status: false,
        error: "No valid products to check. SKU, carat, price and amount are required.",
      });
    }

    if (conflicts.length > 0) {
      const conflictMsgs = conflicts
        .map((c) => `SKU "${c.sku}" already belongs to "${c.ownerCompanyName}"`)
        .join("; ");
      return res.status(400).json({
        status: false,
        error: `Inward purchase not allowed: ${conflictMsgs}. A stone SKU is unique across companies; you cannot inward purchase or add stock to this SKU from "${targetCompanyName}".`,
        message: `Inward purchase not allowed: ${conflictMsgs}. A stone SKU is unique across companies; you cannot inward purchase or add stock to this SKU from "${targetCompanyName}".`,
        conflicts,
      });
    }

    const message = status ? "No existing products found" : "Some products already exist";
    res.status(201).json({ status, message, data: existData });
  } catch (err) {
    console.error("inward/checkExist error:", err);
    res.status(500).json({ status: false, error: err.message });
  }
});






const INWARD_TYPE_LABELS = {
  purchase: "Purchase",
  import: "Import",
  memo: "In Memo",
  in_memo: "In Memo",
  consign: "In Consignment",
  in_consign: "In Consignment",
};

const getInwardTypeLabel = (type) => {
  if (!type) return "Inward";
  const lower = String(type).trim().toLowerCase();
  if (INWARD_TYPE_LABELS[lower]) return INWARD_TYPE_LABELS[lower];
  return lower.charAt(0).toUpperCase() + lower.slice(1);
};

function advanceIncrementId(val, fallback = 1) {
  const str = String(val ?? "").trim().replace(/-?NaN/gi, "");
  if (!str) return String(fallback);
  const parts = str.split("-");
  if (parts.length >= 2) {
    const last = parseInt(parts[parts.length - 1], 10);
    const next = Number.isNaN(last) ? fallback : last + 1;
    parts[parts.length - 1] = String(next);
    return parts.join("-");
  }
  const parsed = parseInt(str, 10);
  return String(Number.isNaN(parsed) ? fallback : parsed + 1);
}

function extractInvoiceSeq(value) {
  const n = parseInt(String(value ?? "").replace(/\D/g, ""), 10);
  return Number.isNaN(n) || n <= 0 ? 0 : n;
}

function isInwardMemoType(type) {
  const t = String(type || "").trim().toLowerCase();
  return t === "memo" || t === "consign" || t === "in_memo" || t === "in_consign";
}

/** In Memo / Consign invoice: INV-1, INV-2, … (supports company prefix) */
function formatInwardMemoInvoice(seq, customPrefix = null) {
  const n = extractInvoiceSeq(seq) || 1;
  if (customPrefix && typeof customPrefix === "string" && customPrefix.trim()) {
    const p = customPrefix.trim();
    return p.endsWith("-") ? `${p}${n}` : `${p}-${n}`;
  }
  return `INV-${n}`;
}

async function allocateInwardMemoInvoice(q, companyId) {
  const cid = Number(companyId) || helper.DEFAULT_COMPANY_ID;
  let customPrefix = "INV-";
  try {
    const compRows = await q(
      "SELECT memo_prefix, invoice_prefix FROM company WHERE id = ? LIMIT 1",
      [cid]
    );
    if (compRows?.[0]) {
      customPrefix = compRows[0].memo_prefix || compRows[0].invoice_prefix || "INV-";
    }
  } catch (_) {}

  const rows = await q(
    `SELECT invoiceno FROM dai_inward
     WHERE (company = ? OR company = ?)
       AND LOWER(TRIM(inward_type)) IN ('memo','consign','in_memo','in_consign')
       AND (deleted = 0 OR deleted IS NULL)`,
    [cid, String(cid)]
  );
  let max = 0;
  for (const r of rows || []) {
    const n = extractInvoiceSeq(r.invoiceno);
    if (n > max) max = n;
  }
  return formatInwardMemoInvoice(max + 1, customPrefix);
}

inwardRouter.post("/inward/save", authenticateToken, async (req, res) => {
  const { products, ...body } = req.body;
  const ctx = buildUserContext(req);
  const userid = ctx.userId || 1;
  const post = body;

  const stripInwardKeysFlag = getAuditFlag("FLAG_STRIP_INWARD_KEYS");
  if (stripInwardKeysFlag !== "OFF") {
    const strippedHeaderKeys = INWARD_HEADER_BLACKLIST.filter((k) =>
      Object.prototype.hasOwnProperty.call(post, k)
    );
    if (strippedHeaderKeys.length > 0) {
      if (stripInwardKeysFlag === "LOG_ONLY") {
        try {
          console.warn(
            "[AUDIT_FLAG:FLAG_STRIP_INWARD_KEYS] Inward header contains blacklisted client keys:",
            {
              userId: userid,
              keys: strippedHeaderKeys,
            }
          );
        } catch (_) {}
      } else if (stripInwardKeysFlag === "ENFORCE") {
        strippedHeaderKeys.forEach((k) => delete post[k]);
      }
    }
  }

  try {
    const { resolveOperatingCompanyId } = require("../../tenantHelper.js");
    if (!post.operating_company_id && !post.operating_company && !post.tenant_company_id) {
      return res.status(400).json({
        status: false,
        Message: "Company is required",
      });
    }
    const companyId = await resolveOperatingCompanyId(
      req,
      post.operating_company_id ?? post.operating_company ?? post.tenant_company_id
    );

    let incre_id = await helper.getIncrementEntry("inward", companyId);
    if (incre_id && String(incre_id).includes("NaN")) {
      incre_id = String(incre_id).replace(/-?NaN/gi, "") || "Inward-1";
    }
    if (!incre_id || String(incre_id).trim() === "") {
      incre_id = "Inward-1";
    }
    let reference = await helper.getIncrementEntry("reference", companyId);
    if (!reference || String(reference).trim() === "") {
      reference = "1";
    }

    const invoicedate = moment(post.invoicedate, "DD-MM-YYYY").format("YYYY-MM-DD");
    post.duedate = post.terms
      ? moment(post.duedate, "DD-MM-YYYY").format("YYYY-MM-DD")
      : invoicedate;
    post.date = invoicedate;
    post.invoicedate = invoicedate;
    post.company = companyId;
    delete post.operating_company_id;
    delete post.operating_company;
    delete post.tenant_company_id;
    post.entryno = incre_id;
    post.reference = reference;
    post.deleted = 0;
    post.user = userid;

    await stockMovement.ensureStockItemSchema(helper.query);

    const result = await helper.runInTransaction(async (q) => {
      await stockMovement.ensureStockItemSchema(q);

      const seqRows = await q(
        "SELECT inward, reference FROM dai_incrementid WHERE company = ? FOR UPDATE",
        [companyId]
      );
      if (seqRows?.[0]) {
        let lockedInward = seqRows[0].inward || incre_id;
        if (String(lockedInward).includes("NaN")) {
          lockedInward = String(lockedInward).replace(/-?NaN/gi, "") || "Inward-1";
        }
        incre_id = lockedInward;
        reference = seqRows[0].reference || reference || "1";
        post.entryno = incre_id;
        post.reference = reference;
      }

      // In Memo / Consign → INV-1, INV-2… (ignore plain client "1")
      if (isInwardMemoType(post.inward_type)) {
        post.invoiceno = await allocateInwardMemoInvoice(q, companyId);
      }

      // 1. Insert inward header
      const data = helper.insertString(post);
      const insertResult = await q(`INSERT INTO dai_inward (${data[0]}) VALUES (${data[1]})`);
      const lid = insertResult.insertId;

      // 2. Increment IDs safely
      const setNewid = advanceIncrementId(incre_id, 1);
      const nextRef = advanceIncrementId(reference, 1);
      await q(
        "UPDATE dai_incrementid SET inward = ?, reference = ? WHERE company = ?",
        [setNewid, nextRef, companyId]
      );

      let iTotal = 0;
      let iCarat = 0;
      let iPcs = 0;
      const iProducts = [];
      const skuArray = [];
      const insertedItems = [];

      // Filter valid products and pre-fetch SKUs in chunks
      const rawProducts = Array.isArray(products) ? products : [];
      const validProducts = [];
      const skuSet = new Set();
      for (const r of rawProducts) {
        if (!r.sku || !r.polish_carat || !r.price || !r.amount) continue;
        r.sku = String(r.sku || "").trim();
        validProducts.push(r);
        skuSet.add(r.sku.toUpperCase());
      }

      // Pre-fetch all existing SKUs in batches of 2000 (O(1) memory lookup)
      const uniqueSkus = Array.from(skuSet);
      const currentCompanyProductMap = new Map();
      const otherCompanyOwnerMap = new Map();
      const CHUNK_SIZE = 2000;

      for (let i = 0; i < uniqueSkus.length; i += CHUNK_SIZE) {
        const skuChunk = uniqueSkus.slice(i, i + CHUNK_SIZE);

        const currentRows = await q(
          `SELECT id, sku, company, group_type, polish_pcs, polish_carat, purchased_pcs, purchased_carat,
                  onhand_pcs, onhand_carat, memo_pcs, memo_carat, sold_pcs, sold_carat, price, cost, amount, outward
           FROM dai_product
           WHERE company = ? AND UPPER(TRIM(sku)) IN (?)
           ORDER BY id ASC`,
          [companyId, skuChunk]
        );
        for (const row of (currentRows || [])) {
          const k = String(row.sku || "").trim().toUpperCase();
          if (!currentCompanyProductMap.has(k)) {
            currentCompanyProductMap.set(k, row);
          }
        }

        const remainingSkus = skuChunk.filter((s) => !currentCompanyProductMap.has(s));
        if (remainingSkus.length > 0) {
          const otherProdRows = await q(
            `SELECT p.id, p.sku, p.company, c.name AS company_name
             FROM dai_product p
             LEFT JOIN company c ON c.id = p.company
             WHERE UPPER(TRIM(p.sku)) IN (?)
             ORDER BY p.id ASC`,
            [remainingSkus]
          );
          for (const row of (otherProdRows || [])) {
            const k = String(row.sku || "").trim().toUpperCase();
            if (!otherCompanyOwnerMap.has(k)) {
              otherCompanyOwnerMap.set(k, row);
            }
          }

          const stillRemaining = remainingSkus.filter((s) => !otherCompanyOwnerMap.has(s));
          if (stillRemaining.length > 0) {
            const otherInwardRows = await q(
              `SELECT ii.id, ii.sku, ii.company, c.name AS company_name
               FROM dai_inward_item ii
               LEFT JOIN company c ON c.id = ii.company
               WHERE UPPER(TRIM(ii.sku)) IN (?)
               ORDER BY ii.id DESC`,
              [stillRemaining]
            );
            for (const row of (otherInwardRows || [])) {
              const k = String(row.sku || "").trim().toUpperCase();
              if (!otherCompanyOwnerMap.has(k)) {
                otherCompanyOwnerMap.set(k, row);
              }
            }
          }
        }
      }

      // Buffers for batch-inserting child records
      const pendingProductValues = [];
      const pendingInwardItems = [];
      const pendingHistories = [];

      const flushPendingBatches = async () => {
        if (pendingProductValues.length > 0) {
          const itemsToInsert = pendingProductValues.splice(0, pendingProductValues.length);
          await bulkInsertRecords(q, "dai_product_value", itemsToInsert);
        }
        if (pendingInwardItems.length > 0) {
          const itemsToInsert = pendingInwardItems.splice(0, pendingInwardItems.length);
          await bulkInsertRecords(q, "dai_inward_item", itemsToInsert);
        }
        if (pendingHistories.length > 0) {
          const itemsToInsert = pendingHistories.splice(0, pendingHistories.length);
          await bulkInsertRecords(q, "dai_history", itemsToInsert);
        }
      };

      for (const r of validProducts) {
        const skuKey = r.sku;
        const skuUpper = skuKey.toUpperCase();
        let SkuData = currentCompanyProductMap.get(skuUpper) || null;

        if (!SkuData) {
          const otherOwner = otherCompanyOwnerMap.get(skuUpper) || null;
          if (otherOwner && Number(otherOwner.company) !== Number(companyId)) {
            const ownerName = otherOwner.company_name || `Company #${otherOwner.company}`;
            throw new Error(
              `SKU "${skuKey}" already belongs to company "${ownerName}". Inward purchase on this SKU is only allowed from the owning company.`
            );
          }
        }

        // Normalize Pcs: If polish_pcs is empty/0, fallback to rought_pcs (and vice versa)
        if (!r.polish_pcs || Number(r.polish_pcs) === 0) {
          if (r.rought_pcs && Number(r.rought_pcs) > 0) {
            r.polish_pcs = r.rought_pcs;
          }
        }
        if (!r.rought_pcs || Number(r.rought_pcs) === 0) {
          if (r.polish_pcs && Number(r.polish_pcs) > 0) {
            r.rought_pcs = r.polish_pcs;
          }
        }

        const itemAmount = Number(r.amount) || 0;
        const itemCarat = Number(r.polish_carat) || 0;
        const itemPcs = Number(r.polish_pcs) || 0;

        iTotal += itemAmount;
        iCarat += itemCarat;
        if (itemPcs) iPcs += itemPcs;

        if (stripInwardKeysFlag !== "OFF") {
          const strippedProductKeys = INWARD_PRODUCT_BLACKLIST.filter((k) =>
            Object.prototype.hasOwnProperty.call(r, k)
          );
          if (strippedProductKeys.length > 0) {
            if (stripInwardKeysFlag === "LOG_ONLY") {
              try {
                console.warn(
                  "[AUDIT_FLAG:FLAG_STRIP_INWARD_KEYS] Inward product row contains blacklisted client keys:",
                  {
                    sku: r.sku,
                    keys: strippedProductKeys,
                  }
                );
              } catch (_) {}
            } else if (stripInwardKeysFlag === "ENFORCE") {
              strippedProductKeys.forEach((k) => delete r[k]);
            }
          }
        }

        r.date = new Date().toISOString().slice(0, 19).replace("T", " ");
        r.inward_id = lid;
        r.company = companyId;
        r.purchase_pcs = r.polish_pcs ?? "";
        r.purchase_carat = r.polish_carat ?? "0";
        r.purchase_price = r.price ?? "0";
        r.purchase_amount = r.amount ?? "0";
        r.user = userid;

        // Logic for group_type
        let group = "";
        const gtype = r.group_type;
        const pc = Number(r.polish_pcs) || 0;
        if (pc === 1 && (gtype === "box" || gtype === "parcel")) group = gtype;
        else if (pc === 1 && (!gtype || gtype === "single")) group = "single";
        else if (pc > 1) group = "box";
        else group = "parcel";

        r.group_type = group;
        r.inward = post.inward_type;
        r.site_upload = 1;
        r.rapnet_upload = 1;

        const attr = r.attr || {};
        delete r.attr;

        // Clean extra fields that do not exist in dai_product
        const extraFields = ["bgm", "package", "measurements", "certificate"];
        extraFields.forEach((field) => delete r[field]);

        const action =
          post.inward_type === "purchase" ? post.inward_type : `in_${post.inward_type}`;
        const addPcs = Number(r.purchase_pcs ?? r.polish_pcs) || 0;
        const addCarat = Number(r.purchase_carat ?? r.polish_carat) || 0;

        // Same SKU already in inventory → PLUS qty on same stock id (memo/sale later use this row)
        if (SkuData) {
          const pid = SkuData.id;
          const bal = await stockMovement.applyInwardQty(q, pid, addPcs, addCarat, r.price, {
            cost: r.cost,
            amount: itemAmount,
          });

          await q(
            `UPDATE dai_product
             SET company = ?,
                 visibility = 1,
                 group_type = COALESCE(NULLIF(group_type, ''), ?),
                 outward = CASE
                   WHEN COALESCE(polish_carat, 0) > 0
                     AND LOWER(TRIM(COALESCE(outward, ''))) IN ('sale', 'export')
                   THEN ''
                   ELSE outward
                 END
             WHERE id = ?`,
            [companyId, group || SkuData.group_type || "single", pid]
          );
          iProducts.push(pid);
          skuArray.push(SkuData.sku);

          // Update memory representation for subsequent same-SKU rows
          SkuData.onhand_pcs = bal.onhand_pcs;
          SkuData.onhand_carat = bal.onhand_carat;

          pendingInwardItems.push({
            company: companyId,
            inward_id: lid,
            product_id: pid,
            sku: SkuData.sku,
            party: post.party || "",
            inward_type: post.inward_type,
            pcs: addPcs,
            carat: addCarat,
            price: Number(r.price) || 0,
            amount: itemAmount,
            balance_pcs: bal.onhand_pcs,
            balance_carat: bal.onhand_carat,
            entry_date: post.invoicedate,
            invoice_no: post.invoiceno || "",
            reference: post.reference || "",
            narretion: post.narretion || "",
            user: userid,
          });

          insertedItems.push({
            id: pid,
            sku: SkuData.sku,
            mfg_code: r.mfg_code || r.mfg || null,
            d_no: r.d_no || r.dno || null,
            r_pcs: r.rought_pcs ?? r.r_pcs ?? null,
            p_pcs: addPcs,
            p_carat: addCarat,
            r_carat: Number(r.rought_carat ?? r.r_carat) || 0,
            cost: Number(r.cost) || 0,
            price: Number(r.price) || 0,
            amount: itemAmount,
            color: r.color || r.main_color || null,
            loc: r.loc || r.location || null,
            lab: r.lab || null,
            report_no: r.report_no || r.reportno || null,
            shape: r.shape || null,
            clarity: r.clarity || null,
            measurements: r.measurements || r.measurement || null,
            stock_add: true,
          });

          pendingHistories.push({
            product_id: pid,
            action,
            party: post.party || "",
            narretion: post.narretion || "",
            date: post.invoicedate,
            description: `Stock add ${post.inward_type} +${addPcs}pcs / +${addCarat}ct ref ${post.reference}`,
            pcs: addPcs,
            carat: addCarat,
            balance_pcs: bal.onhand_pcs,
            balance_carat: bal.onhand_carat,
            amount: itemAmount,
            price: Number(r.price) || 0,
            sku: SkuData.sku,
            type: "cr",
            invoice: post.invoiceno || "",
            entry_from: "inward",
            entryno: lid,
            user: userid,
          });

          if (pendingInwardItems.length >= 500) {
            await flushPendingBatches();
          }
          continue;
        }

        // New main stock row (only when SKU does not exist at all)
        r.visibility = 1;
        r.company = companyId;
        r.purchased_pcs = addPcs;
        r.purchased_carat = addCarat;
        r.memo_pcs = 0;
        r.memo_carat = 0;
        r.sold_pcs = 0;
        r.sold_carat = 0;
        r.onhand_pcs = addPcs;
        r.onhand_carat = addCarat;
        skuArray.push(r.sku);

        const rData = helper.insertString(r);
        const pResult = await q(`INSERT INTO dai_product (${rData[0]}) VALUES (${rData[1]})`);
        const pid = pResult.insertId;
        iProducts.push(pid);

        // Put in currentCompanyProductMap so if another row in the same batch has same SKU, it treats it as stock-add
        currentCompanyProductMap.set(skuUpper, {
          id: pid,
          sku: r.sku,
          company: companyId,
          group_type: group || "single",
          onhand_pcs: addPcs,
          onhand_carat: addCarat,
          price: Number(r.price) || 0,
          cost: Number(r.cost) || 0,
          amount: itemAmount,
        });

        insertedItems.push({
          id: pid,
          sku: r.sku,
          mfg_code: r.mfg_code || r.mfg || null,
          d_no: r.d_no || r.dno || null,
          r_pcs: r.rought_pcs ?? r.r_pcs ?? null,
          p_pcs: r.polish_pcs ?? r.p_pcs ?? null,
          p_carat: Number(r.polish_carat) || 0,
          r_carat: Number(r.rought_carat ?? r.r_carat) || 0,
          cost: Number(r.cost) || 0,
          price: Number(r.price) || 0,
          amount: Number(r.amount) || 0,
          color: r.color || r.main_color || null,
          loc: r.loc || r.location || null,
          lab: r.lab || null,
          report_no: r.report_no || r.reportno || null,
          shape: r.shape || null,
          clarity: r.clarity || null,
          measurements: r.measurements || r.measurement || null,
        });

        attr.product_id = pid;
        pendingProductValues.push(attr);

        pendingInwardItems.push({
          company: companyId,
          inward_id: lid,
          product_id: pid,
          sku: r.sku,
          party: post.party || "",
          inward_type: post.inward_type,
          pcs: addPcs,
          carat: addCarat,
          price: Number(r.price) || 0,
          amount: itemAmount,
          balance_pcs: addPcs,
          balance_carat: addCarat,
          entry_date: post.invoicedate,
          invoice_no: post.invoiceno || "",
          reference: post.reference || "",
          narretion: post.narretion || "",
          user: userid,
        });

        pendingHistories.push({
          product_id: pid,
          action,
          party: post.party || "",
          narretion: post.narretion || "",
          date: post.invoicedate,
          description: `New Stone ${post.inward_type} with reference no is ${post.reference}`,
          pcs: addPcs,
          carat: addCarat,
          balance_pcs: addPcs,
          balance_carat: addCarat,
          amount: Number(r.amount) || 0,
          price: Number(r.price) || 0,
          sku: r.sku,
          type: "cr",
          invoice: post.invoiceno || "",
          entry_from: "inward",
          entryno: lid,
          user: userid,
        });

        if (pendingInwardItems.length >= 500) {
          await flushPendingBatches();
        }
      }

      // Flush any remaining items in the batches
      await flushPendingBatches();

      const uniqueProducts = [...new Set(iProducts.map(String))];
      await q(
        "UPDATE dai_inward SET products = ?, due_amount = ?, final_amount = ?, carat = ?, pcs = ? WHERE id = ?",
        [uniqueProducts.join(","), iTotal, iTotal, iCarat, iPcs, lid]
      );

      const track = {
        product_id:
          iProducts.length > 500
            ? iProducts.slice(0, 500).join(",") + `... (${iProducts.length} items)`
            : iProducts.join(","),
        action: post.inward_type,
        date: new Date().toISOString().slice(0, 19).replace("T", " "),
        description:
          skuArray.length > 500
            ? `New Stone import with ${post.inward_type} count: ${skuArray.length}`
            : `New Stone import with ${post.inward_type} sku: ${skuArray.join(",")}`,
        user: userid,
        company: companyId,
      };
      const trackData = helper.insertString(track);
      await q(`INSERT INTO user_track (${trackData[0]}) VALUES (${trackData[1]})`);

      await stockPostingService.postInward(q, {
        inwardId: lid,
        companyId,
        userId: userid,
        mode: "create",
      });

      return { lid, iProducts, skuArray, insertedItems, iTotal, iCarat, iPcs };
    });

    // Per-product CREATE audit log for each created diamond stock item (executed post-commit)
    if (result.insertedItems && result.insertedItems.length > 0) {
      if (result.insertedItems.length <= 100) {
        for (const item of result.insertedItems) {
          logAudit({
            actionType: "CREATE",
            moduleName: "Diamond Stock",
            recordId: item.id,
            recordReference: item.sku ? String(item.sku) : undefined,
            newValue: {
              ...item,
              inward_id: result.lid,
              inward_type: post.inward_type,
              invoice_no: post.invoiceno,
              entry_no: incre_id,
            },
            companyId,
          }).catch(console.error);
        }
      } else {
        // Bulk import summary log to prevent exhausting connection pool
        logAudit({
          actionType: "CREATE",
          moduleName: "Diamond Stock",
          recordId: result.lid,
          recordReference: `Bulk Import (${result.insertedItems.length} stones)`,
          description: `Bulk imported ${result.insertedItems.length} diamond stones for inward entry #${incre_id}`,
          newValue: {
            total_items: result.insertedItems.length,
            inward_id: result.lid,
            inward_type: post.inward_type,
            invoice_no: post.invoiceno,
            entry_no: incre_id,
            total_pcs: result.iPcs,
            total_carat: result.iCarat,
            total_amount: result.iTotal,
          },
          companyId,
        }).catch(console.error);
      }
    }

    logAudit({
      actionType: "STOCK_IN",
      moduleName: "Inward",
      recordId: result.lid,
      recordReference: String(reference || incre_id),
      newValue: {
        inward_id: result.lid,
        entry_no: incre_id,
        reference: reference,
        invoice_no: post.invoiceno,
        inward_type: post.inward_type,
        party: post.party,
        date: post.invoicedate,
        terms: post.terms,
        due_date: post.duedate,
        total_pcs: result.iPcs || 0,
        total_carat: result.iCarat || 0,
        total_amount: result.iTotal || 0,
        skus: result.skuArray,
        items: result.insertedItems,
      },
      companyId,
    }).catch(console.error);

    const typeLabel = getInwardTypeLabel(post.inward_type);
    return res.status(200).json({ status: true, message: `${typeLabel} created successfully.` });
  } catch (error) {
    console.error("inward/save error:", error);
    const status = error.statusCode || 500;
    return res.status(status).json({
      status: false,
      message: error.sqlMessage || error.message || "Failed to save inward transaction.",
    });
  }
});











// inwardRouter.post("/inward/save", async (req, res) => {
//     const { products, ...body } = req.body;
//     let userid = 1;
//     let companyId = 1;
//     let post = body;
//     const incre_id = await helper.getIncrementEntry('inward');
//     let reference = await helper.getIncrementEntry('reference');
//     return await new Promise((resolve, reject) => {
//         let iTotal = 0;
//         let iCarat = 0;
//         let iPcs = 0;
//         const cid = 1;
//         post.user = 1;

//         const invoicedate = moment(post.invoicedate, "DD-MM-YYYY").format("YYYY-MM-DD");

//         if (post.terms === '' || post.terms === 0) {
//             post.duedate = invoicedate;
//         }
//         else
//         {
//             post.duedate = moment(post.duedate, "DD-MM-YYYY").format("YYYY-MM-DD");
//         }

//         post.date = invoicedate;
//         post.invoicedate = invoicedate;
//         post.company = cid;
//         post.entryno = incre_id;
//         post.reference = reference;
//         post.deleted = 0;

//         const data = helper.insertString(post);
//         const sql = `INSERT INTO dai_inward (${data[0]}) VALUES (${data[1]})`;

//         connection.query(sql, (err, result) => {
//             if (err) {
//                 res.status(201).json({ status: false, message: err });
//                 return reject(err);
//             }

//             const lid = result.insertId;

//             const temp = incre_id.split('-');
//             temp[1] = parseInt(temp[1]) + 1;
//             const setNewid = `${temp[0]}-${temp[1]}`;
//             reference++;
//             const updateSql = `UPDATE dai_incrementid SET inward='${setNewid}', reference='${reference}'`;

//             connection.query(updateSql, (err) => {
//                 if (err) {

//                     res.status(201).json({ status: false, message: err });
//                     return reject(err);
//                 }

//                 let i = 1;
//                 let iProducts = [];
//                 let sku = [];

//                 if (post.inward_type === 'import') {
//                     const category = {
//                         name: new Date().toLocaleDateString('en-GB'),
//                         parent: 0,
//                         is_auto: 1
//                     };

//                     const categoryData = helper.insertString(category);
//                     const categorySql = `INSERT INTO category (${categoryData[0]}) VALUES (${categoryData[1]})`;

//                     connection.query(categorySql, (err, result) => {
//                         if (err) {
//                             res.status(201).json({ status: false, message: err });
//                             return reject(err);
//                         }

//                         const cid = result.insertId;
//                         //session.last_inward = lid;
//                         //session.last_cid = cid;
//                         resolve(true);
//                     });
//                 } else {
//                     let iTotal = 0;
//                     //products.forEach((r, index) => {
//                     const promises = products.map(async (r) => {

//                         if (r.sku === "" || r.polish_carat === "" || r.price === "" || r.amount === "") {
//                             return;
//                         }

//                         const SkuData = await productHelper.getDetail(r.sku, "p.sku");

//                         iTotal += parseFloat(r.amount);
//                         iCarat += parseFloat(r.polish_carat);
//                         if (r.polish_pcs !== '') {
//                             iPcs += parseFloat(r.polish_pcs);
//                         }

//                         r.date = new Date().toISOString().slice(0, 19).replace('T', ' ');
//                         r.inward_id = lid;
//                         r.company = cid;
//                         r.purchase_pcs = r.polish_pcs;
//                         r.purchase_carat = r.polish_carat;
//                         r.purchase_price = r.price;
//                         r.purchase_amount = r.amount;
//                         r.user = userid;
//                         let group = "";
//                         const gtype = r.group_type;
//                         const pc = parseFloat(r.polish_pcs);

//                         if ((pc === 1 || pc === 1.00) && (gtype === "box" || gtype === "parcel")) {
//                             group = gtype;
//                         } else if ((pc === 1 || pc === 1.00) && (gtype === "" || gtype === "single")) {
//                             group = "single";
//                         } else if (pc > 1) {
//                             group = "box";
//                         } else if (pc === "" || pc === 0) {
//                             group = "parcel";
//                         }

//                         if (SkuData !== undefined && SkuData && SkuData.group_type === "single") {
//                             return;
//                         }

//                         r.group_type = group;
//                         r.inward = post.inward_type;
//                         r.site_upload = 1;
//                         r.rapnet_upload = 1;

//                         const attr = r.attr;
//                         delete r.attr;

//                         if (SkuData === undefined || SkuData === null || Object.keys(SkuData).length === 0) {
//                             r.visibility = 1;
//                         } else {
//                             r.visibility = 0;
//                             r.parent_id = SkuData.id;
//                             if (SkuData.child_count === null) {
//                                 SkuData.child_count = 0;
//                             }
//                             const child = SkuData.child_count + 1;
//                             SkuData.child_count = child;
//                             r.sku = `${r.sku}-${child}`;
//                         }

//                         const rData = helper.insertString(r);
//                         const productSql = `INSERT INTO dai_product (${rData[0]}) VALUES (${rData[1]})`;

//                         connection.query(productSql, (err, result) => {
//                             if (err) {
//                                 res.status(201).json({ status: false, message: err });
//                                 return reject(err);
//                             }

//                             const pid = result.insertId;
//                             iProducts.push(pid);
//                             attr.product_id = pid;
//                             console.log("pid:" + pid);

//                             const attrData = helper.insertString(attr);
//                             const attrSql = `INSERT INTO dai_product_value (${attrData[0]}) VALUES (${attrData[1]})`;

//                             connection.query(attrSql, (err) => {
//                                 if (err) {
//                                     res.status(201).json({ status: false, message: err });
//                                     return reject(err);
//                                 }

//                                 let action = '';
//                                 if (post.inward_type === 'purchase') {
//                                     action = post.inward_type;
//                                 } else {
//                                     action = `in_${post.inward_type}`;
//                                 }

//                                 const history = {
//                                     product_id: pid,
//                                     action: action,
//                                     party: post.party,
//                                     narretion: post.narretion,
//                                     date: post.invoicedate,
//                                     description: `New Stone ${post.inward_type} with reference no is ${post.reference}`,
//                                     pcs: r.polish_pcs,
//                                     carat: r.polish_carat,
//                                     balance_pcs: r.polish_pcs,
//                                     balance_carat: r.polish_carat,
//                                     amount: r.amount,
//                                     price: r.price,
//                                     sku: r.sku,
//                                     type: 'cr',
//                                     invoice: post.invoiceno,
//                                     entry_from: 'inward',
//                                     entryno: lid
//                                 };

//                                 helper.addHistory(history);
//                                 if (SkuData && (SkuData.group_type === 'box' || SkuData.group_type === 'parcel')) {
//                                     SkuData.polish_pcs += parseFloat(r.polish_pcs);
//                                     SkuData.polish_carat += parseFloat(r.polish_carat);

//                                     const updateSkuSql = `UPDATE dai_product SET polish_pcs=${SkuData.polish_pcs}, polish_carat=${SkuData.polish_carat}, child_count=${SkuData.child_count} WHERE id=${SkuData.id}`;
//                                     connection.query(updateSkuSql, (err) => {
//                                         if (err) {
//                                             res.status(201).json({ status: false, message: err });
//                                             return reject(err);
//                                         }

//                                         const skuHistory = {
//                                             product_id: SkuData.id,
//                                             action: post.inward_type,
//                                             party: post.party,
//                                             narretion: post.narretion,
//                                             date: post.invoicedate,
//                                             description: `New Stone ${post.inward_type} with reference no is ${post.reference}`,
//                                             pcs: r.polish_pcs,
//                                             carat: r.polish_carat,
//                                             amount: r.amount,
//                                             price: r.price,
//                                             sku: r.sku,
//                                             type: 'cr',
//                                             invoice: post.invoiceno,
//                                             entry_from: 'inward',
//                                             entryno: lid
//                                         };

//                                         helper.addHistory(skuHistory);
//                                     });
//                                 }

//                             });
//                         });
//                     });

//                 }

//                 const finalUpdateSql = `UPDATE dai_inward SET products='${iProducts.join(',')}', due_amount=${iTotal}, final_amount=${iTotal}, carat=${iCarat}, pcs=${iPcs} WHERE id=${lid}`;
//                 console.log(finalUpdateSql);
//                 connection.query(finalUpdateSql, (err) => {
//                     if (err) {
//                         return reject(err);
//                     }

//                     const track = {
//                         product_id: iProducts.join(','),
//                         action: post.inward_type,
//                         date: new Date().toISOString().slice(0, 19).replace('T', ' '),
//                         description: `New Stone import with ${post.inward_type} sku: ${sku.join(',')}`,
//                         user: userid,
//                         company: companyId
//                     };

//                     const trackData = helper.insertString(track);
//                     const trackSql = `INSERT INTO user_track (${trackData[0]}) VALUES (${trackData[1]})`;

//                     connection.query(trackSql, (err, result) => {
//                         if (err) {
//                             res.status(201).json({ status: false, message: err });
//                             return reject(err);
//                         }

//                         const tid = result.insertId;
//                         if (post.inward_type === 'import') {
//                             // session.last_track = tid;
//                         }

//                     });
//                 });
//             });
//             res.status(201).json({ status: true, message: "Purchase created successfully." });
//         });
//     });

// });

// Get inward (purchase / in-memo) by id — same response shape as /outward/?id=
inwardRouter.get("/inward/", authenticateToken, (req, res) => {
  const id = parseInt(req?.query?.id, 10) || 0;

  if (!id) {
    return res.status(400).json({ status: false, message: "Invalid Id" });
  }

  try {
    const query = `SELECT i.*,
      COALESCE(p.name, comp.name, i.party) AS party_name,
      COALESCE(p.address, comp.address) AS party_address,
      COALESCE(p.pincode, comp.pincode) AS party_pincode,
      COALESCE(p.country, comp.country) AS party_country,
      COALESCE(p.contact_number, comp.number) AS party_contact,
      p.fax AS party_fax,
      COALESCE(p.contact_person, comp.partner) AS contact_person,
      c.name AS company_name,
      c.address AS company_address,
      c.city AS company_city,
      c.state AS company_state,
      c.pincode AS company_pincode,
      c.country AS company_country,
      c.number AS company_number,
      c.email AS company_email,
      c.website AS company_website,
      c.logo AS company_logo
    FROM dai_inward i
    LEFT JOIN dai_party p ON (i.party = CAST(p.id AS CHAR) OR i.party = p.id OR i.party = p.name)
    LEFT JOIN company comp ON (i.party = CAST(comp.id AS CHAR) OR i.party = comp.id OR i.party = comp.name OR i.party = comp.shortcutName)
    LEFT JOIN company c ON (i.company = c.id)
    WHERE i.id = ? AND (i.deleted = 0 OR i.deleted IS NULL)`;

    connection.query(query, [id], (error, data) => {
      if (error) {
        return res.status(201).json({
          status: false,
          message: "Error in Fetching data ",
          Data: error,
        });
      }

      if (!data || data.length === 0) {
        return res.status(201).json({ status: false, message: "Error in Fetching data " });
      }

      const row = data[0];
      const products = row.products || "";

      if (!products) {
        return res.status(201).json({
          status: true,
          Data: { ...row, type: row.inward_type },
          products: [],
        });
      }

      const pquery = `SELECT p.*, pv.* FROM dai_product p
        JOIN dai_product_value pv ON p.id = pv.product_id
        WHERE p.id IN (${products})`;

      connection.query(pquery, (perror, pdata) => {
        if (perror) {
          return res.status(201).json({
            status: false,
            message: "Product -  Error in Fetching data ",
            Data: perror,
          });
        }

        const productsList = (pdata || []).map((p) => ({
          ...p,
          sell_price: p.sell_price || p.purchase_price || p.price,
          sell_amount: p.sell_amount || p.purchase_amount || p.amount,
          balance_carat: p.balance_carat != null ? Number(p.balance_carat) : (p.polish_carat != null ? Number(p.polish_carat) : 0),
        }));

        return res.status(201).json({
          status: true,
          Data: { ...row, type: row.inward_type },
          products: productsList,
        });
      });
    });
  } catch (error) {
    return res.status(201).json({ status: false, message: error.message });
  }
});

inwardRouter.post("/inward/update", authenticateToken, async (req, res) => {
  const post = req.body;
  const id = parseInt(post.id, 10);
  if (!id) return res.status(400).json({ status: false, message: "Invalid id" });

  try {
    const rows = await helper.query("SELECT * FROM dai_inward WHERE id = ?", [id]);
    if (!rows.length) return res.status(404).json({ status: false, message: "Inward record not found" });
    const existing = rows[0];

    const updateFields = {};
    if (post.party != null) updateFields.party = post.party;
    if (post.other_party != null) updateFields.other_party = post.other_party;
    if (post.date != null) updateFields.date = post.date;
    if (post.invoicedate != null) updateFields.invoicedate = post.invoicedate;
    if (post.duedate != null) updateFields.duedate = post.duedate;
    if (post.terms != null) updateFields.terms = post.terms;
    if (post.reference != null) updateFields.reference = post.reference;
    if (post.invoiceno != null) updateFields.invoiceno = post.invoiceno;
    if (post.paid_amount != null) updateFields.paid_amount = Number(post.paid_amount) || 0;
    if (post.due_amount != null) updateFields.due_amount = Number(post.due_amount) || 0;
    if (post.shipping_name != null) updateFields.shipping_name = post.shipping_name;
    if (post.narretion != null) updateFields.narretion = post.narretion;

    // Shared stock-edit payload includes outward invoice bank flags (boc, citi, …)
    // and other dai_outward-only fields. dai_inward does not have those columns.
    const inwardColumns = new Set(Object.keys(existing));
    for (const key of Object.keys(updateFields)) {
      if (!inwardColumns.has(key)) delete updateFields[key];
    }

    if (Array.isArray(post.products) && post.products.length > 0) {
      let totalAmount = 0;
      let totalCarat = 0;
      let totalPcs = 0;
      for (const p of post.products) {
        if (!p.id) continue;
        const pcs = Number(p.polish_pcs ?? p.pcs) || 0;
        const carat = Number(p.polish_carat ?? p.carat) || 0;
        const price = Number(p.price ?? p.purchase_price ?? p.sell_price) || 0;
        const amount = Number(p.amount ?? p.purchase_amount ?? p.sell_amount) || Number((pcs ? price * carat : 0).toFixed(2));
        totalAmount += amount;
        totalCarat += carat;
        totalPcs += pcs;

        await helper.query(
          `UPDATE dai_product SET
             polish_pcs = ?, polish_carat = ?, onhand_pcs = ?, onhand_carat = ?,
             price = ?, amount = ?, purchase_price = ?, purchase_amount = ?,
             location = ?, remark = ?, lab = ?, mfg_code = ?, diamond_no = ?
           WHERE id = ?`,
          [
            pcs, carat, pcs, carat,
            price, amount, price, amount,
            p.location || "", p.remark || "", p.lab || "", p.mfg_code || "", p.diamond_no || "",
            p.id
          ]
        );
      }
      if (totalAmount > 0) {
        updateFields.final_amount = totalAmount;
        updateFields.carat = totalCarat;
        updateFields.pcs = totalPcs;
      }
    }

    await helper.runInTransaction(async (q) => {
      if (Object.keys(updateFields).length > 0) {
        const setClauses = Object.keys(updateFields).map((k) => `${k} = ?`).join(", ");
        const setValues = Object.values(updateFields);
        await q(`UPDATE dai_inward SET ${setClauses} WHERE id = ?`, [...setValues, id]);
      }
      await stockPostingService.postInward(q, {
        inwardId: id,
        companyId: existing.company,
        userId: req.user?.user_id || null,
        mode: "edit",
      });
    });

    logAudit({
      actionType: "UPDATE",
      moduleName: "Inward",
      recordId: id,
      recordReference: String(existing.invoiceno || existing.entryno || id),
      oldValue: existing,
      newValue: { ...existing, ...updateFields },
      companyId: existing.company,
    }).catch(console.error);

    return res.status(200).json({ status: true, message: "Inward transaction updated successfully" });
  } catch (error) {
    console.error("inward/update error:", error);
    return res.status(500).json({ status: false, message: error.message || "Failed to update inward transaction" });
  }
});

module.exports = inwardRouter;
