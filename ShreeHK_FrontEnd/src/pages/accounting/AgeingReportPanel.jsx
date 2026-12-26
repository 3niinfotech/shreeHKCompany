import React, { useEffect, useState } from "react";
import { Alert, Button, DatePicker, InputNumber, Select, Space, Table, Tag } from "antd";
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

const AgeingReportPanel = () => {
  const sessionCompanyId = useAuthStore((s) => s.companyId);
  const sessionYearId = useAuthStore((s) => s.yearId);
  const accCompanyId = useAccountingCompanyStore((s) => s.companyId);
  const accYearId = useAccountingCompanyStore((s) => s.yearId);
  const activeCompanyId = accCompanyId || sessionCompanyId;

  const [fyOptions, setFyOptions] = useState([]);
  const [selectedFyId, setSelectedFyId] = useState(accYearId || sessionYearId || undefined);
  const [asOnDate, setAsOnDate] = useState(dayjs());
  const [creditDays, setCreditDays] = useState(0);
  const [loading, setLoading] = useState(false);
  const [report, setReport] = useState(null);

  const [drillParty, setDrillParty] = useState(null);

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
    credit_days: Number(creditDays || 0),
  });

  const loadAgeing = async () => {
    setLoading(true);
    try {
      const res = await api.get(ENDPOINTS.accountingReport.ageing, { params: buildParams() });
      setReport(res?.data?.Data || null);
    } catch (err) {
      toastError(err?.response?.data?.error || err?.message || "Failed to load Ageing Report");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadAgeing();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedFyId, activeCompanyId]);

  const columns = [
    {
      title: "Party",
      dataIndex: "ledger_name",
      key: "ledger_name",
      render: (val, row) => (
        <Button type="link" size="small" style={{ padding: 0 }} onClick={() => setDrillParty(row)}>
          {val}
        </Button>
      ),
    },
    {
      title: "Type",
      dataIndex: "type",
      key: "type",
      width: 100,
      render: (v) => <Tag color={v === "Receivable" ? "blue" : "purple"}>{v}</Tag>,
    },
    { title: "0-30 Days", dataIndex: "bucket_0_30", key: "b0", align: "right", render: (v) => fmt(v) },
    { title: "31-60 Days", dataIndex: "bucket_31_60", key: "b31", align: "right", render: (v) => fmt(v) },
    { title: "61-90 Days", dataIndex: "bucket_61_90", key: "b61", align: "right", render: (v) => fmt(v) },
    { title: "90+ Days", dataIndex: "bucket_90_plus", key: "b90", align: "right", render: (v) => fmt(v) },
    { title: "Bill Total", dataIndex: "total_bill_outstanding", key: "bt", align: "right", render: (v) => fmt(v) },
    {
      title: "On-Account Adv",
      key: "adv",
      align: "right",
      render: (_, r) => `${fmt(r.unallocated_advance)} ${r.unallocated_advance_side}`,
    },
    {
      title: "Ledger Bal",
      key: "lb",
      align: "right",
      render: (_, r) => `${fmt(r.ledger_balance)} ${r.ledger_balance_side}`,
    },
    {
      title: "Diff",
      dataIndex: "difference",
      key: "diff",
      align: "right",
      render: (v) => <Tag color={Number(v || 0) === 0 ? "green" : "red"}>{fmt(v)}</Tag>,
    },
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
        <DatePicker value={asOnDate} onChange={setAsOnDate} format="YYYY-MM-DD" placeholder="As On Date" />
        <InputNumber
          min={0}
          max={365}
          addonBefore="Credit Days"
          value={creditDays}
          onChange={(v) => setCreditDays(v || 0)}
          style={{ width: 170 }}
        />
        <Button icon={<ReloadOutlined />} type="primary" onClick={loadAgeing} loading={loading}>
          Load
        </Button>
        <TallyPeriodToolbar asOnDate={asOnDate} onAsOnDateChange={setAsOnDate} onApply={loadAgeing} />
        <Button
          icon={<FileExcelOutlined />}
          onClick={() => downloadBlob(ENDPOINTS.accountingReport.ageingExcel, buildParams(), "Ageing_Report.xlsx")}
        >
          Excel
        </Button>
        <Button
          icon={<FilePdfOutlined />}
          onClick={() => downloadBlob(ENDPOINTS.accountingReport.ageingPdf, buildParams(), "Ageing_Report.pdf")}
        >
          PDF
        </Button>
      </Space>

      {report?.totals && (
        <Alert
          style={{ marginBottom: 12 }}
          type={report.totals.is_reconciled ? "success" : "error"}
          showIcon
          message={
            <Space size="large" wrap>
              <span><strong>Receivable:</strong> {fmt(report.totals.total_receivable)}</span>
              <span><strong>Payable:</strong> {fmt(report.totals.total_payable)}</span>
              <span><strong>Unallocated Adv Net:</strong> {fmt(report.totals.unallocated_advance_net)}</span>
              <span><strong>Reconciliation Diff:</strong> {fmt(report.totals.difference)}</span>
            </Space>
          }
        />
      )}

      <Table
        size="small"
        rowKey="ledger_id"
        loading={loading}
        columns={columns}
        dataSource={report?.parties || []}
        pagination={{ pageSize: 25 }}
      />

      <BaseModal
        open={Boolean(drillParty)}
        onCancel={() => setDrillParty(null)}
        title={drillParty ? `Open Bills — ${drillParty.ledger_name}` : "Open Bills"}
        footer={null}
        width={720}
      >
        {drillParty && (
          <Table
            size="small"
            pagination={false}
            rowKey="voucher_id"
            dataSource={drillParty.bills || []}
            columns={[
              { title: "Bill No", dataIndex: "voucher_no", key: "voucher_no" },
              { title: "Type", dataIndex: "voucher_type", key: "voucher_type", width: 90 },
              { title: "Bill Date", dataIndex: "date", key: "date", width: 105 },
              { title: "Due Date", dataIndex: "due_date", key: "due_date", width: 105 },
              { title: "Age (Days)", dataIndex: "age_days", key: "age_days", width: 90, align: "right" },
              { title: "Bucket", dataIndex: "bucket", key: "bucket", width: 80, render: (v) => <Tag>{v}</Tag> },
              { title: "Bill Amt", dataIndex: "bill_amount", key: "bill_amount", align: "right", render: (v) => fmt(v) },
              { title: "Outstanding", dataIndex: "outstanding_amount", key: "outstanding_amount", align: "right", render: (v) => fmt(v) },
            ]}
          />
        )}
      </BaseModal>
    </div>
  );
};

export default AgeingReportPanel;
