const phaseMReportsService = require("../../services/accounting/phaseMReportsService.js");
const { q, cleanupCompany, getActiveFy, setupBaseCompany } = require("./testHelpers.js");

async function runLabNatural55Tests() {
  const cidA = 99961;
  const cidB = 99962;
  let pass = 0;
  let fail = 0;
  const check = (name, ok, extra = "") => {
    if (ok) pass++;
    else fail++;
    console.log(`[5.5] ${name}: ${ok ? "PASS" : "FAIL"}${extra ? " " + extra : ""}`);
  };

  try {
    const { fyStart, addDays } = await getActiveFy();
    const d1 = addDays(fyStart, 2);
    const d2 = addDays(fyStart, 4);
    const compA = await setupBaseCompany(cidA);
    await setupBaseCompany(cidB);

    // 3 packets: NATURAL, LAB_GROWN, NULL (Unspecified)
    const pNat = await q("INSERT INTO dai_product (sku, company, user, polish_pcs, polish_carat, onhand_pcs, onhand_carat, price, amount, cost, stone_type, group_type, visibility) VALUES ('LN-NAT', ?, 1, 1, 1.000, 1, 1.000, 2000, 2000, 1200, 'NATURAL', 'single', 1)", [cidA]);
    const pLab = await q("INSERT INTO dai_product (sku, company, user, polish_pcs, polish_carat, onhand_pcs, onhand_carat, price, amount, cost, stone_type, group_type, visibility) VALUES ('LN-LAB', ?, 1, 1, 2.000, 1, 2.000, 800, 1600, 400, 'LAB_GROWN', 'single', 1)", [cidA]);
    const pUns = await q("INSERT INTO dai_product (sku, company, user, polish_pcs, polish_carat, onhand_pcs, onhand_carat, price, amount, cost, stone_type, group_type, visibility) VALUES ('LN-UNS', ?, 1, 1, 1.500, 1, 1.500, 1000, 1500, 600, NULL, 'single', 1)", [cidA]);

    // Purchase inward items for all 3 buckets
    const in1 = await q("INSERT INTO dai_inward (company, inward_type, party, date, final_amount, entryno) VALUES (?, 'purchase', ?, ?, 2900, 'LN-IN1')", [cidA, compA.suppPartyId, d1]);
    await q("INSERT INTO dai_inward_item (company, inward_id, product_id, carat, price, amount) VALUES (?, ?, ?, 1.000, 1200, 1200)", [cidA, in1.insertId, pNat.insertId]);
    await q("INSERT INTO dai_inward_item (company, inward_id, product_id, carat, price, amount) VALUES (?, ?, ?, 2.000, 400, 800)", [cidA, in1.insertId, pLab.insertId]);
    await q("INSERT INTO dai_inward_item (company, inward_id, product_id, carat, price, amount) VALUES (?, ?, ?, 1.500, 600, 900)", [cidA, in1.insertId, pUns.insertId]);

    // Sale outward items for NATURAL & UNSPECIFIED
    const out1 = await q("INSERT INTO dai_outward (company, type, status, party, date, final_amount, entryno) VALUES (?, 'sale', 'on_sale', ?, ?, 3500, 'LN-OUT1')", [cidA, compA.custPartyId, d2]);
    await q("INSERT INTO dai_outward_item (company, outward_id, product_id, carat, price, amount) VALUES (?, ?, ?, 1.000, 2000, 2000)", [cidA, out1.insertId, pNat.insertId]);
    await q("INSERT INTO dai_outward_item (company, outward_id, product_id, carat, price, amount) VALUES (?, ?, ?, 1.500, 1000, 1500)", [cidA, out1.insertId, pUns.insertId]);

    const rep = await phaseMReportsService.getLabVsNaturalReport(cidA, { fromDate: d1, toDate: d2 });
    const nat = rep.rows.find((r) => r.stone_type === "NATURAL");
    const lab = rep.rows.find((r) => r.stone_type === "LAB_GROWN");
    const uns = rep.rows.find((r) => r.stone_type === "UNSPECIFIED");

    const sumSales = Number((nat.sales_amount + lab.sales_amount + uns.sales_amount).toFixed(2));
    const sumPur = Number((nat.purchase_amount + lab.purchase_amount + uns.purchase_amount).toFixed(2));
    const sumStk = Number((nat.stock_value + lab.stock_value + uns.stock_value).toFixed(2));

    check("1_THREE_BUCKETS_EQ_TOTALS", sumSales === 3500 && sumSales === rep.totals.total_sales && sumPur === 2900 && sumPur === rep.totals.total_purchases && sumStk === 2900 && sumStk === rep.totals.total_stock_value);
    check("2_UNSPECIFIED_SHOWN_NOT_HIDDEN", uns.sales_amount === 1500 && uns.purchase_amount === 900 && uns.stock_value === 900);

    const repB = await phaseMReportsService.getLabVsNaturalReport(cidB, { fromDate: d1, toDate: d2 });
    check("3_TENANT_A_VS_B", repB.totals.total_sales === 0 && repB.totals.total_purchases === 0 && repB.totals.total_stock_value === 0);

    return { pass, fail };
  } finally {
    await q("DELETE FROM dai_inward_item WHERE company IN (?)", [[cidA, cidB]]).catch(() => {});
    await cleanupCompany(cidA);
    await cleanupCompany(cidB);
  }
}

module.exports = { runLabNatural55Tests };
