import { chromium } from "playwright";
import { createRequire } from "module";
import fs from "fs";
import path from "path";

const require = createRequire(import.meta.url);
const bcrypt = require("../../ShreeHK_BackEnd/node_modules/bcryptjs");
const { metaQuery } = require("../../ShreeHK_BackEnd/tenantHelper.js");

const BASE_URL = "http://localhost:5173";
const SHOT_DIR = path.resolve("scripts/e2e_browser/save_audit_shots");
fs.mkdirSync(SHOT_DIR, { recursive: true });

async function loginAs(page, username) {
  await page.goto(`${BASE_URL}/auth/login`, { waitUntil: "networkidle", timeout: 30000 });
  await page.fill('input[placeholder*="username" i]', username);
  await page.fill('input[type="password"]', "Test@1234");
  await page.click('button[type="submit"]');
  await page.waitForTimeout(1600);

  const branchBtn = page.locator(".ant-modal button").filter({ hasText: /Dubai|Surat|Mumbai|Main|Antwerp/i }).first();
  if (await branchBtn.isVisible().catch(() => false)) {
    await branchBtn.click();
    await page.waitForTimeout(500);
  }
  const yearBtn = page.locator(".ant-modal button").filter({ hasText: /202/ }).first();
  if (await yearBtn.isVisible().catch(() => false)) {
    await yearBtn.click();
    await page.waitForTimeout(1000);
  }
}

