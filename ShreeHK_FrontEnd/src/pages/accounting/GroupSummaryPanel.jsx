import React, { useEffect, useMemo, useState } from "react";
import { Breadcrumb, Button, DatePicker, Select, Space, Table, Tag } from "antd";
import { ArrowLeftOutlined, ReloadOutlined } from "@ant-design/icons";
import dayjs from "dayjs";
import { api } from "../../api/client/axiosInstance";
import { ENDPOINTS } from "../../api/endpoints";
import { fetchCompanyYears } from "../../api/services/portalService";
import { BaseModal } from "../../components/common/modals";
import useAuthStore from "../../store/Auth.Store";
import useAccountingCompanyStore from "../../store/accountingCompany.store";
import { toastError } from "../../utils/toastNotify";
import useTallyReportShortcuts, { collectTreeKeys } from "./useTallyReportShortcuts";

const { RangePicker } = DatePicker;
const fmt = (v) => Number(v || 0).toFixed(2);

function findNodeByKey(nodes = [], key) {
  for (const n of nodes) {
    if (n.key === key) return n;
    if (Array.isArray(n.children)) {
      const hit = findNodeByKey(n.children, key);
      if (hit) return hit;
    }
  }
  return null;
}

function collectGroups(nodes = [], out = []) {
  for (const n of nodes) {
    if (n.row_type === "group" || n.row_type === "nature") {
      out.push({ value: n.key, label: n.name });
    }
    if (Array.isArray(n.children)) collectGroups(n.children, out);
  }
  return out;
}

