const connection = require("../../connection.js");
const { encryptSecret } = require("../../services/lab/labCredentialVault.js");

let schemaReadyPromise = null;

function queryPool(pool, sql, params = []) {
  return new Promise((resolve, reject) => {
    pool.query(sql, params, (err, rows) => (err ? reject(err) : resolve(rows)));
  });
}

function parseJsonSafe(raw, fallback) {
  if (!raw) return fallback;
  if (typeof raw === "object") return raw;
  try {
    return JSON.parse(raw);
  } catch (_) {
    return fallback;
  }
}

/**
 * Ensure `dai_rapnet_sync_config` and `dai_rapnet_sync_log` exist on Meta DB.
 */
async function ensureRapnetSyncSchema() {
  if (schemaReadyPromise) return schemaReadyPromise;

  schemaReadyPromise = (async () => {
    const metaPool = connection.getMetaPool();

    await queryPool(
      metaPool,
      `CREATE TABLE IF NOT EXISTS dai_rapnet_sync_config (
        id INT NOT NULL AUTO_INCREMENT,
        rapnet_id VARCHAR(100) NOT NULL DEFAULT '',
        rapnet_username VARCHAR(150) NOT NULL DEFAULT '',
        rapnet_password_encrypted TEXT DEFAULT NULL,
        rapnet_client_id VARCHAR(255) NOT NULL DEFAULT '',
        rapnet_client_secret_encrypted TEXT DEFAULT NULL,
        company_ids_json TEXT DEFAULT NULL,
        company_remark_map_json TEXT DEFAULT NULL,
        group_types_json TEXT DEFAULT NULL,
        min_carat DECIMAL(10,3) DEFAULT NULL,
        max_carat DECIMAL(10,3) DEFAULT NULL,
        labs_json TEXT DEFAULT NULL,
        require_non_blank_lab TINYINT(1) NOT NULL DEFAULT 1,
        only_upload_permitted TINYINT(1) NOT NULL DEFAULT 1,
        only_pending_upload TINYINT(1) NOT NULL DEFAULT 1,
        include_memo_as_m TINYINT(1) NOT NULL DEFAULT 1,
        remove_unavailable_via_rest TINYINT(1) NOT NULL DEFAULT 1,
        replace_all TINYINT(1) NOT NULL DEFAULT 0,
        batch_size INT NOT NULL DEFAULT 200,
        max_stones_per_run INT NOT NULL DEFAULT 100,
        sync_interval_minutes INT NOT NULL DEFAULT 5,
        image_base_url VARCHAR(500) NOT NULL DEFAULT 'https://www.shreehk.com/rapnet.php?sku=',
        sync_status ENUM('RUNNING','PAUSED') NOT NULL DEFAULT 'PAUSED',
        last_run_at DATETIME DEFAULT NULL,
        last_run_status VARCHAR(30) DEFAULT NULL,
        last_run_message VARCHAR(500) DEFAULT NULL,
        updated_by INT DEFAULT NULL,
        updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        PRIMARY KEY (id)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`
    );

    await queryPool(
      metaPool,
      `CREATE TABLE IF NOT EXISTS dai_rapnet_sync_log (
        id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
        trigger_type ENUM('MANUAL','CRON','AUTO') NOT NULL DEFAULT 'MANUAL',
        status ENUM('SUCCESS','PARTIAL','FAILED','SKIPPED') NOT NULL DEFAULT 'SUCCESS',
        rapnet_id VARCHAR(100) DEFAULT NULL,
        triggered_by INT DEFAULT NULL,
        triggered_by_name VARCHAR(150) DEFAULT NULL,
        company_ids_json TEXT DEFAULT NULL,
        company_breakdown_json TEXT DEFAULT NULL,
        filter_snapshot_json LONGTEXT DEFAULT NULL,
        total_matched INT NOT NULL DEFAULT 0,
        total_uploaded INT NOT NULL DEFAULT 0,
        total_removed INT NOT NULL DEFAULT 0,
        total_skipped INT NOT NULL DEFAULT 0,
        failed_count INT NOT NULL DEFAULT 0,
        skus_json LONGTEXT DEFAULT NULL,
        removed_skus_json LONGTEXT DEFAULT NULL,
        rapnet_response TEXT DEFAULT NULL,
        error_message TEXT DEFAULT NULL,
        duration_ms INT NOT NULL DEFAULT 0,
        started_at DATETIME NOT NULL,
        finished_at DATETIME NOT NULL,
        created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY (id),
        KEY idx_rapnet_sync_started (started_at),
        KEY idx_rapnet_sync_status (status)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`
    );

    const columnsToEnsure = [
      ["dai_rapnet_sync_config", "rapnet_client_id", "VARCHAR(255) NOT NULL DEFAULT '' AFTER rapnet_password_encrypted"],
      ["dai_rapnet_sync_config", "rapnet_client_secret_encrypted", "TEXT DEFAULT NULL AFTER rapnet_client_id"],
      ["dai_rapnet_sync_config", "remove_unavailable_via_rest", "TINYINT(1) NOT NULL DEFAULT 1 AFTER include_memo_as_m"],
      ["dai_rapnet_sync_config", "max_stones_per_run", "INT NOT NULL DEFAULT 100 AFTER batch_size"],
      ["dai_rapnet_sync_log", "total_removed", "INT NOT NULL DEFAULT 0 AFTER total_uploaded"],
      ["dai_rapnet_sync_log", "removed_skus_json", "LONGTEXT DEFAULT NULL AFTER skus_json"],
    ];
    await queryPool(
      metaPool,
      "ALTER TABLE dai_rapnet_sync_log MODIFY COLUMN trigger_type ENUM('MANUAL','CRON','AUTO') NOT NULL DEFAULT 'MANUAL'"
    ).catch(() => {});
    for (const [tableName, colName, colDef] of columnsToEnsure) {
      const colExists = await queryPool(
        metaPool,
        `SELECT 1 FROM information_schema.COLUMNS
         WHERE TABLE_SCHEMA = DATABASE()
           AND TABLE_NAME = ?
           AND COLUMN_NAME = ?
         LIMIT 1`,
        [tableName, colName]
      );
      if (!colExists.length) {
        await queryPool(metaPool, `ALTER TABLE \`${tableName}\` ADD COLUMN \`${colName}\` ${colDef}`);
      }
    }

    const existing = await queryPool(metaPool, "SELECT id FROM dai_rapnet_sync_config WHERE id = 1 LIMIT 1");
    if (!existing.length) {
      let defaultCompanies = [];
      let seedRapnetId = "";
      let seedUsername = "";
      let seedEncryptedPass = null;
      try {
        const companies = await queryPool(
          metaPool,
          `SELECT id, name, shortcutName, rapnet_id, rapnet_password
           FROM company
           WHERE (deleted = 0 OR deleted IS NULL)
           ORDER BY id ASC`
        );
        defaultCompanies = companies.map((c) => Number(c.id)).filter((id) => id > 0);
        const primary =
          companies.find((c) => String(c.rapnet_id || "").trim() && String(c.rapnet_password || "").trim()) ||
          companies[0];
        if (primary) {
          seedRapnetId = String(primary.rapnet_id || "").trim();
          seedUsername = seedRapnetId;
          const plainPass = String(primary.rapnet_password || "").trim();
          if (plainPass) {
            seedEncryptedPass = encryptSecret(plainPass);
          }
        }
      } catch (_) {
        defaultCompanies = [];
      }

      await queryPool(
        metaPool,
        `INSERT INTO dai_rapnet_sync_config (
          id, rapnet_id, rapnet_username, rapnet_password_encrypted,
          company_ids_json, company_remark_map_json, group_types_json,
          labs_json, require_non_blank_lab, only_upload_permitted, only_pending_upload,
          include_memo_as_m, replace_all, batch_size, max_stones_per_run, sync_interval_minutes,
          image_base_url, sync_status
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'PAUSED')`,
        [
          1,
          seedRapnetId,
          seedUsername,
          seedEncryptedPass,
          JSON.stringify(defaultCompanies),
          JSON.stringify({}),
          JSON.stringify(["single"]),
          JSON.stringify([]),
          1,
          1,
          1,
          1,
          0,
          200,
          100,
          5,
          "https://www.shreehk.com/rapnet.php?sku=",
        ]
      );
    }
  })().catch((err) => {
    schemaReadyPromise = null;
    throw err;
  });

  return schemaReadyPromise;
}

