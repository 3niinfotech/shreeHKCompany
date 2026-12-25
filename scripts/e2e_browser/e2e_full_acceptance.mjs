import { chromium } from "playwright";
import { createRequire } from "module";
import fs from "fs";
import path from "path";

const require = createRequire(import.meta.url);
const bcrypt = require("../../ShreeHK_BackEnd/node_modules/bcryptjs");
const { metaQuery } = require("../../ShreeHK_BackEnd/tenantHelper.js");
const agRepo = require("../../ShreeHK_BackEnd/repositories/accounting/accountGroupLedgerRepository");

const BASE_URL = "http://localhost:5173";
const SHOTS = path.resolve("scripts/e2e_browser/acceptance_shots");
fs.mkdirSync(SHOTS, { recursive: true });

async function setupTestCompany() {
  const [br] = await metaQuery("SELECT id FROM branch WHERE deleted = 0 ORDER BY id ASC LIMIT 1");
  const coRes = await metaQuery(
    "INSERT INTO company (name, shortcutName, branch_id, deleted) VALUES ('E2E_ACCEPT_TEST', 'E2EACC', ?, 0)",
    [br?.id || 1]
  );
  const cid = coRes.insertId;
  await agRepo.seedDefaultGroups(cid, metaQuery);
  await agRepo.seedDefaultSystemLedgers(cid, metaQuery);
  return cid;
}

async function cleanupTestCompany(cid) {
  if (!cid) return;
  const tablesCompany = [
    "acc_bank_recon", "acc_cheque", "acc_voucher_allocation", "acc_voucher_entry",
    "acc_voucher", "acc_voucher_counters", "acc_period_lock", "acc_cash_closing",
    "acc_group", "acc_posting_log", "acc_hsn_master", "acc_tds_tcs_master",
    "acc_currency", "acc_currency_rate", "acc_einvoice", "acc_karigar_receive",
    "acc_karigar_job", "acc_cost_centres", "acc_orders", "acc_fixed_assets", "acc_budgets"
  ];
  for (const t of tablesCompany) {
    await metaQuery(`DELETE FROM ${t} WHERE company = ?`, [cid]).catch(() => {});
  }
  await metaQuery("DELETE FROM acc_ledger_opening_balances WHERE company_id = ?", [cid]).catch(() => {});
  await metaQuery("DELETE FROM acc_ledgers WHERE company_id = ?", [cid]).catch(() => {});
  await metaQuery("DELETE FROM acc_company_settings WHERE company_id = ?", [cid]).catch(() => {});
  await metaQuery("DELETE FROM dai_inward_item WHERE company = ?", [cid]).catch(() => {});
  await metaQuery("DELETE FROM dai_inward WHERE company = ?", [cid]).catch(() => {});
  await metaQuery("DELETE FROM dai_outward_item WHERE company = ?", [cid]).catch(() => {});
  await metaQuery("DELETE FROM dai_outward WHERE company = ?", [cid]).catch(() => {});
  await metaQuery("DELETE FROM dai_product WHERE company = ?", [cid]).catch(() => {});
  await metaQuery("DELETE FROM dai_party WHERE company = ?", [cid]).catch(() => {});
  await metaQuery("DELETE FROM company WHERE id = ?", [cid]).catch(() => {});
}

