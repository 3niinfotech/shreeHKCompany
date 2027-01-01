const ALLOWED_GROUP_TYPES = new Set(["single", "box", "parcel", "pair", "all"]);
const PASSWORD_MASK_SENTINEL = "••••••••";

function toBoolean(value, fallback = false) {
  if (typeof value === "boolean") return value;
  if (value === 1 || value === "1" || value === "true") return true;
  if (value === 0 || value === "0" || value === "false") return false;
  return fallback;
}

function toNullableNumber(value) {
  if (value === "" || value === null || value === undefined) return null;
  const num = Number(value);
  return Number.isFinite(num) ? num : NaN;
}

function sanitizeCompanyIds(raw) {
  if (!Array.isArray(raw)) return [];
  const seen = new Set();
  const out = [];
  for (const item of raw) {
    const id = parseInt(item, 10);
    if (Number.isInteger(id) && id > 0 && !seen.has(id)) {
      seen.add(id);
      out.push(id);
    }
  }
  return out;
}

function sanitizeCompanyRemarkMap(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const out = {};
  for (const [key, val] of Object.entries(raw)) {
    const id = parseInt(key, 10);
    if (!Number.isInteger(id) || id <= 0) continue;
    const cleaned = String(val || "")
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9_-]/g, "")
      .slice(0, 30);
    if (cleaned) {
      out[String(id)] = cleaned;
    }
  }
  return out;
}

function sanitizeGroupTypes(raw) {
  if (!Array.isArray(raw) || !raw.length) return ["single"];
  const out = [];
  const seen = new Set();
  for (const item of raw) {
    const normalized = String(item || "").trim().toLowerCase();
    if (ALLOWED_GROUP_TYPES.has(normalized) && !seen.has(normalized)) {
      seen.add(normalized);
      out.push(normalized);
    }
  }
  return out.length ? out : ["single"];
}

function sanitizeLabs(raw) {
  if (!Array.isArray(raw)) return [];
  const seen = new Set();
  const out = [];
  for (const item of raw) {
    const cleaned = String(item || "").trim().toUpperCase().slice(0, 32);
    if (cleaned && !seen.has(cleaned)) {
      seen.add(cleaned);
      out.push(cleaned);
    }
  }
  return out;
}

function validateRapnetConfigPayload(body = {}) {
  const errors = [];

  const rapnet_id = String(body.rapnet_id || "").trim().slice(0, 100);
  const rapnet_username = String(body.rapnet_username || rapnet_id || "").trim().slice(0, 150);

  const rawPassword = body.rapnet_password == null ? "" : String(body.rapnet_password);
  const clear_password = toBoolean(body.clear_password, false);
  const hasNewPassword =
    !clear_password && rawPassword.trim() !== "" && rawPassword.trim() !== PASSWORD_MASK_SENTINEL;

  const rapnet_client_id = String(body.rapnet_client_id || "").trim().slice(0, 255);
  const rawClientSecret = body.rapnet_client_secret == null ? "" : String(body.rapnet_client_secret);
  const clear_client_secret = toBoolean(body.clear_client_secret, false);
  const hasNewClientSecret =
    !clear_client_secret && rawClientSecret.trim() !== "" && rawClientSecret.trim() !== PASSWORD_MASK_SENTINEL;

  const company_ids = sanitizeCompanyIds(body.company_ids);
  if (!company_ids.length) {
    errors.push("Select at least one company to synchronize.");
  }

  const min_carat = toNullableNumber(body.min_carat);
  const max_carat = toNullableNumber(body.max_carat);
  if (min_carat !== null && (Number.isNaN(min_carat) || min_carat < 0)) {
    errors.push("Min carat must be zero or positive.");
  }
  if (max_carat !== null && (Number.isNaN(max_carat) || max_carat < 0)) {
    errors.push("Max carat must be zero or positive.");
  }
  if (
    min_carat !== null &&
    max_carat !== null &&
    !Number.isNaN(min_carat) &&
    !Number.isNaN(max_carat) &&
    min_carat > max_carat
  ) {
    errors.push("Min carat cannot be greater than Max carat.");
  }

  const batchSizeRaw = body.batch_size == null ? 200 : Number(body.batch_size);
  if (!Number.isFinite(batchSizeRaw) || batchSizeRaw < 1 || batchSizeRaw > 200) {
    errors.push("Batch size must be between 1 and 200.");
  }

  const maxStonesRaw =
    body.max_stones_per_run === "" || body.max_stones_per_run === null || body.max_stones_per_run === undefined
      ? 100
      : Number(body.max_stones_per_run);
  if (!Number.isFinite(maxStonesRaw) || maxStonesRaw < 0 || maxStonesRaw > 5000) {
    errors.push("Max stones per run must be between 0 (all) and 5000.");
  }

  const intervalRaw = body.sync_interval_minutes == null ? 5 : Number(body.sync_interval_minutes);
  if (!Number.isFinite(intervalRaw) || intervalRaw < 1 || intervalRaw > 1440) {
    errors.push("Sync interval must be between 1 and 1440 minutes.");
  }

  const image_base_url = String(
    body.image_base_url || "https://www.shreehk.com/rapnet.php?sku="
  )
    .trim()
    .slice(0, 500);

  if (errors.length) {
    return { ok: false, errors };
  }

  return {
    ok: true,
    value: {
      rapnet_id,
      rapnet_username,
      new_password: hasNewPassword ? rawPassword.trim() : null,
      clear_password,
      rapnet_client_id,
      new_client_secret: hasNewClientSecret ? rawClientSecret.trim() : null,
      clear_client_secret,
      company_ids,
      company_remark_map: sanitizeCompanyRemarkMap(body.company_remark_map),
      group_types: sanitizeGroupTypes(body.group_types),
      min_carat,
      max_carat,
      labs: sanitizeLabs(body.labs),
      require_non_blank_lab: toBoolean(body.require_non_blank_lab, true),
      only_upload_permitted: toBoolean(body.only_upload_permitted, true),
      only_pending_upload: toBoolean(body.only_pending_upload, true),
      include_memo_as_m: toBoolean(body.include_memo_as_m, true),
      remove_unavailable_via_rest: toBoolean(body.remove_unavailable_via_rest, true),
      replace_all: toBoolean(body.replace_all, false),
      batch_size: Math.round(batchSizeRaw),
      max_stones_per_run: Math.round(maxStonesRaw),
      sync_interval_minutes: Math.round(intervalRaw),
      image_base_url,
    },
  };
}

