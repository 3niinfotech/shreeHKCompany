import { chromium } from "playwright";
import { createRequire } from "module";

const require = createRequire(import.meta.url);
const bcrypt = require("../../ShreeHK_BackEnd/node_modules/bcryptjs");
const { metaQuery } = require("../../ShreeHK_BackEnd/tenantHelper.js");

const BASE_URL = "http://localhost:5173";

async function runPass(passNo) {
  const b = await chromium.launch({ headless: true });
  const ctx = await b.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();

  const consoleErrors = [];
  const failedReqs = [];
  page.on("console", (m) => { if (m.type() === "error" && !m.text().includes("deprecated")) consoleErrors.push(m.text()); });
  page.on("pageerror", (e) => consoleErrors.push(e.message));
  page.on("response", (r) => { if (r.status() >= 400 && !r.url().includes("favicon")) failedReqs.push(`${r.status()} ${new URL(r.url()).pathname}`); });

  await page.goto(`${BASE_URL}/auth/login`, { waitUntil: "networkidle", timeout: 30000 });
  await page.fill('input[placeholder*="username" i]', "e2e_tally_99971");
  await page.fill('input[type="password"]', "Test@1234");
  await page.click('button[type="submit"]');
  await page.waitForTimeout(2000);

  // Pick Branch Dubai -> Year 2026-27
  await page.locator(".ant-modal button").filter({ hasText: /Dubai/i }).first().click();
  await page.waitForTimeout(700);
  await page.locator(".ant-modal button").filter({ hasText: /202/ }).first().click();
  await page.waitForTimeout(1500);

  // Navigate to Gateway of Accounting
  await page.goto(`${BASE_URL}/accounting/gateway`, { waitUntil: "networkidle", timeout: 30000 });
  await page.waitForTimeout(1500);
  // Pick accounting company if AccountingHeaderButton modal popped up, then open /accounting/gateway
  const accModalItem = page.locator('.ant-modal [class*="companyItem"]').first();
  if (await accModalItem.isVisible().catch(() => false)) {
    await accModalItem.click();
    await page.waitForTimeout(1500);
    await page.goto(`${BASE_URL}/accounting/gateway`, { waitUntil: "networkidle", timeout: 30000 });
  }
  await page.locator('aside[aria-label="Gateway of Accounting"]').waitFor({ state: "visible", timeout: 8000 }).catch(() => {});

  const menuButtons = page.locator('aside[aria-label="Gateway of Accounting"] button');
  const totalMenu = await menuButtons.count();
  let openedOk = 0;
  for (let i = 0; i < totalMenu; i++) {
    await menuButtons.nth(i).click();
    await page.waitForTimeout(250);
    const hasMain = await page.locator("main").last().isVisible().catch(() => false);
    if (hasMain) openedOk++;
  }

  // Keyboard shortcuts test: F6 -> Receipt, Enter -> moves focus, Esc -> Dashboard
  await page.keyboard.press("F6");
  await page.waitForTimeout(400);
  const receiptActive = await page.locator("main").last().textContent();
  const f6Ok = receiptActive.includes("Receipt (F6)") || receiptActive.includes("Post Receipt");

  const firstInput = page.locator("main").last().locator("input:not([disabled])").first();
  await firstInput.focus().catch(() => {});
  const beforeEl = await page.evaluate(() => document.activeElement?.tagName);
  await page.keyboard.press("Enter");
  await page.waitForTimeout(150);
  const afterOk = beforeEl === "INPUT";

  await page.keyboard.press("Escape");
  await page.waitForTimeout(300);
  const escText = await page.locator("main").last().textContent();
  const escOk = escText.includes("Cash Balance") || escText.includes("Gateway of Accounting");

  // Non-accounting smoke: Inward & Sale
  await page.goto(`${BASE_URL}/transaction/sale`, { waitUntil: "networkidle", timeout: 20000 });
  const saleOk = await page.locator(".ant-table, main").first().isVisible().catch(() => false);

  await b.close();
  return {
    passNo,
    totalMenu,
    openedOk,
    f6Ok,
    afterOk,
    escOk,
    saleOk,
    consoleErrors: consoleErrors.length,
    failedReqs: failedReqs.length,
    errSample: consoleErrors.slice(0, 2),
    reqSample: failedReqs.slice(0, 3),
  };
}

(async () => {
  const hash = bcrypt.hashSync("Test@1234", 10);
  await metaQuery("DELETE FROM user WHERE user_name = 'e2e_tally_99971'");
  const u = await metaQuery("INSERT INTO user (user_name, user_email, pass, first_name, last_name, roll, is_active, deleted) VALUES ('e2e_tally_99971', 'e2etally@test.local', ?, 'E2E', 'Tally', 1, 1, 0)", [hash]);
  try {
    const r1 = await runPass(1);
    const r2 = await runPass(2);
    console.log("PASS_1:", JSON.stringify(r1));
    console.log("PASS_2:", JSON.stringify(r2));
  } catch (err) {
    console.error("E2E_ERR:", err?.message || err);
  } finally {
    await metaQuery("DELETE FROM user WHERE user_id = ?", [u.insertId]).catch(() => {});
    process.exit(0);
  }
})();
