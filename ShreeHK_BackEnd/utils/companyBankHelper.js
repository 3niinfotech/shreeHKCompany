const connection = require("../connection");

let tableAndMigrationPromise = null;

function metaQuery(sql, params = []) {
  return new Promise((resolve, reject) => {
    const meta = connection.getMetaPool();
    meta.query(sql, params, (err, rows) => {
      if (err) return reject(err);
      resolve(rows);
    });
  });
}

function parseBankIds(val) {
  if (val == null || val === "") return [];
  if (Array.isArray(val)) {
    return val
      .map((item) => (typeof item === "object" && item !== null ? Number(item.id) : Number(item)))
      .filter((n) => Number.isInteger(n) && n > 0);
  }
  const str = String(val).trim();
  if (!str) return [];
  if (str.startsWith("[")) {
    try {
      const parsed = JSON.parse(str);
      if (Array.isArray(parsed)) {
        return parsed
          .map((item) => (typeof item === "object" && item !== null ? Number(item.id) : Number(item)))
          .filter((n) => Number.isInteger(n) && n > 0);
      }
    } catch {
      return [];
    }
  }
  return str
    .split(",")
    .map((s) => Number(String(s).trim()))
    .filter((n) => Number.isInteger(n) && n > 0);
}

function tryParseLegacyBankArray(val) {
  if (!val) return null;
  let parsed = val;
  if (typeof val === "string") {
    const trimmed = val.trim();
    if (!trimmed.startsWith("[")) return null;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      return null;
    }
  }
  if (!Array.isArray(parsed)) return null;
  const hasBankObjects = parsed.some((b) => b && typeof b === "object" && !Array.isArray(b));
  return hasBankObjects ? parsed : null;
}

async function ensureCompanyBankTable() {
  if (tableAndMigrationPromise) return tableAndMigrationPromise;

  tableAndMigrationPromise = (async () => {
    await metaQuery(`
      CREATE TABLE IF NOT EXISTS company_bank_details (
        id INT AUTO_INCREMENT PRIMARY KEY,
        company_id INT NOT NULL,
        bank_label VARCHAR(100) NULL,
        bank_name VARCHAR(255) NULL,
        ac_name VARCHAR(255) NULL,
        account_no VARCHAR(255) NULL,
        bank_code VARCHAR(100) NULL,
        branch_code VARCHAR(100) NULL,
        swift_code VARCHAR(100) NULL,
        is_primary TINYINT(1) NOT NULL DEFAULT 0,
        deleted TINYINT(1) NOT NULL DEFAULT 0,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        INDEX idx_company_bank_company_id (company_id)
      )
    `);

    try {
      await metaQuery("ALTER TABLE company_bank_details ADD COLUMN is_primary TINYINT(1) NOT NULL DEFAULT 0");
    } catch (_) {
      // already exists
    }

    const rows = await metaQuery(
      "SELECT id, bank_details FROM company WHERE bank_details IS NOT NULL AND bank_details != ''"
    );

    for (const row of rows || []) {
      const legacyBanks = tryParseLegacyBankArray(row.bank_details);
      if (!legacyBanks) continue;

      const insertedIds = [];
      for (let i = 0; i < legacyBanks.length; i++) {
        const b = legacyBanks[i];
        if (!b || !(b.bank_label || b.bank_name || b.account_no)) continue;
        const isPrimary = b.is_primary ? 1 : (insertedIds.length === 0 ? 1 : 0);
        const result = await metaQuery(
          `INSERT INTO company_bank_details
            (company_id, bank_label, bank_name, ac_name, account_no, bank_code, branch_code, swift_code, is_primary, deleted)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`,
          [
            Number(row.id),
            b.bank_label || "",
            b.bank_name || "",
            b.ac_name || "",
            b.account_no || "",
            b.bank_code || "",
            b.branch_code || "",
            b.swift_code || "",
            isPrimary,
          ]
        );
        if (result?.insertId) insertedIds.push(result.insertId);
      }

      await metaQuery("UPDATE company SET bank_details = ? WHERE id = ?", [
        insertedIds.join(","),
        Number(row.id),
      ]);
    }
  })().catch((err) => {
    tableAndMigrationPromise = null;
    throw err;
  });

  return tableAndMigrationPromise;
}

