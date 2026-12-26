import { chromium } from "playwright";
import { createRequire } from "module";
import fs from "fs";

const require = createRequire(import.meta.url);
const bcrypt = require("../../ShreeHK_BackEnd/node_modules/bcryptjs");
const { metaQuery } = require("../../ShreeHK_BackEnd/tenantHelper.js");

const BASE_URL = "http://localhost:5173";

function extractAllPaths() {
  const src = fs.readFileSync("ShreeHK_FrontEnd/src/routes/routes.config.jsx", "utf8");
  const matches = [...src.matchAll(/path:\s*"([^"]+)"/g)].map((m) => m[1]);
  const skip = new Set(["/", "/auth", "/auth/login", "/forbidden", "*", "/accounting/expense-menu", "/accounting/advance-menu", "/accounting/party-menu", "/accounting/grouping-menu", "/accounting/vouchers-menu", "/accounting/books-reports-menu", "/accounting/gst-utilities-menu"]);
  const filtered = [...new Set(matches)].filter((p) => p.startsWith("/") && !p.includes(":") && !skip.has(p) && !p.endsWith("-menu"));
  return filtered;
}

async function main() {
  const hash = await bcrypt.hash("Test@1234", 10);
  const uname = "e2e_smoke_50";
  const paths = extractAllPaths();
  const pageErrors = [];
  const failedReqs = [];
  let opened = 0;

  try {
    await metaQuery("DELETE FROM user WHERE user_name = ?", [uname]);
    await metaQuery(
      "INSERT INTO user (user_name, user_email, pass, first_name, last_name, roll, is_active, deleted) VALUES (?, 'smoke50@test.local', ?, 'Smoke', 'Test', 1, 1, 0)",
      [uname, hash]
    );

    const b = await chromium.launch({ headless: true });
    const ctx = await b.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await ctx.newPage();

    const rate429 = [];
    page.on("pageerror", (e) => pageErrors.push(`${page.url()}: ${e.message}`));
    page.on("response", (r) => {
      if (r.status() === 429) rate429.push(new URL(r.url()).pathname);
      else if (r.status() >= 400 && !r.url().includes("favicon")) {
        failedReqs.push(`${r.status()} ${new URL(r.url()).pathname} (on ${page.url()})`);
      }
    });

    await page.goto(`${BASE_URL}/auth/login`, { waitUntil: "networkidle", timeout: 30000 });
    await page.fill('input[placeholder*="username" i]', uname);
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

    // Select accounting company once if modal appears
    await page.goto(`${BASE_URL}/accounting/gateway`, { waitUntil: "domcontentloaded", timeout: 25000 });
    await page.waitForTimeout(1000);
    const accModalItem = page.locator('.ant-modal [class*="companyItem"]').first();
    if (await accModalItem.isVisible().catch(() => false)) {
      await accModalItem.click();
      await page.waitForTimeout(1000);
    }

    for (const p of paths) {
      await page.goto(`${BASE_URL}${p}`, { waitUntil: "domcontentloaded", timeout: 25000 });
      await page.waitForTimeout(600);
      const vis = await page.locator("body").isVisible().catch(() => false);
      if (vis) opened++;
    }

    await b.close();
    console.log(JSON.stringify({
      TOTAL_PAGES: paths.length,
      OPENED: opened,
      PAGE_ERRORS: pageErrors.length,
      FAILED_REQS: failedReqs.length,
      errSample: pageErrors.slice(0, 5),
      reqSample: failedReqs.slice(0, 5),
    }, null, 2));
  } finally {
    await metaQuery("DELETE FROM user WHERE user_name = ?", [uname]).catch(() => {});
  }
}

main().then(() => process.exit(0)).catch((e) => { console.error(e); process.exit(1); });
