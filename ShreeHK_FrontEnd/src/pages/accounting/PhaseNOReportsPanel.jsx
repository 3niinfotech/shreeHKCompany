import React, { useEffect, useState } from "react";
import { Alert, Button, DatePicker, InputNumber, Select, Space, Table, Tabs, Tag } from "antd";
import { ReloadOutlined, FileExcelOutlined, FilePdfOutlined } from "@ant-design/icons";
import dayjs from "dayjs";
import { api } from "../../api/client/axiosInstance";
import { ENDPOINTS } from "../../api/endpoints";
import { fetchCompanyYears } from "../../api/services/portalService";
import { BaseModal } from "../../components/common/modals";
import useAuthStore from "../../store/Auth.Store";
import useAccountingCompanyStore from "../../store/accountingCompany.store";
import { toastError } from "../../utils/toastNotify";
import TallyPeriodToolbar from "./TallyPeriodToolbar";

const { RangePicker } = DatePicker;
const fmt = (v) => Number(v || 0).toFixed(2);

const downloadBlob = async (url, params, filename) => {
  try {
    const res = await api.get(url, { params, responseType: "blob" });
    const blobUrl = URL.createObjectURL(res.data);
    const a = document.createElement("a");
    a.href = blobUrl;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(blobUrl);
  } catch (err) {
    toastError(err?.response?.data?.error || err?.message || "Export failed");
  }
};

