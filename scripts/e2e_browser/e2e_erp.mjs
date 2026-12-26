import { chromium } from "playwright";
import fs from "fs";
import path from "path";
import { createRequire } from "module";

const require = createRequire(import.meta.url);
const bcrypt = require("../../ShreeHK_BackEnd/node_modules/bcryptjs");
const { metaQuery } = require("../../ShreeHK_BackEnd/tenantHelper.js");
const db = require("../../ShreeHK_BackEnd/connection.js");

const q = (s, p = []) => new Promise((r, j) => db.query(s, p, (e, x) => (e ? j(e) : r(x))));
const BASE_URL = "http://localhost:5173";
const SHOTS_DIR = path.resolve("shots");
fs.mkdirSync(SHOTS_DIR, { recursive: true });

const PAGES = [
  { group: "TopBar", name: "Inventory", selectorType: "top", text: "Inventory", urlPart: "/inventory/my-inventory" },
  { group: "TopBar", name: "Purchase", selectorType: "top", text: "Purchase", urlPart: "/transaction/purchase" },
  { group: "TopBar", name: "Import", selectorType: "top", text: "Import", urlPart: "/transaction/inward/import" },
  { group: "TopBar", name: "InMemo", selectorType: "top", text: "InMemo", urlPart: "/transaction/in-memo" },
  { group: "TopBar", name: "OutMemo", selectorType: "top", text: "OutMemo", urlPart: "/transaction/out-memo" },
  { group: "TopBar", name: "Lab", selectorType: "top", text: "Lab", urlPart: "/transaction/gia-memo" },
  { group: "TopBar", name: "Sale", selectorType: "top", text: "Sale", urlPart: "/transaction/sale" },
  { group: "TopBar", name: "Consign", selectorType: "top", text: "Consign", urlPart: "/transaction/out-memo" },
  { group: "Dashboard", name: "Dashboard", selectorType: "menuDirect", text: "Dashboard", urlPart: "/dashboard" },
  { group: "Master", name: "Party", selectorType: "menuDrop", menu: "Master", text: "Party", urlPart: "/master/company-details" },
  { group: "Master", name: "Shipping", selectorType: "menuDrop", menu: "Master", text: "Shipping", urlPart: "/master/shipping-details" },
  { group: "Master", name: "Origin", selectorType: "menuDrop", menu: "Master", text: "Origin", urlPart: "/master/origin" },
  { group: "Master", name: "Lab", selectorType: "menuDrop", menu: "Master", text: "Lab", urlPart: "/master/lab" },
  { group: "Master", name: "Category", selectorType: "menuDrop", menu: "Master", text: "Category", urlPart: "/master/category" },
  { group: "Master", name: "RapNet PriceList", selectorType: "menuDrop", menu: "Master", text: "RapNet PriceList", urlPart: "/master/rapnet-pricelist" },
  { group: "Master", name: "Bulk Update", selectorType: "menuDrop", menu: "Master", text: "Bulk Update", urlPart: "/master/bulk-update" },
  { group: "Master", name: "Import Format", selectorType: "menuDrop", menu: "Master", text: "Import Format", urlPart: "/master/import-format" },
  { group: "Master", name: "Refresh Stock", selectorType: "menuDrop", menu: "Master", text: "Refresh Stock", urlPart: "/master/refresh-stock" },
  { group: "Master", name: "Integrations", selectorType: "menuDrop", menu: "Master", text: "Integrations", urlPart: "/master/integrations" },
  { group: "Inventory", name: "My Inventory", selectorType: "menuDrop", menu: "Inventory", text: "My Inventory", urlPart: "/inventory/my-inventory" },
  { group: "Inventory", name: "Categorize", selectorType: "menuDrop", menu: "Inventory", text: "Categorize", urlPart: "/inventory/categorize-inventory" },
  { group: "Inventory", name: "On Hand Stock", selectorType: "menuDrop", menu: "Inventory", text: "On Hand Stock", urlPart: "/inventory/on-hand-stock" },
  { group: "Inventory", name: "Barcode", selectorType: "menuDrop", menu: "Inventory", text: "Barcode", urlPart: "/inventory/barcode" },
  { group: "Inventory", name: "Cycle Count", selectorType: "menuDrop", menu: "Inventory", text: "Cycle Count", urlPart: "/inventory/cycle-count" },
  { group: "Transaction", name: "Inward", selectorType: "menuDrop", menu: "Transaction", text: "Inward", urlPart: "/transaction/inward/import" },
  { group: "Transaction", name: "Stone Update", selectorType: "menuDrop", menu: "Transaction", text: "Stone Update", urlPart: "/transaction/stone-update" },
  { group: "Transaction", name: "GIA-Memo", selectorType: "menuDrop", menu: "Transaction", text: "GIA-Memo", urlPart: "/transaction/gia-memo" },
  { group: "Transaction", name: "In Memo", selectorType: "menuDrop", menu: "Transaction", text: "In Memo", urlPart: "/transaction/in-memo" },
  { group: "Transaction", name: "Out Memo", selectorType: "menuDrop", menu: "Transaction", text: "Out Memo", urlPart: "/transaction/out-memo" },
  { group: "Transaction", name: "Sale", selectorType: "menuDrop", menu: "Transaction", text: "Sale", urlPart: "/transaction/sale" },
  { group: "Transaction", name: "Purchase", selectorType: "menuDrop", menu: "Transaction", text: "Purchase", urlPart: "/transaction/purchase" },
  { group: "Reports", name: "Trans. Report", selectorType: "menuDrop", menu: "Reports", text: "Trans. Report", urlPart: "/report/transaction" },
  { group: "Reports", name: "Outstanding", selectorType: "menuDrop", menu: "Reports", text: "Outstanding", urlPart: "/report/outstanding" },
  { group: "Reports", name: "Group Report", selectorType: "menuDrop", menu: "Reports", text: "Group Report", urlPart: "/report/group-report" },
  { group: "Reports", name: "Stone History", selectorType: "menuDrop", menu: "Reports", text: "Stone History", urlPart: "/report/stone-history" },
  { group: "Reports", name: "Transfer History", selectorType: "menuDrop", menu: "Reports", text: "Transfer History", urlPart: "/report/stone-transfer-history" },
  { group: "Reports", name: "Sale Stock Report", selectorType: "menuDrop", menu: "Reports", text: "Sale Stock Report", urlPart: "/report/sale-stock" },
  { group: "Admin", name: "Branch", selectorType: "menuDrop", menu: "Admin", text: "Branch", urlPart: "/admin/branch" },
  { group: "Admin", name: "Company", selectorType: "menuDrop", menu: "Admin", text: "Company", urlPart: "/admin/tenant-company" },
  { group: "Admin", name: "Manage User", selectorType: "menuDrop", menu: "Admin", text: "Manage User", urlPart: "/admin/manage-user" },
  { group: "Admin", name: "Roll", selectorType: "menuDrop", menu: "Admin", text: "Roll", urlPart: "/admin/roll" },
  { group: "Admin", name: "Financial Year", selectorType: "menuDrop", menu: "Admin", text: "Financial Year", urlPart: "/admin/fiscal-year" },
  { group: "Admin", name: "Activity History", selectorType: "menuDrop", menu: "Admin", text: "Activity History", urlPart: "/admin/activity-history" },
  { group: "Admin", name: "Legacy Apps", selectorType: "menuDrop", menu: "Admin", text: "Legacy Apps", urlPart: "/admin/legacy-apps" },
  { group: "Outward", name: "Outward", selectorType: "menuDirect", text: "Outward", urlPart: "/outward" },
  { group: "Inter Transfer", name: "Purchase", selectorType: "menuDrop", menu: "Inter Transfer", text: "Purchase", urlPart: "/inter-transfer/purchase" },
  { group: "Inter Transfer", name: "Sale", selectorType: "menuDrop", menu: "Inter Transfer", text: "Sale", urlPart: "/inter-transfer/sale" },
  { group: "Inter Transfer", name: "In Memo", selectorType: "menuDrop", menu: "Inter Transfer", text: "In Memo", urlPart: "/inter-transfer/in-memo" },
  { group: "Inter Transfer", name: "Out Memo", selectorType: "menuDrop", menu: "Inter Transfer", text: "Out Memo", urlPart: "/inter-transfer/out-memo" },
  { group: "Task Manager", name: "Task Manager", selectorType: "menuDirect", text: "Task Manager", urlPart: "/task-manager" },
];

