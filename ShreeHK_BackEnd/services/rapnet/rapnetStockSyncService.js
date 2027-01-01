const connection = require("../../connection.js");
const helper = require("../../helper.js");
const { logAudit } = require("../auditIntegration.js");
const { encryptSecret, decryptSecret } = require("../lab/labCredentialVault.js");
const rapnetSyncRepo = require("../../repositories/rapnet/rapnetSyncRepository.js");
const {
  PASSWORD_MASK_SENTINEL,
  validateRapnetConfigPayload,
  validatePreviewFilters,
  validateClearAllPayload,
} = require("../../validators/rapnet/rapnetSyncValidation.js");

const RAPNET_AUTH_URL = "https://technet.rapaport.com/HTTP/Authenticate.aspx";
const RAPNET_UPLOAD_URL = "https://technet.rapaport.com/HTTP/Upload/Upload.aspx?Method=string";
const RAPNET_REST_AUTH_URL = "https://authztoken.api.rapaport.com/api/get";
const RAPNET_REST_LOTS_DELETE_URL = "https://technet.rapnetapis.com/diamondupdate/api/public/lots";
const DEFAULT_IMAGE_BASE_URL = "https://www.shreehk.com/rapnet.php?sku=";
const DEFAULT_BATCH_SIZE = 200;
const MAX_BATCH_SIZE = 200;
const MAX_RUN_ROWS = 5000;
const REST_TOKEN_TTL_MS = 6 * 60 * 60 * 1000; // 6 hours (RapNet tokens expire in 8-24h)

const RAPNET_CSV_HEADERS = [
  "Stock #",
  "Availability",
  "Shape",
  "Weight",
  "Color",
  "Clarity",
  "Cut Grade",
  "Polish",
  "Symmetry",
  "Fluorescence Intensity",
  "Fluorescence Color",
  "Measurements",
  "Lab",
  "Report #",
  "Treatment",
  "RapNet Price",
  "Rapnet Discount %",
  "Cash Price",
  "Cash Price Discount %",
  "Fancy Color",
  "Fancy Color Intensity",
  "Fancy Color Overtone",
  "Depth %",
  "Table %",
  "Girdle Thin",
  "Girdle Thick",
  "Girdle %",
  "Girdle Condition",
  "Culet Size",
  "Culet Condition",
  "Crown Height",
  "Crown Angle",
  "Pavilion Depth",
  "Pavilion Angle",
  "Laser Inscription",
  "Cert comment",
  "Country",
  "State",
  "City",
  "Is Matched Pair Separable",
  "Pair Stock #",
  "Allow RapLink Feed",
  "Parcel Stones",
  "Report Filename",
  "Diamond Image",
  "Sarine Loupe",
  "Trade Show",
  "Key to symbols",
  "Shade",
  "Star Length",
  "Center Inclusion",
  "Black Inclusion",
  "Milky",
  "Open Inclusion",
  "Member Comment",
  "Report Issue Date",
  "Report Type",
  "Lab Location",
  "Brand",
  "Seller Spec",
  "Eye Clean",
];

const SHAPES = [
  "Round",
  "Cushion",
  "Oval",
  "Heart",
  "Marquise",
  "Emerald",
  "Radiant",
  "Pear",
  "Asscher",
  "Princess",
  "Trilliant",
  "Rose",
  "Shield",
  "Square",
  "Other",
];

const FANCY_COLORS = [
  "Black",
  "Blue",
  "Brown",
  "Brown Pink",
  "Champagne",
  "Cognac",
  "Gray",
  "Green",
  "Orange",
  "Pink",
  "Pink Brown",
  "Purple",
  "Red",
  "Violet",
  "White",
  "Yellow",
];

let syncInFlight = false;
let syncStartedAt = null;
let cachedRestToken = { clientId: "", token: "", expiresAt: 0 };
let immediateSyncTimer = null;

