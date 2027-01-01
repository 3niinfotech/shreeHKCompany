import React from "react";
import { Navigate, useLocation } from "react-router-dom";
import { ROLE_ACCESS } from "./routeAcl";
import { hiddenFeatures } from "../pages/accounting/hiddenFeatures";

const Login = React.lazy(() => import("../pages/auth/Login"));

/** Legacy/bookmark path — canonical login is /auth/login (Phase 1.19). */
const LoginAlias = () => {
  const location = useLocation();
  return <Navigate to={`/auth/login${location.search}`} replace />;
};

export const publicRoutes = [
  { path: "/login", element: <LoginAlias /> },
  { path: "/auth/login", element: <Login /> },
];

// --- 1. COMMON COMPONENT ---
const Dashboard = React.lazy(() => import("../pages/DashBoard"));
const TaskManager = React.lazy(() => import("../pages/TaskManager"));

// --- 2. MASTER DROPDOWN PAGE ---
const Company = React.lazy(() => import("../pages/master/Company/index"));
const Shipping = React.lazy(() => import("../pages/master/Shipping/index"));
const Origin = React.lazy(() => import("../pages/master/Origin/index"));
const Lab = React.lazy(() => import("../pages/master/Lab/index"));
const Category = React.lazy(() => import("../pages/master/Category/index"));
const RapNetPriceList = React.lazy(() => import("../pages/master/RapNetPriceList"));
const BulkUpdate = React.lazy(() => import("../pages/master/BulkUpdate"));
const ImportFormat = React.lazy(() => import("../pages/master/ImportFormat"));
const Attribute = React.lazy(() => import("../pages/master/Attribute"));
const RefreshStock = React.lazy(() => import("../pages/master/RefreshStock"));
const Integrations = React.lazy(() => import("../pages/master/Integrations"));
                   
// --- 3. INVENTORY DROPDOWN PAGE ---
const DiamondInventoryTable = React.lazy(() => import("../pages/inventory/DiamondInventoryTable"));
const OnHandStock = React.lazy(() => import("../pages/inventory/OnHandStock"));
const Barcode = React.lazy(() => import("../pages/inventory/Barcode"));
const CycleCount = React.lazy(() => import("../pages/inventory/CycleCount"));
const Categories = React.lazy(() => import("../pages/inventory/Category"));

// --- 4. TRANSACTION DROPDOWN PAGE ---
const InwardPurchase = React.lazy(() => import("../pages/transaction/inward/InwardPurchase"));
const InWardImport = React.lazy(() => import("../pages/transaction/inward/InwordImport"));
const InMemo = React.lazy(() => import("../pages/transaction/inward/InMemo"));
const InConsignment = React.lazy(() => import("../pages/transaction/inward/InConsignment"));
const StoneUpdate = React.lazy(() => import("../pages/transaction/StoneUpdate"));
const GIAMemoStock = React.lazy(() => import("../pages/transaction/stock/GIAMemoStock"));
const InMemoStock = React.lazy(() => import("../pages/transaction/stock/InMemoStock"));
const OutMemoStock = React.lazy(() => import("../pages/transaction/stock/OutMemoStock"));
const SaleStock = React.lazy(() => import("../pages/transaction/stock/SaleStock"));
const PurchaseStock = React.lazy(() => import("../pages/transaction/stock/PurchaseStock"));
const InMemoEntry = React.lazy(() => import("../pages/transaction/stock/InMemoEntry"));
const PurchaseEntry = React.lazy(() => import("../pages/transaction/stock/PurchaseEntry"));
const OutMemoEntry = React.lazy(() => import("../pages/transaction/stock/OutMemoEntry"));
const SaleEntry = React.lazy(() => import("../pages/transaction/stock/SaleEntry"));
const GIAEntry = React.lazy(() => import("../pages/transaction/stock/GIAEntry"));
const ExportEntry = React.lazy(() => import("../pages/transaction/stock/ExportEntry"));
const ConsignEntry = React.lazy(() => import("../pages/transaction/stock/ConsignEntry"));
const CompanyTransferList = React.lazy(() => import("../pages/transaction/CompanyTransferList"));
const InterTransferPurchaseStock = React.lazy(() => import("../pages/interTransfer/InterTransferPurchaseStock"));
const InterTransferSaleStock = React.lazy(() => import("../pages/interTransfer/InterTransferSaleStock"));
const InterTransferInMemoStock = React.lazy(() => import("../pages/interTransfer/InterTransferInMemoStock"));
const InterTransferOutMemoStock = React.lazy(() => import("../pages/interTransfer/InterTransferOutMemoStock"));

