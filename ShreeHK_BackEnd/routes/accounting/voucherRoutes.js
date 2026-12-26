const express = require("express");
const { authenticateToken } = require("../../authMiddleware.js");
const { requireAccountingPerm } = require("../../middleware/accountingPermission.js");
const { getPermissionsForRoll, isSuperAdminRoll } = require("../../permissionHelper.js");
const { buildUserContext } = require("../../tenantHelper.js");
const voucherService = require("../../services/accounting/voucherService.js");
const billAllocationService = require("../../services/accounting/billAllocationService.js");
const { validateVoucherPayload } = require("../../validators/accounting/voucherValidation.js");

const voucherRouter = express.Router();
voucherRouter.use(express.json());

voucherRouter.get("/accounting/vouchers", authenticateToken, requireAccountingPerm("vouchers", "view"), async (req, res) => {
  const ctx = buildUserContext(req);
  const companyId = ctx.companyId;
  if (!companyId || companyId <= 0) {
    return res.status(403).json({ error: "Valid tenant company context is required" });
  }
  const fyId = parseInt(req.query.year_id || ctx.yearId, 10) || 0;
  const filters = {
    voucherType: req.query.voucher_type ? String(req.query.voucher_type).trim() : null,
    fromDate: req.query.from && /^\d{4}-\d{2}-\d{2}$/.test(req.query.from) ? req.query.from : null,
    toDate: req.query.to && /^\d{4}-\d{2}-\d{2}$/.test(req.query.to) ? req.query.to : null,
  };
  try {
    const data = await voucherService.listVouchers(companyId, fyId, filters);
    res.json({ status: true, TotalItems: data.length, Data: data });
  } catch (err) {
    res.status(err.statusCode || 500).json({ error: err.message });
  }
});

voucherRouter.get("/accounting/vouchers/open-bills", authenticateToken, requireAccountingPerm("vouchers", "view"), async (req, res) => {
  const ctx = buildUserContext(req);
  const companyId = ctx.companyId;
  if (!companyId || companyId <= 0) {
    return res.status(403).json({ error: "Valid tenant company context is required" });
  }
  const ledgerId = parseInt(req.query.ledger_id, 10);
  const voucherType = String(req.query.voucher_type || "").trim();
  if (!ledgerId || isNaN(ledgerId)) return res.status(400).json({ error: "Valid ledger_id is required" });
  try {
    const data = await billAllocationService.getOpenBills(companyId, ledgerId, voucherType);
    res.json({ status: true, TotalItems: data.length, Data: data });
  } catch (err) {
    res.status(err.statusCode || 500).json({ error: err.message });
  }
});

voucherRouter.post("/accounting/vouchers/save", authenticateToken, requireAccountingPerm("vouchers", "write"), async (req, res) => {
  const ctx = buildUserContext(req);
  const companyId = ctx.companyId;
  if (!companyId || companyId <= 0) {
    return res.status(403).json({ error: "Valid tenant company context is required" });
  }
  const parsed = validateVoucherPayload(req.body);
  if (!parsed.ok) return res.status(400).json({ error: parsed.error });
  const fyId = parseInt(req.body.fy_id || req.body.year_id || ctx.yearId, 10) || 0;
  try {
    const payload = {
      ...parsed.data,
      allocations: Array.isArray(req.body.allocations) ? req.body.allocations : undefined,
    };
    const result = await voucherService.createVoucher(payload, companyId, fyId, req.user?.user_id || null);
    res.status(201).json({ status: true, ...result });
  } catch (err) {
    res.status(err.statusCode || 500).json({ error: err.message });
  }
});

