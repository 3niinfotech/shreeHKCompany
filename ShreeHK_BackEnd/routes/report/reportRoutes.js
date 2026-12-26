const express = require("express");
const connection = require("../../connection.js");
const { authenticateToken } = require("../../authMiddleware.js");
const { buildUserContext, userCanAccessCompany } = require("../../tenantHelper.js");

async function resolveReportCompanyId(req) {
  const sessionCompanyId = buildUserContext(req).companyId;
  const requested = Number(
    req.body?.filterCompanyId ?? req.body?.operating_company_id ?? req.query?.companyId
  );
  if (requested > 0) {
    const roll = req.user?.roll;
    if (roll != null && (await userCanAccessCompany(roll, requested))) {
      return requested;
    }
  }
  return sessionCompanyId;
}
const helper = require("../../helper.js");
const reportService = require("./reportService.js");
const reportRouter = express.Router();
const moment = require("moment");
reportRouter.use(express.json());

reportRouter.get("/report/filter-options", authenticateToken, async (req, res) => {
  try {
    const companyId = buildUserContext(req).companyId;
    if (!companyId || companyId <= 0) return res.json({ status: true, Data: {} });
    const Data = await reportService.getFilterOptions(companyId);
    return res.json({ status: true, Data });
  } catch (error) {
    return res.status(500).json({ status: false, message: error.message });
  }
});

reportRouter.post("/report/group", authenticateToken, async (req, res) => {
  try {
    const companyId = await resolveReportCompanyId(req);
    if (!companyId || companyId <= 0) return res.json({ status: true, Data: [], TotalItems: 0 });
    const userId = Number(req.user?.user_id) || 1;
    const Data = await reportService.getGroupReport(req.body, companyId, userId);
    return res.json({ status: true, Data, TotalItems: Data.length });
  } catch (error) {
    return res.status(500).json({ status: false, message: error.message });
  }
});

reportRouter.post("/report/transaction", authenticateToken, async (req, res) => {
  try {
    const companyId = await resolveReportCompanyId(req);
    if (!companyId || companyId <= 0) return res.json({ status: true, Data: [], TotalItems: 0 });
    const userId = Number(req.user?.user_id) || 1;
    const Data = await reportService.getTransactionReport(req.body, companyId, userId);
    return res.json({ status: true, Data, TotalItems: Data.length });
  } catch (error) {
    return res.status(500).json({ status: false, message: error.message });
  }
});

reportRouter.post("/report/sale-stock", authenticateToken, async (req, res) => {
  try {
    const companyId = await resolveReportCompanyId(req);
    const type = req.body?.type || "sale";
    const allCompanies =
      req.body?.allCompanies === true ||
      req.body?.allCompanies === "1" || 
      req.body?.allCompanies === 1 ||
      !companyId;
    const scopeCompanyId = allCompanies ? null : companyId;
    let Data = [];
    if (type === "sale") {
      Data = await reportService.getStoneSaleReport(req.body, scopeCompanyId);
    } else if (type === "purchase") {
      Data = await reportService.getStonePurchaseReport(req.body, scopeCompanyId);
    }
    return res.json({ status: true, Data, TotalItems: Data.length });
  } catch (error) {
    return res.status(500).json({ status: false, message: error.message });
  }
});

reportRouter.get("/report/stone-detail", authenticateToken, async (req, res) => {
  try {
    const sku = req.query.sku;
    if (!sku) return res.status(400).json({ status: false, message: "sku is required" });
    const companyId = await resolveReportCompanyId(req);
    // companyId optional for lookup — resolveStoneDetail falls back by SKU for allCompanies reports
    const userId = Number(req.user?.user_id) || 1;
    const result = await reportService.getStoneDetail(sku, companyId, userId);
    if (!result) return res.status(404).json({ status: false, message: "Product not found" });
    return res.json({ status: true, ...result });
  } catch (error) {
    return res.status(500).json({ status: false, message: error.message });
  }
});