function escapeCsvCell(value) {
  const str = value == null ? "" : String(value);
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

/**
 * Mirrors PHP RapHelper::getAvailability.
 */
function getRapnetAvailability(row) {
  const hold = Number(row.hold || 0);
  const hide = Number(row.hide || 0);
  const visibility = row.visibility == null ? 1 : Number(row.visibility);
  const boxId = row.box_id == null ? "" : String(row.box_id).trim();
  const parcelId = row.parcel_id == null ? "" : String(row.parcel_id).trim();
  const isRapnet = row.is_uploadrapnet == null ? 1 : Number(row.is_uploadrapnet);
  const outward = String(row.outward || "").trim().toLowerCase();

  if (
    hold === 1 ||
    hide === 1 ||
    visibility === 0 ||
    (boxId !== "" && boxId !== "0") ||
    (parcelId !== "" && parcelId !== "0") ||
    isRapnet === 0
  ) {
    return "NA";
  }
  if (outward === "memo" || outward === "consign") return "M";
  if (outward === "sale" || outward === "export" || outward === "transferred") return "NA";
  if (!outward) return "G";
  return "NA";
}

/**
 * Determines whether a stone should be UPLOADED to RapNet or REMOVED via REST DELETE.
 * When `remove_unavailable_via_rest` is enabled, Sold, Memo/Consign, Hold, Hidden,
 * Boxed/Parcelled, and unpermitted stones return `'REMOVE'`.
 */
function classifySyncAction(row, filters = {}) {
  const avail = getRapnetAvailability(row);
  if (filters.remove_unavailable_via_rest === false) {
    return "UPLOAD";
  }
  return avail === "G" ? "UPLOAD" : "REMOVE";
}

function mapRapnetShape(rawShape) {
  const lower = String(rawShape || "").trim().toLowerCase();
  if (!lower) return "";
  for (const candidate of SHAPES) {
    if (lower.includes(candidate.toLowerCase())) return candidate;
  }
  return "";
}

function mapRapnetColor(rawColor, rawIntensity) {
  const col = String(rawColor || "").trim();
  const inten = String(rawIntensity || "").trim();
  if (!col) return "";
  if (!inten) return col.charAt(0).toUpperCase();
  return col.charAt(0).toUpperCase() + col.slice(1);
}

function mapRapnetFancyColor(rawColor, rawIntensity) {
  const col = String(rawColor || "").trim().toLowerCase();
  const inten = String(rawIntensity || "").trim();
  if (!inten || !col) return "";
  let matched = "";
  for (const candidate of FANCY_COLORS) {
    if (col.includes(candidate.toLowerCase())) {
      matched = candidate;
    }
  }
  return matched;
}

/**
 * Resolves remark tag ('shreehk', 'sksm', override, or company shortcut).
 */
function resolveCompanyRemarkCode(companyRow, rawCompanyId, remarkMap = {}) {
  const idNum = Number(rawCompanyId);
  const override = remarkMap && idNum ? remarkMap[String(idNum)] : null;
  if (override && String(override).trim()) {
    return String(override).trim().toLowerCase();
  }

  const shortcut = String(companyRow?.shortcutName || "").trim().toLowerCase();
  const name = String(companyRow?.name || "").trim().toLowerCase();

  if (
    idNum === 1 ||
    shortcut === "shree" ||
    shortcut === "shreehk" ||
    name.includes("shree international")
  ) {
    return "shreehk";
  }
  if (idNum === 3 || shortcut === "sksm" || name.includes("s.k.s.m") || name.includes("sksm")) {
    return "sksm";
  }
  return shortcut || (idNum ? `company-${idNum}` : "");
}

function buildMemberComment(companyCode, remark) {
  const cleanCode = String(companyCode || "").trim();
  const cleanRemark = String(remark || "").trim();
  if (!cleanCode) return cleanRemark;
  if (!cleanRemark) return cleanCode;
  const lower = cleanRemark.toLowerCase();
  if (
    lower === cleanCode ||
    lower.startsWith(`${cleanCode} `) ||
    lower.startsWith(`${cleanCode}-`) ||
    lower.startsWith(`${cleanCode}|`)
  ) {
    return cleanRemark;
  }
  return `${cleanCode} - ${cleanRemark}`;
}

function buildImageUrl(baseUrl, sku) {
  if (!sku) return "";
  const template = String(baseUrl || DEFAULT_IMAGE_BASE_URL).trim() || DEFAULT_IMAGE_BASE_URL;
  if (template.includes("{sku}")) {
    return template.replace(/\{sku\}/g, encodeURIComponent(sku));
  }
  return `${template}${encodeURIComponent(sku)}`;
}

function buildRapnetCsvRow(row, companyCode, imageBaseUrl = DEFAULT_IMAGE_BASE_URL) {
  const color = String(row.main_color || row.color || "").trim();
  const intensity = String(row.intensity || "").trim();
  const sku = String(row.sku || "").trim();
  const pair = String(row.pair || "").trim();
  const location = String(row.location || "").trim();

  const cols = new Array(RAPNET_CSV_HEADERS.length).fill("");
  cols[0] = sku;
  cols[1] = getRapnetAvailability(row);
  cols[2] = mapRapnetShape(row.shape);
  cols[3] = row.polish_carat ?? "";
  cols[4] = mapRapnetColor(color, intensity);
  cols[5] = row.clarity || "";
  cols[6] = row.cut || "";
  cols[7] = row.polish || "";
  cols[8] = row.symmentry || "";
  cols[9] = row.f_intensity || "";
  cols[11] = row.mesurment || "";
  cols[12] = row.lab || "";
  cols[13] = row.report_no || "";
  cols[15] = row.rap_price ?? "";
  cols[19] = mapRapnetFancyColor(color, intensity);
  cols[20] = intensity;
  cols[21] = String(row.overtone || "").trim();
  cols[22] = String(row.depth_pc || "").trim();
  cols[23] = String(row.table_pc || "").trim();
  cols[36] = location;
  cols[38] = location;
  cols[39] = pair ? "TRUE" : "FALSE";
  cols[40] = pair;
  cols[42] = "1";
  cols[44] = buildImageUrl(imageBaseUrl, sku);
  cols[54] = buildMemberComment(companyCode, row.remark);

  return cols.map(escapeCsvCell).join(",");
}

function buildRapnetCsv(rows, companyMap, options = {}) {
  const remarkMap = options.remarkMap || {};
  const imageBaseUrl = options.imageBaseUrl || DEFAULT_IMAGE_BASE_URL;
  const headerLine = RAPNET_CSV_HEADERS.map(escapeCsvCell).join(",");
  const dataLines = rows.map((row) => {
    const code = resolveCompanyRemarkCode(companyMap.get(Number(row.company)), row.company, remarkMap);
    return buildRapnetCsvRow(row, code, imageBaseUrl);
  });
  return `${headerLine}\n${dataLines.join("\n")}`;
}

function presentSafeConfig(config) {
  if (!config) return null;
  const hasPassword = Boolean(config.rapnet_password_encrypted && decryptSecret(config.rapnet_password_encrypted));
  const hasClientSecret = Boolean(
    config.rapnet_client_secret_encrypted && decryptSecret(config.rapnet_client_secret_encrypted)
  );
  return {
    id: config.id,
    rapnet_id: config.rapnet_id,
    rapnet_username: config.rapnet_username,
    has_password: hasPassword,
    rapnet_password_masked: hasPassword ? PASSWORD_MASK_SENTINEL : "",
    rapnet_client_id: config.rapnet_client_id || "",
    has_client_secret: hasClientSecret,
    rapnet_client_secret_masked: hasClientSecret ? PASSWORD_MASK_SENTINEL : "",
    company_ids: config.company_ids,
    company_remark_map: config.company_remark_map,
    group_types: config.group_types,
    min_carat: config.min_carat,
    max_carat: config.max_carat,
    labs: config.labs,
    require_non_blank_lab: config.require_non_blank_lab,
    only_upload_permitted: config.only_upload_permitted,
    only_pending_upload: config.only_pending_upload,
    include_memo_as_m: config.include_memo_as_m,
    remove_unavailable_via_rest: config.remove_unavailable_via_rest,
    replace_all: config.replace_all,
    batch_size: config.batch_size,
    max_stones_per_run: config.max_stones_per_run,
    sync_interval_minutes: config.sync_interval_minutes,
    image_base_url: config.image_base_url,
    sync_status: config.sync_status,
    last_run_at: config.last_run_at,
    last_run_status: config.last_run_status,
    last_run_message: config.last_run_message,
    updated_at: config.updated_at,
  };
}

async function authenticateRapnet(username, password) {
  const body = new URLSearchParams({ Username: username, Password: password }).toString();
  const resp = await fetch(RAPNET_AUTH_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body,
  });
  const ticket = (await resp.text()).trim();
  if (!resp.ok || !ticket || /error|invalid|failed/i.test(ticket)) {
    throw new Error(`RapNet authentication failed (HTTP ${resp.status}): ${ticket || "Empty ticket"}`);
  }
  return ticket;
}

