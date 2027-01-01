const express = require("express");
const PDFDocument = require("pdfkit");
const XLSX = require("xlsx");
const { authenticateToken } = require("../../authMiddleware.js");
const { requireAccountingPerm } = require("../../middleware/accountingPermission.js");
const { isSuperAdminRoll } = require("../../permissionHelper.js");
const { buildUserContext, getRollCompanyIds } = require("../../tenantHelper.js");
const trialBalanceService = require("../../services/accounting/trialBalanceService.js");
const financialStatementsService = require("../../services/accounting/financialStatementsService.js");
const stockPostingService = require("../../services/accounting/stockPostingService.js");
const voucherReportsService = require("../../services/accounting/voucherReportsService.js");
const billAllocationService = require("../../services/accounting/billAllocationService.js");
const periodLockAndClosingService = require("../../services/accounting/periodLockAndClosingService.js");
const phaseNOReportsService = require("../../services/accounting/phaseNOReportsService.js");
const currencyService = require("../../services/accounting/currencyService.js");
const phaseMReportsService = require("../../services/accounting/phaseMReportsService.js");
const chequeService = require("../../services/accounting/chequeService.js");
const bankReconService = require("../../services/accounting/bankReconService.js");
const dbBackupService = require("../../services/accounting/dbBackupService.js");
const stockValuationService = require("../../services/accounting/stockValuationService.js");
const gstService = require("../../services/accounting/gstService.js");
const tdsItcService = require("../../services/accounting/tdsItcService.js");
const phaseJ3R1Service = require("../../services/accounting/phaseJ3R1Service.js");
const phaseR3Service = require("../../services/accounting/phaseR3Service.js");
const connection = require("../../connection.js");

const accountingReportRouter = express.Router();

function parseDateParam(val) {
  if (!val) return null;
  const s = String(val).trim();
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null;
}

accountingReportRouter.get(
  "/accounting/reports/trial-balance",
  authenticateToken,
  requireAccountingPerm("reports", "view"),
  async (req, res) => {
    const ctx = buildUserContext(req);
    const companyId = ctx.companyId;
    if (!companyId || companyId <= 0) {
      return res.status(403).json({ error: "Valid tenant company context is required" });
    }
    const fyId = parseInt(req.query.fy_id || req.query.year_id || ctx.yearId, 10) || 0;
    const fromDate = parseDateParam(req.query.from);
    const toDate = parseDateParam(req.query.to);
    const costCentreId = parseInt(req.query.cost_centre_id, 10) || 0;
    try {
      const data = await trialBalanceService.getTrialBalance(companyId, fyId, fromDate, toDate, costCentreId);
      res.json({ status: true, Data: data });
    } catch (err) {
      res.status(err.statusCode || 500).json({ error: err.message });
    }
  }
);

accountingReportRouter.get(
  "/accounting/reports/trial-balance/ledger-vouchers",
  authenticateToken,
  requireAccountingPerm("reports", "view"),
  async (req, res) => {
    const ctx = buildUserContext(req);
    const companyId = ctx.companyId;
    if (!companyId || companyId <= 0) {
      return res.status(403).json({ error: "Valid tenant company context is required" });
    }
    const ledgerId = parseInt(req.query.ledger_id, 10);
    if (!ledgerId || isNaN(ledgerId)) {
      return res.status(400).json({ error: "Valid ledger_id is required" });
    }
    const fyId = parseInt(req.query.fy_id || req.query.year_id || ctx.yearId, 10) || 0;
    const fromDate = parseDateParam(req.query.from);
    const toDate = parseDateParam(req.query.to);
    try {
      const data = await trialBalanceService.getLedgerDrilldown(companyId, ledgerId, fyId, fromDate, toDate);
      res.json({ status: true, Data: data });
    } catch (err) {
      res.status(err.statusCode || 500).json({ error: err.message });
    }
  }
);

accountingReportRouter.get(
  "/accounting/reports/trial-balance/pdf",
  authenticateToken,
  requireAccountingPerm("reports", "view"),
  async (req, res) => {
    const ctx = buildUserContext(req);
    const companyId = ctx.companyId;
    if (!companyId || companyId <= 0) {
      return res.status(403).json({ error: "Valid tenant company context is required" });
    }
    const fyId = parseInt(req.query.fy_id || req.query.year_id || ctx.yearId, 10) || 0;
    const fromDate = parseDateParam(req.query.from);
    const toDate = parseDateParam(req.query.to);

    try {
      const { tree, totals } = await trialBalanceService.getTrialBalance(companyId, fyId, fromDate, toDate);
      res.setHeader("Content-Type", "application/pdf");
      res.setHeader("Content-Disposition", "attachment; filename=Trial_Balance.pdf");

      const doc = new PDFDocument({ margin: 36, size: "A4" });
      doc.pipe(res);
      doc.fontSize(15).text("Trial Balance", { align: "center" });
      doc.fontSize(9).text(`FY ID: ${fyId || "All"} | Period: ${fromDate || "Start"} to ${toDate || "End"}`, { align: "center" });
      doc.moveDown(0.8);

      const drawRow = (label, opDr, opCr, pDr, pCr, clDr, clCr, indent = 0, bold = false) => {
        if (doc.y > 760) doc.addPage();
        const y = doc.y;
        doc.font(bold ? "Helvetica-Bold" : "Helvetica").fontSize(8);
        doc.text(label, 36 + indent * 10, y, { width: 190 - indent * 10, ellipsis: true });
        doc.text(Number(opDr).toFixed(2), 230, y, { width: 52, align: "right" });
        doc.text(Number(opCr).toFixed(2), 284, y, { width: 52, align: "right" });
        doc.text(Number(pDr).toFixed(2), 338, y, { width: 52, align: "right" });
        doc.text(Number(pCr).toFixed(2), 392, y, { width: 52, align: "right" });
        doc.text(Number(clDr).toFixed(2), 446, y, { width: 52, align: "right" });
        doc.text(Number(clCr).toFixed(2), 500, y, { width: 52, align: "right" });
        doc.moveDown(0.4);
      };

      drawRow("Particulars", 0, 0, 0, 0, 0, 0, 0, true);
      doc.y -= 12;
      doc.font("Helvetica-Bold").fontSize(8);
      doc.text("Particulars", 36, doc.y, { width: 190 });
      doc.text("Op Dr", 230, doc.y, { width: 52, align: "right" });
      doc.text("Op Cr", 284, doc.y, { width: 52, align: "right" });
      doc.text("Per Dr", 338, doc.y, { width: 52, align: "right" });
      doc.text("Per Cr", 392, doc.y, { width: 52, align: "right" });
      doc.text("Cls Dr", 446, doc.y, { width: 52, align: "right" });
      doc.text("Cls Cr", 500, doc.y, { width: 52, align: "right" });
      doc.moveDown(0.6);

      const walk = (nodes, depth = 0) => {
        for (const n of nodes) {
          drawRow(n.name, n.opening_debit, n.opening_credit, n.period_debit, n.period_credit, n.closing_debit, n.closing_credit, depth, n.row_type !== "ledger");
          if (Array.isArray(n.children)) walk(n.children, depth + 1);
        }
      };
      walk(tree, 0);
      doc.moveDown(0.5);
      drawRow(
        `Grand Total (Diff: ${totals.difference.toFixed(2)})`,
        totals.opening_debit,
        totals.opening_credit,
        totals.period_debit,
        totals.period_credit,
        totals.closing_debit,
        totals.closing_credit,
        0,
        true
      );
      doc.end();
    } catch (err) {
      res.status(err.statusCode || 500).json({ error: err.message });
    }
  }
);

accountingReportRouter.get(
  "/accounting/reports/profit-loss",
  authenticateToken,
  requireAccountingPerm("reports", "view"),
  async (req, res) => {
    const ctx = buildUserContext(req);
    const companyId = ctx.companyId;
    if (!companyId || companyId <= 0) {
      return res.status(403).json({ error: "Valid tenant company context is required" });
    }
    const fyId = parseInt(req.query.fy_id || req.query.year_id || ctx.yearId, 10) || 0;
    const fromDate = parseDateParam(req.query.from);
    const toDate = parseDateParam(req.query.to);
    const costCentreId = parseInt(req.query.cost_centre_id, 10) || 0;
    try {
      const data = await financialStatementsService.getProfitAndLoss(companyId, fyId, fromDate, toDate, costCentreId);
      res.json({ status: true, Data: data });
    } catch (err) {
      res.status(err.statusCode || 500).json({ error: err.message });
    }
  }
);

accountingReportRouter.get(
  "/accounting/reports/profit-loss/pdf",
  authenticateToken,
  requireAccountingPerm("reports", "view"),
  async (req, res) => {
    const ctx = buildUserContext(req);
    const companyId = ctx.companyId;
    if (!companyId || companyId <= 0) {
      return res.status(403).json({ error: "Valid tenant company context is required" });
    }
    const fyId = parseInt(req.query.fy_id || req.query.year_id || ctx.yearId, 10) || 0;
    const fromDate = parseDateParam(req.query.from);
    const toDate = parseDateParam(req.query.to);
    const costCentreId = parseInt(req.query.cost_centre_id, 10) || 0;
    try {
      const data = await financialStatementsService.getProfitAndLoss(companyId, fyId, fromDate, toDate, costCentreId);
      res.setHeader("Content-Type", "application/pdf");
      res.setHeader("Content-Disposition", "attachment; filename=Profit_And_Loss.pdf");
      const doc = new PDFDocument({ margin: 36, size: "A4" });
      doc.pipe(res);
      doc.fontSize(15).text("Profit & Loss Statement", { align: "center" });
      doc.fontSize(9).text(`FY ID: ${fyId || "All"} | Period: ${fromDate || "Start"} to ${toDate || "End"}`, { align: "center" });
      doc.moveDown(0.8);

      const renderTree = (title, nodes) => {
        doc.font("Helvetica-Bold").fontSize(11).text(title);
        doc.moveDown(0.3);
        const walk = (arr, depth = 0) => {
          for (const n of arr) {
            if (doc.y > 760) doc.addPage();
            const y = doc.y;
            doc.font(n.row_type === "ledger" ? "Helvetica" : "Helvetica-Bold").fontSize(9);
            doc.text(n.name, 36 + depth * 12, y, { width: 380 - depth * 12 });
            doc.text(Number(n.amount || 0).toFixed(2), 430, y, { width: 120, align: "right" });
            doc.moveDown(0.35);
            if (Array.isArray(n.children)) walk(n.children, depth + 1);
          }
        };
        walk(nodes, 0);
        doc.moveDown(0.5);
      };

      renderTree("Income", data.income_tree);
      renderTree("Expenses", data.expense_tree);
      doc.font("Helvetica-Bold").fontSize(10);
      doc.text(`Gross Profit: ${Number(data.summary.gross_profit).toFixed(2)}`);
      doc.text(`${data.summary.is_profit ? "Net Profit" : "Net Loss"}: ${Number(data.summary.net_profit).toFixed(2)}`);
      doc.end();
    } catch (err) {
      res.status(err.statusCode || 500).json({ error: err.message });
    }
  }
);

accountingReportRouter.get(
  "/accounting/reports/balance-sheet",
  authenticateToken,
  requireAccountingPerm("reports", "view"),
  async (req, res) => {
    const ctx = buildUserContext(req);
    const companyId = ctx.companyId;
    if (!companyId || companyId <= 0) {
      return res.status(403).json({ error: "Valid tenant company context is required" });
    }
    const fyId = parseInt(req.query.fy_id || req.query.year_id || ctx.yearId, 10) || 0;
    const asOn = parseDateParam(req.query.as_on);
    try {
      const data = await financialStatementsService.getBalanceSheet(companyId, fyId, asOn);
      res.json({ status: true, Data: data });
    } catch (err) {
      res.status(err.statusCode || 500).json({ error: err.message });
    }
  }
);

accountingReportRouter.get(
  "/accounting/reports/balance-sheet/pdf",
  authenticateToken,
  requireAccountingPerm("reports", "view"),
  async (req, res) => {
    const ctx = buildUserContext(req);
    const companyId = ctx.companyId;
    if (!companyId || companyId <= 0) {
      return res.status(403).json({ error: "Valid tenant company context is required" });
    }
    const fyId = parseInt(req.query.fy_id || req.query.year_id || ctx.yearId, 10) || 0;
    const asOn = parseDateParam(req.query.as_on);
    try {
      const data = await financialStatementsService.getBalanceSheet(companyId, fyId, asOn);
      res.setHeader("Content-Type", "application/pdf");
      res.setHeader("Content-Disposition", "attachment; filename=Balance_Sheet.pdf");
      const doc = new PDFDocument({ margin: 36, size: "A4" });
      doc.pipe(res);
      doc.fontSize(15).text("Balance Sheet", { align: "center" });
      doc.fontSize(9).text(`FY ID: ${fyId || "All"} | As On: ${asOn || "End"}`, { align: "center" });
      doc.moveDown(0.8);

      const renderTree = (title, nodes) => {
        doc.font("Helvetica-Bold").fontSize(11).text(title);
        doc.moveDown(0.3);
        const walk = (arr, depth = 0) => {
          for (const n of arr) {
            if (doc.y > 760) doc.addPage();
            const y = doc.y;
            doc.font(n.row_type === "ledger" ? "Helvetica" : "Helvetica-Bold").fontSize(9);
            doc.text(n.name, 36 + depth * 12, y, { width: 380 - depth * 12 });
            doc.text(Number(n.amount || 0).toFixed(2), 430, y, { width: 120, align: "right" });
            doc.moveDown(0.35);
            if (Array.isArray(n.children)) walk(n.children, depth + 1);
          }
        };
        walk(nodes, 0);
        doc.moveDown(0.5);
      };

      renderTree("Assets", data.assets_tree);
      renderTree("Liabilities & Capital", data.liabilities_tree);
      doc.font("Helvetica-Bold").fontSize(10);
      doc.text(`Total Assets: ${Number(data.totals.total_assets).toFixed(2)} | Total Liabilities & Capital: ${Number(data.totals.total_liabilities_and_capital).toFixed(2)} | Diff: ${Number(data.totals.difference).toFixed(2)}`);
      doc.end();
    } catch (err) {
      res.status(err.statusCode || 500).json({ error: err.message });
    }
  }
);

