/**
 * 1.7 Legacy acc_transaction / acc_advance -> Double-entry acc_voucher migration.
 * Defaults to --dry-run (no DB writes). Supports --company=<id> and --apply.
 */
const conn = require("../connection.js");
const helper = require("../helper.js");
const { toCents, addCents, centsToNumber } = require("../utils/moneyMath.js");
const { allocateVoucherNo, insertVoucher, insertVoucherEntries } = require("../repositories/accounting/voucherRepository.js");

const args = process.argv.slice(2);
const apply = args.includes("--apply");
const companyArg = args.find((a) => a.startsWith("--company="));
const targetCompanyId = companyArg ? parseInt(companyArg.split("=")[1], 10) : null;

const q = (sql, params = []) =>
  new Promise((resolve, reject) => conn.query(sql, params, (err, rows) => (err ? reject(err) : resolve(rows))));

function toYmd(val) {
  if (!val) return null;
  if (val instanceof Date) {
    const y = val.getFullYear();
    const m = String(val.getMonth() + 1).padStart(2, "0");
    const d = String(val.getDate()).padStart(2, "0");
    return `${y}-${m}-${d}`;
  }
  return String(val).slice(0, 10);
}

function resolveFyId(dateStr, fyList) {
  for (const fy of fyList) {
    const s = toYmd(fy.fromDate);
    const e = toYmd(fy.toDate);
    if (s && e && dateStr >= s && dateStr <= e) return fy.id;
  }
  return null;
}