function normalizeConfigRow(row) {
  if (!row) return null;
  return {
    id: Number(row.id) || 1,
    rapnet_id: String(row.rapnet_id || ""),
    rapnet_username: String(row.rapnet_username || row.rapnet_id || ""),
    rapnet_password_encrypted: row.rapnet_password_encrypted || null,
    rapnet_client_id: String(row.rapnet_client_id || ""),
    rapnet_client_secret_encrypted: row.rapnet_client_secret_encrypted || null,
    company_ids: parseJsonSafe(row.company_ids_json, []).map(Number).filter((n) => n > 0),
    company_remark_map: parseJsonSafe(row.company_remark_map_json, {}),
    group_types: parseJsonSafe(row.group_types_json, ["single"]),
    min_carat: row.min_carat !== null && row.min_carat !== undefined ? Number(row.min_carat) : null,
    max_carat: row.max_carat !== null && row.max_carat !== undefined ? Number(row.max_carat) : null,
    labs: parseJsonSafe(row.labs_json, []),
    require_non_blank_lab: Boolean(Number(row.require_non_blank_lab)),
    only_upload_permitted: Boolean(Number(row.only_upload_permitted)),
    only_pending_upload: Boolean(Number(row.only_pending_upload)),
    include_memo_as_m: Boolean(Number(row.include_memo_as_m)),
    remove_unavailable_via_rest:
      row.remove_unavailable_via_rest !== null && row.remove_unavailable_via_rest !== undefined
        ? Boolean(Number(row.remove_unavailable_via_rest))
        : true,
    replace_all: Boolean(Number(row.replace_all)),
    batch_size: Number(row.batch_size) || 200,
    max_stones_per_run:
      row.max_stones_per_run !== null && row.max_stones_per_run !== undefined
        ? Number(row.max_stones_per_run)
        : 100,
    sync_interval_minutes: Number(row.sync_interval_minutes) || 5,
    image_base_url: String(row.image_base_url || "https://www.shreehk.com/rapnet.php?sku="),
    sync_status: row.sync_status === "RUNNING" ? "RUNNING" : "PAUSED",
    last_run_at: row.last_run_at || null,
    last_run_status: row.last_run_status || null,
    last_run_message: row.last_run_message || null,
    updated_by: row.updated_by || null,
    updated_at: row.updated_at || null,
  };
}