async function uploadRapnetCsv(ticket, csvString, replaceAll = false) {
  const nonEmptyLines = String(csvString || "")
    .split(/\r?\n/)
    .filter((line) => line.trim().length > 0);
  if (nonEmptyLines.length < 2) {
    throw new Error("Blank CSV upload blocked: at least 1 diamond row is required.");
  }

  const body = new URLSearchParams({
    UploadCSVString: csvString,
    ticket,
    ReplaceAll: replaceAll ? "true" : "false",
  }).toString();
  const resp = await fetch(RAPNET_UPLOAD_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body,
  });
  const text = (await resp.text()).trim();
  if (!resp.ok || /\bfailed\b/i.test(text)) {
    throw new Error(`RapNet upload failed (HTTP ${resp.status}): ${text || "Empty response"}`);
  }
  return text;
}

function extractRestTokenFromResponse(rawText) {
  const trimmed = String(rawText || "").trim();
  if (!trimmed) return "";
  if (!trimmed.startsWith("{") && !trimmed.startsWith("\"")) {
    return trimmed;
  }
  try {
    const parsed = JSON.parse(trimmed);
    if (typeof parsed === "string") return parsed.trim();
    if (parsed && typeof parsed === "object") {
      return String(
        parsed.access_token ||
          parsed.token ||
          parsed.jwt ||
          parsed.id_token ||
          parsed.Data ||
          parsed.data ||
          ""
      ).trim();
    }
  } catch (_) {
    return trimmed;
  }
  return "";
}

async function getRapnetRestAccessToken(clientId, clientSecret, forceRefresh = false) {
  const cleanId = String(clientId || "").trim();
  const cleanSecret = String(clientSecret || "").trim();
  if (!cleanId || !cleanSecret) {
    throw new Error("RapNet REST Client ID and Client Secret are required.");
  }

  if (
    !forceRefresh &&
    cachedRestToken.token &&
    cachedRestToken.clientId === cleanId &&
    cachedRestToken.expiresAt > Date.now() + 60000
  ) {
    return cachedRestToken.token;
  }

  const resp = await fetch(RAPNET_REST_AUTH_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: JSON.stringify({
      client_id: cleanId,
      client_secret: cleanSecret,
    }),
  });

  const rawText = await resp.text();
  if (!resp.ok) {
    throw new Error(`RapNet OAuth token failed (HTTP ${resp.status}): ${rawText || "Unauthorized"}`);
  }

  const token = extractRestTokenFromResponse(rawText);
  if (!token) {
    throw new Error(`RapNet OAuth token response was empty: ${rawText}`);
  }

  cachedRestToken = {
    clientId: cleanId,
    token,
    expiresAt: Date.now() + REST_TOKEN_TTL_MS,
  };
  return token;
}

function buildDeleteLotsPayload(skus) {
  const stockNumbers = [
    ...new Set((skus || []).map((s) => String(s || "").trim()).filter(Boolean)),
  ];
  return {
    clientRowIds: [],
    rapnetLotIds: [],
    stockNumbers,
  };
}

function isRestDeleteNotFoundResponse(status, respText) {
  return Number(status) === 404 && /no\s+diamonds?\s+(was|were)\s+found/i.test(String(respText || ""));
}

function parseRestDeleteCount(respText) {
  try {
    const parsed = JSON.parse(String(respText || ""));
    if (parsed && typeof parsed.totalDeleted === "number") {
      return parsed.totalDeleted;
    }
  } catch (_) {}
  return 0;
}

/**
 * Deletes lots from RapNet using `DeleteLotsListsDTO` (`DELETE /diamondupdate/api/public/lots`).
 * Treats HTTP 404 "No diamonds was found" as already absent on RapNet (non-fatal).
 */
async function deleteRapnetLotsViaRest(skus, clientId, clientSecret) {
  const payload = buildDeleteLotsPayload(skus);

  if (!payload.stockNumbers.length) {
    return "No valid SKUs in removal batch.";
  }

  const sendDelete = async (bearerToken) =>
    fetch(RAPNET_REST_LOTS_DELETE_URL, {
      method: "DELETE",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json",
        Authorization: `Bearer ${bearerToken}`,
      },
      body: JSON.stringify(payload),
    });

  let token = await getRapnetRestAccessToken(clientId, clientSecret, false);
  let resp = await sendDelete(token);

  if (resp.status === 401) {
    token = await getRapnetRestAccessToken(clientId, clientSecret, true);
    resp = await sendDelete(token);
  }

  const respText = (await resp.text()).trim();
  if (isRestDeleteNotFoundResponse(resp.status, respText)) {
    return JSON.stringify({
      totalDeleted: 0,
      notFound: { stockNumbers: payload.stockNumbers },
      message: "No diamonds found on RapNet (already absent)",
    });
  }
  if (!resp.ok) {
    throw new Error(`RapNet REST delete failed (HTTP ${resp.status}): ${respText || "Request failed"}`);
  }
  return respText || `Deleted ${payload.stockNumbers.length} lot(s) via REST`;
}

