const { getPermissionsForRoll, isSuperAdminRoll } = require("../permissionHelper.js");

const PERM_RULES = {
  vouchers: {
    view: ["accounting.vouchers_view", "accounting.vouchers_write", "accounting.transactions"],
    write: ["accounting.vouchers_write"],
  },
  ledgers: {
    view: ["accounting.ledgers_view", "accounting.ledgers_write", "accounting.group"],
    write: ["accounting.ledgers_write"],
  },
  reports: {
    view: ["accounting.reports_view", "accounting.transactions", "accounting.party_report"],
    write: ["accounting.reports_view"],
  },
};

function requireAccountingPerm(domain, mode = "view") {
  return async (req, res, next) => {
    try {
      const rollId = req.user?.roll;
      if (isSuperAdminRoll(rollId)) return next();
      const perms = await getPermissionsForRoll(rollId);
      if (perms.includes("all")) return next();
      const allowed = PERM_RULES[domain]?.[mode] || [];
      if (allowed.some((k) => perms.includes(k))) return next();
      return res.status(403).json({ status: false, error: `Permission denied (${domain}.${mode})` });
    } catch (err) {
      return res.status(500).json({ status: false, error: err.message });
    }
  };
}

module.exports = { requireAccountingPerm };
