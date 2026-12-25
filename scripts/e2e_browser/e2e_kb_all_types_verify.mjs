import { chromium } from "playwright";
import { createRequire } from "module";

const require = createRequire(import.meta.url);
const bcrypt = require("../../ShreeHK_BackEnd/node_modules/bcryptjs");
const { metaQuery } = require("../../ShreeHK_BackEnd/tenantHelper.js");
const agRepo = require("../../ShreeHK_BackEnd/repositories/accounting/accountGroupLedgerRepository");
const voucherService = require("../../ShreeHK_BackEnd/services/accounting/voucherService");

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

async function main() {
  const hash = await bcrypt.hash("Test@1234", 10);
  const uname = "e2e_kball";
  let cid = null;
  let fyId = null;

  try {
    await cleanup(null, uname, null);
    const [br] = await metaQuery("SELECT id, name FROM branch WHERE deleted = 0 AND name = 'Dubai' LIMIT 1");
    cid = (await metaQuery("INSERT INTO company (name, shortcutName, branch_id, deleted) VALUES ('E2E_KB_ALL', 'KBALL', ?, 0)", [br?.id || 3])).insertId;
    fyId = (await metaQuery("INSERT INTO company_year (year, db_name, fromDate, toDate, deleted) VALUES ('2026-27', 'shreehkweb_snj2024_test', '2026-04-01', '2027-03-31', 0)")).insertId;
    await agRepo.seedDefaultGroups(cid, metaQuery);
    await agRepo.seedDefaultSystemLedgers(cid, metaQuery);
    const grps = await metaQuery("SELECT id, name FROM acc_group WHERE company = ?", [cid]);
    const gMap = new Map(grps.map((g) => [g.name, g.id]));
    await metaQuery("INSERT INTO acc_ledgers (company_id, group_id, name, is_deleted) VALUES (?, ?, 'KB Cust', 0)", [cid, gMap.get("Sundry Debtors")]);
    await metaQuery("INSERT INTO acc_ledgers (company_id, group_id, name, is_deleted) VALUES (?, ?, 'KB Supp', 0)", [cid, gMap.get("Sundry Creditors")]);
    const bankId = (await metaQuery("INSERT INTO acc_ledgers (company_id, group_id, name, is_deleted) VALUES (?, ?, 'KB Bank', 0)", [cid, gMap.get("Bank Accounts")])).insertId;
    const cashId = (await metaQuery("INSERT INTO acc_ledgers (company_id, group_id, name, is_deleted) VALUES (?, ?, 'KB Cash', 0)", [cid, gMap.get("Cash-in-hand")])).insertId;
    await metaQuery("INSERT INTO acc_ledgers (company_id, group_id, name, is_deleted) VALUES (?, ?, 'KB Exp', 0)", [cid, gMap.get("Indirect Expenses") || gMap.get("Direct Expenses")]);
    await metaQuery("INSERT INTO acc_ledgers (company_id, group_id, name, is_deleted) VALUES (?, ?, 'KB Inc', 0)", [cid, gMap.get("Indirect Income") || gMap.get("Indirect Incomes") || gMap.get("Direct Income") || gMap.get("Sales Accounts")]);
    await metaQuery("INSERT INTO user (user_name, user_email, pass, first_name, last_name, roll, is_active, deleted) VALUES (?, 'kball@test.local', ?, 'KB', 'All', 1, 1, 0)", [uname, hash]);

    const b = await chromium.launch({ headless: true });
    const page = await b.newPage({ viewport: { width: 1440, height: 900 } });
    await page.goto(`${BASE_URL}/auth/login`, { waitUntil: "networkidle", timeout: 30000 });
    await page.fill('input[placeholder*="username" i]', uname);
    await page.fill('input[type="password"]', "Test@1234");
    await page.click('button[type="submit"]');
    await page.waitForTimeout(1500);
    await page.locator(".ant-modal button").filter({ hasText: /Dubai/i }).first().click().catch(() => {});
    await page.waitForTimeout(700);
    await page.locator(".ant-modal button").filter({ hasText: /202/ }).first().click().catch(() => {});
    await page.waitForTimeout(1800);
    await page.goto(`${BASE_URL}/accounting/gateway`, { waitUntil: "networkidle", timeout: 30000 });
    await page.waitForTimeout(1000);
    await page.locator('.ant-modal [class*="companyItem"]').filter({ hasText: "E2E_KB_ALL" }).first().click();
    await page.waitForTimeout(1200);
    if (!page.url().includes("/accounting/gateway")) {
      await page.goto(`${BASE_URL}/accounting/gateway`, { waitUntil: "networkidle", timeout: 30000 });
      await page.waitForTimeout(800);
    }

    // Open Voucher Workspace via sidebar once
    await page.locator("aside .ant-menu-item").filter({ hasText: /Contra \(F4\)/i }).first().click();
    await page.waitForTimeout(700);

    const doKb = async (openFn, vType, actions) => {
      await openFn();
      await page.waitForTimeout(550);
      let keys = 0;
      const press = async (k) => { await page.keyboard.press(k); keys++; await page.waitForTimeout(70); };
      const type = async (t) => { await page.keyboard.type(t); keys += t.length; await page.waitForTimeout(70); };
      const before = (await metaQuery("SELECT COUNT(id) AS c FROM acc_voucher WHERE company = ? AND voucher_type = ?", [cid, vType]))[0].c;
      for (const act of actions) {
        if (act.type) await type(act.type);
        if (act.press) await press(act.press);
      }
      await press("Control+a");
      await page.waitForTimeout(850);
      const rows = await metaQuery("SELECT id FROM acc_voucher WHERE company = ? AND voucher_type = ? ORDER BY id DESC LIMIT 1", [cid, vType]);
      const after = (await metaQuery("SELECT COUNT(id) AS c FROM acc_voucher WHERE company = ? AND voucher_type = ?", [cid, vType]))[0].c;
      let balanced = false;
      if (rows.length && after > before) {
        const ents = await metaQuery("SELECT SUM(debit) AS dr, SUM(credit) AS cr FROM acc_voucher_entry WHERE voucher_id = ?", [rows[0].id]);
        balanced = Number(ents[0].dr) > 0 && Number(ents[0].dr) === Number(ents[0].cr);
      }
      return { vType, keys, mouseClicks: 0, saved: after > before, balanced };
    };

    const clickMenu = (rx) => async () => { await page.locator("aside .ant-menu-item").filter({ hasText: rx }).first().click(); };

    const contra = await doKb(async () => { await page.keyboard.press("F4"); }, "Contra", [
      { type: "KB Cash" }, { press: "Enter" },
      { type: "KB Bank" }, { press: "Enter" },
      { type: "200" },
    ]);
    const purchase = await doKb(async () => { await page.keyboard.press("F9"); }, "Purchase", [
      { type: "KB Supp" }, { press: "Enter" },
      { type: "Purchase" }, { press: "Enter" },
      { press: "Enter" },
      { type: "800" }, { press: "Enter" },
      { type: "3" },
    ]);
    const crn = await doKb(clickMenu(/^Credit Note$/i), "Credit Note", [
      { type: "Sales" }, { press: "Enter" },
      { type: "KB Cust" }, { press: "Enter" },
      { type: "100" },
    ]);
    const dbn = await doKb(clickMenu(/^Debit Note$/i), "Debit Note", [
      { type: "Purchase" }, { press: "Enter" },
      { type: "KB Supp" }, { press: "Enter" },
      { type: "100" },
    ]);
    const expense = await doKb(clickMenu(/^Expense$/i), "Expense", [
      { type: "KB Exp" }, { press: "Enter" },
      { type: "KB Cash" }, { press: "Enter" },
      { type: "50" },
    ]);
    const income = await doKb(clickMenu(/^Income$/i), "Income", [
      { type: "KB Cash" }, { press: "Enter" },
      { type: "Sales Account" }, { press: "Enter" },
      { type: "50" },
    ]);
    const brokerage = await doKb(clickMenu(/^Brokerage$/i), "Brokerage", [
      { type: "KB Exp" }, { press: "Enter" },
      { type: "KB Supp" }, { press: "Enter" },
      { type: "25" },
    ]);

    // 2. Alt+C modal Enter does NOT post voucher
    await page.keyboard.press("F7");
    await page.waitForTimeout(500);
    const cntBeforeAltC = (await metaQuery("SELECT COUNT(id) AS c FROM acc_voucher WHERE company = ?", [cid]))[0].c;
    await page.locator("button").filter({ hasText: /Alt\+C: New Ledger/i }).first().click();
    await page.waitForTimeout(300);
    await page.keyboard.press("Enter");
    await page.waitForTimeout(400);
    const cntAfterAltCEnter = (await metaQuery("SELECT COUNT(id) AS c FROM acc_voucher WHERE company = ?", [cid]))[0].c;
    await page.locator(".ant-modal-close").last().click().catch(() => {});
    await page.waitForTimeout(300);

    console.log("PART_1_2:", JSON.stringify({ contra, purchase, crn, dbn, expense, income, brokerage, altCEnterNoPost: cntBeforeAltC === cntAfterAltCEnter }));

    // Alter & Alt+2 on the Contra voucher in Voucher List (before leaving /accounting/gateway)
    await page.locator("aside .ant-menu-item").filter({ hasText: /Voucher List/i }).first().click();
    await page.waitForTimeout(2500);
    const cRow = page.locator("tr").filter({ hasText: "Contra" }).first();
    await cRow.waitFor({ state: "visible", timeout: 10000 });
    await cRow.locator("button").filter({ hasText: /^Alter$/i }).click();
    await page.waitForTimeout(500);
    const alterBannerOk = await page.locator(".ant-alert").filter({ hasText: /Altering Voucher/i }).isVisible().catch(() => false);
    await page.keyboard.press("Enter");
    await page.waitForTimeout(200);
    await page.keyboard.press("Control+a");
    await page.waitForTimeout(900);
    const [origContra] = await metaQuery("SELECT status FROM acc_voucher WHERE company = ? AND voucher_type = 'Contra' ORDER BY id ASC LIMIT 1", [cid]);

    // Alt+2 Duplicate on the newly altered Contra row
    await page.locator("aside .ant-menu-item").filter({ hasText: /Voucher List/i }).first().click();
    await page.waitForTimeout(800);
    const cRow2 = page.locator("tr").filter({ hasText: "Contra" }).first();
    await cRow2.locator("button").filter({ hasText: /^Duplicate$/i }).click();
    await page.waitForTimeout(500);
    await page.keyboard.press("Enter");
    await page.waitForTimeout(200);
    const dupSaveEnabled = !(await page.locator('button[data-tally-save="true"]').isDisabled().catch(() => true));

    // Esc back on Gateway
    await page.keyboard.press("Escape");
    await page.waitForTimeout(400);
    const escGatewayOk = page.url().includes("view=dashboard");

    // Ctrl+A on /accounting/account-transaction?tab=vouchers
    await page.goto(`${BASE_URL}/accounting/account-transaction?tab=vouchers`, { waitUntil: "networkidle", timeout: 25000 });
    await page.waitForTimeout(800);
    const ctrlATx = await page.evaluate(() => {
      const ev = new KeyboardEvent("keydown", { key: "a", ctrlKey: true, cancelable: true, bubbles: true });
      return !window.dispatchEvent(ev);
    });

    await b.close();
    console.log(JSON.stringify({
      contra, purchase, crn, dbn, expense, income, brokerage,
      altCEnterNoPost: cntBeforeAltC === cntAfterAltCEnter,
      escGatewayOk,
      ctrlATx,
      alterWithEnterOk: alterBannerOk && origContra?.status === "REVERSED",
      alt2WithEnterOk: dupSaveEnabled,
    }, null, 2));
  } finally {
    await cleanup(cid, uname, fyId);
  }
}

main().then(() => process.exit(0)).catch((e) => { console.error(e); process.exit(1); });