(async () => {
  const companies = await q(
    targetCompanyId
      ? "SELECT id, name FROM company WHERE id = ? AND (deleted = 0 OR deleted IS NULL)"
      : "SELECT id, name FROM company WHERE (deleted = 0 OR deleted IS NULL) ORDER BY id ASC",
    targetCompanyId ? [targetCompanyId] : []
  );
  const fyList = await q("SELECT id, fromDate, toDate FROM company_year WHERE (deleted = 0 OR deleted IS NULL)");

  const report = [];

  for (const comp of companies) {
    const ledgers = await q("SELECT id, name, party_id FROM acc_ledgers WHERE company_id = ? AND is_deleted = 0", [comp.id]);
    const ledgerByPartyId = new Map(ledgers.filter((l) => l.party_id).map((l) => [Number(l.party_id), l.id]));
    const ledgerByName = new Map(ledgers.map((l) => [String(l.name).trim().toLowerCase(), l.id]));
    const books = await q("SELECT id, book FROM dai_book WHERE company = ? AND (deleted = 0 OR deleted IS NULL)", [comp.id]);
    const bookNameById = new Map(books.map((b) => [String(b.id), String(b.book).trim().toLowerCase()]));

    const resolveBookLedger = (bookVal) => {
      const s = String(bookVal ?? "").trim();
      if (!s || s === "0") return null;
      const bName = bookNameById.get(s) || s.toLowerCase();
      return ledgerByName.get(bName) || null;
    };

    const resolvePartyLedger = (partyVal) => {
      const s = String(partyVal ?? "").trim();
      if (!s || s === "0") return null;
      if (/^\d+$/.test(s) && ledgerByPartyId.has(Number(s))) return ledgerByPartyId.get(Number(s));
      return ledgerByName.get(s.toLowerCase()) || null;
    };

    const txns = await q(
      `SELECT id, book, party, amount, type, date, sale_id, purchase_id, description
       FROM acc_transaction
       WHERE company = ? AND (is_deleted = 0 OR is_deleted IS NULL) AND (deleted = 0 OR deleted IS NULL)
       ORDER BY id ASC`,
      [comp.id]
    );
    const advs = await q(
      `SELECT id, party, amount, type, book, date, description
       FROM acc_advance
       WHERE company = ? AND (deleted = 0 OR deleted IS NULL)
       ORDER BY id ASC`,
      [comp.id]
    );

    let mappable = 0;
    let unmappable = 0;
    let totalDrCents = 0n;
    let totalCrCents = 0n;
    const unmappableReasons = [];
    const planned = [];

    for (const t of txns) {
      const amtCents = toCents(t.amount);
      const amt = centsToNumber(amtCents);
      const dt = toYmd(t.date);
      const fyId = dt ? resolveFyId(dt, fyList) : null;
      const bookLedgerId = resolveBookLedger(t.book);
      const partyLedgerId = resolvePartyLedger(t.party);
      const isCr = String(t.type || "").toLowerCase() === "cr";

      if (amtCents <= 0n || !fyId || !bookLedgerId || !partyLedgerId) {
        unmappable += 1;
        unmappableReasons.push(`acc_transaction#${t.id}: missing ${!bookLedgerId ? "book" : !partyLedgerId ? "party" : !fyId ? "fy" : "amount"}`);
        continue;
      }

      const voucherType = isCr ? "Receipt" : "Payment";
      const entries = isCr
        ? [{ ledgerId: bookLedgerId, debit: amt, credit: 0 }, { ledgerId: partyLedgerId, debit: 0, credit: amt }]
        : [{ ledgerId: partyLedgerId, debit: amt, credit: 0 }, { ledgerId: bookLedgerId, debit: 0, credit: amt }];
      planned.push({ legacyTable: "acc_transaction", legacyId: t.id, voucherType, fyId, date: dt, narration: t.description || `Legacy txn #${t.id}`, entries });
      mappable += 1;
      totalDrCents = addCents(totalDrCents, amtCents);
      totalCrCents = addCents(totalCrCents, amtCents);
    }

    for (const a of advs) {
      const amtCents = toCents(a.amount);
      const amt = centsToNumber(amtCents);
      const dt = toYmd(a.date);
      const fyId = dt ? resolveFyId(dt, fyList) : null;
      const bookLedgerId = resolveBookLedger(a.book);
      const partyLedgerId = resolvePartyLedger(a.party);
      const isCr = String(a.type || "").toLowerCase() === "cr";

      if (amtCents <= 0n || !fyId || !bookLedgerId || !partyLedgerId) {
        unmappable += 1;
        unmappableReasons.push(`acc_advance#${a.id}: missing ${!partyLedgerId ? "party" : !bookLedgerId ? "book" : !fyId ? "fy" : "amount"}`);
        continue;
      }

      const voucherType = isCr ? "Receipt" : "Payment";
      const entries = isCr
        ? [{ ledgerId: bookLedgerId, debit: amt, credit: 0 }, { ledgerId: partyLedgerId, debit: 0, credit: amt }]
        : [{ ledgerId: partyLedgerId, debit: amt, credit: 0 }, { ledgerId: bookLedgerId, debit: 0, credit: amt }];
      planned.push({ legacyTable: "acc_advance", legacyId: a.id, voucherType, fyId, date: dt, narration: a.description || `Legacy advance #${a.id}`, entries });
      mappable += 1;
      totalDrCents = addCents(totalDrCents, amtCents);
      totalCrCents = addCents(totalCrCents, amtCents);
    }

    if (apply && planned.length > 0) {
      await helper.runInTransaction(async (qTx) => {
        for (const p of planned) {
          const exists = await qTx(
            "SELECT id FROM acc_voucher WHERE company = ? AND legacy_table = ? AND legacy_id = ? LIMIT 1",
            [comp.id, p.legacyTable, p.legacyId]
          );
          if (exists.length) continue;
          const vNo = await allocateVoucherNo(comp.id, p.voucherType, p.fyId, qTx);
          const vId = await insertVoucher(
            { companyId: comp.id, voucherType: p.voucherType, voucherNo: vNo, fyId: p.fyId, date: p.date, narration: p.narration, createdBy: null },
            qTx
          );
          await qTx("UPDATE acc_voucher SET legacy_table = ?, legacy_id = ? WHERE id = ?", [p.legacyTable, p.legacyId, vId]);
          await insertVoucherEntries(vId, comp.id, p.entries, qTx);
        }
      });
    }

    report.push({
      companyId: comp.id,
      companyName: comp.name,
      mappable,
      unmappable,
      totalDr: centsToNumber(totalDrCents),
      totalCr: centsToNumber(totalCrCents),
      expectedTbDiff: centsToNumber(totalDrCents - totalCrCents),
      unmappableReasons,
    });
  }

  console.log("LEGACY_MIGRATION_REPORT:", JSON.stringify({ apply, companies: report }));
  process.exit(0);
})().catch((e) => {
  console.error("ERR:", e.message);
  process.exit(1);
});
