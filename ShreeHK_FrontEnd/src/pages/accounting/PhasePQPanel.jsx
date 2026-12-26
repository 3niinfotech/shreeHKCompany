import React, { useEffect, useState } from "react";
import { Alert, Button, Card, Checkbox, DatePicker, Input, InputNumber, Popconfirm, Select, Space, Switch, Table, Tabs, Tag, Tooltip } from "antd";
import dayjs from "dayjs";
import { api } from "../../api/client/axiosInstance";
import { ENDPOINTS } from "../../api/endpoints";
import useAuthUser from "../../hooks/useAuthUser";
import { toastError, toastSuccess } from "../../utils/toastNotify";

const fmt = (v) => Number(v || 0).toFixed(2);

const PhasePQPanel = ({ initialTab = "cheques" } = {}) => {
  const authUser = useAuthUser();
  const isAdmin = Boolean(authUser?.isSuperAdmin);
  const perms = authUser?.permissions || [];
  const canWriteVouchers = isAdmin || perms.includes("all") || perms.includes("accounting.vouchers_write");
  const canApprove = isAdmin || perms.includes("all") || perms.includes("accounting.vouchers_approve");
  const [savingCheque, setSavingCheque] = useState(false);

  const [subTab, setSubTab] = useState(initialTab);

  useEffect(() => {
    if (initialTab) setSubTab(initialTab);
  }, [initialTab]);
  const [ledgers, setLedgers] = useState([]);

  // 6.3 Cheques / PDC
  const [cheques, setCheques] = useState([]);
  const [pdcOnly, setPdcOnly] = useState(false);
  const [chqNo, setChqNo] = useState("");
  const [chqBank, setChqBank] = useState(undefined);
  const [chqParty, setChqParty] = useState(undefined);
  const [chqAmt, setChqAmt] = useState(0);
  const [chqDate, setChqDate] = useState(dayjs());
  const [chqType, setChqType] = useState("received");

  // 6.2 Bank Recon
  const [reconBank, setReconBank] = useState(undefined);
  const [stmtBal, setStmtBal] = useState(0);
  const [reconData, setReconData] = useState(null);

  // 2.7 Approvals
  const [appEnabled, setAppEnabled] = useState(false);
  const [appThreshold, setAppThreshold] = useState(0);
  const [pendingVouchers, setPendingVouchers] = useState([]);

  // 10.5 Backups
  const [backups, setBackups] = useState([]);

  useEffect(() => {
    api.get(ENDPOINTS.accountingLedger.list)
      .then((res) => {
        const list = res?.data?.Data || [];
        setLedgers(list);
        const bank = list.find((l) => ["bank accounts", "cash-in-hand"].includes(String(l.group_name || "").toLowerCase()));
        if (bank) {
          setChqBank((p) => p || bank.id);
          setReconBank((p) => p || bank.id);
        }
      })
      .catch(() => {});
  }, []);

  const loadCheques = async () => {
    try {
      const res = await api.get(ENDPOINTS.accountingReport.cheques, { params: pdcOnly ? { pdc_only: 1 } : {} });
      setCheques(res?.data?.Data || []);
    } catch (err) {
      toastError(err?.response?.data?.error || "Failed to load cheques");
    }
  };

  const loadRecon = async () => {
    if (!reconBank) return;
    try {
      const res = await api.get(ENDPOINTS.accountingReport.bankRecon, {
        params: { bank_ledger_id: reconBank, statement_balance: stmtBal },
      });
      setReconData(res?.data?.Data || null);
    } catch (err) {
      toastError(err?.response?.data?.error || "Failed to load bank reconciliation");
    }
  };

  const loadApprovals = async () => {
    try {
      const [sRes, vRes] = await Promise.all([
        api.get(ENDPOINTS.accountingReport.approvalSettings),
        api.get(ENDPOINTS.accountingVoucher.list),
      ]);
      setAppEnabled(Boolean(sRes?.data?.Data?.approval_enabled));
      setAppThreshold(Number(sRes?.data?.Data?.approval_threshold || 0));
      setPendingVouchers((vRes?.data?.Data || []).filter((v) => v.status === "PENDING"));
    } catch (err) {
      toastError(err?.response?.data?.error || "Failed to load approvals");
    }
  };

  const loadBackups = async () => {
    if (!isAdmin) return;
    try {
      const res = await api.get(ENDPOINTS.accountingReport.backups);
      setBackups(res?.data?.Data || []);
    } catch (err) {
      toastError(err?.response?.data?.error || "Failed to load backups");
    }
  };

  useEffect(() => {
    if (subTab === "cheques") loadCheques();
    if (subTab === "recon") loadRecon();
    if (subTab === "approvals") loadApprovals();
    if (subTab === "backups") loadBackups();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [subTab, pdcOnly, reconBank]);

  const bankOptions = ledgers
    .filter((l) => ["cash-in-hand", "bank accounts"].includes(String(l.group_name || "").toLowerCase()))
    .map((l) => ({ value: l.id, label: l.name }));
  const partyOptions = ledgers
    .filter((l) => ["sundry debtors", "sundry creditors"].includes(String(l.group_name || "").toLowerCase()))
    .map((l) => ({ value: l.id, label: l.name }));

  const handleCreateCheque = async () => {
    try {
      await api.post(ENDPOINTS.accountingReport.cheques, {
        cheque_no: chqNo,
        bank_ledger_id: chqBank,
        party_ledger_id: chqParty,
        amount: Number(chqAmt || 0),
        cheque_date: chqDate.format("YYYY-MM-DD"),
        type: chqType,
      });
      toastSuccess("Cheque recorded (pending)");
      setChqNo("");
      setChqAmt(0);
      loadCheques();
    } catch (err) {
      toastError(err?.response?.data?.error || "Failed to create cheque");
    }
  };

  const handleCsvUpload = (e) => {
    const file = e.target.files?.[0];
    if (!file || !reconBank) return;
    const reader = new FileReader();
    reader.onload = async (ev) => {
      const lines = String(ev.target?.result || "").split(/\r?\n/).filter(Boolean).slice(1);
      const rows = lines.map((ln) => {
        const [date, ref, debit, credit] = ln.split(",").map((x) => (x || "").trim());
        return { date, ref, debit: Number(debit || 0), credit: Number(credit || 0) };
      });
      try {
        const res = await api.post(`${ENDPOINTS.accountingReport.bankRecon}/auto-match`, { bank_ledger_id: reconBank, rows });
        toastSuccess(`Auto-matched ${res?.data?.Data?.matched_count || 0} entries`);
        loadRecon();
      } catch (err) {
        toastError(err?.response?.data?.error || "Auto-match failed");
      }
    };
    reader.readAsText(file);
  };

  return (
    <div>
      <Tabs
        activeKey={subTab}
        onChange={setSubTab}
        items={[
          { key: "cheques", label: "Cheques / PDC (6.3)" },
          { key: "recon", label: "Bank Reconciliation (6.2)" },
          { key: "approvals", label: "Approvals (2.7)" },
          ...(isAdmin ? [{ key: "backups", label: "DB Backups (10.5)" }] : []),
        ]}
      />

      {subTab === "cheques" && (
        <Space direction="vertical" style={{ width: "100%" }}>
          <Card size="small" title="Record Cheque / PDC (No voucher until cleared)">
            <Space wrap>
              <Select style={{ width: 120 }} value={chqType} onChange={setChqType} options={[{ value: "received", label: "Received" }, { value: "issued", label: "Issued" }]} />
              <Input placeholder="Cheque No" value={chqNo} onChange={(e) => setChqNo(e.target.value)} style={{ width: 130 }} />
              <DatePicker value={chqDate} onChange={setChqDate} format="YYYY-MM-DD" />
              <Select placeholder="Bank" style={{ width: 180 }} value={chqBank} onChange={setChqBank} options={bankOptions} />
              <Select showSearch optionFilterProp="label" placeholder="Party" style={{ width: 200 }} value={chqParty} onChange={setChqParty} options={partyOptions} />
              <InputNumber min={0} precision={2} placeholder="Amount" value={chqAmt} onChange={(v) => setChqAmt(v || 0)} style={{ width: 130 }} />
              <Tooltip title={!canWriteVouchers ? "No permission" : ""}>
                <Button type="primary" loading={savingCheque} disabled={!canWriteVouchers} onClick={async () => {
                  if (!chqNo.trim() || !chqBank || !chqParty || !(Number(chqAmt) > 0)) {
                    toastError("Enter cheque no, bank, party, and amount > 0");
                    return;
                  }
                  setSavingCheque(true);
                  try { await handleCreateCheque(); } finally { setSavingCheque(false); }
                }}>Add Cheque</Button>
              </Tooltip>
              <Checkbox checked={pdcOnly} onChange={(e) => setPdcOnly(e.target.checked)}>Post-Dated Only</Checkbox>
            </Space>
          </Card>
          <Table
            size="small"
            rowKey="id"
            dataSource={cheques}
            columns={[
              { title: "Cheque No", dataIndex: "cheque_no" },
              { title: "Date", dataIndex: "cheque_date" },
              { title: "Type", dataIndex: "type" },
              { title: "Bank", dataIndex: "bank_ledger_name" },
              { title: "Party", dataIndex: "party_ledger_name" },
              { title: "Amount", dataIndex: "amount", align: "right", render: (v) => fmt(v) },
              { title: "Status", dataIndex: "status", render: (v) => <Tag color={v === "cleared" ? "green" : v === "bounced" ? "red" : "blue"}>{v}</Tag> },
              { title: "Voucher", dataIndex: "voucher_no", render: (v) => v || "-" },
              {
                title: "Actions",
                render: (_, r) => (
                  <Space size="small">
                    {r.status === "pending" && (
                      <Tooltip title={!canWriteVouchers ? "No permission" : ""}>
                        <Button size="small" type="primary" disabled={!canWriteVouchers} onClick={() => api.post(`${ENDPOINTS.accountingReport.cheques}/${r.id}/clear`, {}).then(loadCheques).catch((e) => toastError(e?.response?.data?.error))}>
                          Clear
                        </Button>
                      </Tooltip>
                    )}
                    {(r.status === "pending" || r.status === "cleared") && canWriteVouchers && (
                      <Popconfirm title="Mark bounced?" onConfirm={() => api.post(`${ENDPOINTS.accountingReport.cheques}/${r.id}/bounce`, {}).then(loadCheques).catch((e) => toastError(e?.response?.data?.error))}>
                        <Button size="small" danger>Bounce</Button>
                      </Popconfirm>
                    )}
                  </Space>
                ),
              },
            ]}
          />
        </Space>
      )}

      {subTab === "recon" && (
        <Space direction="vertical" style={{ width: "100%" }}>
          <Space wrap>
            <Select placeholder="Bank Ledger" style={{ width: 220 }} value={reconBank} onChange={setReconBank} options={bankOptions} />
            <InputNumber addonBefore="Statement Bal" precision={2} value={stmtBal} onChange={(v) => setStmtBal(v || 0)} style={{ width: 200 }} />
            <Button type="primary" onClick={loadRecon}>Refresh</Button>
            <input type="file" accept=".csv" onChange={handleCsvUpload} />
          </Space>
          {reconData && (
            <Alert
              type={Number(reconData.difference) === 0 ? "success" : "warning"}
              message={`Book: ${fmt(reconData.book_balance)} | Unrec Dep: ${fmt(reconData.unreconciled_deposits)} | Unrec Pay: ${fmt(reconData.unreconciled_payments)} | Reconciled: ${fmt(reconData.reconciled_balance)} | Stmt: ${fmt(reconData.statement_balance)} | Diff: ${fmt(reconData.difference)}`}
            />
          )}
          <Table
            size="small"
            rowKey="voucher_entry_id"
            dataSource={reconData?.entries || []}
            columns={[
              { title: "Date", dataIndex: "date" },
              { title: "Voucher", dataIndex: "voucher_no" },
              { title: "Narration", dataIndex: "narration" },
              { title: "Debit", dataIndex: "debit", align: "right", render: (v) => fmt(v) },
              { title: "Credit", dataIndex: "credit", align: "right", render: (v) => fmt(v) },
              { title: "Status", dataIndex: "is_reconciled", render: (v) => <Tag color={v ? "green" : "default"}>{v ? "Reconciled" : "Unreconciled"}</Tag> },
              {
                title: "Action",
                render: (_, r) =>
                  r.is_reconciled ? (
                    <Tooltip title={!canWriteVouchers ? "No permission" : ""}>
                      <Button size="small" disabled={!canWriteVouchers} onClick={() => api.post(`${ENDPOINTS.accountingReport.bankRecon}/unmatch`, { voucher_entry_id: r.voucher_entry_id }).then(loadRecon)}>Unmatch</Button>
                    </Tooltip>
                  ) : (
                    <Tooltip title={!canWriteVouchers ? "No permission" : ""}>
                      <Button size="small" type="primary" disabled={!canWriteVouchers} onClick={() => api.post(`${ENDPOINTS.accountingReport.bankRecon}/match`, { bank_ledger_id: reconBank, voucher_entry_id: r.voucher_entry_id, statement_date: r.date }).then(loadRecon)}>Match</Button>
                    </Tooltip>
                  ),
              },
            ]}
          />
        </Space>
      )}

      {subTab === "approvals" && (
        <Space direction="vertical" style={{ width: "100%" }}>
          {isAdmin && (
            <Card size="small" title="Approval Workflow Settings (Maker-Checker)">
              <Space wrap>
                <Switch checked={appEnabled} onChange={setAppEnabled} checkedChildren="ON" unCheckedChildren="OFF" />
                <InputNumber addonBefore="Threshold" min={0} precision={2} value={appThreshold} onChange={(v) => setAppThreshold(v || 0)} />
                <Button type="primary" onClick={() => api.post(ENDPOINTS.accountingReport.approvalSettings, { approval_enabled: appEnabled, approval_threshold: appThreshold }).then(() => toastSuccess("Saved"))}>
                  Save Settings
                </Button>
              </Space>
            </Card>
          )}
          <Table
            size="small"
            rowKey="id"
            dataSource={pendingVouchers}
            columns={[
              { title: "Voucher No", dataIndex: "voucher_no" },
              { title: "Type", dataIndex: "voucher_type" },
              { title: "Date", dataIndex: "date" },
              { title: "Narration", dataIndex: "narration" },
              {
                title: "Actions",
                render: (_, r) =>
                  canApprove ? (
                    <Space size="small">
                      <Button size="small" type="primary" onClick={() => api.post(ENDPOINTS.accountingVoucher.approve(r.id), {}).then(loadApprovals).catch((e) => toastError(e?.response?.data?.error))}>Approve</Button>
                      <Button size="small" danger onClick={() => api.post(ENDPOINTS.accountingVoucher.reject(r.id), { reason: "Rejected" }).then(loadApprovals).catch((e) => toastError(e?.response?.data?.error))}>Reject</Button>
                    </Space>
                  ) : (
                    "-"
                  ),
              },
            ]}
          />
        </Space>
      )}

      {subTab === "backups" && !isAdmin && (
        <Alert type="info" showIcon message="Only Super Admin users can run or view database backups." />
      )}

      {subTab === "backups" && isAdmin && (
        <Space direction="vertical" style={{ width: "100%" }}>
          <Space>
            <Button type="primary" onClick={() => api.post(`${ENDPOINTS.accountingReport.backups}/run`, {}).then(() => { toastSuccess("Backup created"); loadBackups(); }).catch((e) => toastError(e?.response?.data?.error))}>
              Run Backup Now (Keep Last 7)
            </Button>
          </Space>
          <Table
            size="small"
            rowKey="filename"
            dataSource={backups}
            columns={[
              { title: "Backup File", dataIndex: "filename" },
              { title: "Size (bytes)", dataIndex: "size_bytes", align: "right" },
              { title: "Created At", dataIndex: "created_at" },
            ]}
          />
        </Space>
      )}
    </div>
  );
};

export default PhasePQPanel;