async function getSyncDashboardData(options = {}) {
  const [config, companies, availableLabs, recentLogs] = await Promise.all([
    rapnetSyncRepo.getConfig(),
    rapnetSyncRepo.listActiveCompanies(),
    rapnetSyncRepo.listAvailableLabs(options.pool),
    rapnetSyncRepo.listSyncLogs({ page: 1, limit: 10 }),
  ]);

  const companyOptions = (companies || []).map((c) => ({
    id: Number(c.id),
    name: c.name,
    shortcutName: c.shortcutName,
    rapnet_id: c.rapnet_id || "",
    defaultRemarkCode: resolveCompanyRemarkCode(c, c.id, config?.company_remark_map),
  }));

  return {
    config: presentSafeConfig(config),
    companies: companyOptions,
    availableLabs,
    runtime: {
      syncInFlight,
      syncStartedAt,
    },
    recentLogs: recentLogs.items || [],
  };
}

async function updateSyncConfig(body, user = {}) {
  const current = await rapnetSyncRepo.getConfig();
  const validation = validateRapnetConfigPayload(body);
  if (!validation.ok) {
    const err = new Error(validation.errors.join(" "));
    err.statusCode = 400;
    err.errors = validation.errors;
    throw err;
  }

  const input = validation.value;
  let encryptedPassword = current?.rapnet_password_encrypted || null;
  if (input.clear_password) {
    encryptedPassword = null;
  } else if (input.new_password) {
    encryptedPassword = encryptSecret(input.new_password);
  }

  let encryptedClientSecret = current?.rapnet_client_secret_encrypted || null;
  if (input.clear_client_secret) {
    encryptedClientSecret = null;
    cachedRestToken = { clientId: "", token: "", expiresAt: 0 };
  } else if (input.new_client_secret) {
    encryptedClientSecret = encryptSecret(input.new_client_secret);
    cachedRestToken = { clientId: "", token: "", expiresAt: 0 };
  } else if (input.rapnet_client_id !== current?.rapnet_client_id) {
    cachedRestToken = { clientId: "", token: "", expiresAt: 0 };
  }

  const saved = await rapnetSyncRepo.saveConfig(
    {
      ...input,
      rapnet_password_encrypted: encryptedPassword,
      rapnet_client_secret_encrypted: encryptedClientSecret,
    },
    user.user_id
  );

  try {
    await logAudit({
      actionType: "UPDATE",
      moduleName: "RapNet Sync Config",
      recordId: saved.rapnet_id || "1",
      recordReference: `RapNet ${saved.rapnet_id || "unconfigured"}`,
      newValue: {
        rapnet_id: saved.rapnet_id,
        rapnet_username: saved.rapnet_username,
        has_client_id: Boolean(saved.rapnet_client_id),
        company_ids: saved.company_ids,
        group_types: saved.group_types,
        min_carat: saved.min_carat,
        max_carat: saved.max_carat,
        labs: saved.labs,
        remove_unavailable_via_rest: saved.remove_unavailable_via_rest,
        sync_interval_minutes: saved.sync_interval_minutes,
        batch_size: saved.batch_size,
        max_stones_per_run: saved.max_stones_per_run,
      },
      description: "Updated Super Admin RapNet synchronization configuration",
    });
  } catch (auditErr) {
    console.error("[rapnetSync] audit log error:", auditErr?.message || auditErr);
  }

  return presentSafeConfig(saved);
}

async function startSyncScheduler(user = {}) {
  const config = await rapnetSyncRepo.getConfig();
  const username = String(config?.rapnet_username || config?.rapnet_id || "").trim();
  const password = decryptSecret(config?.rapnet_password_encrypted);
  const clientId = String(config?.rapnet_client_id || "").trim();
  const clientSecret = decryptSecret(config?.rapnet_client_secret_encrypted);

  const hasUploadCreds = Boolean(username && password);
  const hasRestCreds = Boolean(clientId && clientSecret);

  if (!hasUploadCreds && !hasRestCreds) {
    const err = new Error(
      "Save RapNet login credentials (ID/Password) or REST API Client ID/Secret before starting synchronization."
    );
    err.statusCode = 400;
    throw err;
  }
  if (!config?.company_ids?.length) {
    const err = new Error("Select at least one company before starting synchronization.");
    err.statusCode = 400;
    throw err;
  }

  const updated = await rapnetSyncRepo.setSyncStatus("RUNNING", user.user_id);

  try {
    await logAudit({
      actionType: "UPDATE",
      moduleName: "RapNet Sync Status",
      recordId: updated.rapnet_id || "1",
      recordReference: "START",
      description: "Started automated RapNet stock synchronization",
    });
  } catch (_) {}

  return presentSafeConfig(updated);
}

async function pauseSyncScheduler(user = {}) {
  const updated = await rapnetSyncRepo.setSyncStatus("PAUSED", user.user_id);

  try {
    await logAudit({
      actionType: "UPDATE",
      moduleName: "RapNet Sync Status",
      recordId: updated.rapnet_id || "1",
      recordReference: "PAUSE",
      description: "Paused automated RapNet stock synchronization",
    });
  } catch (_) {}

  return presentSafeConfig(updated);
}

