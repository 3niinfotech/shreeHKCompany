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

const VOUCHER_TYPES = [
  "Journal",
  "Receipt",
  "Payment",
  "Contra",
  "Credit Note",
  "Debit Note",
  "Purchase",
  "Sales",
].map((t) => ({ value: t, label: t }));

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

const DayBookPanel = () => {
  const sessionCompanyId = useAuthStore((s) => s.companyId);
  const sessionYearId = useAuthStore((s) => s.yearId);
  const accCompanyId = useAccountingCompanyStore((s) => s.companyId);
  const accYearId = useAccountingCompanyStore((s) => s.yearId);
  const activeCompanyId = accCompanyId || sessionCompanyId;

  const [fyOptions, setFyOptions] = useState([]);
  const [selectedFyId, setSelectedFyId] = useState(accYearId || sessionYearId || undefined);
  const [voucherType, setVoucherType] = useState(undefined);
  const [dateRange, setDateRange] = useState(null);
  const [loading, setLoading] = useState(false);
  const [report, setReport] = useState(null);

  const [voucherModalOpen, setVoucherModalOpen] = useState(false);
  const [selectedVoucher, setSelectedVoucher] = useState(null);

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
    if (selectedFyId) params.fy_id = selectedFyId;
    if (voucherType) params.voucher_type = voucherType;
    if (dateRange?.[0]) params.from = dateRange[0].format("YYYY-MM-DD");
    if (dateRange?.[1]) params.to = dateRange[1].format("YYYY-MM-DD");
    return params;
  };

  const loadDayBook = async () => {
    setLoading(true);
    try {
      const res = await api.get(ENDPOINTS.accountingReport.dayBook, { params: buildParams() });
      setReport(res?.data?.Data || null);
    } catch (err) {
      toastError(err?.response?.data?.error || err?.message || "Failed to load Day Book");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadDayBook();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedFyId, voucherType, activeCompanyId]);

  const dayColumns = [
    { title: "Date", dataIndex: "date", key: "date", width: 140, render: (v) => <strong>{v}</strong> },
    {
      title: "Vouchers",
      key: "count",
      width: 110,
      render: (_, r) => <Tag>{r.vouchers?.length || 0}</Tag>,
    },
    { title: "Total Debit", dataIndex: "total_debit", key: "total_debit", align: "right", render: (v) => fmt(v) },
    { title: "Total Credit", dataIndex: "total_credit", key: "total_credit", align: "right", render: (v) => fmt(v) },
  ];

  const voucherColumns = [
    {
      title: "Voucher No",
      dataIndex: "voucher_no",
      key: "voucher_no",
      width: 150,
      render: (val, row) => (
        <Button
          type="link"
          size="small"
          style={{ padding: 0 }}
          onClick={() => {
            setSelectedVoucher(row);
            setVoucherModalOpen(true);
          }}
        >
          {val}
        </Button>
      ),
    },
    { title: "Type", dataIndex: "voucher_type", key: "voucher_type", width: 120 },
    { title: "Narration", dataIndex: "narration", key: "narration", ellipsis: true },
    { title: "Status", dataIndex: "status", key: "status", width: 100 },
    { title: "Debit", dataIndex: "total_debit", key: "total_debit", width: 120, align: "right", render: (v) => fmt(v) },
    { title: "Credit", dataIndex: "total_credit", key: "total_credit", width: 120, align: "right", render: (v) => fmt(v) },
  ];

  return (
    <div>
      <Space wrap style={{ marginBottom: 12 }}>
        <Select
          placeholder="Financial Year"
          style={{ width: 160 }}
          value={selectedFyId}
          onChange={setSelectedFyId}
          options={fyOptions}
          allowClear
        />
        <Select
          placeholder="All Voucher Types"
          style={{ width: 180 }}
          value={voucherType}
          onChange={setVoucherType}
          options={VOUCHER_TYPES}
          allowClear
        />
        <RangePicker value={dateRange} onChange={setDateRange} format="YYYY-MM-DD" />
        <Button icon={<ReloadOutlined />} type="primary" onClick={loadDayBook} loading={loading}>
          Load
        </Button>
        <Button
          icon={<FileExcelOutlined />}
          onClick={() => downloadBlob(ENDPOINTS.accountingReport.dayBookExcel, buildParams(), "Day_Book.xlsx")}
        >
          Excel
        </Button>
        <Button
          icon={<FilePdfOutlined />}
          onClick={() => downloadBlob(ENDPOINTS.accountingReport.dayBookPdf, buildParams(), "Day_Book.pdf")}
        >
          PDF
        </Button>
        <TallyPeriodToolbar dateRange={dateRange} onDateRangeChange={setDateRange} onApply={loadDayBook} />
      </Space>

      {report?.totals && (
        <Alert
          style={{ marginBottom: 12 }}
          type={report.totals.is_balanced ? "success" : "error"}
          showIcon
          message={
            <Space size="large">
              <span>
                <strong>Grand Total Dr:</strong> {fmt(report.totals.total_debit)}
              </span>
              <span>
                <strong>Grand Total Cr:</strong> {fmt(report.totals.total_credit)}
              </span>
              <span>
                <strong>Difference:</strong> {fmt(report.totals.difference)}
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
              rowKey="voucher_id"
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
        title={selectedVoucher ? `Voucher ${selectedVoucher.voucher_no} (${selectedVoucher.voucher_type})` : "Voucher"}
        footer={null}
        width={640}
      >
        {selectedVoucher && (
          <Table
            size="small"
            pagination={false}
            rowKey="entry_id"
            dataSource={selectedVoucher.lines || []}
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

export default DayBookPanel;
