import React, { useEffect, useState } from "react";
import { Alert, Button, DatePicker, Popconfirm, Select, Space, Table, Tabs, Tag, Tooltip } from "antd";
import { ReloadOutlined, FileExcelOutlined, FilePdfOutlined } from "@ant-design/icons";
import dayjs from "dayjs";
import { api } from "../../api/client/axiosInstance";
import { ENDPOINTS } from "../../api/endpoints";
import { fetchCompanyYears } from "../../api/services/portalService";
import useAuthUser from "../../hooks/useAuthUser";
import useAuthStore from "../../store/Auth.Store";
import useAccountingCompanyStore from "../../store/accountingCompany.store";
import { toastError, toastSuccess } from "../../utils/toastNotify";
import TallyPeriodToolbar from "./TallyPeriodToolbar";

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

const StockValuationPanel = () => {
  const authUser = useAuthUser();
  const isAdmin = Boolean(authUser?.isSuperAdmin);
  const perms = authUser?.permissions || [];
  const canWriteVouchers = isAdmin || perms.includes("all") || perms.includes("accounting.vouchers_write");
  const sessionCompanyId = useAuthStore((s) => s.companyId);
  const sessionYearId = useAuthStore((s) => s.yearId);
  const accCompanyId = useAccountingCompanyStore((s) => s.companyId);
  const accYearId = useAccountingCompanyStore((s) => s.yearId);
  const activeCompanyId = accCompanyId || sessionCompanyId;

  const [fyOptions, setFyOptions] = useState([]);
  const [selectedFyId, setSelectedFyId] = useState(accYearId || sessionYearId || undefined);
  const [asOnDate, setAsOnDate] = useState(dayjs());
  const [loading, setLoading] = useState(false);
  const [recon, setRecon] = useState(null);
  const [caratData, setCaratData] = useState(null);
  const [preview, setPreview] = useState(null);
  const [posting, setPosting] = useState(false);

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

  const buildParams = () => ({
    ...(selectedFyId ? { fy_id: selectedFyId } : {}),
    as_on: (asOnDate || dayjs()).format("YYYY-MM-DD"),
  });

  const loadRecon = async () => {
    setLoading(true);
    setPreview(null);
    try {
      const [rRes, cRes] = await Promise.all([
        api.get(ENDPOINTS.accountingReport.stockReconciliation, { params: buildParams() }),
        api.get(ENDPOINTS.accountingReport.stockValuationCaratWise, { params: buildParams() }),
      ]);
      setRecon(rRes?.data?.Data || null);
      setCaratData(cRes?.data?.Data || null);
    } catch (err) {
      toastError(err?.response?.data?.error || "Failed to load stock reconciliation");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadRecon();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedFyId, activeCompanyId]);

  const handlePreview = async () => {
    try {
      const res = await api.get(ENDPOINTS.accountingReport.stockValJournalPreview, { params: buildParams() });
      setPreview(res?.data?.Data || null);
    } catch (err) {
      toastError(err?.response?.data?.error || "Preview failed");
    }
  };

  const handlePost = async () => {
    setPosting(true);
    try {
      const res = await api.post(ENDPOINTS.accountingReport.stockValJournalPost, {
        ...buildParams(),
        confirm_cogs_override: Boolean(preview?.cogs_enabled),
      });
      toastSuccess(res?.data?.voucher_no ? `Posted ${res.data.voucher_no}` : "Stock valuation journal posted");
      setPreview(null);
      loadRecon();
    } catch (err) {
      toastError(err?.response?.data?.error || "Post failed");
    } finally {
      setPosting(false);
    }
  };

  return (
    <div>
      <Space wrap style={{ marginBottom: 12 }}>
        <Select placeholder="FY" style={{ width: 150 }} value={selectedFyId} onChange={setSelectedFyId} options={fyOptions} allowClear />
        <DatePicker value={asOnDate} onChange={setAsOnDate} format="YYYY-MM-DD" />
        <Button icon={<ReloadOutlined />} type="primary" onClick={loadRecon} loading={loading}>Load</Button>
        <TallyPeriodToolbar asOnDate={asOnDate} onAsOnDateChange={setAsOnDate} onApply={loadRecon} />
        <Button icon={<FileExcelOutlined />} onClick={() => downloadBlob(ENDPOINTS.accountingReport.stockValuationExcel, buildParams(), "Stock_Valuation.xlsx")}>Excel</Button>
        <Button icon={<FilePdfOutlined />} onClick={() => downloadBlob(ENDPOINTS.accountingReport.stockValuationPdf, buildParams(), "Stock_Valuation.pdf")}>PDF</Button>
        <Button onClick={handlePreview}>Preview Valuation Journal</Button>
        {preview && !preview.already_reconciled && (
          canWriteVouchers ? (
            <Popconfirm
              title={preview.cogs_enabled ? `${preview.cogs_warning} Post anyway?` : `Post ONE Journal for ${fmt(preview.adjustment_amount)}?`}
              onConfirm={handlePost}
            >
              <Button type="primary" danger loading={posting}>Confirm & Post Journal</Button>
            </Popconfirm>
          ) : (
            <Tooltip title="No permission">
              <Button type="primary" danger disabled>Confirm & Post Journal</Button>
            </Tooltip>
          )
        )}
      </Space>

      {recon && (
        <Alert
          style={{ marginBottom: 12 }}
          type={recon.is_reconciled ? "success" : "warning"}
          showIcon
          message={
            <Space size="large" wrap>
              <span><strong>Packets:</strong> {recon.valuation?.totals?.total_packets || 0}</span>
              {(recon.valuation?.totals?.zero_cost_count || 0) > 0 && (
                <span><strong>Zero-Cost Pkts:</strong> <Tag color="orange">{recon.valuation.totals.zero_cost_count}</Tag></span>
              )}
              <span><strong>Carats:</strong> {Number(recon.valuation?.totals?.total_carat || 0).toFixed(3)}</span>
              <span><strong>Stock Valuation:</strong> {fmt(recon.stock_valuation_total)}</span>
              <span><strong>Stock-in-hand Ledger:</strong> {fmt(recon.ledger_balance)}</span>
              <span><strong>Difference:</strong> <Tag color={recon.is_reconciled ? "green" : "red"}>{fmt(recon.difference)}</Tag></span>
            </Space>
          }
        />
      )}

      {preview && (
        <Alert
          style={{ marginBottom: 12 }}
          type={preview.cogs_enabled ? "warning" : "info"}
          showIcon
          message={`Journal Preview (${preview.as_on}): Adjustment = ${fmt(preview.adjustment_amount)} (Stock-in-hand vs Stock Adjustment)${preview.cogs_warning ? ` — ${preview.cogs_warning}` : ""}`}
        />
      )}

      <Tabs
        defaultActiveKey="packet"
        items={[
          {
            key: "packet",
            label: "Packet Valuation (3.9 & 7.7)",
            children: (
              <Table
                size="small"
                rowKey="product_id"
                loading={loading}
                dataSource={recon?.valuation?.items || []}
                pagination={{ pageSize: 25 }}
                columns={[
                  { title: "SKU / Packet", dataIndex: "sku", key: "sku" },
                  { title: "Type", dataIndex: "group_type", key: "group_type", width: 100 },
                  { title: "Date", dataIndex: "stock_date", key: "stock_date", width: 110, render: (v) => v || "-" },
                  { title: "Onhand Pcs", dataIndex: "onhand_pcs", key: "pcs", align: "right", width: 100 },
                  { title: "Onhand Carat", dataIndex: "onhand_carat", key: "ct", align: "right", width: 120, render: (v) => Number(v || 0).toFixed(3) },
                  { title: "Cost/Ct", dataIndex: "unit_cost", key: "cost", align: "right", width: 110, render: (v) => fmt(v) },
                  { title: "Value", dataIndex: "value", key: "value", align: "right", width: 120, render: (v) => fmt(v) },
                ]}
              />
            ),
          },
          {
            key: "carat",
            label: "Carat-Wise Valuation (5.3)",
            children: (
              <div>
                <Space wrap style={{ marginBottom: 10 }}>
                  <Button icon={<FileExcelOutlined />} onClick={() => downloadBlob(ENDPOINTS.accountingReport.stockValuationCaratWiseExcel, buildParams(), "Carat_Wise_Stock_Valuation.xlsx")}>Carat-Wise Excel</Button>
                  <Button icon={<FilePdfOutlined />} onClick={() => downloadBlob(ENDPOINTS.accountingReport.stockValuationCaratWisePdf, buildParams(), "Carat_Wise_Stock_Valuation.pdf")}>Carat-Wise PDF</Button>
                  {caratData?.totals && (
                    <Tag color="blue">Avg Rate/Ct: {fmt(caratData.totals.avg_rate_per_carat)}</Tag>
                  )}
                </Space>
                <Table
                  size="small"
                  rowKey="carat_range"
                  loading={loading}
                  dataSource={caratData?.ranges || []}
                  pagination={false}
                  columns={[
                    { title: "Carat Range", dataIndex: "carat_range", key: "carat_range" },
                    { title: "Packets", dataIndex: "packet_count", key: "packet_count", align: "right", width: 90 },
                    { title: "Pcs", dataIndex: "total_pcs", key: "total_pcs", align: "right", width: 90 },
                    { title: "Total Carat", dataIndex: "total_carat", key: "total_carat", align: "right", width: 120, render: (v) => Number(v || 0).toFixed(3) },
                    { title: "Avg Rate/Ct", dataIndex: "avg_rate_per_carat", key: "avg", align: "right", width: 120, render: (v) => fmt(v) },
                    { title: "Total Value", dataIndex: "total_value", key: "total_value", align: "right", width: 130, render: (v) => fmt(v) },
                    { title: "Missing Cost", dataIndex: "zero_cost_count", key: "zero", align: "right", width: 110 },
                  ]}
                />
              </div>
            ),
          },
        ]}
      />
    </div>
  );
};

export default StockValuationPanel;