reportRouter.get("/report/stone-detail/old", authenticateToken, async (req, res) => {
  try {
    const sku = req.query.sku;
    if (!sku) return res.status(400).json({ status: false, message: "sku is required" });
    const companyId = await resolveReportCompanyId(req);
    const userId = Number(req.user?.user_id) || 1;
    const result = await reportService.getStoneOldHistory(sku, companyId, userId, req.dbName);
    if (!result) return res.status(404).json({ status: false, message: "Product not found" });
    return res.json({ status: true, ...result });
  } catch (error) {
    return res.status(500).json({ status: false, message: error.message });
  }
});

reportRouter.get("/report/transfer-history", authenticateToken, async (req, res) => {
  try {
    const sku = req.query.sku;
    const companyId = buildUserContext(req).companyId;
    if (!companyId || companyId <= 0) return res.json({ status: true, Data: [], TotalItems: 0 });
    const userId = Number(req.user?.user_id) || 1;
    const rows = await reportService.getTransferHistory({
      sku,
      companyId,
      fromDate: req.query.fromDate,
      toDate: req.query.toDate,
    });
    const [partyMap, userMap] = await Promise.all([
      reportService.getPartyMap(),
      reportService.getUserMap(),
    ]);
    const Data = rows.map((r, i) => ({
      no: i + 1,
      sku: r.sku || "",
      date: r.date ? moment(r.date).format("YYYY/MM/DD") : "",
      toCompany: partyMap[r.party] || r.party || r.description || "",
      discription: r.description || "",
      userBy: userMap[r.user] || userMap[String(r.user)] || r.user || "",
    }));
    return res.json({ status: true, Data, TotalItems: Data.length });
  } catch (error) {
    return res.status(500).json({ status: false, message: error.message });
  }
});