async function getConfig() {
  await ensureRapnetSyncSchema();
  const metaPool = connection.getMetaPool();
  const rows = await queryPool(metaPool, "SELECT * FROM dai_rapnet_sync_config WHERE id = 1 LIMIT 1");
  return normalizeConfigRow(rows[0]);
}

async function saveConfig(data, userId) {
  await ensureRapnetSyncSchema();
  const metaPool = connection.getMetaPool();
  await queryPool(
    metaPool,
    `UPDATE dai_rapnet_sync_config
     SET rapnet_id = ?,
         rapnet_username = ?,
         rapnet_password_encrypted = ?,
         rapnet_client_id = ?,
         rapnet_client_secret_encrypted = ?,
         company_ids_json = ?,
         company_remark_map_json = ?,
         group_types_json = ?,
         min_carat = ?,
         max_carat = ?,
         labs_json = ?,
         require_non_blank_lab = ?,
         only_upload_permitted = ?,
         only_pending_upload = ?,
         include_memo_as_m = ?,
         remove_unavailable_via_rest = ?,
         replace_all = ?,
         batch_size = ?,
         max_stones_per_run = ?,
         sync_interval_minutes = ?,
         image_base_url = ?,
         updated_by = ?
     WHERE id = 1`,
    [
      data.rapnet_id,
      data.rapnet_username,
      data.rapnet_password_encrypted,
      data.rapnet_client_id || "",
      data.rapnet_client_secret_encrypted || null,
      JSON.stringify(data.company_ids || []),
      JSON.stringify(data.company_remark_map || {}),
      JSON.stringify(data.group_types || ["single"]),
      data.min_carat,
      data.max_carat,
      JSON.stringify(data.labs || []),
      data.require_non_blank_lab ? 1 : 0,
      data.only_upload_permitted ? 1 : 0,
      data.only_pending_upload ? 1 : 0,
      data.include_memo_as_m ? 1 : 0,
      data.remove_unavailable_via_rest !== false ? 1 : 0,
      data.replace_all ? 1 : 0,
      data.batch_size,
      data.max_stones_per_run,
      data.sync_interval_minutes,
      data.image_base_url,
      userId || null,
    ]
  );
  return getConfig();
}

