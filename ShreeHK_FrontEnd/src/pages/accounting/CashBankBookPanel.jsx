import React, { useEffect, useState } from "react";
import { Alert, Button, DatePicker, Select, Space, Table, Tag } from "antd";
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

const CashBankBookPanel = () => {
  const sessionCompanyId = useAuthStore((s) => s.companyId);
  const sessionYearId = useAuthStore((s) => s.yearId);
  const accCompanyId = useAccountingCompanyStore((s) => s.companyId);
  const accYearId = useAccountingCompanyStore((s) => s.yearId);
  const activeCompanyId = accCompanyId || sessionCompanyId;

  const [fyOptions, setFyOptions] = useState([]);
  const [selectedFyId, setSelectedFyId] = useState(accYearId || sessionYearId || undefined);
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
    return () => {
      cancelled = true;
    };
  }, [activeCompanyId, selectedFyId]);

  const buildParams = () => {
    const params = {};
    if (selectedLedgerId) params.ledger_id = selectedLedgerId;
    if (selectedFyId) params.fy_id = selectedFyId;
    if (dateRange?.[0]) params.from = dateRange[0].format("YYYY-MM-DD");
    if (dateRange?.[1]) params.to = dateRange[1].format("YYYY-MM-DD");
    return params;
  };

  const loadBook = async () => {
    setLoading(true);
    try {
      const res = await api.get(ENDPOINTS.accountingReport.cashBankBook, { params: buildParams() });
      const d = res?.data?.Data || null;
      setReport(d);
      if (!selectedLedgerId && d?.selected_ledger?.id) {
        setSelectedLedgerId(d.selected_ledger.id);
      }
    } catch (err) {
      toastError(err?.response?.data?.error || err?.message || "Failed to load Cash/Bank Book");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadBook();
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

  const dayColumns = [
    { title: "Date", dataIndex: "date", key: "date", width: 120, render: (v) => <strong>{v}</strong> },
    {
      title: "Opening",
      key: "opening",
      align: "right",
      render: (_, r) => `${fmt(r.opening_balance)} ${r.opening_side}`,
    },
    { title: "Receipts (Dr)", dataIndex: "receipts", key: "receipts", align: "right", render: (v) => fmt(v) },
    { title: "Payments (Cr)", dataIndex: "payments", key: "payments", align: "right", render: (v) => fmt(v) },
    {
      title: "Closing",
      key: "closing",
      align: "right",
      render: (_, r) => (
        <Tag color={r.closing_side === "Dr" ? "blue" : "green"}>
          {fmt(r.closing_balance)} {r.closing_side}
        </Tag>
      ),
    },
  ];

  const voucherColumns = [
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
    { title: "Type", dataIndex: "voucher_type", key: "voucher_type", width: 110 },
    { title: "Narration", dataIndex: "narration", key: "narration", ellipsis: true },
    { title: "Receipt (Dr)", dataIndex: "debit", key: "debit", width: 120, align: "right", render: (v) => fmt(v) },
    { title: "Payment (Cr)", dataIndex: "credit", key: "credit", width: 120, align: "right", render: (v) => fmt(v) },
    {
      title: "Running Balance",
      key: "running_balance",
      width: 140,
      align: "right",
      render: (_, r) => `${fmt(r.running_balance)} ${r.running_side}`,
    },
  ];

  const ledgerOptions = (report?.ledgers || []).map((l) => ({
    value: l.id,
    label: `${l.name} (${l.group_name})`,
  }));

  return (
    <div>
      <Space wrap style={{ marginBottom: 12 }}>
        <Select
          placeholder="Cash / Bank Ledger"
          style={{ width: 260 }}
          value={selectedLedgerId}
          onChange={setSelectedLedgerId}
          options={ledgerOptions}
        />
        <Select
          placeholder="Financial Year"
          style={{ width: 160 }}
          value={selectedFyId}
          onChange={setSelectedFyId}
          options={fyOptions}
          allowClear
        />
        <RangePicker value={dateRange} onChange={setDateRange} format="YYYY-MM-DD" />
        <Button icon={<ReloadOutlined />} type="primary" onClick={loadBook} loading={loading}>
          Load
        </Button>
        <Button
          icon={<FileExcelOutlined />}
          onClick={() => downloadBlob(ENDPOINTS.accountingReport.cashBankBookExcel, buildParams(), "Cash_Bank_Book.xlsx")}
        >
          Excel
        </Button>
        <Button
          icon={<FilePdfOutlined />}
          onClick={() => downloadBlob(ENDPOINTS.accountingReport.cashBankBookPdf, buildParams(), "Cash_Bank_Book.pdf")}
        >
          PDF
        </Button>
        <TallyPeriodToolbar dateRange={dateRange} onDateRangeChange={setDateRange} onApply={loadBook} />
      </Space>

      {report && (
        <Alert
          style={{ marginBottom: 12 }}
          type="info"
          showIcon
          message={
            <Space size="large" wrap>
              <span>
                <strong>Account:</strong> {report.selected_ledger?.name || "None"}
              </span>
              <span>
                <strong>Opening:</strong> {fmt(report.opening_balance)} {report.opening_side}
              </span>
              <span>
                <strong>Receipts:</strong> {fmt(report.total_receipts)}
              </span>
              <span>
                <strong>Payments:</strong> {fmt(report.total_payments)}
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
        rowKey="date"
        loading={loading}
        columns={dayColumns}
        dataSource={report?.days || []}
        expandable={{
          expandedRowRender: (day) => (
            <Table
              size="small"
              pagination={false}
              rowKey={(r) => `${r.voucher_id}-${r.voucher_no}`}
              columns={voucherColumns}
              dataSource={day.vouchers || []}
            />
          ),
        }}
        pagination={{ pageSize: 20 }}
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

export default CashBankBookPanel;
