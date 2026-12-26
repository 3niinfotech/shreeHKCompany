import { chromium } from "playwright";
import { createRequire } from "module";
import fs from "fs";
import path from "path";

const require = createRequire(import.meta.url);
const bcrypt = require("../../ShreeHK_BackEnd/node_modules/bcryptjs");
const { metaQuery } = require("../../ShreeHK_BackEnd/tenantHelper.js");
const agRepo = require("../../ShreeHK_BackEnd/repositories/accounting/accountGroupLedgerRepository");

const BASE_URL = "http://localhost:5173";
const SHOTS = path.resolve("scripts/e2e_browser/tally_shots_v2");
fs.mkdirSync(SHOTS, { recursive: true });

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
  const uname = "e2e_parity_v2";
  let cid = null;
  let fyId = null;

  try {
    await cleanup(null, uname, null);
    const [br] = await metaQuery("SELECT id FROM branch WHERE deleted = 0 ORDER BY id ASC LIMIT 1");
    const coRes = await metaQuery("INSERT INTO company (name, shortcutName, branch_id, deleted) VALUES ('E2E_PARITY_V2', 'E2EPV2', ?, 0)", [br?.id || 1]);
    cid = coRes.insertId;
    const yrRes = await metaQuery("INSERT INTO company_year (year, db_name, fromDate, toDate, deleted) VALUES ('2026-27', 'shreehkweb_snj2024_test', '2026-04-01', '2027-03-31', 0)");
    fyId = yrRes.insertId;

    await agRepo.seedDefaultGroups(cid, metaQuery);
    await agRepo.seedDefaultSystemLedgers(cid, metaQuery);
    const grps = await metaQuery("SELECT id, name FROM acc_group WHERE company = ?", [cid]);
    const gMap = new Map(grps.map((g) => [g.name, g.id]));
    const c1 = (await metaQuery("INSERT INTO acc_ledgers (company_id, group_id, name, is_deleted) VALUES (?, ?, 'KB Customer', 0)", [cid, gMap.get("Sundry Debtors")])).insertId;
    const s1 = (await metaQuery("INSERT INTO acc_ledgers (company_id, group_id, name, is_deleted) VALUES (?, ?, 'KB Supplier', 0)", [cid, gMap.get("Sundry Creditors")])).insertId;
    const b1 = (await metaQuery("INSERT INTO acc_ledgers (company_id, group_id, name, is_deleted) VALUES (?, ?, 'KB Bank', 0)", [cid, gMap.get("Bank Accounts")])).insertId;
    const [salesLed] = await metaQuery("SELECT id FROM acc_ledgers WHERE company_id = ? AND name = 'Sales Account'", [cid]);

    await metaQuery("INSERT INTO user (user_name, user_email, pass, first_name, last_name, roll, is_active, deleted) VALUES (?, 'pv2@test.local', ?, 'Parity', 'V2', 1, 1, 0)", [uname, hash]);

    const b = await chromium.launch({ headless: true });
    const ctx = await b.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await ctx.newPage();

    await page.goto(`${BASE_URL}/auth/login`, { waitUntil: "networkidle", timeout: 30000 });
    await page.fill('input[placeholder*="username" i]', uname);
    await page.fill('input[type="password"]', "Test@1234");
    await page.click('button[type="submit"]');
    await page.waitForTimeout(1500);
    const brBtn = page.locator(".ant-modal button").filter({ hasText: /Dubai|Surat|Mumbai|Main|Antwerp/i }).first();
    if (await brBtn.isVisible().catch(() => false)) { await brBtn.click(); await page.waitForTimeout(500); }
    const yrBtn = page.locator(".ant-modal button").filter({ hasText: /202/ }).first();
    if (await yrBtn.isVisible().catch(() => false)) { await yrBtn.click(); await page.waitForTimeout(1000); }

    await page.goto(`${BASE_URL}/accounting/gateway`, { waitUntil: "networkidle", timeout: 30000 });
    await page.waitForTimeout(1000);
    const accBtn = page.locator('.ant-modal [class*="companyItem"]').filter({ hasText: "E2E_PARITY_V2" }).first();
    if (await accBtn.isVisible().catch(() => false)) { await accBtn.click(); await page.waitForTimeout(1000); }

    // 1. Keyboard-only voucher entry measurement (0 mouse clicks after page load)
    const testKbOnly = async (view, shotName) => {
      await page.goto(`${BASE_URL}/accounting/gateway?view=${view}`, { waitUntil: "networkidle", timeout: 25000 });
      await page.waitForTimeout(800);
      let keyPresses = 0;
      let fieldsFilled = 0;
      const press = async (k) => { await page.keyboard.press(k); keyPresses++; await page.waitForTimeout(60); };
      const type = async (txt) => { await page.keyboard.type(txt); keyPresses += txt.length; await page.waitForTimeout(60); };

      // Focus first form input via Tab from body
      await page.locator("main input:not([disabled])").first().focus().catch(() => {});
      // Try tabbing through fields and selecting/typing with Enter/ArrowDown
      for (let i = 0; i < 16; i++) {
        const activeInfo = await page.evaluate(() => {
          const el = document.activeElement;
          return {
            tag: el?.tagName?.toLowerCase(),
            role: el?.getAttribute("role"),
            cls: el?.className || "",
            ph: el?.getAttribute("placeholder") || "",
          };
        });
        if (activeInfo.role === "combobox") {
          await press("ArrowDown");
          await press("Enter");
          fieldsFilled++;
        } else if (activeInfo.role === "spinbutton") {
          await type("500");
          fieldsFilled++;
        } else if (activeInfo.tag === "input" && /narration/i.test(activeInfo.ph)) {
          await type("KB_TEST");
          fieldsFilled++;
        }
        await press("Tab");
      }
      await press("Control+a");
      await page.waitForTimeout(500);
      const saveDisabled = await page.locator('button[data-tally-save="true"]').isDisabled().catch(() => true);
      await page.screenshot({ path: path.join(SHOTS, shotName) });
      return { view, keyPresses, mouseClicks: 0, fieldsFilled, completedZeroClicks: !saveDisabled };
    };

    const kbReceipt = await testKbOnly("v_receipt", "kb_receipt.png");
    const kbSales = await testKbOnly("v_sales", "kb_sales.png");
    const kbJournal = await testKbOnly("v_journal", "kb_journal.png");

    // 2. Seed 10,000 balanced vouchers in TEST company 99977 for Trial Balance browser timing
    await metaQuery("DELETE FROM acc_voucher_entry WHERE company = ?", [cid]);
    await metaQuery("DELETE FROM acc_voucher WHERE company = ?", [cid]);

    const BATCH = 1000;
    for (let start = 0; start < 10000; start += BATCH) {
      const vVals = [];
      for (let i = 0; i < BATCH; i++) {
        const idx = start + i + 1;
        vVals.push([cid, "Journal", `JV-10K-${String(idx).padStart(5, "0")}`, fyId, "2026-06-15", "10k bench", "POSTED", 0, 0]);
      }
      const res = await metaQuery(
        "INSERT INTO acc_voucher (company, voucher_type, voucher_no, fy_id, date, narration, status, is_reversal, is_deleted) VALUES ?",
        [vVals]
      );
      const firstId = res.insertId;
      const eVals = [];
      for (let i = 0; i < BATCH; i++) {
        const vid = firstId + i;
        eVals.push([cid, vid, i % 2 === 0 ? c1 : s1, 100, 0, 0]);
        eVals.push([cid, vid, i % 2 === 0 ? salesLed.id : b1, 0, 100, 0]);
      }
      await metaQuery(
        "INSERT INTO acc_voucher_entry (company, voucher_id, ledger_id, debit, credit, is_deleted) VALUES ?",
        [eVals]
      );
    }

    const vCount = (await metaQuery("SELECT COUNT(id) AS c FROM acc_voucher WHERE company = ?", [cid]))[0].c;

    // Measure browser Trial Balance load time (median of 5)
    await page.goto(`${BASE_URL}/accounting/gateway?view=trial_balance`, { waitUntil: "networkidle", timeout: 60000 });
    await page.waitForTimeout(800);
    if (await page.locator(".ant-modal-close").isVisible().catch(() => false)) {
      await page.locator(".ant-modal-close").click();
      await page.waitForTimeout(400);
    }
    const tbTimesMs = [];
    for (let run = 0; run < 5; run++) {
      const t0 = Date.now();
      const respPromise = page.waitForResponse((r) => r.url().includes("/accounting/reports/trial-balance") && r.status() === 200, { timeout: 60000 });
      await page.locator("main button").filter({ hasText: /^Load$/i }).first().click();
      await respPromise;
      await page.locator(".ant-table-row").first().waitFor({ state: "visible", timeout: 30000 });
      tbTimesMs.push(Date.now() - t0);
      await page.waitForTimeout(200);
    }
    tbTimesMs.sort((a, b) => a - b);
    const medianMs = tbTimesMs[2];
    await page.screenshot({ path: path.join(SHOTS, "tb_10k.png") });
    await b.close();

    console.log(JSON.stringify({
      kbReceipt,
      kbSales,
      kbJournal,
      vouchersSeeded: vCount,
      tbTimesMs,
      tbMedianMs: medianMs,
    }, null, 2));
  } finally {
    await cleanup(cid, uname, fyId);
  }
}

main().then(() => process.exit(0)).catch((e) => { console.error(e); process.exit(1); });