async function seedTestUsers() {
  const hash = bcrypt.hashSync("Test@1234", 10);
  await metaQuery("DELETE FROM user WHERE user_name IN ('e2e_admin_99970', 'e2e_limited_99970')");
  await metaQuery("DELETE FROM roll WHERE name = 'TEST_LIMITED_99970'");
  const limRoll = await metaQuery("INSERT INTO roll (name, resource, company, deleted) VALUES ('TEST_LIMITED_99970', ?, 1, 0)", [JSON.stringify(["core.dashboard", "inventory.my_inventory"])]);
  const uAdmin = await metaQuery("INSERT INTO user (user_name, user_email, pass, first_name, last_name, roll, is_active, deleted) VALUES ('e2e_admin_99970', 'e2eadmin@test.local', ?, 'E2E', 'Admin', 1, 1, 0)", [hash]);
  const uLim = await metaQuery("INSERT INTO user (user_name, user_email, pass, first_name, last_name, roll, is_active, deleted) VALUES ('e2e_limited_99970', 'e2elim@test.local', ?, 'E2E', 'Limited', ?, 1, 0)", [hash, limRoll.insertId]);
  return { adminId: uAdmin.insertId, limitedId: uLim.insertId, limRollId: limRoll.insertId };
}

async function cleanupTestUsers(ids) {
  if (ids?.adminId || ids?.limitedId) {
    await metaQuery("DELETE FROM user WHERE user_id IN (?)", [[ids.adminId, ids.limitedId].filter(Boolean)]).catch(() => {});
  }
  if (ids?.limRollId) {
    await metaQuery("DELETE FROM roll WHERE id = ?", [ids.limRollId]).catch(() => {});
  }
}