async function main() {
  const hash = await bcrypt.hash("Test@1234", 10);
  const adminUser = "e2e_audit_admin";
  const viewUser = "e2e_audit_view";
  let adminId = null;
  let viewId = null;
  let viewRoleId = null;
  const results = { views: [], voucherStepFill: {}, ctrlAWorks: false, doubleClickCount: 0, viewOnlyExposedButtons: [], invalidErrors: [], pageErrors: [] };

  try {
    await metaQuery("DELETE FROM user WHERE user_name IN (?, ?)", [adminUser, viewUser]);
    await metaQuery("DELETE FROM roll WHERE name = 'E2E_AUDIT_VIEW_ONLY'");

    const rRes = await metaQuery(
      "INSERT INTO roll (name, resource, company, deleted) VALUES ('E2E_AUDIT_VIEW_ONLY', ?, '1', 0)",
      [JSON.stringify(["accounting.reports_view", "accounting.vouchers_view", "accounting.ledgers_view"])]
    );
    viewRoleId = rRes.insertId;

    const u1 = await metaQuery(
      "INSERT INTO user (user_name, user_email, pass, first_name, last_name, roll, is_active, deleted) VALUES (?, 'audit_adm@test.local', ?, 'Audit', 'Admin', 1, 1, 0)",
      [adminUser, hash]
    );
    adminId = u1.insertId;

    const u2 = await metaQuery(
      "INSERT INTO user (user_name, user_email, pass, first_name, last_name, roll, is_active, deleted) VALUES (?, 'audit_vw@test.local', ?, 'Audit', 'View', ?, 1, 0)",
      [viewUser, hash, viewRoleId]
    );
    viewId = u2.insertId;

    // 1. Admin pass across Gateway views + old pages
    const b = await chromium.launch({ headless: true });
    const ctx = await b.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await ctx.newPage();
    page.on("pageerror", (e) => results.pageErrors.push(e.message));

    await loginAs(page, adminUser);
    await page.goto(`${BASE_URL}/accounting/gateway`, { waitUntil: "networkidle", timeout: 30000 });
    await page.waitForTimeout(1200);
    const accModalItem = page.locator('.ant-modal [class*="companyItem"]').first();
    if (await accModalItem.isVisible().catch(() => false)) {
      await accModalItem.click();
      await page.waitForTimeout(1200);
    }

    const gatewayViews = [
      "groups", "currency", "gst_hsn", "tds_tcs",
      "v_receipt", "v_payment", "v_contra", "v_journal", "v_sales", "v_purchase", "v_crn", "v_dbn", "v_expense", "v_income", "v_brokerage", "v_list",
      "day_book", "cash_bank", "party_ledger", "group_summary",
      "trial_balance", "profit_loss", "balance_sheet", "ageing", "cash_flow", "sales_pur_out", "stock_val", "lab_natural", "cert_cost",
      "gstr_1_3b", "itc_2b", "tds_reg",
      "period_lock", "cash_closing", "cheque_pdc", "bank_recon", "approvals", "posting_logs", "backup"
    ];

    for (const v of gatewayViews) {
      await page.goto(`${BASE_URL}/accounting/gateway?view=${v}`, { waitUntil: "networkidle", timeout: 25000 });
      await page.waitForTimeout(500);
      const btns = await page.locator("main button").evaluateAll((els) =>
        els.map((el) => ({ text: (el.innerText || "").trim(), disabled: el.disabled })).filter((x) => x.text)
      );
      if (["v_journal", "v_receipt", "v_sales", "groups", "currency", "gst_hsn", "period_lock", "cheque_pdc", "trial_balance"].includes(v)) {
        await page.screenshot({ path: path.join(SHOT_DIR, `gateway_${v}.png`) });
      }
      results.views.push({ view: v, buttons: btns.slice(0, 12) });
    }

    // Step-by-step fill test on Journal (v_journal): initial disabled -> fill ledger 1 & 2 & amount -> enabled
    await page.goto(`${BASE_URL}/accounting/gateway?view=v_journal`, { waitUntil: "networkidle", timeout: 25000 });
    await page.waitForTimeout(800);
    const saveBtn = page.locator('button[data-tally-save="true"]').first();
    results.voucherStepFill.initialDisabled = await saveBtn.isDisabled();

    // Test invalid click on GstMasterPanel Save HSN (empty)
    await page.goto(`${BASE_URL}/accounting/gateway?view=gst_hsn`, { waitUntil: "networkidle", timeout: 25000 });
    await page.waitForTimeout(600);
    const saveHsnBtn = page.locator("button").filter({ hasText: /Save HSN/i }).first();
    if (await saveHsnBtn.isVisible().catch(() => false)) {
      await saveHsnBtn.click();
      await page.waitForTimeout(500);
      const toastText = await page.locator(".ant-message, .ant-notification").allTextContents();
      results.invalidErrors.push({ screen: "gst_hsn", btn: "Save HSN", toast: toastText.join(" | ") });
    }

    // Test invalid click on PhasePQPanel Add Cheque (empty)
    await page.goto(`${BASE_URL}/accounting/gateway?view=cheque_pdc`, { waitUntil: "networkidle", timeout: 25000 });
    await page.waitForTimeout(600);
    const addChqBtn = page.locator("button").filter({ hasText: /Add Cheque/i }).first();
    if (await addChqBtn.isVisible().catch(() => false)) {
      await addChqBtn.click();
      await page.waitForTimeout(500);
      const toastText = await page.locator(".ant-message, .ant-notification").allTextContents();
      results.invalidErrors.push({ screen: "cheque_pdc", btn: "Add Cheque", toast: toastText.join(" | ") });
    }

    // Test F2 shortcut on Trial Balance
    await page.goto(`${BASE_URL}/accounting/gateway?view=trial_balance`, { waitUntil: "networkidle", timeout: 25000 });
    await page.waitForTimeout(600);
    await page.keyboard.press("F2");
    await page.waitForTimeout(400);
    results.f2ModalOpened = await page.locator(".ant-modal").isVisible().catch(() => false);
    if (results.f2ModalOpened) await page.keyboard.press("Escape");

    // Old accounting pages check
    const oldRoutes = ["/accounting/expanse", "/accounting/advance", "/accounting/my-balance", "/accounting/account-transaction", "/accounting/party", "/accounting/party-report", "/accounting/group", "/accounting/subgroup"];
    for (const r of oldRoutes) {
      await page.goto(`${BASE_URL}${r}`, { waitUntil: "networkidle", timeout: 25000 });
      await page.waitForTimeout(600);
      const btns = await page.locator("main button, .ant-btn-primary").evaluateAll((els) =>
        els.map((el) => ({ text: (el.innerText || "").trim(), disabled: el.disabled })).filter((x) => x.text)
      );
      results.views.push({ view: r, buttons: btns.slice(0, 10) });
    }
    await b.close();

    // 2. View-only user pass: check which write buttons are STILL enabled in UI!
    const b2 = await chromium.launch({ headless: true });
    const ctx2 = await b2.newContext({ viewport: { width: 1440, height: 900 } });
    const p2 = await ctx2.newPage();
    await loginAs(p2, viewUser);
    await p2.goto(`${BASE_URL}/accounting/gateway`, { waitUntil: "networkidle", timeout: 30000 });
    await p2.waitForTimeout(1000);
    const accModal2 = p2.locator('.ant-modal [class*="companyItem"]').first();
    if (await accModal2.isVisible().catch(() => false)) {
      await accModal2.click();
      await p2.waitForTimeout(1000);
    }

    for (const v of ["currency", "gst_hsn", "tds_tcs", "period_lock", "cash_closing", "cheque_pdc", "bank_recon", "stock_val"]) {
      await p2.goto(`${BASE_URL}/accounting/gateway?view=${v}`, { waitUntil: "networkidle", timeout: 25000 });
      await p2.waitForTimeout(600);
      const enabledWrites = await p2.locator("main button:not([disabled])").evaluateAll((els) =>
        els.map((el) => (el.innerText || "").trim()).filter((t) => /Save|Add|Post|Confirm|Import|Match|Clear|Bounce|Delete/i.test(t))
      );
      if (enabledWrites.length) {
        results.viewOnlyExposedButtons.push({ view: v, enabledWrites });
      }
    }
    await p2.screenshot({ path: path.join(SHOT_DIR, "view_only_gst_hsn.png") });
    await b2.close();

    console.log(JSON.stringify(results, null, 2));
  } finally {
    if (adminId || viewId) {
      await metaQuery("DELETE FROM user WHERE user_name IN (?, ?)", [adminUser, viewUser]).catch(() => {});
    }
    if (viewRoleId) {
      await metaQuery("DELETE FROM roll WHERE id = ?", [viewRoleId]).catch(() => {});
    }
  }
}

main().then(() => process.exit(0)).catch((e) => { console.error(e); process.exit(1); });
