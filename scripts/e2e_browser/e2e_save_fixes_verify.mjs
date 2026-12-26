import { chromium } from "playwright";
import { createRequire } from "module";

const require = createRequire(import.meta.url);
const bcrypt = require("../../ShreeHK_BackEnd/node_modules/bcryptjs");
const { metaQuery } = require("../../ShreeHK_BackEnd/tenantHelper.js");
const agRepo = require("../../ShreeHK_BackEnd/repositories/accounting/accountGroupLedgerRepository");
const agService = require("../../ShreeHK_BackEnd/services/accounting/accountGroupLedgerService");
const { validateLedgerPayload } = require("../../ShreeHK_BackEnd/validators/accounting/accountGroupLedgerValidation");
const voucherService = require("../../ShreeHK_BackEnd/services/accounting/voucherService");

const BASE_URL = "http://localhost:5173";
const CO_TEST = 99975;

async function loginAs(page, username) {
  await page.goto(`${BASE_URL}/auth/login`, { waitUntil: "networkidle", timeout: 30000 });
  await page.fill('input[placeholder*="username" i]', username);
  await page.fill('input[type="password"]', "Test@1234");
  await page.click('button[type="submit"]');
  await page.waitForTimeout(1500);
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
  const adminUser = "e2e_fix_admin";
  const viewUser = "e2e_fix_view";
  let viewRoleId = null;
  let fyTest = null;

  try {
    await metaQuery("DELETE FROM user WHERE user_name IN (?, ?)", [adminUser, viewUser]);
    await metaQuery("DELETE FROM roll WHERE name = 'E2E_FIX_VIEW_ONLY'");

    const rRes = await metaQuery(
      "INSERT INTO roll (name, resource, company, deleted) VALUES ('E2E_FIX_VIEW_ONLY', ?, '1', 0)",
      [JSON.stringify(["accounting.reports_view", "accounting.vouchers_view", "accounting.ledgers_view"])]
    );
    viewRoleId = rRes.insertId;

    await metaQuery(
      "INSERT INTO user (user_name, user_email, pass, first_name, last_name, roll, is_active, deleted) VALUES (?, 'fix_adm@test.local', ?, 'Fix', 'Admin', 1, 1, 0)",
      [adminUser, hash]
    );
    await metaQuery(
      "INSERT INTO user (user_name, user_email, pass, first_name, last_name, roll, is_active, deleted) VALUES (?, 'fix_vw@test.local', ?, 'Fix', 'View', ?, 1, 0)",
      [viewUser, hash, viewRoleId]
    );

    // 1. View-only user check: 0 write buttons enabled
    const b1 = await chromium.launch({ headless: true });
    const p1 = await b1.newPage({ viewport: { width: 1440, height: 900 } });
    await loginAs(p1, viewUser);
    await p1.goto(`${BASE_URL}/accounting/gateway`, { waitUntil: "networkidle", timeout: 30000 });
    await p1.waitForTimeout(1000);
    const accModal1 = p1.locator('.ant-modal [class*="companyItem"]').first();
    if (await accModal1.isVisible().catch(() => false)) {
      await accModal1.click();
      await p1.waitForTimeout(1000);
    }

    const exposed = [];
    for (const v of ["currency", "gst_hsn", "tds_tcs", "period_lock", "cash_closing", "cheque_pdc", "bank_recon", "stock_val"]) {
      await p1.goto(`${BASE_URL}/accounting/gateway?view=${v}`, { waitUntil: "networkidle", timeout: 25000 });
      await p1.waitForTimeout(500);
      const btns = await p1.locator("main button:not([disabled])").evaluateAll((els) =>
        els.map((el) => (el.innerText || "").trim()).filter((t) => /Save|Add Cheque|Post|Confirm|Import|Match|Unmatch|Clear|Bounce|Delete/i.test(t))
      );
      if (btns.length) exposed.push({ view: v, btns });
    }
    await b1.close();

    // 2. Admin user check: disabled hints, empty-submit toasts, Ctrl+A on gateway & account-transaction
    const b2 = await chromium.launch({ headless: true });
    const p2 = await b2.newPage({ viewport: { width: 1440, height: 900 } });
    await loginAs(p2, adminUser);
    await p2.goto(`${BASE_URL}/accounting/gateway?view=v_journal`, { waitUntil: "networkidle", timeout: 30000 });
    await p2.waitForTimeout(1000);
    const accModal2 = p2.locator('.ant-modal [class*="companyItem"]').first();
    if (await accModal2.isVisible().catch(() => false)) {
      await accModal2.click();
      await p2.waitForTimeout(1000);
      await p2.goto(`${BASE_URL}/accounting/gateway?view=v_journal`, { waitUntil: "networkidle", timeout: 30000 });
      await p2.waitForTimeout(800);
    }

    const journalHintVisible = await p2.getByText(/Enter at least 2 valid lines|Dr = Cr/i).first().isVisible().catch(() => false);

    // Check Ctrl+A listener works on both routes by checking defaultPrevented on Ctrl+A
    const testCtrlA = async (url) => {
      await p2.goto(url, { waitUntil: "networkidle", timeout: 25000 });
      await p2.waitForTimeout(800);
      return p2.evaluate(() => {
        const ev = new KeyboardEvent("keydown", { key: "a", ctrlKey: true, cancelable: true, bubbles: true });
        return !window.dispatchEvent(ev); // true if preventDefault() was called by Ctrl+A handler
      });
    };
    const ctrlAGateway = await testCtrlA(`${BASE_URL}/accounting/gateway?view=v_journal`);
    const ctrlATransaction = await testCtrlA(`${BASE_URL}/accounting/account-transaction?tab=vouchers`);

    // Check empty submit toast on gst_hsn & cheque_pdc
    await p2.goto(`${BASE_URL}/accounting/gateway?view=gst_hsn`, { waitUntil: "networkidle", timeout: 25000 });
    await p2.waitForTimeout(600);
    await p2.locator("button").filter({ hasText: /Save HSN/i }).first().click();
    await p2.waitForTimeout(400);
    const hsnToast = await p2.locator(".shreehk-toast").allTextContents();

    await p2.goto(`${BASE_URL}/accounting/gateway?view=cheque_pdc`, { waitUntil: "networkidle", timeout: 25000 });
    await p2.waitForTimeout(600);
    await p2.locator("button").filter({ hasText: /Add Cheque/i }).first().click();
    await p2.waitForTimeout(400);
    const chqToast = await p2.locator(".shreehk-toast").allTextContents();

    // Check TDS section UI visible on Payment
    await p2.goto(`${BASE_URL}/accounting/gateway?view=v_payment`, { waitUntil: "networkidle", timeout: 25000 });
    await p2.waitForTimeout(600);
    const tdsUiVisible = await p2.getByText(/TDS %/i).isVisible().catch(() => false);
    await b2.close();

    // 3. TDS voucher posts correct Dr/Cr on TEST company 99975
    const yr = await metaQuery("INSERT INTO company_year (year, db_name, fromDate, toDate, deleted) VALUES ('2026-27', 'shreehkweb_snj2024_test', '2026-04-01', '2027-03-31', 0)");
    fyTest = yr.insertId;
    await agRepo.seedDefaultGroups(CO_TEST, metaQuery);
    await agRepo.seedDefaultSystemLedgers(CO_TEST, metaQuery);
    const grps = await metaQuery("SELECT id, name FROM acc_group WHERE company = ?", [CO_TEST]);
    const gMap = new Map(grps.map((g) => [g.name, g.id]));
    const partyId = (await agService.saveLedger(validateLedgerPayload({ name: "Vendor TDS", group_id: gMap.get("Sundry Creditors") }).data, CO_TEST, fyTest, 1)).id;
    const bankId = (await agService.saveLedger(validateLedgerPayload({ name: "Bank TDS", group_id: gMap.get("Bank Accounts") }).data, CO_TEST, fyTest, 1)).id;

    const tdsV = await voucherService.createVoucher(
      {
        voucherType: "Payment",
        date: "2026-06-10",
        narration: "TDS Payment",
        entries: [{ ledgerId: partyId, debit: 1000, credit: 0 }, { ledgerId: bankId, debit: 0, credit: 1000 }],
        tdsTcs: { type: "TDS", rate: 10, gross_amount: 1000, party_ledger_id: partyId, counter_ledger_id: bankId },
      },
      CO_TEST, fyTest, 1
    );
    const vEnts = await metaQuery("SELECT l.name, ve.debit, ve.credit FROM acc_voucher_entry ve INNER JOIN acc_ledgers l ON l.id = ve.ledger_id WHERE ve.voucher_id = ?", [tdsV.id]);
    const pDr = Number(vEnts.find((e) => e.name === "Vendor TDS")?.debit || 0);
    const bCr = Number(vEnts.find((e) => e.name === "Bank TDS")?.credit || 0);
    const tCr = Number(vEnts.find((e) => e.name === "TDS Payable")?.credit || 0);

    console.log(JSON.stringify({
      VIEW_ONLY_EXPOSED: exposed.length === 0 ? "PASS (0)" : `FAIL (${JSON.stringify(exposed)})`,
      DISABLED_HINT_JOURNAL: journalHintVisible ? "PASS" : "FAIL",
      CTRL_A_GATEWAY: ctrlAGateway ? "PASS" : "FAIL",
      CTRL_A_ACCOUNT_TX: ctrlATransaction ? "PASS" : "FAIL",
      EMPTY_HSN_TOAST: hsnToast.join("").trim() ? "PASS" : "FAIL",
      EMPTY_CHQ_TOAST: chqToast.join("").trim() ? "PASS" : "FAIL",
      TDS_UI_VISIBLE: tdsUiVisible ? "PASS" : "FAIL",
      TDS_POSTING_DR_CR: pDr === 1000 && bCr === 900 && tCr === 100 ? "PASS" : `FAIL (${pDr}/${bCr}/${tCr})`,
    }, null, 2));
  } finally {
    await metaQuery("DELETE FROM acc_voucher_entry WHERE company = ?", [CO_TEST]).catch(() => {});
    await metaQuery("DELETE FROM acc_voucher WHERE company = ?", [CO_TEST]).catch(() => {});
    await metaQuery("DELETE FROM acc_voucher_counters WHERE company = ?", [CO_TEST]).catch(() => {});
    await metaQuery("DELETE FROM acc_ledgers WHERE company_id = ?", [CO_TEST]).catch(() => {});
    await metaQuery("DELETE FROM acc_group WHERE company = ?", [CO_TEST]).catch(() => {});
    if (fyTest) await metaQuery("DELETE FROM company_year WHERE id = ?", [fyTest]).catch(() => {});
    await metaQuery("DELETE FROM user WHERE user_name IN (?, ?)", [adminUser, viewUser]).catch(() => {});
    if (viewRoleId) await metaQuery("DELETE FROM roll WHERE id = ?", [viewRoleId]).catch(() => {});
  }
}

main().then(() => process.exit(0)).catch((e) => { console.error(e); process.exit(1); });
