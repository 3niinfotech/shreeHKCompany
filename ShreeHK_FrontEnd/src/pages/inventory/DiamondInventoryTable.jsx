import React, { useEffect, useState, useRef, useMemo, useCallback, useContext, Suspense, lazy } from "react";
import { flushSync } from "react-dom";
import { useLocation, useNavigate } from "react-router-dom";
import { SelectionContext } from "./SelectionContext";
import { SkuLink } from "../../hooks/useSkuModalAction";
import { Button, ConfigProvider, Dropdown, Tag, Form, Input, Select, Space, Tooltip } from "antd";
import dayjs from "dayjs";
import { toastSuccess, toastWarning, toastInfo, toastApiSuccess, toastApiError } from "../../utils/toastNotify";
import { DownOutlined, DownloadOutlined, ReloadOutlined } from "@ant-design/icons";
import InventorySmartSearch from "../../components/inventory/InventorySmartSearch";
import { useQueryClient } from "@tanstack/react-query";
import { useFetchApi } from "../../api/ApiFunction";
import { ENDPOINTS } from "../../api/endpoints";
import { api } from "../../api/client/axiosInstance";
import { PAUSE_BACKGROUND_API } from "../../api/pauseBackgroundApi";
import { sendToOutward, fetchOutwardById } from "../../api/services/outwardService";
import { TRANSACTION_STOCK_KEYS } from "../../api/services/transactionStockService";
import useAuthStore from "../../store/Auth.Store";
import TransactionInvoicePreviewModal from "../../components/transaction/invoice/TransactionInvoicePreviewModal";
import InventoryFilterPanel from "../../components/inventory/InventoryFilterPanel";
import InventoryFilterGroups from "../../components/inventory/InventoryFilterGroups";
import InventoryCompactFilterRow from "../../components/inventory/InventoryCompactFilterRow";
import InventoryActionPanel from "../../components/inventory/InventoryActionPanel";
import InventorySummaryToolbar from "../../components/inventory/InventorySummaryToolbar";
import InventoryPrimaryActions from "../../components/inventory/InventoryPrimaryActions";
import CompanyCodeBadge from "../../components/common/CompanyCodeBadge";
import InventoryFilterPresets from "../../components/inventory/InventoryFilterPresets";
import useInventoryHoldActions from "../../hooks/useInventoryHoldActions";
import useInventoryChangePriceActions from "../../hooks/useInventoryChangePriceActions";
import useInventoryLabelA4Actions from "../../hooks/useInventoryLabelA4Actions";
import useInventoryLabelActions from "../../hooks/useInventoryLabelActions";
import useInventoryIExportActions from "../../hooks/useInventoryIExportActions";
import useInventoryExportActions from "../../hooks/useInventoryExportActions";
import useInventoryMailActions from "../../hooks/useInventoryMailActions";
import { resolveDiaPair } from "../../utils/resolveDiaPair";
import { renderLocationWithFlag } from "../../components/inventory/LocationWithFlag";
import useAiStockAlert from "../../components/ai/useAiStockAlert";
import InventoryCaratCell from "../../components/inventory/InventoryCaratCell";
import InventoryPcsCell from "../../components/inventory/InventoryPcsCell";
import { buildInventoryApiFilters } from "../../utils/inventoryApiFilters";
import useBranchCompanies from "../../hooks/useBranchCompanies";
import useTableSkeleton from "../../components/common/skeleton/useTableSkeleton";
import { StoneActionSuccessModal } from "./components/ShopTopActionFilter";
import SaleSuccessModal from "../../components/inventory/SaleSuccessModal";
import CompanyTransferSuccessModal from "../../components/inventory/CompanyTransferSuccessModal";
import CompanyTransferModal from "../../components/inventory/CompanyTransferModal";
import { ArrowLeftRight, Gem } from "lucide-react";
import InventoryTableSection from "./InventoryTableSection";
import { InventoryFooterDataContext } from "./InventoryFooterDataContext";
import {
  useInventorySelection,
  useRowSelectionState,
  useSelectAllState,
  useSelectedRowKeys,
} from "./useInventorySelection";
import { measureInventoryTableHeight } from "../../utils/measureInventoryTableHeight";
import { openLegacyPdf } from "../../utils/legacyPrint";
import { exportVenyaInventoryExcel } from "../../utils/venyaInventoryExcelExport";
import "../../assets/scss/pages/inventory/onHand_module.scss";
import "../../assets/scss/pages/inventory/diamondInventoryTable.scss";

const InventoryPageModals = lazy(() => import("./InventoryPageModals"));
const AIResultPanel = lazy(() => import("../../components/ai/AIResultPanel"));
const InventoryBulkActionModal = lazy(() => import("../../components/inventory/InventoryBulkActionModal"));
const InventoryMixingModal = lazy(() => import("../../components/inventory/InventoryMixingModal"));

const EMPTY_ARRAY = [];

/** Default GIA compact filter — shown selected and applied on first load / reset */
const DEFAULT_COMPACT_FILTERS = { inStock: "ALL STOCK" };

const INVENTORY_LIMIT_OPTIONS = [
  { label: "100", value: 100 },
  { label: "200", value: 200 },
  { label: "500", value: 500 },
  { label: "1000", value: 1000 },
  { label: "All", value: "all" },
];
const INVENTORY_ALL_LIMIT = 50000;
const DEFAULT_APPLIED_FILTERS = buildInventoryApiFilters({
  compactValues: DEFAULT_COMPACT_FILTERS,
});

const DOWNLOAD_EXCEL_PRESETS = {
  export: { fileName: "Stock_List", sheetName: "Stock List", mode: "export" },
  iExport: { fileName: "Import_Format", mode: "iExport" },
  sell: { fileName: "Sell_Diamond", sheetName: "Sell Diamond", mode: "export" },
  memo: { fileName: "Memo_Diamond", sheetName: "Memo Diamond", mode: "export" },
  consignment: { fileName: "Consignment_Diamond", sheetName: "Consignment", mode: "export" },
};

const DOWNLOAD_MENU_ITEMS = [
  { key: "export", label: "Customer Export", icon: <DownloadOutlined /> },
  { key: "iExport", label: "I.Export Excel", icon: <DownloadOutlined /> },
];

const mapInventoryProductRow = (item, index, offset = 1, baseIndex = 0) => ({
  id: String(item.id),
  no: baseIndex + index + 1,
  mfgCode: item.mfg_code,
  company: item.company != null ? Number(item.company) : undefined,
  companyCode: item.company_code || item.companyCode || "",
  companyName: item.company_name || item.companyName || "",
  companyAddress: item.company_address || item.companyAddress || "",
  companyNumber: item.company_number || item.companyNumber || "",
  companyEmail: item.company_email || item.companyEmail || "",
  companyWebsite: item.company_website || item.companyWebsite || "",
  companyRapnetId: item.company_rapnet_id || item.companyRapnetId || "",
  companySkype: item.company_skype || item.companySkype || "",
  groupType: item.group_type, sku: item.sku, lab: item.lab,
  outward: item.outward ?? "",
  hold: item.hold === 1 || item.hold === true || item.hold === "1",
  holdDate: item.hold_date || item.holdDate || null,
  holdDescription: item.hold_description || item.holdDescription || "",
  certificate: item.report_no, shape: item.shape, polishPcs: Number(item.onhand_pcs != null && Number(item.onhand_pcs) > 0 ? item.onhand_pcs : item.polish_pcs) || 0, onhandPcs: Number(item.onhand_pcs != null ? item.onhand_pcs : item.polish_pcs) || 0,
  polishCarat: Number(item.onhand_carat != null && Number(item.onhand_carat) > 0 ? item.onhand_carat : item.polish_carat) || 0, onhandCarat: Number(item.onhand_carat != null ? item.onhand_carat : item.polish_carat) || 0,
  memoCarat: Number(item.memo_carat) || 0,
  memoPcs: Number(item.memo_pcs != null ? item.memo_pcs : 0) || (item.memo_items || []).reduce((acc, m) => acc + (Number(m.polish_pcs) || 0), 0) || 0,
  memoItems: (item.memo_items || []).map((memoItem) => ({
    id: memoItem.id,
    sku: memoItem.sku,
    polishCarat: memoItem.polish_carat,
    polishPcs: memoItem.polish_pcs,
    outward: memoItem.outward,
    price: memoItem.price,
    amount: memoItem.amount,
    entryno: memoItem.entryno,
    invoiceno: memoItem.invoiceno,
    reference: memoItem.reference,
    memoDate: memoItem.memo_date,
    outwardId: memoItem.outward_id,
    partyName: memoItem.party_name,
  })),
  memoHistory: (item.memo_history || []).map((historyItem) => ({
    id: historyItem.id,
    productId: historyItem.product_id,
    sku: historyItem.sku,
    action: historyItem.action,
    description: historyItem.description,
    date: historyItem.date,
    carat: historyItem.carat,
    pcs: historyItem.pcs,
    amount: historyItem.amount,
    price: historyItem.price,
    invoice: historyItem.invoice,
    type: historyItem.type,
    narration: historyItem.narration,
    partyName: historyItem.party_name,
    entryno: historyItem.entryno,
    outwardId: historyItem.outward_id || historyItem.entryno,
  })),
  mainClarity: item.in_house_clarity,
  clarity: item.clarity,
  argyleColor: item.argyle_color,
  rapPrice: item.rap_price,
  cost: item.cost,
  price: item.price,
  amount: item.amount,
  discount: item.discount ?? item.disc ?? item.dis ?? 0,
  category: item.category ?? "",
  size: item.size,
  fluorescence: item.f_intensity,
  cut: item.cut,
  polish: item.polish,
  symmetry: item.symmentry,
  table: item.table_pc,
  depth: item.depth_pc,
  measurement: item.mesurment,
  girdle: item.gridle,
  mining: item.mining,
  origin: item.origin,
  intensity: item.intensity,
  overTone: item.overtone,
  mainColor: item.main_color,
  color: item.color,
  location: item.location,
  package: item.package,
  bgm: item.bgm,
  eyeClean: item.eyeclean,
  group: item.main_group,
  subGroup: item.sub_group,
  remark: item.remark,
  rapnetUpload: item.rapnet_upload,
  siteUpload: item.site_upload,
  inward: item.inward ?? "",
});

const SelectionCheckbox = React.memo(function SelectionCheckbox({ id }) {
  const context = useContext(SelectionContext);
  const isSelected = useRowSelectionState(context?.store, id);

  const handleChange = (e) => {
    context?.handleToggleRowSelection?.(id, e.target.checked);
  };

  return (
    <input
      type="checkbox"
      className="inventory-custom-checkbox"
      checked={isSelected}
      onChange={handleChange}
      onClick={(e) => e.stopPropagation()}
    />
  );
});

const SelectAllCheckbox = React.memo(function SelectAllCheckbox() {
  const context = useContext(SelectionContext);
  const selectAllState = useSelectAllState(context?.store);
  const isAllSelected = selectAllState?.isAllSelected ?? false;
  const isIndeterminate = selectAllState?.isIndeterminate ?? false;
  const checkboxRef = useRef(null);

  useEffect(() => {
    if (checkboxRef.current) {
      checkboxRef.current.indeterminate = isIndeterminate;
    }
  }, [isIndeterminate]);

  const handleChange = (e) => {
    context?.handleSelectAllToggle?.(e.target.checked);
  };

  return (
    <input
      ref={checkboxRef}
      type="checkbox"
      className="inventory-custom-checkbox"
      checked={isAllSelected}
      onChange={handleChange}
      onClick={(e) => e.stopPropagation()}
    />
  );
});

const EditableRemarkCell = React.memo(function EditableRemarkCell({ id, value, onSave }) {
  const [text, setText] = useState(value ?? "");
  const [saving, setSaving] = useState(false);
  const initialRef = useRef(String(value ?? ""));

  useEffect(() => {
    const next = String(value ?? "");
    setText(next);
    initialRef.current = next;
  }, [id, value]);

  const commit = async () => {
    const next = String(text ?? "");
    if (next === initialRef.current || saving) return;
    setSaving(true);
    try {
      await onSave(id, next);
      initialRef.current = next;
    } catch {
      setText(initialRef.current);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Input
      size="small"
      value={text}
      disabled={saving}
      className="inventory-remark-input"
      onChange={(e) => setText(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === "Enter" && !e.nativeEvent?.isComposing) {
          e.preventDefault();
          e.currentTarget.blur();
        }
      }}
      onClick={(e) => e.stopPropagation()}
      onMouseDown={(e) => e.stopPropagation()}
    />
  );
});

