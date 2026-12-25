const helper = require("../../helper.js");
const advanceRepository = require("../../repositories/accounting/advancePaymentRepository.js");
const { logAudit } = require("../auditIntegration.js");

/**
 * Fetch advance payment records for a tenant company
 * @param {number} companyId
 * @param {{ limit?: number, offset?: number }} [pagination]
 */
async function getAdvancePayments(companyId, pagination = {}) {
  const limit = Math.max(1, parseInt(pagination.limit, 10) || 100);
  const offset = Math.max(0, parseInt(pagination.offset, 10) || 0);

  if (!companyId || companyId <= 0) {
    return {
      status: 200,
      data: {
        message: "Advance Payment Data fetch Successfully",
        TotalItems: 0,
        Data: [],
      },
    };
  }

  const [totalItems, rows] = await Promise.all([
    advanceRepository.countAdvancePaymentsByCompany(companyId),
    advanceRepository.getAdvancePaymentsByCompany(companyId, limit, offset),
  ]);

  return {
    status: 200,
    data: {
      message: "Advance Payment Data fetch Successfully",
      TotalItems: totalItems,
      Data: rows || [],
    },
  };
}

/**
 * Create or Update an advance payment record
 * @param {Object} payload
 * @param {number} contextCompanyId
 * @param {Object} auditContext
 */
async function saveAdvancePayment(payload, contextCompanyId, auditContext = {}) {
  const {
    id,
    party,
    date,
    type,
    book,
    cheque,
    amount,
    use_amount,
    balance_amount,
    invoice,
    assign_date,
    description,
    company,
    user,
    isUpdate,
  } = payload;

  let oldValue = null;
  const numAmount = Number(amount || 0);
  const numUseAmount = Number(use_amount || 0);
  let computedBalance = Number((numAmount - numUseAmount).toFixed(2));
  let finalAmount = numAmount;
  let finalUseAmount = numUseAmount;

  const txResult = await helper.runInTransaction(async (q) => {
    if (isUpdate) {
      const existingRow = await advanceRepository.getAdvancePaymentByIdAndCompany(id, contextCompanyId, q);
      if (!existingRow) {
        return {
          status: 404,
          data: { error: "Advance record not found" },
        };
      }
      oldValue = existingRow;

      finalAmount =
        payload.amount !== undefined && payload.amount !== null && payload.amount !== ""
          ? Number(payload.amount)
          : Number(existingRow.amount || 0);
      finalUseAmount =
        payload.use_amount !== undefined && payload.use_amount !== null && payload.use_amount !== ""
          ? Number(payload.use_amount)
          : Number(existingRow.use_amount || 0);
      computedBalance = Number((finalAmount - finalUseAmount).toFixed(2));

      await advanceRepository.updateAdvancePayment({
        id,
        party,
        date,
        type,
        book,
        cheque,
        amount: finalAmount,
        use_amount: finalUseAmount,
        balance_amount: computedBalance,
        invoice,
        assign_date,
        description,
        company,
        user,
        contextCompanyId,
      }, q);
      return { savedId: id };
    }

    const insertId = await advanceRepository.insertAdvancePayment({
      party,
      date,
      type,
      book,
      cheque,
      amount: numAmount,
      use_amount: numUseAmount,
      balance_amount: computedBalance,
      invoice,
      assign_date,
      description,
      company,
      user,
    }, q);
    payload.id = insertId;
    return { savedId: insertId };
  });

  if (txResult?.status) {
    return txResult;
  }

  const newValue = {
    party,
    other_party: "",
    date,
    type,
    book,
    cheque,
    amount: finalAmount,
    use_amount: finalUseAmount,
    balance_amount: computedBalance,
    invoice,
    assign_date,
    description,
    company,
    user,
  };

  const savedId = isUpdate ? id : payload.id;

  logAudit({
    actionType: isUpdate ? "UPDATE" : "CREATE",
    moduleName: "Advance Payment",
    recordId: savedId,
    recordReference: String(description || amount || party || savedId || ""),
    oldValue: oldValue
      ? {
          record: oldValue,
          pageContext: { path: "/accounting/advance", label: "Advance Payment" },
        }
      : null,
    newValue: {
      record: { ...newValue, id: savedId },
      requestPath: "/advance-payment",
      requestMethod: "POST",
      pageContext: {
        path: auditContext.pagePath || "/accounting/advance",
        label: auditContext.pageLabel || "Advance Payment",
      },
    },
    companyId: contextCompanyId,
    description: isUpdate
      ? `Advance Payment updated — ${description || amount || savedId}`
      : `Advance Payment created — ${description || amount || party}`,
  }).catch(() => {});

  return {
    status: isUpdate ? 200 : 201,
    data: {
      message: isUpdate ? "Advance payment updated successfully!" : "Advance payment created successfully!",
      Data: {
        id: savedId,
        party,
        date,
        type,
        cheque,
        amount,
        use_amount,
        balance_amount,
        invoice,
        assign_date,
        book,
        description,
        company,
        user,
      },
    },
  };
}

/**
 * Delete an advance payment record
 * @param {number} id
 * @param {number} companyId
 * @param {Object} auditContext
 */
async function deleteAdvancePayment(id, companyId, auditContext = {}, userId = null) {
  const txResult = await helper.runInTransaction(async (q) => {
    const oldRow = await advanceRepository.getAdvancePaymentFullByIdAndCompany(id, companyId, q);
    if (!oldRow) {
      return {
        status: 404,
        data: { error: "Advance record not found" },
      };
    }

    await advanceRepository.deleteAdvancePaymentByIdAndCompany(id, companyId, userId, q);
    return { oldRow };
  });

  if (txResult?.status) {
    return txResult;
  }
  const { oldRow } = txResult;

  logAudit({
    actionType: "DELETE",
    moduleName: "Advance Payment",
    recordId: id,
    recordReference: String(oldRow?.description || oldRow?.amount || id),
    oldValue: {
      record: oldRow,
      requestPath: "/advance-delete",
      requestMethod: "DELETE",
      pageContext: {
        path: auditContext.pagePath || "/accounting/advance",
        label: auditContext.pageLabel || "Advance Payment",
      },
    },
    companyId,
    description: `Advance Payment deleted — #${id}`,
  }).catch(() => {});

  return {
    status: 201,
    data: { message: "Advance-Payment deleted successfully" },
  };
}

/**
 * Fetch assigned invoice details with attached stones and transactions
 * @param {string|number} invoiceId
 * @param {'outward'|'inward'} type
 * @param {number} companyId
 */
async function getAssignedInvoice(invoiceId, type = "outward", companyId) {
  if (!companyId || companyId <= 0) {
    return {
      status: 200,
      data: { status: false, message: "Invalid company context", Data: null },
    };
  }

  if (!invoiceId) {
    return {
      status: 400,
      data: { status: false, message: "Missing invoiceId" },
    };
  }

  const result = await advanceRepository.getAssignedInvoiceDetails(invoiceId, type, companyId);
  return {
    status: 200,
    data: {
      status: true,
      message: "Assigned invoice fetched successfully",
      Data: result,
    },
  };
}

module.exports = {
  getAdvancePayments,
  saveAdvancePayment,
  deleteAdvancePayment,
  getAssignedInvoice,
};