async function previewMatchingStock(filterOverride = {}, options = {}) {
  const config = await rapnetSyncRepo.getConfig();
  const filters = validatePreviewFilters(filterOverride, config || {});
  const companies = await rapnetSyncRepo.listActiveCompanies();
  const companyMap = new Map((companies || []).map((c) => [Number(c.id), c]));

  const runLimit =
    Number(config?.max_stones_per_run) > 0
      ? Math.min(Number(config.max_stones_per_run), MAX_RUN_ROWS)
      : MAX_RUN_ROWS;

  const [countRows, sampleRows] = await Promise.all([
    rapnetSyncRepo.countMatchingByCompany(filters, { pool: options.pool }),
    rapnetSyncRepo.queryMatchingProducts(filters, { pool: options.pool, limit: Math.min(runLimit, 200) }),
  ]);

  const countByCompany = new Map((countRows || []).map((r) => [Number(r.company_id), r]));
  const byCompany = filters.company_ids.map((cid) => {
    const c = companyMap.get(Number(cid));
    const stats = countByCompany.get(Number(cid));
    return {
      company_id: Number(cid),
      company_name: c?.name || `Company #${cid}`,
      remark_code: resolveCompanyRemarkCode(c, cid, filters.company_remark_map),
      matched_count: Number(stats?.matched_count || 0),
      upload_permitted_count: Number(stats?.upload_permitted_count || 0),
      pending_upload_count: Number(stats?.pending_upload_count || 0),
    };
  });

  const totalMatched = byCompany.reduce((sum, item) => sum + item.matched_count, 0);
  let toUploadCount = 0;
  let toRemoveCount = 0;
  const sample = (sampleRows || []).slice(0, 50).map((r) => {
    const action = classifySyncAction(r, filters);
    if (action === "REMOVE") toRemoveCount += 1;
    else toUploadCount += 1;
    const remarkCode = resolveCompanyRemarkCode(companyMap.get(Number(r.company)), r.company, filters.company_remark_map);
    return {
      id: r.id,
      sku: r.sku,
      company: Number(r.company),
      remark_code: remarkCode,
      member_comment: buildMemberComment(remarkCode, r.remark),
      group_type: r.group_type,
      lab: r.lab,
      polish_carat: r.polish_carat,
      outward: r.outward || "",
      hold: Number(r.hold || 0),
      availability: getRapnetAvailability(r),
      sync_action: action,
      rapnet_upload: Number(r.rapnet_upload || 0),
      is_uploadrapnet: Number(r.is_uploadrapnet || 0),
    };
  });

  return {
    totalMatched,
    sampleUploadCount: toUploadCount,
    sampleRemoveCount: toRemoveCount,
    byCompany,
    filters,
    sample,
  };
}

/**
 * Schedules a non-blocking immediate sync pass after a Sale/Memo/Hold/Return DB commit.
 * Only executes when scheduler `sync_status === 'RUNNING'`; completely no-op when `'PAUSED'`.
 */
function scheduleImmediateProductSync(options = {}) {
  const capturedPool = options.pool || connection.getActivePool();
  const reason = options.reason || "stock_change";

  if (immediateSyncTimer) {
    clearTimeout(immediateSyncTimer);
  }

  immediateSyncTimer = setTimeout(async () => {
    immediateSyncTimer = null;
    try {
      const cfg = await rapnetSyncRepo.getConfig();
      if (!cfg || cfg.sync_status !== "RUNNING") return;
      let targetPool = capturedPool;
      if (!targetPool) {
        const latestDb = await rapnetSyncRepo.getLatestFiscalYearDbName();
        targetPool = latestDb ? connection.getPoolForDb(latestDb) : connection.getActivePool();
      }
      await runRapnetSync({
        pool: targetPool,
        triggerType: "AUTO",
        respectSchedule: false,
        user: { user_id: options.userId || 1, username: `AUTO (${reason})` },
      });
    } catch (err) {
      console.error("[rapnetSync] scheduleImmediateProductSync:", err?.message || err);
    }
  }, 1500);
}

/**
 * Execute synchronization run according to DB config:
 * - Available on-hand stones -> Upload via `Upload.aspx` (`G`)
 * - Sold / Memo / Hold / Hidden stones (when `remove_unavailable_via_rest` is ON) -> Delete via REST `DELETE /lots`
 */
