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

async function main() {
  const hash = await bcrypt.hash("Test@1234", 10);
  const uname = "e2e_kb_only";
  let cid = null;
  let fyId = null;

  try {
    await cleanup(null, uname, null);
    const [br] = await metaQuery("SELECT id FROM branch WHERE deleted = 0 ORDER BY id ASC LIMIT 1");
    cid = (await metaQuery("INSERT INTO company (name, shortcutName, branch_id, deleted) VALUES ('E2E_KB_TEST', 'E2EKB', ?, 0)", [br?.id || 1])).insertId;
    fyId = (await metaQuery("INSERT INTO company_year (year, db_name, fromDate, toDate, deleted) VALUES ('2026-27', 'shreehkweb_snj2024_test', '2026-04-01', '2027-03-31', 0)")).insertId;
    await agRepo.seedDefaultGroups(cid, metaQuery);
    await agRepo.seedDefaultSystemLedgers(cid, metaQuery);
    const grps = await metaQuery("SELECT id, name FROM acc_group WHERE company = ?", [cid]);
    const gMap = new Map(grps.map((g) => [g.name, g.id]));
    await metaQuery("INSERT INTO acc_ledgers (company_id, group_id, name, is_deleted) VALUES (?, ?, 'KB Cust', 0)", [cid, gMap.get("Sundry Debtors")]);
    await metaQuery("INSERT INTO acc_ledgers (company_id, group_id, name, is_deleted) VALUES (?, ?, 'KB Bank', 0)", [cid, gMap.get("Bank Accounts")]);
    await metaQuery("INSERT INTO user (user_name, user_email, pass, first_name, last_name, roll, is_active, deleted) VALUES (?, 'kb@test.local', ?, 'KB', 'User', 1, 1, 0)", [uname, hash]);

    const b = await chromium.launch({ headless: true });
    const page = await b.newPage({ viewport: { width: 1440, height: 900 } });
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
    const accBtn = page.locator('.ant-modal [class*="companyItem"]').filter({ hasText: "E2E_KB_TEST" }).first();
    if (await accBtn.isVisible().catch(() => false)) { await accBtn.click(); await page.waitForTimeout(1000); }

    const runForm = async (view) => {
      await page.goto(`${BASE_URL}/accounting/gateway?view=${view}`, { waitUntil: "networkidle", timeout: 25000 });
      await page.waitForTimeout(800);
      let keys = 0;
      const blockers = [];
      const press = async (k) => { await page.keyboard.press(k); keys++; await page.waitForTimeout(70); };
      const type = async (t) => { await page.keyboard.type(t); keys += t.length; await page.waitForTimeout(70); };

      // Start from first focusable control inside main form
      await page.locator("main input:not([disabled])").first().focus().catch(() => {});
      for (let i = 0; i < 18; i++) {
        const info = await page.evaluate(() => {
          const el = document.activeElement;
          if (!el) return { sel: "none" };
          const tag = el.tagName.toLowerCase();
          const role = el.getAttribute("role") || "";
          const cls = typeof el.className === "string" ? el.className : "";
          const ph = el.getAttribute("placeholder") || "";
          return { tag, role, cls, ph, sel: `${tag}${role ? `[role="${role}"]` : ""}${ph ? `[placeholder="${ph}"]` : ""}` };
        });
        if (info.role === "combobox" || info.cls.includes("ant-select-selection-search-input")) {
          // Try Space/Enter to open AntD Select, ArrowDown + Enter to pick
          await press("Space");
          await press("ArrowDown");
          await press("Enter");
          const openDrop = await page.locator(".ant-select-dropdown:visible").count();
          if (openDrop > 0) blockers.push(info.sel);
        } else if (info.role === "spinbutton" || info.cls.includes("ant-input-number-input")) {
          await type("500");
        } else if (info.tag === "input" && /narration/i.test(info.ph)) {
          await type("KB_ONLY");
        }
        await press("Tab");
      }

      const domValues = await page.evaluate(() => ({
        selects: [...document.querySelectorAll("main .ant-select-selection-item")].map((e) => e.textContent?.trim()).filter(Boolean),
        numbers: [...document.querySelectorAll("main input.ant-input-number-input")].map((e) => e.value).filter((v) => v && v !== "0" && v !== "0.00"),
        texts: [...document.querySelectorAll('main input[placeholder*="Narration" i]')].map((e) => e.value).filter(Boolean),
      }));

      const beforeCnt = (await metaQuery("SELECT COUNT(id) AS c FROM acc_voucher WHERE company = ?", [cid]))[0].c;
      await press("Control+a");
      await page.waitForTimeout(700);
      const afterCnt = (await metaQuery("SELECT COUNT(id) AS c FROM acc_voucher WHERE company = ?", [cid]))[0].c;

      return {
        view,
        keys,
        fieldsFilled: domValues.selects.length + domValues.numbers.length + domValues.texts.length,
        domValues,
        saved: afterCnt > beforeCnt,
        blockerSelectors: [...new Set(blockers)],
      };
    };

    const receipt = await runForm("v_receipt");
    const sales = await runForm("v_sales");
    const journal = await runForm("v_journal");
    await b.close();

    console.log(JSON.stringify({ receipt, sales, journal }, null, 2));
  } finally {
    await cleanup(cid, uname, fyId);
  }
}

main().then(() => process.exit(0)).catch((e) => { console.error(e); process.exit(1); });