async function setSyncStatus(status, userId) {
  await ensureRapnetSyncSchema();
  const metaPool = connection.getMetaPool();
  await queryPool(
    metaPool,
    "UPDATE dai_rapnet_sync_config SET sync_status = ?, updated_by = ? WHERE id = 1",
    [status === "RUNNING" ? "RUNNING" : "PAUSED", userId || null]
  );
  return getConfig();
}

async function updateLastRunSummary(runStatus, message) {
  await ensureRapnetSyncSchema();
  const metaPool = connection.getMetaPool();
  await queryPool(
    metaPool,
    "UPDATE dai_rapnet_sync_config SET last_run_at = NOW(), last_run_status = ?, last_run_message = ? WHERE id = 1",
    [String(runStatus || "SUCCESS").slice(0, 30), String(message || "").slice(0, 500)]
  );
}

async function listActiveCompanies() {
  const metaPool = connection.getMetaPool();
  return queryPool(
    metaPool,
    `SELECT id, name, shortcutName, rapnet_id
     FROM company
     WHERE (deleted = 0 OR deleted IS NULL)
     ORDER BY id ASC`
  );
}

async function getLatestFiscalYearDbName() {
  const metaPool = connection.getMetaPool();
  try {
    const rows = await queryPool(
      metaPool,
      `SELECT db_name
       FROM company_year
       WHERE (deleted = 0 OR deleted IS NULL) AND db_name IS NOT NULL AND TRIM(db_name) <> ''
       ORDER BY toDate DESC, id DESC
       LIMIT 1`
    );
    return rows[0]?.db_name ? String(rows[0].db_name).trim() : null;
  } catch (_) {
    return null;
  }
}

async function listAvailableLabs(poolOverride = null) {
  const pool = poolOverride || connection.getActivePool();
  const labsSet = new Set(["GIA", "HRD", "IGI", "AGS", "EGL"]);
  try {
    const labRows = await queryPool(
      pool,
      "SELECT name FROM dai_lab WHERE (deleted = 0 OR deleted IS NULL) AND name IS NOT NULL AND TRIM(name) <> ''"
    );
    for (const r of labRows || []) {
      labsSet.add(String(r.name).trim().toUpperCase());
    }
  } catch (_) {
    /* optional table */
  }
  try {
    const productLabs = await queryPool(
      pool,
      "SELECT DISTINCT UPPER(TRIM(lab)) AS lab_name FROM dai_product WHERE (deleted = 0 OR deleted IS NULL) AND lab IS NOT NULL AND TRIM(lab) <> '' LIMIT 50"
    );
    for (const r of productLabs || []) {
      if (r.lab_name) labsSet.add(String(r.lab_name).trim().toUpperCase());
    }
  } catch (_) {
    /* optional */
  }
  return Array.from(labsSet).sort();
}

/**
 * Parameterized WHERE builder for matching stones to sync/preview.
 */
