import React, { useEffect, useState } from "react";
import { Alert, Button, Col, DatePicker, Row, Select, Space, Table, Tag } from "antd";
import { ReloadOutlined, FileExcelOutlined, FilePdfOutlined } from "@ant-design/icons";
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

const PartyLedgerPanel = () => {
  const sessionCompanyId = useAuthStore((s) => s.companyId);
  const sessionYearId = useAuthStore((s) => s.yearId);
  const accCompanyId = useAccountingCompanyStore((s) => s.companyId);
  const accYearId = useAccountingCompanyStore((s) => s.yearId);
  const activeCompanyId = accCompanyId || sessionCompanyId;

  const [fyOptions, setFyOptions] = useState([]);
  const [selectedFyId, setSelectedFyId] = useState(accYearId || sessionYearId || undefined);
  const [ledgerOptions, setLedgerOptions] = useState([]);
  const [selectedLedgerId, setSelectedLedgerId] = useState(undefined);
  const [dateRange, setDateRange] = useState(null);
  const [loading, setLoading] = useState(false);
  const [report, setReport] = useState(null);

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
        const rows = res?.data?.Data || [];
        const opts = rows.map((l) => ({
          value: l.id,
          label: `${l.name}${l.group_name ? ` (${l.group_name})` : ""}`,
        }));
        setLedgerOptions(opts);
        if (!selectedLedgerId && opts.length) setSelectedLedgerId(opts[0].value);
      })
      .catch(() => {});

    return () => {
      cancelled = true;
    };
  }, [activeCompanyId, selectedFyId, selectedLedgerId]);

  const buildParams = () => {
    const params = {};
    if (selectedLedgerId) params.ledger_id = selectedLedgerId;
    if (selectedFyId) params.fy_id = selectedFyId;
    if (dateRange?.[0]) params.from = dateRange[0].format("YYYY-MM-DD");
    if (dateRange?.[1]) params.to = dateRange[1].format("YYYY-MM-DD");
    return params;
  };

  const loadReport = async () => {
    if (!selectedLedgerId) return;
    setLoading(true);
    try {
      const res = await api.get(ENDPOINTS.accountingReport.partyLedger, { params: buildParams() });
      setReport(res?.data?.Data || null);
    } catch (err) {
      toastError(err?.response?.data?.error || err?.message || "Failed to load Party Ledger");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (selectedLedgerId) loadReport();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedLedgerId, selectedFyId, activeCompanyId]);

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

  const columns = [
    { title: "Date", dataIndex: "date", key: "date", width: 110 },
    { title: "Type", dataIndex: "voucher_type", key: "voucher_type", width: 110 },
    {
      title: "Voucher No",
      dataIndex: "voucher_no",
      key: "voucher_no",
      width: 150,
      render: (val, row) => (
        <Button type="link" size="small" style={{ padding: 0 }} onClick={() => openVoucherDrill(row.voucher_id)}>
          {val}
        </Button>
      ),
    },
    { title: "Narration", dataIndex: "narration", key: "narration", ellipsis: true },
    { title: "Debit", dataIndex: "debit", key: "debit", width: 120, align: "right", render: (v) => fmt(v) },
    { title: "Credit", dataIndex: "credit", key: "credit", width: 120, align: "right", render: (v) => fmt(v) },
    {
      title: "Running Balance",
      key: "running_balance",
      width: 150,
      align: "right",
      render: (_, r) => (
        <Tag color={r.running_side === "Dr" ? "blue" : "green"}>
          {fmt(r.running_balance)} {r.running_side}
        </Tag>
      ),
    },
  ];

  return (
    <div>
      <Row gutter={[10, 10]} align="bottom" style={{ marginBottom: 12 }}>
        <Col xs={24} sm={12} md={7}>
          <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
            <span style={{ fontSize: 11.5, fontWeight: 600, color: "#475569", lineHeight: 1.2 }}>Party / Ledger</span>
            <Select
              showSearch
              optionFilterProp="label"
              placeholder="Select Party / Ledger"
              style={{ width: "100%" }}
              value={selectedLedgerId}
              onChange={setSelectedLedgerId}
              options={ledgerOptions}
            />
          </div>
        </Col>
        <Col xs={12} sm={6} md={4}>
          <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
            <span style={{ fontSize: 11.5, fontWeight: 600, color: "#475569", lineHeight: 1.2 }}>Financial Year</span>
            <Select
              placeholder="Financial Year"
              style={{ width: "100%" }}
              value={selectedFyId}
              onChange={setSelectedFyId}
              options={fyOptions}
              allowClear
            />
          </div>
        </Col>
        <Col xs={24} sm={10} md={6}>
          <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
            <span style={{ fontSize: 11.5, fontWeight: 600, color: "#475569", lineHeight: 1.2 }}>Period (From — To)</span>
            <RangePicker style={{ width: "100%" }} value={dateRange} onChange={setDateRange} format="YYYY-MM-DD" />
          </div>
        </Col>
        <Col flex="none">
          <Space wrap>
            <Button icon={<ReloadOutlined />} type="primary" onClick={loadReport} loading={loading}>
              Load
            </Button>
            <Button
              icon={<FileExcelOutlined />}
              onClick={() => downloadBlob(ENDPOINTS.accountingReport.partyLedgerExcel, buildParams(), "Party_Ledger.xlsx")}
            >
              Excel
            </Button>
            <Button
              icon={<FilePdfOutlined />}
              onClick={() => downloadBlob(ENDPOINTS.accountingReport.partyLedgerPdf, buildParams(), "Party_Ledger.pdf")}
            >
              PDF
            </Button>
            <TallyPeriodToolbar dateRange={dateRange} onDateRangeChange={setDateRange} onApply={loadReport} />
          </Space>
        </Col>
      </Row>

      {report && (
        <Alert
          style={{ marginBottom: 12 }}
          type="info"
          showIcon
          message={
            <Space size="large" wrap>
              <span>
                <strong>Ledger:</strong> {report.ledger?.name}
              </span>
              <span>
                <strong>Opening:</strong> {fmt(report.opening_balance)} {report.opening_side}
              </span>
              <span>
                <strong>Total Dr:</strong> {fmt(report.total_debit)}
              </span>
              <span>
                <strong>Total Cr:</strong> {fmt(report.total_credit)}
              </span>
              <span>
                <strong>Closing:</strong> {fmt(report.closing_balance)} {report.closing_side}
              </span>
            </Space>
          }
        />
      )}

      <Table
        size="small"
        rowKey={(r) => `${r.voucher_id}-${r.voucher_no}`}
        loading={loading}
        columns={columns}
        dataSource={report?.vouchers || []}
        pagination={{ pageSize: 25 }}
      />

      <BaseModal
        open={voucherModalOpen}
        onCancel={() => setVoucherModalOpen(false)}
        title={voucherDetail ? `Voucher ${voucherDetail.voucher_no} (${voucherDetail.voucher_type})` : "Voucher Details"}
        footer={null}
        width={640}
      >
        {voucherDetail && (
          <div>
            <p>
              <strong>Date:</strong> {String(voucherDetail.date || "").slice(0, 10)} | <strong>Narration:</strong>{" "}
              {voucherDetail.narration || "-"}
            </p>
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
          </div>
        )}
      </BaseModal>
    </div>
  );
};

export default PartyLedgerPanel;
