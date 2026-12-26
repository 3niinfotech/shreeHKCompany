import React, { useMemo, useState } from "react";
import { Breadcrumb, Button, Drawer, Empty, Grid, Layout, Menu, Space, Tag } from "antd";
import { MenuOutlined } from "@ant-design/icons";
import { useLocation, useNavigate, useParams, useSearchParams } from "react-router-dom";
import useAuthUser from "../../hooks/useAuthUser";
import useAuthStore from "../../store/Auth.Store";
import useAccountingCompanyStore from "../../store/accountingCompany.store";
import { hiddenFeatures } from "./hiddenFeatures";
import styles from "./AccountingHome.module.scss";

import AccountingDashboardLanding from "./AccountingDashboardLanding";
import TallyVoucherWorkspace from "./TallyVoucherWorkspace";
import TallyReportShell from "./TallyReportShell";
import AccGroup from "./AccGroup";
import LedgerBalancesPanel from "./LedgerBalancesPanel";
import CurrencyAndRevalPanel from "./CurrencyAndRevalPanel";
import GstMasterPanel from "./GstMasterPanel";
import TdsItcPanel from "./TdsItcPanel";
import PhaseJ3R1Panel from "./PhaseJ3R1Panel";
import PhaseR3Panel from "./PhaseR3Panel";
import KarigarJobWorkPanel from "./KarigarJobWorkPanel";
import DayBookPanel from "./DayBookPanel";
import CashBankBookPanel from "./CashBankBookPanel";
import PartyLedgerPanel from "./PartyLedgerPanel";
import TrialBalancePanel from "./TrialBalancePanel";
import GroupSummaryPanel from "./GroupSummaryPanel";
import ProfitLossPanel from "./ProfitLossPanel";
import BalanceSheetPanel from "./BalanceSheetPanel";
import AgeingReportPanel from "./AgeingReportPanel";
import PhaseNOReportsPanel from "./PhaseNOReportsPanel";
import StockValuationPanel from "./StockValuationPanel";
import DiamondReportsPanel from "./DiamondReportsPanel";
import EinvoicePanel from "./EinvoicePanel";
import PeriodLockAndCashClosingPanel from "./PeriodLockAndCashClosingPanel";
import PhasePQPanel from "./PhasePQPanel";
import PostingSettingsAndLogsPanel from "./PostingSettingsAndLogsPanel";