function buildProductFilterWhere(filters) {
  const clauses = ["(p.deleted = 0 OR p.deleted IS NULL)"];
  const params = [];

  const companyIds = Array.isArray(filters.company_ids)
    ? filters.company_ids.map(Number).filter((id) => id > 0)
    : [];

  if (!companyIds.length) {
    clauses.push("1 = 0");
    return { clause: clauses.join(" AND "), params };
  }

  clauses.push(`p.company IN (${companyIds.map(() => "?").join(", ")})`);
  params.push(...companyIds);

  const groupTypes = Array.isArray(filters.group_types)
    ? filters.group_types.map((g) => String(g).trim().toLowerCase()).filter(Boolean)
    : ["single"];

  if (groupTypes.length > 0 && !groupTypes.includes("all")) {
    clauses.push(`LOWER(COALESCE(p.group_type, '')) IN (${groupTypes.map(() => "?").join(", ")})`);
    params.push(...groupTypes);
  }

  if (filters.min_carat !== null && filters.min_carat !== undefined && !Number.isNaN(Number(filters.min_carat))) {
    clauses.push("COALESCE(p.polish_carat, 0) >= ?");
    params.push(Number(filters.min_carat));
  }

  if (filters.max_carat !== null && filters.max_carat !== undefined && !Number.isNaN(Number(filters.max_carat))) {
    clauses.push("COALESCE(p.polish_carat, 0) <= ?");
    params.push(Number(filters.max_carat));
  }

  if (filters.require_non_blank_lab !== false) {
    clauses.push("p.lab IS NOT NULL AND TRIM(p.lab) <> ''");
  }

  const labs = Array.isArray(filters.labs)
    ? filters.labs.map((l) => String(l).trim().toUpperCase()).filter(Boolean)
    : [];
  if (labs.length > 0) {
    clauses.push(`UPPER(TRIM(COALESCE(p.lab, ''))) IN (${labs.map(() => "?").join(", ")})`);
    params.push(...labs);
  }

  if (filters.only_upload_permitted) {
    clauses.push("p.is_uploadrapnet = 1");
  }

  if (filters.only_pending_upload) {
    clauses.push("COALESCE(p.rapnet_upload, 0) = 0");
  }

  // Only exclude non-available stones during full non-pending sweeps, OR when neither REST removal nor memo sync is active
  if (!filters.only_pending_upload) {
    clauses.push("(p.outward = '' OR p.outward IS NULL)");
    clauses.push("COALESCE(p.hold, 0) = 0");
  } else if (!filters.remove_unavailable_via_rest && !filters.include_memo_as_m) {
    clauses.push("(p.outward = '' OR p.outward IS NULL)");
  }

  return { clause: clauses.join(" AND "), params };
}

async function queryMatchingProducts(filters, options = {}) {
  const pool = options.pool || connection.getActivePool();
  const limit = Math.min(Math.max(Number(options.limit) || 2000, 1), 5000);
  const { clause, params } = buildProductFilterWhere(filters);

  return queryPool(
    pool,
    `SELECT p.*,
            pv.report_no, pv.shape, pv.clarity, pv.cut, pv.polish,
            pv.symmentry, pv.f_intensity, pv.mesurment,
            pv.table_pc, pv.depth_pc, pv.intensity, pv.overtone,
            COALESCE(NULLIF(p.main_color, ''), pv.color, '') AS resolved_color
     FROM dai_product p
     LEFT JOIN dai_product_value pv ON p.id = pv.product_id
     WHERE ${clause}
     ORDER BY p.id ASC
     LIMIT ?`,
    [...params, limit]
  );
}

async function countMatchingByCompany(filters, options = {}) {
  const pool = options.pool || connection.getActivePool();
  const { clause, params } = buildProductFilterWhere(filters);

  return queryPool(
    pool,
    `SELECT p.company AS company_id,
            COUNT(*) AS matched_count,
            SUM(CASE WHEN COALESCE(p.is_uploadrapnet, 1) = 1 THEN 1 ELSE 0 END) AS upload_permitted_count,
            SUM(CASE WHEN COALESCE(p.rapnet_upload, 0) = 0 THEN 1 ELSE 0 END) AS pending_upload_count
     FROM dai_product p
     WHERE ${clause}
     GROUP BY p.company`,
    params
  );
}

async function markProductsUploaded(ids, poolOverride = null) {
  if (!ids || !ids.length) return;
  const pool = poolOverride || connection.getActivePool();
  const placeholders = ids.map(() => "?").join(", ");
  await queryPool(
    pool,
    `UPDATE dai_product SET rapnet_upload = 1 WHERE id IN (${placeholders}) AND (deleted = 0 OR deleted IS NULL)`,
    ids
  );
}

