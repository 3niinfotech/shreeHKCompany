/**
 * Auto-unhold expired stones — port of venya/holdcron.php
 *
 * Run manually: node jobs/holdCron.js (from backend directory)
 * Or enable in server: ENABLE_HOLD_CRON=true in .env (daily at 00:05 server time)
 */
try {
  require("dotenv").config({ path: require("path").join(__dirname, "..", ".env") });
} catch (_) {
  /* optional */
}

const helper = require("../helper.js");
const holdRepository = require("../routes/outward/holdRepository.js");
const productHelper = require("../productHelper.js");
const { logAudit } = require("../services/auditIntegration.js");
const { scheduleImmediateProductSync } = require("../services/rapnet/rapnetStockSyncService.js");

async function runHoldCron() {
  const nowLocal = new Date();
  const today = `${nowLocal.getFullYear()}-${String(nowLocal.getMonth() + 1).padStart(2, "0")}-${String(nowLocal.getDate()).padStart(2, "0")}`;
  const q = (sql, values = []) => helper.query(sql, values);
  const rows = await holdRepository.findExpiredHolds(q, today);

  if (!rows.length) {
    console.log(`[holdCron] No expired holds before ${today}`);
    return { processed: 0 };
  }

  const now = new Date().toISOString().slice(0, 19).replace("T", " ");
  let processed = 0;

  for (const row of rows) {
    const productId = parseInt(row.product_id, 10);
    if (!productId) continue;

    await q(
      `UPDATE dai_product SET hold = 0, site_upload = 0, rapnet_upload = 0 WHERE id = ? AND (deleted = 0 OR deleted IS NULL)`,
      [productId]
    );

    let sku = "";
    let detail = null;
    try {
      detail = await productHelper.getDetail(productId, "p.id");
      sku = detail?.sku || "";
    } catch (_) {
      /* ignore */
    }

    try {
      await helper.addHistory({
        product_id: productId,
        sku,
        action: "unhold",
        date: now,
        description:
          "stone put on unhold through auto unhold and show in inventory.",
        price: detail?.price || null,
        amount: detail?.amount || null,
        pcs: detail?.polish_pcs ?? null,
        carat: detail?.polish_carat ?? null,
        balance_pcs: detail?.polish_pcs ?? null,
        balance_carat: detail?.polish_carat ?? null,
      });
    } catch (histErr) {
      console.error("[holdCron] addHistory error:", histErr);
    }

    try {
      await logAudit({
        system: true,
        actionType: "UPDATE",
        moduleName: "Diamond Stock",
        recordId: productId,
        recordReference: sku || String(productId),
        oldValue: detail ? { ...detail, hold: 1 } : { hold: 1 },
        newValue: detail ? { ...detail, hold: 0 } : { hold: 0 },
        description: `SYSTEM auto unhold stone ${sku || productId}`,
      });
    } catch (auditErr) {
      console.error("[holdCron] audit:", auditErr);
    }

    await holdRepository.deleteHoldByProductId(q, productId);
    processed += 1;
  }

  console.log(`[holdCron] Processed ${processed} expired hold(s)`);
  if (processed > 0) {
    scheduleImmediateProductSync({ reason: "auto_unhold", userId: 1 });
  }
  return { processed };
}

if (require.main === module) {
  runHoldCron()
    .then(() => process.exit(0))
    .catch((err) => {
      console.error("[holdCron] Failed:", err);
      process.exit(1);
    });
}

module.exports = { runHoldCron };
