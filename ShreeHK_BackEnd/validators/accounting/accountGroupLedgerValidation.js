const { toCents, centsToNumber } = require("../../utils/moneyMath.js");
const { validateGstinAndState } = require("../../services/accounting/gstService.js");

const VALID_NATURES = new Set(["Asset", "Liability", "Income", "Expense"]);

function validateGroupPayload(body = {}) {
  const id = body.id ? parseInt(body.id, 10) : 0;
  const name = String(body.name || "").trim();
  const parentId = body.parent_id != null && body.parent_id !== "" ? parseInt(body.parent_id, 10) : null;
  const nature = String(body.nature || "").trim();

  if (!name) return { ok: false, error: "Group name is required" };
  if (parentId !== null && (!Number.isFinite(parentId) || parentId <= 0)) {
    return { ok: false, error: "Invalid parent_id" };
  }
  if (!parentId && !VALID_NATURES.has(nature)) {
    return { ok: false, error: "Nature must be Asset, Liability, Income, or Expense" };
  }
  if (nature && !VALID_NATURES.has(nature)) {
    return { ok: false, error: "Invalid nature" };
  }

  return { ok: true, data: { id, name, parentId, nature: nature || null } };
}

function validateLedgerPayload(body = {}) {
  const id = body.id ? parseInt(body.id, 10) : 0;
  const name = String(body.name || "").trim();
  const groupId = parseInt(body.group_id, 10);
  const code = body.code != null ? String(body.code).trim() : null;
  const partyId = body.party_id != null && body.party_id !== "" ? parseInt(body.party_id, 10) : null;

  if (!name) return { ok: false, error: "Ledger name is required" };
  if (!Number.isFinite(groupId) || groupId <= 0) {
    return { ok: false, error: "Account group (group_id) is required" };
  }

  const drCents = toCents(body.opening_debit ?? 0);
  const crCents = toCents(body.opening_credit ?? 0);
  if (drCents < 0n || crCents < 0n) {
    return { ok: false, error: "Opening balance cannot be negative" };
  }
  if (drCents > 0n && crCents > 0n) {
    return { ok: false, error: "Opening balance cannot have both Debit and Credit > 0" };
  }

  let gstInfo = { gstin: null, state_code: null };
  try {
    gstInfo = validateGstinAndState(body.gstin, body.state_code);
  } catch (e) {
    return { ok: false, error: e.message };
  }

  const rawIfsc = body.bank_ifsc != null ? String(body.bank_ifsc).trim().toUpperCase() : "";
  if (rawIfsc && rawIfsc.length !== 11) {
    return { ok: false, error: "bank_ifsc must be 11 characters when provided" };
  }

  return {
    ok: true,
    data: {
      id,
      name,
      groupId,
      code,
      partyId: Number.isFinite(partyId) && partyId > 0 ? partyId : null,
      creditLimit: Math.max(0, centsToNumber(toCents(body.credit_limit || 0))),
      creditDays: Math.max(0, parseInt(body.credit_days, 10) || 0),
      gstin: gstInfo.gstin,
      stateCode: gstInfo.state_code,
      stateName: body.state_name ? String(body.state_name).trim().slice(0, 60) : null,
      maintainBillByBill: body.maintain_bill_by_bill ? 1 : 0,
      bankName: body.bank_name ? String(body.bank_name).trim().slice(0, 120) : null,
      bankAccountNo: body.bank_account_no ? String(body.bank_account_no).trim().slice(0, 64) : null,
      bankIfsc: rawIfsc || null,
      bankBranch: body.bank_branch ? String(body.bank_branch).trim().slice(0, 120) : null,
      openingDebit: centsToNumber(drCents),
      openingCredit: centsToNumber(crCents),
      hasOpening: body.opening_debit !== undefined || body.opening_credit !== undefined,
    },
  };
}

function validateOpeningBalancePayload(body = {}) {
  const ledgerId = parseInt(body.ledger_id, 10);
  const drCents = toCents(body.opening_debit ?? 0);
  const crCents = toCents(body.opening_credit ?? 0);

  if (!Number.isFinite(ledgerId) || ledgerId <= 0) {
    return { ok: false, error: "Valid ledger_id is required" };
  }
  if (drCents < 0n || crCents < 0n) {
    return { ok: false, error: "Opening balance cannot be negative" };
  }
  if (drCents > 0n && crCents > 0n) {
    return { ok: false, error: "Opening balance cannot have both Debit and Credit > 0" };
  }

  return {
    ok: true,
    data: {
      ledgerId,
      openingDebit: centsToNumber(drCents),
      openingCredit: centsToNumber(crCents),
    },
  };
}

module.exports = {
  validateGroupPayload,
  validateLedgerPayload,
  validateOpeningBalancePayload,
};