async function runRapnetSync(options = {}) {
  const triggerType =
    options.triggerType === "CRON" || options.triggerType === "AUTO" ? options.triggerType : "MANUAL";
  const startedDate = new Date();
  const config = await rapnetSyncRepo.getConfig();

  if (triggerType === "AUTO" && config.sync_status !== "RUNNING") {
    return { status: true, skipped: true, reason: "PAUSED", message: "Sync scheduler is paused." };
  }

  if (triggerType === "CRON" && options.respectSchedule !== false) {
    if (config.sync_status !== "RUNNING") {
      return { status: true, skipped: true, reason: "PAUSED", message: "Sync scheduler is paused." };
    }
    if (config.last_run_at) {
      const lastRunMs = new Date(config.last_run_at).getTime();
      const intervalMs = Math.max(1, Number(config.sync_interval_minutes) || 5) * 60 * 1000;
      if (Number.isFinite(lastRunMs) && Date.now() - lastRunMs < intervalMs - 5000) {
        return {
          status: true,
          skipped: true,
          reason: "INTERVAL_NOT_ELAPSED",
          message: "Waiting for next scheduled interval.",
        };
      }
    }
  }

  if (syncInFlight) {
    return {
      status: false,
      skipped: true,
      reason: "ALREADY_RUNNING",
      message: "RapNet synchronization is already in progress.",
      syncStartedAt,
    };
  }

  syncInFlight = true;
  syncStartedAt = startedDate.toISOString();

  const pool = options.pool;
  const user = options.user || {};
  const userId = user.user_id || helper.DEFAULT_USER_ID || 1;
  const userName = user.username || (triggerType === "CRON" ? "SYSTEM CRON" : "Super Admin");
  const filterSnapshot = validatePreviewFilters(options.overrideFilters || {}, config);

  try {
    const companies = await rapnetSyncRepo.listActiveCompanies();
    const companyMap = new Map((companies || []).map((c) => [Number(c.id), c]));

    const username = String(config.rapnet_username || config.rapnet_id || "").trim();
    const password = decryptSecret(config.rapnet_password_encrypted);
    const clientId = String(config.rapnet_client_id || "").trim();
    const clientSecret = decryptSecret(config.rapnet_client_secret_encrypted);

    if (!filterSnapshot.company_ids.length) {
      const msg = "No companies selected for synchronization.";
      const finishedDate = new Date();
      await rapnetSyncRepo.insertSyncLog({
        trigger_type: triggerType,
        status: "FAILED",
        rapnet_id: config.rapnet_id,
        triggered_by: userId,
        triggered_by_name: userName,
        company_ids: [],
        filter_snapshot: filterSnapshot,
        error_message: msg,
        duration_ms: finishedDate.getTime() - startedDate.getTime(),
        started_at: startedDate,
        finished_at: finishedDate,
      });
      await rapnetSyncRepo.updateLastRunSummary("FAILED", msg);
      return { status: false, message: msg };
    }

    const runLimit =
      Number(config.max_stones_per_run) > 0
        ? Math.min(Number(config.max_stones_per_run), MAX_RUN_ROWS)
        : MAX_RUN_ROWS;

    const rows = await rapnetSyncRepo.queryMatchingProducts(filterSnapshot, {
      pool,
      limit: runLimit,
    });

    if (!rows.length) {
      return {
        status: true,
        skipped: true,
        reason: "NO_RECORDS",
        message: "No matching stones to update — skipped.",
        processed: 0,
        removedCount: 0,
        totalMatched: 0,
        targetRapnetId: config.rapnet_id || username,
        byCompany: {},
        skus: [],
        removedSkus: [],
      };
    }

    const normalizedRows = rows.map((r) => ({
      ...r,
      main_color: r.resolved_color || r.main_color || "",
    }));

    const uploadRows = [];
    const removeRows = [];
    for (const r of normalizedRows) {
      if (classifySyncAction(r, filterSnapshot) === "REMOVE") {
        removeRows.push(r);
      } else {
        uploadRows.push(r);
      }
    }

    const batchSize = Math.min(Math.max(Number(config.batch_size) || DEFAULT_BATCH_SIZE, 1), MAX_BATCH_SIZE);
    const uploadedIds = [];
    const uploadedSkus = [];
    const removedIds = [];
    const removedSkus = [];
    const byCompany = {};
    const skusByCompany = new Map();
    const responses = [];
    const batchErrors = [];
    let failedCount = 0;

    // 1. Upload available on-hand stones via Upload.aspx CSV
    if (uploadRows.length > 0) {
      if (!username || !password) {
        failedCount += uploadRows.length;
        const msg = "RapNet ID/Username and Password are not configured for CSV upload.";
        batchErrors.push(msg);
        await rapnetSyncRepo.recordRapnetError(
          pool,
          uploadRows[0]?.id,
          uploadRows.slice(0, 10).map((r) => r.sku).join(","),
          msg
        );
      } else {
        let ticket = null;
        try {
          ticket = await authenticateRapnet(username, password);
        } catch (authErr) {
          failedCount += uploadRows.length;
          batchErrors.push(authErr.message);
          await rapnetSyncRepo.recordRapnetError(
            pool,
            uploadRows[0]?.id,
            uploadRows.slice(0, 10).map((r) => r.sku).join(","),
            authErr.message
          );
        }

        if (ticket) {
          for (let i = 0; i < uploadRows.length; i += batchSize) {
            const batch = uploadRows.slice(i, i + batchSize);
            if (!batch.length) continue;
            const batchIds = batch.map((r) => r.id);
            const batchSkus = batch.map((r) => r.sku).filter(Boolean);
            const csvString = buildRapnetCsv(batch, companyMap, {
              remarkMap: config.company_remark_map,
              imageBaseUrl: config.image_base_url,
            });

            try {
              const respText = await uploadRapnetCsv(
                ticket,
                csvString,
                config.replace_all && i === 0
              );
              responses.push(`Upload Batch ${Math.floor(i / batchSize) + 1} (${batch.length}): ${respText}`);
              await rapnetSyncRepo.markProductsUploaded(batchIds, pool);

              for (const r of batch) {
                uploadedIds.push(r.id);
                if (r.sku) uploadedSkus.push(r.sku);
                const code = resolveCompanyRemarkCode(
                  companyMap.get(Number(r.company)),
                  r.company,
                  config.company_remark_map
                );
                byCompany[code] = (byCompany[code] || 0) + 1;
                const cid = Number(r.company) || 1;
                if (!skusByCompany.has(cid)) skusByCompany.set(cid, []);
                if (r.sku) skusByCompany.get(cid).push(r.sku);
              }
            } catch (batchErr) {
              failedCount += batch.length;
              batchErrors.push(`Upload Batch ${Math.floor(i / batchSize) + 1}: ${batchErr.message}`);
              await rapnetSyncRepo.recordRapnetError(pool, batchIds[0], batchSkus.join(","), batchErr.message);
            }
          }
        }
      }
    }

    // 2. Remove Sold / Memo / Hold / Hidden stones via REST DELETE /diamondupdate/api/public/lots
    if (removeRows.length > 0) {
      if (!clientId || !clientSecret) {
        failedCount += removeRows.length;
        const msg =
          "RapNet Client ID and Client Secret are required to remove Sold/Memo/Hold stones via REST API.";
        batchErrors.push(msg);
        await rapnetSyncRepo.recordRapnetError(
          pool,
          removeRows[0]?.id,
          removeRows.slice(0, 10).map((r) => r.sku).join(","),
          msg
        );
      } else {
        for (let i = 0; i < removeRows.length; i += batchSize) {
          const batch = removeRows.slice(i, i + batchSize);
          const batchIds = batch.map((r) => r.id);
          const batchSkus = batch.map((r) => r.sku).filter(Boolean);

          try {
            const delResp = await deleteRapnetLotsViaRest(batchSkus, clientId, clientSecret);
            responses.push(`REST Remove Batch ${Math.floor(i / batchSize) + 1} (${batch.length}): ${delResp}`);
            await rapnetSyncRepo.markProductsUploaded(batchIds, pool);

            for (const r of batch) {
              removedIds.push(r.id);
              if (r.sku) removedSkus.push(r.sku);
              const code = resolveCompanyRemarkCode(
                companyMap.get(Number(r.company)),
                r.company,
                config.company_remark_map
              );
              byCompany[code] = (byCompany[code] || 0) + 1;
            }
          } catch (delErr) {
            failedCount += batch.length;
            batchErrors.push(`REST Remove Batch ${Math.floor(i / batchSize) + 1}: ${delErr.message}`);
            await rapnetSyncRepo.recordRapnetError(pool, batchIds[0], batchSkus.join(","), delErr.message);
          }
        }
      }
    }

    for (const [cid, compSkus] of skusByCompany.entries()) {
      await rapnetSyncRepo.recordRapnetNotification(pool, cid, userId, compSkus);
    }

    const totalSucceeded = uploadedIds.length + removedIds.length;
    const finishedDate = new Date();
    const durationMs = finishedDate.getTime() - startedDate.getTime();
    let runStatus = "SUCCESS";
    if (totalSucceeded === 0 && failedCount > 0) runStatus = "FAILED";
    else if (totalSucceeded > 0 && failedCount > 0) runStatus = "PARTIAL";

    const summaryMsg =
      runStatus === "FAILED"
        ? batchErrors[0] || "RapNet synchronization failed."
        : `Uploaded ${uploadedIds.length} & removed ${removedIds.length} of ${normalizedRows.length} matching stone(s) on RapNet (${config.rapnet_id || username || clientId}).`;

    const logId = await rapnetSyncRepo.insertSyncLog({
      trigger_type: triggerType,
      status: runStatus,
      rapnet_id: config.rapnet_id || username || clientId,
      triggered_by: userId,
      triggered_by_name: userName,
      company_ids: filterSnapshot.company_ids,
      company_breakdown: byCompany,
      filter_snapshot: filterSnapshot,
      total_matched: normalizedRows.length,
      total_uploaded: uploadedIds.length,
      total_removed: removedIds.length,
      total_skipped: 0,
      failed_count: failedCount,
      skus: uploadedSkus.slice(0, 500),
      removed_skus: removedSkus.slice(0, 500),
      rapnet_response: responses.join("\n"),
      error_message: batchErrors.join("\n"),
      duration_ms: durationMs,
      started_at: startedDate,
      finished_at: finishedDate,
    });

    await rapnetSyncRepo.updateLastRunSummary(runStatus, summaryMsg);

    try {
      await logAudit({
        system: triggerType === "CRON" || triggerType === "AUTO",
        actionType: "UPDATE",
        moduleName: "RapNet Sync",
        recordId: config.rapnet_id || username || clientId,
        recordReference: `RapNet ${config.rapnet_id || username || clientId}`,
        newValue: {
          logId,
          status: runStatus,
          totalMatched: normalizedRows.length,
          uploaded: uploadedIds.length,
          removed: removedIds.length,
          failedCount,
          byCompany,
        },
        description: summaryMsg,
      });
    } catch (_) {}

    return {
      status: runStatus !== "FAILED",
      runStatus,
      logId,
      message: summaryMsg,
      processed: uploadedIds.length,
      removedCount: removedIds.length,
      totalMatched: normalizedRows.length,
      failedCount,
      targetRapnetId: config.rapnet_id || username || clientId,
      byCompany,
      skus: uploadedSkus,
      removedSkus,
      rapnetResponse: responses.join("\n"),
    };
  } finally {
    syncInFlight = false;
    syncStartedAt = null;
  }
}

