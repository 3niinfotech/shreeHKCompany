const express = require("express");
const connection = require("../../connection.js");
const helper = require("../../helper.js");
const { authenticateToken } = require("../../authMiddleware.js");
const { requireAccountingPerm } = require("../../middleware/accountingPermission.js");
const { buildUserContext } = require("../../tenantHelper.js");
const { logAuditInTx } = require("../../services/auditIntegration.js");
const accountGroupLedgerService = require("../../services/accounting/accountGroupLedgerService.js");
const {
  validateGroupPayload,
  validateLedgerPayload,
  validateOpeningBalancePayload,
} = require("../../validators/accounting/accountGroupLedgerValidation.js");

const accGroupRouter = express.Router();
accGroupRouter.use(express.json());

accGroupRouter.get("/accounting/group", authenticateToken, (req, res) => {
  const companyId = buildUserContext(req).companyId;
  if (!companyId || companyId <= 0) {
    return res.status(403).json({ error: "Valid tenant company context is required" });
  }
  const query = "SELECT * FROM acc_group WHERE company = ? AND (deleted = 0 OR deleted IS NULL) ORDER BY name";
  connection.query(query, [companyId], (err, data) => {
    if (err) return res.status(500).json({ error: err.message });
    res.json({ TotalItems: data.length, Data: data });
  });
});

accGroupRouter.post("/accounting/group/save", authenticateToken, async (req, res) => {
  const { id, name } = req.body;
  const deletedBy = req.user?.user_id || null;
  const companyId = buildUserContext(req).companyId;
  if (!companyId || companyId <= 0) {
    return res.status(403).json({ error: "Valid tenant company context is required" });
  }
  if (!name) return res.status(400).json({ error: "name required" });

  try {
    await helper.runInTransaction(async (q) => {
      let oldRow = null;
      if (id) {
        const rows = await q("SELECT * FROM acc_group WHERE id=? AND company=? AND (deleted = 0 OR deleted IS NULL)", [id, companyId]);
        oldRow = rows[0] || null;
        if (!oldRow) {
          const error = new Error("Record not found or access denied");
          error.statusCode = 404;
          throw error;
        }
      }

      if (id) {
        await q("UPDATE acc_group SET name = ? WHERE id = ? AND company = ?", [name, id, companyId]);
        const newRows = await q("SELECT * FROM acc_group WHERE id=? AND company=?", [id, companyId]);
        await logAuditInTx(q, {
          actionType: "UPDATE",
          moduleName: "Accounting Group",
          recordId: id,
          recordReference: name,
          oldValue: oldRow,
          newValue: newRows[0],
          companyId,
        });
      } else {
        const result = await q("INSERT INTO acc_group (name, company) VALUES (?, ?)", [name, companyId]);
        const newRows = await q("SELECT * FROM acc_group WHERE id=? AND company=?", [result.insertId, companyId]);
        await logAuditInTx(q, {
          actionType: "CREATE",
          moduleName: "Accounting Group",
          recordId: result.insertId,
          recordReference: name,
          newValue: newRows[0],
          companyId,
        });
      }
    });
    res.status(201).json({ message: "Saved" });
  } catch (err) {
    res.status(err.statusCode || 500).json({ error: err.message });
  }
});

accGroupRouter.delete("/accounting/group/delete", authenticateToken, async (req, res) => {
  const id = parseInt(req.query.deleteId, 10);
  const companyId = buildUserContext(req).companyId;
  if (!companyId || companyId <= 0) {
    return res.status(403).json({ error: "Valid tenant company context is required" });
  }
  if (!id || isNaN(id)) {
    return res.status(400).json({ error: "Invalid or missing deleteId" });
  }

  try {
    await helper.runInTransaction(async (q) => {
      const rows = await q("SELECT * FROM acc_group WHERE id=? AND company=? AND (deleted = 0 OR deleted IS NULL)", [id, companyId]);
      const oldRow = rows[0] || null;
      if (!oldRow) {
        const error = new Error("Record not found or access denied");
        error.statusCode = 404;
        throw error;
      }
      await q("UPDATE acc_group SET deleted = 1, deleted_at = NOW(), deleted_by = ? WHERE id = ? AND company = ? AND (deleted = 0 OR deleted IS NULL)", [req.user?.user_id || null, id, companyId]);
      await logAuditInTx(q, {
        actionType: "DELETE",
        moduleName: "Accounting Group",
        recordId: id,
        recordReference: oldRow?.name || String(id),
        oldValue: oldRow,
        companyId,
      });
    });
    res.status(201).json({ message: "Deleted" });
  } catch (err) {
    res.status(err.statusCode || 500).json({ error: err.message });
  }
});