async function queryCompanySkusForRemoval(companyIds = [], poolOverride = null) {
  const pool = poolOverride || connection.getActivePool();
  const ids = (companyIds || []).map(Number).filter((id) => id > 0);
  if (!ids.length) return [];
  const placeholders = ids.map(() => "?").join(", ");
  const rows = await queryPool(
    pool,
    `SELECT DISTINCT TRIM(sku) AS sku
     FROM dai_product
     WHERE company IN (${placeholders})
       AND (deleted = 0 OR deleted IS NULL)
       AND sku IS NOT NULL
       AND TRIM(sku) <> ''`,
    ids
  );
  return (rows || []).map((r) => r.sku).filter(Boolean);
}

async function resetRapnetUploadFlagsForCompanies(companyIds = [], poolOverride = null) {
  const pool = poolOverride || connection.getActivePool();
  const ids = (companyIds || []).map(Number).filter((id) => id > 0);
  if (!ids.length) return 0;
  const placeholders = ids.map(() => "?").join(", ");
  const result = await queryPool(
    pool,
    `UPDATE dai_product
     SET rapnet_upload = 0
     WHERE company IN (${placeholders}) AND (deleted = 0 OR deleted IS NULL) AND COALESCE(rapnet_upload, 0) <> 0`,
    ids
  );
  return Number(result?.affectedRows || 0);
}

