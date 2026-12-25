const express = require("express");
const http = require("http");
const path = require("path");
const jwt = require("jsonwebtoken");
const { JWT_SECRET } = require("../../../config/jwt.js");
const { metaQuery } = require("../../../tenantHelper.js");
const db = require("../../../connection.js");

const q = (s, p = []) => new Promise((r, j) => db.query(s, p, (e, x) => (e ? j(e) : r(x))));

function reqJson(port, method, urlPath, token, body = null) {
  return new Promise((resolve, reject) => {
    const data = body ? JSON.stringify(body) : null;
    const headers = {};
    if (token) headers.Authorization = `Bearer ${token}`;
    if (data) {
      headers["Content-Type"] = "application/json";
      headers["Content-Length"] = Buffer.byteLength(data);
    }
    const req = http.request({ hostname: "127.0.0.1", port, path: urlPath, method, headers }, (res) => {
      let raw = "";
      res.on("data", (c) => { raw += c; });
      res.on("end", () => {
        let parsed = raw;
        try { parsed = JSON.parse(raw); } catch (_) {}
        resolve({ status: res.statusCode, body: parsed });
      });
    });
    req.on("error", reject);
    if (data) req.write(data);
    req.end();
  });
}

async function cleanup99963(cid = 99963) {
  await q("DELETE FROM acc_transaction WHERE company = ?", [cid]).catch(() => {});
  await q("DELETE FROM acc_advance WHERE company = ?", [cid]).catch(() => {});
  await q("DELETE FROM acc_group WHERE company = ?", [cid]).catch(() => {});
  await q("DELETE FROM dai_book WHERE company = ?", [cid]).catch(() => {});
  await q("DELETE FROM dai_currencyrate WHERE company = ?", [cid]).catch(() => {});
  await q("DELETE FROM dai_incrementid WHERE company = ?", [cid]).catch(() => {});
  await q("DELETE FROM dai_inward_item WHERE company = ?", [cid]).catch(() => {});
  await q("DELETE FROM dai_inward WHERE company = ?", [cid]).catch(() => {});
  await q("DELETE FROM dai_outward_item WHERE company = ?", [cid]).catch(() => {});
  await q("DELETE FROM dai_outward WHERE company = ?", [cid]).catch(() => {});
  await q("DELETE FROM dai_product_value WHERE product_id IN (SELECT id FROM dai_product WHERE company = ?)", [cid]).catch(() => {});
  await q("DELETE FROM dai_product WHERE company = ?", [cid]).catch(() => {});
  await q("DELETE FROM dai_party WHERE company = ?", [cid]).catch(() => {});
  await metaQuery("DELETE FROM company WHERE id = ?", [cid]).catch(() => {});
}

function buildAppFromRoot(backendRoot) {
  const app = express();
  app.use(express.json());
  const mount = (rel) => {
    try { app.use("/", require(path.join(backendRoot, rel))); } catch (_) {}
  };
  mount("routes/common/commonRoutes.js");
  mount("routes/common/notificationRoutes.js");
  mount("routes/my_Balance/Currency_Rate.js");
  mount("routes/my_Balance/balanceBookRoutes.js");
  mount("routes/accounting/accGroupRoutes.js");
  mount("routes/accounting/PartyWiseTransaction.js");
  mount("routes/accounting/expensePaymentRoutes.js");
  mount("routes/accounting/advancePaymentRoutes.js");
  mount("routes/product/productRoutes.js");
  mount("routes/inward/inwardRoutes.js");
  mount("routes/outward/outwardRoutes.js");
  mount("routes/transaction/transactionStockRoutes.js");
  mount("routes/transaction/companyTransferRoutes.js");
  mount("routes/report/reportRoutes.js");
  mount("routes/user/userRoutes.js");
  mount("routes/admin/rollRoutes.js");
  return app;
}

