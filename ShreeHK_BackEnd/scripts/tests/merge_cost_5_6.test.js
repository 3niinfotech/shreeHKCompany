const express = require("express");
const http = require("http");
const jwt = require("jsonwebtoken");
const { JWT_SECRET } = require("../../config/jwt.js");
const productRouter = require("../../routes/product/productRoutes.js");
const phaseJ3R1Service = require("../../services/accounting/phaseJ3R1Service.js");
const { metaQuery } = require("../../tenantHelper.js");
const { q, cleanupCompany } = require("./testHelpers.js");

function postJson(port, path, token, body, cidHeader = "") {
  return new Promise((resolve, reject) => {
    const data = JSON.stringify(body);
    const req = http.request(
      {
        hostname: "127.0.0.1",
        port,
        path,
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Content-Length": Buffer.byteLength(data),
          Authorization: `Bearer ${token}`,
        },
      },
      (res) => {
        let raw = "";
        res.on("data", (c) => { raw += c; });
        res.on("end", () => {
          try { resolve({ status: res.statusCode, body: JSON.parse(raw) }); }
          catch { resolve({ status: res.statusCode, body: raw }); }
        });
      }
    );
    req.on("error", reject);
    req.write(data);
    req.end();
  });
}

async function runMergeCost56Tests() {
  const cidA = 99961;
  const cidB = 99962;
  let pass = 0;
  let fail = 0;
  const check = (name, ok, extra = "") => {
    if (ok) pass++;
    else fail++;
    console.log(`[5.6] ${name}: ${ok ? "PASS" : "FAIL"}${extra ? " " + extra : ""}`);
  };

  const app = express();
  app.use(express.json());
  app.use("/", productRouter);
  const server = http.createServer(app);
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const port = server.address().port;

  try {
    await cleanupCompany(cidA);
    await cleanupCompany(cidB);
    await metaQuery("INSERT IGNORE INTO company (id, name) VALUES (?, 'TEST_56_A'), (?, 'TEST_56_B')", [cidA, cidB]);
    const tokenA = jwt.sign({ id: 1, user_id: 1, roll: 1, companyId: cidA, company_id: cidA, company: cidA, isSuperAdmin: true }, JWT_SECRET);

    // 1. NONE mode (default) unchanged: cost remains null
    await q("INSERT INTO acc_company_settings (company_id, accounting_posting_enabled, accounting_perpetual_enabled, box_cost_mode) VALUES (?, 1, 1, 'NONE')", [cidA]);
    const sNone1 = await q("INSERT INTO dai_product (sku, company, user, polish_pcs, polish_carat, onhand_pcs, onhand_carat, price, amount, cost, group_type, visibility) VALUES ('M56-N1', ?, 1, 1, 1.000, 1, 1.000, 1000, 1000, 400, 'single', 1)", [cidA]);
    const sNone2 = await q("INSERT INTO dai_product (sku, company, user, polish_pcs, polish_carat, onhand_pcs, onhand_carat, price, amount, cost, group_type, visibility) VALUES ('M56-N2', ?, 1, 1, 1.000, 1, 1.000, 1000, 1000, 600, 'single', 1)", [cidA]);
    const resNone = await postJson(port, "/product/box/add-stones", tokenA, { mode: "new", newBoxSku: "M56-BOX-NONE", stoneIds: [sNone1.insertId, sNone2.insertId] });
    const [boxNone] = await q("SELECT company, cost FROM dai_product WHERE id = ?", [resNone.body.containerId]);
    check("1_NONE_MODE_UNCHANGED", resNone.status === 200 && (boxNone.cost === null || Number(boxNone.cost) === 0));

    // 2. SUM_OF_SINGLES: create box + attach + unbox via REAL routes
    await q("UPDATE acc_company_settings SET box_cost_mode = 'SUM_OF_SINGLES' WHERE company_id = ?", [cidA]);
    const s1 = await q("INSERT INTO dai_product (sku, company, user, polish_pcs, polish_carat, onhand_pcs, onhand_carat, price, amount, cost, group_type, visibility) VALUES ('M56-S1', ?, 1, 1, 1.000, 1, 1.000, 1000, 1000, 400.15, 'single', 1)", [cidA]);
    const s2 = await q("INSERT INTO dai_product (sku, company, user, polish_pcs, polish_carat, onhand_pcs, onhand_carat, price, amount, cost, group_type, visibility) VALUES ('M56-S2', ?, 1, 1, 2.000, 1, 2.000, 1000, 2000, 500.20, 'single', 1)", [cidA]);
    const s3 = await q("INSERT INTO dai_product (sku, company, user, polish_pcs, polish_carat, onhand_pcs, onhand_carat, price, amount, cost, group_type, visibility) VALUES ('M56-S3', ?, 1, 1, 1.000, 1, 1.000, 1000, 1000, 700.00, 'single', 1)", [cidA]);

    const resCreate = await postJson(port, "/product/box/add-stones", tokenA, { mode: "new", newBoxSku: "M56-BOX-SUM", stoneIds: [s1.insertId, s2.insertId] });
    const boxId = resCreate.body.containerId;
    const [box1] = await q("SELECT company, polish_carat, cost FROM dai_product WHERE id = ?", [boxId]);
    const total1 = Number((Number(box1.polish_carat) * Number(box1.cost)).toFixed(2)); // 400.15 + 1000.40 = 1400.55

    const resAttach = await postJson(port, "/product/box/add-stones", tokenA, { mode: "existing", boxId, stoneIds: [s3.insertId] }, cidA);
    const [box2] = await q("SELECT polish_carat, cost FROM dai_product WHERE id = ?", [boxId]);
    const total2 = Number((Number(box2.polish_carat) * Number(box2.cost)).toFixed(2)); // 1400.55 + 700.00 = 2100.55

    const resUnbox = await postJson(port, "/product/mixing/unbox", tokenA, { containerId: boxId, stoneIds: [s2.insertId] }, cidA);
    const [box3] = await q("SELECT polish_carat, cost FROM dai_product WHERE id = ?", [boxId]);
    const total3 = Number((Number(box3.polish_carat) * Number(box3.cost)).toFixed(2)); // 400.15 + 700.00 = 1100.15

    check("2_SUM_OF_SINGLES_ADD_ATTACH_UNBOX", resCreate.status === 200 && resAttach.status === 200 && resUnbox.status === 200 && Math.abs(total1 - 1400.55) < 0.02 && Math.abs(total2 - 2100.55) < 0.02 && Math.abs(total3 - 1100.15) < 0.02, `(t1=${total1}, t2=${total2}, t3=${total3})`);

    // 3. Report check + Tenant A vs B
    const repA = await phaseJ3R1Service.getPacketMergeSplitReport(cidA);
    const repB = await phaseJ3R1Service.getPacketMergeSplitReport(cidB);
    const foundBox = repA.parents.find((p) => p.parent_id === boxId);
    check("3_REPORT_AND_TENANT_AB", Boolean(foundBox && Math.abs(foundBox.difference) < 0.02 && repB.parents.length === 0));

    return { pass, fail };
  } finally {
    server.close();
    await cleanupCompany(cidA);
    await cleanupCompany(cidB);
    await metaQuery("DELETE FROM company WHERE id IN (?)", [[cidA, cidB]]).catch(() => {});
  }
}

module.exports = { runMergeCost56Tests };