const SECTIONS = [
  {
    key: "masters",
    title: "Masters",
    items: [
      { key: "groups", label: "Groups", perm: "ledgers" },
      { key: "ledgers", label: "Ledgers", perm: "ledgers" },
      { key: "currency", label: "Currency and Rates", perm: "reports" },
      { key: "gst_hsn", label: "GST/HSN", perm: "reports" },
      { key: "tds_tcs", label: "TDS/TCS", perm: "reports" },
      { key: "cost_centre", label: "Cost Centre", perm: "reports" },
      { key: "fixed_assets", label: "Fixed Assets", perm: "reports" },
      { key: "karigar", label: "Karigar Job Work", perm: "reports" },
      { key: "orders", label: "Orders", perm: "reports" },
    ],
  },
  {
    key: "vouchers",
    title: "Vouchers",
    items: [
      { key: "v_receipt", label: "Receipt (F6)", mode: "Receipt", perm: "vouchers" },
      { key: "v_payment", label: "Payment (F5)", mode: "Payment", perm: "vouchers" },
      { key: "v_contra", label: "Contra (F4)", mode: "Contra", perm: "vouchers" },
      { key: "v_journal", label: "Journal (F7)", mode: "Journal", perm: "vouchers" },
      { key: "v_sales", label: "Sales (F8)", mode: "Sales", perm: "vouchers" },
      { key: "v_purchase", label: "Purchase (F9)", mode: "Purchase", perm: "vouchers" },
      { key: "v_crn", label: "Credit Note", mode: "Credit Note", perm: "vouchers" },
      { key: "v_dbn", label: "Debit Note", mode: "Debit Note", perm: "vouchers" },
      { key: "v_expense", label: "Expense", mode: "Expense", perm: "vouchers" },
      { key: "v_income", label: "Income", mode: "Income", perm: "vouchers" },
      { key: "v_brokerage", label: "Brokerage", mode: "Brokerage", perm: "vouchers" },
      { key: "v_list", label: "Voucher List", tab: "list", perm: "vouchers" },
    ],
  },
  {
    key: "books",
    title: "Books",
    items: [
      { key: "day_book", label: "Day Book", perm: "reports" },
      { key: "cash_bank", label: "Cash/Bank Book", perm: "reports" },
      { key: "party_ledger", label: "Party Ledger", perm: "reports" },
      { key: "group_summary", label: "Group Summary", perm: "reports" },
    ],
  },
  {
    key: "reports",
    title: "Reports",
    items: [
      { key: "dashboard", label: "Dashboard", perm: "reports" },
      { key: "trial_balance", label: "Trial Balance", perm: "reports" },
      { key: "profit_loss", label: "Profit and Loss", perm: "reports" },
      { key: "balance_sheet", label: "Balance Sheet", perm: "reports" },
      { key: "ageing", label: "Ageing", perm: "reports" },
      { key: "cash_flow", label: "Cash Flow", perm: "reports" },
      { key: "sales_pur_out", label: "Sales/Purchase/Outstanding", perm: "reports" },
      { key: "stock_val", label: "Stock Valuation", perm: "reports" },
      { key: "stone_profit", label: "Stone Profit", perm: "reports" },
      { key: "lab_natural", label: "Lab vs Natural", perm: "reports" },
      { key: "cert_cost", label: "Certificate Cost", perm: "reports" },
      { key: "ratios_budget", label: "Ratios and Budget", perm: "reports" },
      { key: "consolidation", label: "Consolidation", perm: "reports" },
    ],
  },
  {
    key: "gst_tax",
    title: "GST and Tax",
    items: [
      { key: "gstr_1_3b", label: "GSTR-1/3B", perm: "reports" },
      { key: "itc_2b", label: "ITC and 2B", perm: "reports" },
      { key: "tds_reg", label: "TDS/TCS register", perm: "reports" },
      { key: "einvoice", label: "E-Invoice", perm: "reports" },
    ],
  },
  {
    key: "utilities",
    title: "Utilities",
    items: [
      { key: "period_lock", label: "Period Lock", perm: "reports" },
      { key: "cash_closing", label: "Cash Closing", perm: "reports" },
      { key: "cheque_pdc", label: "Cheque/PDC", perm: "reports" },
      { key: "bank_recon", label: "Bank Reconciliation", perm: "reports" },
      { key: "approvals", label: "Approvals", perm: "reports" },
      { key: "posting_logs", label: "Posting Settings and Logs", perm: "reports" },
      { key: "backup", label: "Backup", perm: "reports" },
    ],
  },
];

