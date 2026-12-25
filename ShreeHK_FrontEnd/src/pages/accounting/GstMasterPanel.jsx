import React, { useEffect, useState } from "react";
import { Alert, Button, Card, DatePicker, Input, InputNumber, Popconfirm, Space, Table, Tabs, Tag, Tooltip } from "antd";
import { FileExcelOutlined, FilePdfOutlined, ReloadOutlined } from "@ant-design/icons";
import { api } from "../../api/client/axiosInstance";
import { ENDPOINTS } from "../../api/endpoints";
import useAuthUser from "../../hooks/useAuthUser";
import { toastError, toastSuccess } from "../../utils/toastNotify";
import TdsItcPanel from "./TdsItcPanel";
import EinvoicePanel from "./EinvoicePanel";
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

const GstMasterPanel = ({ initialTab = "master" } = {}) => {
  const authUser = useAuthUser();
  const isAdmin = Boolean(authUser?.isSuperAdmin);
  const perms = authUser?.permissions || [];
  const canWriteLedgers = isAdmin || perms.includes("all") || perms.includes("accounting.ledgers_write");
  const [savingHsn, setSavingHsn] = useState(false);

  const [subTab, setSubTab] = useState(initialTab);

  useEffect(() => {
    if (initialTab) setSubTab(initialTab);
  }, [initialTab]);
  const [gstin, setGstin] = useState("");
  const [stateCode, setStateCode] = useState("");
  const [stateName, setStateName] = useState("");

  const [hsnList, setHsnList] = useState([]);
  const [hsnCode, setHsnCode] = useState("");
  const [hsnDesc, setHsnDesc] = useState("");
  const [hsnRate, setHsnRate] = useState(0);

  const [dateRange, setDateRange] = useState(null);
  const [gstr1, setGstr1] = useState(null);
  const [gstr3b, setGstr3b] = useState(null);

  const refreshMaster = async () => {
    try {
      const [cRes, hRes] = await Promise.all([
        api.get(ENDPOINTS.accountingReport.gstCompany),
        api.get(ENDPOINTS.accountingReport.gstHsn),
      ]);
      const c = cRes?.data?.Data || {};
      setGstin(c.gstin || "");
      setStateCode(c.state_code || "");
      setStateName(c.state_name || "");
      setHsnList(hRes?.data?.Data || []);
    } catch (err) {
      toastError(err?.response?.data?.error || "Failed to load GST settings");
    }
  };

  useEffect(() => {
    let cancelled = false;
    Promise.all([
      api.get(ENDPOINTS.accountingReport.gstCompany),
      api.get(ENDPOINTS.accountingReport.gstHsn),
    ])
      .then(([cRes, hRes]) => {
        if (cancelled) return;
        const c = cRes?.data?.Data || {};
        setGstin(c.gstin || "");
        setStateCode(c.state_code || "");
        setStateName(c.state_name || "");
        setHsnList(hRes?.data?.Data || []);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  const buildParams = () => ({
    ...(dateRange?.[0] ? { from: dateRange[0].format("YYYY-MM-DD") } : {}),
    ...(dateRange?.[1] ? { to: dateRange[1].format("YYYY-MM-DD") } : {}),
  });

  const loadReports = async () => {
    try {
      const [r1, r3] = await Promise.all([
        api.get(ENDPOINTS.accountingReport.gstr1, { params: buildParams() }),
        api.get(ENDPOINTS.accountingReport.gstr3b, { params: buildParams() }),
      ]);
      setGstr1(r1?.data?.Data || null);
      setGstr3b(r3?.data?.Data || null);
    } catch (err) {
      toastError(err?.response?.data?.error || "Failed to load GST reports");
    }
  };

  useEffect(() => {
    if (subTab === "gstr1" || subTab === "gstr3b") loadReports();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [subTab]);

  const handleSaveCompanyGst = async () => {
    try {
      await api.post(ENDPOINTS.accountingReport.gstCompany, {
        gstin: gstin || null,
        state_code: stateCode || null,
        state_name: stateName || null,
      });
      toastSuccess("Company GST details saved");
      refreshMaster();
    } catch (err) {
      toastError(err?.response?.data?.error || "Failed to save company GST");
    }
  };

  const handleSaveHsn = async () => {
    if (!hsnCode.trim()) {
      toastError("Enter HSN Code");
      return;
    }
    setSavingHsn(true);
    try {
      await api.post(ENDPOINTS.accountingReport.gstHsn, {
        hsn_code: hsnCode.trim(),
        description: hsnDesc.trim(),
        default_rate: Number(hsnRate || 0),
      });
      toastSuccess("HSN saved");
      setHsnCode("");
      setHsnDesc("");
      refreshMaster();
    } catch (err) {
      toastError(err?.response?.data?.error || "Failed to save HSN");
    } finally {
      setSavingHsn(false);
    }
  };

  return (
    <div>
      <Tabs
        activeKey={subTab}
        onChange={setSubTab}
        items={[
          { key: "master", label: "GSTIN & HSN Master (8.1)" },
          { key: "gstr1", label: "GSTR-1 Report (8.3)" },
          { key: "gstr3b", label: "GSTR-3B Summary (8.3)" },
          { key: "tds_itc", label: "TDS/TCS & ITC 2B (8.4, 8.6)" },
          { key: "einvoice", label: "E-Invoice / E-Way (8.5)" },
        ]}
      />

      {subTab === "master" && (
        <Space direction="vertical" size="middle" style={{ width: "100%" }}>
          <Card size="small" title="Company GSTIN & State">
            <Space wrap>
              <Input placeholder="Company GSTIN (15 chars)" value={gstin} onChange={(e) => setGstin(e.target.value)} style={{ width: 200 }} disabled={!isAdmin} />
              <Input placeholder="State Code (e.g. 27)" value={stateCode} onChange={(e) => setStateCode(e.target.value)} style={{ width: 150 }} disabled={!isAdmin} />
              <Input placeholder="State Name" value={stateName} onChange={(e) => setStateName(e.target.value)} style={{ width: 180 }} disabled={!isAdmin} />
              {isAdmin && <Button type="primary" onClick={handleSaveCompanyGst}>Save Company GST</Button>}
            </Space>
          </Card>

          <Card size="small" title="HSN Master">
            <Space wrap style={{ marginBottom: 12 }}>
              <Input placeholder="HSN Code (e.g. 7102)" value={hsnCode} onChange={(e) => setHsnCode(e.target.value)} style={{ width: 160 }} />
              <Input placeholder="Description" value={hsnDesc} onChange={(e) => setHsnDesc(e.target.value)} style={{ width: 240 }} />
              <InputNumber min={0} max={100} precision={2} addonBefore="Rate %" value={hsnRate} onChange={(v) => setHsnRate(v || 0)} style={{ width: 150 }} />
              <Tooltip title={!canWriteLedgers ? "No permission" : ""}>
                <Button type="primary" loading={savingHsn} disabled={!canWriteLedgers} onClick={handleSaveHsn}>Save HSN</Button>
              </Tooltip>
            </Space>
            <Table
              size="small"
              rowKey="id"
              dataSource={hsnList}
              pagination={{ pageSize: 15 }}
              columns={[
                { title: "HSN Code", dataIndex: "hsn_code", width: 140 },
                { title: "Description", dataIndex: "description" },
                { title: "Default Rate %", dataIndex: "default_rate", align: "right", width: 130, render: (v) => fmt(v) },
                {
                  title: "Action",
                  width: 90,
                  render: (_, r) => (
                    <Popconfirm title="Delete HSN?" onConfirm={() => api.delete(`${ENDPOINTS.accountingReport.gstHsn}/${r.id}`).then(refreshMaster)}>
                      <Button size="small" danger>Delete</Button>
                    </Popconfirm>
                  ),
                },
              ]}
            />
          </Card>
        </Space>
      )}

      {(subTab === "gstr1" || subTab === "gstr3b") && (
        <Space wrap style={{ marginBottom: 12 }}>
          <RangePicker value={dateRange} onChange={setDateRange} format="YYYY-MM-DD" />
          <Button icon={<ReloadOutlined />} type="primary" onClick={loadReports}>Load</Button>
          <TallyPeriodToolbar dateRange={dateRange} onDateRangeChange={setDateRange} onApply={loadReports} />
          <Button
            icon={<FileExcelOutlined />}
            onClick={() => downloadBlob(subTab === "gstr1" ? ENDPOINTS.accountingReport.gstr1Excel : ENDPOINTS.accountingReport.gstr3bExcel, buildParams(), subTab === "gstr1" ? "GSTR1.xlsx" : "GSTR3B.xlsx")}
          >
            Excel
          </Button>
          <Button
            icon={<FilePdfOutlined />}
            onClick={() => downloadBlob(subTab === "gstr1" ? ENDPOINTS.accountingReport.gstr1Pdf : ENDPOINTS.accountingReport.gstr3bPdf, buildParams(), subTab === "gstr1" ? "GSTR1.pdf" : "GSTR3B.pdf")}
          >
            PDF
          </Button>
        </Space>
      )}

      {subTab === "gstr1" && gstr1 && (
        <Space direction="vertical" style={{ width: "100%" }}>
          {gstr1.warnings?.length > 0 && (
            <Alert type="warning" showIcon message={`Warnings (${gstr1.warnings.length}): ${gstr1.warnings.slice(0, 5).join(" | ")}`} />
          )}
          <Alert
            type="info"
            message={`Taxable: ${fmt(gstr1.totals?.total_taxable)} | Zero-Rated: ${fmt(gstr1.totals?.zero_rated_total)} | CGST: ${fmt(gstr1.totals?.total_cgst)} | SGST: ${fmt(gstr1.totals?.total_sgst)} | IGST: ${fmt(gstr1.totals?.total_igst)}`}
          />
          <Table
            size="small"
            rowKey="hsn_code"
            pagination={false}
            dataSource={gstr1.hsn_summary || []}
            columns={[
              { title: "HSN", dataIndex: "hsn_code" },
              { title: "Taxable", dataIndex: "taxable_amount", align: "right", render: (v) => fmt(v) },
              { title: "CGST", dataIndex: "cgst_amount", align: "right", render: (v) => fmt(v) },
              { title: "SGST", dataIndex: "sgst_amount", align: "right", render: (v) => fmt(v) },
              { title: "IGST", dataIndex: "igst_amount", align: "right", render: (v) => fmt(v) },
            ]}
          />
          <Table
            size="small"
            rowKey="voucher_id"
            dataSource={[...(gstr1.b2b || []), ...(gstr1.b2c || []), ...(gstr1.exports || []), ...(gstr1.cdn || [])]}
            columns={[
              { title: "Date", dataIndex: "date" },
              { title: "Voucher", dataIndex: "voucher_no" },
              { title: "Type", dataIndex: "voucher_type" },
              { title: "Party", dataIndex: "party_name" },
              { title: "GSTIN", dataIndex: "party_gstin", render: (v, r) => (r.is_export ? <Tag color="purple">EXPORT</Tag> : v || <Tag color="orange">B2C</Tag>) },
              { title: "HSN", dataIndex: "hsn_code" },
              { title: "Taxable", dataIndex: "taxable_amount", align: "right", render: (v) => fmt(v) },
              { title: "CGST", dataIndex: "cgst_amount", align: "right", render: (v) => fmt(v) },
              { title: "SGST", dataIndex: "sgst_amount", align: "right", render: (v) => fmt(v) },
              { title: "IGST", dataIndex: "igst_amount", align: "right", render: (v) => fmt(v) },
            ]}
          />
        </Space>
      )}

      {subTab === "gstr3b" && gstr3b && (
        <Table
          size="small"
          pagination={false}
          rowKey="head"
          dataSource={[
            { head: "Outward Taxable Supplies", val: gstr3b.outward_taxable },
            { head: "Zero-Rated (Export LUT)", val: gstr3b.zero_rated },
            { head: "Output CGST", val: gstr3b.output_tax?.cgst },
            { head: "Output SGST", val: gstr3b.output_tax?.sgst },
            { head: "Output IGST", val: gstr3b.output_tax?.igst },
            { head: "Input ITC CGST", val: gstr3b.input_itc?.cgst },
            { head: "Input ITC SGST", val: gstr3b.input_itc?.sgst },
            { head: "Input ITC IGST", val: gstr3b.input_itc?.igst },
            { head: "Net Tax Payable (Total)", val: gstr3b.net_payable?.total },
          ]}
          columns={[
            { title: "GSTR-3B Head", dataIndex: "head" },
            { title: "Amount", dataIndex: "val", align: "right", render: (v) => fmt(v) },
          ]}
        />
      )}

      {subTab === "tds_itc" && <TdsItcPanel />}
      {subTab === "einvoice" && <EinvoicePanel />}
    </div>
  );
};

export default GstMasterPanel;