async function getSyncLogs(query = {}) {
  return rapnetSyncRepo.listSyncLogs({
    page: query.page,
    limit: query.limit,
    status: query.status,
    triggerType: query.trigger_type,
    search: query.search,
  });
}

async function getSyncLogById(id) {
  return rapnetSyncRepo.getSyncLogById(id);
}

/**
 * Purges ALL stock on the configured RapNet account after confirmation password check.
 * Uses Upload.aspx (`ReplaceAll=true` header-only CSV) first, with REST DELETE batch fallback.
 */
async function clearAllRapnetStock(options = {}) {
  const validation = validateClearAllPayload(options);
  if (!validation.ok) {
    const err = new Error(validation.errors.join(" "));
    err.statusCode = 400;
    throw err;
  }

  const expectedPasscode = String(process.env.RAPNET_CLEAR_PASSCODE || "1").trim();
  if (validation.value.password !== expectedPasscode) {
    const err = new Error("Incorrect confirmation password.");
    err.statusCode = 403;
    throw err;
  }

  if (syncInFlight) {
    const err = new Error("A RapNet synchronization run is currently in progress. Please wait.");
    err.statusCode = 409;
    throw err;
  }

  syncInFlight = true;
  const startedDate = new Date();
  syncStartedAt = startedDate.toISOString();

  const pool = options.pool;
  const user = options.user || {};
  const userId = user.user_id || helper.DEFAULT_USER_ID || 1;
  const userName = user.username || "Super Admin";

  try {
    const config = await rapnetSyncRepo.getConfig();
    const username = String(config?.rapnet_username || config?.rapnet_id || "").trim();
    const clientId = String(config?.rapnet_client_id || "").trim();
    const clientSecret = decryptSecret(config?.rapnet_client_secret_encrypted);
    const companyIds = Array.isArray(config?.company_ids) ? config.company_ids : [];

    if (!clientId || !clientSecret) {
      const err = new Error(
        "Configure RapNet REST Client ID and Client Secret to remove all stock without uploading a blank CSV file."
      );
      err.statusCode = 400;
      throw err;
    }

    const methodUsed = "REST DELETE /lots";
    let rapnetResponse = "";
    let errorMessage = "";
    let removedSkus = [];
    let cleared = false;

    try {
      const allSkus = await rapnetSyncRepo.queryCompanySkusForRemoval(companyIds, pool);
      if (allSkus.length > 0) {
        const batchSize = Math.min(Math.max(Number(config?.batch_size) || DEFAULT_BATCH_SIZE, 1), MAX_BATCH_SIZE);
        const restResponses = [];
        let totalRestDeleted = 0;
        for (let i = 0; i < allSkus.length; i += batchSize) {
          const chunk = allSkus.slice(i, i + batchSize);
          if (!chunk.length) continue;
          const respText = await deleteRapnetLotsViaRest(chunk, clientId, clientSecret);
          const deletedInBatch = parseRestDeleteCount(respText);
          totalRestDeleted += deletedInBatch;
          restResponses.push(`REST Clear Batch ${Math.floor(i / batchSize) + 1} (${chunk.length}): ${respText}`);
          removedSkus.push(...chunk);
        }
        rapnetResponse = `Checked ${allSkus.length} SKU(s); RapNet deleted ${totalRestDeleted} listing(s).\n${restResponses.join("\n")}`;
      } else {
        rapnetResponse = "No SKUs found locally to delete via REST.";
      }
      cleared = true;
    } catch (restErr) {
      errorMessage = restErr.message;
    }

    if (!cleared) {
      const finishedDate = new Date();
      await rapnetSyncRepo.insertSyncLog({
        trigger_type: "MANUAL",
        status: "FAILED",
        rapnet_id: config?.rapnet_id || username || clientId,
        triggered_by: userId,
        triggered_by_name: `${userName} (CLEAR ALL)`,
        company_ids: companyIds,
        filter_snapshot: { action: "CLEAR_ALL" },
        error_message: errorMessage || "Failed to clear RapNet stock.",
        duration_ms: finishedDate.getTime() - startedDate.getTime(),
        started_at: startedDate,
        finished_at: finishedDate,
      });
      await rapnetSyncRepo.updateLastRunSummary("FAILED", errorMessage || "Clear all RapNet stock failed.");
      const err = new Error(errorMessage || "Failed to clear RapNet stock.");
      err.statusCode = 502;
      throw err;
    }

    // Pause automatic scheduler so cron does not immediately re-upload after a full purge
    await rapnetSyncRepo.setSyncStatus("PAUSED", userId);

    let resetCount = 0;
    if (validation.value.resetLocalUploadFlags && companyIds.length) {
      resetCount = await rapnetSyncRepo.resetRapnetUploadFlagsForCompanies(companyIds, pool);
    }

    const finishedDate = new Date();
    const summaryMsg = `Cleared RapNet inventory (${config?.rapnet_id || username || clientId}) via ${methodUsed}${resetCount ? ` and reset ${resetCount} local pending flags` : ""}. Scheduler paused.`;

    const logId = await rapnetSyncRepo.insertSyncLog({
      trigger_type: "MANUAL",
      status: "SUCCESS",
      rapnet_id: config?.rapnet_id || username || clientId,
      triggered_by: userId,
      triggered_by_name: `${userName} (CLEAR ALL)`,
      company_ids: companyIds,
      filter_snapshot: {
        action: "CLEAR_ALL",
        method: methodUsed,
        resetLocalUploadFlags: validation.value.resetLocalUploadFlags,
        resetCount,
      },
      total_matched: removedSkus.length,
      total_uploaded: 0,
      total_removed: removedSkus.length,
      failed_count: 0,
      skus: [],
      removed_skus: removedSkus.slice(0, 500),
      rapnet_response: rapnetResponse || summaryMsg,
      duration_ms: finishedDate.getTime() - startedDate.getTime(),
      started_at: startedDate,
      finished_at: finishedDate,
    });

    await rapnetSyncRepo.updateLastRunSummary("SUCCESS", summaryMsg);

    try {
      await logAudit({
        actionType: "DELETE",
        moduleName: "RapNet Stock Clear All",
        recordId: config?.rapnet_id || "1",
        recordReference: `CLEAR ALL (${config?.rapnet_id || "RapNet"})`,
        newValue: { methodUsed, resetCount, removedCount: removedSkus.length },
        description: summaryMsg,
      });
    } catch (_) {}

    return {
      status: true,
      logId,
      methodUsed,
      resetCount,
      removedCount: removedSkus.length,
      message: summaryMsg,
      rapnetResponse,
    };
  } finally {
    syncInFlight = false;
    syncStartedAt = null;
  }
}

module.exports = {
  RAPNET_CSV_HEADERS,
  DEFAULT_IMAGE_BASE_URL,
  getRapnetAvailability,
  classifySyncAction,
  mapRapnetShape,
  mapRapnetColor,
  mapRapnetFancyColor,
  resolveCompanyRemarkCode,
  buildMemberComment,
  buildImageUrl,
  buildRapnetCsvRow,
  buildRapnetCsv,
  extractRestTokenFromResponse,
  buildDeleteLotsPayload,
  isRestDeleteNotFoundResponse,
  parseRestDeleteCount,
  uploadRapnetCsv,
  getSyncDashboardData,
  updateSyncConfig,
  startSyncScheduler,
  pauseSyncScheduler,
  previewMatchingStock,
  scheduleImmediateProductSync,
  runRapnetSync,
  clearAllRapnetStock,
  getSyncLogs,
  getSyncLogById,
};
