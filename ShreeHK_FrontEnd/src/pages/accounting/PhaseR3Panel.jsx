import React, { useEffect, useState } from "react";
import { Alert, Button, Card, Input, InputNumber, Popconfirm, Select, Space, Table, Tabs, Tag } from "antd";
import { FileExcelOutlined, FilePdfOutlined, ReloadOutlined } from "@ant-design/icons";
import { api } from "../../api/client/axiosInstance";
import { ENDPOINTS } from "../../api/endpoints";
import { toastError, toastSuccess } from "../../utils/toastNotify";

const fmt = (v) => Number(v || 0).toFixed(2);

const downloadBlob = async (url, filename) => {
  try {
    const res = await api.get(url, { responseType: "blob" });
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

const PhaseR3Panel = () => {
  const [loading, setLoading] = useState(false);
  const [assets, setAssets] = useState([]);
  const [depMonth, setDepMonth] = useState(new Date().toISOString().slice(0, 7));
  const [depPreview, setDepPreview] = useState(null);
  const [aName, setAName] = useState("");
  const [aDate, setADate] = useState(new Date().toISOString().slice(0, 10));
  const [aCost, setACost] = useState(0);
  const [aSalvage, setASalvage] = useState(0);
  const [aLife, setALife] = useState(5);
  const [aMethod, setAMethod] = useState("SLM");
  const [aRate, setARate] = useState(0);

  const [bva, setBva] = useState(null);
  const [ratios, setRatios] = useState([]);
  const [consol, setConsol] = useState(null);

  const loadAll = async () => {
    setLoading(true);
    try {
      const [aRes, bRes, rRes, cRes] = await Promise.all([
        api.get(ENDPOINTS.accountingReport.fixedAssets),
        api.get(ENDPOINTS.accountingReport.budgetVsActual),
        api.get(ENDPOINTS.accountingReport.ratios),
        api.get(ENDPOINTS.accountingReport.consolidated),
      ]);
      setAssets(aRes?.data?.Data || []);
      setBva(bRes?.data?.Data || null);
      setRatios(rRes?.data?.Data?.ratios || []);
      setConsol(cRes?.data?.Data || null);
    } catch (err) {
      toastError(err?.response?.data?.error || "Failed to load Phase R3 data");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadAll();
  }, []);

  const handleSaveAsset = async () => {
    try {
      await api.post(ENDPOINTS.accountingReport.fixedAssets, {
        name: aName,
        purchase_date: aDate,
        cost: aCost,
        salvage_value: aSalvage,
        useful_life_years: aLife,
        method: aMethod,
        rate_pct: aRate,
      });
      toastSuccess("Asset saved");
      setAName("");
      loadAll();
    } catch (err) {
      toastError(err?.response?.data?.error || "Save failed");
    }
  };

  const handlePreviewDep = async () => {
    try {
      const res = await api.get(ENDPOINTS.accountingReport.fixedAssetsDepPreview, { params: { dep_month: depMonth } });
      setDepPreview(res?.data?.Data || null);
    } catch (err) {
      toastError(err?.response?.data?.error || "Preview failed");
    }
  };

  const handlePostDep = async () => {
    try {
      const res = await api.post(ENDPOINTS.accountingReport.fixedAssetsDepPost, { dep_month: depMonth });
      toastSuccess(`Posted ${res?.data?.voucher_no || "depreciation journal"}`);
      setDepPreview(null);
      loadAll();
    } catch (err) {
      toastError(err?.response?.data?.error || "Post failed");
    }
  };

  return (
    <Tabs
      defaultActiveKey="assets"
      items={[
        {
          key: "assets",
          label: "Fixed Assets (11.4)",
          children: (
            <Space direction="vertical" size="middle" style={{ width: "100%" }}>
              <Card size="small" title="Add Fixed Asset">
                <Space wrap>
                  <Input placeholder="Asset Name" value={aName} onChange={(e) => setAName(e.target.value)} style={{ width: 170 }} />
                  <Input placeholder="YYYY-MM-DD" value={aDate} onChange={(e) => setADate(e.target.value)} style={{ width: 115 }} />
                  <InputNumber min={0} precision={2} addonBefore="Cost" value={aCost} onChange={(v) => setACost(v || 0)} style={{ width: 145 }} />
                  <InputNumber min={0} precision={2} addonBefore="Salvage" value={aSalvage} onChange={(v) => setASalvage(v || 0)} style={{ width: 145 }} />
                  <InputNumber min={0.5} precision={1} addonBefore="Life" value={aLife} onChange={(v) => setALife(v || 1)} style={{ width: 110 }} />
                  <Select value={aMethod} onChange={setAMethod} style={{ width: 90 }} options={[{ value: "SLM", label: "SLM" }, { value: "WDV", label: "WDV" }]} />
                  <InputNumber min={0} max={100} precision={2} addonBefore="Rate%" value={aRate} onChange={(v) => setARate(v || 0)} style={{ width: 130 }} />
                  <Button type="primary" onClick={handleSaveAsset}>Save Asset</Button>
                </Space>
              </Card>

              <Space wrap>
                <Input placeholder="YYYY-MM" value={depMonth} onChange={(e) => setDepMonth(e.target.value)} style={{ width: 120 }} />
                <Button onClick={handlePreviewDep}>Preview Depreciation</Button>
                {depPreview && !depPreview.already_run && Number(depPreview.total_depreciation) > 0 && (
                  <Popconfirm title={`Post ONE Journal for ${fmt(depPreview.total_depreciation)}?`} onConfirm={handlePostDep}>
                    <Button type="primary" danger>Confirm & Post Depreciation</Button>
                  </Popconfirm>
                )}
              </Space>
              {depPreview && (
                <Alert
                  type={depPreview.already_run ? "warning" : "info"}
                  message={`Month ${depPreview.dep_month}: Total Depreciation = ${fmt(depPreview.total_depreciation)} ${depPreview.already_run ? "(Already posted)" : ""}`}
                />
              )}

              <Table
                size="small"
                rowKey="id"
                loading={loading}
                dataSource={assets}
                columns={[
                  { title: "Name", dataIndex: "name" },
                  { title: "Date", dataIndex: "purchase_date", width: 105 },
                  { title: "Method", dataIndex: "method", width: 75 },
                  { title: "Rate %", dataIndex: "rate_pct", align: "right", width: 85 },
                  { title: "Cost", dataIndex: "cost", align: "right", width: 110, render: (v) => fmt(v) },
                  { title: "Accum. Dep", dataIndex: "accumulated_dep", align: "right", width: 115, render: (v) => fmt(v) },
                ]}
              />
            </Space>
          ),
        },
        {
          key: "budget-ratios",
          label: "Budget & Ratios (11.5)",
          children: (
            <Space direction="vertical" size="middle" style={{ width: "100%" }}>
              <Space>
                <Button icon={<ReloadOutlined />} onClick={loadAll}>Refresh</Button>
                <Button icon={<FileExcelOutlined />} onClick={() => downloadBlob(ENDPOINTS.accountingReport.budgetVsActualExcel, "Budget_Vs_Actual.xlsx")}>Budget Excel</Button>
                <Button icon={<FilePdfOutlined />} onClick={() => downloadBlob(ENDPOINTS.accountingReport.budgetVsActualPdf, "Budget_Vs_Actual.pdf")}>Budget PDF</Button>
              </Space>
              <Table
                size="small"
                rowKey="id"
                dataSource={bva?.rows || []}
                columns={[
                  { title: "Type", dataIndex: "target_type", width: 90 },
                  { title: "Target", dataIndex: "target_name" },
                  { title: "Budget", dataIndex: "budget_amount", align: "right", render: (v) => fmt(v) },
                  { title: "Actual", dataIndex: "actual_amount", align: "right", render: (v) => fmt(v) },
                  { title: "Variance", dataIndex: "variance", align: "right", render: (v) => fmt(v) },
                ]}
              />
              <Card size="small" title="Ratio Analysis">
                <Table
                  size="small"
                  rowKey="key"
                  pagination={false}
                  dataSource={ratios}
                  columns={[
                    { title: "Ratio", dataIndex: "label" },
                    { title: "Value", dataIndex: "value", align: "right", render: (v) => (v == null ? <Tag color="orange">N/A</Tag> : v) },
                    { title: "Note", dataIndex: "note" },
                  ]}
                />
              </Card>
            </Space>
          ),
        },
        {
          key: "consolidation",
          label: "Consolidation (11.6)",
          children: (
            <Space direction="vertical" size="middle" style={{ width: "100%" }}>
              <Space>
                <Button icon={<ReloadOutlined />} onClick={loadAll}>Refresh</Button>
                <Button icon={<FileExcelOutlined />} onClick={() => downloadBlob(ENDPOINTS.accountingReport.consolidatedExcel, "Consolidated_Report.xlsx")}>Excel</Button>
                <Button icon={<FilePdfOutlined />} onClick={() => downloadBlob(ENDPOINTS.accountingReport.consolidatedPdf, "Consolidated_Report.pdf")}>PDF</Button>
              </Space>
              {consol?.eliminations_note && <Alert type="warning" showIcon message={consol.eliminations_note} />}
              <Table
                size="small"
                rowKey="key"
                dataSource={consol?.trial_balance_groups || []}
                columns={[
                  { title: "Nature", dataIndex: "nature", width: 95 },
                  { title: "Group", dataIndex: "group_name" },
                  ...(consol?.companies || []).map((c) => ({
                    title: c.company_name,
                    align: "right",
                    render: (_, r) => {
                      const d = r.by_company?.[c.company_id];
                      return d ? `${fmt(d.closing_debit)} / ${fmt(d.closing_credit)}` : "0.00 / 0.00";
                    },
                  })),
                  { title: "Total Dr", dataIndex: "total_closing_debit", align: "right", render: (v) => fmt(v) },
                  { title: "Total Cr", dataIndex: "total_closing_credit", align: "right", render: (v) => fmt(v) },
                ]}
              />
            </Space>
          ),
        },
      ]}
    />
  );
};

export default PhaseR3Panel;