accountingReportRouter.get(
  "/accounting/posting-settings",
  authenticateToken,
  requireAccountingPerm("reports", "view"),
  async (req, res) => {
    const companyId = buildUserContext(req).companyId;
    if (!companyId || companyId <= 0) return res.status(403).json({ error: "Valid tenant company context is required" });
    try {
      const data = await stockPostingService.getPostingSettings(companyId);
      res.json({ status: true, Data: data });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  }
);

accountingReportRouter.post(
  "/accounting/posting-settings",
  authenticateToken,
  express.json(),
  async (req, res) => {
    if (!isSuperAdminRoll(req.user?.roll)) {
      return res.status(403).json({ error: "Admin permission required" });
    }
    const companyId = buildUserContext(req).companyId;
    if (!companyId || companyId <= 0) return res.status(403).json({ error: "Valid tenant company context is required" });
    try {
      const cogsEnabled = req.body?.accounting_cogs_enabled !== undefined ? Boolean(req.body.accounting_cogs_enabled) : undefined;
      const perpEnabled = req.body?.accounting_perpetual_enabled !== undefined ? Boolean(req.body.accounting_perpetual_enabled) : undefined;
      const data = await stockPostingService.setPostingSettings(companyId, req.body?.accounting_posting_enabled, req.user?.user_id || null, cogsEnabled, perpEnabled);
      res.json({ status: true, Data: data });
    } catch (err) {
      res.status(err.statusCode || 500).json({ error: err.message });
    }
  }
);

accountingReportRouter.get(
  "/accounting/posting-logs",
  authenticateToken,
  requireAccountingPerm("reports", "view"),
  async (req, res) => {
    const companyId = buildUserContext(req).companyId;
    if (!companyId || companyId <= 0) return res.status(403).json({ error: "Valid tenant company context is required" });
    try {
      const rows = await stockPostingService.getPostingLogs(companyId, {
        status: req.query.status || null,
        reason: req.query.reason || null,
      });
      res.json({ status: true, TotalItems: rows.length, Data: rows });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  }
);

function sendExcelBuffer(res, filename, sheetName, rows) {
  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.json_to_sheet(rows.length ? rows : [{}]);
  XLSX.utils.book_append_sheet(wb, ws, sheetName);
  const buf = XLSX.write(wb, { type: "buffer", bookType: "xlsx" });
  res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
  res.setHeader("Content-Disposition", `attachment; filename=${filename}`);
  res.send(buf);
}

// 4.1 Party Ledger / Party Statement
accountingReportRouter.get(
  "/accounting/reports/party-ledger",
  authenticateToken,
  requireAccountingPerm("reports", "view"),
  async (req, res) => {
    const ctx = buildUserContext(req);
    if (!ctx.companyId || ctx.companyId <= 0) return res.status(403).json({ error: "Valid tenant company context is required" });
    const ledgerId = parseInt(req.query.ledger_id, 10) || 0;
    const fyId = parseInt(req.query.fy_id || req.query.year_id || ctx.yearId, 10) || 0;
    try {
      const data = await voucherReportsService.getPartyLedgerReport(ctx.companyId, ledgerId, fyId, parseDateParam(req.query.from), parseDateParam(req.query.to));
      res.json({ status: true, Data: data });
    } catch (err) {
      res.status(err.statusCode || 500).json({ error: err.message });
    }
  }
);

accountingReportRouter.get(
  "/accounting/reports/party-ledger/excel",
  authenticateToken,
  requireAccountingPerm("reports", "view"),
  async (req, res) => {
    const ctx = buildUserContext(req);
    if (!ctx.companyId || ctx.companyId <= 0) return res.status(403).json({ error: "Valid tenant company context is required" });
    const ledgerId = parseInt(req.query.ledger_id, 10) || 0;
    const fyId = parseInt(req.query.fy_id || req.query.year_id || ctx.yearId, 10) || 0;
    try {
      const data = await voucherReportsService.getPartyLedgerReport(ctx.companyId, ledgerId, fyId, parseDateParam(req.query.from), parseDateParam(req.query.to));
      const rows = [
        { Date: "", Type: "Opening", "Voucher No": "", Narration: "Opening Balance", Debit: data.opening_side === "Dr" ? data.opening_balance : 0, Credit: data.opening_side === "Cr" ? data.opening_balance : 0, Balance: `${data.opening_balance} ${data.opening_side}` },
        ...data.vouchers.map((v) => ({
          Date: v.date,
          Type: v.voucher_type,
          "Voucher No": v.voucher_no,
          Narration: v.narration,
          Debit: Number(v.debit || 0),
          Credit: Number(v.credit || 0),
          Balance: `${v.running_balance} ${v.running_side}`,
        })),
        { Date: "", Type: "Closing", "Voucher No": "", Narration: "Closing Balance", Debit: data.total_debit, Credit: data.total_credit, Balance: `${data.closing_balance} ${data.closing_side}` },
      ];
      sendExcelBuffer(res, "Party_Ledger.xlsx", "Party Ledger", rows);
    } catch (err) {
      res.status(err.statusCode || 500).json({ error: err.message });
    }
  }
);

accountingReportRouter.get(
  "/accounting/reports/party-ledger/pdf",
  authenticateToken,
  requireAccountingPerm("reports", "view"),
  async (req, res) => {
    const ctx = buildUserContext(req);
    if (!ctx.companyId || ctx.companyId <= 0) return res.status(403).json({ error: "Valid tenant company context is required" });
    const ledgerId = parseInt(req.query.ledger_id, 10) || 0;
    const fyId = parseInt(req.query.fy_id || req.query.year_id || ctx.yearId, 10) || 0;
    try {
      const data = await voucherReportsService.getPartyLedgerReport(ctx.companyId, ledgerId, fyId, parseDateParam(req.query.from), parseDateParam(req.query.to));
      res.setHeader("Content-Type", "application/pdf");
      res.setHeader("Content-Disposition", "attachment; filename=Party_Ledger.pdf");
      const doc = new PDFDocument({ margin: 36, size: "A4" });
      doc.pipe(res);
      doc.fontSize(14).text(`Party Ledger: ${data.ledger?.name || "All"}`, { align: "center" });
      doc.fontSize(9).text(`Opening: ${Number(data.opening_balance || 0).toFixed(2)} ${data.opening_side} | Closing: ${Number(data.closing_balance || 0).toFixed(2)} ${data.closing_side}`, { align: "center" });
      doc.moveDown(0.8);
      for (const v of data.vouchers || []) {
        if (doc.y > 760) doc.addPage();
        const y = doc.y;
        doc.font("Helvetica").fontSize(8);
        doc.text(v.date, 36, y, { width: 58 });
        doc.text(v.voucher_type, 96, y, { width: 58 });
        doc.text(v.voucher_no, 156, y, { width: 78 });
        doc.text(v.narration || "", 236, y, { width: 130, ellipsis: true });
        doc.text(Number(v.debit || 0).toFixed(2), 370, y, { width: 56, align: "right" });
        doc.text(Number(v.credit || 0).toFixed(2), 430, y, { width: 56, align: "right" });
        doc.text(`${Number(v.running_balance || 0).toFixed(2)} ${v.running_side}`, 490, y, { width: 66, align: "right" });
        doc.moveDown(0.45);
      }
      doc.end();
    } catch (err) {
      res.status(err.statusCode || 500).json({ error: err.message });
    }
  }
);

// 7.4 Day Book
accountingReportRouter.get(
  "/accounting/reports/day-book",
  authenticateToken,
  requireAccountingPerm("reports", "view"),
  async (req, res) => {
    const ctx = buildUserContext(req);
    if (!ctx.companyId || ctx.companyId <= 0) return res.status(403).json({ error: "Valid tenant company context is required" });
    const fyId = parseInt(req.query.fy_id || req.query.year_id || ctx.yearId, 10) || 0;
    try {
      const data = await voucherReportsService.getDayBookReport(ctx.companyId, fyId, parseDateParam(req.query.from), parseDateParam(req.query.to), req.query.voucher_type || null);
      res.json({ status: true, Data: data });
    } catch (err) {
      res.status(err.statusCode || 500).json({ error: err.message });
    }
  }
);

accountingReportRouter.get(
  "/accounting/reports/day-book/excel",
  authenticateToken,
  requireAccountingPerm("reports", "view"),
  async (req, res) => {
    const ctx = buildUserContext(req);
    if (!ctx.companyId || ctx.companyId <= 0) return res.status(403).json({ error: "Valid tenant company context is required" });
    const fyId = parseInt(req.query.fy_id || req.query.year_id || ctx.yearId, 10) || 0;
    try {
      const data = await voucherReportsService.getDayBookReport(ctx.companyId, fyId, parseDateParam(req.query.from), parseDateParam(req.query.to), req.query.voucher_type || null);
      const rows = [];
      for (const d of data.days || []) {
        for (const v of d.vouchers || []) {
          rows.push({
            Date: d.date,
            "Voucher No": v.voucher_no,
            Type: v.voucher_type,
            Narration: v.narration,
            Debit: v.total_debit,
            Credit: v.total_credit,
          });
        }
        rows.push({ Date: d.date, "Voucher No": "Day Total", Type: "", Narration: "", Debit: d.total_debit, Credit: d.total_credit });
      }
      sendExcelBuffer(res, "Day_Book.xlsx", "Day Book", rows);
    } catch (err) {
      res.status(err.statusCode || 500).json({ error: err.message });
    }
  }
);

accountingReportRouter.get(
  "/accounting/reports/day-book/pdf",
  authenticateToken,
  requireAccountingPerm("reports", "view"),
  async (req, res) => {
    const ctx = buildUserContext(req);
    if (!ctx.companyId || ctx.companyId <= 0) return res.status(403).json({ error: "Valid tenant company context is required" });
    const fyId = parseInt(req.query.fy_id || req.query.year_id || ctx.yearId, 10) || 0;
    try {
      const data = await voucherReportsService.getDayBookReport(ctx.companyId, fyId, parseDateParam(req.query.from), parseDateParam(req.query.to), req.query.voucher_type || null);
      res.setHeader("Content-Type", "application/pdf");
      res.setHeader("Content-Disposition", "attachment; filename=Day_Book.pdf");
      const doc = new PDFDocument({ margin: 36, size: "A4" });
      doc.pipe(res);
      doc.fontSize(14).text("Day Book", { align: "center" });
      doc.fontSize(9).text(`Total Dr: ${Number(data.totals?.total_debit || 0).toFixed(2)} | Total Cr: ${Number(data.totals?.total_credit || 0).toFixed(2)}`, { align: "center" });
      doc.moveDown(0.8);
      for (const d of data.days || []) {
        if (doc.y > 750) doc.addPage();
        doc.font("Helvetica-Bold").fontSize(9).text(`${d.date} (Dr: ${Number(d.total_debit).toFixed(2)} | Cr: ${Number(d.total_credit).toFixed(2)})`);
        for (const v of d.vouchers || []) {
          if (doc.y > 760) doc.addPage();
          const y = doc.y;
          doc.font("Helvetica").fontSize(8);
          doc.text(v.voucher_no, 46, y, { width: 90 });
          doc.text(v.voucher_type, 140, y, { width: 68 });
          doc.text(v.narration || "", 212, y, { width: 190, ellipsis: true });
          doc.text(Number(v.total_debit).toFixed(2), 408, y, { width: 68, align: "right" });
          doc.text(Number(v.total_credit).toFixed(2), 480, y, { width: 68, align: "right" });
          doc.moveDown(0.4);
        }
        doc.moveDown(0.3);
      }
      doc.end();
    } catch (err) {
      res.status(err.statusCode || 500).json({ error: err.message });
    }
  }
);

// 6.1 Cash Book & Bank Book
accountingReportRouter.get(
  "/accounting/reports/cash-bank-book",
  authenticateToken,
  requireAccountingPerm("reports", "view"),
  async (req, res) => {
    const ctx = buildUserContext(req);
    if (!ctx.companyId || ctx.companyId <= 0) return res.status(403).json({ error: "Valid tenant company context is required" });
    const ledgerId = parseInt(req.query.ledger_id, 10) || null;
    const fyId = parseInt(req.query.fy_id || req.query.year_id || ctx.yearId, 10) || 0;
    try {
      const data = await voucherReportsService.getCashBankBookReport(ctx.companyId, ledgerId, fyId, parseDateParam(req.query.from), parseDateParam(req.query.to));
      res.json({ status: true, Data: data });
    } catch (err) {
      res.status(err.statusCode || 500).json({ error: err.message });
    }
  }
);

accountingReportRouter.get(
  "/accounting/reports/cash-bank-book/excel",
  authenticateToken,
  requireAccountingPerm("reports", "view"),
  async (req, res) => {
    const ctx = buildUserContext(req);
    if (!ctx.companyId || ctx.companyId <= 0) return res.status(403).json({ error: "Valid tenant company context is required" });
    const ledgerId = parseInt(req.query.ledger_id, 10) || null;
    const fyId = parseInt(req.query.fy_id || req.query.year_id || ctx.yearId, 10) || 0;
    try {
      const data = await voucherReportsService.getCashBankBookReport(ctx.companyId, ledgerId, fyId, parseDateParam(req.query.from), parseDateParam(req.query.to));
      const rows = (data.days || []).map((d) => ({
        Date: d.date,
        Opening: `${d.opening_balance} ${d.opening_side}`,
        Receipts: d.receipts,
        Payments: d.payments,
        Closing: `${d.closing_balance} ${d.closing_side}`,
      }));
      sendExcelBuffer(res, "Cash_Bank_Book.xlsx", "Cash Bank Book", rows);
    } catch (err) {
      res.status(err.statusCode || 500).json({ error: err.message });
    }
  }
);

accountingReportRouter.get(
  "/accounting/reports/cash-bank-book/pdf",
  authenticateToken,
  requireAccountingPerm("reports", "view"),
  async (req, res) => {
    const ctx = buildUserContext(req);
    if (!ctx.companyId || ctx.companyId <= 0) return res.status(403).json({ error: "Valid tenant company context is required" });
    const ledgerId = parseInt(req.query.ledger_id, 10) || null;
    const fyId = parseInt(req.query.fy_id || req.query.year_id || ctx.yearId, 10) || 0;
    try {
      const data = await voucherReportsService.getCashBankBookReport(ctx.companyId, ledgerId, fyId, parseDateParam(req.query.from), parseDateParam(req.query.to));
      res.setHeader("Content-Type", "application/pdf");
      res.setHeader("Content-Disposition", "attachment; filename=Cash_Bank_Book.pdf");
      const doc = new PDFDocument({ margin: 36, size: "A4" });
      doc.pipe(res);
      doc.fontSize(14).text(`Cash / Bank Book: ${data.selected_ledger?.name || "None"}`, { align: "center" });
      doc.fontSize(9).text(`Opening: ${Number(data.opening_balance || 0).toFixed(2)} ${data.opening_side} | Receipts: ${Number(data.total_receipts || 0).toFixed(2)} | Payments: ${Number(data.total_payments || 0).toFixed(2)} | Closing: ${Number(data.closing_balance || 0).toFixed(2)} ${data.closing_side}`, { align: "center" });
      doc.moveDown(0.8);
      for (const d of data.days || []) {
        if (doc.y > 760) doc.addPage();
        const y = doc.y;
        doc.font("Helvetica").fontSize(8);
        doc.text(d.date, 36, y, { width: 70 });
        doc.text(`${Number(d.opening_balance).toFixed(2)} ${d.opening_side}`, 110, y, { width: 100, align: "right" });
        doc.text(Number(d.receipts).toFixed(2), 216, y, { width: 100, align: "right" });
        doc.text(Number(d.payments).toFixed(2), 322, y, { width: 100, align: "right" });
        doc.text(`${Number(d.closing_balance).toFixed(2)} ${d.closing_side}`, 428, y, { width: 120, align: "right" });
        doc.moveDown(0.45);
      }
      doc.end();
    } catch (err) {
      res.status(err.statusCode || 500).json({ error: err.message });
    }
  }
);

// 4.5 Ageing Report
accountingReportRouter.get(
  "/accounting/reports/ageing",
  authenticateToken,
  requireAccountingPerm("reports", "view"),
  async (req, res) => {
    const ctx = buildUserContext(req);
    if (!ctx.companyId || ctx.companyId <= 0) return res.status(403).json({ error: "Valid tenant company context is required" });
    const fyId = parseInt(req.query.fy_id || req.query.year_id || ctx.yearId, 10) || 0;
    const asOn = parseDateParam(req.query.as_on) || new Date().toISOString().slice(0, 10);
    const creditDays = parseInt(req.query.credit_days, 10) || 0;
    try {
      const data = await billAllocationService.getAgeingReport(ctx.companyId, asOn, fyId, creditDays);
      res.json({ status: true, Data: data });
    } catch (err) {
      res.status(err.statusCode || 500).json({ error: err.message });
    }
  }
);

accountingReportRouter.get(
  "/accounting/reports/ageing/excel",
  authenticateToken,
  requireAccountingPerm("reports", "view"),
  async (req, res) => {
    const ctx = buildUserContext(req);
    if (!ctx.companyId || ctx.companyId <= 0) return res.status(403).json({ error: "Valid tenant company context is required" });
    const fyId = parseInt(req.query.fy_id || req.query.year_id || ctx.yearId, 10) || 0;
    const asOn = parseDateParam(req.query.as_on) || new Date().toISOString().slice(0, 10);
    const creditDays = parseInt(req.query.credit_days, 10) || 0;
    try {
      const data = await billAllocationService.getAgeingReport(ctx.companyId, asOn, fyId, creditDays);
      const rows = (data.parties || []).map((p) => ({
        Party: p.ledger_name,
        Type: p.type,
        "0-30 Days": p.bucket_0_30,
        "31-60 Days": p.bucket_31_60,
        "61-90 Days": p.bucket_61_90,
        "90+ Days": p.bucket_90_plus,
        "Bill Outstanding": p.total_bill_outstanding,
        "Unallocated Advance": `${p.unallocated_advance} ${p.unallocated_advance_side}`,
        "Ledger Balance": `${p.ledger_balance} ${p.ledger_balance_side}`,
        Difference: p.difference,
      }));
      sendExcelBuffer(res, "Ageing_Report.xlsx", "Ageing", rows);
    } catch (err) {
      res.status(err.statusCode || 500).json({ error: err.message });
    }
  }
);

accountingReportRouter.get(
  "/accounting/reports/ageing/pdf",
  authenticateToken,
  requireAccountingPerm("reports", "view"),
  async (req, res) => {
    const ctx = buildUserContext(req);
    if (!ctx.companyId || ctx.companyId <= 0) return res.status(403).json({ error: "Valid tenant company context is required" });
    const fyId = parseInt(req.query.fy_id || req.query.year_id || ctx.yearId, 10) || 0;
    const asOn = parseDateParam(req.query.as_on) || new Date().toISOString().slice(0, 10);
    const creditDays = parseInt(req.query.credit_days, 10) || 0;
    try {
      const data = await billAllocationService.getAgeingReport(ctx.companyId, asOn, fyId, creditDays);
      res.setHeader("Content-Type", "application/pdf");
      res.setHeader("Content-Disposition", "attachment; filename=Ageing_Report.pdf");
      const doc = new PDFDocument({ margin: 36, size: "A4" });
      doc.pipe(res);
      doc.fontSize(14).text("Ageing Report", { align: "center" });
      doc.fontSize(9).text(`As On: ${data.as_on} | Credit Days: ${data.credit_days} | Receivable: ${Number(data.totals.total_receivable).toFixed(2)} | Payable: ${Number(data.totals.total_payable).toFixed(2)}`, { align: "center" });
      doc.moveDown(0.8);
      for (const p of data.parties || []) {
        if (doc.y > 760) doc.addPage();
        const y = doc.y;
        doc.font("Helvetica").fontSize(8);
        doc.text(p.ledger_name, 36, y, { width: 130, ellipsis: true });
        doc.text(p.type, 170, y, { width: 55 });
        doc.text(Number(p.bucket_0_30).toFixed(2), 228, y, { width: 58, align: "right" });
        doc.text(Number(p.bucket_31_60).toFixed(2), 288, y, { width: 58, align: "right" });
        doc.text(Number(p.bucket_61_90).toFixed(2), 348, y, { width: 58, align: "right" });
        doc.text(Number(p.bucket_90_plus).toFixed(2), 408, y, { width: 58, align: "right" });
        doc.text(`${Number(p.ledger_balance).toFixed(2)} ${p.ledger_balance_side}`, 470, y, { width: 85, align: "right" });
        doc.moveDown(0.45);
      }
      doc.end();
    } catch (err) {
      res.status(err.statusCode || 500).json({ error: err.message });
    }
  }
);

// 10.1 Period Lock
accountingReportRouter.get(
  "/accounting/period-lock",
  authenticateToken,
  requireAccountingPerm("reports", "view"),
  async (req, res) => {
    const ctx = buildUserContext(req);
    if (!ctx.companyId || ctx.companyId <= 0) return res.status(403).json({ error: "Valid tenant company context is required" });
    try {
      const data = await periodLockAndClosingService.getPeriodLock(ctx.companyId);
      res.json({ status: true, Data: data });
    } catch (err) {
      res.status(err.statusCode || 500).json({ error: err.message });
    }
  }
);

accountingReportRouter.post(
  "/accounting/period-lock",
  authenticateToken,
  express.json(),
  async (req, res) => {
    if (!isSuperAdminRoll(req.user?.roll)) {
      return res.status(403).json({ error: "Admin permission required" });
    }
    const ctx = buildUserContext(req);
    if (!ctx.companyId || ctx.companyId <= 0) return res.status(403).json({ error: "Valid tenant company context is required" });
    try {
      const data = await periodLockAndClosingService.setPeriodLock(
        ctx.companyId,
        { lockUptoDate: req.body?.lock_upto_date || null, reason: req.body?.reason || null },
        req.user?.user_id || null
      );
      res.json({ status: true, Data: data });
    } catch (err) {
      res.status(err.statusCode || 500).json({ error: err.message });
    }
  }
);

// 6.5 Daily Cash Closing
accountingReportRouter.get(
  "/accounting/cash-closing",
  authenticateToken,
  requireAccountingPerm("reports", "view"),
  async (req, res) => {
    const ctx = buildUserContext(req);
    if (!ctx.companyId || ctx.companyId <= 0) return res.status(403).json({ error: "Valid tenant company context is required" });
    try {
      const rows = await periodLockAndClosingService.listCashClosings(ctx.companyId, {
        ledgerId: parseInt(req.query.ledger_id, 10) || null,
        fromDate: parseDateParam(req.query.from),
        toDate: parseDateParam(req.query.to),
      });
      res.json({ status: true, TotalItems: rows.length, Data: rows });
    } catch (err) {
      res.status(err.statusCode || 500).json({ error: err.message });
    }
  }
);

accountingReportRouter.post(
  "/accounting/cash-closing",
  authenticateToken,
  requireAccountingPerm("vouchers", "write"),
  express.json(),
  async (req, res) => {
    const ctx = buildUserContext(req);
    if (!ctx.companyId || ctx.companyId <= 0) return res.status(403).json({ error: "Valid tenant company context is required" });
    const fyId = parseInt(req.body?.fy_id || ctx.yearId, 10) || 0;
    try {
      const data = await periodLockAndClosingService.createCashClosing(
        ctx.companyId,
        {
          ledgerId: req.body?.ledger_id,
          closingDate: req.body?.closing_date,
          physicalCount: req.body?.physical_count,
          notes: req.body?.notes || null,
          fyId,
        },
        req.user?.user_id || null
      );
      res.status(201).json({ status: true, Data: data });
    } catch (err) {
      res.status(err.statusCode || 500).json({ error: err.message });
    }
  }
);

accountingReportRouter.put(
  "/accounting/cash-closing/:id",
  authenticateToken,
  express.json(),
  async (req, res) => {
    if (!isSuperAdminRoll(req.user?.roll)) {
      return res.status(403).json({ error: "Admin permission required" });
    }
    const ctx = buildUserContext(req);
    if (!ctx.companyId || ctx.companyId <= 0) return res.status(403).json({ error: "Valid tenant company context is required" });
    const id = parseInt(req.params.id, 10);
    if (!id || isNaN(id)) return res.status(400).json({ error: "Invalid id" });
    try {
      const data = await periodLockAndClosingService.updateCashClosing(
        ctx.companyId,
        id,
        { physicalCount: req.body?.physical_count, notes: req.body?.notes || null },
        req.user?.user_id || null
      );
      res.json({ status: true, Data: data });
    } catch (err) {
      res.status(err.statusCode || 500).json({ error: err.message });
    }
  }
);

// 4.4 Credit Limit Settings
accountingReportRouter.get(
  "/accounting/credit-limit-settings",
  authenticateToken,
  requireAccountingPerm("reports", "view"),
  async (req, res) => {
    const ctx = buildUserContext(req);
    if (!ctx.companyId || ctx.companyId <= 0) return res.status(403).json({ error: "Valid tenant company context is required" });
    try {
      res.json({ status: true, Data: await phaseNOReportsService.getCreditLimitSettings(ctx.companyId) });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  }
);

accountingReportRouter.post(
  "/accounting/credit-limit-settings",
  authenticateToken,
  express.json(),
  async (req, res) => {
    if (!isSuperAdminRoll(req.user?.roll)) return res.status(403).json({ error: "Admin permission required" });
    const ctx = buildUserContext(req);
    if (!ctx.companyId || ctx.companyId <= 0) return res.status(403).json({ error: "Valid tenant company context is required" });
    try {
      const data = await phaseNOReportsService.setCreditLimitSettings(ctx.companyId, req.body?.credit_limit_mode, req.user?.user_id || null);
      res.json({ status: true, Data: data });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  }
);

// 4.6 Party Profitability
accountingReportRouter.get("/accounting/reports/party-profitability", authenticateToken, requireAccountingPerm("reports", "view"), async (req, res) => {
  const ctx = buildUserContext(req);
  if (!ctx.companyId || ctx.companyId <= 0) return res.status(403).json({ error: "Valid tenant company context is required" });
  const fyId = parseInt(req.query.fy_id || req.query.year_id || ctx.yearId, 10) || 0;
  try {
    const data = await phaseNOReportsService.getPartyProfitability(ctx.companyId, fyId, parseDateParam(req.query.from), parseDateParam(req.query.to));
    res.json({ status: true, Data: data });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

accountingReportRouter.get("/accounting/reports/party-profitability/excel", authenticateToken, requireAccountingPerm("reports", "view"), async (req, res) => {
  const ctx = buildUserContext(req);
  if (!ctx.companyId || ctx.companyId <= 0) return res.status(403).json({ error: "Valid tenant company context is required" });
  const fyId = parseInt(req.query.fy_id || req.query.year_id || ctx.yearId, 10) || 0;
  try {
    const data = await phaseNOReportsService.getPartyProfitability(ctx.companyId, fyId, parseDateParam(req.query.from), parseDateParam(req.query.to));
    sendExcelBuffer(res, "Party_Profitability.xlsx", "Party Profitability", data.parties.map((p) => ({
      Party: p.ledger_name, Group: p.group_name, Sales: p.sales, Purchase: p.purchase, Net: p.net,
    })));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

accountingReportRouter.get("/accounting/reports/party-profitability/pdf", authenticateToken, requireAccountingPerm("reports", "view"), async (req, res) => {
  const ctx = buildUserContext(req);
  if (!ctx.companyId || ctx.companyId <= 0) return res.status(403).json({ error: "Valid tenant company context is required" });
  const fyId = parseInt(req.query.fy_id || req.query.year_id || ctx.yearId, 10) || 0;
  try {
    const data = await phaseNOReportsService.getPartyProfitability(ctx.companyId, fyId, parseDateParam(req.query.from), parseDateParam(req.query.to));
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", "attachment; filename=Party_Profitability.pdf");
    const doc = new PDFDocument({ margin: 36, size: "A4" });
    doc.pipe(res);
    doc.fontSize(14).text("Party Profitability", { align: "center" });
    doc.fontSize(9).text(`Sales: ${Number(data.totals.total_sales).toFixed(2)} | Purchase: ${Number(data.totals.total_purchase).toFixed(2)} | Net: ${Number(data.totals.total_net).toFixed(2)}`, { align: "center" });
    doc.moveDown(0.8);
    for (const p of data.parties) {
      if (doc.y > 760) doc.addPage();
      const y = doc.y;
      doc.font("Helvetica").fontSize(8);
      doc.text(p.ledger_name, 36, y, { width: 200, ellipsis: true });
      doc.text(Number(p.sales).toFixed(2), 250, y, { width: 95, align: "right" });
      doc.text(Number(p.purchase).toFixed(2), 350, y, { width: 95, align: "right" });
      doc.text(Number(p.net).toFixed(2), 450, y, { width: 100, align: "right" });
      doc.moveDown(0.45);
    }
    doc.end();
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// 4.7 Overdue Interest
accountingReportRouter.get("/accounting/reports/overdue-interest", authenticateToken, requireAccountingPerm("reports", "view"), async (req, res) => {
  const ctx = buildUserContext(req);
  if (!ctx.companyId || ctx.companyId <= 0) return res.status(403).json({ error: "Valid tenant company context is required" });
  const fyId = parseInt(req.query.fy_id || req.query.year_id || ctx.yearId, 10) || 0;
  const asOn = parseDateParam(req.query.as_on) || new Date().toISOString().slice(0, 10);
  const rate = Number(req.query.rate ?? 12);
  const creditDays = req.query.credit_days != null ? parseInt(req.query.credit_days, 10) : null;
  try {
    const data = await phaseNOReportsService.getOverdueInterestReport(ctx.companyId, asOn, fyId, rate, creditDays);
    res.json({ status: true, Data: data });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

accountingReportRouter.get("/accounting/reports/overdue-interest/excel", authenticateToken, requireAccountingPerm("reports", "view"), async (req, res) => {
  const ctx = buildUserContext(req);
  if (!ctx.companyId || ctx.companyId <= 0) return res.status(403).json({ error: "Valid tenant company context is required" });
  const fyId = parseInt(req.query.fy_id || req.query.year_id || ctx.yearId, 10) || 0;
  const asOn = parseDateParam(req.query.as_on) || new Date().toISOString().slice(0, 10);
  const rate = Number(req.query.rate ?? 12);
  const creditDays = req.query.credit_days != null ? parseInt(req.query.credit_days, 10) : null;
  try {
    const data = await phaseNOReportsService.getOverdueInterestReport(ctx.companyId, asOn, fyId, rate, creditDays);
    sendExcelBuffer(res, "Overdue_Interest.xlsx", "Overdue Interest", data.items.map((x) => ({
      Party: x.ledger_name, Bill: x.voucher_no, "Due Date": x.due_date, "Overdue Days": x.overdue_days,
      Outstanding: x.outstanding_amount, "Rate %": x.rate_percent, Interest: x.interest_amount,
    })));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

accountingReportRouter.get("/accounting/reports/overdue-interest/pdf", authenticateToken, requireAccountingPerm("reports", "view"), async (req, res) => {
  const ctx = buildUserContext(req);
  if (!ctx.companyId || ctx.companyId <= 0) return res.status(403).json({ error: "Valid tenant company context is required" });
  const fyId = parseInt(req.query.fy_id || req.query.year_id || ctx.yearId, 10) || 0;
  const asOn = parseDateParam(req.query.as_on) || new Date().toISOString().slice(0, 10);
  const rate = Number(req.query.rate ?? 12);
  const creditDays = req.query.credit_days != null ? parseInt(req.query.credit_days, 10) : null;
  try {
    const data = await phaseNOReportsService.getOverdueInterestReport(ctx.companyId, asOn, fyId, rate, creditDays);
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", "attachment; filename=Overdue_Interest.pdf");
    const doc = new PDFDocument({ margin: 36, size: "A4" });
    doc.pipe(res);
    doc.fontSize(14).text("Overdue Interest Report", { align: "center" });
    doc.fontSize(9).text(`As On: ${data.as_on} | Rate: ${data.rate_percent}% p.a. | Total Interest: ${Number(data.totals.total_interest).toFixed(2)}`, { align: "center" });
    doc.moveDown(0.8);
    for (const x of data.items) {
      if (doc.y > 760) doc.addPage();
      const y = doc.y;
      doc.font("Helvetica").fontSize(8);
      doc.text(x.ledger_name, 36, y, { width: 140, ellipsis: true });
      doc.text(x.voucher_no, 180, y, { width: 85 });
      doc.text(x.due_date, 270, y, { width: 65 });
      doc.text(String(x.overdue_days), 340, y, { width: 45, align: "right" });
      doc.text(Number(x.outstanding_amount).toFixed(2), 390, y, { width: 78, align: "right" });
      doc.text(Number(x.interest_amount).toFixed(2), 472, y, { width: 78, align: "right" });
      doc.moveDown(0.45);
    }
    doc.end();
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// 7.5 Cash Flow
accountingReportRouter.get("/accounting/reports/cash-flow", authenticateToken, requireAccountingPerm("reports", "view"), async (req, res) => {
  const ctx = buildUserContext(req);
  if (!ctx.companyId || ctx.companyId <= 0) return res.status(403).json({ error: "Valid tenant company context is required" });
  const fyId = parseInt(req.query.fy_id || req.query.year_id || ctx.yearId, 10) || 0;
  try {
    const data = await phaseNOReportsService.getCashFlowReport(ctx.companyId, fyId, parseDateParam(req.query.from), parseDateParam(req.query.to));
    res.json({ status: true, Data: data });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

accountingReportRouter.get("/accounting/reports/cash-flow/excel", authenticateToken, requireAccountingPerm("reports", "view"), async (req, res) => {
  const ctx = buildUserContext(req);
  if (!ctx.companyId || ctx.companyId <= 0) return res.status(403).json({ error: "Valid tenant company context is required" });
  const fyId = parseInt(req.query.fy_id || req.query.year_id || ctx.yearId, 10) || 0;
  try {
    const data = await phaseNOReportsService.getCashFlowReport(ctx.companyId, fyId, parseDateParam(req.query.from), parseDateParam(req.query.to));
    sendExcelBuffer(res, "Cash_Flow.xlsx", "Cash Flow", data.groups.map((g) => ({
      "Voucher Type": g.voucher_type, Receipts: g.receipts, Payments: g.payments, Net: g.net,
    })));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

accountingReportRouter.get("/accounting/reports/cash-flow/pdf", authenticateToken, requireAccountingPerm("reports", "view"), async (req, res) => {
  const ctx = buildUserContext(req);
  if (!ctx.companyId || ctx.companyId <= 0) return res.status(403).json({ error: "Valid tenant company context is required" });
  const fyId = parseInt(req.query.fy_id || req.query.year_id || ctx.yearId, 10) || 0;
  try {
    const data = await phaseNOReportsService.getCashFlowReport(ctx.companyId, fyId, parseDateParam(req.query.from), parseDateParam(req.query.to));
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", "attachment; filename=Cash_Flow.pdf");
    const doc = new PDFDocument({ margin: 36, size: "A4" });
    doc.pipe(res);
    doc.fontSize(14).text("Cash Flow Summary", { align: "center" });
    doc.fontSize(9).text(`Receipts: ${Number(data.totals.total_receipts).toFixed(2)} | Payments: ${Number(data.totals.total_payments).toFixed(2)} | Net: ${Number(data.totals.net_cash_flow).toFixed(2)}`, { align: "center" });
    doc.moveDown(0.8);
    for (const g of data.groups) {
      if (doc.y > 760) doc.addPage();
      const y = doc.y;
      doc.font("Helvetica").fontSize(8);
      doc.text(g.voucher_type, 36, y, { width: 180 });
      doc.text(Number(g.receipts).toFixed(2), 230, y, { width: 100, align: "right" });
      doc.text(Number(g.payments).toFixed(2), 340, y, { width: 100, align: "right" });
      doc.text(Number(g.net).toFixed(2), 450, y, { width: 100, align: "right" });
      doc.moveDown(0.45);
    }
    doc.end();
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// 7.6 Sales / Purchase / Outstanding Register
accountingReportRouter.get("/accounting/reports/register", authenticateToken, requireAccountingPerm("reports", "view"), async (req, res) => {
  const ctx = buildUserContext(req);
  if (!ctx.companyId || ctx.companyId <= 0) return res.status(403).json({ error: "Valid tenant company context is required" });
  const fyId = parseInt(req.query.fy_id || req.query.year_id || ctx.yearId, 10) || 0;
  const ledgerId = parseInt(req.query.ledger_id, 10) || null;
  try {
    const data = await phaseNOReportsService.getRegisterReport(ctx.companyId, req.query.mode || "sales", fyId, parseDateParam(req.query.from), parseDateParam(req.query.to), ledgerId);
    res.json({ status: true, Data: data });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

accountingReportRouter.get("/accounting/reports/register/excel", authenticateToken, requireAccountingPerm("reports", "view"), async (req, res) => {
  const ctx = buildUserContext(req);
  if (!ctx.companyId || ctx.companyId <= 0) return res.status(403).json({ error: "Valid tenant company context is required" });
  const fyId = parseInt(req.query.fy_id || req.query.year_id || ctx.yearId, 10) || 0;
  const ledgerId = parseInt(req.query.ledger_id, 10) || null;
  try {
    const data = await phaseNOReportsService.getRegisterReport(ctx.companyId, req.query.mode || "sales", fyId, parseDateParam(req.query.from), parseDateParam(req.query.to), ledgerId);
    sendExcelBuffer(res, `Register_${data.mode}.xlsx`, "Register", data.items);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

accountingReportRouter.get("/accounting/reports/register/pdf", authenticateToken, requireAccountingPerm("reports", "view"), async (req, res) => {
  const ctx = buildUserContext(req);
  if (!ctx.companyId || ctx.companyId <= 0) return res.status(403).json({ error: "Valid tenant company context is required" });
  const fyId = parseInt(req.query.fy_id || req.query.year_id || ctx.yearId, 10) || 0;
  const ledgerId = parseInt(req.query.ledger_id, 10) || null;
  try {
    const data = await phaseNOReportsService.getRegisterReport(ctx.companyId, req.query.mode || "sales", fyId, parseDateParam(req.query.from), parseDateParam(req.query.to), ledgerId);
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", `attachment; filename=Register_${data.mode}.pdf`);
    const doc = new PDFDocument({ margin: 36, size: "A4" });
    doc.pipe(res);
    doc.fontSize(14).text(`${data.mode.toUpperCase()} Register`, { align: "center" });
    doc.moveDown(0.8);
    for (const x of data.items) {
      if (doc.y > 760) doc.addPage();
      const y = doc.y;
      doc.font("Helvetica").fontSize(8);
      doc.text(x.date, 36, y, { width: 65 });
      doc.text(x.voucher_no, 105, y, { width: 90 });
      doc.text(x.ledger_name, 200, y, { width: 170, ellipsis: true });
      doc.text(Number(x.amount).toFixed(2), 380, y, { width: 85, align: "right" });
      if (x.outstanding_amount != null) doc.text(Number(x.outstanding_amount).toFixed(2), 470, y, { width: 80, align: "right" });
      doc.moveDown(0.45);
    }
    doc.end();
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Phase K: Currency Master, Rates & Revaluation
accountingReportRouter.get("/accounting/currency", authenticateToken, requireAccountingPerm("reports", "view"), async (req, res) => {
  const ctx = buildUserContext(req);
  if (!ctx.companyId || ctx.companyId <= 0) return res.status(403).json({ error: "Valid tenant company context is required" });
  try {
    res.json({ status: true, Data: await currencyService.listCurrencies(ctx.companyId) });
  } catch (err) {
    res.status(err.statusCode || 500).json({ error: err.message });
  }
});

accountingReportRouter.post("/accounting/currency", authenticateToken, express.json(), async (req, res) => {
  if (!isSuperAdminRoll(req.user?.roll)) return res.status(403).json({ error: "Admin permission required" });
  const ctx = buildUserContext(req);
  if (!ctx.companyId || ctx.companyId <= 0) return res.status(403).json({ error: "Valid tenant company context is required" });
  try {
    const data = await currencyService.saveCurrency(ctx.companyId, req.body || {});
    res.json({ status: true, Data: data });
  } catch (err) {
    res.status(err.statusCode || 500).json({ error: err.message });
  }
});

accountingReportRouter.delete("/accounting/currency/:id", authenticateToken, async (req, res) => {
  if (!isSuperAdminRoll(req.user?.roll)) return res.status(403).json({ error: "Admin permission required" });
  const ctx = buildUserContext(req);
  if (!ctx.companyId || ctx.companyId <= 0) return res.status(403).json({ error: "Valid tenant company context is required" });
  try {
    const data = await currencyService.deleteCurrency(ctx.companyId, req.params.id);
    res.json({ status: true, Data: data });
  } catch (err) {
    res.status(err.statusCode || 500).json({ error: err.message });
  }
});

accountingReportRouter.get("/accounting/currency/rates", authenticateToken, requireAccountingPerm("reports", "view"), async (req, res) => {
  const ctx = buildUserContext(req);
  if (!ctx.companyId || ctx.companyId <= 0) return res.status(403).json({ error: "Valid tenant company context is required" });
  try {
    res.json({ status: true, Data: await currencyService.listRates(ctx.companyId, req.query.code || null) });
  } catch (err) {
    res.status(err.statusCode || 500).json({ error: err.message });
  }
});

accountingReportRouter.post("/accounting/currency/rates", authenticateToken, requireAccountingPerm("vouchers", "write"), express.json(), async (req, res) => {
  const ctx = buildUserContext(req);
  if (!ctx.companyId || ctx.companyId <= 0) return res.status(403).json({ error: "Valid tenant company context is required" });
  try {
    const data = await currencyService.saveRate(ctx.companyId, req.body || {}, req.user?.user_id || null);
    res.json({ status: true, Data: data });
  } catch (err) {
    res.status(err.statusCode || 500).json({ error: err.message });
  }
});

accountingReportRouter.get("/accounting/currency/rate-lookup", authenticateToken, requireAccountingPerm("vouchers", "view"), async (req, res) => {
  const ctx = buildUserContext(req);
  if (!ctx.companyId || ctx.companyId <= 0) return res.status(403).json({ error: "Valid tenant company context is required" });
  try {
    const data = await currencyService.lookupRate(ctx.companyId, req.query.code, parseDateParam(req.query.date));
    res.json({ status: true, Data: data });
  } catch (err) {
    res.status(err.statusCode || 500).json({ error: err.message });
  }
});

accountingReportRouter.get("/accounting/currency/revaluation-preview", authenticateToken, requireAccountingPerm("reports", "view"), async (req, res) => {
  const ctx = buildUserContext(req);
  if (!ctx.companyId || ctx.companyId <= 0) return res.status(403).json({ error: "Valid tenant company context is required" });
  const fyId = parseInt(req.query.fy_id || req.query.year_id || ctx.yearId, 10) || 0;
  try {
    const data = await currencyService.getRevaluationPreview(ctx.companyId, {
      asOn: parseDateParam(req.query.as_on),
      currency: req.query.currency,
      rate: req.query.rate,
      fyId,
    });
    res.json({ status: true, Data: data });
  } catch (err) {
    res.status(err.statusCode || 500).json({ error: err.message });
  }
});

accountingReportRouter.post("/accounting/currency/revaluation-post", authenticateToken, requireAccountingPerm("vouchers", "write"), express.json(), async (req, res) => {
  const ctx = buildUserContext(req);
  if (!ctx.companyId || ctx.companyId <= 0) return res.status(403).json({ error: "Valid tenant company context is required" });
  const fyId = parseInt(req.body?.fy_id || ctx.yearId, 10) || 0;
  try {
    const data = await currencyService.postRevaluation(
      ctx.companyId,
      { asOn: req.body?.as_on, currency: req.body?.currency, rate: req.body?.rate, fyId },
      req.user?.user_id || null
    );
    res.status(201).json({ status: true, ...data });
  } catch (err) {
    res.status(err.statusCode || 500).json({ error: err.message });
  }
});

// Phase M: 5.1 Broker Payable & 5.7 Certificate Cost
accountingReportRouter.get("/accounting/reports/broker-payable", authenticateToken, requireAccountingPerm("reports", "view"), async (req, res) => {
  const ctx = buildUserContext(req);
  if (!ctx.companyId || ctx.companyId <= 0) return res.status(403).json({ error: "Valid tenant company context is required" });
  const fyId = parseInt(req.query.fy_id || req.query.year_id || ctx.yearId, 10) || 0;
  try {
    res.json({ status: true, Data: await phaseMReportsService.getBrokerPayableReport(ctx.companyId, fyId, parseDateParam(req.query.from), parseDateParam(req.query.to)) });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

accountingReportRouter.get("/accounting/reports/broker-payable/excel", authenticateToken, requireAccountingPerm("reports", "view"), async (req, res) => {
  const ctx = buildUserContext(req);
  if (!ctx.companyId || ctx.companyId <= 0) return res.status(403).json({ error: "Valid tenant company context is required" });
  const fyId = parseInt(req.query.fy_id || req.query.year_id || ctx.yearId, 10) || 0;
  try {
    const data = await phaseMReportsService.getBrokerPayableReport(ctx.companyId, fyId, parseDateParam(req.query.from), parseDateParam(req.query.to));
    sendExcelBuffer(res, "Broker_Payable.xlsx", "Broker Payable", data.brokers.map((b) => ({
      Broker: b.ledger_name, "Brokerage Booked": b.brokerage_booked, Paid: b.paid_amount, Payable: `${b.closing_payable} ${b.closing_side}`,
    })));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

accountingReportRouter.get("/accounting/reports/broker-payable/pdf", authenticateToken, requireAccountingPerm("reports", "view"), async (req, res) => {
  const ctx = buildUserContext(req);
  if (!ctx.companyId || ctx.companyId <= 0) return res.status(403).json({ error: "Valid tenant company context is required" });
  const fyId = parseInt(req.query.fy_id || req.query.year_id || ctx.yearId, 10) || 0;
  try {
    const data = await phaseMReportsService.getBrokerPayableReport(ctx.companyId, fyId, parseDateParam(req.query.from), parseDateParam(req.query.to));
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", "attachment; filename=Broker_Payable.pdf");
    const doc = new PDFDocument({ margin: 36, size: "A4" });
    doc.pipe(res);
    doc.fontSize(14).text("Broker Payable Report", { align: "center" });
    doc.fontSize(9).text(`Total Booked: ${Number(data.totals.total_booked).toFixed(2)} | Total Paid: ${Number(data.totals.total_paid).toFixed(2)} | Payable: ${Number(data.totals.total_payable).toFixed(2)}`, { align: "center" });
    doc.moveDown(0.8);
    for (const b of data.brokers) {
      if (doc.y > 760) doc.addPage();
      const y = doc.y;
      doc.font("Helvetica").fontSize(8);
      doc.text(b.ledger_name, 36, y, { width: 200, ellipsis: true });
      doc.text(Number(b.brokerage_booked).toFixed(2), 250, y, { width: 95, align: "right" });
      doc.text(Number(b.paid_amount).toFixed(2), 350, y, { width: 95, align: "right" });
      doc.text(`${Number(b.closing_payable).toFixed(2)} ${b.closing_side}`, 450, y, { width: 100, align: "right" });
      doc.moveDown(0.45);
    }
    doc.end();
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

accountingReportRouter.get("/accounting/reports/certificate-cost", authenticateToken, requireAccountingPerm("reports", "view"), async (req, res) => {
  const ctx = buildUserContext(req);
  if (!ctx.companyId || ctx.companyId <= 0) return res.status(403).json({ error: "Valid tenant company context is required" });
  const fyId = parseInt(req.query.fy_id || req.query.year_id || ctx.yearId, 10) || 0;
  try {
    res.json({ status: true, Data: await phaseMReportsService.getCertificateCostReport(ctx.companyId, fyId, parseDateParam(req.query.from), parseDateParam(req.query.to), req.query.packet_ref || null) });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

accountingReportRouter.get("/accounting/reports/certificate-cost/excel", authenticateToken, requireAccountingPerm("reports", "view"), async (req, res) => {
  const ctx = buildUserContext(req);
  if (!ctx.companyId || ctx.companyId <= 0) return res.status(403).json({ error: "Valid tenant company context is required" });
  const fyId = parseInt(req.query.fy_id || req.query.year_id || ctx.yearId, 10) || 0;
  try {
    const data = await phaseMReportsService.getCertificateCostReport(ctx.companyId, fyId, parseDateParam(req.query.from), parseDateParam(req.query.to), req.query.packet_ref || null);
    sendExcelBuffer(res, "Certificate_Cost.xlsx", "Certificate Cost", data.packets);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

accountingReportRouter.get("/accounting/reports/certificate-cost/pdf", authenticateToken, requireAccountingPerm("reports", "view"), async (req, res) => {
  const ctx = buildUserContext(req);
  if (!ctx.companyId || ctx.companyId <= 0) return res.status(403).json({ error: "Valid tenant company context is required" });
  const fyId = parseInt(req.query.fy_id || req.query.year_id || ctx.yearId, 10) || 0;
  try {
    const data = await phaseMReportsService.getCertificateCostReport(ctx.companyId, fyId, parseDateParam(req.query.from), parseDateParam(req.query.to), req.query.packet_ref || null);
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", "attachment; filename=Certificate_Cost.pdf");
    const doc = new PDFDocument({ margin: 36, size: "A4" });
    doc.pipe(res);
    doc.fontSize(14).text("Certificate Cost per Packet", { align: "center" });
    doc.fontSize(9).text(`Packets: ${data.totals.total_packets} | Total Cost: ${Number(data.totals.total_cost).toFixed(2)}`, { align: "center" });
    doc.moveDown(0.8);
    for (const p of data.packets) {
      if (doc.y > 760) doc.addPage();
      const y = doc.y;
      doc.font("Helvetica").fontSize(8);
      doc.text(p.packet_ref, 36, y, { width: 150 });
      doc.text(p.cert_no || "-", 190, y, { width: 140 });
      doc.text(String(p.entry_count), 340, y, { width: 50, align: "right" });
      doc.text(Number(p.total_cost).toFixed(2), 410, y, { width: 130, align: "right" });
      doc.moveDown(0.45);
    }
    doc.end();
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// 5.5 Lab-Grown vs Natural Report
accountingReportRouter.get("/accounting/reports/lab-vs-natural", authenticateToken, requireAccountingPerm("reports", "view"), async (req, res) => {
  const ctx = buildUserContext(req);
  if (!ctx.companyId || ctx.companyId <= 0) return res.status(403).json({ error: "Valid tenant company context is required" });
  try {
    const data = await phaseMReportsService.getLabVsNaturalReport(ctx.companyId, {
      fromDate: parseDateParam(req.query.from),
      toDate: parseDateParam(req.query.to),
      partyId: req.query.party_id || null,
    });
    res.json({ status: true, Data: data });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

accountingReportRouter.get("/accounting/reports/lab-vs-natural/excel", authenticateToken, requireAccountingPerm("reports", "view"), async (req, res) => {
  const ctx = buildUserContext(req);
  if (!ctx.companyId || ctx.companyId <= 0) return res.status(403).json({ error: "Valid tenant company context is required" });
  try {
    const data = await phaseMReportsService.getLabVsNaturalReport(ctx.companyId, {
      fromDate: parseDateParam(req.query.from),
      toDate: parseDateParam(req.query.to),
      partyId: req.query.party_id || null,
    });
    sendExcelBuffer(res, "Lab_vs_Natural.xlsx", "Lab vs Natural", data.rows);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

accountingReportRouter.get("/accounting/reports/lab-vs-natural/pdf", authenticateToken, requireAccountingPerm("reports", "view"), async (req, res) => {
  const ctx = buildUserContext(req);
  if (!ctx.companyId || ctx.companyId <= 0) return res.status(403).json({ error: "Valid tenant company context is required" });
  try {
    const data = await phaseMReportsService.getLabVsNaturalReport(ctx.companyId, {
      fromDate: parseDateParam(req.query.from),
      toDate: parseDateParam(req.query.to),
      partyId: req.query.party_id || null,
    });
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", "attachment; filename=Lab_vs_Natural.pdf");
    const doc = new PDFDocument({ margin: 36, size: "A4" });
    doc.pipe(res);
    doc.fontSize(14).text("Lab-Grown vs Natural Report", { align: "center" });
    doc.fontSize(9).text(
      `Total Sales: ${Number(data.totals.total_sales).toFixed(2)} | Total Purchases: ${Number(data.totals.total_purchases).toFixed(2)} | Stock Value: ${Number(data.totals.total_stock_value).toFixed(2)}`,
      { align: "center" }
    );
    doc.moveDown(0.8);
    for (const r of data.rows) {
      if (doc.y > 760) doc.addPage();
      const y = doc.y;
      doc.font("Helvetica").fontSize(8.5);
      doc.text(r.label, 36, y, { width: 100 });
      doc.text(Number(r.sales_amount).toFixed(2), 140, y, { width: 110, align: "right" });
      doc.text(Number(r.purchase_amount).toFixed(2), 260, y, { width: 110, align: "right" });
      doc.text(Number(r.stock_value).toFixed(2), 380, y, { width: 140, align: "right" });
      doc.moveDown(0.5);
    }
    doc.end();
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Phase P+Q: 6.3 Cheque/PDC, 6.2 Bank Reconciliation, 2.7 Approval Settings, 10.5 Backups
accountingReportRouter.get("/accounting/cheques", authenticateToken, requireAccountingPerm("reports", "view"), async (req, res) => {
  const ctx = buildUserContext(req);
  if (!ctx.companyId || ctx.companyId <= 0) return res.status(403).json({ error: "Valid tenant company context is required" });
  try {
    const data = await chequeService.listCheques(ctx.companyId, {
      status: req.query.status || null,
      type: req.query.type || null,
      pdcOnly: req.query.pdc_only === "1" || req.query.pdc_only === "true",
      asOn: parseDateParam(req.query.as_on),
    });
    res.json({ status: true, Data: data });
  } catch (err) {
    res.status(err.statusCode || 500).json({ error: err.message });
  }
});

accountingReportRouter.post("/accounting/cheques", authenticateToken, requireAccountingPerm("vouchers", "write"), express.json(), async (req, res) => {
  const ctx = buildUserContext(req);
  if (!ctx.companyId || ctx.companyId <= 0) return res.status(403).json({ error: "Valid tenant company context is required" });
  try {
    res.status(201).json({ status: true, Data: await chequeService.createCheque(ctx.companyId, req.body || {}, req.user?.user_id || null) });
  } catch (err) {
    res.status(err.statusCode || 500).json({ error: err.message });
  }
});

accountingReportRouter.post("/accounting/cheques/:id/clear", authenticateToken, requireAccountingPerm("vouchers", "write"), express.json(), async (req, res) => {
  const ctx = buildUserContext(req);
  if (!ctx.companyId || ctx.companyId <= 0) return res.status(403).json({ error: "Valid tenant company context is required" });
  const fyId = parseInt(req.body?.fy_id || ctx.yearId, 10) || 0;
  try {
    res.json({ status: true, Data: await chequeService.clearCheque(ctx.companyId, req.params.id, { clear_date: parseDateParam(req.body?.clear_date), fy_id: fyId }, req.user?.user_id || null) });
  } catch (err) {
    res.status(err.statusCode || 500).json({ error: err.message });
  }
});

accountingReportRouter.post("/accounting/cheques/:id/bounce", authenticateToken, requireAccountingPerm("vouchers", "write"), express.json(), async (req, res) => {
  const ctx = buildUserContext(req);
  if (!ctx.companyId || ctx.companyId <= 0) return res.status(403).json({ error: "Valid tenant company context is required" });
  try {
    res.json({ status: true, Data: await chequeService.bounceCheque(ctx.companyId, req.params.id, { reason: req.body?.reason || null }, req.user?.user_id || null) });
  } catch (err) {
    res.status(err.statusCode || 500).json({ error: err.message });
  }
});

accountingReportRouter.post("/accounting/cheques/:id/cancel", authenticateToken, requireAccountingPerm("vouchers", "write"), async (req, res) => {
  const ctx = buildUserContext(req);
  if (!ctx.companyId || ctx.companyId <= 0) return res.status(403).json({ error: "Valid tenant company context is required" });
  try {
    res.json({ status: true, Data: await chequeService.cancelCheque(ctx.companyId, req.params.id) });
  } catch (err) {
    res.status(err.statusCode || 500).json({ error: err.message });
  }
});

accountingReportRouter.get("/accounting/bank-recon", authenticateToken, requireAccountingPerm("reports", "view"), async (req, res) => {
  const ctx = buildUserContext(req);
  if (!ctx.companyId || ctx.companyId <= 0) return res.status(403).json({ error: "Valid tenant company context is required" });
  const fyId = parseInt(req.query.fy_id || req.query.year_id || ctx.yearId, 10) || 0;
  try {
    const data = await bankReconService.getReconReport(ctx.companyId, {
      bankLedgerId: req.query.bank_ledger_id,
      asOn: parseDateParam(req.query.as_on),
      fyId,
      statementBalance: req.query.statement_balance != null ? Number(req.query.statement_balance) : null,
    });
    res.json({ status: true, Data: data });
  } catch (err) {
    res.status(err.statusCode || 500).json({ error: err.message });
  }
});

accountingReportRouter.post("/accounting/bank-recon/auto-match", authenticateToken, requireAccountingPerm("vouchers", "write"), express.json(), async (req, res) => {
  const ctx = buildUserContext(req);
  if (!ctx.companyId || ctx.companyId <= 0) return res.status(403).json({ error: "Valid tenant company context is required" });
  const fyId = parseInt(req.body?.fy_id || ctx.yearId, 10) || 0;
  try {
    const data = await bankReconService.autoMatchCsv(ctx.companyId, {
      bankLedgerId: req.body?.bank_ledger_id,
      rows: Array.isArray(req.body?.rows) ? req.body.rows : [],
      dateWindowDays: req.body?.date_window_days || 3,
      fyId,
    }, req.user?.user_id || null);
    res.json({ status: true, Data: data });
  } catch (err) {
    res.status(err.statusCode || 500).json({ error: err.message });
  }
});

accountingReportRouter.post("/accounting/bank-recon/match", authenticateToken, requireAccountingPerm("vouchers", "write"), express.json(), async (req, res) => {
  const ctx = buildUserContext(req);
  if (!ctx.companyId || ctx.companyId <= 0) return res.status(403).json({ error: "Valid tenant company context is required" });
  try {
    const data = await bankReconService.manualMatch(ctx.companyId, {
      bankLedgerId: req.body?.bank_ledger_id,
      voucherEntryId: req.body?.voucher_entry_id,
      statementDate: parseDateParam(req.body?.statement_date),
      statementRef: req.body?.statement_ref || null,
    }, req.user?.user_id || null);
    res.json({ status: true, Data: data });
  } catch (err) {
    res.status(err.statusCode || 500).json({ error: err.message });
  }
});

accountingReportRouter.post("/accounting/bank-recon/unmatch", authenticateToken, requireAccountingPerm("vouchers", "write"), express.json(), async (req, res) => {
  const ctx = buildUserContext(req);
  if (!ctx.companyId || ctx.companyId <= 0) return res.status(403).json({ error: "Valid tenant company context is required" });
  try {
    res.json({ status: true, Data: await bankReconService.unmatch(ctx.companyId, req.body?.voucher_entry_id) });
  } catch (err) {
    res.status(err.statusCode || 500).json({ error: err.message });
  }
});

accountingReportRouter.get("/accounting/approval-settings", authenticateToken, requireAccountingPerm("reports", "view"), (req, res) => {
  const ctx = buildUserContext(req);
  if (!ctx.companyId || ctx.companyId <= 0) return res.status(403).json({ error: "Valid tenant company context is required" });
  connection.query(
    `SELECT approval_enabled, approval_threshold FROM acc_company_settings WHERE company_id = ? LIMIT 1`,
    [ctx.companyId],
    (err, rows) => {
      if (err) return res.status(500).json({ error: err.message });
      res.json({
        status: true,
        Data: {
          company_id: ctx.companyId,
          approval_enabled: Number(rows?.[0]?.approval_enabled || 0) === 1,
          approval_threshold: Number(rows?.[0]?.approval_threshold || 0),
        },
      });
    }
  );
});

accountingReportRouter.post("/accounting/approval-settings", authenticateToken, express.json(), (req, res) => {
  if (!isSuperAdminRoll(req.user?.roll)) return res.status(403).json({ error: "Admin permission required" });
  const ctx = buildUserContext(req);
  if (!ctx.companyId || ctx.companyId <= 0) return res.status(403).json({ error: "Valid tenant company context is required" });
  const enabled = req.body?.approval_enabled ? 1 : 0;
  const threshold = Math.max(0, Number(req.body?.approval_threshold || 0));
  connection.query(
    `INSERT INTO acc_company_settings (company_id, approval_enabled, approval_threshold, updated_by)
     VALUES (?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE approval_enabled = VALUES(approval_enabled), approval_threshold = VALUES(approval_threshold), updated_by = VALUES(updated_by)`,
    [ctx.companyId, enabled, threshold, req.user?.user_id || null],
    (err) => {
      if (err) return res.status(500).json({ error: err.message });
      res.json({ status: true, Data: { company_id: ctx.companyId, approval_enabled: Boolean(enabled), approval_threshold: threshold } });
    }
  );
});

accountingReportRouter.get("/accounting/backups", authenticateToken, (req, res) => {
  if (!isSuperAdminRoll(req.user?.roll)) return res.status(403).json({ error: "Admin permission required" });
  try {
    res.json({ status: true, Data: dbBackupService.listBackups() });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

accountingReportRouter.post("/accounting/backups/run", authenticateToken, async (req, res) => {
  if (!isSuperAdminRoll(req.user?.roll)) return res.status(403).json({ error: "Admin permission required" });
  try {
    res.json({ status: true, Data: await dbBackupService.runBackupNow() });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Phase J1: 3.9 Stock Valuation & 7.7 Stock-to-Ledger Reconciliation
accountingReportRouter.get("/accounting/reports/stock-valuation", authenticateToken, requireAccountingPerm("reports", "view"), async (req, res) => {
  const ctx = buildUserContext(req);
  if (!ctx.companyId || ctx.companyId <= 0) return res.status(403).json({ error: "Valid tenant company context is required" });
  try {
    res.json({ status: true, Data: await stockValuationService.getStockValuationReport(ctx.companyId, parseDateParam(req.query.as_on)) });
  } catch (err) {
    res.status(err.statusCode || 500).json({ error: err.message });
  }
});

accountingReportRouter.get("/accounting/reports/stock-valuation/excel", authenticateToken, requireAccountingPerm("reports", "view"), async (req, res) => {
  const ctx = buildUserContext(req);
  if (!ctx.companyId || ctx.companyId <= 0) return res.status(403).json({ error: "Valid tenant company context is required" });
  try {
    const data = await stockValuationService.getStockValuationReport(ctx.companyId, parseDateParam(req.query.as_on));
    sendExcelBuffer(res, "Stock_Valuation.xlsx", "Stock Valuation", data.items.map((i) => ({
      SKU: i.sku, Type: i.group_type, Date: i.stock_date, Pcs: i.onhand_pcs, Carats: i.onhand_carat, "Cost/Ct": i.unit_cost, Value: i.value,
    })));
  } catch (err) {
    res.status(err.statusCode || 500).json({ error: err.message });
  }
});

accountingReportRouter.get("/accounting/reports/stock-valuation/pdf", authenticateToken, requireAccountingPerm("reports", "view"), async (req, res) => {
  const ctx = buildUserContext(req);
  if (!ctx.companyId || ctx.companyId <= 0) return res.status(403).json({ error: "Valid tenant company context is required" });
  try {
    const data = await stockValuationService.getStockValuationReport(ctx.companyId, parseDateParam(req.query.as_on));
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", "attachment; filename=Stock_Valuation.pdf");
    const doc = new PDFDocument({ margin: 36, size: "A4" });
    doc.pipe(res);
    doc.fontSize(14).text("Stock-in-Hand Valuation Report", { align: "center" });
    doc.fontSize(9).text(`As On: ${data.as_on} | Packets: ${data.totals.total_packets} | Carats: ${data.totals.total_carat} | Value: ${Number(data.totals.total_value).toFixed(2)}`, { align: "center" });
    doc.moveDown(0.8);
    for (const i of data.items) {
      if (doc.y > 760) doc.addPage();
      const y = doc.y;
      doc.font("Helvetica").fontSize(8);
      doc.text(i.sku, 36, y, { width: 150, ellipsis: true });
      doc.text(i.group_type, 190, y, { width: 70 });
      doc.text(Number(i.onhand_carat).toFixed(3), 270, y, { width: 80, align: "right" });
      doc.text(Number(i.unit_cost).toFixed(2), 360, y, { width: 85, align: "right" });
      doc.text(Number(i.value).toFixed(2), 455, y, { width: 95, align: "right" });
      doc.moveDown(0.45);
    }
    doc.end();
  } catch (err) {
    res.status(err.statusCode || 500).json({ error: err.message });
  }
});

// Phase J2: 5.3 Carat-wise Stock Valuation Report
accountingReportRouter.get("/accounting/reports/stock-valuation/carat-wise", authenticateToken, requireAccountingPerm("reports", "view"), async (req, res) => {
  const ctx = buildUserContext(req);
  if (!ctx.companyId || ctx.companyId <= 0) return res.status(403).json({ error: "Valid tenant company context is required" });
  try {
    res.json({ status: true, Data: await stockValuationService.getCaratWiseValuationReport(ctx.companyId, parseDateParam(req.query.as_on)) });
  } catch (err) {
    res.status(err.statusCode || 500).json({ error: err.message });
  }
});

accountingReportRouter.get("/accounting/reports/stock-valuation/carat-wise/excel", authenticateToken, requireAccountingPerm("reports", "view"), async (req, res) => {
  const ctx = buildUserContext(req);
  if (!ctx.companyId || ctx.companyId <= 0) return res.status(403).json({ error: "Valid tenant company context is required" });
  try {
    const data = await stockValuationService.getCaratWiseValuationReport(ctx.companyId, parseDateParam(req.query.as_on));
    sendExcelBuffer(res, "Carat_Wise_Stock_Valuation.xlsx", "Carat Wise Valuation", data.ranges.map((r) => ({
      "Carat Range": r.carat_range, Packets: r.packet_count, Pcs: r.total_pcs, Carats: r.total_carat, "Avg Rate/Ct": r.avg_rate_per_carat, Value: r.total_value, "Missing Cost": r.zero_cost_count,
    })));
  } catch (err) {
    res.status(err.statusCode || 500).json({ error: err.message });
  }
});

accountingReportRouter.get("/accounting/reports/stock-valuation/carat-wise/pdf", authenticateToken, requireAccountingPerm("reports", "view"), async (req, res) => {
  const ctx = buildUserContext(req);
  if (!ctx.companyId || ctx.companyId <= 0) return res.status(403).json({ error: "Valid tenant company context is required" });
  try {
    const data = await stockValuationService.getCaratWiseValuationReport(ctx.companyId, parseDateParam(req.query.as_on));
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", "attachment; filename=Carat_Wise_Stock_Valuation.pdf");
    const doc = new PDFDocument({ margin: 36, size: "A4" });
    doc.pipe(res);
    doc.fontSize(14).text("Carat-Wise Stock Valuation Report", { align: "center" });
    doc.fontSize(9).text(`As On: ${data.as_on} | Packets: ${data.totals.total_packets} | Carats: ${data.totals.total_carat} | Avg Rate/Ct: ${Number(data.totals.avg_rate_per_carat).toFixed(2)} | Value: ${Number(data.totals.total_value).toFixed(2)}`, { align: "center" });
    doc.moveDown(0.8);
    for (const r of data.ranges) {
      if (doc.y > 760) doc.addPage();
      const y = doc.y;
      doc.font("Helvetica").fontSize(9);
      doc.text(r.carat_range, 36, y, { width: 120 });
      doc.text(String(r.packet_count), 160, y, { width: 60, align: "right" });
      doc.text(Number(r.total_carat).toFixed(3), 230, y, { width: 90, align: "right" });
      doc.text(Number(r.avg_rate_per_carat).toFixed(2), 330, y, { width: 95, align: "right" });
      doc.text(Number(r.total_value).toFixed(2), 435, y, { width: 115, align: "right" });
      doc.moveDown(0.5);
    }
    doc.end();
  } catch (err) {
    res.status(err.statusCode || 500).json({ error: err.message });
  }
});

accountingReportRouter.get("/accounting/reports/stock-reconciliation", authenticateToken, requireAccountingPerm("reports", "view"), async (req, res) => {
  const ctx = buildUserContext(req);
  if (!ctx.companyId || ctx.companyId <= 0) return res.status(403).json({ error: "Valid tenant company context is required" });
  const fyId = parseInt(req.query.fy_id || req.query.year_id || ctx.yearId, 10) || 0;
  try {
    res.json({ status: true, Data: await stockValuationService.getStockReconciliation(ctx.companyId, { asOnDate: parseDateParam(req.query.as_on), fyId }) });
  } catch (err) {
    res.status(err.statusCode || 500).json({ error: err.message });
  }
});

accountingReportRouter.get("/accounting/reports/stock-valuation-journal/preview", authenticateToken, requireAccountingPerm("reports", "view"), async (req, res) => {
  const ctx = buildUserContext(req);
  if (!ctx.companyId || ctx.companyId <= 0) return res.status(403).json({ error: "Valid tenant company context is required" });
  const fyId = parseInt(req.query.fy_id || req.query.year_id || ctx.yearId, 10) || 0;
  try {
    res.json({ status: true, Data: await stockValuationService.previewStockValuationJournal(ctx.companyId, { asOnDate: parseDateParam(req.query.as_on), fyId }) });
  } catch (err) {
    res.status(err.statusCode || 500).json({ error: err.message });
  }
});

accountingReportRouter.post("/accounting/reports/stock-valuation-journal/post", authenticateToken, requireAccountingPerm("vouchers", "write"), express.json(), async (req, res) => {
  const ctx = buildUserContext(req);
  if (!ctx.companyId || ctx.companyId <= 0) return res.status(403).json({ error: "Valid tenant company context is required" });
  const fyId = parseInt(req.body?.fy_id || ctx.yearId, 10) || 0;
  try {
    const resPost = await stockValuationService.postStockValuationJournal(
      ctx.companyId,
      { asOnDate: parseDateParam(req.body?.as_on), fyId, confirmCogsOverride: Boolean(req.body?.confirm_cogs_override) },
      req.user?.user_id || null
    );
    res.status(201).json({ status: true, ...resPost });
  } catch (err) {
    res.status(err.statusCode || 500).json({ error: err.message });
  }
});

// Phase L1: GST Master & HSN
accountingReportRouter.get("/accounting/gst/hsn", authenticateToken, requireAccountingPerm("reports", "view"), async (req, res) => {
  const ctx = buildUserContext(req);
  if (!ctx.companyId || ctx.companyId <= 0) return res.status(403).json({ error: "Valid tenant company context is required" });
  try {
    res.json({ status: true, Data: await gstService.listHsn(ctx.companyId) });
  } catch (err) {
    res.status(err.statusCode || 500).json({ error: err.message });
  }
});

accountingReportRouter.post("/accounting/gst/hsn", authenticateToken, requireAccountingPerm("ledgers", "write"), express.json(), async (req, res) => {
  const ctx = buildUserContext(req);
  if (!ctx.companyId || ctx.companyId <= 0) return res.status(403).json({ error: "Valid tenant company context is required" });
  try {
    res.json({ status: true, Data: await gstService.saveHsn(ctx.companyId, req.body || {}) });
  } catch (err) {
    res.status(err.statusCode || 500).json({ error: err.message });
  }
});

accountingReportRouter.delete("/accounting/gst/hsn/:id", authenticateToken, requireAccountingPerm("ledgers", "write"), async (req, res) => {
  const ctx = buildUserContext(req);
  if (!ctx.companyId || ctx.companyId <= 0) return res.status(403).json({ error: "Valid tenant company context is required" });
  try {
    res.json({ status: true, Data: await gstService.deleteHsn(ctx.companyId, req.params.id) });
  } catch (err) {
    res.status(err.statusCode || 500).json({ error: err.message });
  }
});

accountingReportRouter.get("/accounting/gst/company", authenticateToken, requireAccountingPerm("reports", "view"), async (req, res) => {
  const ctx = buildUserContext(req);
  if (!ctx.companyId || ctx.companyId <= 0) return res.status(403).json({ error: "Valid tenant company context is required" });
  try {
    res.json({ status: true, Data: await gstService.getCompanyGst(ctx.companyId) });
  } catch (err) {
    res.status(err.statusCode || 500).json({ error: err.message });
  }
});

accountingReportRouter.post("/accounting/gst/company", authenticateToken, express.json(), async (req, res) => {
  if (!isSuperAdminRoll(req.user?.roll)) return res.status(403).json({ error: "Admin permission required" });
  const ctx = buildUserContext(req);
  if (!ctx.companyId || ctx.companyId <= 0) return res.status(403).json({ error: "Valid tenant company context is required" });
  try {
    res.json({ status: true, Data: await gstService.saveCompanyGst(ctx.companyId, req.body || {}, req.user?.user_id || null) });
  } catch (err) {
    res.status(err.statusCode || 500).json({ error: err.message });
  }
});

accountingReportRouter.get("/accounting/gst/calculate", authenticateToken, requireAccountingPerm("vouchers", "view"), async (req, res) => {
  const ctx = buildUserContext(req);
  if (!ctx.companyId || ctx.companyId <= 0) return res.status(403).json({ error: "Valid tenant company context is required" });
  try {
    const comp = await gstService.getCompanyGst(ctx.companyId);
    let partyStateCode = req.query.party_state_code || null;
    if (!partyStateCode && req.query.party_ledger_id) {
      const rows = await new Promise((resolve, reject) =>
        connection.query(`SELECT state_code FROM acc_ledgers WHERE id = ? AND company_id = ? LIMIT 1`, [Number(req.query.party_ledger_id), ctx.companyId], (e, r) => (e ? reject(e) : resolve(r)))
      );
      partyStateCode = rows?.[0]?.state_code || null;
    }
    const calc = gstService.calculateGst({
      companyStateCode: comp.state_code,
      partyStateCode,
      taxableAmount: req.query.taxable_amount || 0,
      rate: req.query.rate || 0,
      roundOff: req.query.round_off === "1" || req.query.round_off === "true",
      isExport: req.query.is_export === "1" || req.query.is_export === "true",
      exportType: req.query.export_type || null,
    });
    res.json({ status: true, Data: calc });
  } catch (err) {
    res.status(err.statusCode || 500).json({ error: err.message });
  }
});

// Phase L2: GSTR-1 & GSTR-3B Reports
accountingReportRouter.get("/accounting/gst/gstr1", authenticateToken, requireAccountingPerm("reports", "view"), async (req, res) => {
  const ctx = buildUserContext(req);
  if (!ctx.companyId || ctx.companyId <= 0) return res.status(403).json({ error: "Valid tenant company context is required" });
  const fyId = parseInt(req.query.fy_id || req.query.year_id || ctx.yearId, 10) || 0;
  try {
    res.json({ status: true, Data: await gstService.getGstr1Report(ctx.companyId, fyId, parseDateParam(req.query.from), parseDateParam(req.query.to)) });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

accountingReportRouter.get("/accounting/gst/gstr1/excel", authenticateToken, requireAccountingPerm("reports", "view"), async (req, res) => {
  const ctx = buildUserContext(req);
  if (!ctx.companyId || ctx.companyId <= 0) return res.status(403).json({ error: "Valid tenant company context is required" });
  const fyId = parseInt(req.query.fy_id || req.query.year_id || ctx.yearId, 10) || 0;
  try {
    const d = await gstService.getGstr1Report(ctx.companyId, fyId, parseDateParam(req.query.from), parseDateParam(req.query.to));
    const rows = [
      ...d.b2b.map((x) => ({ Section: "B2B", ...x })),
      ...d.b2c.map((x) => ({ Section: "B2C", ...x })),
      ...d.exports.map((x) => ({ Section: "EXPORT", ...x })),
      ...d.cdn.map((x) => ({ Section: "CDN", ...x })),
    ];
    sendExcelBuffer(res, "GSTR1_Report.xlsx", "GSTR-1", rows);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

accountingReportRouter.get("/accounting/gst/gstr1/pdf", authenticateToken, requireAccountingPerm("reports", "view"), async (req, res) => {
  const ctx = buildUserContext(req);
  if (!ctx.companyId || ctx.companyId <= 0) return res.status(403).json({ error: "Valid tenant company context is required" });
  const fyId = parseInt(req.query.fy_id || req.query.year_id || ctx.yearId, 10) || 0;
  try {
    const d = await gstService.getGstr1Report(ctx.companyId, fyId, parseDateParam(req.query.from), parseDateParam(req.query.to));
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", "attachment; filename=GSTR1_Report.pdf");
    const doc = new PDFDocument({ margin: 36, size: "A4" });
    doc.pipe(res);
    doc.fontSize(14).text("GSTR-1 Summary", { align: "center" });
    doc.fontSize(9).text(`Taxable: ${Number(d.totals.total_taxable).toFixed(2)} | Zero-Rated: ${Number(d.totals.zero_rated_total).toFixed(2)} | Tax: ${Number(d.totals.total_tax).toFixed(2)}`, { align: "center" });
    doc.moveDown(0.8);
    for (const h of d.hsn_summary) {
      if (doc.y > 760) doc.addPage();
      const y = doc.y;
      doc.font("Helvetica").fontSize(8);
      doc.text(`HSN ${h.hsn_code}`, 36, y, { width: 120 });
      doc.text(Number(h.taxable_amount).toFixed(2), 160, y, { width: 90, align: "right" });
      doc.text(Number(h.cgst_amount).toFixed(2), 260, y, { width: 85, align: "right" });
      doc.text(Number(h.sgst_amount).toFixed(2), 355, y, { width: 85, align: "right" });
      doc.text(Number(h.igst_amount).toFixed(2), 450, y, { width: 90, align: "right" });
      doc.moveDown(0.45);
    }
    doc.end();
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

accountingReportRouter.get("/accounting/gst/gstr3b", authenticateToken, requireAccountingPerm("reports", "view"), async (req, res) => {
  const ctx = buildUserContext(req);
  if (!ctx.companyId || ctx.companyId <= 0) return res.status(403).json({ error: "Valid tenant company context is required" });
  const fyId = parseInt(req.query.fy_id || req.query.year_id || ctx.yearId, 10) || 0;
  try {
    res.json({ status: true, Data: await gstService.getGstr3bReport(ctx.companyId, fyId, parseDateParam(req.query.from), parseDateParam(req.query.to)) });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

accountingReportRouter.get("/accounting/gst/gstr3b/excel", authenticateToken, requireAccountingPerm("reports", "view"), async (req, res) => {
  const ctx = buildUserContext(req);
  if (!ctx.companyId || ctx.companyId <= 0) return res.status(403).json({ error: "Valid tenant company context is required" });
  const fyId = parseInt(req.query.fy_id || req.query.year_id || ctx.yearId, 10) || 0;
  try {
    const d = await gstService.getGstr3bReport(ctx.companyId, fyId, parseDateParam(req.query.from), parseDateParam(req.query.to));
    sendExcelBuffer(res, "GSTR3B_Summary.xlsx", "GSTR-3B", [
      { Head: "Outward Taxable", Amount: d.outward_taxable },
      { Head: "Zero-Rated (Export)", Amount: d.zero_rated },
      { Head: "Output CGST", Amount: d.output_tax.cgst },
      { Head: "Output SGST", Amount: d.output_tax.sgst },
      { Head: "Output IGST", Amount: d.output_tax.igst },
      { Head: "Input ITC CGST", Amount: d.input_itc.cgst },
      { Head: "Input ITC SGST", Amount: d.input_itc.sgst },
      { Head: "Input ITC IGST", Amount: d.input_itc.igst },
      { Head: "Net Payable Total", Amount: d.net_payable.total },
    ]);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

accountingReportRouter.get("/accounting/gst/gstr3b/pdf", authenticateToken, requireAccountingPerm("reports", "view"), async (req, res) => {
  const ctx = buildUserContext(req);
  if (!ctx.companyId || ctx.companyId <= 0) return res.status(403).json({ error: "Valid tenant company context is required" });
  const fyId = parseInt(req.query.fy_id || req.query.year_id || ctx.yearId, 10) || 0;
  try {
    const d = await gstService.getGstr3bReport(ctx.companyId, fyId, parseDateParam(req.query.from), parseDateParam(req.query.to));
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", "attachment; filename=GSTR3B_Summary.pdf");
    const doc = new PDFDocument({ margin: 36, size: "A4" });
    doc.pipe(res);
    doc.fontSize(14).text("GSTR-3B Summary", { align: "center" });
    doc.moveDown(0.8);
    doc.fontSize(10).text(`Outward Taxable: ${Number(d.outward_taxable).toFixed(2)} | Zero-Rated: ${Number(d.zero_rated).toFixed(2)}`);
    doc.text(`Output Tax — CGST: ${Number(d.output_tax.cgst).toFixed(2)} | SGST: ${Number(d.output_tax.sgst).toFixed(2)} | IGST: ${Number(d.output_tax.igst).toFixed(2)}`);
    doc.text(`Input ITC — CGST: ${Number(d.input_itc.cgst).toFixed(2)} | SGST: ${Number(d.input_itc.sgst).toFixed(2)} | IGST: ${Number(d.input_itc.igst).toFixed(2)}`);
    doc.font("Helvetica-Bold").text(`Net Tax Payable — CGST: ${Number(d.net_payable.cgst).toFixed(2)} | SGST: ${Number(d.net_payable.sgst).toFixed(2)} | IGST: ${Number(d.net_payable.igst).toFixed(2)} | Total: ${Number(d.net_payable.total).toFixed(2)}`);
    doc.end();
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Phase L3: 8.6 TDS/TCS Master & Register + 8.4 ITC Register & GSTR-2B
accountingReportRouter.get("/accounting/tds-tcs/sections", authenticateToken, requireAccountingPerm("reports", "view"), async (req, res) => {
  const ctx = buildUserContext(req);
  if (!ctx.companyId || ctx.companyId <= 0) return res.status(403).json({ error: "Valid tenant company context is required" });
  try {
    res.json({ status: true, Data: await tdsItcService.listTdsSections(ctx.companyId) });
  } catch (err) {
    res.status(err.statusCode || 500).json({ error: err.message });
  }
});

accountingReportRouter.post("/accounting/tds-tcs/sections", authenticateToken, requireAccountingPerm("ledgers", "write"), express.json(), async (req, res) => {
  const ctx = buildUserContext(req);
  if (!ctx.companyId || ctx.companyId <= 0) return res.status(403).json({ error: "Valid tenant company context is required" });
  try {
    res.json({ status: true, Data: await tdsItcService.saveTdsSection(ctx.companyId, req.body || {}) });
  } catch (err) {
    res.status(err.statusCode || 500).json({ error: err.message });
  }
});

accountingReportRouter.delete("/accounting/tds-tcs/sections/:id", authenticateToken, requireAccountingPerm("ledgers", "write"), async (req, res) => {
  const ctx = buildUserContext(req);
  if (!ctx.companyId || ctx.companyId <= 0) return res.status(403).json({ error: "Valid tenant company context is required" });
  try {
    res.json({ status: true, ...(await tdsItcService.deleteTdsSection(ctx.companyId, req.params.id)) });
  } catch (err) {
    res.status(err.statusCode || 500).json({ error: err.message });
  }
});

accountingReportRouter.get("/accounting/tds-tcs/register", authenticateToken, requireAccountingPerm("reports", "view"), async (req, res) => {
  const ctx = buildUserContext(req);
  if (!ctx.companyId || ctx.companyId <= 0) return res.status(403).json({ error: "Valid tenant company context is required" });
  const fyId = parseInt(req.query.fy_id || req.query.year_id || ctx.yearId, 10) || 0;
  try {
    res.json({ status: true, Data: await tdsItcService.getTdsTcsRegister(ctx.companyId, fyId, parseDateParam(req.query.from), parseDateParam(req.query.to), req.query.type || null, req.query.section || null) });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

accountingReportRouter.get("/accounting/tds-tcs/register/excel", authenticateToken, requireAccountingPerm("reports", "view"), async (req, res) => {
  const ctx = buildUserContext(req);
  if (!ctx.companyId || ctx.companyId <= 0) return res.status(403).json({ error: "Valid tenant company context is required" });
  const fyId = parseInt(req.query.fy_id || req.query.year_id || ctx.yearId, 10) || 0;
  try {
    const d = await tdsItcService.getTdsTcsRegister(ctx.companyId, fyId, parseDateParam(req.query.from), parseDateParam(req.query.to), req.query.type || null, req.query.section || null);
    sendExcelBuffer(res, "TDS_TCS_Register.xlsx", "TDS TCS Register", d.rows.map((r) => ({
      Date: r.date, Voucher: r.voucher_no, Type: r.tds_tcs_type, Section: r.tds_tcs_section, Party: r.party_name, "Base Amt": r.party_amount, "Rate %": r.tds_tcs_rate, "TDS/TCS Amt": r.tds_tcs_amount,
    })));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

accountingReportRouter.get("/accounting/tds-tcs/register/pdf", authenticateToken, requireAccountingPerm("reports", "view"), async (req, res) => {
  const ctx = buildUserContext(req);
  if (!ctx.companyId || ctx.companyId <= 0) return res.status(403).json({ error: "Valid tenant company context is required" });
  const fyId = parseInt(req.query.fy_id || req.query.year_id || ctx.yearId, 10) || 0;
  try {
    const d = await tdsItcService.getTdsTcsRegister(ctx.companyId, fyId, parseDateParam(req.query.from), parseDateParam(req.query.to), req.query.type || null, req.query.section || null);
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", "attachment; filename=TDS_TCS_Register.pdf");
    const doc = new PDFDocument({ margin: 36, size: "A4" });
    doc.pipe(res);
    doc.fontSize(14).text("TDS / TCS Register", { align: "center" });
    doc.fontSize(9).text(`Total TDS: ${Number(d.totals.total_tds).toFixed(2)} | Total TCS: ${Number(d.totals.total_tcs).toFixed(2)}`, { align: "center" });
    doc.moveDown(0.8);
    for (const r of d.rows) {
      if (doc.y > 760) doc.addPage();
      const y = doc.y;
      doc.font("Helvetica").fontSize(8);
      doc.text(`${r.date} ${r.voucher_no}`, 36, y, { width: 130 });
      doc.text(`${r.tds_tcs_type} ${r.tds_tcs_section}`, 170, y, { width: 90 });
      doc.text(r.party_name, 265, y, { width: 140, ellipsis: true });
      doc.text(`${r.tds_tcs_rate}%`, 410, y, { width: 50, align: "right" });
      doc.text(Number(r.tds_tcs_amount).toFixed(2), 465, y, { width: 85, align: "right" });
      doc.moveDown(0.45);
    }
    doc.end();
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

accountingReportRouter.get("/accounting/gst/itc-register", authenticateToken, requireAccountingPerm("reports", "view"), async (req, res) => {
  const ctx = buildUserContext(req);
  if (!ctx.companyId || ctx.companyId <= 0) return res.status(403).json({ error: "Valid tenant company context is required" });
  const fyId = parseInt(req.query.fy_id || req.query.year_id || ctx.yearId, 10) || 0;
  try {
    res.json({ status: true, Data: await tdsItcService.getItcRegister(ctx.companyId, fyId, parseDateParam(req.query.from), parseDateParam(req.query.to)) });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

accountingReportRouter.get("/accounting/gst/itc-register/excel", authenticateToken, requireAccountingPerm("reports", "view"), async (req, res) => {
  const ctx = buildUserContext(req);
  if (!ctx.companyId || ctx.companyId <= 0) return res.status(403).json({ error: "Valid tenant company context is required" });
  const fyId = parseInt(req.query.fy_id || req.query.year_id || ctx.yearId, 10) || 0;
  try {
    const d = await tdsItcService.getItcRegister(ctx.companyId, fyId, parseDateParam(req.query.from), parseDateParam(req.query.to));
    sendExcelBuffer(res, "ITC_Register.xlsx", "ITC Register", d.rows.map((r) => ({
      Date: r.date, Voucher: r.voucher_no, Invoice: r.invoice_no, Party: r.party_name, GSTIN: r.party_gstin, Taxable: r.taxable_amount, CGST: r.cgst_amount, SGST: r.sgst_amount, IGST: r.igst_amount, "Total ITC": r.total_itc,
    })));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

accountingReportRouter.get("/accounting/gst/itc-register/pdf", authenticateToken, requireAccountingPerm("reports", "view"), async (req, res) => {
  const ctx = buildUserContext(req);
  if (!ctx.companyId || ctx.companyId <= 0) return res.status(403).json({ error: "Valid tenant company context is required" });
  const fyId = parseInt(req.query.fy_id || req.query.year_id || ctx.yearId, 10) || 0;
  try {
    const d = await tdsItcService.getItcRegister(ctx.companyId, fyId, parseDateParam(req.query.from), parseDateParam(req.query.to));
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", "attachment; filename=ITC_Register.pdf");
    const doc = new PDFDocument({ margin: 36, size: "A4" });
    doc.pipe(res);
    doc.fontSize(14).text("Input Tax Credit (ITC) Register", { align: "center" });
    doc.fontSize(9).text(`Taxable: ${Number(d.totals.taxable_amount).toFixed(2)} | Total ITC: ${Number(d.totals.total_itc).toFixed(2)}`, { align: "center" });
    doc.moveDown(0.8);
    for (const r of d.rows) {
      if (doc.y > 760) doc.addPage();
      const y = doc.y;
      doc.font("Helvetica").fontSize(8);
      doc.text(`${r.date} ${r.invoice_no}`, 36, y, { width: 130 });
      doc.text(r.party_name, 170, y, { width: 140, ellipsis: true });
      doc.text(r.party_gstin || "-", 315, y, { width: 100 });
      doc.text(Number(r.total_itc).toFixed(2), 425, y, { width: 120, align: "right" });
      doc.moveDown(0.45);
    }
    doc.end();
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

accountingReportRouter.post("/accounting/gst/gstr2b/import", authenticateToken, requireAccountingPerm("vouchers", "write"), express.json({ limit: "1mb" }), async (req, res) => {
  const ctx = buildUserContext(req);
  if (!ctx.companyId || ctx.companyId <= 0) return res.status(403).json({ error: "Valid tenant company context is required" });
  try {
    const payload = req.body?.rows ?? req.body?.csv ?? req.body;
    res.json({ status: true, Data: await tdsItcService.importGstr2b(ctx.companyId, payload, req.user?.user_id || null) });
  } catch (err) {
    res.status(err.statusCode || 500).json({ error: err.message });
  }
});

accountingReportRouter.get("/accounting/gst/gstr2b/reconcile", authenticateToken, requireAccountingPerm("reports", "view"), async (req, res) => {
  const ctx = buildUserContext(req);
  if (!ctx.companyId || ctx.companyId <= 0) return res.status(403).json({ error: "Valid tenant company context is required" });
  const fyId = parseInt(req.query.fy_id || req.query.year_id || ctx.yearId, 10) || 0;
  try {
    res.json({ status: true, Data: await tdsItcService.getGstr2bReconciliation(ctx.companyId, fyId, parseDateParam(req.query.from), parseDateParam(req.query.to)) });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

accountingReportRouter.get("/accounting/gst/gstr2b/reconcile/excel", authenticateToken, requireAccountingPerm("reports", "view"), async (req, res) => {
  const ctx = buildUserContext(req);
  if (!ctx.companyId || ctx.companyId <= 0) return res.status(403).json({ error: "Valid tenant company context is required" });
  const fyId = parseInt(req.query.fy_id || req.query.year_id || ctx.yearId, 10) || 0;
  try {
    const d = await tdsItcService.getGstr2bReconciliation(ctx.companyId, fyId, parseDateParam(req.query.from), parseDateParam(req.query.to));
    const rows = [...d.matched, ...d.mismatch, ...d.missing_in_books].map((r) => ({
      GSTIN: r.supplier_gstin, Invoice: r.invoice_no, Taxable: r.taxable_amount, Status: r.match_status, "Matched Voucher": r.matched_voucher_id || "-",
    }));
    sendExcelBuffer(res, "GSTR2B_Reconciliation.xlsx", "GSTR-2B Recon", rows);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

accountingReportRouter.get("/accounting/gst/gstr2b/reconcile/pdf", authenticateToken, requireAccountingPerm("reports", "view"), async (req, res) => {
  const ctx = buildUserContext(req);
  if (!ctx.companyId || ctx.companyId <= 0) return res.status(403).json({ error: "Valid tenant company context is required" });
  const fyId = parseInt(req.query.fy_id || req.query.year_id || ctx.yearId, 10) || 0;
  try {
    const d = await tdsItcService.getGstr2bReconciliation(ctx.companyId, fyId, parseDateParam(req.query.from), parseDateParam(req.query.to));
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", "attachment; filename=GSTR2B_Reconciliation.pdf");
    const doc = new PDFDocument({ margin: 36, size: "A4" });
    doc.pipe(res);
    doc.fontSize(14).text("GSTR-2B Reconciliation", { align: "center" });
    doc.fontSize(9).text(`Matched: ${d.summary.matched_count} | Mismatch: ${d.summary.mismatch_count} | Missing in Books: ${d.summary.missing_in_books_count} | Missing in 2B: ${d.summary.missing_in_2b_count}`, { align: "center" });
    doc.moveDown(0.8);
    for (const r of [...d.matched, ...d.mismatch, ...d.missing_in_books]) {
      if (doc.y > 760) doc.addPage();
      const y = doc.y;
      doc.font("Helvetica").fontSize(8);
      doc.text(`${r.supplier_gstin} ${r.invoice_no}`, 36, y, { width: 220 });
      doc.text(Number(r.taxable_amount).toFixed(2), 265, y, { width: 100, align: "right" });
      doc.text(r.match_status, 375, y, { width: 150 });
      doc.moveDown(0.45);
    }
    doc.end();
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

accountingReportRouter.post("/accounting/gst/gstr2b/manual-match", authenticateToken, requireAccountingPerm("vouchers", "write"), express.json(), async (req, res) => {
  const ctx = buildUserContext(req);
  if (!ctx.companyId || ctx.companyId <= 0) return res.status(403).json({ error: "Valid tenant company context is required" });
  try {
    res.json({ status: true, Data: await tdsItcService.manualMatchGstr2b(ctx.companyId, req.body?.gstr2b_id, req.body?.voucher_id) });
  } catch (err) {
    res.status(err.statusCode || 500).json({ error: err.message });
  }
});

// Phase J3 + R1: Stone Profit (5.2), Packet Merge/Split (5.6), Cost Centres (11.1), Orders (11.3), Dashboard (11.7)
accountingReportRouter.get("/accounting/reports/stone-profit", authenticateToken, requireAccountingPerm("reports", "view"), async (req, res) => {
  const ctx = buildUserContext(req);
  if (!ctx.companyId || ctx.companyId <= 0) return res.status(403).json({ error: "Valid tenant company context is required" });
  try {
    res.json({ status: true, Data: await phaseJ3R1Service.getStoneWiseProfitReport(ctx.companyId, { fromDate: parseDateParam(req.query.from), toDate: parseDateParam(req.query.to), partyId: req.query.party_id || null }) });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

accountingReportRouter.get("/accounting/reports/stone-profit/excel", authenticateToken, requireAccountingPerm("reports", "view"), async (req, res) => {
  const ctx = buildUserContext(req);
  if (!ctx.companyId || ctx.companyId <= 0) return res.status(403).json({ error: "Valid tenant company context is required" });
  try {
    const d = await phaseJ3R1Service.getStoneWiseProfitReport(ctx.companyId, { fromDate: parseDateParam(req.query.from), toDate: parseDateParam(req.query.to), partyId: req.query.party_id || null });
    sendExcelBuffer(res, "Stone_Wise_Profit.xlsx", "Stone Profit", d.items.map((i) => ({
      Date: i.sale_date, Invoice: i.invoiceno, Party: i.party_name, SKU: i.sku, Carat: i.carat, Sale: i.sale_amount, Cost: i.cost_amount ?? "MISSING", Profit: i.profit ?? "MISSING", "Margin %": i.margin_pct ?? "-",
    })));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

accountingReportRouter.get("/accounting/reports/stone-profit/pdf", authenticateToken, requireAccountingPerm("reports", "view"), async (req, res) => {
  const ctx = buildUserContext(req);
  if (!ctx.companyId || ctx.companyId <= 0) return res.status(403).json({ error: "Valid tenant company context is required" });
  try {
    const d = await phaseJ3R1Service.getStoneWiseProfitReport(ctx.companyId, { fromDate: parseDateParam(req.query.from), toDate: parseDateParam(req.query.to), partyId: req.query.party_id || null });
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", "attachment; filename=Stone_Wise_Profit.pdf");
    const doc = new PDFDocument({ margin: 36, size: "A4" });
    doc.pipe(res);
    doc.fontSize(14).text("Stone-Wise Cost & Profit", { align: "center" });
    doc.fontSize(9).text(`Total Sale: ${Number(d.totals.total_sale).toFixed(2)} | Total Cost: ${Number(d.totals.total_cost).toFixed(2)} | Profit: ${Number(d.totals.total_profit).toFixed(2)} | Missing Cost: ${d.totals.missing_cost_count}`, { align: "center" });
    doc.moveDown(0.8);
    for (const i of d.items) {
      if (doc.y > 760) doc.addPage();
      const y = doc.y;
      doc.font("Helvetica").fontSize(8);
      doc.text(`${i.sale_date} ${i.sku}`, 36, y, { width: 140, ellipsis: true });
      doc.text(i.party_name, 180, y, { width: 120, ellipsis: true });
      doc.text(Number(i.sale_amount).toFixed(2), 305, y, { width: 75, align: "right" });
      doc.text(i.missing_cost ? "MISSING" : Number(i.cost_amount).toFixed(2), 385, y, { width: 75, align: "right" });
      doc.text(i.missing_cost ? "-" : Number(i.profit).toFixed(2), 465, y, { width: 85, align: "right" });
      doc.moveDown(0.45);
    }
    doc.end();
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

accountingReportRouter.get("/accounting/reports/packet-cost-allocation", authenticateToken, requireAccountingPerm("reports", "view"), async (req, res) => {
  const ctx = buildUserContext(req);
  if (!ctx.companyId || ctx.companyId <= 0) return res.status(403).json({ error: "Valid tenant company context is required" });
  try {
    res.json({ status: true, Data: await phaseJ3R1Service.getPacketMergeSplitReport(ctx.companyId) });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

accountingReportRouter.get("/accounting/reports/packet-cost-allocation/excel", authenticateToken, requireAccountingPerm("reports", "view"), async (req, res) => {
  const ctx = buildUserContext(req);
  if (!ctx.companyId || ctx.companyId <= 0) return res.status(403).json({ error: "Valid tenant company context is required" });
  try {
    const d = await phaseJ3R1Service.getPacketMergeSplitReport(ctx.companyId);
    sendExcelBuffer(res, "Packet_Cost_Allocation.xlsx", "Cost Allocation", d.parents.map((p) => ({
      "Parent SKU": p.parent_sku, "Parent Ct": p.parent_carat, "Parent Cost": p.parent_total_cost, "Children Cost": p.children_total_cost, Difference: p.difference,
    })));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

accountingReportRouter.get("/accounting/reports/packet-cost-allocation/pdf", authenticateToken, requireAccountingPerm("reports", "view"), async (req, res) => {
  const ctx = buildUserContext(req);
  if (!ctx.companyId || ctx.companyId <= 0) return res.status(403).json({ error: "Valid tenant company context is required" });
  try {
    const d = await phaseJ3R1Service.getPacketMergeSplitReport(ctx.companyId);
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", "attachment; filename=Packet_Cost_Allocation.pdf");
    const doc = new PDFDocument({ margin: 36, size: "A4" });
    doc.pipe(res);
    doc.fontSize(14).text("Packet Merge/Split Cost Allocation Check", { align: "center" });
    doc.moveDown(0.8);
    for (const p of d.parents) {
      if (doc.y > 760) doc.addPage();
      const y = doc.y;
      doc.font("Helvetica").fontSize(8);
      doc.text(`${p.parent_sku} (${p.parent_carat}ct)`, 36, y, { width: 170 });
      doc.text(Number(p.parent_total_cost).toFixed(2), 215, y, { width: 100, align: "right" });
      doc.text(Number(p.children_total_cost).toFixed(2), 325, y, { width: 100, align: "right" });
      doc.text(Number(p.difference).toFixed(2), 435, y, { width: 100, align: "right" });
      doc.moveDown(0.45);
    }
    doc.end();
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

accountingReportRouter.get("/accounting/cost-centres", authenticateToken, requireAccountingPerm("reports", "view"), async (req, res) => {
  const ctx = buildUserContext(req);
  if (!ctx.companyId || ctx.companyId <= 0) return res.status(403).json({ error: "Valid tenant company context is required" });
  try {
    res.json({ status: true, Data: await phaseJ3R1Service.listCostCentres(ctx.companyId) });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

accountingReportRouter.post("/accounting/cost-centres", authenticateToken, requireAccountingPerm("ledgers", "write"), express.json(), async (req, res) => {
  const ctx = buildUserContext(req);
  if (!ctx.companyId || ctx.companyId <= 0) return res.status(403).json({ error: "Valid tenant company context is required" });
  try {
    res.json({ status: true, Data: await phaseJ3R1Service.saveCostCentre(ctx.companyId, req.body || {}) });
  } catch (err) {
    res.status(err.statusCode || 500).json({ error: err.message });
  }
});

accountingReportRouter.delete("/accounting/cost-centres/:id", authenticateToken, requireAccountingPerm("ledgers", "write"), async (req, res) => {
  const ctx = buildUserContext(req);
  if (!ctx.companyId || ctx.companyId <= 0) return res.status(403).json({ error: "Valid tenant company context is required" });
  try {
    res.json({ status: true, ...(await phaseJ3R1Service.deleteCostCentre(ctx.companyId, req.params.id)) });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

accountingReportRouter.get("/accounting/orders", authenticateToken, requireAccountingPerm("reports", "view"), async (req, res) => {
  const ctx = buildUserContext(req);
  if (!ctx.companyId || ctx.companyId <= 0) return res.status(403).json({ error: "Valid tenant company context is required" });
  try {
    res.json({ status: true, Data: await phaseJ3R1Service.listOrders(ctx.companyId, req.query.order_type || null) });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

accountingReportRouter.post("/accounting/orders", authenticateToken, requireAccountingPerm("vouchers", "write"), express.json(), async (req, res) => {
  const ctx = buildUserContext(req);
  if (!ctx.companyId || ctx.companyId <= 0) return res.status(403).json({ error: "Valid tenant company context is required" });
  try {
    res.json({ status: true, Data: await phaseJ3R1Service.saveOrder(ctx.companyId, req.body || {}, req.user?.user_id || null) });
  } catch (err) {
    res.status(err.statusCode || 500).json({ error: err.message });
  }
});

accountingReportRouter.delete("/accounting/orders/:id", authenticateToken, requireAccountingPerm("vouchers", "write"), async (req, res) => {
  const ctx = buildUserContext(req);
  if (!ctx.companyId || ctx.companyId <= 0) return res.status(403).json({ error: "Valid tenant company context is required" });
  try {
    res.json({ status: true, ...(await phaseJ3R1Service.deleteOrder(ctx.companyId, req.params.id)) });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

accountingReportRouter.get("/accounting/dashboard", authenticateToken, requireAccountingPerm("reports", "view"), async (req, res) => {
  const ctx = buildUserContext(req);
  if (!ctx.companyId || ctx.companyId <= 0) return res.status(403).json({ error: "Valid tenant company context is required" });
  const fyId = parseInt(req.query.fy_id || req.query.year_id || ctx.yearId, 10) || 0;
  try {
    res.json({ status: true, Data: await phaseJ3R1Service.getAccountingDashboard(ctx.companyId, fyId) });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Phase R3: Fixed Assets (11.4), Budget & Ratios (11.5), Consolidation (11.6)
accountingReportRouter.get("/accounting/fixed-assets", authenticateToken, requireAccountingPerm("reports", "view"), async (req, res) => {
  const ctx = buildUserContext(req);
  if (!ctx.companyId || ctx.companyId <= 0) return res.status(403).json({ error: "Valid tenant company context is required" });
  try {
    res.json({ status: true, Data: await phaseR3Service.listFixedAssets(ctx.companyId) });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

accountingReportRouter.post("/accounting/fixed-assets", authenticateToken, requireAccountingPerm("ledgers", "write"), express.json(), async (req, res) => {
  const ctx = buildUserContext(req);
  if (!ctx.companyId || ctx.companyId <= 0) return res.status(403).json({ error: "Valid tenant company context is required" });
  try {
    res.json({ status: true, Data: await phaseR3Service.saveFixedAsset(ctx.companyId, req.body || {}) });
  } catch (err) {
    res.status(err.statusCode || 500).json({ error: err.message });
  }
});

accountingReportRouter.delete("/accounting/fixed-assets/:id", authenticateToken, requireAccountingPerm("ledgers", "write"), async (req, res) => {
  const ctx = buildUserContext(req);
  if (!ctx.companyId || ctx.companyId <= 0) return res.status(403).json({ error: "Valid tenant company context is required" });
  try {
    res.json({ status: true, ...(await phaseR3Service.deleteFixedAsset(ctx.companyId, req.params.id)) });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

accountingReportRouter.get("/accounting/fixed-assets/depreciation/preview", authenticateToken, requireAccountingPerm("reports", "view"), async (req, res) => {
  const ctx = buildUserContext(req);
  if (!ctx.companyId || ctx.companyId <= 0) return res.status(403).json({ error: "Valid tenant company context is required" });
  try {
    res.json({ status: true, Data: await phaseR3Service.previewMonthlyDepreciation(ctx.companyId, req.query.dep_month) });
  } catch (err) {
    res.status(err.statusCode || 500).json({ error: err.message });
  }
});

accountingReportRouter.post("/accounting/fixed-assets/depreciation/post", authenticateToken, requireAccountingPerm("vouchers", "write"), express.json(), async (req, res) => {
  const ctx = buildUserContext(req);
  if (!ctx.companyId || ctx.companyId <= 0) return res.status(403).json({ error: "Valid tenant company context is required" });
  const fyId = parseInt(req.body?.fy_id || ctx.yearId, 10) || 0;
  try {
    res.status(201).json(await phaseR3Service.postMonthlyDepreciation(ctx.companyId, req.body?.dep_month, fyId, req.user?.user_id || null));
  } catch (err) {
    res.status(err.statusCode || 500).json({ error: err.message });
  }
});

accountingReportRouter.get("/accounting/budgets", authenticateToken, requireAccountingPerm("reports", "view"), async (req, res) => {
  const ctx = buildUserContext(req);
  if (!ctx.companyId || ctx.companyId <= 0) return res.status(403).json({ error: "Valid tenant company context is required" });
  const fyId = parseInt(req.query.fy_id || req.query.year_id || ctx.yearId, 10) || 0;
  try {
    res.json({ status: true, Data: await phaseR3Service.listBudgets(ctx.companyId, fyId) });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

accountingReportRouter.post("/accounting/budgets", authenticateToken, requireAccountingPerm("ledgers", "write"), express.json(), async (req, res) => {
  const ctx = buildUserContext(req);
  if (!ctx.companyId || ctx.companyId <= 0) return res.status(403).json({ error: "Valid tenant company context is required" });
  try {
    res.json({ status: true, Data: await phaseR3Service.saveBudget(ctx.companyId, req.body || {}) });
  } catch (err) {
    res.status(err.statusCode || 500).json({ error: err.message });
  }
});

accountingReportRouter.delete("/accounting/budgets/:id", authenticateToken, requireAccountingPerm("ledgers", "write"), async (req, res) => {
  const ctx = buildUserContext(req);
  if (!ctx.companyId || ctx.companyId <= 0) return res.status(403).json({ error: "Valid tenant company context is required" });
  try {
    res.json({ status: true, ...(await phaseR3Service.deleteBudget(ctx.companyId, req.params.id)) });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

accountingReportRouter.get("/accounting/reports/budget-vs-actual", authenticateToken, requireAccountingPerm("reports", "view"), async (req, res) => {
  const ctx = buildUserContext(req);
  if (!ctx.companyId || ctx.companyId <= 0) return res.status(403).json({ error: "Valid tenant company context is required" });
  const fyId = parseInt(req.query.fy_id || req.query.year_id || ctx.yearId, 10) || 0;
  try {
    res.json({ status: true, Data: await phaseR3Service.getBudgetVsActualReport(ctx.companyId, fyId, parseDateParam(req.query.from), parseDateParam(req.query.to)) });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

accountingReportRouter.get("/accounting/reports/budget-vs-actual/excel", authenticateToken, requireAccountingPerm("reports", "view"), async (req, res) => {
  const ctx = buildUserContext(req);
  if (!ctx.companyId || ctx.companyId <= 0) return res.status(403).json({ error: "Valid tenant company context is required" });
  const fyId = parseInt(req.query.fy_id || req.query.year_id || ctx.yearId, 10) || 0;
  try {
    const d = await phaseR3Service.getBudgetVsActualReport(ctx.companyId, fyId, parseDateParam(req.query.from), parseDateParam(req.query.to));
    sendExcelBuffer(res, "Budget_Vs_Actual.xlsx", "Budget Vs Actual", d.rows.map((r) => ({
      Type: r.target_type, Target: r.target_name, Month: r.month_no, Budget: r.budget_amount, Actual: r.actual_amount, Variance: r.variance, "Util %": r.utilization_pct ?? "-",
    })));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

accountingReportRouter.get("/accounting/reports/budget-vs-actual/pdf", authenticateToken, requireAccountingPerm("reports", "view"), async (req, res) => {
  const ctx = buildUserContext(req);
  if (!ctx.companyId || ctx.companyId <= 0) return res.status(403).json({ error: "Valid tenant company context is required" });
  const fyId = parseInt(req.query.fy_id || req.query.year_id || ctx.yearId, 10) || 0;
  try {
    const d = await phaseR3Service.getBudgetVsActualReport(ctx.companyId, fyId, parseDateParam(req.query.from), parseDateParam(req.query.to));
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", "attachment; filename=Budget_Vs_Actual.pdf");
    const doc = new PDFDocument({ margin: 36, size: "A4" });
    doc.pipe(res);
    doc.fontSize(14).text("Budget vs Actual Report", { align: "center" });
    doc.moveDown(0.8);
    for (const r of d.rows) {
      if (doc.y > 760) doc.addPage();
      const y = doc.y;
      doc.font("Helvetica").fontSize(8);
      doc.text(`${r.target_type}: ${r.target_name}`, 36, y, { width: 190, ellipsis: true });
      doc.text(Number(r.budget_amount).toFixed(2), 235, y, { width: 95, align: "right" });
      doc.text(Number(r.actual_amount).toFixed(2), 340, y, { width: 95, align: "right" });
      doc.text(Number(r.variance).toFixed(2), 445, y, { width: 100, align: "right" });
      doc.moveDown(0.45);
    }
    doc.end();
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

accountingReportRouter.get("/accounting/reports/ratios", authenticateToken, requireAccountingPerm("reports", "view"), async (req, res) => {
  const ctx = buildUserContext(req);
  if (!ctx.companyId || ctx.companyId <= 0) return res.status(403).json({ error: "Valid tenant company context is required" });
  const fyId = parseInt(req.query.fy_id || req.query.year_id || ctx.yearId, 10) || 0;
  try {
    res.json({ status: true, Data: await phaseR3Service.getRatioAnalysis(ctx.companyId, fyId) });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

accountingReportRouter.get("/accounting/reports/ratios/excel", authenticateToken, requireAccountingPerm("reports", "view"), async (req, res) => {
  const ctx = buildUserContext(req);
  if (!ctx.companyId || ctx.companyId <= 0) return res.status(403).json({ error: "Valid tenant company context is required" });
  const fyId = parseInt(req.query.fy_id || req.query.year_id || ctx.yearId, 10) || 0;
  try {
    const d = await phaseR3Service.getRatioAnalysis(ctx.companyId, fyId);
    sendExcelBuffer(res, "Ratio_Analysis.xlsx", "Ratios", d.ratios.map((r) => ({ Ratio: r.label, Value: r.value ?? "N/A", Note: r.note })));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

accountingReportRouter.get("/accounting/reports/ratios/pdf", authenticateToken, requireAccountingPerm("reports", "view"), async (req, res) => {
  const ctx = buildUserContext(req);
  if (!ctx.companyId || ctx.companyId <= 0) return res.status(403).json({ error: "Valid tenant company context is required" });
  const fyId = parseInt(req.query.fy_id || req.query.year_id || ctx.yearId, 10) || 0;
  try {
    const d = await phaseR3Service.getRatioAnalysis(ctx.companyId, fyId);
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", "attachment; filename=Ratio_Analysis.pdf");
    const doc = new PDFDocument({ margin: 36, size: "A4" });
    doc.pipe(res);
    doc.fontSize(14).text("Ratio Analysis", { align: "center" });
    doc.moveDown(0.8);
    for (const r of d.ratios) {
      if (doc.y > 760) doc.addPage();
      const y = doc.y;
      doc.font("Helvetica").fontSize(9);
      doc.text(r.label, 36, y, { width: 160 });
      doc.text(r.value == null ? "N/A" : String(r.value), 200, y, { width: 80, align: "right" });
      doc.text(r.note, 295, y, { width: 250 });
      doc.moveDown(0.5);
    }
    doc.end();
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

accountingReportRouter.get("/accounting/reports/consolidated", authenticateToken, requireAccountingPerm("reports", "view"), async (req, res) => {
  const ctx = buildUserContext(req);
  const fyId = parseInt(req.query.fy_id || req.query.year_id || ctx.yearId, 10) || 0;
  try {
    let allowedIds = await getRollCompanyIds(req.user?.roll);
    if (!allowedIds.length && ctx.companyId > 0) allowedIds = [ctx.companyId];
    res.json({ status: true, Data: await phaseR3Service.getConsolidatedReports(allowedIds, fyId, parseDateParam(req.query.from), parseDateParam(req.query.to)) });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

accountingReportRouter.get("/accounting/reports/consolidated/excel", authenticateToken, requireAccountingPerm("reports", "view"), async (req, res) => {
  const ctx = buildUserContext(req);
  const fyId = parseInt(req.query.fy_id || req.query.year_id || ctx.yearId, 10) || 0;
  try {
    let allowedIds = await getRollCompanyIds(req.user?.roll);
    if (!allowedIds.length && ctx.companyId > 0) allowedIds = [ctx.companyId];
    const d = await phaseR3Service.getConsolidatedReports(allowedIds, fyId, parseDateParam(req.query.from), parseDateParam(req.query.to));
    sendExcelBuffer(res, "Consolidated_Report.xlsx", "Consolidated TB", d.trial_balance_groups.map((g) => ({
      Nature: g.nature, Group: g.group_name, "Total Closing Dr": g.total_closing_debit, "Total Closing Cr": g.total_closing_credit,
    })));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

accountingReportRouter.get("/accounting/reports/consolidated/pdf", authenticateToken, requireAccountingPerm("reports", "view"), async (req, res) => {
  const ctx = buildUserContext(req);
  const fyId = parseInt(req.query.fy_id || req.query.year_id || ctx.yearId, 10) || 0;
  try {
    let allowedIds = await getRollCompanyIds(req.user?.roll);
    if (!allowedIds.length && ctx.companyId > 0) allowedIds = [ctx.companyId];
    const d = await phaseR3Service.getConsolidatedReports(allowedIds, fyId, parseDateParam(req.query.from), parseDateParam(req.query.to));
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", "attachment; filename=Consolidated_Report.pdf");
    const doc = new PDFDocument({ margin: 36, size: "A4" });
    doc.pipe(res);
    doc.fontSize(14).text("Consolidated Trial Balance & P&L (Read-Only)", { align: "center" });
    doc.fontSize(8).text(d.eliminations_note, { align: "center" });
    doc.moveDown(0.8);
    for (const g of d.trial_balance_groups) {
      if (doc.y > 760) doc.addPage();
      const y = doc.y;
      doc.font("Helvetica").fontSize(8);
      doc.text(`${g.nature}: ${g.group_name}`, 36, y, { width: 260, ellipsis: true });
      doc.text(Number(g.total_closing_debit).toFixed(2), 310, y, { width: 110, align: "right" });
      doc.text(Number(g.total_closing_credit).toFixed(2), 430, y, { width: 110, align: "right" });
      doc.moveDown(0.45);
    }
    doc.end();
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// 8.5 E-Invoice & E-Way Bill (file-based, no live NIC API)
const einvoiceService = require("../../services/accounting/einvoiceService.js");

accountingReportRouter.get("/accounting/einvoice/settings", authenticateToken, requireAccountingPerm("reports", "view"), async (req, res) => {
  const ctx = buildUserContext(req);
  if (!ctx.companyId || ctx.companyId <= 0) return res.status(403).json({ error: "Valid tenant company context is required" });
  try {
    res.json({ status: true, Data: { einvoice_enabled: await einvoiceService.isEinvoiceEnabled(ctx.companyId) } });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

accountingReportRouter.post("/accounting/einvoice/settings", authenticateToken, requireAccountingPerm("vouchers", "create"), async (req, res) => {
  const ctx = buildUserContext(req);
  if (!ctx.companyId || ctx.companyId <= 0) return res.status(403).json({ error: "Valid tenant company context is required" });
  if (!req.user?.isSuperAdmin && Number(req.user?.roll) !== 1) {
    return res.status(403).json({ error: "Admin permission required" });
  }
  try {
    const data = await einvoiceService.setEinvoiceEnabled(ctx.companyId, Boolean(req.body?.einvoice_enabled), ctx.userId);
    res.json({ status: true, Data: data });
  } catch (err) {
    res.status(err.statusCode || 500).json({ error: err.message });
  }
});

accountingReportRouter.get("/accounting/einvoice", authenticateToken, requireAccountingPerm("reports", "view"), async (req, res) => {
  const ctx = buildUserContext(req);
  if (!ctx.companyId || ctx.companyId <= 0) return res.status(403).json({ error: "Valid tenant company context is required" });
  try {
    res.json({ status: true, Data: await einvoiceService.listEinvoices(ctx.companyId) });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

accountingReportRouter.post("/accounting/einvoice/:voucherId/generate", authenticateToken, requireAccountingPerm("vouchers", "create"), async (req, res) => {
  const ctx = buildUserContext(req);
  if (!ctx.companyId || ctx.companyId <= 0) return res.status(403).json({ error: "Valid tenant company context is required" });
  try {
    const data = await einvoiceService.generateEinvoiceJson(ctx.companyId, Number(req.params.voucherId), req.body || {}, ctx.userId);
    res.json({ status: true, Data: data });
  } catch (err) {
    res.status(err.statusCode || 500).json({ error: err.message, validationErrors: err.validationErrors });
  }
});

accountingReportRouter.post("/accounting/einvoice/:voucherId/irn", authenticateToken, requireAccountingPerm("vouchers", "create"), async (req, res) => {
  const ctx = buildUserContext(req);
  if (!ctx.companyId || ctx.companyId <= 0) return res.status(403).json({ error: "Valid tenant company context is required" });
  try {
    const data = await einvoiceService.saveManualIrn(ctx.companyId, Number(req.params.voucherId), req.body || {});
    res.json({ status: true, Data: data });
  } catch (err) {
    res.status(err.statusCode || 500).json({ error: err.message });
  }
});

accountingReportRouter.post("/accounting/einvoice/:voucherId/eway", authenticateToken, requireAccountingPerm("vouchers", "create"), async (req, res) => {
  const ctx = buildUserContext(req);
  if (!ctx.companyId || ctx.companyId <= 0) return res.status(403).json({ error: "Valid tenant company context is required" });
  try {
    const data = await einvoiceService.generateEwayJson(ctx.companyId, Number(req.params.voucherId), req.body || {});
    res.json({ status: true, Data: data });
  } catch (err) {
    res.status(err.statusCode || 500).json({ error: err.message });
  }
});

// 11.2 Karigar / Job Work
const karigarService = require("../../services/accounting/karigarService.js");

accountingReportRouter.get("/accounting/karigar/jobs", authenticateToken, requireAccountingPerm("reports", "view"), async (req, res) => {
  const ctx = buildUserContext(req);
  if (!ctx.companyId || ctx.companyId <= 0) return res.status(403).json({ error: "Valid tenant company context is required" });
  try {
    const [jobs, unlinked, postingOn] = await Promise.all([
      karigarService.listJobs(ctx.companyId),
      karigarService.listUnlinkedReceives(ctx.companyId),
      karigarService.isKarigarPostingEnabled(ctx.companyId),
    ]);
    res.json({ status: true, Data: jobs, unlinked_receives: unlinked, posting_enabled: postingOn });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

accountingReportRouter.get("/accounting/karigar/packets", authenticateToken, requireAccountingPerm("reports", "view"), async (req, res) => {
  const ctx = buildUserContext(req);
  if (!ctx.companyId || ctx.companyId <= 0) return res.status(403).json({ error: "Valid tenant company context is required" });
  try {
    res.json({ status: true, Data: await karigarService.searchPackets(ctx.companyId, req.query.q || "") });
  } catch (err) {
    res.status(err.statusCode || 500).json({ error: err.message });
  }
});

accountingReportRouter.post("/accounting/karigar/issue", authenticateToken, requireAccountingPerm("vouchers", "create"), async (req, res) => {
  const ctx = buildUserContext(req);
  if (!ctx.companyId || ctx.companyId <= 0) return res.status(403).json({ error: "Valid tenant company context is required" });
  const fyId = parseInt(req.body?.fy_id || req.query.fy_id || ctx.yearId, 10) || 0;
  try {
    const data = await karigarService.issueJob(ctx.companyId, { ...(req.body || {}), fy_id: fyId }, ctx.userId);
    res.json({ status: true, Data: data });
  } catch (err) {
    res.status(err.statusCode || 500).json({ error: err.message });
  }
});

accountingReportRouter.post("/accounting/karigar/:jobId/receive", authenticateToken, requireAccountingPerm("vouchers", "create"), async (req, res) => {
  const ctx = buildUserContext(req);
  if (!ctx.companyId || ctx.companyId <= 0) return res.status(403).json({ error: "Valid tenant company context is required" });
  const fyId = parseInt(req.body?.fy_id || req.query.fy_id || ctx.yearId, 10) || 0;
  try {
    const data = await karigarService.receiveJob(ctx.companyId, Number(req.params.jobId), { ...(req.body || {}), fy_id: fyId }, ctx.userId);
    res.json({ status: true, Data: data });
  } catch (err) {
    res.status(err.statusCode || 500).json({ error: err.message });
  }
});

accountingReportRouter.post("/accounting/karigar/:jobId/cancel", authenticateToken, requireAccountingPerm("vouchers", "create"), async (req, res) => {
  const ctx = buildUserContext(req);
  if (!ctx.companyId || ctx.companyId <= 0) return res.status(403).json({ error: "Valid tenant company context is required" });
  try {
    const data = await karigarService.cancelJob(ctx.companyId, Number(req.params.jobId), ctx.userId);
    res.json({ status: true, Data: data });
  } catch (err) {
    res.status(err.statusCode || 500).json({ error: err.message });
  }
});

module.exports = accountingReportRouter;
