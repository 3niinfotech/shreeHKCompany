import React, { useEffect, useState } from "react";
import { Alert, Button, Card, Input, InputNumber, Select, Space, Table, Tabs, Tag, Tooltip } from "antd";
import { FileExcelOutlined, FilePdfOutlined, ReloadOutlined, UploadOutlined } from "@ant-design/icons";
import { api } from "../../api/client/axiosInstance";
import { ENDPOINTS } from "../../api/endpoints";
import useAuthUser from "../../hooks/useAuthUser";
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

const TdsItcPanel = ({ initialTab = "tds" } = {}) => {
  const authUser = useAuthUser();
  const isAdmin = Boolean(authUser?.isSuperAdmin);
  const perms = authUser?.permissions || [];
  const canWrite = isAdmin || perms.includes("all") || perms.includes("accounting.vouchers_write");
  const [savingSection, setSavingSection] = useState(false);
  const [importing2b, setImporting2b] = useState(false);
  const [subTab, setSubTab] = useState(initialTab);
  const [sections, setSections] = useState([]);

  useEffect(() => {
    if (initialTab) setSubTab(initialTab);
  }, [initialTab]);
  const [tdsType, setTdsType] = useState("TDS");
  const [secCode, setSecCode] = useState("");
  const [secDesc, setSecDesc] = useState("");
  const [secRate, setSecRate] = useState(0);
  const [secThreshold, setSecThreshold] = useState(0);
  const [register, setRegister] = useState(null);

  const [itcData, setItcData] = useState(null);
  const [recon, setRecon] = useState(null);
  const [csvText, setCsvText] = useState("");
  const [loading, setLoading] = useState(false);

  const loadAll = async () => {
    setLoading(true);
    try {
      const [sRes, rRes, iRes, rcRes] = await Promise.all([
        api.get(ENDPOINTS.accountingReport.tdsSections),
        api.get(ENDPOINTS.accountingReport.tdsRegister),
        api.get(ENDPOINTS.accountingReport.itcRegister),
        api.get(ENDPOINTS.accountingReport.gstr2bReconcile),
      ]);
      setSections(sRes?.data?.Data || []);
      setRegister(rRes?.data?.Data || null);
      setItcData(iRes?.data?.Data || null);
      setRecon(rcRes?.data?.Data || null);
    } catch (err) {
      toastError(err?.response?.data?.error || "Failed to load TDS/ITC data");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadAll();
  }, []);

  const handleSaveSection = async () => {
    if (!secCode.trim()) {
      toastError("Enter section code (e.g. 194C)");
      return;
    }
    setSavingSection(true);
    try {
      await api.post(ENDPOINTS.accountingReport.tdsSections, {
        type: tdsType,
        section_code: secCode,
        description: secDesc,
        rate: secRate,
        threshold_amount: secThreshold,
      });
      toastSuccess("TDS/TCS section saved");
      setSecCode("");
      setSecDesc("");
      loadAll();
    } catch (err) {
      toastError(err?.response?.data?.error || "Save failed");
    } finally {
      setSavingSection(false);
    }
  };

  const handleImport2b = async () => {
    if (!csvText.trim()) {
      toastError("Paste GSTR-2B CSV content first");
      return;
    }
    setImporting2b(true);
    try {
      const res = await api.post(ENDPOINTS.accountingReport.gstr2bImport, { csv: csvText });
      toastSuccess(`Imported ${res?.data?.Data?.imported || 0} GSTR-2B row(s)`);
      setCsvText("");
      loadAll();
    } catch (err) {
      toastError(err?.response?.data?.error || "Import failed");
    } finally {
      setImporting2b(false);
    }
  };

  return (
    <Tabs
      activeKey={subTab}
      onChange={setSubTab}
      items={[
        {
          key: "tds",
          label: "TDS / TCS Master & Register (8.6)",
          children: (
            <Space direction="vertical" size="middle" style={{ width: "100%" }}>
              <Card size="small" title="TDS / TCS Sections">
                <Space wrap style={{ marginBottom: 10 }}>
                  <Select value={tdsType} onChange={setTdsType} style={{ width: 95 }} options={[{ value: "TDS", label: "TDS" }, { value: "TCS", label: "TCS" }]} />
                  <Input placeholder="Section (e.g. 194C)" value={secCode} onChange={(e) => setSecCode(e.target.value)} style={{ width: 150 }} />
                  <Input placeholder="Description" value={secDesc} onChange={(e) => setSecDesc(e.target.value)} style={{ width: 200 }} />
                  <InputNumber min={0} max={100} precision={3} addonBefore="Rate %" value={secRate} onChange={(v) => setSecRate(v || 0)} style={{ width: 145 }} />
                  <InputNumber min={0} precision={2} addonBefore="Threshold" value={secThreshold} onChange={(v) => setSecThreshold(v || 0)} style={{ width: 170 }} />
                  <Tooltip title={!canWrite ? "No permission" : ""}>
                    <Button type="primary" loading={savingSection} disabled={!canWrite} onClick={handleSaveSection}>Save Section</Button>
                  </Tooltip>
                </Space>
                <Table
                  size="small"
                  rowKey="id"
                  loading={loading}
                  dataSource={sections}
                  pagination={false}
                  columns={[
                    { title: "Type", dataIndex: "type", width: 70 },
                    { title: "Section", dataIndex: "section_code", width: 110 },
                    { title: "Description", dataIndex: "description" },
                    { title: "Rate %", dataIndex: "rate", align: "right", width: 100, render: (v) => Number(v || 0).toFixed(3) },
                    { title: "Threshold", dataIndex: "threshold_amount", align: "right", width: 120, render: (v) => fmt(v) },
                  ]}
                />
              </Card>

              <Card
                size="small"
                title="TDS / TCS Register"
                extra={
                  <Space>
                    <Button icon={<ReloadOutlined />} onClick={loadAll}>Refresh</Button>
                    <Button icon={<FileExcelOutlined />} onClick={() => downloadBlob(ENDPOINTS.accountingReport.tdsRegisterExcel, "TDS_TCS_Register.xlsx")}>Excel</Button>
                    <Button icon={<FilePdfOutlined />} onClick={() => downloadBlob(ENDPOINTS.accountingReport.tdsRegisterPdf, "TDS_TCS_Register.pdf")}>PDF</Button>
                  </Space>
                }
              >
                {register?.totals && (
                  <Alert
                    style={{ marginBottom: 10 }}
                    type="info"
                    message={`Total TDS: ${fmt(register.totals.total_tds)} | Total TCS: ${fmt(register.totals.total_tcs)} | Entries: ${register.totals.total_count}`}
                  />
                )}
                <Table
                  size="small"
                  rowKey="voucher_id"
                  loading={loading}
                  dataSource={register?.rows || []}
                  columns={[
                    { title: "Date", dataIndex: "date", width: 105 },
                    { title: "Voucher", dataIndex: "voucher_no", width: 120 },
                    { title: "Type", dataIndex: "tds_tcs_type", width: 70 },
                    { title: "Section", dataIndex: "tds_tcs_section", width: 95 },
                    { title: "Party", dataIndex: "party_name" },
                    { title: "Rate %", dataIndex: "tds_tcs_rate", align: "right", width: 90, render: (v) => Number(v || 0).toFixed(3) },
                    { title: "TDS/TCS Amt", dataIndex: "tds_tcs_amount", align: "right", width: 120, render: (v) => fmt(v) },
                  ]}
                />
              </Card>
            </Space>
          ),
        },
        {
          key: "itc",
          label: "ITC Register & GSTR-2B (8.4)",
          children: (
            <Space direction="vertical" size="middle" style={{ width: "100%" }}>
              <Card
                size="small"
                title="Input Tax Credit (ITC) Register"
                extra={
                  <Space>
                    <Button icon={<ReloadOutlined />} onClick={loadAll}>Refresh</Button>
                    <Button icon={<FileExcelOutlined />} onClick={() => downloadBlob(ENDPOINTS.accountingReport.itcRegisterExcel, "ITC_Register.xlsx")}>Excel</Button>
                    <Button icon={<FilePdfOutlined />} onClick={() => downloadBlob(ENDPOINTS.accountingReport.itcRegisterPdf, "ITC_Register.pdf")}>PDF</Button>
                  </Space>
                }
              >
                {itcData?.totals && (
                  <Alert
                    style={{ marginBottom: 10 }}
                    type="info"
                    message={`Taxable: ${fmt(itcData.totals.taxable_amount)} | CGST: ${fmt(itcData.totals.cgst_amount)} | SGST: ${fmt(itcData.totals.sgst_amount)} | IGST: ${fmt(itcData.totals.igst_amount)} | Total ITC: ${fmt(itcData.totals.total_itc)}`}
                  />
                )}
                <Table
                  size="small"
                  rowKey="voucher_id"
                  loading={loading}
                  dataSource={itcData?.rows || []}
                  columns={[
                    { title: "Date", dataIndex: "date", width: 105 },
                    { title: "Invoice", dataIndex: "invoice_no", width: 120 },
                    { title: "Party", dataIndex: "party_name" },
                    { title: "GSTIN", dataIndex: "party_gstin", width: 150 },
                    { title: "Taxable", dataIndex: "taxable_amount", align: "right", width: 110, render: (v) => fmt(v) },
                    { title: "Total ITC", dataIndex: "total_itc", align: "right", width: 110, render: (v) => fmt(v) },
                  ]}
                />
              </Card>

              <Card size="small" title="GSTR-2B Import & Reconciliation (Read-Only, No Auto-Post)">
                <Input.TextArea
                  rows={3}
                  placeholder="Paste CSV: supplier_gstin,supplier_name,invoice_no,invoice_date,taxable_amount,cgst_amount,sgst_amount,igst_amount"
                  value={csvText}
                  onChange={(e) => setCsvText(e.target.value)}
                  style={{ marginBottom: 8 }}
                />
                <Space style={{ marginBottom: 10 }}>
                  <Tooltip title={!canWrite ? "No permission" : !csvText.trim() ? "Paste GSTR-2B CSV to import" : ""}>
                    <Button icon={<UploadOutlined />} type="primary" loading={importing2b} onClick={handleImport2b} disabled={!canWrite || !csvText.trim()}>Import GSTR-2B CSV</Button>
                  </Tooltip>
                  {canWrite && !csvText.trim() && <span style={{ color: "#64748b", fontSize: 12 }}>Paste CSV above to enable import</span>}
                  {recon?.summary && (
                    <Space>
                      <Tag color="green">Matched: {recon.summary.matched_count}</Tag>
                      <Tag color="orange">Mismatch: {recon.summary.mismatch_count}</Tag>
                      <Tag color="red">Missing in Books: {recon.summary.missing_in_books_count}</Tag>
                      <Tag color="volcano">Missing in 2B: {recon.summary.missing_in_2b_count}</Tag>
                    </Space>
                  )}
                </Space>
                <Table
                  size="small"
                  rowKey="id"
                  dataSource={[...(recon?.matched || []), ...(recon?.mismatch || []), ...(recon?.missing_in_books || [])]}
                  columns={[
                    { title: "Supplier GSTIN", dataIndex: "supplier_gstin", width: 150 },
                    { title: "Invoice No", dataIndex: "invoice_no", width: 130 },
                    { title: "Taxable", dataIndex: "taxable_amount", align: "right", width: 110, render: (v) => fmt(v) },
                    { title: "Status", dataIndex: "match_status", width: 140, render: (v) => <Tag>{v}</Tag> },
                    { title: "Matched Voucher", dataIndex: "matched_voucher_id", width: 120, render: (v) => v || "-" },
                  ]}
                />
              </Card>
            </Space>
          ),
        },
      ]}
    />
  );
};

export default TdsItcPanel;