async function insertSyncLog(entry) {
  await ensureRapnetSyncSchema();
  const metaPool = connection.getMetaPool();
  const result = await queryPool(
    metaPool,
    `INSERT INTO dai_rapnet_sync_log (
      trigger_type, status, rapnet_id, triggered_by, triggered_by_name,
      company_ids_json, company_breakdown_json, filter_snapshot_json,
      total_matched, total_uploaded, total_removed, total_skipped, failed_count,
      skus_json, removed_skus_json, rapnet_response, error_message, duration_ms, started_at, finished_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      entry.trigger_type || "MANUAL",
      entry.status || "SUCCESS",
      entry.rapnet_id || null,
      entry.triggered_by || null,
      entry.triggered_by_name || null,
      JSON.stringify(entry.company_ids || []),
      JSON.stringify(entry.company_breakdown || {}),
      JSON.stringify(entry.filter_snapshot || {}),
      Number(entry.total_matched) || 0,
      Number(entry.total_uploaded) || 0,
      Number(entry.total_removed) || 0,
      Number(entry.total_skipped) || 0,
      Number(entry.failed_count) || 0,
      JSON.stringify(entry.skus || []),
      JSON.stringify(entry.removed_skus || []),
      entry.rapnet_response ? String(entry.rapnet_response).slice(0, 4000) : null,
      entry.error_message ? String(entry.error_message).slice(0, 4000) : null,
      Number(entry.duration_ms) || 0,
      entry.started_at || new Date(),
      entry.finished_at || new Date(),
    ]
  );
  return result?.insertId || null;
}

function normalizeLogRow(row, includeDetail = false) {
  if (!row) return null;
  const skus = parseJsonSafe(row.skus_json, []);
  const removedSkus = parseJsonSafe(row.removed_skus_json, []);
  const base = {
    id: Number(row.id),
    trigger_type: row.trigger_type,
    status: row.status,
    rapnet_id: row.rapnet_id,
    triggered_by: row.triggered_by,
    triggered_by_name: row.triggered_by_name,
    company_ids: parseJsonSafe(row.company_ids_json, []),
    company_breakdown: parseJsonSafe(row.company_breakdown_json, {}),
    filter_snapshot: parseJsonSafe(row.filter_snapshot_json, {}),
    total_matched: Number(row.total_matched) || 0,
    total_uploaded: Number(row.total_uploaded) || 0,
    total_removed: Number(row.total_removed) || 0,
    total_skipped: Number(row.total_skipped) || 0,
    failed_count: Number(row.failed_count) || 0,
    skus_count: Array.isArray(skus) ? skus.length : 0,
    skus_preview: Array.isArray(skus) ? skus.slice(0, 15) : [],
    removed_skus_count: Array.isArray(removedSkus) ? removedSkus.length : 0,
    removed_skus_preview: Array.isArray(removedSkus) ? removedSkus.slice(0, 15) : [],
    rapnet_response: row.rapnet_response || "",
    error_message: row.error_message || "",
    duration_ms: Number(row.duration_ms) || 0,
    started_at: row.started_at,
    finished_at: row.finished_at,
    created_at: row.created_at,
  };
  if (includeDetail) {
    base.skus = Array.isArray(skus) ? skus : [];
    base.removed_skus = Array.isArray(removedSkus) ? removedSkus : [];
  }
  return base;
}

async function listSyncLogs({ page = 1, limit = 25, status = "", triggerType = "", search = "" } = {}) {
  await ensureRapnetSyncSchema();
  const metaPool = connection.getMetaPool();
  const safePage = Math.max(Number(page) || 1, 1);
  const safeLimit = Math.min(Math.max(Number(limit) || 25, 1), 200);
  const offset = (safePage - 1) * safeLimit;

  const clauses = ["1 = 1"];
  const params = [];

  if (status) {
    clauses.push("status = ?");
    params.push(String(status).toUpperCase());
  }
  if (triggerType) {
    clauses.push("trigger_type = ?");
    params.push(String(triggerType).toUpperCase());
  }
  if (search) {
    clauses.push("(rapnet_id LIKE ? OR triggered_by_name LIKE ? OR error_message LIKE ? OR skus_json LIKE ?)");
    const term = `%${search.trim()}%`;
    params.push(term, term, term, term);
  }

  const whereSql = clauses.join(" AND ");
  const countRows = await queryPool(
    metaPool,
    `SELECT COUNT(*) AS total FROM dai_rapnet_sync_log WHERE ${whereSql}`,
    params
  );
  const rows = await queryPool(
    metaPool,
    `SELECT * FROM dai_rapnet_sync_log
     WHERE ${whereSql}
     ORDER BY id DESC
     LIMIT ? OFFSET ?`,
    [...params, safeLimit, offset]
  );

  return {
    total: Number(countRows[0]?.total || 0),
    page: safePage,
    limit: safeLimit,
    items: (rows || []).map((r) => normalizeLogRow(r, false)),
  };
}

async function getSyncLogById(id) {
  await ensureRapnetSyncSchema();
  const metaPool = connection.getMetaPool();
  const rows = await queryPool(metaPool, "SELECT * FROM dai_rapnet_sync_log WHERE id = ? LIMIT 1", [Number(id)]);
  return normalizeLogRow(rows[0], true);
}

async function recordRapnetError(poolOverride, firstProductId, skuList, errorMessage) {
  const pool = poolOverride || connection.getActivePool();
  try {
    const skuText = String(skuList || "").slice(0, 255);
    await queryPool(
      pool,
      "INSERT INTO dai_errors (product_id, sku, error_message, date) VALUES (?, ?, ?, NOW())",
      [firstProductId || 0, skuText, String(errorMessage || "RapNet upload failed")]
    );
  } catch (err) {
    console.error("[rapnetSync] Failed to write dai_errors:", err?.message || err);
  }
}

async function recordRapnetNotification(poolOverride, companyId, userId, skus) {
  if (!skus || !skus.length) return;
  const pool = poolOverride || connection.getActivePool();
  try {
    const message = skus.join(", ").slice(0, 500);
    await queryPool(
      pool,
      "INSERT INTO notification (title, message, image, user, company) VALUES (?, ?, ?, ?, ?)",
      ["ShreeHK : Rapnet Upload", message, String(skus.length), userId || 1, companyId || 1]
    );
  } catch (err) {
    console.error("[rapnetSync] Failed to write notification:", err?.message || err);
  }
}

module.exports = {
  ensureRapnetSyncSchema,
  getConfig,
  saveConfig,
  setSyncStatus,
  updateLastRunSummary,
  listActiveCompanies,
  getLatestFiscalYearDbName,
  listAvailableLabs,
  buildProductFilterWhere,
  queryMatchingProducts,
  countMatchingByCompany,
  markProductsUploaded,
  queryCompanySkusForRemoval,
  resetRapnetUploadFlagsForCompanies,
  insertSyncLog,
  listSyncLogs,
  getSyncLogById,
  recordRapnetError,
  recordRapnetNotification,
};