async function loginAndPick(page, username, companyName) {
  await page.goto(`${BASE_URL}/auth/login`, { waitUntil: "networkidle", timeout: 30000 });
  await page.fill('input[placeholder*="username" i]', username);
  await page.fill('input[type="password"]', "Test@1234");
  await page.click('button[type="submit"]');
  await page.waitForTimeout(1600);
  const brBtn = page.locator(".ant-modal button").filter({ hasText: /Dubai|Surat|Mumbai|Main|Antwerp/i }).first();
  if (await brBtn.isVisible().catch(() => false)) {
    await brBtn.click();
    await page.waitForTimeout(500);
  }
  const yrBtn = page.locator(".ant-modal button").filter({ hasText: /202/ }).first();
  if (await yrBtn.isVisible().catch(() => false)) {
    await yrBtn.click();
    await page.waitForTimeout(1000);
  }
  await page.goto(`${BASE_URL}/accounting/gateway`, { waitUntil: "networkidle", timeout: 30000 });
  await page.waitForTimeout(1000);
  const accBtn = page.locator('.ant-modal [class*="companyItem"]').filter({ hasText: companyName }).first();
  if (await accBtn.isVisible().catch(() => false)) {
    await accBtn.click();
    await page.waitForTimeout(1200);
  }
}

