/**
 * Idempotent seed script for default system ledgers (Purchase Account, Sales Account, Round-off).
 * Usage:
 *   node scripts/seedSystemLedgers.js --dry-run
 *   node scripts/seedSystemLedgers.js --apply
 */
require("dotenv").config();
const conn = require("../connection.js");
const {
  DEFAULT_SYSTEM_LEDGERS,
  seedDefaultSystemLedgers,
} = require("../repositories/accounting/accountGroupLedgerRepository.js");

const q = (sql, params = []) =>
  new Promise((resolve, reject) => conn.query(sql, params, (err, rows) => (err ? reject(err) : resolve(rows))));

(async () => {
  const apply = process.argv.includes("--apply");
  const companies = await q(`SELECT id, name FROM company WHERE (deleted = 0 OR deleted IS NULL) ORDER BY id`);

  for (const c of companies) {
    const existing = await q(
      `SELECT name FROM acc_ledgers WHERE company_id = ? AND is_deleted = 0 AND name IN (?)`,
      [c.id, DEFAULT_SYSTEM_LEDGERS.map((d) => d.name)]
    );
    const have = new Set(existing.map((r) => r.name));
    const missing = DEFAULT_SYSTEM_LEDGERS.filter((d) => !have.has(d.name)).map((d) => d.name);
    if (apply && missing.length) {
      await seedDefaultSystemLedgers(c.id, q);
    }
    console.log(
      `Company ${c.id} (${c.name}): existing=${have.size}/3, missing=[${missing.join(", ")}]${apply && missing.length ? " -> SEEDED" : ""}`
    );
  }
  console.log(apply ? "MODE=APPLY DONE" : "MODE=DRY_RUN (pass --apply to seed)");
  process.exit(0);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
