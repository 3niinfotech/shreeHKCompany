const helper = require("../../helper.js");
const repo = require("../../repositories/accounting/accountGroupLedgerRepository.js");
const { logAuditInTx } = require("../auditIntegration.js");

function buildGroupTree(rows = []) {
  const byId = new Map();
  const roots = [];

  for (const row of rows) {
    byId.set(Number(row.id), { ...row, children: [] });
  }
  for (const row of rows) {
    const node = byId.get(Number(row.id));
    const pid = row.parent_id != null ? Number(row.parent_id) : null;
    if (pid && byId.has(pid)) {
      byId.get(pid).children.push(node);
    } else {
      roots.push(node);
    }
  }
  return roots;
}

function wouldCreateCycle(rows, groupId, targetParentId) {
  if (!groupId || !targetParentId) return false;
  if (Number(groupId) === Number(targetParentId)) return true;
  const parentMap = new Map(rows.map((r) => [Number(r.id), r.parent_id ? Number(r.parent_id) : null]));
  let curr = Number(targetParentId);
  const visited = new Set();
  while (curr && !visited.has(curr)) {
    if (curr === Number(groupId)) return true;
    visited.add(curr);
    curr = parentMap.get(curr) || null;
  }
  return false;
}

async function getGroupTree(companyId) {
  return helper.runInTransaction(async (q) => {
    await repo.seedDefaultGroups(companyId, q);
    const flat = await repo.getGroupsByCompany(companyId, q);
    return { flat, tree: buildGroupTree(flat) };
  });
}

async function saveGroup(data, companyId) {
  return helper.runInTransaction(async (q) => {
    await repo.seedDefaultGroups(companyId, q);
    const allGroups = await repo.getGroupsByCompany(companyId, q);

    let resolvedNature = data.nature;
    if (data.parentId) {
      const parent = allGroups.find((g) => Number(g.id) === Number(data.parentId));
      if (!parent) {
        const err = new Error("Parent group not found for this company");
        err.statusCode = 404;
        throw err;
      }
      resolvedNature = data.nature || parent.nature;
    }

    if (data.id > 0) {
      const existing = allGroups.find((g) => Number(g.id) === Number(data.id));
      if (!existing) {
        const err = new Error("Group not found or access denied");
        err.statusCode = 404;
        throw err;
      }
      if (wouldCreateCycle(allGroups, data.id, data.parentId)) {
        const err = new Error("Invalid parent group: circular hierarchy is not allowed");
        err.statusCode = 400;
        throw err;
      }
      const nextNature = existing.is_system ? existing.nature : resolvedNature;
      await repo.updateGroup(
        { id: data.id, name: data.name, parentId: data.parentId, nature: nextNature, companyId },
        q
      );
      await logAuditInTx(q, {
        actionType: "UPDATE",
        moduleName: "Account Group",
        recordId: data.id,
        recordReference: data.name,
        oldValue: existing,
        newValue: { id: data.id, name: data.name, parent_id: data.parentId, nature: nextNature },
        companyId,
      });
      return { id: data.id, message: "Group updated" };
    }

    const insertId = await repo.insertGroup(
      { name: data.name, parentId: data.parentId, nature: resolvedNature, companyId },
      q
    );
    await logAuditInTx(q, {
      actionType: "CREATE",
      moduleName: "Account Group",
      recordId: insertId,
      recordReference: data.name,
      newValue: { id: insertId, name: data.name, parent_id: data.parentId, nature: resolvedNature },
      companyId,
    });
    return { id: insertId, message: "Group created" };
  });
}

async function deleteGroup(id, companyId, userId) {
  return helper.runInTransaction(async (q) => {
    const existing = await repo.getGroupById(id, companyId, q);
    if (!existing) {
      const err = new Error("Group not found or access denied");
      err.statusCode = 404;
      throw err;
    }
    if (Number(existing.is_system) === 1) {
      const err = new Error("System groups cannot be deleted");
      err.statusCode = 400;
      throw err;
    }
    const childCount = await repo.countChildGroups(id, companyId, q);
    if (childCount > 0) {
      const err = new Error("Cannot delete group with active sub-groups");
      err.statusCode = 400;
      throw err;
    }
    const ledgerCount = await repo.countLedgersInGroup(id, companyId, q);
    if (ledgerCount > 0) {
      const err = new Error("Cannot delete group with active ledgers");
      err.statusCode = 400;
      throw err;
    }

    await repo.softDeleteGroup(id, companyId, userId, q);
    await logAuditInTx(q, {
      actionType: "DELETE",
      moduleName: "Account Group",
      recordId: id,
      recordReference: existing.name,
      oldValue: existing,
      companyId,
    });
    return { message: "Group deleted" };
  });
}

