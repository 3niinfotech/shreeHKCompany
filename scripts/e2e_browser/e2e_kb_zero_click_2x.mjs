import { chromium } from "playwright";
import { createRequire } from "module";

const require = createRequire(import.meta.url);
const bcrypt = require("../../ShreeHK_BackEnd/node_modules/bcryptjs");
const { metaQuery } = require("../../ShreeHK_BackEnd/tenantHelper.js");
const agRepo = require("../../ShreeHK_BackEnd/repositories/accounting/accountGroupLedgerRepository");

const BASE_URL = "http://localhost:5173";

async function cleanup(cid, uname, fyId) {
  if (cid) {
    await metaQuery("DELETE FROM acc_voucher_entry WHERE company = ?", [cid]).catch(() => {});
    await metaQuery("DELETE FROM acc_voucher WHERE company = ?", [cid]).catch(() => {});
    await metaQuery("DELETE FROM acc_voucher_counters WHERE company = ?", [cid]).catch(() => {});
    await metaQuery("DELETE FROM acc_ledgers WHERE company_id = ?", [cid]).catch(() => {});
    await metaQuery("DELETE FROM acc_group WHERE company = ?", [cid]).catch(() => {});
    await metaQuery("DELETE FROM company WHERE id = ?", [cid]).catch(() => {});
  }
  if (fyId) await metaQuery("DELETE FROM company_year WHERE id = ?", [fyId]).catch(() => {});
  if (uname) await metaQuery("DELETE FROM user WHERE user_name = ?", [uname]).catch(() => {});
}