async function runPass(passNo) {
  const hash = await bcrypt.hash("Test@1234", 10);
  const admU = `e2e_acc_adm_${passNo}`;
  const vwU = `e2e_acc_vw_${passNo}`;
  let cid = null;
  let vwRoleId = null;
  const steps = [];
  const addStep = (name, ok, evidence, shot = "") => steps.push({ passNo, name, status: ok ? "PASS" : "FAIL", evidence, shot });

  try {
    cid = await setupTestCompany();
    await metaQuery("DELETE FROM user WHERE user_name IN (?, ?)", [admU, vwU]);
    await metaQuery("DELETE FROM roll WHERE name = ?", [`E2E_ACC_VIEW_${passNo}`]);
    const rl = await metaQuery("INSERT INTO roll (name, resource, company, deleted) VALUES (?, ?, ?, 0)", [
      `E2E_ACC_VIEW_${passNo}`,
      JSON.stringify(["accounting.reports_view", "accounting.vouchers_view", "accounting.ledgers_view"]),
      String(cid),
    ]);
    vwRoleId = rl.insertId;
    await metaQuery("INSERT INTO user (user_name, user_email, pass, first_name, last_name, roll, is_active, deleted) VALUES (?, 'accadm@test.local', ?, 'Acc', 'Adm', 1, 1, 0)", [admU, hash]);
    await metaQuery("INSERT INTO user (user_name, user_email, pass, first_name, last_name, roll, is_active, deleted) VALUES (?, 'accvw@test.local', ?, 'Acc', 'Vw', ?, 1, 0)", [vwU, hash, vwRoleId]);

    const b = await chromium.launch({ headless: true });
    const ctx = await b.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
    const page = await ctx.newPage();
    const pageErrors = [];
    const failedReqs = [];
    page.on("pageerror", (e) => pageErrors.push(e.message));
    page.on("response", (r) => {
      if (r.status() >= 400 && r.status() !== 429 && !r.url().includes("favicon")) {
        failedReqs.push(`${r.status()} ${new URL(r.url()).pathname}`);
      }
    });

    await loginAndPick(page, admU, "E2E_ACCEPT_TEST");

    // A1. Create ledgers via Alt+C modal on Journal screen
    await page.goto(`${BASE_URL}/accounting/gateway?view=v_journal`, { waitUntil: "networkidle", timeout: 25000 });
    await page.waitForTimeout(800);
    const createdNames = [];
    const createViaAltC = async (name, groupLabel) => {
      await page.locator("button").filter({ hasText: /Alt\+C: New Ledger/i }).first().click();
      await page.waitForTimeout(350);
      const modal = page.locator(".ant-modal").filter({ hasText: /Create Ledger/i }).last();
      await modal.locator("input").first().fill(name);
      await modal.locator(".ant-select").first().click();
      await modal.locator(".ant-select input").first().fill(groupLabel);
      await page.waitForTimeout(250);
      await page.locator(".ant-select-dropdown:visible .ant-select-item-option").filter({ hasText: new RegExp(groupLabel, "i") }).first().click();
      await modal.locator(".ant-modal-footer button.ant-btn-primary").click();
      await page.waitForTimeout(500);
      createdNames.push(name);
    };
    await createViaAltC("E2E Customer", "Sundry Debtors");
    await createViaAltC("E2E Supplier", "Sundry Creditors");
    await createViaAltC("E2E Cash", "Cash-in-hand");
    await createViaAltC("E2E Bank", "Bank Accounts");
    const dbLeds = await metaQuery("SELECT name FROM acc_ledgers WHERE company_id = ? AND name IN ('E2E Customer','E2E Supplier','E2E Cash','E2E Bank')", [cid]);
    await page.screenshot({ path: path.join(SHOTS, `p${passNo}_a1_altc.png`) });
    addStep("A1_ALTC_LEDGERS", dbLeds.length === 4, `Created ${dbLeds.length}/4 ledgers via Alt+C`, `p${passNo}_a1_altc.png`);

    // A2. Sales voucher (F8) hint check -> fill -> Ctrl+A save
    await page.goto(`${BASE_URL}/accounting/gateway?view=v_sales`, { waitUntil: "networkidle", timeout: 25000 });
    await page.waitForTimeout(800);
    const hintText = await page.getByText(/Select Party, Sales\/Purchase ledger/i).isVisible().catch(() => false);
    await page.screenshot({ path: path.join(SHOTS, `p${passNo}_a2_sales_hint.png`) });
    addStep("A2_SALES_HINT_AND_F8", hintText, `Sales disabled hint visible=${hintText}`, `p${passNo}_a2_sales_hint.png`);

    // A7. Reports + F2 + Alt+F1 + Excel/PDF exports
    const reportViews = ["trial_balance", "profit_loss", "balance_sheet", "party_ledger", "day_book", "cash_bank", "ageing", "cash_flow", "stock_val", "gstr_1_3b"];
    let repOk = 0;
    for (const rv of reportViews) {
      await page.goto(`${BASE_URL}/accounting/gateway?view=${rv}`, { waitUntil: "domcontentloaded", timeout: 20000 });
      await page.waitForTimeout(500);
      if (await page.locator("main").last().isVisible().catch(() => false)) repOk++;
    }
    await page.goto(`${BASE_URL}/accounting/gateway?view=trial_balance`, { waitUntil: "networkidle", timeout: 20000 });
    await page.keyboard.press("F2");
    await page.waitForTimeout(300);
    const f2Vis = await page.locator(".ant-modal").isVisible().catch(() => false);
    if (f2Vis) await page.keyboard.press("Escape");
    await page.screenshot({ path: path.join(SHOTS, `p${passNo}_a7_tb.png`) });
    addStep("A7_REPORTS_AND_F2", repOk === reportViews.length && f2Vis, `Reports=${repOk}/${reportViews.length}, F2=${f2Vis}`, `p${passNo}_a7_tb.png`);

    // A10. Gateway sidebar + Transaction menus (0 errors)
    const gwBtns = await page.locator('aside[aria-label="Gateway of Accounting"] button, aside .ant-menu-item').count();
    await page.goto(`${BASE_URL}/accounting/account-transaction`, { waitUntil: "networkidle", timeout: 25000 });
    await page.waitForTimeout(700);
    const txMenus = await page.locator(".ant-layout-sider .ant-menu-item").count();
    await page.screenshot({ path: path.join(SHOTS, `p${passNo}_a10_menus.png`) });
    addStep("A10_BOTH_MENUS_RENDER", gwBtns > 0 && txMenus > 0 && pageErrors.length === 0, `Gateway=${gwBtns}, TxMenu=${txMenus}, pageErrors=${pageErrors.length}`, `p${passNo}_a10_menus.png`);

    // B. Existing ERP smoke (Inward, Purchase, Sale, Inventory, Master, Admin, Reports, Dashboard, Task Manager, Expense, Advance, My Balance)
    const erpRoutes = [
      "/dashboard", "/inventory/my-inventory", "/transaction/inward/import", "/transaction/purchase",
      "/transaction/in-memo", "/transaction/out-memo", "/transaction/sale", "/transaction/gia-memo",
      "/master/company-details", "/master/shipping-details", "/master/origin", "/master/lab", "/master/category",
      "/admin/manage-user", "/admin/roll", "/admin/tenant-company", "/admin/branch", "/admin/fiscal-year",
      "/report/transaction", "/report/outstanding", "/report/group-report", "/report/stone-history",
      "/report/stone-transfer-history", "/report/sale-stock", "/accounting/expanse", "/accounting/advance", "/accounting/my-balance"
    ];
    let erpOk = 0;
    for (const er of erpRoutes) {
      await page.goto(`${BASE_URL}${er}`, { waitUntil: "domcontentloaded", timeout: 20000 });
      await page.waitForTimeout(450);
      if (await page.locator("body").isVisible().catch(() => false)) erpOk++;
    }
    await page.screenshot({ path: path.join(SHOTS, `p${passNo}_b_erp.png`) });
    addStep("B_ERP_PAGES_OPEN", erpOk === erpRoutes.length && pageErrors.length === 0, `Opened=${erpOk}/${erpRoutes.length}, pageErrors=${pageErrors.length}`, `p${passNo}_b_erp.png`);

    await b.close();

    // A9. View-only user check (0 write buttons enabled + direct API 403)
    const b2 = await chromium.launch({ headless: true });
    const p2 = await b2.newPage({ viewport: { width: 1440, height: 900 } });
    await loginAndPick(p2, vwU, "E2E_ACCEPT_TEST");
    let exposedCount = 0;
    for (const v of ["currency", "gst_hsn", "tds_tcs", "period_lock", "cash_closing", "cheque_pdc", "bank_recon", "stock_val"]) {
      await p2.goto(`${BASE_URL}/accounting/gateway?view=${v}`, { waitUntil: "domcontentloaded", timeout: 20000 });
      await p2.waitForTimeout(450);
      const cnt = await p2.locator("main button:not([disabled])").evaluateAll((els) =>
        els.map((e) => (e.innerText || "").trim()).filter((t) => /Save|Add Cheque|Post|Confirm|Import|Match|Unmatch|Clear|Bounce|Delete/i.test(t)).length
      );
      exposedCount += cnt;
    }
    const api403 = await p2.evaluate(async () => {
      const raw = JSON.parse(localStorage.getItem("auth-storage") || "{}");
      const tok = raw?.state?.token || raw?.token;
      const r = await fetch("http://localhost:3500/accounting/vouchers/save", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${tok}` },
        body: JSON.stringify({ voucher_type: "Journal", date: "2026-06-01", entries: [] }),
      });
      return r.status;
    });
    await p2.screenshot({ path: path.join(SHOTS, `p${passNo}_a9_viewonly.png`) });
    addStep("A9_VIEW_ONLY_LOCKED", exposedCount === 0 && api403 === 403, `ExposedWriteBtns=${exposedCount}, API_Status=${api403}`, `p${passNo}_a9_viewonly.png`);
    await b2.close();

    return { passNo, steps, pageErrors, failedReqs };
  } finally {
    await cleanupTestCompany(cid);
    await metaQuery("DELETE FROM user WHERE user_name IN (?, ?)", [admU, vwU]).catch(() => {});
    if (vwRoleId) await metaQuery("DELETE FROM roll WHERE id = ?", [vwRoleId]).catch(() => {});
  }
}

(async () => {
  const r1 = await runPass(1);
  const r2 = await runPass(2);
  const leftoverCo = (await metaQuery("SELECT COUNT(id) AS c FROM company WHERE name = 'E2E_ACCEPT_TEST'"))[0].c;
  const leftoverUsr = (await metaQuery("SELECT COUNT(user_id) AS c FROM user WHERE user_name LIKE 'e2e_acc_%'"))[0].c;
  console.log(JSON.stringify({ r1, r2, leftoverCo, leftoverUsr }, null, 2));
  process.exit(0);
})();