async function listLedgers(companyId, yearId) {
  return repo.getLedgersByCompany(companyId, yearId);
}

async function saveLedger(data, companyId, yearId) {
  return helper.runInTransaction(async (q) => {
    const grp = await repo.getGroupById(data.groupId, companyId, q);
    if (!grp) {
      const err = new Error("Selected Account Group does not belong to this company");
      err.statusCode = 400;
      throw err;
    }

    let ledgerId = data.id;
    if (ledgerId > 0) {
      const existing = await repo.getLedgerById(ledgerId, companyId, q);
      if (!existing) {
        const err = new Error("Ledger not found or access denied");
        err.statusCode = 404;
        throw err;
      }
      await repo.updateLedger(
        { id: ledgerId, companyId, groupId: data.groupId, name: data.name, code: data.code, partyId: data.partyId, creditLimit: data.creditLimit, creditDays: data.creditDays, gstin: data.gstin, stateCode: data.stateCode, stateName: data.stateName, maintainBillByBill: data.maintainBillByBill, bankName: data.bankName, bankAccountNo: data.bankAccountNo, bankIfsc: data.bankIfsc, bankBranch: data.bankBranch },
        q
      );
      await logAuditInTx(q, {
        actionType: "UPDATE",
        moduleName: "Ledger Master",
        recordId: ledgerId,
        recordReference: data.name,
        oldValue: existing,
        newValue: { id: ledgerId, group_id: data.groupId, name: data.name, code: data.code },
        companyId,
      });
    } else {
      ledgerId = await repo.insertLedger(
        { companyId, groupId: data.groupId, name: data.name, code: data.code, partyId: data.partyId, creditLimit: data.creditLimit, creditDays: data.creditDays, gstin: data.gstin, stateCode: data.stateCode, stateName: data.stateName, maintainBillByBill: data.maintainBillByBill, bankName: data.bankName, bankAccountNo: data.bankAccountNo, bankIfsc: data.bankIfsc, bankBranch: data.bankBranch },
        q
      );
      await logAuditInTx(q, {
        actionType: "CREATE",
        moduleName: "Ledger Master",
        recordId: ledgerId,
        recordReference: data.name,
        newValue: { id: ledgerId, group_id: data.groupId, name: data.name, code: data.code },
        companyId,
      });
    }

    if (data.hasOpening && Number(yearId) > 0) {
      await repo.upsertOpeningBalance(
        {
          companyId,
          yearId: Number(yearId),
          ledgerId,
          openingDebit: data.openingDebit,
          openingCredit: data.openingCredit,
        },
        q
      );
    }

    return { id: ledgerId, message: data.id > 0 ? "Ledger updated" : "Ledger created" };
  });
}

async function deleteLedger(id, companyId, userId) {
  return helper.runInTransaction(async (q) => {
    const existing = await repo.getLedgerById(id, companyId, q);
    if (!existing) {
      const err = new Error("Ledger not found or access denied");
      err.statusCode = 404;
      throw err;
    }
    if (Number(existing.is_system) === 1) {
      const err = new Error("System ledgers cannot be deleted");
      err.statusCode = 400;
      throw err;
    }
    await repo.softDeleteLedger(id, companyId, userId, q);
    await logAuditInTx(q, {
      actionType: "DELETE",
      moduleName: "Ledger Master",
      recordId: id,
      recordReference: existing.name,
      oldValue: existing,
      companyId,
    });
    return { message: "Ledger deleted" };
  });
}

async function saveOpeningBalance(data, companyId, yearId) {
  if (!Number(yearId) || Number(yearId) <= 0) {
    const err = new Error("Valid Financial Year (year_id) is required");
    err.statusCode = 400;
    throw err;
  }
  return helper.runInTransaction(async (q) => {
    const ledger = await repo.getLedgerById(data.ledgerId, companyId, q);
    if (!ledger) {
      const err = new Error("Ledger not found or access denied");
      err.statusCode = 404;
      throw err;
    }
    await repo.upsertOpeningBalance(
      {
        companyId,
        yearId: Number(yearId),
        ledgerId: data.ledgerId,
        openingDebit: data.openingDebit,
        openingCredit: data.openingCredit,
      },
      q
    );
    await logAuditInTx(q, {
      actionType: "UPDATE",
      moduleName: "Ledger Opening Balance",
      recordId: data.ledgerId,
      recordReference: `${ledger.name} (FY ${yearId})`,
      newValue: { year_id: Number(yearId), opening_debit: data.openingDebit, opening_credit: data.openingCredit },
      companyId,
    });
    return { message: "Opening balance saved" };
  });
}

module.exports = {
  getGroupTree,
  saveGroup,
  deleteGroup,
  listLedgers,
  saveLedger,
  deleteLedger,
  saveOpeningBalance,
};