reportRouter.post("/report/outstanding", authenticateToken, async (req, res) => {
  const companyId = await resolveReportCompanyId(req);
  if (!companyId || companyId <= 0) {
    return res.status(201).json({ status: true, Data: [], message: "No records found" });
  }

  const post = req.body;

  if (!post || Object.keys(post).length === 0) {
    return res.status(400).json({ error: "Request body is empty" });
  }

  try {
    const filterParams = [];

    let party = "";
    if (post.party && post.party !== "" && post.party !== "0" && post.party !== 0) {
      party = " AND o.party = ?";
      filterParams.push(post.party);
    }

    const invoiceNo = post.invoiceno || post.invoice || "";
    let invoice = "";
    if (invoiceNo !== "") {
      invoice = " AND o.invoiceno LIKE ?";
      filterParams.push(`%${invoiceNo}%`);
    }

    let dateFilter = "";
    if (post.from || post.to) {
      const from = post.from && moment(post.from, "YYYY-MM-DD").isValid()
        ? moment(post.from, "YYYY-MM-DD").format("YYYY-MM-DD")
        : "2010-01-01";
      const to = post.to && moment(post.to, "YYYY-MM-DD").isValid()
        ? moment(post.to, "YYYY-MM-DD").format("YYYY-MM-DD")
        : "2050-12-31";
      dateFilter = " AND o.date BETWEEN ? AND ?";
      filterParams.push(from, to);
    }

    let query = "";
    let queryParams = [];
    const type = post.type;
    const userId = Number(post.userid ?? buildUserContext(req).userId) || 0;

    const saleSelect = `SELECT o.id, o.entryno, o.type, o.invoiceno, p.name, p.name AS party_name, o.reference,
                                 o.company AS company_id, c.name AS company_name, c.shortcutName AS company_code,
                                 DATE_FORMAT(o.invoicedate, '%d-%m-%Y') AS invoicedate,
                                 DATE_FORMAT(o.date, '%d-%m-%Y') AS date,
                                 DATE_FORMAT(o.duedate, '%d-%m-%Y') AS due_date,
                                 o.terms,
                                 COALESCE(SUM(dp.polish_pcs), 0) AS pcs,
                                 COALESCE(SUM(dp.polish_carat), 0) AS carat,
                                 o.final_amount,
                                 o.paid_amount,
                                 o.due_amount`;
    const saleFrom = `FROM dai_outward o
                         LEFT JOIN dai_party p ON o.party = p.id AND p.company = ?
                         LEFT JOIN company c ON o.company = c.id
                         LEFT JOIN dai_product dp ON FIND_IN_SET(dp.id, o.products) AND dp.company = ?`;
    const saleGroupBy = `GROUP BY o.id, o.entryno, o.type, o.invoiceno, p.name, o.reference, o.company, c.name, c.shortcutName, o.invoicedate, o.date, o.duedate, o.terms, o.final_amount, o.paid_amount, o.due_amount
                         ORDER BY o.date DESC, o.id DESC`;

    if (type === "sale") {
      const userFilter = (userId === 16 || userId === 1) ? "" : " AND o.user != 16";
      query = `${saleSelect}
                         ${saleFrom}
                         WHERE o.company = ?
                         AND (o.deleted = 0 OR o.deleted IS NULL)
                         AND o.type IN ('sale', 'export')
                         AND o.status IN ('on_sale', 'on_export')
                         AND o.due_amount > 0
                         ${userFilter}
                         ${party} ${invoice} ${dateFilter}
                         ${saleGroupBy}`;
      queryParams = [companyId, companyId, companyId, ...filterParams];
    } else if (type === "purchase") {
      const userFilter = (userId === 16 || userId === 1) ? "" : " AND o.user != 16";
      query = `SELECT o.id, o.entryno, o.inward_type as type, o.invoiceno, p.name, p.name AS party_name, o.reference,
                                 o.company AS company_id, c.name AS company_name, c.shortcutName AS company_code,
                                 DATE_FORMAT(o.invoicedate, '%d-%m-%Y') AS invoicedate,
                                 DATE_FORMAT(o.date, '%d-%m-%Y') AS date,
                                 DATE_FORMAT(o.duedate, '%d-%m-%Y') AS due_date,
                                 o.terms,
                                 o.pcs,
                                 o.carat,
                                 o.final_amount,
                                 o.paid_amount,
                                 o.due_amount
                         FROM dai_inward o
                         LEFT JOIN dai_party p ON o.party = p.id AND p.company = ?
                         LEFT JOIN company c ON o.company = c.id
                         WHERE o.company = ?
                         AND o.inward_type IN ('purchase', 'import')
                         AND (o.deleted = 0 OR o.deleted IS NULL)
                         AND o.due_amount > 0
                         ${userFilter}
                         ${party} ${invoice} ${dateFilter}
                         ORDER BY o.date DESC, o.id DESC`;
      queryParams = [companyId, companyId, ...filterParams];
    }

    connection.query(query, queryParams, (error, data) => {
      if (error) {
        console.error("GET /report/outstanding query error:", error);
        return res.status(500).json({
          status: false,
          message: "Unable to generate outstanding report.",
        });
      }

      if (data && data.length > 0) {
        res.status(200).json({ status: true, Data: data });
      } else {
        res.status(200).json({ status: true, Data: [] });
      }
    });
  } catch (error) {
    console.error("GET /report/outstanding handler exception:", error);
    res.status(500).json({ status: false, message: "Unable to generate outstanding report." });
  }
});