async function hydrateCompaniesWithBanks(companies = []) {
  if (!Array.isArray(companies) || companies.length === 0) return companies;
  await ensureCompanyBankTable();

  const companyIds = [
    ...new Set(companies.map((c) => Number(c.id)).filter((n) => Number.isInteger(n) && n > 0)),
  ];
  const allBankIds = [
    ...new Set(companies.flatMap((c) => parseBankIds(c.bank_details))),
  ];

  if (companyIds.length === 0 && allBankIds.length === 0) return companies;

  const whereParts = [];
  const params = [];
  if (companyIds.length > 0) {
    whereParts.push(`company_id IN (${companyIds.map(() => "?").join(",")})`);
    params.push(...companyIds);
  }
  if (allBankIds.length > 0) {
    whereParts.push(`id IN (${allBankIds.map(() => "?").join(",")})`);
    params.push(...allBankIds);
  }

  const bankRows = await metaQuery(
    `SELECT id, company_id, bank_label, bank_name, ac_name, account_no, bank_code, branch_code, swift_code, is_primary
     FROM company_bank_details
     WHERE (deleted = 0 OR deleted IS NULL) AND (${whereParts.join(" OR ")})
     ORDER BY id ASC`,
    params
  );

  const byId = new Map();
  const byCompanyId = new Map();
  for (const br of bankRows || []) {
    const clean = {
      id: Number(br.id),
      company_id: Number(br.company_id),
      bank_label: br.bank_label || "",
      bank_name: br.bank_name || "",
      ac_name: br.ac_name || "",
      account_no: br.account_no || "",
      bank_code: br.bank_code || "",
      branch_code: br.branch_code || "",
      swift_code: br.swift_code || "",
      is_primary: Boolean(br.is_primary),
    };
    byId.set(clean.id, clean);
    if (!byCompanyId.has(clean.company_id)) byCompanyId.set(clean.company_id, []);
    byCompanyId.get(clean.company_id).push(clean);
  }

  for (const c of companies) {
    const ids = parseBankIds(c.bank_details);
    c.bank_ids = ids;
    if (ids.length > 0) {
      c.bank_details = ids.map((bid) => byId.get(bid)).filter(Boolean);
    } else if (c.bank_details === "" || c.bank_details == null) {
      c.bank_details = [];
    } else {
      c.bank_details = byCompanyId.get(Number(c.id)) || [];
    }
  }

  return companies;
}

async function syncCompanyBanks(companyId, rawBankDetails) {
  await ensureCompanyBankTable();
  const cid = Number(companyId);
  if (!cid) return [];

  let parsed = rawBankDetails;
  if (typeof rawBankDetails === "string") {
    const trimmed = rawBankDetails.trim();
    if (!trimmed) {
      parsed = [];
    } else {
      try {
        parsed = JSON.parse(trimmed);
      } catch {
        parsed = [];
      }
    }
  }
  const bankList = Array.isArray(parsed)
    ? parsed.filter((b) => b && (b.bank_label || b.bank_name || b.account_no))
    : [];

  const existingRows = await metaQuery(
    "SELECT id FROM company_bank_details WHERE company_id = ? AND (deleted = 0 OR deleted IS NULL)",
    [cid]
  );
  const existingIdSet = new Set((existingRows || []).map((r) => Number(r.id)));

  let primaryIdx = bankList.findIndex((b) => b.is_primary === true || b.is_primary === 1 || b.is_primary === "1");
  if (primaryIdx === -1 && bankList.length > 0) primaryIdx = 0;

  const keptIds = [];
  for (let idx = 0; idx < bankList.length; idx++) {
    const b = bankList[idx];
    const isPrimaryVal = idx === primaryIdx ? 1 : 0;
    const bid = Number(b.id);
    if (bid && existingIdSet.has(bid)) {
      await metaQuery(
        `UPDATE company_bank_details
         SET bank_label = ?, bank_name = ?, ac_name = ?, account_no = ?, bank_code = ?, branch_code = ?, swift_code = ?, is_primary = ?, deleted = 0
         WHERE id = ? AND company_id = ?`,
        [
          b.bank_label || "",
          b.bank_name || "",
          b.ac_name || "",
          b.account_no || "",
          b.bank_code || "",
          b.branch_code || "",
          b.swift_code || "",
          isPrimaryVal,
          bid,
          cid,
        ]
      );
      keptIds.push(bid);
    } else {
      const result = await metaQuery(
        `INSERT INTO company_bank_details
          (company_id, bank_label, bank_name, ac_name, account_no, bank_code, branch_code, swift_code, is_primary, deleted)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`,
        [
          cid,
          b.bank_label || "",
          b.bank_name || "",
          b.ac_name || "",
          b.account_no || "",
          b.bank_code || "",
          b.branch_code || "",
          b.swift_code || "",
          isPrimaryVal,
        ]
      );
      if (result?.insertId) keptIds.push(result.insertId);
    }
  }

  const toDelete = [...existingIdSet].filter((eid) => !keptIds.includes(eid));
  if (toDelete.length > 0) {
    await metaQuery(
      `UPDATE company_bank_details SET deleted = 1 WHERE company_id = ? AND id IN (${toDelete.map(() => "?").join(",")})`,
      [cid, ...toDelete]
    );
  }

  await metaQuery("UPDATE company SET bank_details = ? WHERE id = ?", [
    keptIds.join(","),
    cid,
  ]);

  return keptIds;
}

module.exports = {
  ensureCompanyBankTable,
  parseBankIds,
  hydrateCompaniesWithBanks,
  syncCompanyBanks,
};
