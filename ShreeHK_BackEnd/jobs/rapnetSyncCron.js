/**
 * Background RapNet Stock Synchronization — respects DB sync_status (RUNNING / PAUSED)
 * and sync_interval_minutes configured on the Super Admin RapNet Sync page.
 */
try {
  require("dotenv").config({ path: require("path").join(__dirname, "..", ".env") });
} catch (_) {
  /* optional */
}

const connection = require("../connection.js");
const rapnetSyncRepo = require("../repositories/rapnet/rapnetSyncRepository.js");
const { runRapnetSync } = require("../services/rapnet/rapnetStockSyncService.js");

async function runRapnetSyncCron(options = {}) {
  const latestDbName = await rapnetSyncRepo.getLatestFiscalYearDbName();
  const pool = latestDbName ? connection.getPoolForDb(latestDbName) : connection.getActivePool();
  const result = await runRapnetSync({
    pool,
    triggerType: "CRON",
    respectSchedule: options.respectSchedule !== false,
    user: { user_id: 1, username: "SYSTEM CRON" },
  });

  if (result.skipped) {
    if (
      result.reason !== "PAUSED" &&
      result.reason !== "INTERVAL_NOT_ELAPSED" &&
      result.reason !== "NO_RECORDS"
    ) {
      console.log(`[rapnetSyncCron] Skipped: ${result.message}`);
    }
  } else if (result.status === false) {
    console.error(`[rapnetSyncCron] Error: ${result.message}`);
  } else if (result.processed > 0) {
    console.log(
      `[rapnetSyncCron] Synced ${result.processed} stone(s) to RapNet ${result.targetRapnetId}`,
      result.byCompany
    );
  }

  return result;
}

if (require.main === module) {
  runRapnetSyncCron({ respectSchedule: false })
    .then(() => process.exit(0))
    .catch((err) => {
      console.error("[rapnetSyncCron] Failed:", err);
      process.exit(1);
    });
}

module.exports = { runRapnetSyncCron };
