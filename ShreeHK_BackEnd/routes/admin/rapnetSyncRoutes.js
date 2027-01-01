const express = require("express");
const { authenticateToken, isSuperAdmin } = require("../../authMiddleware.js");
const rapnetStockSyncService = require("../../services/rapnet/rapnetStockSyncService.js");

const rapnetSyncRouter = express.Router();
rapnetSyncRouter.use(express.json());

rapnetSyncRouter.get("/admin/rapnet-sync/config", authenticateToken, isSuperAdmin, async (req, res) => {
  try {
    const data = await rapnetStockSyncService.getSyncDashboardData();
    return res.json({ status: true, Data: data });
  } catch (err) {
    return res.status(err.statusCode || 500).json({ status: false, message: err.message });
  }
});

rapnetSyncRouter.put("/admin/rapnet-sync/config", authenticateToken, isSuperAdmin, async (req, res) => {
  try {
    const config = await rapnetStockSyncService.updateSyncConfig(req.body || {}, req.user || {});
    return res.json({
      status: true,
      message: "RapNet synchronization configuration saved.",
      Data: config,
    });
  } catch (err) {
    return res.status(err.statusCode || 500).json({
      status: false,
      message: err.message,
      errors: err.errors || undefined,
    });
  }
});

rapnetSyncRouter.post("/admin/rapnet-sync/start", authenticateToken, isSuperAdmin, async (req, res) => {
  try {
    const config = await rapnetStockSyncService.startSyncScheduler(req.user || {});
    return res.json({
      status: true,
      message: "RapNet synchronization started.",
      Data: config,
    });
  } catch (err) {
    return res.status(err.statusCode || 500).json({ status: false, message: err.message });
  }
});

rapnetSyncRouter.post("/admin/rapnet-sync/pause", authenticateToken, isSuperAdmin, async (req, res) => {
  try {
    const config = await rapnetStockSyncService.pauseSyncScheduler(req.user || {});
    return res.json({
      status: true,
      message: "RapNet synchronization paused.",
      Data: config,
    });
  } catch (err) {
    return res.status(err.statusCode || 500).json({ status: false, message: err.message });
  }
});

rapnetSyncRouter.post("/admin/rapnet-sync/preview", authenticateToken, isSuperAdmin, async (req, res) => {
  try {
    const preview = await rapnetStockSyncService.previewMatchingStock(req.body || {});
    return res.json({ status: true, Data: preview });
  } catch (err) {
    return res.status(err.statusCode || 500).json({ status: false, message: err.message });
  }
});

rapnetSyncRouter.post("/admin/rapnet-sync/run", authenticateToken, isSuperAdmin, async (req, res) => {
  try {
    const result = await rapnetStockSyncService.runRapnetSync({
      triggerType: "MANUAL",
      user: req.user || {},
      overrideFilters: req.body?.filters,
    });
    return res.status(result.status === false && !result.skipped ? 502 : 200).json(result);
  } catch (err) {
    return res.status(err.statusCode || 500).json({ status: false, message: err.message });
  }
});

rapnetSyncRouter.post("/admin/rapnet-sync/clear-all", authenticateToken, isSuperAdmin, async (req, res) => {
  try {
    const result = await rapnetStockSyncService.clearAllRapnetStock({
      password: req.body?.password,
      resetLocalUploadFlags: req.body?.resetLocalUploadFlags,
      user: req.user || {},
    });
    return res.json(result);
  } catch (err) {
    return res.status(err.statusCode || 500).json({ status: false, message: err.message });
  }
});

rapnetSyncRouter.get("/admin/rapnet-sync/logs", authenticateToken, isSuperAdmin, async (req, res) => {
  try {
    const data = await rapnetStockSyncService.getSyncLogs(req.query || {});
    return res.json({ status: true, Data: data });
  } catch (err) {
    return res.status(err.statusCode || 500).json({ status: false, message: err.message });
  }
});

rapnetSyncRouter.get("/admin/rapnet-sync/logs/:id", authenticateToken, isSuperAdmin, async (req, res) => {
  try {
    const item = await rapnetStockSyncService.getSyncLogById(req.params.id);
    if (!item) {
      return res.status(404).json({ status: false, message: "Sync log entry not found." });
    }
    return res.json({ status: true, Data: item });
  } catch (err) {
    return res.status(err.statusCode || 500).json({ status: false, message: err.message });
  }
});

module.exports = rapnetSyncRouter;
