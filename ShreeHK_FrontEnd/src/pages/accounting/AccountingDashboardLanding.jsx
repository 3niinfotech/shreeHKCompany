import React, { useEffect, useState } from "react";
import { Alert, Button, Card, Col, Row, Skeleton, Statistic, Table, Tag } from "antd";
import { ReloadOutlined } from "@ant-design/icons";
import { api } from "../../api/client/axiosInstance";
import { ENDPOINTS } from "../../api/endpoints";
import { toastError } from "../../utils/toastNotify";

const fmt = (v) => Number(v || 0).toFixed(2);

const AccountingDashboardLanding = ({ onNavigate }) => {
  const [loading, setLoading] = useState(false);
  const [data, setData] = useState(null);

  const load = async () => {
    setLoading(true);
    try {
      const res = await api.get(ENDPOINTS.accountingReport.accountingDashboard);
      setData(res?.data?.Data || null);
    } catch (err) {
      toastError(err?.response?.data?.error || "Failed to load Accounting Dashboard");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    queueMicrotask(() => {
      load();
    });
  }, []);

  if (loading && !data) return <Skeleton active paragraph={{ rows: 6 }} />;

  const kpis = [
    { title: "Cash Balance", value: fmt(data?.cash_balance), color: "#0f766e", target: "cash_bank" },
    { title: "Bank Balance", value: fmt(data?.bank_balance), color: "#0369a1", target: "cash_bank" },
    { title: "Receivable", value: fmt(data?.receivable), color: "#15803d", target: "ageing" },
    { title: "Payable", value: fmt(data?.payable), color: "#b91c1c", target: "ageing" },
    { title: "Stock Value", value: fmt(data?.stock_value), color: "#7c2d12", target: "stock_val" },
    { title: "Month Sales / Purchase", value: `${fmt(data?.month_sales)} / ${fmt(data?.month_purchase)}`, color: "#4338ca", target: "sales_pur_out" },
  ];

  return (
    <div>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
        <Alert
          type="info"
          showIcon
          message="Gateway of Accounting — Press F4 Contra, F5 Payment, F6 Receipt, F7 Journal, F8 Sales, F9 Purchase"
          style={{ flex: 1, marginRight: 12 }}
        />
        <Button icon={<ReloadOutlined />} onClick={load} loading={loading}>Refresh</Button>
      </div>

      <Row gutter={[12, 12]} style={{ marginBottom: 16 }}>
        {kpis.map((k) => (
          <Col xs={24} sm={12} md={8} key={k.title}>
            <Card
              size="small"
              hoverable
              onClick={() => onNavigate?.(k.target)}
              style={{ borderTop: `3px solid ${k.color}` }}
            >
              <Statistic title={k.title} value={k.value} valueStyle={{ fontSize: 18, color: k.color }} />
            </Card>
          </Col>
        ))}
      </Row>

      <Row gutter={[12, 12]}>
        <Col xs={24} md={14}>
          <Card size="small" title="Top Parties">
            <Table
              size="small"
              pagination={false}
              rowKey={(r, i) => r.ledger_id || i}
              dataSource={data?.top_parties || []}
              locale={{ emptyText: "No party activity yet" }}
              columns={[
                { title: "Party", dataIndex: "name" },
                { title: "Turnover", dataIndex: "turnover", align: "right", render: (v) => fmt(v) },
              ]}
            />
          </Card>
        </Col>
        <Col xs={24} md={10}>
          <Card size="small" title="Pending Items">
            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              <div>Unreconciled Bank Items: <Tag color="orange">{data?.unreconciled_bank_count ?? 0}</Tag></div>
              <div>Pending Cheques / PDC: <Tag color="blue">{data?.pending_cheque_count ?? 0}</Tag></div>
              <div>Zero-Cost Stock Packets: <Tag color="red">{data?.zero_cost_packets ?? 0}</Tag></div>
            </div>
          </Card>
        </Col>
      </Row>
    </div>
  );
};

export default AccountingDashboardLanding;
