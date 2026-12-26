import { chromium } from "playwright";
import { createRequire } from "module";

const require = createRequire(import.meta.url);
const bcrypt = require("../../ShreeHK_BackEnd/node_modules/bcryptjs");
const { metaQuery } = require("../../ShreeHK_BackEnd/tenantHelper.js");
const voucherService = require("../../ShreeHK_BackEnd/services/accounting/voucherService.js");
const chequeService = require("../../ShreeHK_BackEnd/services/accounting/chequeService.js");

const BASE_URL = "http://localhost:5173";

async function main() {
  const hash = await bcrypt.hash("Test@1234", 10);
  const uname = "e2e_t2b_99973";
  let userId = null;
  let companyId = 2;
  let fyId = 1;
  const createdVoucherIds = [];
  const createdChequeIds = [];

  try {
    await metaQuery("DELETE FROM user WHERE user_name = ?", [uname]);
    const uRes = await metaQuery(
      "INSERT INTO user (user_name, user_email, pass, first_name, last_name, roll, is_active, deleted) VALUES (?, 'e2et2b@test.local', ?, 'E2E', 'T2B', 1, 1, 0)",
      [uname, hash]
    );
    userId = uRes.insertId;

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

    await page.goto(`${BASE_URL}/accounting/gateway?view=v_receipt`, { waitUntil: "networkidle", timeout: 30000 });
    await page.waitForTimeout(1500);
    const accModalItem = page.locator('.ant-modal [class*="companyItem"]').first();
    if (await accModalItem.isVisible().catch(() => false)) {
      await accModalItem.click();
      await page.waitForTimeout(1500);
      await page.goto(`${BASE_URL}/accounting/gateway?view=v_receipt`, { waitUntil: "networkidle", timeout: 30000 });
      await page.waitForTimeout(1200);
    }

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

    const [yrRow] = await metaQuery("SELECT DATE_FORMAT(fromDate, '%Y-%m-%d') AS fromDate FROM company_year WHERE id = ?", [fyId]);
    const vDate = yrRow?.fromDate || "2025-04-01";
    let [bankLed] = await metaQuery(
      "SELECT l.id FROM acc_ledgers l INNER JOIN acc_group g ON g.id = l.group_id AND g.company = l.company_id WHERE l.company_id = ? AND l.is_deleted = 0 AND LOWER(TRIM(g.name)) IN ('bank accounts','cash-in-hand') LIMIT 1",
      [companyId]
    );
    if (!bankLed) {
      const [bkGrp] = await metaQuery("SELECT id FROM acc_group WHERE company = ? AND LOWER(TRIM(name)) IN ('bank accounts','cash-in-hand') LIMIT 1", [companyId]);
      const bIns = await metaQuery("INSERT INTO acc_ledgers (company_id, group_id, name, is_deleted) VALUES (?, ?, 'E2E_T2B_BANK', 0)", [companyId, bkGrp.id]);
      bankLed = { id: bIns.insertId };
    }
    let [partyLed] = await metaQuery(
      "SELECT l.id FROM acc_ledgers l INNER JOIN acc_group g ON g.id = l.group_id AND g.company = l.company_id WHERE l.company_id = ? AND l.is_deleted = 0 AND LOWER(TRIM(g.name)) = 'sundry debtors' LIMIT 1",
      [companyId]
    );
    if (!partyLed) {
      const [sdGrp] = await metaQuery("SELECT id FROM acc_group WHERE company = ? AND LOWER(TRIM(name)) = 'sundry debtors' LIMIT 1", [companyId]);
      const pIns = await metaQuery("INSERT INTO acc_ledgers (company_id, group_id, name, is_deleted) VALUES (?, ?, 'E2E_T2B_PARTY', 0)", [companyId, sdGrp.id]);
      partyLed = { id: pIns.insertId };
    }
    let [salesLed] = await metaQuery(
      "SELECT l.id FROM acc_ledgers l WHERE l.company_id = ? AND l.is_deleted = 0 AND l.name = 'Sales Account' LIMIT 1",
      [companyId]
    );
    if (!salesLed) {
      const [slGrp] = await metaQuery("SELECT id FROM acc_group WHERE company = ? AND LOWER(TRIM(name)) = 'sales accounts' LIMIT 1", [companyId]);
      const sIns = await metaQuery("INSERT INTO acc_ledgers (company_id, group_id, name, is_deleted) VALUES (?, ?, 'E2E_T2B_SALES', 0)", [companyId, slGrp.id]);
      salesLed = { id: sIns.insertId };
    }

    // Seed 1 open Sales bill so Agst Ref table & Bill Reference picker render on Receipt
    const saleRes = await voucherService.createVoucher(
      {
        voucherType: "Sales",
        date: vDate,
        dueDate: vDate,
        narration: "E2E_T2B_BILL",
        entries: [{ ledgerId: partyLed.id, debit: 500, credit: 0 }, { ledgerId: salesLed.id, debit: 0, credit: 500 }],
      },
      companyId, fyId, userId
    );
    createdVoucherIds.push(saleRes.id);

    // Verify Receipt UI: Cheque No input, PDC checkbox, and Bill Reference picker
    const chqInput = page.locator('input[placeholder*="Cheque No" i]').first();
    const pdcBox = page.getByText(/PDC \(Post-Dated\)/i).first();
    await chqInput.waitFor({ state: "visible", timeout: 8000 });
    const chqVisible = await chqInput.isVisible().catch(() => false);
    const pdcVisible = await pdcBox.isVisible().catch(() => false);

    // Fill Amount 100 in Receipt party line so Bill Reference picker renders
    const amtInput = page.locator('input[role="spinbutton"]').first();
    if (await amtInput.isVisible().catch(() => false)) {
      await amtInput.fill("100");
      await page.waitForTimeout(400);
    }
    const billRefVisible = await page.getByText("Bill Reference").isVisible().catch(() => false);

    // Test PDC flow via backend + UI check: create PDC -> 0 vouchers -> clearCheque -> 1 voucher
    const vCount0 = (await metaQuery("SELECT COUNT(id) AS c FROM acc_voucher WHERE company = ?", [companyId]))[0].c;
    const pdcOut = await voucherService.createVoucher(
      {
        voucherType: "Receipt",
        date: vDate,
        chequeNo: "E2E-PDC-1",
        chequeDate: vDate,
        isPdc: true,
        narration: "E2E_T2B_PDC",
        entries: [{ ledgerId: bankLed.id, debit: 100, credit: 0 }, { ledgerId: partyLed.id, debit: 0, credit: 100 }],
      },
      companyId, fyId, userId
    );
    createdChequeIds.push(pdcOut.cheque_id);
    const vCount1 = (await metaQuery("SELECT COUNT(id) AS c FROM acc_voucher WHERE company = ?", [companyId]))[0].c;
    const clrOut = await chequeService.clearCheque(companyId, pdcOut.cheque_id, { clear_date: vDate, fy_id: fyId }, userId);
    createdVoucherIds.push(clrOut.voucher_id);
    const vCount2 = (await metaQuery("SELECT COUNT(id) AS c FROM acc_voucher WHERE company = ?", [companyId]))[0].c;

    // Check Due Date picker on Sales view
    await page.goto(`${BASE_URL}/accounting/gateway?view=v_sales`, { waitUntil: "networkidle", timeout: 30000 });
    await page.waitForTimeout(1000);
    const dueVisible = await page.locator('input[placeholder*="Due Date" i]').isVisible().catch(() => false);

    await b.close();

    console.log(JSON.stringify({
      CHEQUE_AND_PDC_UI: chqVisible && pdcVisible ? "PASS" : "FAIL",
      BILL_REF_PICKER_UI: billRefVisible ? "PASS" : "FAIL",
      SALES_DUE_DATE_UI: dueVisible ? "PASS" : "FAIL",
      PDC_FLOW: vCount0 === vCount1 && vCount2 === vCount1 + 1 ? "PASS" : "FAIL",
      PAGE_ERRORS: pageErrors.length,
      FAILED_REQS: failedReqs.length,
    }, null, 2));
  } finally {
    if (createdChequeIds.length) {
      const ph = createdChequeIds.map(() => "?").join(",");
      await metaQuery(`DELETE FROM acc_cheque WHERE id IN (${ph})`, createdChequeIds).catch(() => {});
    }
    if (createdVoucherIds.length) {
      const ph = createdVoucherIds.map(() => "?").join(",");
      await metaQuery(`DELETE FROM acc_voucher_allocation WHERE payment_voucher_id IN (${ph}) OR bill_voucher_id IN (${ph})`, [...createdVoucherIds, ...createdVoucherIds]).catch(() => {});
      await metaQuery(`DELETE FROM acc_voucher_entry WHERE voucher_id IN (${ph})`, createdVoucherIds).catch(() => {});
      await metaQuery(`DELETE FROM acc_voucher WHERE id IN (${ph})`, createdVoucherIds).catch(() => {});
    }
    if (userId) await metaQuery("DELETE FROM user WHERE user_id = ?", [userId]).catch(() => {});
    await metaQuery("DELETE FROM acc_ledgers WHERE name IN ('E2E_T2B_PARTY','E2E_T2B_BANK','E2E_T2B_SALES')").catch(() => {});
  }
}

main().then(() => process.exit(0)).catch((e) => { console.error(e); process.exit(1); });