async function runOnePass(passNo) {
  const hash = await bcrypt.hash("Test@1234", 10);
  const uname = `e2e_kb2x_${passNo}`;
  let cid = null;
  let fyId = null;

  try {
    await cleanup(null, uname, null);
    const [br] = await metaQuery("SELECT id, name FROM branch WHERE deleted = 0 AND name = 'Dubai' LIMIT 1");
    cid = (await metaQuery("INSERT INTO company (name, shortcutName, branch_id, deleted) VALUES (?, ?, ?, 0)", [`E2E_KB_2X_${passNo}`, `KB2X${passNo}`, br?.id || 1])).insertId;
    fyId = (await metaQuery("INSERT INTO company_year (year, db_name, fromDate, toDate, deleted) VALUES ('2026-27', 'shreehkweb_snj2024_test', '2026-04-01', '2027-03-31', 0)")).insertId;
    await agRepo.seedDefaultGroups(cid, metaQuery);
    await agRepo.seedDefaultSystemLedgers(cid, metaQuery);
    const grps = await metaQuery("SELECT id, name FROM acc_group WHERE company = ?", [cid]);
    const gMap = new Map(grps.map((g) => [g.name, g.id]));
    await metaQuery("INSERT INTO acc_ledgers (company_id, group_id, name, is_deleted) VALUES (?, ?, 'KB Cust', 0)", [cid, gMap.get("Sundry Debtors")]);
    await metaQuery("INSERT INTO acc_ledgers (company_id, group_id, name, is_deleted) VALUES (?, ?, 'KB Supp', 0)", [cid, gMap.get("Sundry Creditors")]);
    await metaQuery("INSERT INTO acc_ledgers (company_id, group_id, name, is_deleted) VALUES (?, ?, 'KB Bank', 0)", [cid, gMap.get("Bank Accounts")]);
    await metaQuery("INSERT INTO acc_ledgers (company_id, group_id, name, is_deleted) VALUES (?, ?, 'KB Cash', 0)", [cid, gMap.get("Cash-in-hand")]);
    await metaQuery("INSERT INTO user (user_name, user_email, pass, first_name, last_name, roll, is_active, deleted) VALUES (?, 'kb2x@test.local', ?, 'KB', '2X', 1, 1, 0)", [uname, hash]);

    const b = await chromium.launch({ headless: true });
    const page = await b.newPage({ viewport: { width: 1440, height: 900 } });
    const errs = [];
    page.on("response", async (r) => { if (r.status() >= 400 && !r.url().includes("favicon")) errs.push(`${r.status()} ${new URL(r.url()).pathname}: ${await r.text().catch(()=>"")}`); });
    await page.goto(`${BASE_URL}/auth/login`, { waitUntil: "networkidle", timeout: 30000 });
    await page.fill('input[placeholder*="username" i]', uname);
    await page.fill('input[type="password"]', "Test@1234");
    await page.click('button[type="submit"]');
    await page.waitForTimeout(1500);
    const brBtn = page.locator(".ant-modal button").filter({ hasText: /Dubai|Surat|Mumbai|Main|Antwerp/i }).first();
    if (await brBtn.isVisible().catch(() => false)) { await brBtn.click(); await page.waitForTimeout(700); }
    const yrBtn = page.locator(".ant-modal button").filter({ hasText: /202/ }).first();
    if (await yrBtn.isVisible().catch(() => false)) { await yrBtn.click(); await page.waitForTimeout(1800); }
    await page.goto(`${BASE_URL}/accounting/gateway`, { waitUntil: "networkidle", timeout: 30000 });
    await page.waitForTimeout(1000);
    const accBtn = page.locator('.ant-modal [class*="companyItem"]').filter({ hasText: `E2E_KB_2X_${passNo}` }).first();
    if (await accBtn.isVisible().catch(() => false)) { await accBtn.click(); await page.waitForTimeout(1200); }
    else { await page.locator('.ant-modal-close').click().catch(() => {}); }
    if (!page.url().includes("/accounting/gateway")) {
      await page.goto(`${BASE_URL}/accounting/gateway`, { waitUntil: "networkidle", timeout: 30000 });
      await page.waitForTimeout(800);
    }
    // Open Receipt (F6) via sidebar so TallyVoucherWorkspace mounts without reloading page
    await page.locator("aside .ant-menu-item").filter({ hasText: /Receipt \(F6\)/i }).first().click().catch(() => {});
    await page.waitForTimeout(700);

    const doKb = async (shortcutKey, vType, actions) => {
      await page.keyboard.press(shortcutKey);
      await page.waitForTimeout(50);
      const startActive = await page.evaluate(() => document.activeElement?.tagName + ":" + (document.activeElement?.getAttribute("role") || "") + ":" + (document.activeElement?.className || "").slice(0, 40));
      let keys = 0;
      const press = async (k) => { await page.keyboard.press(k); keys++; await page.waitForTimeout(70); };
      const type = async (t) => { await page.keyboard.type(t); keys += t.length; await page.waitForTimeout(70); };

      const before = (await metaQuery("SELECT COUNT(id) AS c FROM acc_voucher WHERE company = ? AND voucher_type = ?", [cid, vType]))[0].c;
      for (const act of actions) {
        if (act.type) await type(act.type);
        if (act.press) await press(act.press);
      }
      const dom = await page.evaluate(() => ({
        url: location.pathname + location.search,
        selects: [...document.querySelectorAll("main .ant-select-selection-item")].map((e) => e.textContent?.trim()),
        nums: [...document.querySelectorAll("main input.ant-input-number-input")].map((e) => e.value),
        saveDisabled: document.querySelector('button[data-tally-save="true"]')?.disabled,
      }));
      await press("Control+a");
      await page.waitForTimeout(900);
      const rows = await metaQuery("SELECT id, voucher_no FROM acc_voucher WHERE company = ? AND voucher_type = ? ORDER BY id DESC LIMIT 1", [cid, vType]);
      const after = (await metaQuery("SELECT COUNT(id) AS c FROM acc_voucher WHERE company = ? AND voucher_type = ?", [cid, vType]))[0].c;
      let balanced = false;
      if (rows.length && after > before) {
        const ents = await metaQuery("SELECT SUM(debit) AS dr, SUM(credit) AS cr FROM acc_voucher_entry WHERE voucher_id = ?", [rows[0].id]);
        balanced = Number(ents[0].dr) > 0 && Number(ents[0].dr) === Number(ents[0].cr);
      }
      return { shortcutKey, keys, mouseClicks: 0, saved: after > before, balanced, startActive, dom };
    };

    const receipt = await doKb("F6", "Receipt", [
      { type: "KB Bank" }, { press: "Enter" },
      { type: "KB Cust" }, { press: "Enter" },
      { type: "500" },
    ]);
    const payment = await doKb("F5", "Payment", [
      { type: "KB Bank" }, { press: "Enter" },
      { type: "KB Supp" }, { press: "Enter" },
      { type: "300" },
    ]);
    const journal = await doKb("F7", "Journal", [
      { type: "KB Bank" }, { press: "Enter" },
      { type: "250" }, { press: "Enter" }, { press: "Enter" },
      { type: "KB Cust" }, { press: "Enter" }, { press: "Enter" },
      { type: "250" },
    ]);
    const sales = await doKb("F8", "Sales", [
      { type: "KB Cust" }, { press: "Enter" },
      { type: "Sales" }, { press: "Enter" },
      { press: "Enter" }, // skip optional HSN
      { type: "1000" }, { press: "Enter" },
      { type: "3" },
    ]);

    // Income via keyboard-only (0 clicks): open via sidebar once, then 0 clicks on form (Field 1 = Income Ledger, Field 2 = Cash/Bank, Field 3 = Amount)
    await page.locator("aside .ant-menu-item").filter({ hasText: /^Income$/i }).first().click();
    await page.waitForTimeout(600);
    let incKeys = 0;
    const incBefore = (await metaQuery("SELECT COUNT(id) AS c FROM acc_voucher WHERE company = ? AND voucher_type = 'Income'", [cid]))[0].c;
    for (const act of [{ type: "Sales" }, { press: "Enter" }, { type: "KB Cash" }, { press: "Enter" }, { type: "50" }, { press: "Control+a" }]) {
      if (act.type) { await page.keyboard.type(act.type); incKeys += act.type.length; }
      if (act.press) { await page.keyboard.press(act.press); incKeys++; }
      await page.waitForTimeout(70);
    }
    await page.waitForTimeout(850);
    const incRows = await metaQuery("SELECT id FROM acc_voucher WHERE company = ? AND voucher_type = 'Income' ORDER BY id DESC LIMIT 1", [cid]);
    const incAfter = (await metaQuery("SELECT COUNT(id) AS c FROM acc_voucher WHERE company = ? AND voucher_type = 'Income'", [cid]))[0].c;
    let incBalanced = false;
    if (incRows.length && incAfter > incBefore) {
      const ents = await metaQuery("SELECT SUM(debit) AS dr, SUM(credit) AS cr FROM acc_voucher_entry WHERE voucher_id = ?", [incRows[0].id]);
      incBalanced = Number(ents[0].dr) > 0 && Number(ents[0].dr) === Number(ents[0].cr);
    }
    const income = { shortcutKey: "sidebar", keys: incKeys, mouseClicks: 0, saved: incAfter > incBefore, balanced: incBalanced };
    console.log("KB_RESULTS_PASS_" + passNo, JSON.stringify({ receipt, payment, journal, sales }));
    if (errs.length) console.log("PASS_" + passNo + "_ERRS:", JSON.stringify(errs));

    // Also verify mouse entry still works on Journal (switch via F7)
    await page.keyboard.press("F7");
    await page.waitForTimeout(700);
    const jBeforeMouse = (await metaQuery("SELECT COUNT(id) AS c FROM acc_voucher WHERE company = ? AND voucher_type = 'Journal'", [cid]))[0].c;
    const entryTbl = page.locator("main .ant-table").first();
    const combos = entryTbl.locator(".ant-select");
    await combos.nth(0).click();
    await page.waitForTimeout(200);
    await page.locator(".ant-select-dropdown:visible .ant-select-item-option").nth(0).click();
    await entryTbl.locator("input.ant-input-number-input").nth(0).fill("150");
    await combos.nth(1).click();
    await page.waitForTimeout(200);
    await page.locator(".ant-select-dropdown:visible .ant-select-item-option").nth(1).click();
    await entryTbl.locator("input.ant-input-number-input").nth(3).fill("150");
    await page.locator('button[data-tally-save="true"]').click();
    await page.waitForTimeout(900);
    const jCount = (await metaQuery("SELECT COUNT(id) AS c FROM acc_voucher WHERE company = ? AND voucher_type = 'Journal'", [cid]))[0].c;

    await b.close();
    return { passNo, receipt, payment, journal, sales, income, mouseJournalSaved: jCount > jBeforeMouse, errs: errs.slice(0, 5) };
  } finally {
    await cleanup(cid, uname, fyId);
  }
}

(async () => {
  const runs = [];
  for (let i = 1; i <= 5; i++) {
    runs.push(await runOnePass(i));
  }
  const summary = {
    journal: { pass: runs.filter((r) => r.journal.saved && r.journal.balanced).length, keys: runs[0].journal.keys },
    receipt: { pass: runs.filter((r) => r.receipt.saved && r.receipt.balanced).length, keys: runs[0].receipt.keys },
    payment: { pass: runs.filter((r) => r.payment.saved && r.payment.balanced).length, keys: runs[0].payment.keys },
    sales: { pass: runs.filter((r) => r.sales.saved && r.sales.balanced).length, keys: runs[0].sales.keys },
    income: { pass: runs.filter((r) => r.income.saved && r.income.balanced).length, keys: runs[0].income.keys },
  };
  console.log(JSON.stringify({ summary }, null, 2));
  process.exit(0);
})();