async function loginAndPickContext(page, username) {
  await page.goto(`${BASE_URL}/auth/login`, { waitUntil: "networkidle", timeout: 30000 });
  await page.fill('input[placeholder*="username" i], input[id*="username" i]', username);
  await page.fill('input[type="password"]', "Test@1234");
  await page.click('button[type="submit"]');
  await page.waitForTimeout(2000);
  // Step 1: Branch card in CompanyYearPicker (Dubai -> non-company-1)
  const branchBtn = page.locator(".ant-modal button").filter({ hasText: /Dubai|HK|INDIA/i }).first();
  if (await branchBtn.isVisible().catch(() => false)) {
    await branchBtn.click();
    await page.waitForTimeout(800);
  }
  // Step 2: Year card in CompanyYearPicker
  const yearBtn = page.locator(".ant-modal button").filter({ hasText: /202/ }).first();
  if (await yearBtn.isVisible().catch(() => false)) {
    await yearBtn.click();
    await page.waitForTimeout(1500);
  }
  await page.locator("header").first().waitFor({ state: "visible", timeout: 10000 }).catch(() => {});
}

async function runSinglePass(passNo) {
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();

  const consoleErrors = [];
  const failedReqs = [];
  page.on("console", (msg) => {
    if (msg.type() === "error") consoleErrors.push(msg.text());
  });
  page.on("pageerror", (err) => consoleErrors.push(err.message));
  page.on("response", (res) => {
    if (res.status() >= 400 && !res.url().includes("favicon")) {
      failedReqs.push(`${res.status()} ${new URL(res.url()).pathname}`);
    }
  });

  await loginAndPickContext(page, "e2e_admin_99970");
  const results = [];

  for (const item of PAGES) {
    const startErrIdx = consoleErrors.length;
    const startReqIdx = failedReqs.length;
    let opens = "FAIL";
    let loads = "FAIL";
    const shotName = `${item.group}_${item.name}`.replace(/[^a-z0-9]+/gi, "_") + ".png";
    const shotPath = path.join(SHOTS_DIR, shotName);

    try {
      if (item.selectorType === "top") {
        await page.locator("header button, header a").filter({ hasText: new RegExp(`^${item.text}$`, "i") }).first().click({ timeout: 5000 });
      } else if (item.selectorType === "menuDirect") {
        await page.locator(".ant-menu-item, nav a, nav span").filter({ hasText: new RegExp(`^${item.text}$`, "i") }).first().click({ timeout: 5000 });
      } else {
        await page.locator(".ant-menu-submenu-title, nav span").filter({ hasText: new RegExp(`^${item.menu}$`, "i") }).first().hover({ timeout: 5000 });
        await page.waitForTimeout(350);
        await page.locator(".ant-menu-item, .ant-menu-submenu-popup a, .ant-menu-submenu-popup span").filter({ hasText: new RegExp(`^${item.text}$`, "i") }).first().click({ timeout: 5000 });
      }
      await page.waitForTimeout(1200);
      opens = page.url().includes(item.urlPart.split("?")[0]) ? "PASS" : `FAIL(${page.url()})`;
      const hasContent = await page.locator(".ant-table, .ant-card, .ant-empty, form, h1, h2, h3").first().isVisible().catch(() => false);
      loads = hasContent ? "PASS" : "FAIL";
      if (passNo === 1) await page.screenshot({ path: shotPath, fullPage: false });
    } catch (e) {
      opens = `FAIL(${e.message.slice(0, 40)})`;
    }

    const pageErrs = consoleErrors.slice(startErrIdx);
    const pageReqs = failedReqs.slice(startReqIdx);
    results.push({
      ...item,
      opens,
      loads,
      errCount: pageErrs.length,
      reqCount: pageReqs.length,
      errs: pageErrs.slice(0, 2).join(" | "),
      reqs: pageReqs.slice(0, 3).join(" | "),
      shotPath: `scripts/e2e_browser/shots/${shotName}`,
    });
  }

  // Limited user permission check
  const ctxLim = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const pageLim = await ctxLim.newPage();
  await loginAndPickContext(pageLim, "e2e_limited_99970");
  const adminMenuVisible = await pageLim.locator(".ant-menu-submenu-title").filter({ hasText: /^Admin$/ }).isVisible().catch(() => false);
  const invMenuVisible = await pageLim.locator(".ant-menu-submenu-title").filter({ hasText: /^Inventory$/ }).isVisible().catch(() => false);
  await pageLim.goto(`${BASE_URL}/admin/manage-user`, { waitUntil: "networkidle", timeout: 15000 }).catch(() => {});
  const limBlockedUrl = pageLim.url().includes("/forbidden") || !pageLim.url().includes("/admin/manage-user");
  await ctxLim.close();

  await browser.close();
  return { results, permCheck: { adminHidden: !adminMenuVisible, invVisible: invMenuVisible, directBlocked: limBlockedUrl } };
}