const PhaseNOReportsPanel = ({ initialTab = "profitability" } = {}) => {
  const sessionCompanyId = useAuthStore((s) => s.companyId);
  const sessionYearId = useAuthStore((s) => s.yearId);
  const accCompanyId = useAccountingCompanyStore((s) => s.companyId);
  const accYearId = useAccountingCompanyStore((s) => s.yearId);
  const activeCompanyId = accCompanyId || sessionCompanyId;

  const [subTab, setSubTab] = useState(initialTab);

  useEffect(() => {
    if (initialTab) setSubTab(initialTab);
  }, [initialTab]);
  const [fyOptions, setFyOptions] = useState([]);
  const [selectedFyId, setSelectedFyId] = useState(accYearId || sessionYearId || undefined);
  const [dateRange, setDateRange] = useState(null);
  const [asOnDate, setAsOnDate] = useState(dayjs());
  const [ratePercent, setRatePercent] = useState(12);
  const [regMode, setRegMode] = useState("sales");
  const [ledgerOptions, setLedgerOptions] = useState([]);
  const [selectedLedgerId, setSelectedLedgerId] = useState(undefined);

  const [loading, setLoading] = useState(false);
  const [data, setData] = useState(null);
  const [voucherModalOpen, setVoucherModalOpen] = useState(false);
  const [voucherDetail, setVoucherDetail] = useState(null);

  useEffect(() => {
    let cancelled = false;
    fetchCompanyYears()
      .then((res) => {
        if (cancelled) return;
        const combos = res?.data?.Data || [];
        const seen = new Map();
        combos
          .filter((c) => !activeCompanyId || Number(c.companyId) === Number(activeCompanyId))
          .forEach((c) => {
            if (c.yearId && !seen.has(Number(c.yearId))) {
              seen.set(Number(c.yearId), { value: Number(c.yearId), label: c.yearLabel || `FY ${c.yearId}` });
            }
          });
        const opts = [...seen.values()];
        setFyOptions(opts);
        if (!selectedFyId && opts.length) setSelectedFyId(opts[0].value);
      })
      .catch(() => {});

    api
      .get(ENDPOINTS.accountingLedger.list)
      .then((res) => {
        if (cancelled) return;
        setLedgerOptions((res?.data?.Data || []).map((l) => ({ value: l.id, label: l.name })));
      })
      .catch(() => {});

    return () => {
      cancelled = true;
    };
  }, [activeCompanyId, selectedFyId]);

  const buildParams = () => {
    const p = {};
    if (selectedFyId) p.fy_id = selectedFyId;
    if (subTab === "interest") {
      p.as_on = (asOnDate || dayjs()).format("YYYY-MM-DD");
      p.rate = Number(ratePercent || 0);
    } else {
      if (dateRange?.[0]) p.from = dateRange[0].format("YYYY-MM-DD");
      if (dateRange?.[1]) p.to = dateRange[1].format("YYYY-MM-DD");
    }
    if (subTab === "register") {
      p.mode = regMode;
      if (selectedLedgerId) p.ledger_id = selectedLedgerId;
    }
    return p;
  };

  const getUrlSet = () => {
    if (subTab === "profitability") {
      return {
        json: ENDPOINTS.accountingReport.partyProfitability,
        excel: ENDPOINTS.accountingReport.partyProfitabilityExcel,
        pdf: ENDPOINTS.accountingReport.partyProfitabilityPdf,
        file: "Party_Profitability",
      };
    }
    if (subTab === "interest") {
      return {
        json: ENDPOINTS.accountingReport.overdueInterest,
        excel: ENDPOINTS.accountingReport.overdueInterestExcel,
        pdf: ENDPOINTS.accountingReport.overdueInterestPdf,
        file: "Overdue_Interest",
      };
    }
    if (subTab === "cashflow") {
      return {
        json: ENDPOINTS.accountingReport.cashFlow,
        excel: ENDPOINTS.accountingReport.cashFlowExcel,
        pdf: ENDPOINTS.accountingReport.cashFlowPdf,
        file: "Cash_Flow",
      };
    }
    return {
      json: ENDPOINTS.accountingReport.register,
      excel: ENDPOINTS.accountingReport.registerExcel,
      pdf: ENDPOINTS.accountingReport.registerPdf,
      file: `Register_${regMode}`,
    };
  };

  const loadData = async () => {
    setLoading(true);
    try {
      const urls = getUrlSet();
      const res = await api.get(urls.json, { params: buildParams() });
      setData(res?.data?.Data || null);
    } catch (err) {
      toastError(err?.response?.data?.error || "Failed to load report");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [subTab, regMode, selectedFyId, activeCompanyId]);

  const openVoucherDrill = async (voucherId) => {
    setVoucherModalOpen(true);
    setVoucherDetail(null);
    try {
      const res = await api.get(`${ENDPOINTS.accountingVoucher.list}/${voucherId}`);
      setVoucherDetail(res?.data?.Data || null);
    } catch (err) {
      toastError(err?.response?.data?.error || "Failed to load voucher");
    }
  };

  const urls = getUrlSet();

  return (
    <div>
      <Tabs
        activeKey={subTab}
        onChange={(k) => {
          setData(null);
          setSubTab(k);
        }}
        items={[
          { key: "profitability", label: "Party Profitability" },
          { key: "interest", label: "Overdue Interest" },
          { key: "cashflow", label: "Cash Flow" },
          { key: "register", label: "Sales / Purchase / Outstanding" },
        ]}
      />

      <Space wrap style={{ marginBottom: 12 }}>
        <Select placeholder="FY" style={{ width: 150 }} value={selectedFyId} onChange={setSelectedFyId} options={fyOptions} allowClear />
        {subTab === "interest" ? (
          <>
            <DatePicker value={asOnDate} onChange={setAsOnDate} format="YYYY-MM-DD" />
            <InputNumber min={0} max={100} addonBefore="Rate %" value={ratePercent} onChange={(v) => setRatePercent(v || 0)} style={{ width: 140 }} />
          </>
        ) : (
          <RangePicker value={dateRange} onChange={setDateRange} format="YYYY-MM-DD" />
        )}
        <TallyPeriodToolbar
          dateRange={subTab === "interest" ? undefined : dateRange}
          onDateRangeChange={subTab === "interest" ? undefined : setDateRange}
          asOnDate={subTab === "interest" ? asOnDate : undefined}
          onAsOnDateChange={subTab === "interest" ? setAsOnDate : undefined}
          onApply={loadData}
        />
        {subTab === "register" && (
          <>
            <Select
              style={{ width: 150 }}
              value={regMode}
              onChange={setRegMode}
              options={[
                { value: "sales", label: "Sales" },
                { value: "purchase", label: "Purchase" },
                { value: "outstanding", label: "Outstanding" },
              ]}
            />
            <Select
              allowClear
              showSearch
              optionFilterProp="label"
              placeholder="Filter Party"
              style={{ width: 220 }}
              value={selectedLedgerId}
              onChange={setSelectedLedgerId}
              options={ledgerOptions}
            />
          </>
        )}
        <Button icon={<ReloadOutlined />} type="primary" onClick={loadData} loading={loading}>Load</Button>
        <Button icon={<FileExcelOutlined />} onClick={() => downloadBlob(urls.excel, buildParams(), `${urls.file}.xlsx`)}>Excel</Button>
        <Button icon={<FilePdfOutlined />} onClick={() => downloadBlob(urls.pdf, buildParams(), `${urls.file}.pdf`)}>PDF</Button>
      </Space>

      {subTab === "profitability" && (
        <>
          {data?.totals && (
            <Alert
              style={{ marginBottom: 12 }}
              type="info"
              message={
                <Space size="large">
                  <span><strong>Total Sales:</strong> {fmt(data.totals.total_sales)}</span>
                  <span><strong>Total Purchase:</strong> {fmt(data.totals.total_purchase)}</span>
                  <span><strong>Net:</strong> {fmt(data.totals.total_net)}</span>
                </Space>
              }
            />
          )}
          <Table
            size="small"
            rowKey="ledger_id"
            loading={loading}
            dataSource={data?.parties || []}
            columns={[
              { title: "Party", dataIndex: "ledger_name", key: "ledger_name" },
              { title: "Group", dataIndex: "group_name", key: "group_name" },
              { title: "Sales", dataIndex: "sales", key: "sales", align: "right", render: (v) => fmt(v) },
              { title: "Purchase", dataIndex: "purchase", key: "purchase", align: "right", render: (v) => fmt(v) },
              { title: "Net", dataIndex: "net", key: "net", align: "right", render: (v) => <Tag color={Number(v) >= 0 ? "green" : "red"}>{fmt(v)}</Tag> },
            ]}
          />
        </>
      )}

      {subTab === "interest" && (
        <>
          {data?.totals && (
            <Alert
              style={{ marginBottom: 12 }}
              type="warning"
              message={
                <Space size="large">
                  <span><strong>Overdue Principal:</strong> {fmt(data.totals.total_principal)}</span>
                  <span><strong>Total Interest ({data.rate_percent}% p.a.):</strong> {fmt(data.totals.total_interest)}</span>
                </Space>
              }
            />
          )}
          <Table
            size="small"
            rowKey={(r) => `${r.voucher_id}-${r.ledger_id}`}
            loading={loading}
            dataSource={data?.items || []}
            columns={[
              { title: "Party", dataIndex: "ledger_name", key: "ledger_name" },
              {
                title: "Bill No", dataIndex: "voucher_no", key: "voucher_no",
                render: (val, r) => <Button type="link" size="small" style={{ padding: 0 }} onClick={() => openVoucherDrill(r.voucher_id)}>{val}</Button>,
              },
              { title: "Bill Date", dataIndex: "bill_date", key: "bill_date" },
              { title: "Due Date", dataIndex: "due_date", key: "due_date" },
              { title: "Overdue Days", dataIndex: "overdue_days", key: "overdue_days", align: "right" },
              { title: "Outstanding", dataIndex: "outstanding_amount", key: "outstanding_amount", align: "right", render: (v) => fmt(v) },
              { title: "Interest", dataIndex: "interest_amount", key: "interest_amount", align: "right", render: (v) => fmt(v) },
            ]}
          />
        </>
      )}

      {subTab === "cashflow" && (
        <>
          {data?.totals && (
            <Alert
              style={{ marginBottom: 12 }}
              type="info"
              message={
                <Space size="large">
                  <span><strong>Total Receipts:</strong> {fmt(data.totals.total_receipts)}</span>
                  <span><strong>Total Payments:</strong> {fmt(data.totals.total_payments)}</span>
                  <span><strong>Net Cash Flow:</strong> {fmt(data.totals.net_cash_flow)}</span>
                </Space>
              }
            />
          )}
          <Table
            size="small"
            rowKey="voucher_type"
            loading={loading}
            dataSource={data?.groups || []}
            columns={[
              { title: "Voucher Type", dataIndex: "voucher_type", key: "voucher_type" },
              { title: "Receipts", dataIndex: "receipts", key: "receipts", align: "right", render: (v) => fmt(v) },
              { title: "Payments", dataIndex: "payments", key: "payments", align: "right", render: (v) => fmt(v) },
              { title: "Net", dataIndex: "net", key: "net", align: "right", render: (v) => fmt(v) },
            ]}
          />
        </>
      )}

      {subTab === "register" && (
        <>
          {data?.totals && (
            <Alert
              style={{ marginBottom: 12 }}
              type="info"
              message={
                <Space size="large">
                  <span><strong>Total Amount:</strong> {fmt(data.totals.total_amount)}</span>
                  {data.totals.total_outstanding != null && (
                    <span><strong>Total Outstanding:</strong> {fmt(data.totals.total_outstanding)}</span>
                  )}
                </Space>
              }
            />
          )}
          <Table
            size="small"
            rowKey="voucher_id"
            loading={loading}
            dataSource={data?.items || []}
            columns={[
              { title: "Date", dataIndex: "date", key: "date", width: 110 },
              {
                title: "Voucher No", dataIndex: "voucher_no", key: "voucher_no",
                render: (val, r) => <Button type="link" size="small" style={{ padding: 0 }} onClick={() => openVoucherDrill(r.voucher_id)}>{val}</Button>,
              },
              { title: "Type", dataIndex: "voucher_type", key: "voucher_type", width: 100 },
              { title: "Party", dataIndex: "ledger_name", key: "ledger_name" },
              { title: "Amount", dataIndex: "amount", key: "amount", align: "right", render: (v) => fmt(v) },
              ...(regMode === "outstanding"
                ? [{ title: "Outstanding", dataIndex: "outstanding_amount", key: "outstanding_amount", align: "right", render: (v) => fmt(v) }]
                : []),
            ]}
          />
        </>
      )}

      <BaseModal
        open={voucherModalOpen}
        onCancel={() => setVoucherModalOpen(false)}
        title={voucherDetail ? `Voucher ${voucherDetail.voucher_no} (${voucherDetail.voucher_type})` : "Voucher Details"}
        footer={null}
        width={640}
      >
        {voucherDetail && (
          <Table
            size="small"
            pagination={false}
            rowKey={(r) => r.id}
            dataSource={voucherDetail.entries || []}
            columns={[
              { title: "Ledger", dataIndex: "ledger_name", key: "ledger_name" },
              { title: "Debit", dataIndex: "debit", key: "debit", align: "right", render: (v) => fmt(v) },
              { title: "Credit", dataIndex: "credit", key: "credit", align: "right", render: (v) => fmt(v) },
            ]}
          />
        )}
      </BaseModal>
    </div>
  );
};

export default PhaseNOReportsPanel;
