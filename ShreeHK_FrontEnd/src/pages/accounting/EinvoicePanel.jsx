import React, { useEffect, useState } from "react";
import { Alert, Button, Card, Input, InputNumber, Modal, Space, Switch, Table, Tag } from "antd";
import { DownloadOutlined, FileTextOutlined, ReloadOutlined } from "@ant-design/icons";
import { api } from "../../api/client/axiosInstance";
import { ENDPOINTS } from "../../api/endpoints";
import useAuthUser from "../../hooks/useAuthUser";
import { toastError, toastSuccess } from "../../utils/toastNotify";

const downloadJsonFile = (obj, filename) => {
  const blob = new Blob([JSON.stringify(obj, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
};

const EinvoicePanel = () => {
  const authUser = useAuthUser();
  const isAdmin = Boolean(authUser?.isSuperAdmin);
  const [enabled, setEnabled] = useState(false);
  const [rows, setRows] = useState([]);
  const [voucherId, setVoucherId] = useState("");
  const [sellerPin, setSellerPin] = useState("");
  const [buyerPin, setBuyerPin] = useState("");
  const [irnModal, setIrnModal] = useState({ open: false, voucherId: null, irn: "", ack_no: "", ack_date: "", qr_text: "" });
  const [ewayModal, setEwayModal] = useState({ open: false, voucherId: null, vehicle_no: "", transporter_id: "", transporter_name: "", distance_km: 50 });

  const loadAll = async () => {
    try {
      const [sRes, lRes] = await Promise.all([
        api.get(ENDPOINTS.accountingReport.einvoiceSettings),
        api.get(ENDPOINTS.accountingReport.einvoiceList),
      ]);
      setEnabled(Boolean(sRes?.data?.Data?.einvoice_enabled));
      setRows(lRes?.data?.Data || []);
    } catch (err) {
      toastError(err?.response?.data?.error || "Failed to load E-Invoice list");
    }
  };

  useEffect(() => {
    queueMicrotask(() => {
      loadAll();
    });
  }, []);

  const handleToggle = async (checked) => {
    try {
      await api.post(ENDPOINTS.accountingReport.einvoiceSettings, { einvoice_enabled: checked });
      setEnabled(checked);
      toastSuccess(`E-Invoice ${checked ? "enabled" : "disabled"}`);
    } catch (err) {
      toastError(err?.response?.data?.error || "Failed to update setting");
    }
  };

  const handleGenerate = async () => {
    if (!Number(voucherId)) return toastError("Enter a valid Voucher ID");
    try {
      const res = await api.post(ENDPOINTS.accountingReport.einvoiceGenerate(Number(voucherId)), {
        seller_pincode: sellerPin,
        buyer_pincode: buyerPin,
      });
      const nicJson = res?.data?.Data?.json;
      if (nicJson) downloadJsonFile(nicJson, `EInvoice_${voucherId}.json`);
      toastSuccess("NIC E-Invoice JSON generated");
      loadAll();
    } catch (err) {
      toastError(err?.response?.data?.error || "E-Invoice generation failed");
    }
  };

  const handleSaveIrn = async () => {
    try {
      await api.post(ENDPOINTS.accountingReport.einvoiceIrn(irnModal.voucherId), {
        irn: irnModal.irn,
        ack_no: irnModal.ack_no,
        ack_date: irnModal.ack_date || null,
        qr_text: irnModal.qr_text || null,
      });
      toastSuccess("IRN saved");
      setIrnModal({ open: false, voucherId: null, irn: "", ack_no: "", ack_date: "", qr_text: "" });
      loadAll();
    } catch (err) {
      toastError(err?.response?.data?.error || "Failed to save IRN");
    }
  };

  const handleGenerateEway = async () => {
    try {
      const res = await api.post(ENDPOINTS.accountingReport.einvoiceEway(ewayModal.voucherId), {
        vehicle_no: ewayModal.vehicle_no,
        transporter_id: ewayModal.transporter_id,
        transporter_name: ewayModal.transporter_name,
        distance_km: ewayModal.distance_km,
      });
      const ej = res?.data?.Data?.eway_json;
      if (ej) downloadJsonFile(ej, `EWayBill_${ewayModal.voucherId}.json`);
      toastSuccess("E-Way Bill Part-A JSON generated");
      setEwayModal({ open: false, voucherId: null, vehicle_no: "", transporter_id: "", transporter_name: "", distance_km: 50 });
    } catch (err) {
      toastError(err?.response?.data?.error || "E-Way Bill generation failed");
    }
  };

  return (
    <Space direction="vertical" style={{ width: "100%" }} size={12}>
      <Alert type="info" showIcon message="File-based NIC E-Invoice & E-Way Bill (no live GSP/API integration). Generate JSON, upload on NIC portal, then enter IRN/Ack manually." />
      <Card size="small">
        <Space wrap>
          <span><strong>E-Invoice Enabled:</strong></span>
          <Switch checked={enabled} disabled={!isAdmin} onChange={handleToggle} />
          <Input placeholder="Voucher ID" value={voucherId} onChange={(e) => setVoucherId(e.target.value)} style={{ width: 120 }} />
          <Input placeholder="Seller Pincode (6-digit)" value={sellerPin} onChange={(e) => setSellerPin(e.target.value)} style={{ width: 170 }} />
          <Input placeholder="Buyer Pincode (6-digit)" value={buyerPin} onChange={(e) => setBuyerPin(e.target.value)} style={{ width: 170 }} />
          <Button type="primary" icon={<DownloadOutlined />} disabled={!enabled} onClick={handleGenerate}>Generate & Download JSON</Button>
          <Button icon={<ReloadOutlined />} onClick={loadAll}>Refresh</Button>
        </Space>
      </Card>

      <Table
        size="small"
        rowKey="id"
        dataSource={rows}
        columns={[
          { title: "Voucher No", dataIndex: "voucher_no" },
          { title: "Invoice No", dataIndex: "invoice_no", render: (v) => v || "-" },
          { title: "Status", dataIndex: "status", render: (v) => <Tag color={v === "IRN_ENTERED" ? "green" : v === "CANCEL_PENDING" ? "orange" : "blue"}>{v}</Tag> },
          { title: "IRN", dataIndex: "irn", ellipsis: true, render: (v) => v || "-" },
          { title: "Ack No", dataIndex: "ack_no", render: (v) => v || "-" },
          {
            title: "Actions",
            render: (_, r) => (
              <Space>
                <Button size="small" onClick={() => setIrnModal({ open: true, voucherId: r.voucher_id, irn: r.irn || "", ack_no: r.ack_no || "", ack_date: "", qr_text: "" })}>Enter IRN</Button>
                <Button size="small" icon={<FileTextOutlined />} onClick={() => setEwayModal({ open: true, voucherId: r.voucher_id, vehicle_no: "", transporter_id: "", transporter_name: "", distance_km: 50 })}>E-Way JSON</Button>
              </Space>
            ),
          },
        ]}
      />

      <Modal title="Manual IRN / Ack Entry" open={irnModal.open} onCancel={() => setIrnModal({ ...irnModal, open: false })} onOk={handleSaveIrn}>
        <Space direction="vertical" style={{ width: "100%" }}>
          <Input placeholder="IRN (64 chars)" value={irnModal.irn} onChange={(e) => setIrnModal({ ...irnModal, irn: e.target.value })} />
          <Input placeholder="Ack No" value={irnModal.ack_no} onChange={(e) => setIrnModal({ ...irnModal, ack_no: e.target.value })} />
          <Input placeholder="Ack Date (YYYY-MM-DD HH:mm:ss)" value={irnModal.ack_date} onChange={(e) => setIrnModal({ ...irnModal, ack_date: e.target.value })} />
          <Input.TextArea rows={2} placeholder="Signed QR Text" value={irnModal.qr_text} onChange={(e) => setIrnModal({ ...irnModal, qr_text: e.target.value })} />
        </Space>
      </Modal>

      <Modal title="E-Way Bill Part-A JSON" open={ewayModal.open} onCancel={() => setEwayModal({ ...ewayModal, open: false })} onOk={handleGenerateEway} okText="Download JSON">
        <Space direction="vertical" style={{ width: "100%" }}>
          <Input placeholder="Vehicle No (e.g. GJ05AB1234)" value={ewayModal.vehicle_no} onChange={(e) => setEwayModal({ ...ewayModal, vehicle_no: e.target.value })} />
          <Input placeholder="Transporter ID (GSTIN)" value={ewayModal.transporter_id} onChange={(e) => setEwayModal({ ...ewayModal, transporter_id: e.target.value })} />
          <Input placeholder="Transporter Name" value={ewayModal.transporter_name} onChange={(e) => setEwayModal({ ...ewayModal, transporter_name: e.target.value })} />
          <InputNumber style={{ width: "100%" }} min={1} placeholder="Distance (km)" value={ewayModal.distance_km} onChange={(v) => setEwayModal({ ...ewayModal, distance_km: v })} />
        </Space>
      </Modal>
    </Space>
  );
};

export default EinvoicePanel;
