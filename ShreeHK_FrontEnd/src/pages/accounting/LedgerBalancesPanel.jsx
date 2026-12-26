import React from "react";
import { Button, Space, Table, Tag } from "antd";
import { ReloadOutlined } from "@ant-design/icons";
import { useFetchApi } from "../../api/ApiFunction";
import { ENDPOINTS } from "../../api/endpoints";

const LedgerBalancesPanel = () => {
  const { data, isLoading, refetch } = useFetchApi("accLedgerBalances", ENDPOINTS.accountingLedger.balances);
  const rows = data?.Data || [];

  const columns = [
    { title: "Ledger", dataIndex: "ledger_name", key: "ledger_name" },
    {
      title: "Group",
      dataIndex: "group_name",
      key: "group_name",
      render: (v, r) => (
        <Space size={6}>
          <span>{v}</span>
          <Tag style={{ margin: 0 }}>{r.group_nature}</Tag>
        </Space>
      ),
    },
    {
      title: "Opening (Dr/Cr)",
      key: "opening",
      align: "right",
      render: (_, r) => {
        if (r.opening_debit > 0) return `${r.opening_debit.toFixed(2)} Dr`;
        if (r.opening_credit > 0) return `${r.opening_credit.toFixed(2)} Cr`;
        return "0.00";
      },
    },
    {
      title: "Period Debit",
      dataIndex: "period_debit",
      key: "period_debit",
      align: "right",
      render: (v) => Number(v || 0).toFixed(2),
    },
    {
      title: "Period Credit",
      dataIndex: "period_credit",
      key: "period_credit",
      align: "right",
      render: (v) => Number(v || 0).toFixed(2),
    },
    {
      title: "Closing Balance",
      key: "closing",
      align: "right",
      render: (_, r) => {
        if (r.closing_debit > 0) return <Tag color="green">{r.closing_debit.toFixed(2)} Dr</Tag>;
        if (r.closing_credit > 0) return <Tag color="volcano">{r.closing_credit.toFixed(2)} Cr</Tag>;
        return "0.00";
      },
    },
  ];

  return (
    <div style={{ background: "#fff", padding: 16, borderRadius: 10, border: "1px solid #e5e7eb" }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
        <span style={{ fontWeight: 600, fontSize: 15 }}>Computed Ledger Balances (Opening + Entries)</span>
        <Button icon={<ReloadOutlined />} onClick={() => refetch()} loading={isLoading}>
          Refresh
        </Button>
      </div>
      <Table size="small" rowKey="ledger_id" loading={isLoading} dataSource={rows} columns={columns} />
    </div>
  );
};

export default LedgerBalancesPanel;