// --- Phase B: Hierarchical Account Groups (Tree + Nature + System Seeds) ---
accGroupRouter.get("/accounting/groups/tree", authenticateToken, requireAccountingPerm("ledgers", "view"), async (req, res) => {
  const companyId = buildUserContext(req).companyId;
  if (!companyId || companyId <= 0) {
    return res.status(403).json({ error: "Valid tenant company context is required" });
  }
  try {
    const { flat, tree } = await accountGroupLedgerService.getGroupTree(companyId);
    res.json({ status: true, TotalItems: flat.length, Data: flat, Tree: tree });
  } catch (err) {
    res.status(err.statusCode || 500).json({ error: err.message });
  }
});

accGroupRouter.post("/accounting/groups/save", authenticateToken, requireAccountingPerm("ledgers", "write"), async (req, res) => {
  const companyId = buildUserContext(req).companyId;
  if (!companyId || companyId <= 0) {
    return res.status(403).json({ error: "Valid tenant company context is required" });
  }
  const parsed = validateGroupPayload(req.body);
  if (!parsed.ok) return res.status(400).json({ error: parsed.error });
  try {
    const result = await accountGroupLedgerService.saveGroup(parsed.data, companyId);
    res.status(201).json({ status: true, ...result });
  } catch (err) {
    res.status(err.statusCode || 500).json({ error: err.message });
  }
});

accGroupRouter.delete("/accounting/groups/delete", authenticateToken, requireAccountingPerm("ledgers", "write"), async (req, res) => {
  const companyId = buildUserContext(req).companyId;
  if (!companyId || companyId <= 0) {
    return res.status(403).json({ error: "Valid tenant company context is required" });
  }
  const id = parseInt(req.query.deleteId || req.query.id, 10);
  if (!id || isNaN(id)) return res.status(400).json({ error: "Invalid or missing deleteId" });
  try {
    const result = await accountGroupLedgerService.deleteGroup(id, companyId, req.user?.user_id || null);
    res.status(200).json({ status: true, ...result });
  } catch (err) {
    res.status(err.statusCode || 500).json({ error: err.message });
  }
});

// --- Phase B: Ledger Master & Opening Balance per Financial Year ---
accGroupRouter.get("/accounting/ledgers", authenticateToken, requireAccountingPerm("ledgers", "view"), async (req, res) => {
  const ctx = buildUserContext(req);
  const companyId = ctx.companyId;
  if (!companyId || companyId <= 0) {
    return res.status(403).json({ error: "Valid tenant company context is required" });
  }
  const yearId = parseInt(req.query.year_id || ctx.yearId, 10) || 0;
  try {
    const rows = await accountGroupLedgerService.listLedgers(companyId, yearId);
    res.json({ status: true, TotalItems: rows.length, Data: rows });
  } catch (err) {
    res.status(err.statusCode || 500).json({ error: err.message });
  }
});

accGroupRouter.post("/accounting/ledgers/save", authenticateToken, requireAccountingPerm("ledgers", "write"), async (req, res) => {
  const ctx = buildUserContext(req);
  const companyId = ctx.companyId;
  if (!companyId || companyId <= 0) {
    return res.status(403).json({ error: "Valid tenant company context is required" });
  }
  const parsed = validateLedgerPayload(req.body);
  if (!parsed.ok) return res.status(400).json({ error: parsed.error });
  const yearId = parseInt(req.body.year_id || ctx.yearId, 10) || 0;
  try {
    const result = await accountGroupLedgerService.saveLedger(parsed.data, companyId, yearId);
    res.status(201).json({ status: true, ...result });
  } catch (err) {
    res.status(err.statusCode || 500).json({ error: err.message });
  }
});

accGroupRouter.delete("/accounting/ledgers/delete", authenticateToken, requireAccountingPerm("ledgers", "write"), async (req, res) => {
  const companyId = buildUserContext(req).companyId;
  if (!companyId || companyId <= 0) {
    return res.status(403).json({ error: "Valid tenant company context is required" });
  }
  const id = parseInt(req.query.deleteId || req.query.id, 10);
  if (!id || isNaN(id)) return res.status(400).json({ error: "Invalid or missing deleteId" });
  try {
    const result = await accountGroupLedgerService.deleteLedger(id, companyId, req.user?.user_id || null);
    res.status(200).json({ status: true, ...result });
  } catch (err) {
    res.status(err.statusCode || 500).json({ error: err.message });
  }
});

accGroupRouter.post("/accounting/ledgers/opening-balance", authenticateToken, requireAccountingPerm("ledgers", "write"), async (req, res) => {
  const ctx = buildUserContext(req);
  const companyId = ctx.companyId;
  if (!companyId || companyId <= 0) {
    return res.status(403).json({ error: "Valid tenant company context is required" });
  }
  const parsed = validateOpeningBalancePayload(req.body);
  if (!parsed.ok) return res.status(400).json({ error: parsed.error });
  const yearId = parseInt(req.body.year_id || ctx.yearId, 10) || 0;
  try {
    const result = await accountGroupLedgerService.saveOpeningBalance(parsed.data, companyId, yearId);
    res.status(200).json({ status: true, ...result });
  } catch (err) {
    res.status(err.statusCode || 500).json({ error: err.message });
  }
});

module.exports = accGroupRouter;