// --- 5. ACCOUNTING DROPDOWN PAGE ---
const Expanse = React.lazy(() => import("../pages/accounting/Expanse"));
const AdvancePayment = React.lazy(() => import("../pages/accounting/AdvancePayment"));
const MyBalance = React.lazy(() => import("../pages/accounting/my-balance/MyBalance"));
const Transaction = React.lazy(() => import("../pages/accounting/Transaction"));
const AdvanceTransaction = React.lazy(() => import("../pages/accounting/AdvanceTransaction"));
const PartyWiseTransaction = React.lazy(() => import("../pages/accounting/PartyWiseTransaction"));
const AccParty = React.lazy(() => import("../pages/accounting/AccParty"));
const AccPartyReport = React.lazy(() => import("../pages/accounting/AccPartyReport"));
const ExpanseTableData = React.lazy(() => import("../pages/accounting/FormTable/ExpanseTableData"));
const AdvanceTableData = React.lazy(() => import("../pages/accounting/FormTable/AdvanceTableData"));
const AccGroup = React.lazy(() => import("../pages/accounting/AccGroup"));
const AccSubgroup = React.lazy(() => import("../pages/accounting/AccSubgroup"));
const AccountingHome = React.lazy(() => import("../pages/accounting/AccountingHome"));

// --- 6. REPORTS DROPDOWN PAGE ---
const TransactionReport = React.lazy(() => import("../pages/reports/TransactionReport"));
const OutStandingReport = React.lazy(() => import("../pages/reports/OutStandingReport"));
const GroupReport = React.lazy(() => import("../pages/reports/GroupReport"));
const StoneHistory = React.lazy(() => import("../pages/reports/StoneHistory"));
const TransferHistory = React.lazy(() => import("../pages/reports/TransferHistory"));
const SaleStoneReport = React.lazy(() => import("../pages/reports/SaleStoneReport"));

// --- 6. ADMIN DROPDOWN PAGE ---
const AdvancedRollPage = React.lazy(() => import("../pages/admin/AdvancedRollPage"));
const ManageUser = React.lazy(() => import("../pages/admin/ManageUser"));
const FiscalYearAdmin = React.lazy(() => import("../pages/admin/FiscalYearAdmin"));
const ActivityHistory = React.lazy(() => import("../pages/admin/ActivityHistory"));
const LegacyAppsScope = React.lazy(() => import("../pages/admin/LegacyAppsScope"));
const TenantCompanyList = React.lazy(() => import("../pages/admin/TenantCompanyList"));
const BranchList = React.lazy(() => import("../pages/admin/BranchList"));
const RapnetSync = React.lazy(() => import("../pages/admin/RapnetSync"));

// --- 8. OUTWARD DROPDOWN PAGE ---
const Outward = React.lazy(() => import("../pages/outword/OutWord"));

// --- 9 MY ACCOUNT ---
const MyAccount = React.lazy(() => import("../pages/myAccount/MyAccount"));
const Setting = React.lazy(() => import("../pages/myAccount/Setting"));

// --- ERRORS ---
const Forbidden = React.lazy(() => import("../pages/errors/Forbidden"));

// Alias route to preserve old (typo) URLs and keep query params (e.g. ?sku=...).
const TransferHistoryAlias = () => {
  const location = useLocation();
  return <Navigate to={`/report/stone-transfer-history${location.search}`} replace />;
};

const StoneDetailAlias = () => {
  const location = useLocation();
  return <Navigate to={`/transaction/stone-update${location.search}`} replace />;
};