reportRouter.post("/report/outstandingRecords", authenticateToken, async (req, res) => {
  const companyId = await resolveReportCompanyId(req);
  if (!companyId || companyId <= 0) {
    return res.status(404).json({ status: false, message: "No records found" });
  }

  const { id, type } = req.body;

  if (!id || !type) {
    return res.status(400).json({ error: "Missing required fields: id or type" });
  }

  try {
    let query = "";
    let idQuery = "";

    const normalizedType = String(type || "").toLowerCase();
    if (normalizedType === "sale" || normalizedType === "export") {
      idQuery = "AND sale_id = ?";
      query = `SELECT o.id, o.entryno, o.type, o.invoiceno, p.name, p.name AS party_name, o.reference,
                      o.company AS company_id, c.name AS company_name, c.shortcutName AS company_code,
                      DATE_FORMAT(o.invoicedate, '%d-%m-%Y') AS invoicedate, 
                      DATE_FORMAT(o.date, '%d-%m-%Y') AS date, 
                      DATE_FORMAT(o.duedate, '%d-%m-%Y') AS due_date, 
                      o.terms, 
                      o.final_amount,
                      o.paid_amount,
                      o.due_amount                                
               FROM dai_outward o
               LEFT JOIN dai_party p ON o.party = p.id AND p.company = ?
               LEFT JOIN company c ON o.company = c.id
               WHERE o.id = ? AND o.company = ? AND (o.deleted = 0 OR o.deleted IS NULL)`;
    } else if (normalizedType === "purchase" || normalizedType === "import") {
      idQuery = "AND purchase_id = ?";
      query = `SELECT o.id, o.entryno, o.inward_type as type, o.invoiceno, p.name, p.name AS party_name, o.reference,
                      o.company AS company_id, c.name AS company_name, c.shortcutName AS company_code,
                      DATE_FORMAT(o.invoicedate, '%d-%m-%Y') AS invoicedate, 
                      DATE_FORMAT(o.date, '%d-%m-%Y') AS date, 
                      DATE_FORMAT(o.duedate, '%d-%m-%Y') AS due_date, 
                      o.terms, 
                      o.final_amount,
                      o.paid_amount,
                      o.due_amount                                
               FROM dai_inward o
               LEFT JOIN dai_party p ON o.party = p.id AND p.company = ?
               LEFT JOIN company c ON o.company = c.id
               WHERE o.id = ? AND o.company = ? AND (o.deleted = 0 OR o.deleted IS NULL)`;
    } else {
      return res.status(400).json({ error: "Invalid type. Allowed values: sale, purchase, export, import" });
    }

    connection.query(query, [companyId, id, companyId], (error, data) => {
      if (error) {
        return res.status(500).json({ status: false, message: "Error fetching data", error });
      }

      if (!data || data.length === 0) {
        return res.status(404).json({ status: false, message: "No records found" });
      }

      let pquery = `
        SELECT t.id, t.party, t.other_party, t.date, t.type, t.book, t.cheque, t.amount, t.description,
               t.under_subgroup, t.sale_id, t.purchase_id,
               DATE_FORMAT(t.date, '%d-%m-%Y') AS display_date,
               p.name AS party_name,
               p2.name AS other_party_name,
               sg.name AS account_name
        FROM acc_transaction t
        LEFT JOIN dai_party p ON (t.party = CAST(p.id AS CHAR) OR t.party = p.name) AND p.company = ?
        LEFT JOIN dai_party p2 ON (t.other_party = CAST(p2.id AS CHAR) OR t.other_party = p2.name) AND p2.company = ?
        LEFT JOIN acc_subgroup sg ON t.under_subgroup = sg.id AND (sg.company = ? OR sg.company IS NULL)
        WHERE (t.is_deleted = 0 OR t.is_deleted IS NULL) AND (t.deleted = 0 OR t.deleted IS NULL) AND t.company = ? ${idQuery}
        ORDER BY t.date ASC, t.id ASC`;

      connection.query(pquery, [companyId, companyId, companyId, companyId, id], (error, pdata) => {
        if (error) {
          return res.status(500).json({ status: false, message: "Error fetching transaction data", error });
        }

        data[0].records = pdata && pdata.length > 0 ? pdata : [];
        return res.status(200).json({ status: true, data: data[0] });
      });
    });
  } catch (error) {
    res.status(500).json({ status: false, message: "Server error", error: error.message });
  }
});

const reportQuery = (sql, values = []) => new Promise((resolve, reject) => {
  connection.query(sql, values, (error, rows) => (error ? reject(error) : resolve(rows)));
});

const getOutstandingTable = (type) => {
  if (["sale", "export"].includes(String(type).toLowerCase())) {
    return { table: "dai_outward", linkColumn: "sale_id", paymentType: "cr" };
  }
  if (["purchase", "import"].includes(String(type).toLowerCase())) {
    return { table: "dai_inward", linkColumn: "purchase_id", paymentType: "dr" };
  }
  return null;
};

