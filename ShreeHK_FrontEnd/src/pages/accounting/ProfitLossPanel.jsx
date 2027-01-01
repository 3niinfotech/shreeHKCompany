import React, { useEffect, useMemo, useState } from "react";
import { Alert, Button, Col, DatePicker, Row, Select, Space, Table, Tag } from "antd";
import { ReloadOutlined, FilePdfOutlined } from "@ant-design/icons";
import dayjs from "dayjs";
import * as XLSX from "xlsx-js-style";
import { api } from "../../api/client/axiosInstance";
import { ENDPOINTS } from "../../api/endpoints";
import { fetchCompanyYears } from "../../api/services/portalService";
import { BaseModal } from "../../components/common/modals";
import ExportExcelButton from "../../components/common/ExportExcelButton";
import useAuthStore from "../../store/Auth.Store";
import useAccountingCompanyStore from "../../store/accountingCompany.store";
import { toastError } from "../../utils/toastNotify";
import useTallyReportShortcuts, { collectTreeKeys } from "./useTallyReportShortcuts";

const { RangePicker } = DatePicker;
const fmt = (v) => Number(v || 0).toFixed(2);

const flattenNodes = (nodes = [], section, depth = 0, out = []) => {
  for (const n of nodes) {
    out.push({
      Section: section,
      Particulars: `${"  ".repeat(depth)}${n.name}`,
      Type: n.row_type,
      Amount: Number(n.amount || 0),
    });
    if (Array.isArray(n.children)) flattenNodes(n.children, section, depth + 1, out);
  }
  return out;
};