async function runFlowsAgainst(backendRoot) {
  const cid = 99963;
  await cleanup99963(cid);
  await metaQuery("INSERT IGNORE INTO company (id, name) VALUES (?, 'TEST_ERP_REG')", [cid]);
  await q("INSERT IGNORE INTO dai_incrementid (company, inward, outward, invoice, reference) VALUES (?, 'INW-1', '1', '1', '1')", [cid]);
  const pCust = await q("INSERT INTO dai_party (company, name, type) VALUES (?, 'REG Cust', 'customer')", [cid]);
  const pSupp = await q("INSERT INTO dai_party (company, name, type) VALUES (?, 'REG Supp', 'supplier')", [cid]);

  const tokenValid = jwt.sign({ id: 1, user_id: 1, roll: 1, companyId: cid, company_id: cid, company: cid, isSuperAdmin: true }, JWT_SECRET);
  const tokenNoComp = jwt.sign({ id: 1, user_id: 1, roll: 1, isSuperAdmin: true }, JWT_SECRET);

  const app = buildAppFromRoot(backendRoot);
  const server = http.createServer(app);
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const port = server.address().port;

  try {
    const out = {};
    const shape = (r) => `${r.status}:${r.body && typeof r.body === "object" ? Object.keys(r.body).sort().join(",") : typeof r.body}`;

    // Auth & Session / User / Role
    out.auth_missing = (await reqJson(port, "GET", "/common/getIncrement", null)).status;
    out.auth_invalid = (await reqJson(port, "GET", "/common/getIncrement", "bad.jwt")).status;
    out.notifications = (await reqJson(port, "GET", "/notifications", tokenValid)).status;
    out.roles_list = (await reqJson(port, "GET", "/roll", tokenValid)).status;

    // Masters & Tightened Security routes
    out.currency_no_comp = (await reqJson(port, "GET", "/currency-rate/get", tokenNoComp)).status;
    out.currency_valid = shape(await reqJson(port, "GET", "/currency-rate/get", tokenValid));
    out.acc_group_no_comp = (await reqJson(port, "GET", "/accounting/group", tokenNoComp)).status;
    out.acc_group_valid = shape(await reqJson(port, "GET", "/accounting/group", tokenValid));
    out.balance_book_no_comp = (await reqJson(port, "GET", "/balance-book/get", tokenNoComp)).status;

    // Inventory list & product save & box/parcel
    out.inventory_list = (await reqJson(port, "GET", "/product/inventory?limit=5", tokenValid)).status;
    const pRes = await q("INSERT INTO dai_product (sku, company, user, polish_pcs, polish_carat, onhand_pcs, onhand_carat, price, amount, group_type, visibility) VALUES ('REG-P1', ?, 1, 1, 1.000, 1, 1.000, 1000, 1000, 'single', 1)", [cid]);
    await q("INSERT INTO dai_product_value (product_id, shape) VALUES (?, 'ROUND')", [pRes.insertId]);
    out.product_save = (await reqJson(port, "POST", "/product/save", tokenValid, { id: pRes.insertId, price: 1100, values: { shape: "OVAL" } })).status;

    const s1 = await q("INSERT INTO dai_product (sku, company, user, polish_pcs, polish_carat, onhand_pcs, onhand_carat, price, amount, cost, group_type, visibility) VALUES ('REG-S1', ?, 1, 1, 1.000, 1, 1.000, 1000, 1000, 400, 'single', 1)", [cid]);
    const s2 = await q("INSERT INTO dai_product (sku, company, user, polish_pcs, polish_carat, onhand_pcs, onhand_carat, price, amount, cost, group_type, visibility) VALUES ('REG-S2', ?, 1, 1, 1.000, 1, 1.000, 1000, 1000, 600, 'single', 1)", [cid]);
    const boxCreate = await reqJson(port, "POST", "/product/box/add-stones", tokenValid, { mode: "new", newBoxSku: "REG-BOX", stoneIds: [s1.insertId, s2.insertId] });
    const boxUnbox = boxCreate.body?.containerId
      ? await reqJson(port, "POST", "/product/mixing/unbox", tokenValid, { containerId: boxCreate.body.containerId, stoneIds: [s1.insertId] })
      : { status: 500 };
    out.box_merge_unbox = `${boxCreate.status}/${boxUnbox.status}`;

    // Inward: parallel increment + inward/update + inward delete
    const incRes = await Promise.all([
      reqJson(port, "GET", "/common/getIncrement?type=inward", tokenValid),
      reqJson(port, "GET", "/common/getIncrement?type=inward", tokenValid),
    ]);
    out.increment_parallel = incRes.map((r) => r.status).join(",");
    const in1 = await q("INSERT INTO dai_inward (company, inward_type, party, date, final_amount, entryno) VALUES (?, 'purchase', ?, '2026-06-01', 1000, 'IN-REG-1')", [cid, pSupp.insertId]);
    out.inward_update = (await reqJson(port, "POST", "/inward/update", tokenValid, { id: in1.insertId, remark: "upd" })).status;
    out.inward_delete = (await reqJson(port, "DELETE", `/transaction/inward-stock/${in1.insertId}`, tokenValid)).status;

    // Outward: sendTo / update / return / delete
    const out1 = await q("INSERT INTO dai_outward (company, type, status, party, date, final_amount, entryno) VALUES (?, 'memo', 'on_memo', ?, '2026-06-01', 500, 'OUT-REG-1')", [cid, pCust.insertId]);
    out.outward_return_no_date = (await reqJson(port, "POST", "/transaction/outward-stock/return", tokenValid, { id: out1.insertId, products: [] })).status;
    out.outward_return_with_date = (await reqJson(port, "POST", "/transaction/outward-stock/return", tokenValid, { id: out1.insertId, products: [], return_date: "2026-06-02" })).status;
    out.inward_return_no_date = (await reqJson(port, "POST", "/transaction/inward-stock/return", tokenValid, { id: 999999, products: [] })).status;
    out.outward_delete = (await reqJson(port, "DELETE", `/transaction/outward-stock/${out1.insertId}`, tokenValid)).status;

    // Company transfer list & Reports
    out.company_transfer_list = (await reqJson(port, "GET", "/transaction/company-transfer/list", tokenValid)).status;
    out.report_outstanding = (await reqJson(port, "GET", "/report/outstanding", tokenValid)).status;
    out.party_wise_txn = (await reqJson(port, "GET", `/party-wise-transaction?party=${pCust.insertId}`, tokenValid)).status;

    // Expense & Advance & Balance Book services
    const expSvc = require(path.join(backendRoot, "services/accounting/expensePaymentService.js"));
    const advSvc = require(path.join(backendRoot, "services/accounting/advancePaymentService.js"));
    out.expense_svc_loaded = typeof expSvc === "object" ? "ok" : "err";
    out.advance_svc_loaded = typeof advSvc === "object" ? "ok" : "err";

    const [inLeft] = await q("SELECT COUNT(*) c FROM dai_inward WHERE company = ? AND (deleted = 0 OR deleted IS NULL)", [cid]);
    const [outLeft] = await q("SELECT COUNT(*) c FROM dai_outward WHERE company = ? AND (deleted = 0 OR deleted IS NULL)", [cid]);
    out.db_inward_outward_after_del = `${inLeft.c}/${outLeft.c}`;

    return out;
  } finally {
    server.close();
    await cleanup99963(cid);
  }
}

(async () => {
  const curRoot = path.resolve(__dirname, "../../..");
  const preRoot = path.resolve("d:/Kishan_Ghodasara_Project/_pre_phase_a_worktree/ShreeHK_BackEnd");
  try {
    const pre = await runFlowsAgainst(preRoot);
    const cur = await runFlowsAgainst(curRoot);
    const keys = Object.keys(cur);
    let same = 0;
    let diff = 0;
    for (const k of keys) {
      if (String(pre[k]) === String(cur[k])) {
        same++;
        console.log(`${k}: SAME (${cur[k]})`);
      } else {
        diff++;
        console.log(`${k}: DIFFERENT (pre=${pre[k]} -> cur=${cur[k]})`);
      }
    }
    console.log(`ERP_REGRESSION_SUMMARY: SAME=${same} DIFFERENT=${diff} TOTAL=${keys.length}`);
    process.exit(0);
  } catch (err) {
    console.error("ERP_REG_ERR:", err.message);
    process.exit(1);
  }
})();
