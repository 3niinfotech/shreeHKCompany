import React, { useEffect, useState } from "react";
import { Alert, Button, Card, Col, Input, InputNumber, Row, Select, Space, Statistic, Table, Tabs, Tag } from "antd";
import { FileExcelOutlined, FilePdfOutlined, ReloadOutlined } from "@ant-design/icons";
import { api } from "../../api/client/axiosInstance";
import { ENDPOINTS } from "../../api/endpoints";
import { toastError, toastSuccess } from "../../utils/toastNotify";

const fmt = (v) => Number(v || 0).toFixed(2);

const downloadBlob = async (url, filename) => {
  try {
    const res = await api.get(url, { responseType: "blob" });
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

const PhaseJ3R1Panel = () => {
  const [loading, setLoading] = useState(false);
  const [dash, setDash] = useState(null);
  const [stoneProfit, setStoneProfit] = useState(null);
  const [pktAlloc, setPktAlloc] = useState(null);
  const [costCentres, setCostCentres] = useState([]);
  const [ccName, setCcName] = useState("");
  const [ccCode, setCcCode] = useState("");
  const [orders, setOrders] = useState([]);
  const [ledgers, setLedgers] = useState([]);
  const [ordType, setOrdType] = useState("SALES_ORDER");
  const [ordNo, setOrdNo] = useState("");
  const [ordParty, setOrdParty] = useState(undefined);
  const [ordDate, setOrdDate] = useState(new Date().toISOString().slice(0, 10));
  const [ordItems, setOrdItems] = useState("");
  const [ordAmt, setOrdAmt] = useState(0);

  const loadAll = async () => {
    setLoading(true);
    try {
      const [dRes, sRes, pRes, cRes, oRes, lRes] = await Promise.all([
        api.get(ENDPOINTS.accountingReport.accountingDashboard),
        api.get(ENDPOINTS.accountingReport.stoneProfit),
        api.get(ENDPOINTS.accountingReport.packetCostAllocation),
        api.get(ENDPOINTS.accountingReport.costCentres),
        api.get(ENDPOINTS.accountingReport.orders),
        api.get(ENDPOINTS.accountingLedger.list),
      ]);
      setDash(dRes?.data?.Data || null);
      setStoneProfit(sRes?.data?.Data || null);
      setPktAlloc(pRes?.data?.Data || null);
      setCostCentres(cRes?.data?.Data || []);
      setOrders(oRes?.data?.Data || []);
      setLedgers(lRes?.data?.Data || []);
    } catch (err) {
      toastError(err?.response?.data?.error || "Failed to load dashboard/reports");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadAll();
  }, []);

  const handleSaveCC = async () => {
    try {
      await api.post(ENDPOINTS.accountingReport.costCentres, { name: ccName, code: ccCode });
      toastSuccess("Cost centre saved");
      setCcName("");
      setCcCode("");
      loadAll();
    } catch (err) {
      toastError(err?.response?.data?.error || "Save failed");
    }
  };

  const handleSaveOrder = async () => {
    try {
      await api.post(ENDPOINTS.accountingReport.orders, {
        order_type: ordType,
        order_no: ordNo,
        party_ledger_id: ordParty,
        order_date: ordDate,
        items_text: ordItems,
        amount: ordAmt,
      });
      toastSuccess("Order saved");
      setOrdNo("");
      setOrdItems("");
      setOrdAmt(0);
      loadAll();
    } catch (err) {
      toastError(err?.response?.data?.error || "Save failed");
    }
  };

  return (
    <Tabs
      defaultActiveKey="dashboard"
      items={[
        {
          key: "dashboard",
          label: "Dashboard (11.7)",
          children: (
            <Space direction="vertical" size="middle" style={{ width: "100%" }}>
              <Button icon={<ReloadOutlined />} onClick={loadAll} loading={loading}>Refresh Dashboard</Button>
              {dash && (
                <>
                  <Row gutter={[12, 12]}>
                    <Col span={6}><Card size="small"><Statistic title="Cash" value={fmt(dash.cash_balance)} /></Card></Col>
                    <Col span={6}><Card size="small"><Statistic title="Bank" value={fmt(dash.bank_balance)} /></Card></Col>
                    <Col span={6}><Card size="small"><Statistic title="Receivable" value={fmt(dash.receivable)} /></Card></Col>
                    <Col span={6}><Card size="small"><Statistic title="Payable" value={fmt(dash.payable)} /></Card></Col>
                    <Col span={6}><Card size="small"><Statistic title="Stock Value" value={fmt(dash.stock_value)} /></Card></Col>
                    <Col span={6}><Card size="small"><Statistic title="Month Sales" value={fmt(dash.month_sales)} /></Card></Col>
                    <Col span={6}><Card size="small"><Statistic title="Month Purchase" value={fmt(dash.month_purchase)} /></Card></Col>
                    <Col span={6}><Card size="small"><Statistic title="Unrecon Bank / Pending PDC" value={`${dash.unreconciled_bank_items} / ${dash.pending_cheques_count}`} /></Card></Col>
                  </Row>
                  <Card size="small" title="Top 5 Parties (Receivable)">
                    <Table
                      size="small"
                      rowKey="ledger_id"
                      pagination={false}
                      dataSource={dash.top_parties || []}
                      columns={[
                        { title: "Party", dataIndex: "name" },
                        { title: "Balance", dataIndex: "balance", align: "right", render: (v) => fmt(v) },
                      ]}
                    />
                  </Card>
                </>
              )}
            </Space>
          ),
        },
        {
          key: "stone-profit",
          label: "Stone Cost & Profit (5.2)",
          children: (
            <Space direction="vertical" size="middle" style={{ width: "100%" }}>
              <Space>
                <Button icon={<ReloadOutlined />} onClick={loadAll}>Refresh</Button>
                <Button icon={<FileExcelOutlined />} onClick={() => downloadBlob(ENDPOINTS.accountingReport.stoneProfitExcel, "Stone_Wise_Profit.xlsx")}>Excel</Button>
                <Button icon={<FilePdfOutlined />} onClick={() => downloadBlob(ENDPOINTS.accountingReport.stoneProfitPdf, "Stone_Wise_Profit.pdf")}>PDF</Button>
              </Space>
              {stoneProfit?.totals && (
                <Alert
                  type="info"
                  message={`Total Sale: ${fmt(stoneProfit.totals.total_sale)} | Total Cost: ${fmt(stoneProfit.totals.total_cost)} | Total Profit: ${fmt(stoneProfit.totals.total_profit)} | Missing Cost Stones: ${stoneProfit.totals.missing_cost_count}`}
                />
              )}
              <Table
                size="small"
                rowKey="item_id"
                dataSource={stoneProfit?.items || []}
                columns={[
                  { title: "Date", dataIndex: "sale_date", width: 105 },
                  { title: "Invoice", dataIndex: "invoiceno", width: 110 },
                  { title: "Party", dataIndex: "party_name" },
                  { title: "SKU", dataIndex: "sku", width: 110 },
                  { title: "Carat", dataIndex: "carat", align: "right", width: 90 },
                  { title: "Sale", dataIndex: "sale_amount", align: "right", width: 105, render: (v) => fmt(v) },
                  { title: "Cost", dataIndex: "cost_amount", align: "right", width: 105, render: (v, r) => r.missing_cost ? <Tag color="orange">MISSING</Tag> : fmt(v) },
                  { title: "Profit", dataIndex: "profit", align: "right", width: 105, render: (v, r) => r.missing_cost ? "-" : fmt(v) },
                  { title: "Margin %", dataIndex: "margin_pct", align: "right", width: 90, render: (v, r) => r.missing_cost ? "-" : `${Number(v || 0).toFixed(2)}%` },
                ]}
              />
            </Space>
          ),
        },
        {
          key: "merge-split",
          label: "Merge/Split Cost (5.6)",
          children: (
            <Table
              size="small"
              rowKey="parent_id"
              dataSource={pktAlloc?.parents || []}
              columns={[
                { title: "Parent SKU", dataIndex: "parent_sku" },
                { title: "Parent Ct", dataIndex: "parent_carat", align: "right" },
                { title: "Parent Cost", dataIndex: "parent_total_cost", align: "right", render: (v) => fmt(v) },
                { title: "Children Cost", dataIndex: "children_total_cost", align: "right", render: (v) => fmt(v) },
                { title: "Difference", dataIndex: "difference", align: "right", render: (v) => <Tag color={Number(v) === 0 ? "green" : "red"}>{fmt(v)}</Tag> },
              ]}
            />
          ),
        },
        {
          key: "cost-centres",
          label: "Cost Centres (11.1)",
          children: (
            <Space direction="vertical" size="middle" style={{ width: "100%" }}>
              <Space wrap>
                <Input placeholder="Cost Centre Name" value={ccName} onChange={(e) => setCcName(e.target.value)} style={{ width: 200 }} />
                <Input placeholder="Code" value={ccCode} onChange={(e) => setCcCode(e.target.value)} style={{ width: 120 }} />
                <Button type="primary" onClick={handleSaveCC}>Add Cost Centre</Button>
              </Space>
              <Table
                size="small"
                rowKey="id"
                dataSource={costCentres}
                columns={[
                  { title: "Name", dataIndex: "name" },
                  { title: "Code", dataIndex: "code" },
                ]}
              />
            </Space>
          ),
        },
        {
          key: "orders",
          label: "Sales/Purchase Orders (11.3)",
          children: (
            <Space direction="vertical" size="middle" style={{ width: "100%" }}>
              <Space wrap>
                <Select value={ordType} onChange={setOrdType} style={{ width: 150 }} options={[{ value: "SALES_ORDER", label: "Sales Order" }, { value: "PURCHASE_ORDER", label: "Purchase Order" }]} />
                <Input placeholder="Order No" value={ordNo} onChange={(e) => setOrdNo(e.target.value)} style={{ width: 140 }} />
                <Select
                  showSearch
                  optionFilterProp="label"
                  placeholder="Party Ledger"
                  value={ordParty}
                  onChange={setOrdParty}
                  style={{ width: 200 }}
                  options={ledgers.map((l) => ({ value: l.id, label: l.name }))}
                />
                <Input placeholder="YYYY-MM-DD" value={ordDate} onChange={(e) => setOrdDate(e.target.value)} style={{ width: 120 }} />
                <Input placeholder="Items" value={ordItems} onChange={(e) => setOrdItems(e.target.value)} style={{ width: 180 }} />
                <InputNumber min={0} precision={2} placeholder="Amount" value={ordAmt} onChange={(v) => setOrdAmt(v || 0)} style={{ width: 130 }} />
                <Button type="primary" onClick={handleSaveOrder}>Save Order</Button>
              </Space>
              <Table
                size="small"
                rowKey="id"
                dataSource={orders}
                columns={[
                  { title: "Type", dataIndex: "order_type", width: 130 },
                  { title: "Order No", dataIndex: "order_no", width: 110 },
                  { title: "Date", dataIndex: "order_date", width: 105 },
                  { title: "Party", dataIndex: "party_name" },
                  { title: "Items", dataIndex: "items_text" },
                  { title: "Amount", dataIndex: "amount", align: "right", width: 110, render: (v) => fmt(v) },
                  { title: "Status", dataIndex: "status", width: 95, render: (v) => <Tag>{v}</Tag> },
                ]}
              />
            </Space>
          ),
        },
      ]}
    />
  );
};

export default PhaseJ3R1Panel;