const ProfitLossPanel = () => {
  const sessionCompanyId = useAuthStore((s) => s.companyId);
  const sessionYearId = useAuthStore((s) => s.yearId);
  const accCompanyId = useAccountingCompanyStore((s) => s.companyId);
  const accYearId = useAccountingCompanyStore((s) => s.yearId);
  const activeCompanyId = accCompanyId || sessionCompanyId;

  const [fyOptions, setFyOptions] = useState([]);
  const [selectedFyId, setSelectedFyId] = useState(accYearId || sessionYearId || undefined);
  const [dateRange, setDateRange] = useState(null);
  const [loading, setLoading] = useState(false);
  const [data, setData] = useState(null);
  const [closingStockInfo, setClosingStockInfo] = useState(null);

  useEffect(() => {
    let cancelled = false;
    api.get(ENDPOINTS.accountingReport.postingSettings).then(async (r) => {
      const ps = r?.data?.Data || r?.data || {};
      if (Number(ps.accounting_perpetual_enabled || 0) === 1) {
        if (!cancelled) setClosingStockInfo(null);
        return;
      }
      const sv = await api.get(ENDPOINTS.accountingReport.stockValuation).catch(() => null);
      const valTotal = sv?.data?.Data?.totals?.total_value;
      if (!cancelled && valTotal != null) setClosingStockInfo(Number(valTotal));
    }).catch(() => {});
    return () => { cancelled = true; };
  }, [activeCompanyId]);

  const [drillOpen, setDrillOpen] = useState(false);
  const [drillLoading, setDrillLoading] = useState(false);
  const [drillData, setDrillData] = useState(null);

  const { detailed, toggleDetailed, periodModalOpen, setPeriodModalOpen } = useTallyReportShortcuts({ defaultDetailed: true });
  const [expExpandedKeys, setExpExpandedKeys] = useState([]);
  const [incExpandedKeys, setIncExpandedKeys] = useState([]);

  useEffect(() => {
    setExpExpandedKeys(detailed ? collectTreeKeys(data?.expense_tree || []) : []);
    setIncExpandedKeys(detailed ? collectTreeKeys(data?.income_tree || []) : []);
  }, [detailed, data]);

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
    return () => {
      cancelled = true;
    };
  }, [activeCompanyId, selectedFyId]);

  const loadPnL = async () => {
    setLoading(true);
    try {
      const params = {};
      if (selectedFyId) params.fy_id = selectedFyId;
      if (dateRange?.[0]) params.from = dateRange[0].format("YYYY-MM-DD");
      if (dateRange?.[1]) params.to = dateRange[1].format("YYYY-MM-DD");
      const res = await api.get(ENDPOINTS.accountingReport.profitLoss, { params });
      setData(res?.data?.Data || null);
    } catch (err) {
      toastError(err?.response?.data?.error || err?.message || "Failed to load Profit & Loss");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadPnL();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedFyId, activeCompanyId]);

  const openLedgerDrilldown = async (row) => {
    if (row?.row_type !== "ledger") return;
    setDrillOpen(true);
    setDrillLoading(true);
    try {
      const params = { ledger_id: row.ledger_id };
      if (selectedFyId) params.fy_id = selectedFyId;
      if (dateRange?.[0]) params.from = dateRange[0].format("YYYY-MM-DD");
      if (dateRange?.[1]) params.to = dateRange[1].format("YYYY-MM-DD");
      const res = await api.get(ENDPOINTS.accountingReport.trialBalanceLedgerVouchers, { params });
      setDrillData(res?.data?.Data || null);
    } catch (err) {
      toastError(err?.response?.data?.error || "Failed to load ledger vouchers");
      setDrillOpen(false);
    } finally {
      setDrillLoading(false);
    }
  };

  const handleExportExcel = () => {
    if (!data) return;
    const rows = [
      ...flattenNodes(data.income_tree, "Income"),
      ...flattenNodes(data.expense_tree, "Expense"),
      { Section: "Summary", Particulars: "Gross Profit", Type: "summary", Amount: data.summary.gross_profit },
      { Section: "Summary", Particulars: data.summary.is_profit ? "Net Profit" : "Net Loss", Type: "summary", Amount: data.summary.net_profit },
    ];
    const ws = XLSX.utils.json_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Profit & Loss");
    XLSX.writeFile(wb, `Profit_And_Loss_${dayjs().format("YYYY-MM-DD")}.xlsx`);
  };

  const handleExportPdf = async () => {
    try {
      const params = {};
      if (selectedFyId) params.fy_id = selectedFyId;
      if (dateRange?.[0]) params.from = dateRange[0].format("YYYY-MM-DD");
      if (dateRange?.[1]) params.to = dateRange[1].format("YYYY-MM-DD");
      const res = await api.get(ENDPOINTS.accountingReport.profitLossPdf, { params, responseType: "blob" });
      const url = URL.createObjectURL(new Blob([res.data], { type: "application/pdf" }));
      const a = document.createElement("a");
      a.href = url;
      a.download = `Profit_And_Loss_${dayjs().format("YYYY-MM-DD")}.pdf`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      toastError(err?.response?.data?.error || "Failed to export PDF");
    }
  };

  const columns = useMemo(
    () => [
      {
        title: "Particulars",
        dataIndex: "name",
        key: "name",
        render: (val, r) =>
          r.row_type === "ledger" ? (
            <Button type="link" size="small" style={{ padding: 0 }} onClick={() => openLedgerDrilldown(r)}>
              {val}
            </Button>
          ) : (
            <span style={{ fontWeight: 600 }}>{val}</span>
          ),
      },
      { title: "Amount", dataIndex: "amount", key: "amount", align: "right", width: 130, render: fmt },
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [selectedFyId, dateRange]
  );

  const s = data?.summary;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <div style={{ background: "#fff", padding: 14, borderRadius: 10, border: "1px solid #e5e7eb" }}>
        <Row gutter={[10, 10]} align="bottom" justify="space-between" style={{ marginBottom: 12 }}>
          <Col flex="1 1 420px">
            <Row gutter={[10, 10]} align="bottom">
              <Col xs={12} sm={8} md={7}>
                <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                  <span style={{ fontSize: 11.5, fontWeight: 600, color: "#475569", lineHeight: 1.2 }}>Financial Year</span>
                  <Select style={{ width: "100%" }} placeholder="Financial Year" value={selectedFyId} options={fyOptions} onChange={setSelectedFyId} />
                </div>
              </Col>
              <Col xs={24} sm={12} md={11}>
                <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                  <span style={{ fontSize: 11.5, fontWeight: 600, color: "#475569", lineHeight: 1.2 }}>Period (From — To)</span>
                  <RangePicker style={{ width: "100%" }} value={dateRange} onChange={setDateRange} format="DD-MM-YYYY" />
                </div>
              </Col>
              <Col flex="none">
                <Button type="primary" icon={<ReloadOutlined />} loading={loading} onClick={loadPnL}>
                  Load
                </Button>
              </Col>
            </Row>
          </Col>
          <Col flex="none">
            <Space wrap>
              <Button size="small" onClick={() => setPeriodModalOpen(true)}>F2: Period</Button>
              <Button size="small" onClick={toggleDetailed}>Alt+F1: {detailed ? "Condensed" : "Detailed"}</Button>
              <ExportExcelButton onClick={handleExportExcel} disabled={!data} />
              <Button icon={<FilePdfOutlined />} onClick={handleExportPdf} disabled={!data}>
                PDF
              </Button>
            </Space>
          </Col>
        </Row>

        {s ? (
          <Alert
            style={{ marginBottom: 12 }}
            type={s.is_profit ? "success" : "error"}
            showIcon
            message={`Gross Profit: ${fmt(s.gross_profit)} | Total Income: ${fmt(s.total_income)} | Total Expense: ${fmt(s.total_expense)} | ${
              s.is_profit ? "Net Profit" : "Net Loss"
            }: ${fmt(Math.abs(s.net_profit))}`}
          />
        ) : null}

        {closingStockInfo != null && (
          <Alert
            style={{ marginBottom: 12 }}
            type="info"
            showIcon
            message={`Closing stock (valuation report — informational only, not posted): ${fmt(closingStockInfo)}`}
          />
        )}

        <Row gutter={12}>
          <Col xs={24} lg={12}>
            <div style={{ fontWeight: 600, marginBottom: 6 }}>Expenses</div>
            <Table
              size="small"
              rowKey="key"
              loading={loading}
              dataSource={data?.expense_tree || []}
              columns={columns}
              pagination={false}
              expandable={{ expandedRowKeys: expExpandedKeys, onExpandedRowsChange: setExpExpandedKeys }}
              summary={() =>
                s ? (
                  <Table.Summary.Row style={{ fontWeight: 700, background: "#f8fafc" }}>
                    <Table.Summary.Cell index={0}>Total Expenses</Table.Summary.Cell>
                    <Table.Summary.Cell index={1} align="right">{fmt(s.total_expense)}</Table.Summary.Cell>
                  </Table.Summary.Row>
                ) : null
              }
            />
          </Col>
          <Col xs={24} lg={12}>
            <div style={{ fontWeight: 600, marginBottom: 6 }}>Income</div>
            <Table
              size="small"
              rowKey="key"
              loading={loading}
              dataSource={data?.income_tree || []}
              columns={columns}
              pagination={false}
              expandable={{ expandedRowKeys: incExpandedKeys, onExpandedRowsChange: setIncExpandedKeys }}
              summary={() =>
                s ? (
                  <Table.Summary.Row style={{ fontWeight: 700, background: "#f8fafc" }}>
                    <Table.Summary.Cell index={0}>Total Income</Table.Summary.Cell>
                    <Table.Summary.Cell index={1} align="right">{fmt(s.total_income)}</Table.Summary.Cell>
                  </Table.Summary.Row>
                ) : null
              }
            />
          </Col>
        </Row>
      </div>

      <BaseModal
        title={drillData?.ledger ? `Ledger Vouchers — ${drillData.ledger.name}` : "Ledger Vouchers"}
        isOpen={drillOpen}
        onClose={() => setDrillOpen(false)}
        footer={null}
        width={820}
        content={
          <Table
            size="small"
            rowKey={(r, i) => `${r.voucher_id}-${i}`}
            loading={drillLoading}
            dataSource={drillData?.vouchers || []}
            pagination={false}
            columns={[
              { title: "Date", dataIndex: "date", key: "date", width: 105, render: (v) => (v ? dayjs(v).format("DD-MM-YYYY") : "-") },
              { title: "Voucher No", dataIndex: "voucher_no", key: "voucher_no", width: 115 },
              { title: "Narration", dataIndex: "narration", key: "narration", render: (v) => v || "-" },
              { title: "Status", dataIndex: "status", key: "status", width: 95, render: (v) => <Tag color={v === "REVERSED" ? "red" : "green"}>{v}</Tag> },
              { title: "Debit", dataIndex: "debit", key: "debit", align: "right", width: 100, render: fmt },
              { title: "Credit", dataIndex: "credit", key: "credit", align: "right", width: 100, render: fmt },
            ]}
          />
        }
      />

      <BaseModal
        title="Change Period (F2)"
        isOpen={periodModalOpen}
        onClose={() => setPeriodModalOpen(false)}
        onSave={() => {
          setPeriodModalOpen(false);
          loadPnL();
        }}
        saveBtnText="Apply"
        content={<RangePicker value={dateRange} onChange={setDateRange} format="DD-MM-YYYY" style={{ width: "100%" }} />}
      />
    </div>
  );
};

export default ProfitLossPanel;
