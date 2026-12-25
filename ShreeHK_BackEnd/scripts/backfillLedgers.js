/**
 * Idempotent backfill script: maps existing dai_party, dai_book, and acc_subgroup
 * records into acc_ledgers under each company's default system groups.
 * Dry-run by default; pass --apply to write rows.
 */
const conn = require("../connection.js");
const { seedDefaultGroups } = require("../repositories/accounting/accountGroupLedgerRepository.js");

const apply = process.argv.includes("--apply");
const q = (sql, params = []) =>
  new Promise((resolve, reject) => conn.query(sql, params, (err, rows) => (err ? reject(err) : resolve(rows))));

(async () => {
  const companies = await q("SELECT id, name FROM company WHERE deleted = 0 OR deleted IS NULL");
  const summary = { apply, partiesToCreate: 0, booksToCreate: 0, subgroupsToCreate: 0, skippedExisting: 0 };

  for (const comp of companies) {
    if (apply) await seedDefaultGroups(comp.id, q);
    const groups = await q(
      "SELECT id, name FROM acc_group WHERE company = ? AND (is_deleted = 0 OR is_deleted IS NULL) AND (deleted = 0 OR deleted IS NULL)",
      [comp.id]
    );
    const grpByName = new Map(groups.map((g) => [String(g.name).trim().toLowerCase(), g.id]));
    const existingLedgers = await q("SELECT LOWER(TRIM(name)) AS lname, party_id FROM acc_ledgers WHERE company_id = ? AND is_deleted = 0", [comp.id]);
    const existingNames = new Set(existingLedgers.map((l) => l.lname));
    const existingPartyIds = new Set(existingLedgers.filter((l) => l.party_id).map((l) => Number(l.party_id)));

    const parties = await q("SELECT id, name, type FROM dai_party WHERE company = ? AND (deleted = 0 OR deleted IS NULL)", [comp.id]);
    for (const p of parties) {
      const lname = String(p.name || "").trim().toLowerCase();
      if (!lname || existingPartyIds.has(Number(p.id)) || existingNames.has(lname)) {
        summary.skippedExisting++;
        continue;
      }
      const isCreditor = /supplier|vendor|creditor|purchase/i.test(String(p.type || ""));
      const gid = grpByName.get(isCreditor ? "sundry creditors" : "sundry debtors");
      if (gid) {
        summary.partiesToCreate++;
        existingNames.add(lname);
        if (apply) {
          await q("INSERT INTO acc_ledgers (company_id, group_id, name, party_id, is_system, is_deleted) VALUES (?, ?, ?, ?, 0, 0)", [comp.id, gid, p.name.trim(), p.id]);
        }
      }
    }

    const books = await q("SELECT id, book FROM dai_book WHERE company = ? AND (deleted = 0 OR deleted IS NULL)", [comp.id]);
    for (const b of books) {
      const lname = String(b.book || "").trim().toLowerCase();
      if (!lname || existingNames.has(lname)) {
        summary.skippedExisting++;
        continue;
      }
      const isCash = /cash/i.test(lname);
      const gid = grpByName.get(isCash ? "cash-in-hand" : "bank accounts");
      if (gid) {
        summary.booksToCreate++;
        existingNames.add(lname);
        if (apply) {
          await q("INSERT INTO acc_ledgers (company_id, group_id, name, is_system, is_deleted) VALUES (?, ?, ?, 0, 0)", [comp.id, gid, b.book.trim()]);
        }
      }
    }

    const subs = await q("SELECT id, name FROM acc_subgroup WHERE company = ? AND (deleted = 0 OR deleted IS NULL)", [comp.id]);
    for (const s of subs) {
      const lname = String(s.name || "").trim().toLowerCase();
      if (!lname || existingNames.has(lname)) {
        summary.skippedExisting++;
        continue;
      }
      const gid = grpByName.get("indirect expenses");
      if (gid) {
        summary.subgroupsToCreate++;
        existingNames.add(lname);
        if (apply) {
          await q("INSERT INTO acc_ledgers (company_id, group_id, name, is_system, is_deleted) VALUES (?, ?, ?, 0, 0)", [comp.id, gid, s.name.trim()]);
        }
      }
    }
  }

  console.log("BACKFILL_DRY_RUN:", JSON.stringify(summary));
  process.exit(0);
})().catch((e) => {
  console.error("BACKFILL_ERR:", e.message);
  process.exit(1);
});
