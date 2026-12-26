import React, { useEffect, useState } from "react";
import { Alert, Button, DatePicker, Input, Select, Space, Table, Tabs, Tag } from "antd";
import { ReloadOutlined, FileExcelOutlined, FilePdfOutlined } from "@ant-design/icons";
import { api } from "../../api/client/axiosInstance";
import { ENDPOINTS } from "../../api/endpoints";
import { fetchCompanyYears } from "../../api/services/portalService";
import { BaseModal } from "../../components/common/modals";
import useAuthStore from "../../store/Auth.Store";
import useAccountingCompanyStore from "../../store/accountingCompany.store";
import { toastError } from "../../utils/toastNotify";
import KarigarJobWorkPanel from "./KarigarJobWorkPanel";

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

const DiamondReportsPanel = ({ initialTab = "broker" } = {}) => {
  const sessionCompanyId = useAuthStore((s) => s.companyId);
  const sessionYearId = useAuthStore((s) => s.yearId);
  const accCompanyId = useAccountingCompanyStore((s) => s.companyId);
  const accYearId = useAccountingCompanyStore((s) => s.yearId);
  const activeCompanyId = accCompanyId || sessionCompanyId;

  const [subTab, setSubTab] = useState(initialTab);

  useEffect(() => {
    if (initialTab) setSubTab(initialTab);
  }, [initialTab]);
  const [fyOptions, setFyOptions] = useState([]);
  const [selectedFyId, setSelectedFyId] = useState(accYearId || sessionYearId || undefined);
  const [dateRange, setDateRange] = useState(null);
  const [packetRef, setPacketRef] = useState("");
  const [partyFilter, setPartyFilter] = useState(undefined);
  const [partyOptions, setPartyOptions] = useState([]);
  const [loading, setLoading] = useState(false);
  const [data, setData] = useState(null);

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

  useEffect(() => {
    api
      .get(ENDPOINTS.accountingLedger.list)
      .then((res) => {
        const list = res?.data?.Data || [];
        setPartyOptions(
          list
            .filter((p) => p.party_id)
            .map((p) => ({ value: p.party_id, label: p.name }))
        );
      })
      .catch(() => {});
  }, [activeCompanyId]);

  const buildParams = () => {
    const p = {};
    if (selectedFyId) p.fy_id = selectedFyId;
    if (dateRange?.[0]) p.from = dateRange[0].format("YYYY-MM-DD");
    if (dateRange?.[1]) p.to = dateRange[1].format("YYYY-MM-DD");
    if (subTab === "cert" && packetRef.trim()) p.packet_ref = packetRef.trim();
    if (subTab === "lab_natural" && partyFilter) p.party_id = partyFilter;
    return p;
  };

  const loadData = async () => {
    setLoading(true);
    try {
      const url =
        subTab === "broker"
          ? ENDPOINTS.accountingReport.brokerPayable
          : subTab === "cert"
            ? ENDPOINTS.accountingReport.certificateCost
            : ENDPOINTS.accountingReport.labVsNatural;
      const res = await api.get(url, { params: buildParams() });
      setData(res?.data?.Data || null);
    } catch (err) {
      toastError(err?.response?.data?.error || "Failed to load Diamond report");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [subTab, selectedFyId, activeCompanyId]);

  const openVoucherDrill = async (voucherId) => {
    if (!voucherId) return;
    setVoucherModalOpen(true);
    setVoucherDetail(null);
    try {
      const res = await api.get(`${ENDPOINTS.accountingVoucher.list}/${voucherId}`);
      setVoucherDetail(res?.data?.Data || null);
    } catch (err) {
      toastError(err?.response?.data?.error || "Failed to load voucher");
    }
  };

  return (
    <div>
      <Tabs
        activeKey={subTab}
        onChange={(k) => {
          setData(null);
          setSubTab(k);
        }}
        items={[
          { key: "broker", label: "Broker Payable (5.1)" },
          { key: "cert", label: "Certificate Cost per Packet (5.7)" },
          { key: "lab_natural", label: "Lab-Grown vs Natural (5.5)" },
          { key: "karigar", label: "Karigar / Job Work (11.2)" },
        ]}
      />

      <Space wrap style={{ marginBottom: 12 }}>
        <Select placeholder="FY" style={{ width: 150 }} value={selectedFyId} onChange={setSelectedFyId} options={fyOptions} allowClear />
        <RangePicker value={dateRange} onChange={setDateRange} format="YYYY-MM-DD" />
        {subTab === "cert" && (
          <Input placeholder="Filter Packet Ref" value={packetRef} onChange={(e) => setPacketRef(e.target.value)} style={{ width: 180 }} />
        )}
        {subTab === "lab_natural" && (
          <Select allowClear showSearch placeholder="Filter Party" style={{ width: 200 }} value={partyFilter} onChange={setPartyFilter} options={partyOptions} optionFilterProp="label" />
        )}
        <Button icon={<ReloadOutlined />} type="primary" onClick={loadData} loading={loading}>Load</Button>
        <Button
          icon={<FileExcelOutlined />}
          onClick={() =>
            downloadBlob(
              subTab === "broker"
                ? ENDPOINTS.accountingReport.brokerPayableExcel
                : subTab === "cert"
                  ? ENDPOINTS.accountingReport.certificateCostExcel
                  : ENDPOINTS.accountingReport.labVsNaturalExcel,
              buildParams(),
              subTab === "broker" ? "Broker_Payable.xlsx" : subTab === "cert" ? "Certificate_Cost.xlsx" : "Lab_vs_Natural.xlsx"
            )
          }
        >
          Excel
        </Button>
        <Button
          icon={<FilePdfOutlined />}
          onClick={() =>
            downloadBlob(
              subTab === "broker"
                ? ENDPOINTS.accountingReport.brokerPayablePdf
                : subTab === "cert"
                  ? ENDPOINTS.accountingReport.certificateCostPdf
                  : ENDPOINTS.accountingReport.labVsNaturalPdf,
              buildParams(),
              subTab === "broker" ? "Broker_Payable.pdf" : subTab === "cert" ? "Certificate_Cost.pdf" : "Lab_vs_Natural.pdf"
            )
          }
        >
          PDF
        </Button>
      </Space>

      {subTab === "broker" && (
        <>
          {data?.totals && (
            <Alert
              style={{ marginBottom: 12 }}
              type="info"
              message={
                <Space size="large">
                  <span><strong>Total Booked:</strong> {fmt(data.totals.total_booked)}</span>
                  <span><strong>Total Paid:</strong> {fmt(data.totals.total_paid)}</span>
                  <span><strong>Total Payable:</strong> {fmt(data.totals.total_payable)}</span>
                </Space>
              }
            />
          )}
          <Table
            size="small"
            rowKey="ledger_id"
            loading={loading}
            dataSource={data?.brokers || []}
            columns={[
              { title: "Broker", dataIndex: "ledger_name", key: "ledger_name" },
              { title: "Brokerage Booked", dataIndex: "brokerage_booked", key: "booked", align: "right", render: (v) => fmt(v) },
              { title: "Paid", dataIndex: "paid_amount", key: "paid", align: "right", render: (v) => fmt(v) },
              {
                title: "Closing Payable",
                key: "closing",
                align: "right",
                render: (_, r) => <Tag color="blue">{fmt(r.closing_payable)} {r.closing_side}</Tag>,
              },
            ]}
          />
        </>
      )}

      {subTab === "cert" && (
        <>
          {data?.totals && (
            <Alert
              style={{ marginBottom: 12 }}
              type="info"
              message={
                <Space size="large">
                  <span><strong>Packets:</strong> {data.totals.total_packets}</span>
                  <span><strong>Total Certificate Cost:</strong> {fmt(data.totals.total_cost)}</span>
                </Space>
              }
            />
          )}
          <Table
            size="small"
            rowKey="packet_ref"
            loading={loading}
            dataSource={data?.packets || []}
            columns={[
              { title: "Packet Ref", dataIndex: "packet_ref", key: "packet_ref" },
              { title: "Cert No", dataIndex: "cert_no", key: "cert_no", render: (v) => v || "-" },
              { title: "Entries", dataIndex: "entry_count", key: "entry_count", align: "right" },
              { title: "Total Cost", dataIndex: "total_cost", key: "total_cost", align: "right", render: (v) => fmt(v) },
              {
                title: "Last Voucher",
                dataIndex: "last_voucher_no",
                key: "last_voucher_no",
                render: (val, r) => (
                  <Button type="link" size="small" style={{ padding: 0 }} onClick={() => openVoucherDrill(r.last_voucher_id)}>
                    {val}
                  </Button>
                ),
              },
            ]}
          />
        </>
      )}

      {subTab === "lab_natural" && (
        <>
          {data?.totals && (
            <Alert
              style={{ marginBottom: 12 }}
              type="info"
              message={
                <Space size="large" wrap>
                  <span><strong>Total Sales:</strong> {fmt(data.totals.total_sales)} ({Number(data.totals.total_sales_carat || 0).toFixed(3)} ct)</span>
                  <span><strong>Total Purchases:</strong> {fmt(data.totals.total_purchases)} ({Number(data.totals.total_purchase_carat || 0).toFixed(3)} ct)</span>
                  <span><strong>Total Stock Value:</strong> {fmt(data.totals.total_stock_value)} ({Number(data.totals.total_stock_carat || 0).toFixed(3)} ct)</span>
                </Space>
              }
            />
          )}
          <Table
            size="small"
            rowKey="stone_type"
            loading={loading}
            pagination={false}
            dataSource={data?.rows || []}
            columns={[
              { title: "Growth Type", dataIndex: "label", key: "label", render: (v) => <Tag color={v === "Natural" ? "blue" : v === "Lab-grown" ? "green" : "default"}>{v}</Tag> },
              { title: "Sales Ct", dataIndex: "sales_carat", key: "sales_carat", align: "right", render: (v) => Number(v || 0).toFixed(3) },
              { title: "Sales Amount", dataIndex: "sales_amount", key: "sales_amount", align: "right", render: (v) => fmt(v) },
              { title: "Purchase Ct", dataIndex: "purchase_carat", key: "purchase_carat", align: "right", render: (v) => Number(v || 0).toFixed(3) },
              { title: "Purchase Amount", dataIndex: "purchase_amount", key: "purchase_amount", align: "right", render: (v) => fmt(v) },
              { title: "Stock Packets", dataIndex: "stock_packets", key: "stock_packets", align: "right" },
              { title: "Stock Ct", dataIndex: "stock_carat", key: "stock_carat", align: "right", render: (v) => Number(v || 0).toFixed(3) },
              { title: "Stock Value", dataIndex: "stock_value", key: "stock_value", align: "right", render: (v) => fmt(v) },
            ]}
          />
        </>
      )}

      {subTab === "karigar" && <KarigarJobWorkPanel fyId={selectedFyId} />}

      <BaseModal
        open={voucherModalOpen}
        onCancel={() => setVoucherModalOpen(false)}
        title={voucherDetail ? `Voucher ${voucherDetail.voucher_no} (${voucherDetail.voucher_type})` : "Voucher Details"}
        footer={null}
        width={640}
      >
        {voucherDetail && (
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
        )}
      </BaseModal>
    </div>
  );
};

export default DiamondReportsPanel;