const AccountingHome = () => {
  const navigate = useNavigate();
  const location = useLocation();
  const { view: paramView } = useParams();
  const [searchParams, setSearchParams] = useSearchParams();
  const pathTail = location.pathname.startsWith("/accounting/gateway/")
    ? location.pathname.slice("/accounting/gateway/".length).split("/")[0]
    : "";
  const urlView = paramView || pathTail || searchParams.get("view") || "";
  const authUser = useAuthUser();
  const sessionCompanyName = useAuthStore((s) => s.companyName);
  const sessionYearLabel = useAuthStore((s) => s.yearLabel);
  const accCompanyName = useAccountingCompanyStore((s) => s.companyName);
  const accYearId = useAccountingCompanyStore((s) => s.yearId);

  const perms = useMemo(() => authUser?.permissions || [], [authUser?.permissions]);
  const isAll = Boolean(authUser?.isSuperAdmin || perms.includes("all"));
  const allowMap = useMemo(
    () => ({
      vouchers: isAll || perms.includes("accounting.vouchers_view") || perms.includes("accounting.vouchers_write"),
      ledgers: isAll || perms.includes("accounting.ledgers_view") || perms.includes("accounting.group"),
      reports: isAll || perms.includes("accounting.reports_view"),
    }),
    [isAll, perms]
  );

  const visibleSections = useMemo(
    () =>
      SECTIONS.map((sec) => ({
        ...sec,
        items: sec.items.filter((it) => allowMap[it.perm] && !hiddenFeatures.includes(it.key)),
      })).filter((sec) => sec.items.length > 0),
    [allowMap]
  );

  const [localKey, setLocalKey] = useState("dashboard");
  const [voucherMode, setVoucherMode] = useState("Receipt");
  const screens = Grid.useBreakpoint();
  const isNarrow = screens.md === false;
  const [siderCollapsed, setSiderCollapsed] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);

  const activeKey = useMemo(() => {
    if (urlView) {
      for (const s of visibleSections) {
        if (s.items.some((i) => i.key === urlView)) return urlView;
      }
    }
    return localKey;
  }, [urlView, visibleSections, localKey]);

  let activeMeta = { section: "Reports", item: { key: "dashboard", label: "Dashboard" } };
  for (const s of visibleSections) {
    const hit = s.items.find((i) => i.key === activeKey);
    if (hit) {
      activeMeta = { section: s.title, item: hit };
      break;
    }
  }

  const selectItem = (it) => {
    setLocalKey(it.key);
    if (it.mode) setVoucherMode(it.mode);
    setDrawerOpen(false);
    if (paramView || pathTail) {
      navigate(`/accounting/gateway?view=${it.key}`, { replace: true });
    } else {
      setSearchParams({ view: it.key }, { replace: true });
    }
  };

  const handleShortcutMode = (mode) => {
    const modeToKey = {
      Contra: "v_contra",
      Payment: "v_payment",
      Receipt: "v_receipt",
      Journal: "v_journal",
      Sales: "v_sales",
      Purchase: "v_purchase",
    };
    const nextKey = modeToKey[mode] || "v_journal";
    setVoucherMode(mode);
    setLocalKey(nextKey);
    if (paramView || pathTail) {
      navigate(`/accounting/gateway?view=${nextKey}`, { replace: true });
    } else {
      setSearchParams({ view: nextKey }, { replace: true });
    }
  };

  const backToDash = () => {
    setLocalKey("dashboard");
    if (paramView || pathTail) {
      navigate("/accounting/gateway?view=dashboard", { replace: true });
    } else {
      setSearchParams({ view: "dashboard" }, { replace: true });
    }
  };

  const renderScreen = () => {
    if (!visibleSections.length) return <Empty description="No accounting permissions assigned" />;
    if (activeMeta.item.mode || activeKey === "v_list") {
      return (
        <TallyVoucherWorkspace
          mode={activeMeta.item.mode || voucherMode}
          initialTab={activeKey === "v_list" ? "list" : "entry"}
          onModeChange={handleShortcutMode}
          onEscape={backToDash}
        />
      );
    }
    switch (activeKey) {
      case "dashboard":
        return <AccountingDashboardLanding onNavigate={(k) => selectItem({ key: k })} />;
      case "groups":
        return <AccGroup />;
      case "ledgers":
        return <LedgerBalancesPanel />;
      case "currency":
        return <CurrencyAndRevalPanel />;
      case "gst_hsn":
        return <GstMasterPanel initialTab="master" />;
      case "gstr_1_3b":
        return <GstMasterPanel initialTab="gstr1" />;
      case "tds_tcs":
      case "tds_reg":
        return <TdsItcPanel initialTab="tds" />;
      case "itc_2b":
        return <TdsItcPanel initialTab="itc" />;
      case "cost_centre":
      case "orders":
      case "stone_profit":
        return <PhaseJ3R1Panel />;
      case "fixed_assets":
      case "ratios_budget":
      case "consolidation":
        return <PhaseR3Panel />;
      case "karigar":
        return <KarigarJobWorkPanel fyId={accYearId} />;
      case "day_book":
        return <TallyReportShell title="Day Book" helpText="Daily voucher register" onBack={backToDash}><DayBookPanel /></TallyReportShell>;
      case "cash_bank":
        return <TallyReportShell title="Cash & Bank Book" helpText="Daily cash and bank ledger movement" onBack={backToDash}><CashBankBookPanel /></TallyReportShell>;
      case "party_ledger":
        return <TallyReportShell title="Party Ledger" helpText="Party statement with running balance" onBack={backToDash}><PartyLedgerPanel /></TallyReportShell>;
      case "group_summary":
        return <TallyReportShell title="Group Summary" helpText="Group-wise drilldown to ledgers and vouchers" onBack={backToDash}><GroupSummaryPanel /></TallyReportShell>;
      case "trial_balance":
        return <TallyReportShell title="Trial Balance" helpText="Group tree and ledger balances" onBack={backToDash}><TrialBalancePanel /></TallyReportShell>;
      case "profit_loss":
        return <TallyReportShell title="Profit & Loss" helpText="Income vs Expenses for the period" onBack={backToDash}><ProfitLossPanel /></TallyReportShell>;
      case "balance_sheet":
        return <TallyReportShell title="Balance Sheet" helpText="Assets vs Liabilities & Capital" onBack={backToDash}><BalanceSheetPanel /></TallyReportShell>;
      case "ageing":
        return <TallyReportShell title="Ageing Report" helpText="0-30 / 31-60 / 61-90 / 90+ days outstanding" onBack={backToDash}><AgeingReportPanel /></TallyReportShell>;
      case "cash_flow":
        return <TallyReportShell title="Cash Flow & Registers" helpText="Cash flow, party profitability, interest and registers" onBack={backToDash}><PhaseNOReportsPanel initialTab="cashflow" /></TallyReportShell>;
      case "sales_pur_out":
        return <TallyReportShell title="Cash Flow & Registers" helpText="Cash flow, party profitability, interest and registers" onBack={backToDash}><PhaseNOReportsPanel initialTab="register" /></TallyReportShell>;
      case "stock_val":
        return <TallyReportShell title="Stock Valuation" helpText="Stock-in-hand valuation and ledger reconciliation" onBack={backToDash}><StockValuationPanel /></TallyReportShell>;
      case "lab_natural":
        return <TallyReportShell title="Diamond Reports" helpText="Lab vs Natural, Certificate Cost, Broker Payable" onBack={backToDash}><DiamondReportsPanel initialTab="lab_natural" /></TallyReportShell>;
      case "cert_cost":
        return <TallyReportShell title="Diamond Reports" helpText="Lab vs Natural, Certificate Cost, Broker Payable" onBack={backToDash}><DiamondReportsPanel initialTab="cert" /></TallyReportShell>;
      case "einvoice":
        return <EinvoicePanel />;
      case "period_lock":
      case "cash_closing":
        return <PeriodLockAndCashClosingPanel />;
      case "cheque_pdc":
        return <PhasePQPanel initialTab="cheques" />;
      case "bank_recon":
        return <PhasePQPanel initialTab="recon" />;
      case "approvals":
        return <PhasePQPanel initialTab="approvals" />;
      case "backup":
        return <PhasePQPanel initialTab="backups" />;
      case "posting_logs":
        return <PostingSettingsAndLogsPanel />;
      default:
        return <AccountingDashboardLanding onNavigate={(k) => selectItem({ key: k })} />;
    }
  };

  const menuItems = useMemo(
    () =>
      visibleSections.map((sec) => ({
        key: `grp-${sec.key}`,
        type: "group",
        label: sec.title,
        children: sec.items.map((it) => ({
          key: it.key,
          label: it.label,
        })),
      })),
    [visibleSections]
  );

  const handleMenuClick = ({ key }) => {
    for (const s of visibleSections) {
      const hit = s.items.find((i) => i.key === key);
      if (hit) {
        selectItem(hit);
        break;
      }
    }
  };

  return (
    <Layout style={{ flex: 1, minHeight: 0, height: "100%", background: "var(--color-page-bg, #fff)" }}>
      {!isNarrow && (
        <Layout.Sider
          width={224}
          collapsedWidth={0}
          collapsible
          collapsed={siderCollapsed}
          onCollapse={setSiderCollapsed}
          theme="light"
          aria-label="Gateway of Accounting"
          style={{
            borderRight: "1px solid var(--color-border, #e5e7eb)",
            overflowY: "auto",
            height: "100%",
          }}
        >
          <Menu
            mode="inline"
            selectedKeys={[activeKey]}
            items={menuItems}
            onClick={handleMenuClick}
            style={{ borderInlineEnd: 0, fontSize: 13 }}
          />
        </Layout.Sider>
      )}

      <Layout.Content
        style={{
          flex: 1,
          minWidth: 0,
          minHeight: 0,
          height: "100%",
          display: "flex",
          flexDirection: "column",
          overflow: "hidden",
        }}
      >
        <div className={styles.topBar}>
          <Space size={8} wrap>
            {isNarrow && (
              <Button size="small" icon={<MenuOutlined />} onClick={() => setDrawerOpen(true)}>
                Menu
              </Button>
            )}
            <Breadcrumb
              items={[
                { title: "Gateway of Accounting" },
                { title: activeMeta.section },
                { title: activeMeta.item.label },
              ]}
            />
          </Space>
          <Space wrap>
            <Tag color="teal">{accCompanyName || sessionCompanyName || "Active Company"}</Tag>
            <Tag color="blue">{sessionYearLabel || (accYearId ? `FY ${accYearId}` : "Active FY")}</Tag>
            <Button size="small" onClick={() => navigate("/accounting/account-transaction")}>
              Old view
            </Button>
          </Space>
        </div>

        {isNarrow && (
          <Drawer
            title="Gateway of Accounting"
            placement="left"
            open={drawerOpen}
            onClose={() => setDrawerOpen(false)}
            width={260}
            styles={{ body: { padding: 0 } }}
          >
            <Menu
              mode="inline"
              selectedKeys={[activeKey]}
              items={menuItems}
              onClick={handleMenuClick}
              style={{ borderInlineEnd: 0, fontSize: 13 }}
            />
          </Drawer>
        )}

        <div className={styles.contentBody}>{renderScreen()}</div>
      </Layout.Content>
    </Layout>
  );
};

export default AccountingHome;
