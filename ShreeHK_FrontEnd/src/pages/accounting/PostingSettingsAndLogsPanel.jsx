import React, { useState } from "react";
import { Alert, Button, Input, Select, Space, Switch, Table, Tag } from "antd";
import { ReloadOutlined } from "@ant-design/icons";
import dayjs from "dayjs";
import { useFetchApi } from "../../api/ApiFunction";
import { api } from "../../api/client/axiosInstance";
import { ENDPOINTS } from "../../api/endpoints";
import useAuthUser from "../../hooks/useAuthUser";
import { toastError, toastSuccess } from "../../utils/toastNotify";

const STATUS_COLORS = {
  POSTED: "green",
  SKIPPED: "orange",
  FAILED: "red",
  WARNING: "gold",
};

const REASON_PRESETS = [
  { value: "missing cost", label: "Missing Cost" },
  { value: "original voucher not posted", label: "Return Without Original" },
  { value: "already posted", label: "Packet Already Sold/Posted" },
  { value: "period locked", label: "Period Locked" },
  { value: "multi-currency", label: "Multi-Currency (Skipped)" },
  { value: "duplicate invoice_no", label: "Duplicate Invoice" },
  { value: "outside FY", label: "Date Outside FY" },
  { value: "return amount exceeds", label: "Return Exceeds Original" },
  { value: "zero or missing", label: "Zero/Missing Amount" },
];