export const allProtectedRoutes = [
  { path: "/dashboard", name: "Dashboard", icon: "House", element: <Dashboard />, permissionKey: "core.dashboard" },
  { path: "/", element: <Navigate to="/dashboard" replace />, alwaysAllow: true, hideFromNav: true },
  {
    name: "Master",
    path: "/master",
    icon: "Settings",
    children: [
      { path: "/master/company-details", name: "Party", element: <Company />, permissionKey: "master.company" },
      { path: "/master/shipping-details", name: "Shipping", element: <Shipping />, permissionKey: "master.shipping" },
      { path: "/master/origin", name: "Origin", element: <Origin />, permissionKey: "master.origin" },
      { path: "/master/lab", name: "Lab", element: <Lab />, permissionKey: "master.lab" },
      { path: "/master/category", name: "Category", element: <Category />, permissionKey: "master.category" },
      { path: "/master/rapnet-pricelist", name: "RapNet PriceList", element: <RapNetPriceList />, permissionKey: "master.rapnet" },
      { path: "/master/bulk-update", name: "Bulk Update", element: <BulkUpdate />, permissionKey: "master.bulk_update" },
      { path: "/master/import-format", name: "Import Format", element: <ImportFormat />, permissionKey: "master.import_format" },
      // { path: "/master/attribute", name: "Attribute", element: <Attribute />, permissionKey: "master.attribute" },
      { path: "/master/refresh-stock", name: "Refresh Stock", element: <RefreshStock />, permissionKey: "master.refresh_stock" },
      { path: "/master/integrations", name: "Integrations", element: <Integrations />, permissionKey: "master.integrations" },
    ]
  },
  {
    name: "Inventory",
    path: "/inventory",
    icon: "Boxes",
    children: [
      { path: "/inventory/my-inventory", name: "My Inventory", element: <DiamondInventoryTable />, permissionKey: "inventory.my_inventory" },
      { path: "/inventory/categorize-inventory", name: "Categorize", element: <Categories />, permissionKey: "inventory.categorize" },
      { path: "/inventory/on-hand-stock", name: "On Hand Stock", element: <OnHandStock />, permissionKey: "inventory.on_hand_stock" },
      { path: "/inventory/barcode", name: "Barcode", element: <Barcode />, permissionKey: "inventory.barcode" },
      { path: "/inventory/cycle-count", name: "Cycle Count", element: <CycleCount />, permissionKey: "inventory.on_hand_stock" },
    ]
  },
  {
    name: "Transaction",
    path: "/transaction/inward/",
    icon: "Repeat",
    children: [
      {
        name: "Inward",
        path: "/transaction/inward/import",
        element: <InWardImport />,
        permissionKey: "transaction.inward"
        // children: [
        //   { path: "/transaction/inward/import", name: "Import", element: <InWardImport />, permissionKey: "transaction.inward" },
        // { path: "/transaction/inward/purchase", name: "Purchase", element: <InwardPurchase />, permissionKey: "transaction.inward" },
        // { path: "/transaction/inward/inmemo", name: "In Memo", element: <InMemo />, permissionKey: "transaction.inward" },
        // { path: "/transaction/inward/inconsignment", name: "In Consignment", element: <InConsignment />, permissionKey: "transaction.inward" },
        // ],
      },
      {
        path: "/transaction/stone-update",
        name: "Stone Update",
        element: <StoneUpdate />,
        permissionKey: "transaction.stone_update"
      },
      {
        path: "/transaction/gia-memo",
        name: "GIA-Memo",
        element: <GIAMemoStock />,
        permissionKey: "transaction.gia_memo"
      },
      {
        path: "/transaction/gia-memo/entry",
        name: "GIA Memo Entry",
        element: <GIAEntry />,
        permissionKey: "transaction.gia_memo",
        hideFromNav: true
      },
      {
        path: "/transaction/in-memo",
        name: "In Memo",
        element: <InMemoStock />,
        permissionKey: "transaction.in_memo"
      },
      {
        path: "/transaction/in-memo/entry",
        name: "In Memo Entry",
        element: <InMemoEntry />,
        permissionKey: "transaction.in_memo",
        hideFromNav: true
      },
      {
        path: "/transaction/out-memo",
        name: "Out Memo",
        element: <OutMemoStock />,
        permissionKey: "transaction.out_memo"
      },
      {
        path: "/transaction/out-memo/entry",
        name: "Out Memo Entry",
        element: <OutMemoEntry />,
        permissionKey: "transaction.out_memo",
        hideFromNav: true
      },
      {
        path: "/transaction/sale",
        name: "Sale",
        element: <SaleStock />,
        permissionKey: "transaction.sale_stock"
      },
      {
        path: "/transaction/sale/entry",
        name: "Sale Entry",
        element: <SaleEntry />,
        permissionKey: "transaction.sale_stock",
        hideFromNav: true
      },
      {
        path: "/transaction/purchase",
        name: "Purchase",
        element: <PurchaseStock />,
        permissionKey: "transaction.purchase_stock"
      },
      {
        path: "/transaction/purchase/entry",
        name: "Purchase Entry",
        element: <PurchaseEntry />,
        permissionKey: "transaction.purchase_stock",
        hideFromNav: true
      },
      {
        path: "/transaction/company-transfer",
        element: <CompanyTransferList />,
        permissionKey: "transaction.company_transfer",
        hideFromNav: true
      },
    ]
  },
  {
    name: "Accounting",
    path: "/accounting",
    icon: "Book",
    children: [
      {
        name: "Expense",
        path: "/accounting/expense-menu",
        children: [
          { path: "/accounting/expanse", name: "Expense Entry", element: <Expanse />, permissionKey: "accounting.expanse" },
          { path: "/accounting/expanse/table-data", name: "Expense List", element: <ExpanseTableData />, permissionKey: "accounting.expanse_list" },
        ],
      },
      {
        name: "Advance",
        path: "/accounting/advance-menu",
        children: [
          { path: "/accounting/advance", name: "Advance Entry", element: <AdvancePayment />, permissionKey: "accounting.advance" },
          { path: "/accounting/advance/table-data", name: "Advance List", element: <AdvanceTableData />, permissionKey: "accounting.advance_list" },
          { path: "/accounting/advance-transaction", name: "Adv Transaction", element: <AdvanceTransaction />, permissionKey: "accounting.advance_transaction" },
        ],
      },
      { path: "/accounting/my-balance", name: "My Balance", element: <MyBalance />, permissionKey: "accounting.my_balance" },
      { path: "/accounting/account-transaction", name: "Transactions", element: <Transaction />, permissionKey: "accounting.transactions" },
      { path: "/accounting/gateway", name: "Gateway of Accounting", element: <AccountingHome />, permissionKey: "accounting.reports_view" },
      {
        name: "Party",
        path: "/accounting/party-menu",
        children: [
          { path: "/accounting/party", name: "Accounting Party", element: <AccParty />, permissionKey: "accounting.party" },
          { path: "/accounting/party-report", name: "Party Report", element: <AccPartyReport />, permissionKey: "accounting.party_report" },
        ],
      },
      {
        name: "Grouping",
        path: "/accounting/grouping-menu",
        children: [
          { path: "/accounting/group", name: "Group", element: <AccGroup />, permissionKey: "accounting.group" },
          { path: "/accounting/subgroup", name: "Sub Group", element: <AccSubgroup />, permissionKey: "accounting.subgroup" },
        ],
      },
      {
        name: "Vouchers",
        path: "/accounting/vouchers-menu",
        children: [
          { path: "/accounting/gateway/v_receipt", viewKey: "v_receipt", name: "Receipt (F6)", element: <AccountingHome />, permissionKey: "accounting.vouchers_view" },
          { path: "/accounting/gateway/v_payment", viewKey: "v_payment", name: "Payment (F5)", element: <AccountingHome />, permissionKey: "accounting.vouchers_view" },
          { path: "/accounting/gateway/v_contra", viewKey: "v_contra", name: "Contra (F4)", element: <AccountingHome />, permissionKey: "accounting.vouchers_view" },
          { path: "/accounting/gateway/v_journal", viewKey: "v_journal", name: "Journal (F7)", element: <AccountingHome />, permissionKey: "accounting.vouchers_view" },
          { path: "/accounting/gateway/v_sales", viewKey: "v_sales", name: "Sales (F8)", element: <AccountingHome />, permissionKey: "accounting.vouchers_view" },
          { path: "/accounting/gateway/v_purchase", viewKey: "v_purchase", name: "Purchase (F9)", element: <AccountingHome />, permissionKey: "accounting.vouchers_view" },
          { path: "/accounting/gateway/v_list", viewKey: "v_list", name: "Voucher List", element: <AccountingHome />, permissionKey: "accounting.vouchers_view" },
        ].filter((item) => !hiddenFeatures.includes(item.viewKey)),
      },
      {
        name: "Books & Reports",
        path: "/accounting/books-reports-menu",
        children: [
          { path: "/accounting/gateway/trial_balance", viewKey: "trial_balance", name: "Trial Balance", element: <AccountingHome />, permissionKey: "accounting.reports_view" },
          { path: "/accounting/gateway/profit_loss", viewKey: "profit_loss", name: "Profit & Loss", element: <AccountingHome />, permissionKey: "accounting.reports_view" },
          { path: "/accounting/gateway/balance_sheet", viewKey: "balance_sheet", name: "Balance Sheet", element: <AccountingHome />, permissionKey: "accounting.reports_view" },
          { path: "/accounting/gateway/party_ledger", viewKey: "party_ledger", name: "Party Ledger", element: <AccountingHome />, permissionKey: "accounting.reports_view" },
          { path: "/accounting/gateway/day_book", viewKey: "day_book", name: "Day Book", element: <AccountingHome />, permissionKey: "accounting.reports_view" },
          { path: "/accounting/gateway/cash_bank", viewKey: "cash_bank", name: "Cash & Bank Book", element: <AccountingHome />, permissionKey: "accounting.reports_view" },
          { path: "/accounting/gateway/ageing", viewKey: "ageing", name: "Ageing Report", element: <AccountingHome />, permissionKey: "accounting.reports_view" },
          { path: "/accounting/gateway/stock_val", viewKey: "stock_val", name: "Stock Valuation", element: <AccountingHome />, permissionKey: "accounting.reports_view" },
        ].filter((item) => !hiddenFeatures.includes(item.viewKey)),
      },
      {
        name: "GST & Utilities",
        path: "/accounting/gst-utilities-menu",
        children: [
          { path: "/accounting/gateway/gst_hsn", viewKey: "gst_hsn", name: "GST / GSTR-1 & 3B", element: <AccountingHome />, permissionKey: "accounting.reports_view" },
          { path: "/accounting/gateway/tds_tcs", viewKey: "tds_tcs", name: "TDS / TCS & ITC", element: <AccountingHome />, permissionKey: "accounting.reports_view" },
          { path: "/accounting/gateway/currency", viewKey: "currency", name: "Currency & FX", element: <AccountingHome />, permissionKey: "accounting.reports_view" },
          { path: "/accounting/gateway/period_lock", viewKey: "period_lock", name: "Period Lock & Cash Closing", element: <AccountingHome />, permissionKey: "accounting.reports_view" },
          { path: "/accounting/gateway/cheque_pdc", viewKey: "cheque_pdc", name: "Cheque & Bank Recon", element: <AccountingHome />, permissionKey: "accounting.reports_view" },
          { path: "/accounting/gateway/posting_logs", viewKey: "posting_logs", name: "Stock Posting & Logs", element: <AccountingHome />, permissionKey: "accounting.reports_view" },
        ].filter((item) => !hiddenFeatures.includes(item.viewKey)),
      },
    ]
  },
  {
    name: "Reports",
    path: "/report",
    icon: "BarChart",
    children: [
      { path: "/report/transaction", name: "Trans. Report", element: <TransactionReport />, permissionKey: "reports.transaction" },
      { path: "/report/outstanding", name: "Outstanding", element: <OutStandingReport />, permissionKey: "reports.outstanding" },
      { path: "/report/group-report", name: "Group Report", element: <GroupReport />, permissionKey: "reports.group_report" },
      { path: "/report/stone-history", name: "Stone History", element: <StoneHistory />, permissionKey: "reports.stone_history" },
      { path: "/report/stone-transfer-history", name: "Transfer History", element: <TransferHistory />, permissionKey: "reports.transfer_history" },
      {
        path: "/report/stone-tranfer-history",
        name: "Transfer History",
        element: <TransferHistoryAlias />,
        permissionKey: "reports.transfer_history",
        hideFromNav: true,
      },
      { path: "/report/sale-stock", name: "Sale Stock Report", element: <SaleStoneReport />, permissionKey: "reports.sale_stock" },
    ]
  },
  {
    name: "Admin",
    path: "/admin",
    icon: "User",
    children: [
      { path: "/admin/branch", name: "Branch", element: <BranchList />, requiredRole: ROLE_ACCESS.SUPER_ADMIN, permissionKey: "admin.branch" },
      { path: "/admin/tenant-company", name: "Company", element: <TenantCompanyList />, requiredRole: ROLE_ACCESS.SUPER_ADMIN, permissionKey: "admin.tenant_company" },
      { path: "/admin/manage-user", name: "Manage User", element: <ManageUser />, requiredRole: ROLE_ACCESS.SUPER_ADMIN, permissionKey: "admin.manage_user" },
      { path: "/admin/roll", name: "Roll", element: <AdvancedRollPage />, requiredRole: ROLE_ACCESS.SUPER_ADMIN, permissionKey: "admin.role" },
      { path: "/admin/fiscal-year", name: "Financial Year", element: <FiscalYearAdmin />, requiredRole: ROLE_ACCESS.SUPER_ADMIN, permissionKey: "admin.fiscal_year" },
      { path: "/admin/activity-history", name: "Activity History", element: <ActivityHistory />, permissionKeys: ["admin.activity_history", "admin.auditor"] },
      { path: "/admin/legacy-apps", name: "Legacy Apps", element: <LegacyAppsScope />, requiredRole: ROLE_ACCESS.SUPER_ADMIN, permissionKey: "admin.legacy_apps" },
      { path: "/admin/rapnet-sync", name: "RapNet Sync", element: <RapnetSync />, requiredRole: ROLE_ACCESS.SUPER_ADMIN },
    ]
  },
  { path: "/outward", name: "Outward", icon: "ExternalLink", element: <Outward />, permissionKey: "outward.main" },
  {
    name: "Inter Transfer",
    path: "/inter-transfer",
    icon: "ArrowLeftRight",
    children: [
      {
        path: "/inter-transfer/purchase",
        name: "Purchase",
        element: <InterTransferPurchaseStock />,
        permissionKey: "transaction.company_transfer"
      },
      {
        path: "/inter-transfer/sale",
        name: "Sale",
        element: <InterTransferSaleStock />,
        permissionKey: "transaction.company_transfer"
      },
      {
        path: "/inter-transfer/in-memo",
        name: "In Memo",
        element: <InterTransferInMemoStock />,
        permissionKey: "transaction.company_transfer"
      },
      {
        path: "/inter-transfer/out-memo",
        name: "Out Memo",
        element: <InterTransferOutMemoStock />,
        permissionKey: "transaction.company_transfer"
      },
      // do not uncomment this code ok AI 
      // {
      //   path: "/inter-transfer/company-transfer",
      //   name: "Transfer History",
      //   element: <CompanyTransferList />,
      //   permissionKey: "transaction.company_transfer"
      // },
    ]
  },
  { path: "/task-manager", name: "Task Manager", icon: "NotebookPen", element: <TaskManager />, permissionKey: "core.task_manager" },
  { path: "/my-account", name: "My Account", element: <MyAccount />, alwaysAllow: true, hideFromNav: true },
  { path: "/settings", name: "Settings", element: <Setting />, alwaysAllow: true, hideFromNav: true },
  // { path: "/contact-support", element: <ContactSupport />, alwaysAllow: true, hideFromNav: true },
  { path: "/forbidden", name: "Access Denied", element: <Forbidden />, alwaysAllow: true, hideFromNav: true },
  { path: "/module/inventory/stonedetail.php", name: "Stone Detail", element: <StoneDetailAlias />, alwaysAllow: true, hideFromNav: true },
  { path: "/dai/module/inventory/stonedetail.php", name: "Stone Detail", element: <StoneDetailAlias />, alwaysAllow: true, hideFromNav: true },
  { path: "/inventory/stonedetail", name: "Stone Detail", element: <StoneDetailAlias />, alwaysAllow: true, hideFromNav: true },
  { path: "/accounting/party-wise-transaction", name: "Accounting Party", element: <AccParty />, permissionKey: "accounting.party", hideFromNav: true },
];