(async () => {
  const ids = await seedTestUsers();
  try {
    const r1 = await runSinglePass(1);
    const r2 = await runSinglePass(2);
    const passCount = r1.results.filter((x) => x.opens === "PASS" && x.loads === "PASS").length;
    const failCount = r1.results.length - passCount;
    const runMatch = r1.results.every((x, i) => x.opens === r2.results[i].opens && x.loads === r2.results[i].loads);

    let md = `# Browser E2E Result (Playwright vs Running ERP)\n\n`;
    md += `- **Runs:** 2 identical passes | **Run 1 == Run 2:** ${runMatch ? "YES" : "NO"}\n`;
    md += `- **Navbar Pages:** ${passCount} PASS, ${failCount} FAIL (of ${r1.results.length})\n`;
    md += `- **Permission Check (Limited User):** Admin Hidden=${r1.permCheck.adminHidden}, Inventory Visible=${r1.permCheck.invVisible}, Direct /admin/manage-user Blocked=${r1.permCheck.directBlocked}\n`;
    md += `- **HEAD d308e80 Browser Comparison:** NOT AUTOMATED (running server on ports 3500/5173 is Current; HEAD API parity verified separately in \`run_erp_regression.js\`)\n\n`;
    md += `| Page | Opens | Data loads | Save/Edit/Delete UI | Console errors | Failed requests | HEAD vs Current | Screenshot |\n|---|---|---|---|---|---|---|---|\n`;
    for (const r of r1.results) {
      md += `| ${r.group} > ${r.name} | ${r.opens} | ${r.loads} | NOT AUTOMATED (API parity in backend suite) | ${r.errCount}${r.errs ? " (" + r.errs.replace(/\|/g, "/") + ")" : ""} | ${r.reqCount}${r.reqs ? " (" + r.reqs + ")" : ""} | NOT AUTOMATED | ${r.shotPath} |\n`;
    }
    fs.writeFileSync("E2E_RESULT.md", md);
    console.log(`E2E_BROWSER_SUMMARY: PASS=${passCount} FAIL=${failCount} RUN_MATCH=${runMatch} PERM_OK=${r1.permCheck.adminHidden && r1.permCheck.invVisible && r1.permCheck.directBlocked}`);
  } finally {
    await cleanupTestUsers(ids);
    process.exit(0);
  }
})();
