import React, { useEffect, useMemo, useState } from "react";
import { Alert, Button, DatePicker, Select, Space, Table, Tag } from "antd";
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

const flattenForExcel = (nodes = [], depth = 0, out = []) => {
  for (const n of nodes) {
    out.push({
      Particulars: `${"  ".repeat(depth)}${n.name}`,
      Type: n.row_type,
      Nature: n.nature,
      "Opening Dr": Number(n.opening_debit || 0),
      "Opening Cr": Number(n.opening_credit || 0),
      "Period Dr": Number(n.period_debit || 0),
      "Period Cr": Number(n.period_credit || 0),
      "Closing Dr": Number(n.closing_debit || 0),
      "Closing Cr": Number(n.closing_credit || 0),
    });
    if (Array.isArray(n.children)) flattenForExcel(n.children, depth + 1, out);
  }
  return out;
};

const TrialBalancePanel = () => {
  const sessionCompanyId = useAuthStore((s) => s.companyId);
  const sessionYearId = useAuthStore((s) => s.yearId);
  const accCompanyId = useAccountingCompanyStore((s) => s.companyId);
  const accYearId = useAccountingCompanyStore((s) => s.yearId);
  const activeCompanyId = accCompanyId || sessionCompanyId;

  const [fyOptions, setFyOptions] = useState([]);
  const [selectedFyId, setSelectedFyId] = useState(accYearId || sessionYearId || undefined);
  const [dateRange, setDateRange] = useState(null);
  const [loading, setLoading] = useState(false);
  const [treeData, setTreeData] = useState([]);
  const [totals, setTotals] = useState(null);

  const [drillOpen, setDrillOpen] = useState(false);
  const [drillLoading, setDrillLoading] = useState(false);
  const [drillData, setDrillData] = useState(null);

  const { detailed, toggleDetailed, periodModalOpen, setPeriodModalOpen } = useTallyReportShortcuts({ defaultDetailed: true });
  const [expandedRowKeys, setExpandedRowKeys] = useState([]);

  useEffect(() => {
    setExpandedRowKeys(detailed ? collectTreeKeys(treeData) : []);
  }, [detailed, treeData]);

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

  const loadTrialBalance = async (fyOverride) => {
    const fy = fyOverride ?? selectedFyId;
    setLoading(true);
    try {
      const params = {};
      if (fy) params.fy_id = fy;
      if (dateRange?.[0]) params.from = dateRange[0].format("YYYY-MM-DD");
      if (dateRange?.[1]) params.to = dateRange[1].format("YYYY-MM-DD");
      const res = await api.get(ENDPOINTS.accountingReport.trialBalance, { params });
      setTreeData(res?.data?.Data?.tree || []);
      setTotals(res?.data?.Data?.totals || null);
    } catch (err) {
      toastError(err?.response?.data?.error || err?.message || "Failed to load Trial Balance");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadTrialBalance();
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
    const rows = flattenForExcel(treeData);
    if (totals) {
      rows.push({
        Particulars: "GRAND TOTAL",
        Type: "total",
        Nature: "",
        "Opening Dr": totals.opening_debit,
        "Opening Cr": totals.opening_credit,
        "Period Dr": totals.period_debit,
        "Period Cr": totals.period_credit,
        "Closing Dr": totals.closing_debit,
        "Closing Cr": totals.closing_credit,
      });
    }
    const ws = XLSX.utils.json_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Trial Balance");
    XLSX.writeFile(wb, `Trial_Balance_${dayjs().format("YYYY-MM-DD")}.xlsx`);
  };

  const handleExportPdf = async () => {
    try {
      const params = {};
      if (selectedFyId) params.fy_id = selectedFyId;
      if (dateRange?.[0]) params.from = dateRange[0].format("YYYY-MM-DD");
      if (dateRange?.[1]) params.to = dateRange[1].format("YYYY-MM-DD");
      const res = await api.get(ENDPOINTS.accountingReport.trialBalancePdf, {
        params,
        responseType: "blob",
      });
      const url = URL.createObjectURL(new Blob([res.data], { type: "application/pdf" }));
      const a = document.createElement("a");
      a.href = url;
      a.download = `Trial_Balance_${dayjs().format("YYYY-MM-DD")}.pdf`;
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
            <span style={{ fontWeight: r.row_type === "nature" ? 700 : 600 }}>{val}</span>
          ),
      },
      { title: "Opening Dr", dataIndex: "opening_debit", key: "opDr", align: "right", width: 115, render: fmt },
      { title: "Opening Cr", dataIndex: "opening_credit", key: "opCr", align: "right", width: 115, render: fmt },
      { title: "Period Dr", dataIndex: "period_debit", key: "pDr", align: "right", width: 115, render: fmt },
      { title: "Period Cr", dataIndex: "period_credit", key: "pCr", align: "right", width: 115, render: fmt },
      { title: "Closing Dr", dataIndex: "closing_debit", key: "clDr", align: "right", width: 115, render: fmt },
      { title: "Closing Cr", dataIndex: "closing_credit", key: "clCr", align: "right", width: 115, render: fmt },
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [selectedFyId, dateRange]
  );

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <div style={{ background: "#fff", padding: 14, borderRadius: 10, border: "1px solid #e5e7eb" }}>
        <Space wrap style={{ width: "100%", justifyContent: "space-between", marginBottom: 12 }}>
          <Space wrap>
            <Select
              style={{ width: 180 }}
              placeholder="Financial Year"
              value={selectedFyId}
              options={fyOptions}
              onChange={(v) => setSelectedFyId(v)}
            />
            <RangePicker value={dateRange} onChange={setDateRange} format="DD-MM-YYYY" />
            <Button type="primary" icon={<ReloadOutlined />} loading={loading} onClick={() => loadTrialBalance()}>
              Load
            </Button>
          </Space>
          <Space>
            <Button size="small" onClick={() => setPeriodModalOpen(true)}>F2: Period</Button>
            <Button size="small" onClick={toggleDetailed}>Alt+F1: {detailed ? "Condensed" : "Detailed"}</Button>
            <ExportExcelButton onClick={handleExportExcel} disabled={!treeData.length} />
            <Button icon={<FilePdfOutlined />} onClick={handleExportPdf} disabled={!treeData.length}>
              PDF
            </Button>
          </Space>
        </Space>

        {totals ? (
          <Alert
            style={{ marginBottom: 12 }}
            type={totals.is_balanced ? "success" : "error"}
            showIcon
            message={
              totals.is_balanced
                ? `Trial Balance is Balanced — Closing Dr: ${fmt(totals.closing_debit)} | Closing Cr: ${fmt(totals.closing_credit)}`
                : `Difference Detected: ${fmt(totals.difference)} (Closing Dr: ${fmt(totals.closing_debit)} vs Closing Cr: ${fmt(totals.closing_credit)})${
                    totals.opening_imbalance ? ` — Opening balances do not sum to zero (Diff: ${fmt(totals.opening_difference)})` : ""
                  }`
            }
          />
        ) : null}

        <Table
          size="small"
          rowKey="key"
          loading={loading}
          dataSource={treeData}
          columns={columns}
          pagination={false}
          expandable={{ expandedRowKeys, onExpandedRowsChange: setExpandedRowKeys }}
          summary={() =>
            totals ? (
              <Table.Summary.Row style={{ fontWeight: 700, background: "#f8fafc" }}>
                <Table.Summary.Cell index={0}>Grand Total</Table.Summary.Cell>
                <Table.Summary.Cell index={1} align="right">{fmt(totals.opening_debit)}</Table.Summary.Cell>
                <Table.Summary.Cell index={2} align="right">{fmt(totals.opening_credit)}</Table.Summary.Cell>
                <Table.Summary.Cell index={3} align="right">{fmt(totals.period_debit)}</Table.Summary.Cell>
                <Table.Summary.Cell index={4} align="right">{fmt(totals.period_credit)}</Table.Summary.Cell>
                <Table.Summary.Cell index={5} align="right">{fmt(totals.closing_debit)}</Table.Summary.Cell>
                <Table.Summary.Cell index={6} align="right">{fmt(totals.closing_credit)}</Table.Summary.Cell>
              </Table.Summary.Row>
            ) : null
          }
        />
      </div>

      <BaseModal
        title={drillData?.ledger ? `Ledger Vouchers — ${drillData.ledger.name}` : "Ledger Vouchers"}
        subtitle={
          drillData
            ? `Opening: ${fmt(drillData.opening_balance)} ${drillData.opening_side} | Closing: ${fmt(drillData.closing_balance)} ${drillData.closing_side}`
            : ""
        }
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
              { title: "Type", dataIndex: "voucher_type", key: "voucher_type", width: 95 },
              { title: "Narration", dataIndex: "narration", key: "narration", render: (v) => v || "-" },
              { title: "Status", dataIndex: "status", key: "status", width: 95, render: (v) => <Tag color={v === "REVERSED" ? "red" : "green"}>{v}</Tag> },
              { title: "Debit", dataIndex: "debit", key: "debit", align: "right", width: 100, render: fmt },
              { title: "Credit", dataIndex: "credit", key: "credit", align: "right", width: 100, render: fmt },
              {
                title: "Running Bal",
                key: "run",
                align: "right",
                width: 120,
                render: (_, r) => `${fmt(r.running_balance)} ${r.running_side}`,
              },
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
          loadTrialBalance();
        }}
        saveBtnText="Apply"
        content={<RangePicker value={dateRange} onChange={setDateRange} format="DD-MM-YYYY" style={{ width: "100%" }} />}
      />
    </div>
  );
};

export default TrialBalancePanel;
