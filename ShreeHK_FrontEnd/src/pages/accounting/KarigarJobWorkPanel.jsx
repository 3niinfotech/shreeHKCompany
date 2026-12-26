import React, { useEffect, useState } from "react";
import { Alert, Button, Card, DatePicker, InputNumber, Modal, Popconfirm, Select, Space, Table, Tag } from "antd";
import { ReloadOutlined } from "@ant-design/icons";
import dayjs from "dayjs";
import { api } from "../../api/client/axiosInstance";
import { ENDPOINTS } from "../../api/endpoints";
import { toastError, toastSuccess } from "../../utils/toastNotify";

const fmt = (v) => Number(v || 0).toFixed(2);

const KarigarJobWorkPanel = ({ fyId }) => {
  const [jobs, setJobs] = useState([]);
  const [unlinkedReceives, setUnlinkedReceives] = useState([]);
  const [packetOptions, setPacketOptions] = useState([]);
  const [postingEnabled, setPostingEnabled] = useState(false);
  const [karigars, setKarigars] = useState([]);
  const [karigarId, setKarigarId] = useState(undefined);
  const [issueDate, setIssueDate] = useState(dayjs());
  const [issuedCarat, setIssuedCarat] = useState(1);
  const [issuedCost, setIssuedCost] = useState(0);
  const [recModal, setRecModal] = useState({ open: false, job: null, date: dayjs(), carat: 0, labour: 0, productId: null });

  const loadAll = async () => {
    try {
      const [jRes, lRes, pRes] = await Promise.all([
        api.get(ENDPOINTS.accountingReport.karigarJobs),
        api.get(ENDPOINTS.accountingLedger.list),
        api.get(ENDPOINTS.accountingReport.karigarPackets),
      ]);
      setJobs(jRes?.data?.Data || []);
      setUnlinkedReceives(jRes?.data?.unlinked_receives || []);
      setPostingEnabled(Boolean(jRes?.data?.posting_enabled));
      setKarigars((lRes?.data?.Data || []).map((l) => ({ value: l.id, label: l.name })));
      setPacketOptions((pRes?.data?.Data || []).map((p) => ({ value: p.id, label: `${p.diamond_no || p.sku || "#" + p.id} (${Number(p.carat || 0).toFixed(3)} ct)`, carat: Number(p.carat || 0) })));
    } catch (err) {
      toastError(err?.response?.data?.error || "Failed to load Karigar jobs");
    }
  };

  const searchPackets = async (qStr) => {
    try {
      const pRes = await api.get(ENDPOINTS.accountingReport.karigarPackets, { params: { q: qStr || "" } });
      setPacketOptions((pRes?.data?.Data || []).map((p) => ({ value: p.id, label: `${p.diamond_no || p.sku || "#" + p.id} (${Number(p.carat || 0).toFixed(3)} ct)`, carat: Number(p.carat || 0) })));
    } catch { /* ignore */ }
  };

  useEffect(() => {
    queueMicrotask(() => {
      loadAll();
    });
  }, []);

  const handleIssue = async () => {
    if (!karigarId) return toastError("Select Karigar ledger");
    try {
      await api.post(ENDPOINTS.accountingReport.karigarIssue, {
        karigar_ledger_id: karigarId,
        issue_date: issueDate.format("YYYY-MM-DD"),
        issued_carat: issuedCarat,
        issued_cost: issuedCost,
        fy_id: fyId,
      });
      toastSuccess("Rough issued to Karigar");
      loadAll();
    } catch (err) {
      toastError(err?.response?.data?.error || "Issue failed");
    }
  };

  const handleReceive = async () => {
    if (!recModal.job) return;
    try {
      const res = await api.post(ENDPOINTS.accountingReport.karigarReceive(recModal.job.id), {
        receive_date: recModal.date.format("YYYY-MM-DD"),
        received_carat: recModal.carat,
        labour_amount: recModal.labour,
        received_product_id: recModal.productId || null,
        fy_id: fyId,
      });
      toastSuccess(res?.data?.carat_mismatch_warning ? `Received (${res.data.carat_mismatch_warning})` : "Polish received from Karigar");
      setRecModal({ open: false, job: null, date: dayjs(), carat: 0, labour: 0, productId: null });
      loadAll();
    } catch (err) {
      toastError(err?.response?.data?.error || "Receive failed");
    }
  };

  const handleCancel = async (jobId) => {
    try {
      await api.post(ENDPOINTS.accountingReport.karigarCancel(jobId));
      toastSuccess("Job cancelled");
      loadAll();
    } catch (err) {
      toastError(err?.response?.data?.error || "Cancel failed");
    }
  };

  const totalUnlinked = jobs.reduce((s, j) => s + Number(j.unlinked_receives || 0), 0);

  return (
    <Space direction="vertical" style={{ width: "100%" }} size={12}>
      {totalUnlinked > 0 && (
        <Alert type="warning" showIcon message={`${totalUnlinked} Karigar receive(s) have no linked polished packet (received_product_id).`} />
      )}
      <Card size="small" title={<Space><span>Issue Rough to Karigar</span><Tag color={postingEnabled ? "green" : "default"}>{postingEnabled ? "Auto Posting ON" : "Register Only (Posting OFF)"}</Tag></Space>}>
        <Space wrap>
          <Select showSearch placeholder="Karigar Ledger (Creditor)" style={{ width: 220 }} value={karigarId} onChange={setKarigarId} options={karigars} optionFilterProp="label" />
          <DatePicker value={issueDate} onChange={(v) => v && setIssueDate(v)} format="YYYY-MM-DD" />
          <InputNumber min={0.001} step={0.1} placeholder="Issued Ct" value={issuedCarat} onChange={setIssuedCarat} />
          <InputNumber min={0} step={100} placeholder="Rough Cost" value={issuedCost} onChange={setIssuedCost} />
          <Button type="primary" onClick={handleIssue}>Issue Rough</Button>
          <Button icon={<ReloadOutlined />} onClick={loadAll}>Refresh</Button>
        </Space>
      </Card>

      <Table
        size="small"
        rowKey="id"
        dataSource={jobs}
        columns={[
          { title: "Job No", dataIndex: "job_no" },
          { title: "Karigar", dataIndex: "karigar_name" },
          { title: "Issue Date", dataIndex: "issue_date", render: (v) => String(v || "").slice(0, 10) },
          { title: "Issued Ct", dataIndex: "issued_carat", align: "right" },
          { title: "Issued Cost", dataIndex: "issued_cost", align: "right", render: (v) => fmt(v) },
          { title: "Rec Ct", dataIndex: "received_carat", align: "right" },
          { title: "Loss Ct", dataIndex: "weight_loss_carat", align: "right" },
          { title: "Labour", dataIndex: "labour_amount", align: "right", render: (v) => fmt(v) },
          { title: "Status", dataIndex: "status", render: (v, r) => <Space><Tag color={v === "CLOSED" ? "green" : v === "CANCELLED" ? "red" : "blue"}>{v}</Tag>{Number(r.unlinked_receives || 0) > 0 && <Tag color="orange">Unlinked</Tag>}</Space> },
          {
            title: "Actions",
            render: (_, r) =>
              r.status === "ISSUED" ? (
                <Space>
                  <Button size="small" type="primary" onClick={() => setRecModal({ open: true, job: r, date: dayjs(), carat: Number(r.issued_carat), labour: 0 })}>Receive</Button>
                  <Popconfirm title="Cancel this job?" onConfirm={() => handleCancel(r.id)}>
                    <Button size="small" danger>Cancel</Button>
                  </Popconfirm>
                </Space>
              ) : null,
          },
        ]}
      />

      {unlinkedReceives.length > 0 && (
        <Card size="small" title={`Unlinked Receives (${unlinkedReceives.length})`}>
          <Table
            size="small"
            rowKey="id"
            pagination={false}
            dataSource={unlinkedReceives}
            columns={[
              { title: "Job No", dataIndex: "job_no" },
              { title: "Karigar", dataIndex: "karigar_name" },
              { title: "Date", dataIndex: "receive_date" },
              { title: "Rec Ct", dataIndex: "received_carat", align: "right" },
              { title: "Labour", dataIndex: "labour_amount", align: "right", render: (v) => fmt(v) },
            ]}
          />
        </Card>
      )}

      <Modal title="Receive Polish from Karigar" open={recModal.open} onCancel={() => setRecModal({ ...recModal, open: false })} onOk={handleReceive}>
        <Space direction="vertical" style={{ width: "100%" }}>
          <DatePicker value={recModal.date} onChange={(v) => v && setRecModal({ ...recModal, date: v })} format="YYYY-MM-DD" style={{ width: "100%" }} />
          <InputNumber style={{ width: "100%" }} min={0.001} max={Number(recModal.job?.issued_carat || 9999)} step={0.1} placeholder="Received Carat" value={recModal.carat} onChange={(v) => setRecModal({ ...recModal, carat: v })} />
          <InputNumber style={{ width: "100%" }} min={0} step={50} placeholder="Labour Amount" value={recModal.labour} onChange={(v) => setRecModal({ ...recModal, labour: v })} />
          <Select
            allowClear
            showSearch
            filterOption={false}
            onSearch={searchPackets}
            style={{ width: "100%" }}
            placeholder="Optional: Link Polished Packet (search packet no)"
            value={recModal.productId}
            onChange={(v) => setRecModal({ ...recModal, productId: v || null })}
            options={packetOptions}
          />
          {(() => {
            const sel = packetOptions.find((p) => p.value === recModal.productId);
            if (sel && sel.carat > 0 && Math.abs(Number(recModal.carat || 0) - sel.carat) > 0.001) {
              return <Alert type="warning" showIcon message={`Carat mismatch: received ${Number(recModal.carat || 0).toFixed(3)} ct vs packet ${sel.carat.toFixed(3)} ct`} />;
            }
            return null;
          })()}
        </Space>
      </Modal>
    </Space>
  );
};

export default KarigarJobWorkPanel;