voucherRouter.post("/accounting/vouchers/:id/reverse", authenticateToken, requireAccountingPerm("vouchers", "write"), async (req, res) => {
  const ctx = buildUserContext(req);
  const companyId = ctx.companyId;
  if (!companyId || companyId <= 0) {
    return res.status(403).json({ error: "Valid tenant company context is required" });
  }
  const id = parseInt(req.params.id, 10);
  if (!id || isNaN(id)) return res.status(400).json({ error: "Invalid voucher id" });
  try {
    const result = await voucherService.reverseVoucher(id, companyId, req.user?.user_id || null);
    res.status(201).json({ status: true, ...result });
  } catch (err) {
    res.status(err.statusCode || 500).json({ error: err.message });
  }
});

voucherRouter.post("/accounting/vouchers/:id/alter", authenticateToken, requireAccountingPerm("vouchers", "write"), async (req, res) => {
  const ctx = buildUserContext(req);
  const companyId = ctx.companyId;
  if (!companyId || companyId <= 0) {
    return res.status(403).json({ error: "Valid tenant company context is required" });
  }
  const id = parseInt(req.params.id, 10);
  if (!id || isNaN(id)) return res.status(400).json({ error: "Invalid voucher id" });
  const parsed = validateVoucherPayload(req.body);
  if (!parsed.ok) return res.status(400).json({ error: parsed.error });
  const fyId = parseInt(req.body.fy_id || req.body.year_id || ctx.yearId, 10) || 0;
  try {
    const payload = {
      ...parsed.data,
      allocations: Array.isArray(req.body.allocations) ? req.body.allocations : undefined,
    };
    const result = await voucherService.alterVoucher(id, payload, companyId, fyId, req.user?.user_id || null);
    res.status(201).json({ status: true, ...result });
  } catch (err) {
    res.status(err.statusCode || 500).json({ error: err.message });
  }
});

async function requireApprover(req, res, next) {
  if (isSuperAdminRoll(req.user?.roll)) return next();
  const perms = await getPermissionsForRoll(req.user?.roll);
  if (perms.includes("all") || perms.includes("accounting.vouchers_approve")) return next();
  return res.status(403).json({ error: "Approver permission required" });
}

voucherRouter.post("/accounting/vouchers/:id/approve", authenticateToken, requireApprover, async (req, res) => {
  const ctx = buildUserContext(req);
  if (!ctx.companyId || ctx.companyId <= 0) return res.status(403).json({ error: "Valid tenant company context is required" });
  const id = parseInt(req.params.id, 10);
  if (!id || isNaN(id)) return res.status(400).json({ error: "Invalid voucher id" });
  try {
    const result = await voucherService.approveVoucher(id, ctx.companyId, req.user?.user_id || null);
    res.json({ status: true, ...result });
  } catch (err) {
    res.status(err.statusCode || 500).json({ error: err.message });
  }
});

voucherRouter.post("/accounting/vouchers/:id/reject", authenticateToken, requireApprover, async (req, res) => {
  const ctx = buildUserContext(req);
  if (!ctx.companyId || ctx.companyId <= 0) return res.status(403).json({ error: "Valid tenant company context is required" });
  const id = parseInt(req.params.id, 10);
  if (!id || isNaN(id)) return res.status(400).json({ error: "Invalid voucher id" });
  try {
    const result = await voucherService.rejectVoucher(id, ctx.companyId, req.user?.user_id || null, req.body?.reason || null);
    res.json({ status: true, ...result });
  } catch (err) {
    res.status(err.statusCode || 500).json({ error: err.message });
  }
});

voucherRouter.get("/accounting/ledgers/balances", authenticateToken, requireAccountingPerm("vouchers", "view"), async (req, res) => {
  const ctx = buildUserContext(req);
  const companyId = ctx.companyId;
  if (!companyId || companyId <= 0) {
    return res.status(403).json({ error: "Valid tenant company context is required" });
  }
  const fyId = parseInt(req.query.year_id || ctx.yearId, 10) || 0;
  try {
    const data = await voucherService.getLedgerBalances(companyId, fyId);
    res.json({ status: true, TotalItems: data.length, Data: data });
  } catch (err) {
    res.status(err.statusCode || 500).json({ error: err.message });
  }
});

module.exports = voucherRouter;