const GroupSummaryPanel = () => {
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
  const [navStack, setNavStack] = useState([]); // stack of group keys drilled into

  const [drillOpen, setDrillOpen] = useState(false);
  const [drillLoading, setDrillLoading] = useState(false);
  const [drillData, setDrillData] = useState(null);

  const { detailed, toggleDetailed, periodModalOpen, setPeriodModalOpen } = useTallyReportShortcuts({ defaultDetailed: false });
  const [expandedRowKeys, setExpandedRowKeys] = useState([]);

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

  const loadData = async () => {
    setLoading(true);
    try {
      const params = {};
      if (selectedFyId) params.fy_id = selectedFyId;
      if (dateRange?.[0]) params.from = dateRange[0].format("YYYY-MM-DD");
      if (dateRange?.[1]) params.to = dateRange[1].format("YYYY-MM-DD");
      const res = await api.get(ENDPOINTS.accountingReport.trialBalance, { params });
      setTreeData(res?.data?.Data?.tree || []);
    } catch (err) {
      toastError(err?.response?.data?.error || err?.message || "Failed to load Group Summary");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedFyId, activeCompanyId]);

  const currentKey = navStack.length ? navStack[navStack.length - 1] : null;
  const currentGroup = useMemo(() => (currentKey ? findNodeByKey(treeData, currentKey) : null), [treeData, currentKey]);
  const displayedRows = useMemo(() => (currentGroup ? currentGroup.children || [] : treeData), [currentGroup, treeData]);
  const groupSelectOptions = useMemo(() => collectGroups(treeData), [treeData]);

  useEffect(() => {
    setExpandedRowKeys(detailed ? collectTreeKeys(displayedRows) : []);
  }, [detailed, displayedRows]);

  const openLedgerDrilldown = async (row) => {
    if (row?.row_type !== "ledger") return;
    setDrillOpen(true);
    setDrillLoading(true);
    try {
      const params = {};
      if (selectedFyId) params.fy_id = selectedFyId;
      if (dateRange?.[0]) params.from = dateRange[0].format("YYYY-MM-DD");
      if (dateRange?.[1]) params.to = dateRange[1].format("YYYY-MM-DD");
      const res = await api.get(ENDPOINTS.accountingReport.ledgerVouchers(row.ledger_id), { params });
      setDrillData(res?.data?.Data || null);
    } catch (err) {
      toastError(err?.response?.data?.error || "Failed to load ledger vouchers");
    } finally {
      setDrillLoading(false);
    }
  };

  const columns = [
    {
      title: "Particulars (Group / Ledger)",
      dataIndex: "name",
      key: "name",
      render: (val, r) =>
        r.row_type === "ledger" ? (
          <Button type="link" size="small" style={{ padding: 0 }} onClick={() => openLedgerDrilldown(r)}>
            {val}
          </Button>
        ) : (
          <Button
            type="link"
            size="small"
            style={{ padding: 0, fontWeight: 600, color: "#0f766e" }}
            onClick={() => setNavStack((s) => [...s, r.key])}
          >
            {val}
          </Button>
        ),
    },
    {
      title: "Type",
      dataIndex: "row_type",
      key: "row_type",
      width: 90,
      render: (v) => <Tag>{v}</Tag>,
    },
    { title: "Opening Dr", dataIndex: "opening_debit", key: "opDr", align: "right", width: 115, render: fmt },
    { title: "Opening Cr", dataIndex: "opening_credit", key: "opCr", align: "right", width: 115, render: fmt },
    { title: "Period Dr", dataIndex: "period_debit", key: "pDr", align: "right", width: 115, render: fmt },
    { title: "Period Cr", dataIndex: "period_credit", key: "pCr", align: "right", width: 115, render: fmt },
    { title: "Closing Dr", dataIndex: "closing_debit", key: "clDr", align: "right", width: 115, render: fmt },
    { title: "Closing Cr", dataIndex: "closing_credit", key: "clCr", align: "right", width: 115, render: fmt },
  ];

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <div style={{ background: "#fff", padding: 14, borderRadius: 10, border: "1px solid #e5e7eb" }}>
        <Space wrap style={{ width: "100%", justifyContent: "space-between", marginBottom: 10 }}>
          <Space wrap>
            <Select style={{ width: 160 }} placeholder="Financial Year" value={selectedFyId} options={fyOptions} onChange={setSelectedFyId} />
            <Select
              allowClear
              showSearch
              optionFilterProp="label"
              style={{ width: 220 }}
              placeholder="Jump to Group"
              value={currentKey || undefined}
              options={groupSelectOptions}
              onChange={(v) => setNavStack(v ? [v] : [])}
            />
            <RangePicker value={dateRange} onChange={setDateRange} format="DD-MM-YYYY" />
            <Button type="primary" icon={<ReloadOutlined />} loading={loading} onClick={loadData}>Load</Button>
          </Space>
          <Space wrap>
            <Button size="small" onClick={() => setPeriodModalOpen(true)}>F2: Period</Button>
            <Button size="small" onClick={toggleDetailed}>Alt+F1: {detailed ? "Condensed" : "Detailed"}</Button>
            {navStack.length > 0 && (
              <Button size="small" icon={<ArrowLeftOutlined />} onClick={() => setNavStack((s) => s.slice(0, -1))}>
                Up Level
              </Button>
            )}
          </Space>
        </Space>

        <Breadcrumb
          style={{ marginBottom: 10 }}
          items={[
            { title: <Button type="link" size="small" style={{ padding: 0 }} onClick={() => setNavStack([])}>All Groups</Button> },
            ...navStack.map((k, idx) => {
              const node = findNodeByKey(treeData, k);
              return {
                title: (
                  <Button type="link" size="small" style={{ padding: 0 }} onClick={() => setNavStack((s) => s.slice(0, idx + 1))}>
                    {node?.name || k}
                  </Button>
                ),
              };
            }),
          ]}
        />

        <Table
          size="small"
          rowKey="key"
          loading={loading}
          dataSource={displayedRows}
          columns={columns}
          pagination={false}
          expandable={{ expandedRowKeys, onExpandedRowsChange: setExpandedRowKeys }}
        />
      </div>

      <BaseModal
        title="Change Period (F2)"
        isOpen={periodModalOpen}
        onClose={() => setPeriodModalOpen(false)}
        onSave={() => {
          setPeriodModalOpen(false);
          loadData();
        }}
        saveBtnText="Apply"
        content={<RangePicker value={dateRange} onChange={setDateRange} format="DD-MM-YYYY" style={{ width: "100%" }} />}
      />

      <BaseModal
        title={drillData?.ledger ? `Ledger Vouchers — ${drillData.ledger.name}` : "Ledger Vouchers"}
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
              { title: "Voucher No", dataIndex: "voucher_no", key: "vno", width: 135 },
              { title: "Type", dataIndex: "voucher_type", key: "type", width: 100 },
              { title: "Narration", dataIndex: "narration", key: "nar" },
              { title: "Debit", dataIndex: "debit", key: "dr", align: "right", width: 100, render: fmt },
              { title: "Credit", dataIndex: "credit", key: "cr", align: "right", width: 100, render: fmt },
            ]}
          />
        }
      />
    </div>
  );
};

export default GroupSummaryPanel;