const MemoizedInventoryRow = React.memo(function MemoizedInventoryRow(props) {
  const context = useContext(SelectionContext);
  const rowId = props["data-row-key"];
  const isSelected = useRowSelectionState(context?.store, rowId);

  const mergedClassName = isSelected
    ? `${props.className || ""} ant-table-row-selected inventory-row-selected`.trim()
    : props.className;

  // Must forward style (transform/top) — required for virtual scroll without blank rows
  return <tr {...props} className={mergedClassName} />;
});

const InventoryTableFooter = React.memo(function InventoryTableFooter({ showTotalStats, selectedStats }) {
  const loadedRows = showTotalStats.loadedRows ?? 0;
  const totalRows = showTotalStats.totalRows ?? showTotalStats.totalPcs ?? 0;

  return (
    <div className="inventory-table-footer-totals">
      <div className="inventory-footer-group inventory-footer-group--total">
        <span className="inventory-footer-stat">
          TOTAL Rows : <b>{loadedRows.toLocaleString()} of {totalRows.toLocaleString()}</b>
        </span>
        <span className="inventory-footer-stat">
          Carat Total : <b>{showTotalStats.totalCts}</b>
        </span>
        <span className="inventory-footer-stat">
          Amount Total : <b>{Number(showTotalStats.askAmt || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</b>
        </span>
      </div>
      <div className="inventory-footer-group inventory-footer-group--selected">
        <span className="inventory-footer-divider" aria-hidden="true" />
        <span className="inventory-footer-stat">
          Select Pcs : <b>{Number(selectedStats.totalPcs || 0).toLocaleString()}</b>
        </span>
        <span className="inventory-footer-stat">
          Select Carats : <b>{selectedStats.totalCts}</b>
        </span>
        <span className="inventory-footer-stat">
          Select Price : <b>{selectedStats.askRate}</b>
        </span>
        <span className="inventory-footer-stat">
          Select Amount : <b>{Number(selectedStats.askAmt || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</b>
        </span>
      </div>
    </div>
  );
});

const EMPTY_TOTAL_STATS = { loadedRows: 0, totalRows: 0, totalPcs: 0, totalCts: "0.00", askRate: "0.00", askAmt: "0.00" };

const InventoryTableFooterConnected = React.memo(function InventoryTableFooterConnected() {
  const selection = useContext(SelectionContext);
  const footerData = useContext(InventoryFooterDataContext);
  const selectedRowKeys = useSelectedRowKeys(selection?.store);

  const selectedStats = useMemo(() => {
    const rowsById = footerData?.tableDataById;
    if (!rowsById || selectedRowKeys.length === 0) {
      return computeSelectedStockCalculationStats(EMPTY_ARRAY);
    }
    const rows = [];
    for (let i = 0; i < selectedRowKeys.length; i += 1) {
      const row = rowsById.get(String(selectedRowKeys[i]));
      if (row) rows.push(row);
    }
    return computeSelectedStockCalculationStats(rows);
  }, [selectedRowKeys, footerData]);

  return (
    <InventoryTableFooter
      showTotalStats={footerData?.showTotalStats ?? EMPTY_TOTAL_STATS}
      selectedStats={selectedStats}
    />
  );
});

const getInventoryRowStatus = (record) => {
  const outward = String(record?.outward ?? "").trim().toLowerCase();
  const inward = String(record?.inward ?? "").trim().toLowerCase();
  const hasMemoQty = Number(record?.memoCarat ?? record?.memo_carat ?? 0) > 0;

  if (record?.hold) {
    return { label: "Hold", value: "hold", color: "default" };
  }
  if (outward === "out_memo") {
    return { label: "Out Memo", value: "out_memo", color: "red" };
  }
  if (outward === "memo" || hasMemoQty) {
    return { label: "Memo", value: "memo", color: "red" };
  }
  if (outward === "consign") {
    return { label: "Consign", value: "consign", color: "orange" };
  }
  if (outward === "lab") {
    return { label: "Lab", value: "lab", color: "cyan" };
  }
  if (outward) {
    return {
      label: outward.charAt(0).toUpperCase() + outward.slice(1),
      value: outward,
      color: "purple",
    };
  }
  if (inward === "in_memo") {
    return { label: "In Memo", value: "in_memo", color: "blue" };
  }
  return { label: "Available", value: "available", color: "green" };
};

const getInventoryRowClass = (record) => {
  let className = "";
  const outward = String(record?.outward ?? "").trim().toLowerCase();
  const lab = String(record?.lab ?? "").trim();
  // New stock flow: partial memo keeps outward empty but memo_carat > 0
  const hasMemoQty = Number(record?.memoCarat ?? record?.memo_carat ?? 0) > 0;

  if (outward === "lab") {
    className = "inventory-row-green";
  }
  if (lab !== "") {
    className = "inventory-row-blue";
  }
  if (outward === "memo" || outward === "out_memo" || outward === "consign" || hasMemoQty) {
    className = "inventory-row-red";
  }
  if (record?.hold) {
    className = "inventory-row-grey";
  }

  return className;
};

function computeSelectedStockCalculationStats(selectedRows) {
  const rows = Array.isArray(selectedRows) ? selectedRows : [];
  if (rows.length === 0) {
    return {
      totalPcs: 0,
      totalCts: "0.00",
      aRap: "0.00",
      askDisc: "0.00",
      askRate: "0.00",
      askAmt: "0.00",
    };
  }

  let pcs = 0;
  let carat = 0;
  let rapTotal = 0;
  let askingTotal = 0;
  let amount = 0;

  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    if (!row) continue;
    const rowPcs = Number(row.polishPcs ?? row.polish_pcs ?? row.pcs ?? 0);
    const c = Number(row.polishCarat ?? row.polish_carat ?? row.carat ?? row.Carat ?? 0);
    const r = Number(row.rapPrice ?? row.rap_price ?? row.rap ?? row.Rap ?? 0);
    const p = Number(row.price ?? row.Asking ?? row.Rate ?? 0);
    // Prefer stored amount; fall back to carat × price when amount is missing/0
    const storedAmount = Number(row.amount ?? row.Amount ?? 0);
    const a = storedAmount || (c * p);

    pcs += Number.isFinite(rowPcs) ? rowPcs : 0;
    carat += Number.isFinite(c) ? c : 0;
    rapTotal += r * c;
    askingTotal += p * c;
    amount += Number.isFinite(a) ? a : 0;
  }

  const safeAvg = (total, divisor) =>
    divisor ? (total / divisor).toFixed(2) : "0.00";

  const calAvgDisc = (askingTotal, rapTotal) =>
    rapTotal ? (((askingTotal * 100) / rapTotal) - 100).toFixed(2) : "0.00";

  return {
    totalPcs: pcs,
    totalCts: carat.toFixed(2),
    aRap: safeAvg(rapTotal, carat),
    askDisc: calAvgDisc(askingTotal, rapTotal),
    askRate: safeAvg(askingTotal, carat),
    askAmt: amount.toFixed(2),
  };
}



const INVENTORY_FILTER_GROUPS = [
  { key: "shape", title: "Shape", start: 0, end: 1 },
  { key: "clarity", title: "Clarity", start: 1, end: 2 },
  { key: "color", title: "Color", start: 2, end: 3 },
  { key: "intensity", title: "Intensity", start: 3, end: 4 },
  { key: "overtone", title: "Overtone", start: 4, end: 5 },
  { key: "fluorescence", title: "Fluorescence", start: 5, end: 6 },
  { key: "package", title: "Package", start: 6, end: 7 },
  { key: "location", title: "Location", start: 7, end: 8 },
  { key: "group", title: "Group", start: 8, end: 9 },
  { key: "subGroup", title: "Sub Group", start: 9, end: 10 },
];

const FANCY_COLOR_OPTIONS = [
  "Yellow", "Blue", "Pink", "Green", "Orange", "Gray", "Purple", "Violet", "Brown",
].map((value) => ({ label: value, value }));

const WHITE_COLOR_OPTIONS = Array.from({ length: 23 }, (_, index) => {
  const value = String.fromCharCode(68 + index);
  return { label: value, value };
});

const SHAPE_OPTIONS = [
  "round", "cushion", "oval", "heart", "marquise", "emerald",
  "radiant", "pear", "rose", "princess", "other",
].map((value) => ({
  label: value.charAt(0).toUpperCase() + value.slice(1),
  value,
}));

const CLARITY_OPTIONS = [
  "FL", "IF", "VVS1", "VVS2", "VS1", "VS2", "SI1", "SI2", "SI3", "I1", "I2", "I3",
].map((value) => ({ label: value, value }));

const INTENSITY_OPTIONS = [
  "Faint", "Very Light", "Light", "Fancy Light", "Fancy", "Fancy Intense",
  "Fancy Vivid", "Fancy Deep", "Fancy Dark",
].map((value) => ({ label: value, value }));

const INVENTORY_ENTRY_ROUTES = {
  memo: '/transaction/out-memo/entry',
  sale: '/transaction/sale/entry',
  lab: '/transaction/gia-memo/entry',
  export: '/outward',
  consign: '/outward',
};

const InventoryHeaderActions = React.memo(function InventoryHeaderActions({
  selectedCount,
  onAction,
  menuItems,
  handleDownloadMenuClick,
  exportLoading,
  iExportLoading,
}) {
  return (
    <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
      <InventoryActionPanel
        selectedCount={selectedCount}
        onAction={onAction}
      />
      <Dropdown
        menu={{
          items: menuItems,
          onClick: handleDownloadMenuClick,
        }}
      >
        <Button
          size="small"
          icon={<DownOutlined />}
          loading={exportLoading || iExportLoading}
        >
          Download
        </Button>
      </Dropdown>
    </span>
  );
});

const DiamondInventoryTable = () => {
  const location = useLocation();
  const navigate = useNavigate();
  const {
    store: selectionStore,
    selectedRowKeys,
    setSelectedRowKeys,
    handleToggleRowSelection,
    handleSelectAllToggle,
    clearSelection,
  } = useInventorySelection();
  const [offset, setOffset] = useState(1);
  const [pageLimit, setPageLimit] = useState(100);
  const [limitDropdownOpen, setLimitDropdownOpen] = useState(false);
  const [searchText, setSearchText] = useState("");
  const [filterCompanyId, setFilterCompanyId] = useState(undefined);
  const { options: branchCompanyOptions, defaultCompanyId, isLoading: isBranchCompanyLoading } = useBranchCompanies();
  const initializedCompanyRef = useRef(null);
  useEffect(() => {
    if (defaultCompanyId && initializedCompanyRef.current !== defaultCompanyId) {
      initializedCompanyRef.current = defaultCompanyId;
      setFilterCompanyId(Number(defaultCompanyId));
    }
  }, [defaultCompanyId]);
  const [appliedFilters, setAppliedFilters] = useState(DEFAULT_APPLIED_FILTERS);
  const [tableData, setTableData] = useState([]);
  const [isFetching, setIsFetching] = useState(false);
  const [tableHeight, setTableHeight] = useState(600);
  const [, setStoneDetailModal] = useState({ open: false, data: null });
  const [bulkActionModal, setBulkActionModal] = useState({ open: false, actionKey: null });
  const [localIExportLoading, setLocalIExportLoading] = useState(false);
  const [localExportLoading, setLocalExportLoading] = useState(false);
  const [transferModalOpen, setTransferModalOpen] = useState(false);
  const [mixingModalOpen, setMixingModalOpen] = useState(false);
  const pageModalsRef = useRef(null);
  const [filterForm] = Form.useForm();
  const [advancedFilterForm] = Form.useForm();
  const stoneTypeFw = Form.useWatch("stoneTypeFw", filterForm) || "";
  const [caratFrom, setCaratFrom] = useState("");
  const [caratTo, setCaratTo] = useState("");
  const {
    loading: aiAlertLoading,
    result: aiAlertResult,
    error: aiAlertError,
    panelOpen: aiPanelOpen,
    setPanelOpen: setAiPanelOpen,
  } = useAiStockAlert();
  const [successModal, setSuccessModal] = useState({
    open: false,
    actionType: "sale",
    stone: {},
    count: 0,
    outwardId: null,
  });
  const [saleSuccessModal, setSaleSuccessModal] = useState({
    open: false,
    actionType: "sale",
    outwardId: null,
    data: {},
  });
  const [transferSuccessModal, setTransferSuccessModal] = useState({
    open: false,
    data: {},
  });
  const [invoiceModal, setInvoiceModal] = useState({
    open: false,
    record: null,
    printType: "memo",
  });
  const companyName = useAuthStore((s) => s.companyName);
  const companyLogo = useAuthStore((s) => s.companyLogo);

  useEffect(() => {
    const idleId = window.requestIdleCallback
      ? window.requestIdleCallback(() => {
        import("./InventoryPageModals");
        import("../../components/inventory/InventoryBulkActionModal");
      }, { timeout: 2500 })
      : window.setTimeout(() => {
        import("./InventoryPageModals");
        import("../../components/inventory/InventoryBulkActionModal");
      }, 1200);
    return () => {
      if (window.cancelIdleCallback && typeof idleId === "number") {
        window.cancelIdleCallback(idleId);
      } else {
        window.clearTimeout(idleId);
      }
    };
  }, []);

  useEffect(() => {
    selectionStore.setVisibleIds(tableData.map((row) => row.id));
  }, [tableData, selectionStore]);

  const showSuccessModal = (actionType, rows = [], meta = {}) => {
    const list = Array.isArray(rows) ? rows : (rows ? [rows] : []);
    const count = list.length;
    const first = list[0] || {};
    const outwardId = meta.outwardId != null ? Number(meta.outwardId) || null : null;

    if (count === 1) {
      setSuccessModal({
        open: true,
        actionType,
        count: 1,
        outwardId,
        stone: {
          sku: first.sku || first.SKU || first.name || first.diamond_no || "",
          name: first.sku || first.SKU || first.name || "",
          carat: first.polishCarat ?? first.carat ?? first.polish_carat ?? first.weight ?? "",
          shape: first.shape || first.Shape || "",
          clarity: first.clarity || first.Clarity || first.mainClarity || first.in_house_clarity || "",
        },
      });
    } else if (count > 1) {
      const totalCarat = list.reduce(
        (sum, r) => sum + (Number(r.polishCarat ?? r.carat ?? r.polish_carat ?? r.weight) || 0),
        0
      );
      const uniqueShapes = [...new Set(list.map((r) => r.shape || r.Shape).filter(Boolean))];
      const uniqueClarities = [...new Set(list.map((r) => r.clarity || r.Clarity || r.mainClarity || r.in_house_clarity).filter(Boolean))];

      setSuccessModal({
        open: true,
        actionType,
        count,
        outwardId,
        stone: {
          sku: `${count} Items`,
          name: `${count} Items`,
          carat: totalCarat > 0 ? `${totalCarat.toFixed(2)} ct` : "",
          shape: uniqueShapes.length === 1 ? uniqueShapes[0] : (uniqueShapes.length > 1 ? "MIX" : "-"),
          clarity: uniqueClarities.length === 1 ? uniqueClarities[0] : (uniqueClarities.length > 1 ? "MIX" : "-"),
        },
      });
    } else {
      setSuccessModal({
        open: true,
        actionType,
        count: 0,
        outwardId,
        stone: {},
      });
    }
  };

  const printTypeForAction = (actionType) => {
    if (actionType === "sale") return "sale";
    if (actionType === "export") return "export";
    return "memo";
  };

  const handleOpenMemoInvoice = useCallback(async ({ invoiceno, type = "memo", outwardId, entryno }) => {
    const targetId = outwardId || entryno;
    let record = null;
    if (targetId) {
      try {
        const res = await fetchOutwardById(targetId);
        if (res?.status && res?.Data) {
          record = {
            ...res.Data,
            products: Array.isArray(res.products) ? res.products : [],
          };
        }
      } catch (err) {
        console.error("fetchOutwardById error:", err);
      }
    }
    if (!record && invoiceno) {
      try {
        const res = await api.post(ENDPOINTS.transactionStock.outward.list, { invoiceno: String(invoiceno).trim() });
        const list = res?.data?.Data || res?.data?.data || [];
        if (Array.isArray(list) && list.length > 0) {
          const found = list[0];
          if (found?.id) {
            const full = await fetchOutwardById(found.id);
            if (full?.status && full?.Data) {
              record = {
                ...full.Data,
                products: Array.isArray(full.products) ? full.products : (found.products || []),
              };
            }
          }
          if (!record) record = found;
        }
      } catch (err) {
        console.error("fetch outward list by invoiceno error:", err);
      }
    }
    if (record) {
      const pType = type === "consign" ? "consign" : (type === "sale" ? "sale" : "memo");
      setInvoiceModal({
        open: true,
        record,
        printType: pType,
      });
    } else {
      toastWarning("Invoice record not found.");
    }
  }, []);

  const handleSuccessPrint = useCallback(async (outwardIdOverride, actionTypeOverride) => {
    const outwardId = outwardIdOverride || successModal.outwardId;
    const actionType = actionTypeOverride || successModal.actionType;
    if (!outwardId) {
      toastWarning("No invoice available to print yet.");
      return;
    }
    try {
      const res = await fetchOutwardById(outwardId);
      if (!res?.status) {
        toastApiError(res);
        return;
      }
      const row = res?.Data || res?.data || null;
      if (!row) {
        toastWarning("Invoice record not found.");
        return;
      }
      const products = Array.isArray(res?.products) ? res.products : [];
      setInvoiceModal({
        open: true,
        record: { ...row, products },
        printType: printTypeForAction(actionType),
      });
    } catch (err) {
      toastApiError(err);
    }
  }, [successModal.outwardId, successModal.actionType]);

  useEffect(() => {
    advancedFilterForm.setFieldsValue({ color: undefined });
  }, [stoneTypeFw, advancedFilterForm]);

  useEffect(() => {
    const entry = new URLSearchParams(location.search).get('entry');
    if (entry && INVENTORY_ENTRY_ROUTES[entry]) {
      navigate(INVENTORY_ENTRY_ROUTES[entry], { replace: true });
    }
  }, [location.search, navigate]);

  const companyFilterParams = useMemo(
    () => (filterCompanyId ? { filterCompanyId } : {}),
    [filterCompanyId],
  );

  const { data: summaryRes } = useFetchApi(
    "myInventorySummary",
    ENDPOINTS.product.inventorySummary,
    companyFilterParams,
  );
  const summaryTotals = summaryRes?.Data?.totals;

  const limit = pageLimit === "all" ? INVENTORY_ALL_LIMIT : Number(pageLimit) || 100;
  const inventoryQueryParams = useMemo(
    () => ({ limit, offset: 1, ...appliedFilters, ...companyFilterParams }),
    [limit, appliedFilters, companyFilterParams],
  );

  const queryClient = useQueryClient();

  const {
    holdModal: holdActionState,
    holdLoading,
    closeHoldModal,
    submitHoldModal,
    handleHoldAction,
  } = useInventoryHoldActions({
    onSuccess: () => {
      setSelectedRowKeys([]);
      setOffset(1);
      queryClient.invalidateQueries({ queryKey: ["GetProductData"] });
    },
  });

  const { changePriceLoading, submitChangePrice } = useInventoryChangePriceActions({
    onSuccess: () => {
      setSelectedRowKeys([]);
      setOffset(1);
      queryClient.invalidateQueries({ queryKey: ["GetProductData"] });
    },
  });

  const { labelA4Loading, printLabelA4 } = useInventoryLabelA4Actions({
    onSuccess: () => {
      setSelectedRowKeys([]);
    },
  });

  const { labelLoading, printLabel } = useInventoryLabelActions({
    onSuccess: () => {
      setSelectedRowKeys([]);
    },
  });

  const { iExportLoading, submitIExport } = useInventoryIExportActions({
    onSuccess: () => {
      setSelectedRowKeys([]);
    },
  });

  const { exportLoading, submitExport } = useInventoryExportActions({
    onSuccess: () => {
      setSelectedRowKeys([]);
    },
  });

  const { mailLoading, submitMail } = useInventoryMailActions({
    onSuccess: () => {
      setSelectedRowKeys([]);
    },
  });

  const [cachedTotalSummary, setCachedTotalSummary] = useState(null);

  const { data: productData, isLoading, isFetching: isInventoryFetching, isPlaceholderData, refetch: refetchInventory } = useFetchApi(
    "GetProductData",
    ENDPOINTS.product.inventory,
    inventoryQueryParams,
    'GET',
    { placeholderData: (prev) => prev, staleTime: 60 * 1000 }
  );

  const handlePageLimitChange = useCallback((value) => {
    // Instant close — paint closed dropdown before heavy limit reload
    flushSync(() => {
      setLimitDropdownOpen(false);
    });

    const nextLimit = value === "all" ? INVENTORY_ALL_LIMIT : Number(value) || 100;
    const nextParams = {
      limit: nextLimit,
      offset: 1,
      ...appliedFilters,
      ...(filterCompanyId ? { filterCompanyId } : {}),
    };

    // Defer fetch/state so close stays snappy
    window.setTimeout(() => {
      void queryClient.fetchQuery({
        queryKey: ["GetProductData", ENDPOINTS.product.inventory, nextParams, "GET"],
        queryFn: async () => {
          const res = await api.get(ENDPOINTS.product.inventory, { params: nextParams });
          return res.data;
        },
      });
      setPageLimit(value);
      setOffset(1);
    }, 0);
  }, [appliedFilters, filterCompanyId, queryClient]);

  useEffect(() => {
    if (productData?.TotalData?.TotalItems != null) {
      setCachedTotalSummary(productData.TotalData);
    }
  }, [productData]);

  const { data: categoryData } = useFetchApi(
    "inventoryCategoryOptions",
    ENDPOINTS.category.list,
    { limit: 500, offset: 0 },
  );

  const categoryOptions = useMemo(() => {
    const rows = categoryData?.Data;
    if (!Array.isArray(rows)) return [];
    return rows.map((item) => ({
      label: item.name,
      value: String(item.id),
    }));
  }, [categoryData]);

  const compactFilterFields = useMemo(() => [
    {
      name: "inStock", label: "GIA", type: "select", span: 2, width: "45px",
      options: [
        { label: "GIA", value: "GIA" }, { label: "Non-GIA", value: "NON-GIA" },
        { label: "All Stock", value: "ALL STOCK" }, { label: "On Hand GIA", value: "ON HAND GIA" },
        { label: "On Hand Non-GIA", value: "ON HAND NON-GIA" }, { label: "On Hand Stock", value: "ON HAND STOCK" }
      ]
    },
    {
      name: "lab", label: "Lab", type: "select", span: 2, width: "45px",
      options: [
        { label: "GIA", value: "GIA" }, { label: "IGI", value: "IGI" },
        { label: "CGL", value: "CGL" }, { label: "AGT", value: "AGT" }
      ]
    },
    {
      name: "outStock", label: "Out Stock", type: "select", span: 2, width: "45px",
      options: [
        { label: "GIA - Out Memo", value: "GIA - Out Memo" }, { label: "GIA - On Hold", value: "GIA - On Hold" },
        { label: "NON-GIA - Memo", value: "NON-GIA - Memo" }, { label: "NON-GIA - On Hold", value: "NON-GIA - On Hold" },
        { label: "ALL STOCK - Memo", value: "ALL STOCK - Memo" }, { label: "ALL STOCK - On Hold", value: "ALL STOCK - On Hold" },
        { label: "Lab", value: "Lab" }
      ]
    },
    {
      name: "type", label: "Group", type: "select", span: 2, width: "45px",
      options: [
        { label: "Single", value: "single" }, { label: "Box", value: "box" },
        { label: "Parcel", value: "parcel" }, { label: "Pair", value: "pair" }
      ]
    },
    {
      name: "category", label: "Category", type: "select", span: 2, width: "45px",
      options: categoryOptions,
    },
    {
      name: "rowStatus", label: "Status", type: "select", span: 2, width: "45px",
      options: [
        { label: "On Hold (Gray)", value: "hold" },
        { label: "On Memo / Consign (Red)", value: "memo" },
        { label: "Certified (Blue)", value: "certified" },
        { label: "Sent to Lab (Green)", value: "lab" },
        { label: "Available / On Hand", value: "available" },
      ]
    },
    { name: "stoneTypeFw", label: "Stone Type", type: "radio", span: 2 },
  ], [categoryOptions]);

  const filterFields = useMemo(() => [
    {
      name: "shape", label: "Shape", type: "select", span: 2, width: "45px",
      options: SHAPE_OPTIONS,
    },
    {
      name: "clarity", label: "Clarity", type: "select", span: 2, width: "45px",
      options: CLARITY_OPTIONS,
    },
    {
      name: "color", label: "Color", type: "select", span: 2, width: "45px",
      options: stoneTypeFw === "W" ? WHITE_COLOR_OPTIONS : FANCY_COLOR_OPTIONS,
    },
    {
      name: "intensity", label: "Intensity", type: "select", span: 2, width: "45px",
      options: INTENSITY_OPTIONS,
    },
    {
      name: "overtone", label: "Overtone", type: "select", span: 2, width: "45px",
      options: [
        { label: "Bluish", value: "Bluish" }, { label: "Brownish", value: "Brownish" },
        { label: "Grayish", value: "Grayish" }, { label: "Greenish", value: "Greenish" },
        { label: "None", value: "None" }, { label: "Orangey", value: "Orangey" },
        { label: "Pinkish", value: "Pinkish" }, { label: "Purplish", value: "Purplish" },
        { label: "Reddish", value: "Reddish" }, { label: "Yellowish", value: "Yellowish" }
      ]
    },
    {
      name: "fluorescence", label: "Fluorescence", type: "select", span: 2, width: "45px",
      options: [
        { label: "STG", value: "STG" }, { label: "NON", value: "NON" },
        { label: "MED", value: "MED" }, { label: "FNT", value: "FNT" },
        { label: "VST", value: "VST" }
      ]
    },
    {
      name: "package", label: "Package", type: "select", span: 2, width: "45px",
      options: [
        { label: "SB", value: "SB" }, { label: "BAGS JEWEL", value: "BAGS JEWEL" },
        { label: "BIG SB", value: "BIG SB" }, { label: "BRC", value: "BRC" },
        { label: "SMALL BRC", value: "SMALL BRC" }, { label: "BOX", value: "BOX" },
        { label: "BAGS", value: "BAGS" }, { label: "S BOX", value: "S BOX" }
      ]
    },
    {
      name: "location", label: "Location", type: "select", span: 2, width: "45px",
      options: [
        { label: "HK", value: "HK" }, { label: "Hong Kong", value: "Hong Kong" },
        { label: "NY", value: "NY" }, { label: "Mumbai", value: "Mumbai" },
        { label: "Antwerp", value: "Antwerp" }
      ]
    },
    {
      name: "group", label: "Group", type: "select", span: 2, width: "45px",
      options: [
        { label: "TRAY-12", value: "TRAY-12" }, { label: "TRAY-11", value: "TRAY-11" },
        { label: "TRAY-7", value: "TRAY-7" }, { label: "A+", value: "A+" },
        { label: "YELLOW", value: "YELLOW" }, { label: "PINK", value: "PINK" },
        { label: "LC", value: "LC" }, { label: "ROUGH DIAMOND", value: "ROUGH DIAMOND" }
      ]
    },
    {
      name: "subGroup", label: "Sub Group", type: "select", span: 2, width: "45px",
      options: [
        { label: "SB", value: "SB" }, { label: "FVOY-01", value: "FVOY-01" },
        { label: "2017/6", value: "2017/6" }, { label: "BIG SB", value: "BIG SB" },
        { label: "BAGS", value: "BAGS" }, { label: "S BOX", value: "S BOX" }
      ]
    }
  ], [stoneTypeFw]);

  const openActionSuccessModal = (actionType, payload, result, affectedRows) => {
    const totalPcs = affectedRows.reduce((sum, r) => sum + (Number(r.polishPcs ?? r.pcs) || 1), 0);
    const totalCarat = affectedRows.reduce((sum, r) => sum + (Number(r.polishCarat ?? r.carat) || 0), 0);
    const totalAmount = payload?.finalAmount != null
      ? Number(payload.finalAmount)
      : affectedRows.reduce((sum, r) => sum + (Number(r.amount) || 0), 0);

    setSaleSuccessModal({
      open: true,
      actionType,
      outwardId: result?.id || null,
      data: {
        invoiceNo: payload?.invoiceno || result?.invoice_no || "",
        entryNo: payload?.entryno || "",
        date: payload?.date || "",
        partyName: payload?._partyLabel || "",
        companyName: payload?._operatingCompanyLabel || companyName || "",
        items: affectedRows,
        totalPcs,
        totalCarat,
        totalAmount,
      },
    });
  };

  const handleMemoSubmit = async (payload) => {
    const result = await sendToOutward(payload);
    if (!result?.status) {
      throw new Error(result?.message || "");
    }
    toastApiSuccess(result);
    const affectedRows = (payload?._submittedRows && payload._submittedRows.length > 0)
      ? payload._submittedRows
      : selectedRows;
    openActionSuccessModal("memo", payload, result, affectedRows);
    setSelectedRowKeys([]);
    setOffset(1);
    queryClient.invalidateQueries({ queryKey: [TRANSACTION_STOCK_KEYS.outMemo] });
    queryClient.invalidateQueries({ queryKey: ["GetProductData"] });
    queryClient.invalidateQueries({ queryKey: ["myInventorySummary"] });
    queryClient.invalidateQueries({ queryKey: ["OutwardList"] });
    queryClient.invalidateQueries({ queryKey: ["getIncrement"] });
    await refetchInventory();
  };

  const handleSaleSubmit = async (payload) => {
    const result = await sendToOutward(payload);
    if (!result?.status) {
      throw new Error(result?.message || "");
    }
    toastApiSuccess(result);
    const affectedRows = (payload?._submittedRows && payload._submittedRows.length > 0)
      ? payload._submittedRows
      : selectedRows;

    openActionSuccessModal("sale", payload, result, affectedRows);
    setSelectedRowKeys([]);
    setOffset(1);
    queryClient.invalidateQueries({ queryKey: [TRANSACTION_STOCK_KEYS.sale] });
    queryClient.invalidateQueries({ queryKey: ["INTER_TRANSFER_SALE"] });
    queryClient.invalidateQueries({ queryKey: ["INTER_TRANSFER_PURCHASE"] });
    queryClient.invalidateQueries({ queryKey: ["companyTransferList"] });
    queryClient.invalidateQueries({ queryKey: ["GetProductData"] });
    queryClient.invalidateQueries({ queryKey: ["myInventorySummary"] });
    queryClient.invalidateQueries({ queryKey: ["OutwardList"] });
    queryClient.invalidateQueries({ queryKey: ["getIncrement"] });
    await refetchInventory();
  };

  const handleConsignSubmit = async (payload) => {
    const result = await sendToOutward(payload);
    if (!result?.status) {
      throw new Error(result?.message || "");
    }
    toastApiSuccess(result);
    const affectedRows = (payload?._submittedRows && payload._submittedRows.length > 0)
      ? payload._submittedRows
      : selectedRows;
    openActionSuccessModal("consign", payload, result, affectedRows);
    setSelectedRowKeys([]);
    setOffset(1);
    queryClient.invalidateQueries({ queryKey: [TRANSACTION_STOCK_KEYS.outMemo] });
    queryClient.invalidateQueries({ queryKey: ["GetProductData"] });
    queryClient.invalidateQueries({ queryKey: ["myInventorySummary"] });
    queryClient.invalidateQueries({ queryKey: ["OutwardList"] });
    queryClient.invalidateQueries({ queryKey: ["getIncrement"] });
    await refetchInventory();
  };

  const handleLabSubmit = async (payload) => {
    const result = await sendToOutward(payload);
    if (!result?.status) {
      throw new Error(result?.message || "");
    }
    toastApiSuccess(result);
    const affectedRows = (payload?._submittedRows && payload._submittedRows.length > 0)
      ? payload._submittedRows
      : selectedRows;
    openActionSuccessModal("lab", payload, result, affectedRows);
    setSelectedRowKeys([]);
    setOffset(1);
    queryClient.invalidateQueries({ queryKey: [TRANSACTION_STOCK_KEYS.gia] });
    queryClient.invalidateQueries({ queryKey: ["GetProductData"] });
    queryClient.invalidateQueries({ queryKey: ["myInventorySummary"] });
    queryClient.invalidateQueries({ queryKey: ["OutwardList"] });
    queryClient.invalidateQueries({ queryKey: ["getIncrement"] });
    await refetchInventory();
  };

  const handleExportSubmit = async (payload) => {
    const result = await sendToOutward(payload);
    if (!result?.status) {
      throw new Error(result?.message || "");
    }
    toastApiSuccess(result);
    const affectedRows = (payload?._submittedRows && payload._submittedRows.length > 0)
      ? payload._submittedRows
      : selectedRows;
    openActionSuccessModal("export", payload, result, affectedRows);
    setSelectedRowKeys([]);
    setOffset(1);
    queryClient.invalidateQueries({ queryKey: [TRANSACTION_STOCK_KEYS.outMemo] });
    queryClient.invalidateQueries({ queryKey: ["GetProductData"] });
    queryClient.invalidateQueries({ queryKey: ["myInventorySummary"] });
    queryClient.invalidateQueries({ queryKey: ["OutwardList"] });
    queryClient.invalidateQueries({ queryKey: ["getIncrement"] });
    await refetchInventory();
  };

  const pageRef = useRef(null);
  const tableRef = useRef(null);
  const tableHeightRef = useRef(tableHeight);

  useEffect(() => {
    tableHeightRef.current = tableHeight;
  }, [tableHeight]);

  useEffect(() => {
    let rafId = 0;

    const updateTableHeight = () => {
      if (!pageRef.current) return;
      const nextHeight = measureInventoryTableHeight(pageRef.current, tableHeightRef.current);
      if (nextHeight !== tableHeightRef.current) {
        tableHeightRef.current = nextHeight;
        setTableHeight(nextHeight);
      }
    };

    const scheduleUpdate = () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      rafId = window.requestAnimationFrame(updateTableHeight);
    };

    scheduleUpdate();
    window.addEventListener("resize", scheduleUpdate);

    let resizeObserver;
    if (typeof ResizeObserver !== "undefined") {
      resizeObserver = new ResizeObserver(scheduleUpdate);
      if (pageRef.current) resizeObserver.observe(pageRef.current);
      const filterEl = pageRef.current?.querySelector(".inventory-filter-wrapper");
      if (filterEl) resizeObserver.observe(filterEl);
    }

    return () => {
      window.removeEventListener("resize", scheduleUpdate);
      if (rafId) window.cancelAnimationFrame(rafId);
      resizeObserver?.disconnect();
    };
  }, []);

  useEffect(() => {
    const rafId = window.requestAnimationFrame(() => {
      if (!pageRef.current) return;
      const nextHeight = measureInventoryTableHeight(pageRef.current, tableHeightRef.current);
      if (nextHeight !== tableHeightRef.current) {
        tableHeightRef.current = nextHeight;
        setTableHeight(nextHeight);
      }
    });
    return () => window.cancelAnimationFrame(rafId);
  }, [tableData.length, isLoading, isFetching]);

  const loadingNextPageRef = useRef(false);
  const tableDataLengthRef = useRef(tableData.length);
  const isFetchingRef = useRef(false);
  const totalAvailableRef = useRef(Infinity);

  useEffect(() => {
    tableDataLengthRef.current = tableData.length;
  }, [tableData.length]);

  useEffect(() => {
    isFetchingRef.current = isInventoryFetching || isLoading;
    if (!isInventoryFetching && !isLoading) {
      loadingNextPageRef.current = false;
    }
  }, [isInventoryFetching, isLoading]);

  useEffect(() => {
    const td = productData?.TotalData || cachedTotalSummary;
    if (td?.TotalItems != null || td?.totalProducts != null) {
      totalAvailableRef.current = Number(td.TotalItems ?? td.totalProducts ?? Infinity);
    }
  }, [productData, cachedTotalSummary]);

  // Map in render (not startTransition/useEffect) so rows exist in the same paint as API data.
  // Deferred mapping was ending the loader 2–3s before the table filled.
  const companyMetaById = useMemo(() => {
    const map = new Map();
    for (const opt of branchCompanyOptions || []) {
      map.set(Number(opt.value), {
        code: opt.code || "",
        name: opt.name || String(opt.label || "").replace(/\s*\([^)]*\)\s*$/, ""),
        address: opt.address || "",
        number: opt.number || "",
        email: opt.email || "",
        website: opt.website || "",
        rapnetId: opt.rapnetId || "",
      });
    }
    return map;
  }, [branchCompanyOptions]);

  const apiMappedRows = useMemo(() => {
    if (isPlaceholderData) return null;
    const rows = productData?.Data;
    if (!Array.isArray(rows) || rows.length === 0) return null;
    return rows.map((item, index) => {
      const mapped = mapInventoryProductRow(item, index, 1, 0);
      if (mapped.company) {
        const meta = companyMetaById.get(Number(mapped.company));
        if (meta) {
          mapped.companyCode = mapped.companyCode || meta.code || "";
          mapped.companyName = mapped.companyName || meta.name || "";
          mapped.companyAddress = mapped.companyAddress || meta.address || "";
          mapped.companyNumber = mapped.companyNumber || meta.number || "";
          mapped.companyEmail = mapped.companyEmail || meta.email || "";
          mapped.companyWebsite = mapped.companyWebsite || meta.website || "";
          mapped.companyRapnetId = mapped.companyRapnetId || meta.rapnetId || "";
        }
      }
      return mapped;
    });
  }, [productData, isPlaceholderData, companyMetaById]);

  useEffect(() => {
    if (isPlaceholderData) {
      setIsFetching(false);
      return;
    }
    if (apiMappedRows) {
      setTableData(apiMappedRows);
    } else if (!isInventoryFetching && !isLoading) {
      setTableData([]);
    }
    setIsFetching(false);
    loadingNextPageRef.current = false;
  }, [apiMappedRows, isInventoryFetching, isLoading, isPlaceholderData]);

  const handleRemarkSave = useCallback(async (productId, nextRemark) => {
    try {
      const res = await api.post(ENDPOINTS.product.updateRemark, {
        id: Number(productId),
        remark: nextRemark,
      });
      if (res?.data?.status === false) {
        throw new Error(res?.data?.message || "Failed to update remark");
      }
      setTableData((prev) =>
        prev.map((row) =>
          String(row.id) === String(productId) ? { ...row, remark: nextRemark } : row
        )
      );
      toastSuccess(res?.data?.message || "Remark updated");
    } catch (error) {
      toastApiError(error);
      throw error;
    }
  }, []);

  const columns = useMemo(() => [
    {
      title: <SelectAllCheckbox />,
      key: "selection_custom",
      dataIndex: "id",
      width: 36,
      align: "center",
      fixed: "left",
      className: "ant-table-selection-column",
      shouldCellUpdate: () => true,
      render: (id) => <SelectionCheckbox id={String(id)} />,
    },
    { title: "No", key: "no", dataIndex: "no", width: 52, align: "center", fixed: "left" },
    {
      title: "Company Code",
      key: "companyCode",
      dataIndex: "companyCode",
      width: 106,
      align: "center",
      ellipsis: true,
      render: (v, r) => {
        if (!v) return "-";
        return (
          <CompanyCodeBadge
            companyId={r.company}
            code={v}
            name={r.companyName}
            title={r.companyName || undefined}
          />
        );
      },
    },
    {
      title: "Status",
      key: "status",
      width: 112,
      align: "center",
      fixed: "left",
      filters: [
        { text: "Available", value: "available" },
        { text: "Hold", value: "hold" },
        { text: "Memo", value: "memo" },
        { text: "Consign", value: "consign" },
        { text: "Lab", value: "lab" },
      ],
      filterSearch: true,
      onFilter: (value, record) =>
        getInventoryRowStatus(record).value === String(value).trim().toLowerCase(),
      render: (_, record) => {
        const status = getInventoryRowStatus(record);
        const formattedHoldDate =
          status.value === "hold" && record?.holdDate && dayjs(record.holdDate).isValid()
            ? dayjs(record.holdDate).format("DD-MM-YYYY")
            : null;
        const holdTooltip =
          status.value === "hold"
            ? [
                formattedHoldDate ? `Unhold Date: ${formattedHoldDate}` : "On Hold (No expiry date)",
                record?.holdDescription ? `Note: ${record.holdDescription}` : null,
              ]
                .filter(Boolean)
                .join(" | ")
            : "";
        const statusTag = (
          <Tag color={status.color} style={{ margin: 0, cursor: status.value === "hold" ? "help" : undefined }}>
            {status.label}
          </Tag>
        );
        return (
          <span style={{ display: "inline-flex", alignItems: "center", gap: 5, whiteSpace: "nowrap" }}>
            <Gem
              size={13}
              aria-label="Natural Diamond"
              style={{ color: "var(--color-primary, #1677ff)", flexShrink: 0 }}
            />
            {status.value === "hold" ? (
              <Tooltip title={holdTooltip}>{statusTag}</Tooltip>
            ) : (
              statusTag
            )}
          </span>
        );
      },
    },
    {
      title: "SKU", key: "sku", dataIndex: "sku", width: 100, ellipsis: true, align: "center",
      sorter: (a, b) => String(a.sku || "").localeCompare(String(b.sku || ""), undefined, { numeric: true, sensitivity: "base" }),
      render: (text, record) => <SkuLink sku={text} record={record} />,
    },
    {
      title: "Lab", key: "lab", dataIndex: "lab", width: 58, align: "center",
      filters: [
        { text: 'GIA', value: 'GIA' },
        { text: 'IGI', value: 'IGI' },
        { text: 'HRD', value: 'HRD' },
        { text: 'CGL', value: 'CGL' },
        { text: 'AGT', value: 'AGT' },
      ],
      filterSearch: true,
      onFilter: (value, record) =>
        String(record.lab || "").trim().toLowerCase() === String(value).trim().toLowerCase(),
      render: (lab) => {
        if (!lab || !String(lab).trim()) return "-";
        const colorMap = { GIA: "blue", gia: "blue", IGI: "green", igi: "green", HRD: "gold", hrd: "gold", CGL: "orange", AGT: "purple" };
        return <Tag color={colorMap[String(lab).trim()] || "default"} className="inventory-lab-tag">{lab}</Tag>;
      }
    },
    {
      title: "Certificate", key: "certificate", dataIndex: "certificate", width: 118, ellipsis: true, align: "center",
      render: (text) => text ? (
        <a href={`https://www.gia.edu/report-check?reportno=${text}`} target="_blank" rel="noopener noreferrer">
          {text}
        </a>
      ) : null
    },
    {
      title: "Shape", key: "shape", dataIndex: "shape", width: 82, ellipsis: true, align: "center",
      filters: [
        { text: 'Round', value: 'Round' },
        { text: 'Cushion', value: 'Cushion' },
        { text: 'Oval', value: 'Oval' },
        { text: 'Heart', value: 'Heart' },
        { text: 'Marquise', value: 'Marquise' },
        { text: 'Emerald', value: 'Emerald' },
        { text: 'Radiant', value: 'Radiant' },
        { text: 'Pear', value: 'Pear' },
        { text: 'Rose', value: 'Rose' },
        { text: 'Princess', value: 'Princess' },
        { text: 'Other', value: 'Other' },
      ],
      filterSearch: true,
      onFilter: (value, record) =>
        String(record.shape || "").trim().toLowerCase() === String(value).trim().toLowerCase(),
    },
    {
      title: "PCS",
      key: "polishPcs",
      dataIndex: "polishPcs",
      width: 84,
      align: "center",
      render: (value, record) => (
        <InventoryPcsCell
          polishPcs={value}
          memoPcs={record.memoPcs}
          memoItems={record.memoItems}
          memoHistory={record.memoHistory}
          onOpenInvoice={handleOpenMemoInvoice}
        />
      ),
    },
    {
      title: "Carat",
      key: "polishCarat",
      dataIndex: "polishCarat",
      width: 72,
      align: "right",
      sorter: (a, b) => (Number(a.polishCarat) || 0) - (Number(b.polishCarat) || 0),
      render: (value, record) => (
        <InventoryCaratCell
          polishCarat={value}
          memoCarat={record.memoCarat}
          memoItems={record.memoItems}
          memoHistory={record.memoHistory}
          onOpenInvoice={handleOpenMemoInvoice}
        />
      ),
    },
    { title: "Full Color", key: "color", dataIndex: "color", width: 80, ellipsis: true, align: "center" },
    { title: "Argyle Color", key: "argyleColor", dataIndex: "argyleColor", width: 109, ellipsis: true, align: "center" },
    { title: "In-House Clarity", key: "mainClarity", dataIndex: "mainClarity", width: 130, ellipsis: true, align: "center" },
    {
      title: "Clarity", key: "clarity", dataIndex: "clarity", width: 92, ellipsis: true, align: "center",
      filters: [
        { text: 'FL', value: 'FL' },
        { text: 'IF', value: 'IF' },
        { text: 'VVS1', value: 'VVS1' },
        { text: 'VVS2', value: 'VVS2' },
        { text: 'VVS', value: 'VVS' },
        { text: 'VS1', value: 'VS1' },
        { text: 'VS2', value: 'VS2' },
        { text: 'VS', value: 'VS' },
        { text: 'SI1', value: 'SI1' },
        { text: 'SI2', value: 'SI2' },
        { text: 'SI3', value: 'SI3' },
        { text: 'SI', value: 'SI' },
        { text: 'I1', value: 'I1' },
        { text: 'I2', value: 'I2' },
        { text: 'I3', value: 'I3' },
      ],
      filterSearch: true,
      onFilter: (value, record) =>
        String(record.clarity || "").trim().toLowerCase() === String(value).trim().toLowerCase(),
    },
    {
      title: "Rap",
      key: "rapPrice",
      dataIndex: "rapPrice",
      width: 92,
      align: "center",
      className: "inventory-finance-col inventory-rap-col",
      render: (v) =>
        v ? (
          <span className="inventory-finance-value inventory-rap-value">${Number(v).toLocaleString()}</span>
        ) : (
          <span className="inventory-finance-empty">-</span>
        ),
      sorter: (a, b) => (Number(a.rapPrice) || 0) - (Number(b.rapPrice) || 0),
    },
    {
      title: "Cost",
      key: "cost",
      dataIndex: "cost",
      width: 88,
      align: "center",
      className: "inventory-finance-col inventory-cost-col",
      render: (v) =>
        v ? (
          <span className="inventory-finance-value inventory-cost-value">${Number(v).toLocaleString()}</span>
        ) : (
          <span className="inventory-finance-empty">-</span>
        ),
      sorter: (a, b) => (Number(a.cost) || 0) - (Number(b.cost) || 0),
    },
    {
      title: "Price",
      key: "price",
      dataIndex: "price",
      width: 92,
      align: "right",
      className: "inventory-finance-col inventory-price-col",
      render: (v) => (
        <span className="inventory-finance-value inventory-price-value">${Number(v || 0).toLocaleString()}</span>
      ),
      sorter: (a, b) => (Number(a.price) || 0) - (Number(b.price) || 0),
    },
    {
      title: "Amount",
      key: "amount",
      dataIndex: "amount",
      width: 100,
      align: "right",
      className: "inventory-finance-col inventory-amount-col",
      render: (v) => (
        <span className="inventory-finance-value inventory-amount-value">${Number(v || 0).toLocaleString()}</span>
      ),
      sorter: (a, b) => (Number(a.amount) || 0) - (Number(b.amount) || 0),
    },
    { title: "Size", key: "size", dataIndex: "size", width: 70, ellipsis: true, align: "center" },
    {
      title: "Flourescence", key: "fluorescence", dataIndex: "fluorescence", width: 50, ellipsis: true, align: "center",
      filters: [
        { text: 'NON', value: 'NON' },
        { text: 'FNT', value: 'FNT' },
        { text: 'MED', value: 'MED' },
        { text: 'STG', value: 'STG' },
        { text: 'VST', value: 'VST' },
      ],
      filterSearch: true,
      onFilter: (value, record) => {
        const val = String(value).trim().toLowerCase();
        const f = String(record.fluorescence || "").trim().toLowerCase();
        if (val === 'non') return f === 'non' || f === 'none';
        if (val === 'fnt') return f === 'fnt' || f === 'faint';
        if (val === 'med') return f === 'med' || f === 'medium';
        if (val === 'stg') return f === 'stg' || f === 'strong';
        if (val === 'vst') return f === 'vst' || f === 'very strong';
        return f === val;
      },
    },
    {
      title: "Cut", key: "cut", dataIndex: "cut", width: 56, ellipsis: true, align: "center",
      filters: [
        { text: 'EX', value: 'EX' },
        { text: 'VG', value: 'VG' },
        { text: 'GD', value: 'GD' },
        { text: 'FR', value: 'FR' },
      ],
      filterSearch: true,
      onFilter: (value, record) =>
        String(record.cut || "").trim().toLowerCase() === String(value).trim().toLowerCase(),
    },
    {
      title: "Polish", key: "polish", dataIndex: "polish", width: 52, ellipsis: true, align: "center",
      filters: [
        { text: 'EX', value: 'EX' },
        { text: 'VG', value: 'VG' },
        { text: 'GD', value: 'GD' },
        { text: 'FR', value: 'FR' },
      ],
      filterSearch: true,
      onFilter: (value, record) =>
        String(record.polish || "").trim().toLowerCase() === String(value).trim().toLowerCase(),
    },
    {
      title: "Symm", key: "symmetry", dataIndex: "symmetry", width: 52, ellipsis: true, align: "center",
      filters: [
        { text: 'EX', value: 'EX' },
        { text: 'VG', value: 'VG' },
        { text: 'GD', value: 'GD' },
        { text: 'FR', value: 'FR' },
      ],
      filterSearch: true,
      onFilter: (value, record) =>
        String(record.symmetry || "").trim().toLowerCase() === String(value).trim().toLowerCase(),
    },
    { title: "Table%", key: "table", dataIndex: "table", width: 68, align: "center", sorter: (a, b) => (Number(a.table) || 0) - (Number(b.table) || 0) },
    { title: "Depth%", key: "depth", dataIndex: "depth", width: 68, align: "center", sorter: (a, b) => (Number(a.depth) || 0) - (Number(b.depth) || 0) },
    { title: "Measurmnt", key: "measurement", dataIndex: "measurement", width: 112, ellipsis: true, align: "center" },
    { title: "Girdle", key: "girdle", dataIndex: "girdle", width: 76, ellipsis: true, align: "center" },
    { title: "Mining", key: "mining", dataIndex: "mining", width: 76, ellipsis: true, align: "center" },
    { title: "Origin", key: "origin", dataIndex: "origin", width: 76, ellipsis: true, align: "center" },
    {
      title: "Intensity", key: "intensity", dataIndex: "intensity", width: 98, ellipsis: true, align: "center",
      filters: [
        { text: 'Faint', value: 'Faint' },
        { text: 'Very Light', value: 'Very Light' },
        { text: 'Light', value: 'Light' },
        { text: 'Fancy Light', value: 'Fancy Light' },
        { text: 'Fancy', value: 'Fancy' },
        { text: 'Fancy Intense', value: 'Fancy Intense' },
        { text: 'Fancy Vivid', value: 'Fancy Vivid' },
        { text: 'Fancy Deep', value: 'Fancy Deep' },
        { text: 'Fancy Dark', value: 'Fancy Dark' },
        { text: 'None', value: 'None' },
      ],
      filterSearch: true,
      onFilter: (value, record) =>
        String(record.intensity || "").trim().toLowerCase() === String(value).trim().toLowerCase(),
    },
    {
      title: "Overtone", key: "overTone", dataIndex: "overTone", width: 90, ellipsis: true, align: "center",
      filters: [
        { text: 'Bluish', value: 'Bluish' },
        { text: 'Brownish', value: 'Brownish' },
        { text: 'Grayish', value: 'Grayish' },
        { text: 'Greenish', value: 'Greenish' },
        { text: 'None', value: 'None' },
        { text: 'Orangey', value: 'Orangey' },
        { text: 'Pinkish', value: 'Pinkish' },
        { text: 'Purplish', value: 'Purplish' },
        { text: 'Reddish', value: 'Reddish' },
        { text: 'Yellowish', value: 'Yellowish' },
      ],
      filterSearch: true,
      onFilter: (value, record) =>
        String(record.overTone || "").trim().toLowerCase() === String(value).trim().toLowerCase(),
    },
    {
      title: "Color", key: "color", dataIndex: "color", width: 90, ellipsis: true, align: "center",
      filters: [
        { text: 'D', value: 'D' }, { text: 'E', value: 'E' },
        { text: 'F', value: 'F' }, { text: 'G', value: 'G' },
        { text: 'H', value: 'H' }, { text: 'I', value: 'I' },
        { text: 'J', value: 'J' }, { text: 'K', value: 'K' },
        { text: 'L', value: 'L' }, { text: 'M', value: 'M' },
        { text: 'White', value: 'White' },
        { text: 'Yellow', value: 'Yellow' },
        { text: 'Pink', value: 'Pink' },
        { text: 'Blue', value: 'Blue' },
        { text: 'Brown', value: 'Brown' },
        { text: 'Orange', value: 'Orange' },
        { text: 'Green', value: 'Green' },
      ],
      filterSearch: true,
      onFilter: (value, record) =>
        String(record.color || "").trim().toLowerCase() === String(value).trim().toLowerCase(),
    },
    {
      title: "Location", key: "location", dataIndex: "location", width: 112, ellipsis: true, render: renderLocationWithFlag, align: "center",
      filters: [
        { text: 'HK', value: 'HK' },
        { text: 'NY', value: 'NY' },
        { text: 'Mumbai', value: 'Mumbai' },
        { text: 'Antwerp', value: 'Antwerp' },
      ],
      filterSearch: true,
      onFilter: (value, record) => {
        const val = String(value).trim().toLowerCase();
        const loc = String(record.location || "").trim().toLowerCase();
        if (val === 'hk') return loc === 'hk' || loc.includes('hong kong');
        if (val === 'ny') return loc === 'ny' || loc.includes('new york');
        if (val === 'mumbai') return loc.includes('mumbai') || loc.includes('india');
        if (val === 'antwerp') return loc.includes('antwerp');
        return loc === val;
      },
    },
    {
      title: "Package", key: "package", dataIndex: "package", width: 88, ellipsis: true, align: "center",
      filters: [
        { text: 'SB', value: 'SB' },
        { text: 'BAGS', value: 'BAGS' },
        { text: 'JEWEL', value: 'JEWEL' },
        { text: 'BIG SB', value: 'BIG SB' },
        { text: 'BRC', value: 'BRC' },
        { text: 'SMALL BRC', value: 'SMALL BRC' },
        { text: 'BOX', value: 'BOX' },
        { text: 'BAGS S BOX', value: 'BAGS S BOX' },
      ],
      filterSearch: true,
      onFilter: (value, record) =>
        String(record.package || "").trim().toLowerCase() === String(value).trim().toLowerCase(),
    },
    { title: "BGM", key: "bgm", dataIndex: "bgm", width: 56, ellipsis: true, align: "center" },
    { title: "Eye Clean", key: "eyeClean", dataIndex: "eyeClean", width: 86, ellipsis: true, align: "center" },
    {
      title: "Main Group", key: "group", dataIndex: "group", width: 114, ellipsis: true, align: "center",
      filters: [
        { text: 'A+', value: 'A+' },
        { text: 'BA', value: 'BA' },
        { text: 'YELLOW', value: 'YELLOW' },
        { text: 'PINK', value: 'PINK' },
        { text: 'LC', value: 'LC' },
        { text: 'DC', value: 'DC' },
        { text: 'B-E', value: 'B-E' },
        { text: 'ROUGH DIA.', value: 'ROUGH DIA.' },
        { text: 'GH', value: 'GH' },
      ],
      filterSearch: true,
      onFilter: (value, record) =>
        String(record.group || "").trim().toLowerCase() === String(value).trim().toLowerCase(),
    },
    { title: "Sub Group", key: "subGroup", dataIndex: "subGroup", width: 96, ellipsis: true, align: "center" },
    {
      title: "Remark",
      key: "remark",
      dataIndex: "remark",
      width: 200,
      ellipsis: true,
      align: "center",
      shouldCellUpdate: (record, prev) => record.remark !== prev?.remark,
      render: (text, record) => (
        <EditableRemarkCell
          id={record.id}
          value={text}
          onSave={handleRemarkSave}
        />
      ),
    },
  ], [handleRemarkSave]);

  const ACTION_KEY_MAP = {
    onMemo: "memo",
    sale: "sell",
    export: "export",
  };

  const openBulkActionModal = async (key) => {
    const mapped = ACTION_KEY_MAP[key] || key;
    if (mapped === "reset" || key === "reset") {
      setSelectedRowKeys([]);
      return;
    }
    if (key === "onMemo" || mapped === "memo") {
      if (selectedRowKeys.length === 0) {
        toastWarning("Please select at least one diamond");
        return;
      }
      pageModalsRef.current?.openStock("memo");
      return;
    }
    if (key === "consignment" || key === "consign") {
      if (selectedRowKeys.length === 0) {
        toastWarning("Please select at least one diamond");
        return;
      }
      pageModalsRef.current?.openStock("consign");
      return;
    }
    if (key === "reservation") {
      if (selectedRowKeys.length === 0) {
        toastWarning("Please select at least one diamond");
        return;
      }
      pageModalsRef.current?.openReservation();
      return;
    }
    if (key === "sale" || mapped === "sell" || key === "sell") {
      if (selectedRowKeys.length === 0) {
        toastWarning("Please select at least one diamond");
        return;
      }
      const onHoldStones = selectedRows.filter((r) => r?.hold);
      if (onHoldStones.length) {
        toastWarning("One of the stones is on Hold. Please unhold first.");
        return;
      }
      const blockedOutward = selectedRows.filter((r) => {
        const o = String(r?.outward || "").toLowerCase().trim();
        return o && o !== "memo" && o !== "consign";
      });
      if (blockedOutward.length) {
        toastWarning("One of the stones is already dispatched or sent to Lab.");
        return;
      }
      pageModalsRef.current?.openStock("sell");
      return;
    }
    if (key === "lab") {
      if (selectedRowKeys.length === 0) {
        toastWarning("Please select at least one diamond");
        return;
      }
      const onLabStones = selectedRows.filter((r) => String(r?.outward || "").toLowerCase() === "lab");
      if (onLabStones.length) {
        toastWarning("Selected stone is already sent to Lab.");
        return;
      }
      const onMemoStones = selectedRows.filter((r) => {
        const o = String(r?.outward || "").toLowerCase();
        return o === "memo" || o === "consign" || Number(r?.memoCarat || 0) > 0;
      });
      if (onMemoStones.length) {
        toastWarning("One of the stones is on Memo. Please return from memo first.");
        return;
      }
      const onHoldStones = selectedRows.filter((r) => r?.hold);
      if (onHoldStones.length) {
        toastWarning("One of the stones is on Hold. Please unhold first.");
        return;
      }
      const otherOutward = selectedRows.filter((r) => String(r?.outward || "").trim());
      if (otherOutward.length) {
        toastWarning("One of the stones is already dispatched or outwarded.");
        return;
      }
      pageModalsRef.current?.openStock("lab");
      return;
    }
    if (key === "toExport") {
      if (selectedRowKeys.length === 0) {
        toastWarning("Please select at least one diamond");
        return;
      }
      const blocked = selectedRows.filter((row) => {
        const inward = String(row?.inward || "").toLowerCase();
        return (
          row?.hold
          || String(row?.outward || "").trim()
          || inward === "memo"
          || inward === "consign"
        );
      });
      if (blocked.length) {
        toastWarning("One of the stones is IN Memo/OUT Memo/Hold. Please purchase/return/unhold those stones first.");
        return;
      }
      pageModalsRef.current?.openStock("export");
      return;
    }
    if (key === "transfer" || key === "companyTransfer") {
      if (selectedRowKeys.length === 0) {
        toastWarning("Please select at least one diamond to transfer");
        return;
      }
      setTransferModalOpen(true);
      return;
    }
    if (key === "hold" || key === "unHold") {
      handleHoldAction(key, selectedRowKeys);
      return;
    }
    if (key === "mixing" || mapped === "mixing") {
      if (selectedRowKeys.length === 0) {
        toastWarning("Please select at least one diamond for Mixing");
        return;
      }
      setMixingModalOpen(true);
      return;
    }
    if (key === "addPackage") {
      if (selectedRowKeys.length === 0) {
        toastWarning("Please select at least one diamond");
        return;
      }
      pageModalsRef.current?.openPackage();
      return;
    }
    if (key === "printLabel" || mapped === "printLabel") {
      if (selectedRowKeys.length === 0) {
        toastWarning("Please select at least one diamond");
        return;
      }
      const selectedSet = new Set(selectedRowKeys.map(String));
      const skus = tableData
        .filter((row) => selectedSet.has(String(row.id)))
        .map((row) => row.sku)
        .filter(Boolean);
      if (!skus.length) {
        toastWarning("Selected rows have no SKU");
        return;
      }
      openLegacyPdf("print/stone-label.php", { sku: skus.join(",") });
      return;
    }
    if (mapped === "export") {
      if (selectedRowKeys.length === 0) {
        toastWarning("Please select at least one diamond");
        return;
      }
      const selectedSet = new Set(selectedRowKeys.map(String));
      const exportRows = tableData.filter((row) => selectedSet.has(String(row.id)));
      setLocalExportLoading(true);
      try {
        await exportVenyaInventoryExcel({ rows: exportRows, mode: "export", sheetName: "Export" });
      } finally {
        setLocalExportLoading(false);
      }
      return;
    }
    if (key === "iExport" || mapped === "iExport") {
      if (selectedRowKeys.length === 0) {
        toastWarning("Please select at least one diamond");
        return;
      }
      const selectedSet = new Set(selectedRowKeys.map(String));
      const exportRows = tableData.filter((row) => selectedSet.has(String(row.id)));
      setLocalIExportLoading(true);
      try {
        await exportVenyaInventoryExcel({ rows: exportRows, mode: "iExport", sheetName: "Export" });
      } finally {
        setLocalIExportLoading(false);
      }
      return;
    }
    setBulkActionModal({ open: true, actionKey: mapped });
  };

  const handleInventoryPanelAction = (key) => {
    openBulkActionModal(key);
  };

  const closeBulkActionModal = () => {
    setBulkActionModal({ open: false, actionKey: null });
  };

  const handleBulkActionSubmit = async (values, actionKey) => {
    const key = actionKey || bulkActionModal.actionKey;
    if (key === "hold" || key === "unHold") {
      await submitHoldModal(values, key);
      return;
    }
    if (key === "export") {
      const selectedSet = new Set(selectedRowKeys.map(String));
      const exportRows = tableData.filter((row) => selectedSet.has(String(row.id)));
      const ok = await submitExport(selectedRowKeys, values, exportRows);
      if (!ok) return;
    } else if (key === "changePrice") {
      const ok = await submitChangePrice(selectedRowKeys, values);
      if (!ok) return;
    } else if (key === "stoneType") {
      try {
        await api.post(ENDPOINTS.product.bulkStoneType, {
          productIds: selectedRowKeys,
          stone_type: values?.stone_type || null,
        });
        toastSuccess(`Updated growth type for ${selectedRowKeys.length} packet(s)`);
        refetchTable?.();
      } catch (err) {
        toastError(err?.response?.data?.message || "Failed to update growth type");
        return;
      }
    } else if (key === "labelA4") {
      const diaPair = resolveDiaPair({ appliedFilters });
      const ok = await printLabelA4(selectedRowKeys, values, { diaPair });
      if (!ok) return;
    } else if (key === "label") {
      const diaPair = resolveDiaPair({ appliedFilters });
      const ok = await printLabel(selectedRowKeys, values, { diaPair });
      if (!ok) return;
    } else if (key === "iExport") {
      const selectedSet = new Set(selectedRowKeys.map(String));
      const exportRows = tableData.filter((row) => selectedSet.has(String(row.id)));
      const ok = await submitIExport(selectedRowKeys, values, exportRows);
      if (!ok) return;
    } else if (key === "mail") {
      const ok = await submitMail(selectedRowKeys, values);
      if (!ok) return;
    } else if (key === "consignment") {
      if (selectedRowKeys.length === 0) return;
      pageModalsRef.current?.openStock("consign");
      closeBulkActionModal();
      return;
    } else {
      toastInfo(`${key} flow submitted (${selectedRowKeys.length} selected)`);
    }
    closeBulkActionModal();
  };

  const DOWNLOAD_EXCEL_PRESETS_REF = DOWNLOAD_EXCEL_PRESETS;

  const handleDownloadMenuClick = useCallback(async ({ key }) => {
    if (!selectedRowKeys.length) {
      toastWarning("Please select at least one diamond");
      return;
    }

    const preset = DOWNLOAD_EXCEL_PRESETS_REF[key];
    if (!preset) return;

    if (preset.mode === "iExport") {
      const selectedSet = new Set(selectedRowKeys.map(String));
      const exportRows = tableData.filter((row) => selectedSet.has(String(row.id)));
      setLocalIExportLoading(true);
      try {
        await exportVenyaInventoryExcel({ rows: exportRows, mode: "iExport", sheetName: preset.sheetName || "Export" });
      } finally {
        setLocalIExportLoading(false);
      }
      return;
    }

    const selectedSet = new Set(selectedRowKeys.map(String));
    const exportRows = tableData.filter((row) => selectedSet.has(String(row.id)));
    setLocalExportLoading(true);
    try {
      await exportVenyaInventoryExcel({ rows: exportRows, mode: "export", sheetName: preset.sheetName || "Export" });
    } finally {
      setLocalExportLoading(false);
    }
  }, [selectedRowKeys, submitExport, submitIExport, tableData]);

  const applyInventoryFilters = useCallback((overrides = {}) => {
    const compactValues = filterForm.getFieldsValue();
    let advancedValues = advancedFilterForm.getFieldsValue();

    if (overrides.advancedValues) {
      advancedValues = { ...advancedValues, ...overrides.advancedValues };
      advancedFilterForm.setFieldsValue(overrides.advancedValues);
    }

    const nextSearchText =
      overrides.searchText !== undefined ? overrides.searchText : searchText;
    const nextCaratFrom =
      overrides.caratFrom !== undefined ? overrides.caratFrom : caratFrom;
    const nextCaratTo =
      overrides.caratTo !== undefined ? overrides.caratTo : caratTo;

    if (overrides.searchText !== undefined) setSearchText(overrides.searchText);
    if (overrides.caratFrom !== undefined) setCaratFrom(overrides.caratFrom);
    if (overrides.caratTo !== undefined) setCaratTo(overrides.caratTo);

    const nextFilters = buildInventoryApiFilters({
      compactValues,
      advancedValues,
      searchText: nextSearchText,
      caratFrom: nextCaratFrom,
      caratTo: nextCaratTo,
    });

    setOffset(1);
    setIsFetching(false);
    setAppliedFilters(nextFilters);
    setSelectedRowKeys([]);
  }, [filterForm, advancedFilterForm, searchText, caratFrom, caratTo, setSelectedRowKeys]);

  const handleSearchSuggestionSelect = useCallback((suggestion) => {
    const { type, value } = suggestion;

    switch (type) {
      case "shape":
        applyInventoryFilters({
          searchText: "",
          advancedValues: { shape: value },
        });
        break;
      case "carat": {
        const caratStr = String(value);
        applyInventoryFilters({
          searchText: "",
          caratFrom: caratStr,
          caratTo: caratStr,
        });
        break;
      }
      default:
        applyInventoryFilters({ searchText: value });
        break;
    }
  }, [applyInventoryFilters]);

  useEffect(() => {
    const suggestion = location.state?.inventorySmartFilter;
    if (!suggestion?.type) return;

    handleSearchSuggestionSelect(suggestion);
    window.history.replaceState({}, document.title, window.location.pathname);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- run once when navigated from header search
  }, [location.state?.inventorySmartFilter]);

  const refreshInventory = async (options = {}) => {
    if (options.reset) {
      filterForm.resetFields();
      filterForm.setFieldsValue(DEFAULT_COMPACT_FILTERS);
      advancedFilterForm.resetFields();
      setSearchText("");
      setCaratFrom("");
      setCaratTo("");
      setIsFetching(false);
      setAppliedFilters(DEFAULT_APPLIED_FILTERS);
      setFilterCompanyId(undefined);
      setSelectedRowKeys([]);
    }
    setOffset(1);
    await refetchInventory();
    queryClient.invalidateQueries({ queryKey: ["myInventorySummary"] });
  };

  // Prefer live API-mapped rows; fall back to state (remark edits / placeholder keep)
  const filteredTableData =
    (!isPlaceholderData && apiMappedRows) ||
    (tableData.length > 0 ? tableData : EMPTY_ARRAY);
  const initialListLoading =
    filteredTableData.length === 0 &&
    (isLoading || isInventoryFetching || isFetching);
  const {
    columns: tableColumnsSk,
    dataSource: tableDataSk,
    tableLoading: overlayLoading,
    showSkeleton: isTableSkeleton,
  } = useTableSkeleton({
    columns,
    dataSource: filteredTableData,
    loading: initialListLoading,
    rowCount: 12,
    rowKey: "_skeletonKey",
  });
  const tableDataById = useMemo(
    () => new Map(filteredTableData.map((row) => [String(row.id), row])),
    [filteredTableData],
  );
  const selectedRows = useMemo(() => {
    if (!selectedRowKeys.length) return EMPTY_ARRAY;
    return selectedRowKeys.map((id) => tableDataById.get(String(id))).filter(Boolean);
  }, [selectedRowKeys, tableDataById]);

  const showTotalStats = useMemo(() => {
    const computed = computeSelectedStockCalculationStats(filteredTableData);
    const td = productData?.TotalData || cachedTotalSummary;
    const totalRowsCount = td?.TotalItems != null
      ? Number(td.TotalItems)
      : (cachedTotalSummary?.TotalItems != null ? Number(cachedTotalSummary.TotalItems) : filteredTableData.length);
    const loadedRowsCount = filteredTableData.length;

    return {
      loadedRows: loadedRowsCount,
      totalRows: totalRowsCount,
      totalPcs: td?.TotalPcs != null
        ? Number(td.TotalPcs)
        : (cachedTotalSummary?.TotalPcs != null ? Number(cachedTotalSummary.TotalPcs) : (td?.TotalItems ?? computed.totalPcs)),
      totalCts:
        td?.TotalCarat != null
          ? Number(td.TotalCarat).toFixed(2)
          : (cachedTotalSummary?.TotalCarat != null ? Number(cachedTotalSummary.TotalCarat).toFixed(2) : computed.totalCts),
      askRate: computed.askRate,
      askAmt:
        td?.TotalAmount != null
          ? Number(td.TotalAmount).toFixed(2)
          : (cachedTotalSummary?.TotalAmount != null ? Number(cachedTotalSummary.TotalAmount).toFixed(2) : computed.askAmt),
    };
  }, [filteredTableData, productData, cachedTotalSummary]);

  const totalItemsDisplay =
    productData?.TotalData?.TotalItems?.toLocaleString() ??
    tableData.length.toLocaleString();

  const openStoneDetailModal = useCallback((record, event) => {
    const target = event?.target;
    if (!target) return;
    if (typeof target.closest === "function") {
      if (target.closest(".ant-table-selection-column, .ant-checkbox-wrapper, .ant-checkbox, input[type='checkbox']")) {
        return;
      }
      const ignoreClick = target.closest(
        "a, button, input, textarea, label, .ant-btn, .ant-dropdown-trigger, .inventory-memo-carat, .inventory-carat-cell--has-memo, .inventory-memo-pcs, .inventory-pcs-cell--has-memo, .memo-carat-popover, .memo-carat-popover-overlay, .ant-popover",
      );
      if (ignoreClick) return;
    }
    setStoneDetailModal({ open: true, data: record });
  }, []);

  const handleOnRow = useCallback((record) => ({
    onClick: (event) => openStoneDetailModal(record, event),
  }), [openStoneDetailModal]);

  const tableComponents = useMemo(() => ({
    body: {
      row: MemoizedInventoryRow,
    },
  }), []);

  const renderTableFooter = useCallback(() => <InventoryTableFooterConnected />, []);

  const selectionContextValue = useMemo(() => ({
    store: selectionStore,
    handleToggleRowSelection,
    handleSelectAllToggle,
  }), [selectionStore, handleToggleRowSelection, handleSelectAllToggle]);

  const footerDataContextValue = useMemo(
    () => ({ showTotalStats, tableDataById }),
    [showTotalStats, tableDataById],
  );

  const advancedFiltersContent = useMemo(() => (
    <ConfigProvider
      theme={{
        token: {
          colorBorder: "#9fa2ae",
          colorTextPlaceholder: "#3A3F55",
          colorTextQuaternary: "#64748b",
          borderRadius: 4,
        },
        components: {
          Select: {
            colorBorder: "#9fa2ae",
            hoverBorderColor: "var(--color-primary, #1e3a8a)",
            activeBorderColor: "var(--color-primary, #1e3a8a)",
            colorTextPlaceholder: "#3A3F55",
            borderRadius: 4,
          },
          Input: {
            colorBorder: "#9fa2ae",
            hoverBorderColor: "var(--color-primary, #1e3a8a)",
            activeBorderColor: "var(--color-primary, #1e3a8a)",
            colorTextPlaceholder: "#3A3F55",
            borderRadius: 4,
          },
        },
      }}
    >
      <Form form={advancedFilterForm} layout="vertical" component={false}>
        <InventoryFilterPresets
          pageKey="my-inventory"
          compactForm={filterForm}
          advancedForm={advancedFilterForm}
          onApply={applyInventoryFilters}
        />
        <InventoryFilterGroups
          groups={INVENTORY_FILTER_GROUPS}
          allFields={filterFields}
        />
      </Form>
    </ConfigProvider>
  ), [advancedFilterForm, filterForm, applyInventoryFilters, filterFields]);

  const latestHandlersRef = useRef({});
  useEffect(() => {
    latestHandlersRef.current.panelAction = handleInventoryPanelAction;
    latestHandlersRef.current.downloadMenuClick = handleDownloadMenuClick;
    latestHandlersRef.current.refreshInventory = refreshInventory;
  });

  const stablePanelAction = useCallback((key) => {
    latestHandlersRef.current.panelAction?.(key);
  }, []);

  const stableDownloadMenuClick = useCallback((info) => {
    latestHandlersRef.current.downloadMenuClick?.(info);
  }, []);

  const stableResetClick = useCallback(() => {
    latestHandlersRef.current.refreshInventory?.({ reset: true });
  }, []);

  const searchSlot = useMemo(() => (
    <InventorySmartSearch
      className="search-input"
      value={searchText}
      onChange={setSearchText}
      onSearch={applyInventoryFilters}
      onSuggestionSelect={handleSearchSuggestionSelect}
      placeholder="SKU · Mfg · Report No (comma for multiple)"
    />
  ), [searchText, applyInventoryFilters, handleSearchSuggestionSelect]);

  const compactFiltersSlot = useMemo(() => (
    <InventoryCompactFilterRow
      form={filterForm}
      fields={compactFilterFields}
      initialValues={DEFAULT_COMPACT_FILTERS}
      caratFrom={caratFrom}
      caratTo={caratTo}
      onCaratFromChange={setCaratFrom}
      onCaratToChange={setCaratTo}
      onSearch={applyInventoryFilters}
    />
  ), [filterForm, compactFilterFields, caratFrom, caratTo, applyInventoryFilters]);

  const headerActionsLeftSlot = useMemo(() => (
    <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
      <Button size="small" type="primary" onClick={applyInventoryFilters}>
        Search
      </Button>
      <Button
        size="small"
        icon={<ReloadOutlined />}
        loading={isLoading || isInventoryFetching}
        onClick={stableResetClick}
      >
        Reset
      </Button>
    </span>
  ), [applyInventoryFilters, isLoading, isInventoryFetching, stableResetClick]);

  return (
    <SelectionContext.Provider value={selectionContextValue}>
      <InventoryFooterDataContext.Provider value={footerDataContextValue}>
        <div ref={pageRef} className="inventory-page-wrapper page-shell">
          <div className="inventory-filter-wrapper">
            <InventoryFilterPanel
              sectionTitle=""
              totalLabel={
                <>
                  Total: <b>{totalItemsDisplay}</b>
                </>
              }
              titleExtra={
                <ConfigProvider
                  theme={{
                    components: {
                      Select: {
                        colorTextPlaceholder: "#000000",
                        colorBorder: "#9fa2ae",
                        hoverBorderColor: "#9fa2ae",
                        activeBorderColor: "#9fa2ae",
                      },
                    },
                    token: {
                      colorTextPlaceholder: "#000000",
                      colorBorder: "#9fa2ae",
                    },
                  }}
                >
                  <Select
                    allowClear
                    showSearch
                    optionFilterProp="label"
                    size="middle"
                    placeholder="All Companies"
                    value={filterCompanyId}
                    loading={isBranchCompanyLoading}
                    options={branchCompanyOptions}
                    onChange={(value) => {
                      setFilterCompanyId(value != null ? Number(value) : undefined);
                      setOffset(1);
                      setSelectedRowKeys([]);
                    }}
                    className="inventory-company-filter"
                    popupMatchSelectWidth={false}
                    styles={{
                      root: {
                        width: 220,
                        "--ant-color-text-placeholder": "#000000",
                        "--ant-color-text-quaternary": "#000000",
                        "--ant-color-border": "#9fa2ae",
                      },
                      placeholder: {
                        color: "#000000",
                        WebkitTextFillColor: "#000000",
                        opacity: 1,
                      },
                    }}
                  />
                </ConfigProvider>
              }
              searchSlot={searchSlot}
              compactFilters={compactFiltersSlot}
              headerActionsLeft={headerActionsLeftSlot}
              headerActions={
                <InventoryHeaderActions
                  selectedCount={selectedRowKeys.length}
                  onAction={stablePanelAction}
                  menuItems={DOWNLOAD_MENU_ITEMS}
                  handleDownloadMenuClick={stableDownloadMenuClick}
                  exportLoading={exportLoading || localExportLoading}
                  iExportLoading={iExportLoading || localIExportLoading}
                />
              }
              advancedFilters={advancedFiltersContent}
            />
            <InventorySummaryToolbar totals={summaryTotals}>
              <Space size={8} wrap>
                <span style={{ fontSize: 12, color: "rgba(0,0,0,0.65)" }}>Limit</span>
                <Select
                  size="small"
                  value={pageLimit}
                  options={INVENTORY_LIMIT_OPTIONS}
                  style={{ width: 90 }}
                  open={limitDropdownOpen}
                  onOpenChange={setLimitDropdownOpen}
                  onChange={handlePageLimitChange}
                />
                <InventoryPrimaryActions onAction={stablePanelAction} />
              </Space>
            </InventorySummaryToolbar>
            <Suspense fallback={null}>
              <AIResultPanel
                title="AI Stock Alerts"
                loading={aiAlertLoading}
                result={aiAlertResult}
                error={aiAlertError}
                open={aiPanelOpen}
                onOpenChange={setAiPanelOpen}
              />
            </Suspense>
          </div>

          <InventoryTableSection
            tableRef={tableRef}
            tableHeight={tableHeight}
            tableColumnsSk={tableColumnsSk}
            tableDataSk={tableDataSk}
            isTableSkeleton={isTableSkeleton}
            overlayLoading={
              overlayLoading ||
              isFetching ||
              isInventoryFetching ||
              initialListLoading
            }
            tableScrollX="max-content"
            tableComponents={tableComponents}
            getInventoryRowClass={getInventoryRowClass}
            handleOnRow={handleOnRow}
            renderTableFooter={renderTableFooter}
          />

          <Suspense fallback={null}>
            <InventoryBulkActionModal
              open={bulkActionModal.open || holdActionState.open}
              actionKey={
                holdActionState.open ? holdActionState.actionKey : bulkActionModal.actionKey
              }
              selectedCount={
                holdActionState.open
                  ? (holdActionState.selectedIds?.length ?? 0)
                  : selectedRowKeys.length
              }
              loading={
                holdLoading ||
                changePriceLoading ||
                labelA4Loading ||
                labelLoading ||
                iExportLoading ||
                exportLoading ||
                mailLoading
              }
              onClose={() => {
                if (holdActionState.open) closeHoldModal();
                else closeBulkActionModal();
              }}
              onSubmit={handleBulkActionSubmit}
            />

            <InventoryPageModals
              ref={pageModalsRef}
              selectedRows={selectedRows}
              selectedRowKeys={selectedRowKeys}
              onMemoSubmit={handleMemoSubmit}
              onSaleSubmit={handleSaleSubmit}
              onConsignSubmit={handleConsignSubmit}
              onLabSubmit={handleLabSubmit}
              onExportSubmit={handleExportSubmit}
              onAfterPackageOrReservation={async () => {
                clearSelection();
                queryClient.invalidateQueries({ queryKey: ["GetProductData"] });
                queryClient.invalidateQueries({ queryKey: ["myInventorySummary"] });
                await refetchInventory();
              }}
            />
          </Suspense>

          <StoneActionSuccessModal
            isOpen={successModal.open}
            onClose={() => setSuccessModal((s) => ({ ...s, open: false, outwardId: null }))}
            actionType={successModal.actionType}
            stone={successModal.stone}
            count={successModal.count}
            onPrint={handleSuccessPrint}
          />

          <TransactionInvoicePreviewModal
            open={invoiceModal.open}
            onClose={() => setInvoiceModal({ open: false, record: null, printType: "memo" })}
            record={invoiceModal.record}
            invoiceTitle={
              invoiceModal.printType === "sale"
                ? "Sale Invoice"
                : invoiceModal.printType === "export"
                  ? "Export Invoice"
                  : "Memo Invoice"
            }
            printType={invoiceModal.printType}
            company={{ name: companyName || "", logo: companyLogo || "" }}
          />

          <SaleSuccessModal
            open={saleSuccessModal.open}
            actionType={saleSuccessModal.actionType || "sale"}
            onClose={() => setSaleSuccessModal({ open: false, actionType: "sale", outwardId: null, data: {} })}
            data={saleSuccessModal.data}
            onPrint={() => handleSuccessPrint(saleSuccessModal.outwardId, saleSuccessModal.actionType || "sale")}
          />

          <CompanyTransferSuccessModal
            open={transferSuccessModal.open}
            onClose={() => setTransferSuccessModal({ open: false, data: {} })}
            data={transferSuccessModal.data}
            onPrint={(sourceOutwardId) => handleSuccessPrint(sourceOutwardId, "sale")}
          />

          <CompanyTransferModal
            open={transferModalOpen}
            onClose={() => setTransferModalOpen(false)}
            selectedStones={selectedRows}
            onSuccess={async (transferSummary) => {
              clearSelection();
              queryClient.invalidateQueries({ queryKey: ["GetProductData"] });
              queryClient.invalidateQueries({ queryKey: ["myInventorySummary"] });
              queryClient.invalidateQueries({ queryKey: ["companyTransferList"] });
              await refetchInventory();
              if (transferSummary) {
                setTransferSuccessModal({
                  open: true,
                  data: transferSummary,
                });
              }
            }}
          />

          <InventoryMixingModal
            open={mixingModalOpen}
            onClose={() => setMixingModalOpen(false)}
            selectedRows={selectedRows}
            onSuccess={async () => {
              clearSelection();
              queryClient.invalidateQueries({ queryKey: ["GetProductData"] });
              queryClient.invalidateQueries({ queryKey: ["myInventorySummary"] });
              await refetchInventory();
            }}
          />
        </div>
      </InventoryFooterDataContext.Provider>
    </SelectionContext.Provider>
  );
};

export default DiamondInventoryTable;