// Update only the header discount/charge values for one outstanding entry.
reportRouter.post("/report/outstanding/charge", authenticateToken, async (req, res) => {
  const companyId = await resolveReportCompanyId(req);
  if (!companyId || companyId <= 0) return res.status(404).json({ status: false, message: "Entry not found" });

  const { id, type } = req.body || {};
  const target = getOutstandingTable(type);
  if (!id || !target) return res.status(400).json({ status: false, message: "Invalid entry" });

  try {
    const rows = await reportQuery(`SELECT * FROM ${target.table} WHERE id = ? AND company = ? AND (deleted = 0 OR deleted IS NULL)`, [id, companyId]);
    if (!rows.length) return res.status(404).json({ status: false, message: "Entry not found" });

    const row = rows[0];
    // Recover the pre-discount amount so changing a charge does not compound it.
    const baseAmount = (Number(row.final_amount) || 0) - (Number(row.charge) || 0)
      + (Number(row.less_amount) || 0) + (Number(row.other_less_amount) || 0);
    const lessPercent = Number(req.body.lessPercent) || 0;
    const otherLessPercent = Number(req.body.otherLessPercent) || 0;
    const extraCharge = Number(req.body.extraCharge) || 0;
    const lessAmount = baseAmount * lessPercent / 100;
    const afterLess = baseAmount - lessAmount;
    const otherLessAmount = afterLess * otherLessPercent / 100;
    const finalAmount = afterLess - otherLessAmount + extraCharge;
    const paidAmount = Number(row.paid_amount) || 0;
    const dueAmount = finalAmount - paidAmount;

    await reportQuery(
      `UPDATE ${target.table}
       SET less_percent = ?, less_amount = ?, other_less_percent = ?, other_less_amount = ?,
           charge = ?, final_amount = ?, due_amount = ?
       WHERE id = ? AND company = ?`,
      [lessPercent, lessAmount, otherLessPercent, otherLessAmount, extraCharge, finalAmount, dueAmount, id, companyId],
    );
    return res.json({ status: true, message: "Charge updated successfully", data: { finalAmount, paidAmount, dueAmount } });
  } catch (error) {
    return res.status(500).json({ status: false, message: error.message });
  }
});

// Add one payment installment and keep the outstanding header totals in sync.
reportRouter.post("/report/outstanding/installment", authenticateToken, async (req, res) => {
  const companyId = await resolveReportCompanyId(req);
  if (!companyId || companyId <= 0) return res.status(400).json({ status: false, message: "Valid entry and amount are required" });

  const {
    id,
    type,
    date,
    book = "",
    cheque = "",
    description = "",
    other_party = "",
    otherParty = "",
  } = req.body || {};
  const otherPartyValue = other_party || otherParty || "";
  const amount = Number(req.body?.amount) || 0;
  const target = getOutstandingTable(type);
  if (!id || !target || amount <= 0) return res.status(400).json({ status: false, message: "Valid entry and amount are required" });

  try {
    const result = await helper.runInTransaction(async (q) => {
      const rows = await q(`SELECT * FROM ${target.table} WHERE id = ? AND company = ? AND (deleted = 0 OR deleted IS NULL) FOR UPDATE`, [id, companyId]);
      if (!rows.length) throw new Error("Entry not found");
      const row = rows[0];
      const dueAmount = Number(row.due_amount) || 0;
      if (amount > dueAmount) throw new Error("Payment cannot exceed due amount");

      await q(
        `INSERT INTO acc_transaction (party, other_party, date, type, book, cheque, amount, description, ${target.linkColumn}, company)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          row.party,
          otherPartyValue,
          date || new Date().toISOString().slice(0, 10),
          target.paymentType,
          book,
          cheque,
          amount,
          description,
          id,
          companyId,
        ],
      );
      const paidAmount = (Number(row.paid_amount) || 0) + amount;
      const remainingDue = (Number(row.final_amount) || 0) - paidAmount;
      await q(`UPDATE ${target.table} SET paid_amount = ?, due_amount = ? WHERE id = ? AND company = ?`, [paidAmount, remainingDue, id, companyId]);

      return { paidAmount, dueAmount: remainingDue };
    });

    return res.json({ status: true, message: "Installment saved successfully", data: result });
  } catch (error) {
    return res.status(500).json({ status: false, message: error.message });
  }
});

module.exports = reportRouter;