const PostingSettingsAndLogsPanel = () => {
  const authUser = useAuthUser();
  const isAdmin = Boolean(authUser?.isSuperAdmin);
  const [toggling, setToggling] = useState(false);
  const [statusFilter, setStatusFilter] = useState(undefined);
  const [reasonPreset, setReasonPreset] = useState(undefined);
  const [reasonFilter, setReasonFilter] = useState("");

  const { data: settingsRes, refetch: refetchSettings } = useFetchApi(
    "accPostingSettings",
    ENDPOINTS.accountingReport.postingSettings
  );
  const { data: logsRes, isLoading, refetch: refetchLogs } = useFetchApi(
    "accPostingLogs",
    ENDPOINTS.accountingReport.postingLogs
  );

  const enabled = Boolean(settingsRes?.Data?.accounting_posting_enabled);
  const cogsEnabled = Boolean(settingsRes?.Data?.accounting_cogs_enabled);
  const perpetualEnabled = Boolean(settingsRes?.Data?.accounting_perpetual_enabled);
  const rawLogs = logsRes?.Data || [];
  const logs = rawLogs.filter((r) => {
    if (statusFilter && r.status !== statusFilter) return false;
    const reasonText = String(r.reason || "").toLowerCase();
    if (reasonPreset && !reasonText.includes(reasonPreset.toLowerCase())) return false;
    if (reasonFilter && !reasonText.includes(reasonFilter.toLowerCase())) return false;
    return true;
  });

  const updateSettings = async (patch, successMsg) => {
    setToggling(true);
    try {
      await api.post(ENDPOINTS.accountingReport.postingSettings, {
        accounting_posting_enabled: enabled,
        accounting_cogs_enabled: cogsEnabled,
        accounting_perpetual_enabled: perpetualEnabled,
        ...patch,
      });
      toastSuccess(successMsg);
      refetchSettings();
    } catch (err) {
      toastError(err?.response?.data?.error || "Failed to update posting setting");
    } finally {
      setToggling(false);
    }
  };

  const handleToggle = (checked) => updateSettings({ accounting_posting_enabled: checked }, `Auto Stock-to-Accounting posting ${checked ? "enabled" : "disabled"}`);
  const handlePerpToggle = (checked) => updateSettings({ accounting_perpetual_enabled: checked }, `Perpetual Inventory ${checked ? "enabled" : "disabled"}`);
  const handleCogsToggle = (checked) => updateSettings({ accounting_cogs_enabled: checked }, `Auto COGS posting ${checked ? "enabled" : "disabled"}`);

  const columns = [
    { title: "ID", dataIndex: "id", key: "id", width: 70 },
    { title: "Source", key: "src", width: 150, render: (_, r) => `${r.source_table} #${r.source_id}` },
    { title: "Event", dataIndex: "event_type", key: "event_type", width: 140 },
    {
      title: "Status",
      dataIndex: "status",
      key: "status",
      width: 100,
      render: (v) => <Tag color={STATUS_COLORS[v] || "default"}>{v}</Tag>,
    },
    { title: "Voucher ID", dataIndex: "voucher_id", key: "voucher_id", width: 95, render: (v) => v || "-" },
    { title: "Reason / Note", dataIndex: "reason", key: "reason", render: (v) => v || "-" },
    {
      title: "Time",
      dataIndex: "created_at",
      key: "created_at",
      width: 150,
      render: (v) => (v ? dayjs(v).format("DD-MM-YYYY HH:mm") : "-"),
    },
  ];

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <div style={{ background: "#fff", padding: 14, borderRadius: 10, border: "1px solid #e5e7eb", display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 12 }}>
        <div>
          <div style={{ fontWeight: 600 }}>Auto Stock-to-Accounting Posting (Purchase &amp; Sale)</div>
          <div style={{ fontSize: 12.5, color: "#64748b" }}>
            When enabled, Inward Purchase &amp; Outward Sale automatically post double-entry vouchers.
          </div>
        </div>
        <Space wrap>
          <Switch
            checked={enabled}
            loading={toggling}
            disabled={!isAdmin}
            onChange={handleToggle}
            checkedChildren="Posting ON"
            unCheckedChildren="Posting OFF"
          />
          <Switch
            checked={perpetualEnabled}
            loading={toggling}
            disabled={!isAdmin || !enabled || cogsEnabled}
            onChange={handlePerpToggle}
            checkedChildren="Perpetual ON"
            unCheckedChildren="Perpetual OFF"
          />
          <Switch
            checked={cogsEnabled}
            loading={toggling}
            disabled={!isAdmin || !enabled || !perpetualEnabled}
            onChange={handleCogsToggle}
            checkedChildren="COGS ON"
            unCheckedChildren="COGS OFF"
          />
          {!isAdmin ? <Tag>Admin Only</Tag> : null}
        </Space>
        <div style={{ width: "100%" }}>
          <Alert
            type="warning"
            showIcon
            message="Turn ON only at the start of a period, after posting opening stock via the valuation journal."
          />
        </div>
      </div>

      <div style={{ background: "#fff", padding: 14, borderRadius: 10, border: "1px solid #e5e7eb" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 10, flexWrap: "wrap", gap: 8 }}>
          <span style={{ fontWeight: 600 }}>Stock Posting Log (FAILED / SKIPPED / POSTED)</span>
          <Space wrap>
            <Select
              allowClear
              placeholder="Status"
              style={{ width: 120 }}
              value={statusFilter}
              onChange={setStatusFilter}
              options={["POSTED", "SKIPPED", "FAILED", "WARNING"].map((s) => ({ value: s, label: s }))}
            />
            <Select
              allowClear
              showSearch
              placeholder="Reason preset"
              style={{ width: 200 }}
              value={reasonPreset}
              onChange={setReasonPreset}
              options={REASON_PRESETS}
            />
            <Input
              allowClear
              placeholder="Filter reason (e.g. missing cost)"
              style={{ width: 200 }}
              value={reasonFilter}
              onChange={(e) => setReasonFilter(e.target.value)}
            />
            <Button icon={<ReloadOutlined />} onClick={() => refetchLogs()} loading={isLoading}>
              Refresh
            </Button>
          </Space>
        </div>
        <Table size="small" rowKey="id" loading={isLoading} dataSource={logs} columns={columns} />
      </div>
    </div>
  );
};

export default PostingSettingsAndLogsPanel;
