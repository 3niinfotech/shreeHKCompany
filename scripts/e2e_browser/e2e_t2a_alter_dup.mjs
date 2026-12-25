import { chromium } from "playwright";
import { createRequire } from "module";

const require = createRequire(import.meta.url);
const bcrypt = require("../../ShreeHK_BackEnd/node_modules/bcryptjs");
const { metaQuery } = require("../../ShreeHK_BackEnd/tenantHelper.js");
const voucherService = require("../../ShreeHK_BackEnd/services/accounting/voucherService.js");

const BASE_URL = "http://localhost:5173";

async function main() {
  const hash = await bcrypt.hash("Test@1234", 10);
  const uname = "e2e_t2a_99971";
  let userId = null;
  let companyId = null;
  let fyId = null;
  const createdVoucherIds = [];

  try {
    await metaQuery("DELETE FROM user WHERE user_name = ?", [uname]);
    const [co] = await metaQuery("SELECT id FROM company WHERE deleted = 0 ORDER BY id ASC LIMIT 1");
    const [yr] = await metaQuery("SELECT id, DATE_FORMAT(fromDate, '%Y-%m-%d') AS fromDate FROM company_year WHERE deleted = 0 ORDER BY id DESC LIMIT 1");
    companyId = co.id;
    fyId = yr.id;
    const vDate = yr.fromDate;

    const uRes = await metaQuery(
      "INSERT INTO user (user_name, user_email, pass, first_name, last_name, roll, is_active, deleted) VALUES (?, 'e2et2a@test.local', ?, 'E2E', 'T2A', 1, 1, 0)",
      [uname, hash]
    );
    userId = uRes.insertId;

    // Ensure 2 active ledgers exist for this company
    const ledgers = await metaQuery(
      "SELECT id, name FROM acc_ledgers WHERE company_id = ? AND is_deleted = 0 ORDER BY id ASC LIMIT 2",
      [companyId]
    );
    if (ledgers.length < 2) throw new Error("Need at least 2 ledgers in company " + companyId);

    const b = await chromium.launch({ headless: true });
    const ctx = await b.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await ctx.newPage();

    const pageErrors = [];
    const failedReqs = [];
    page.on("pageerror", (e) => pageErrors.push(e.message));
    page.on("response", (r) => {
      if (r.status() >= 400 && !r.url().includes("favicon")) {
        failedReqs.push(`${r.status()} ${new URL(r.url()).pathname}`);
      }
    });

    await page.goto(`${BASE_URL}/auth/login`, { waitUntil: "networkidle", timeout: 30000 });
    await page.fill('input[placeholder*="username" i]', uname);
    await page.fill('input[type="password"]', "Test@1234");
    await page.click('button[type="submit"]');
    await page.waitForTimeout(1800);

    // Pick Branch -> Year if modal shows
    const branchBtn = page.locator(".ant-modal button").filter({ hasText: /Dubai|Surat|Mumbai|Main|Antwerp/i }).first();
    if (await branchBtn.isVisible().catch(() => false)) {
      await branchBtn.click();
      await page.waitForTimeout(600);
    }
    const yearBtn = page.locator(".ant-modal button").filter({ hasText: /202/ }).first();
    if (await yearBtn.isVisible().catch(() => false)) {
      await yearBtn.click();
      await page.waitForTimeout(1200);
    }

    // Open Gateway
    await page.goto(`${BASE_URL}/accounting/gateway`, { waitUntil: "networkidle", timeout: 30000 });
    await page.waitForTimeout(1500);
    const accModalItem = page.locator('.ant-modal [class*="companyItem"]').first();
    if (await accModalItem.isVisible().catch(() => false)) {
      await accModalItem.click();
      await page.waitForTimeout(1500);
    }

    // Read active accounting company & FY from auth-storage
    const lsInfo = await page.evaluate(() => {
      try {
        const raw = JSON.parse(localStorage.getItem("auth-storage") || "{}");
        const st = raw.state || raw;
        return {
          accCo: st.selectedCompany?.id || st.companyId || st.user?.company,
          fy: st.selectedYear?.id || st.yearId || st.fyId || st.user?.fy_id,
        };
      } catch {
        return {};
      }
    });
    if (lsInfo.accCo && Number(lsInfo.accCo) > 0) companyId = Number(lsInfo.accCo);
    if (lsInfo.fy && Number(lsInfo.fy) > 0) fyId = Number(lsInfo.fy);

    // Create 1 manual Journal voucher via voucherService for the active companyId & fyId
    const ledgers2 = await metaQuery(
      "SELECT id, name FROM acc_ledgers WHERE company_id = ? AND is_deleted = 0 ORDER BY id ASC LIMIT 2",
      [companyId]
    );
    const [yrRow] = await metaQuery("SELECT DATE_FORMAT(fromDate, '%Y-%m-%d') AS fromDate FROM company_year WHERE id = ?", [fyId]);
    const origRes = await voucherService.createVoucher(
      {
        voucherType: "Journal",
        date: yrRow?.fromDate || vDate,
        narration: "E2E_T2A_ORIG",
        entries: [
          { ledgerId: ledgers2[0].id, debit: 123, credit: 0 },
          { ledgerId: ledgers2[1].id, debit: 0, credit: 123 },
        ],
      },
      companyId,
      fyId,
      userId
    );
    const origId = origRes?.id;
    if (!origId) throw new Error("Failed to seed test voucher");
    createdVoucherIds.push(origId);

    // Navigate to Voucher List
    await page.goto(`${BASE_URL}/accounting/gateway?view=v_list`, { waitUntil: "networkidle", timeout: 30000 });
    await page.waitForTimeout(1500);

    // Switch to Voucher List tab if not already active
    const listTab = page.locator('.ant-tabs-tab').filter({ hasText: /Voucher List/i }).first();
    if (await listTab.isVisible().catch(() => false)) {
      await listTab.click();
      await page.waitForTimeout(1000);
    }

    // Verify Alter & Duplicate buttons are visible on our E2E_T2A_ORIG row
    const trCount = await page.locator("tr").count();
    if (trCount <= 2) {
      const allLs = await page.evaluate(() => ({ ...localStorage }));
      console.log("DEBUG_EMPTY:", { companyId, fyId, origId, url: page.url(), trCount, lsKeys: Object.keys(allLs) });
    }
    const origRow = page.locator("tr").filter({ hasText: "E2E_T2A_ORIG" }).first();
    await origRow.waitFor({ state: "visible", timeout: 10000 });

    // 1. Test Duplicate button (and verify no save until user clicks Save)
    const countBeforeDup = (await metaQuery("SELECT COUNT(*) AS c FROM acc_voucher WHERE company = ? AND narration LIKE 'E2E_T2A_%'", [companyId]))[0].c;
    await origRow.locator("button").filter({ hasText: /^Duplicate$/i }).click();
    await page.waitForTimeout(600);
    const countAfterDupClick = (await metaQuery("SELECT COUNT(*) AS c FROM acc_voucher WHERE company = ? AND narration LIKE 'E2E_T2A_%'", [companyId]))[0].c;
    const dupDraftOk = countBeforeDup === countAfterDupClick;

    // Also test Alt+2 keyboard shortcut in form
    await page.keyboard.press("Alt+2");
    await page.waitForTimeout(300);

    // Switch back to Voucher List and test Alter
    const vListTab = page.locator('.ant-tabs-tab').filter({ hasText: /Voucher List/i }).first();
    if (await vListTab.isVisible().catch(() => false)) {
      await vListTab.click();
    } else {
      await page.goto(`${BASE_URL}/accounting/gateway?view=v_list`, { waitUntil: "networkidle", timeout: 30000 });
    }
    await page.waitForTimeout(1000);
    const origRow2 = page.locator("tr").filter({ hasText: "E2E_T2A_ORIG" }).first();
    await origRow2.locator("button").filter({ hasText: /^Alter$/i }).click();
    await page.waitForTimeout(800);

    const alterAlertVisible = await page.locator(".ant-alert").filter({ hasText: /Altering Voucher/i }).isVisible().catch(() => false);
    // Update narration and save
    const narrInput = page.locator('input[placeholder*="narration" i], textarea[placeholder*="narration" i]').first();
    if (await narrInput.isVisible().catch(() => false)) {
      await narrInput.fill("E2E_T2A_ALTERED");
    }
    const saveBtn = page.locator('button[data-tally-save="true"]').first();
    await saveBtn.click();
    await page.waitForTimeout(1500);

    // Verify in DB that origId is reversed and a new voucher with alter_of_voucher_id = origId exists
    const altRows = await metaQuery(
      "SELECT id, status, alter_of_voucher_id FROM acc_voucher WHERE company = ? AND (id = ? OR alter_of_voucher_id = ?)",
      [companyId, origId, origId]
    );
    const origDb = altRows.find((r) => r.id === origId);
    const newDb = altRows.find((r) => Number(r.alter_of_voucher_id) === origId);
    if (newDb) createdVoucherIds.push(newDb.id);
    const revDb = await metaQuery("SELECT id FROM acc_voucher WHERE company = ? AND is_reversal = 1 AND id > ? ORDER BY id DESC LIMIT 1", [companyId, origId]);
    if (revDb[0]) createdVoucherIds.push(revDb[0].id);

    // Check Altered # tag in Voucher List
    const vListTab2 = page.locator('.ant-tabs-tab').filter({ hasText: /Voucher List/i }).first();
    if (await vListTab2.isVisible().catch(() => false)) {
      await vListTab2.click();
    } else {
      await page.goto(`${BASE_URL}/accounting/gateway?view=v_list`, { waitUntil: "networkidle", timeout: 30000 });
    }
    await page.waitForTimeout(1000);
    const alteredTagVisible = await page.locator(".ant-tag").filter({ hasText: new RegExp(`Altered #${origId}`) }).isVisible().catch(() => false);

    await b.close();

    console.log(JSON.stringify({
      DUP_NO_AUTOSAVE: dupDraftOk ? "PASS" : "FAIL",
      ALTER_BANNER: alterAlertVisible ? "PASS" : "FAIL",
      ALTER_DB_LINKED: (origDb?.status === "REVERSED" && newDb?.id > 0) ? "PASS" : "FAIL",
      ALTER_UI_TAG: alteredTagVisible ? "PASS" : "FAIL",
      PAGE_ERRORS: pageErrors.length,
      FAILED_REQS: failedReqs.length,
      pageErrors,
      failedReqs,
    }, null, 2));
  } finally {
    if (createdVoucherIds.length) {
      const ph = createdVoucherIds.map(() => "?").join(",");
      await metaQuery(`DELETE FROM acc_voucher_entry WHERE voucher_id IN (${ph})`, createdVoucherIds).catch(() => {});
      await metaQuery(`DELETE FROM acc_voucher_allocation WHERE payment_voucher_id IN (${ph}) OR bill_voucher_id IN (${ph})`, [...createdVoucherIds, ...createdVoucherIds]).catch(() => {});
      await metaQuery(`DELETE FROM acc_voucher WHERE id IN (${ph})`, createdVoucherIds).catch(() => {});
    }
    if (userId) {
      await metaQuery("DELETE FROM user WHERE user_id = ?", [userId]).catch(() => {});
    }
  }
}

main().then(() => process.exit(0)).catch((e) => { console.error(e); process.exit(1); });