function validatePreviewFilters(body = {}, fallbackConfig = {}) {
  const company_ids =
    Array.isArray(body.company_ids) ? sanitizeCompanyIds(body.company_ids) : fallbackConfig.company_ids || [];
  const min_carat =
    body.min_carat !== undefined ? toNullableNumber(body.min_carat) : fallbackConfig.min_carat ?? null;
  const max_carat =
    body.max_carat !== undefined ? toNullableNumber(body.max_carat) : fallbackConfig.max_carat ?? null;

  return {
    company_ids,
    company_remark_map:
      body.company_remark_map !== undefined
        ? sanitizeCompanyRemarkMap(body.company_remark_map)
        : fallbackConfig.company_remark_map || {},
    group_types:
      body.group_types !== undefined
        ? sanitizeGroupTypes(body.group_types)
        : fallbackConfig.group_types || ["single"],
    min_carat: Number.isNaN(min_carat) ? null : min_carat,
    max_carat: Number.isNaN(max_carat) ? null : max_carat,
    labs: body.labs !== undefined ? sanitizeLabs(body.labs) : fallbackConfig.labs || [],
    require_non_blank_lab:
      body.require_non_blank_lab !== undefined
        ? toBoolean(body.require_non_blank_lab, true)
        : fallbackConfig.require_non_blank_lab ?? true,
    only_upload_permitted:
      body.only_upload_permitted !== undefined
        ? toBoolean(body.only_upload_permitted, true)
        : fallbackConfig.only_upload_permitted ?? true,
    only_pending_upload:
      body.only_pending_upload !== undefined
        ? toBoolean(body.only_pending_upload, true)
        : fallbackConfig.only_pending_upload ?? true,
    include_memo_as_m:
      body.include_memo_as_m !== undefined
        ? toBoolean(body.include_memo_as_m, true)
        : fallbackConfig.include_memo_as_m ?? true,
    remove_unavailable_via_rest:
      body.remove_unavailable_via_rest !== undefined
        ? toBoolean(body.remove_unavailable_via_rest, true)
        : fallbackConfig.remove_unavailable_via_rest ?? true,
  };
}

function validateClearAllPayload(body = {}) {
  const password = body.password == null ? "" : String(body.password).trim();
  if (!password) {
    return { ok: false, errors: ["Password is required to proceed."] };
  }
  return {
    ok: true,
    value: {
      password,
      resetLocalUploadFlags: toBoolean(body.reset_local_flags ?? body.resetLocalUploadFlags, true),
    },
  };
}

module.exports = {
  PASSWORD_MASK_SENTINEL,
  validateRapnetConfigPayload,
  validatePreviewFilters,
  validateClearAllPayload,
};
