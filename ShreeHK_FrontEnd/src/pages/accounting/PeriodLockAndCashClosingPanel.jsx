import React, { useEffect, useState } from "react";
import { Alert, Button, Card, DatePicker, Input, InputNumber, Select, Space, Table, Tag, Tooltip } from "antd";
import dayjs from "dayjs";
import { api } from "../../api/client/axiosInstance";
import { ENDPOINTS } from "../../api/endpoints";
import useAuthUser from "../../hooks/useAuthUser";
import { BaseModal } from "../../components/common/modals";
import { toastError, toastSuccess } from "../../utils/toastNotify";

const fmt = (v) => Number(v || 0).toFixed(2);

const PeriodLockAndCashClosingPanel = () => {
  const authUser = useAuthUser();
  const isAdmin = Boolean(authUser?.isSuperAdmin);
  const perms = authUser?.permissions || [];
  const canWriteVouchers = isAdmin || perms.includes("all") || perms.includes("accounting.vouchers_write");

  // Period Lock
  const [lockData, setLockData] = useState(null);
  const [lockDate, setLockDate] = useState(null);
  const [lockReason, setLockReason] = useState("");
  const [lockSaving, setLockSaving] = useState(false);

  // Daily Cash Closing
  const [cashLedgers, setCashLedgers] = useState([]);
  const [closingLedgerId, setClosingLedgerId] = useState(undefined);
  const [closingDate, setClosingDate] = useState(dayjs());
  const [physicalCount, setPhysicalCount] = useState(0);
  const [closingNotes, setClosingNotes] = useState("");
  const [closings, setClosings] = useState([]);
  const [closingLoading, setClosingLoading] = useState(false);
  const [savingClosing, setSavingClosing] = useState(false);

  // Admin Edit modal
  const [editRow, setEditRow] = useState(null);
  const [editPhysical, setEditPhysical] = useState(0);
  const [editNotes, setEditNotes] = useState("");

  const loadAll = async () => {
    setClosingLoading(true);
    try {
      const [lRes, cbRes, cRes] = await Promise.all([
        api.get(ENDPOINTS.accountingReport.periodLock),
        api.get(ENDPOINTS.accountingReport.cashBankBook),
        api.get(ENDPOINTS.accountingReport.cashClosing),
      ]);
      const lock = lRes?.data?.Data || null;
      setLockData(lock);
      setLockDate(lock?.lock_upto_date ? dayjs(lock.lock_upto_date) : null);
      setLockReason(lock?.reason || "");

      const leds = cbRes?.data?.Data?.ledgers || [];
      setCashLedgers(leds);
      if (!closingLedgerId && leds.length) setClosingLedgerId(leds[0].id);

      setClosings(cRes?.data?.Data || []);
    } catch (err) {
      toastError(err?.response?.data?.error || "Failed to load Period Lock / Cash Closing");
    } finally {
      setClosingLoading(false);
    }
  };

  useEffect(() => {
    loadAll();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleSaveLock = async (lift = false) => {
    setLockSaving(true);
    try {
      await api.post(ENDPOINTS.accountingReport.periodLock, {
        lock_upto_date: lift ? null : lockDate ? lockDate.format("YYYY-MM-DD") : null,
        reason: lift ? "Lock lifted" : lockReason,
      });
      toastSuccess(lift ? "Period lock lifted" : "Period lock updated");
      loadAll();
    } catch (err) {
      toastError(err?.response?.data?.error || "Failed to update period lock");
    } finally {
      setLockSaving(false);
    }
  };

  const handleCreateClosing = async () => {
    if (!closingLedgerId || !closingDate) return;
    setSavingClosing(true);
    try {
      await api.post(ENDPOINTS.accountingReport.cashClosing, {
        ledger_id: closingLedgerId,
        closing_date: closingDate.format("YYYY-MM-DD"),
        physical_count: Number(physicalCount || 0),
        notes: closingNotes,
      });
      toastSuccess("Daily cash closing recorded");
      setClosingNotes("");
      loadAll();
    } catch (err) {
      toastError(err?.response?.data?.error || "Failed to save cash closing");
    } finally {
      setSavingClosing(false);
    }
  };

  const handleUpdateClosing = async () => {
    if (!editRow) return;
    try {
      await api.put(`${ENDPOINTS.accountingReport.cashClosing}/${editRow.id}`, {
        physical_count: Number(editPhysical || 0),
        notes: editNotes,
      });
      toastSuccess("Cash closing updated");
      setEditRow(null);
      loadAll();
    } catch (err) {
      toastError(err?.response?.data?.error || "Failed to update cash closing");
    }
  };

  return (
    <Space direction="vertical" size="middle" style={{ width: "100%" }}>
      <Card size="small" title="Period Lock (Admin Only)">
        <Space wrap>
          <DatePicker value={lockDate} onChange={setLockDate} format="YYYY-MM-DD" placeholder="Lock Upto Date" disabled={!isAdmin} />
          <Input
            placeholder="Reason"
            value={lockReason}
            onChange={(e) => setLockReason(e.target.value)}
            style={{ width: 240 }}
            disabled={!isAdmin}
          />
          {isAdmin && (
            <>
              <Tooltip title={!lockDate ? "Select lock date" : ""}>
                <Button type="primary" loading={lockSaving} onClick={() => handleSaveLock(false)} disabled={!lockDate}>
                  Set Lock
                </Button>
              </Tooltip>
              <Button danger loading={lockSaving} onClick={() => handleSaveLock(true)} disabled={!lockData?.lock_upto_date}>
                Lift Lock
              </Button>
              {!lockDate && <span style={{ color: "#64748b", fontSize: 12 }}>Select lock date</span>}
            </>
          )}
          {lockData?.lock_upto_date ? (
            <Tag color="red">Locked up to {lockData.lock_upto_date}</Tag>
          ) : (
            <Tag color="green">Unlocked</Tag>
          )}
        </Space>
      </Card>

      <Card size="small" title="Daily Cash Closing">
        <Space wrap style={{ marginBottom: 12 }}>
          <Select
            placeholder="Cash/Bank Ledger"
            style={{ width: 240 }}
            value={closingLedgerId}
            onChange={setClosingLedgerId}
            options={cashLedgers.map((l) => ({ value: l.id, label: `${l.name} (${l.group_name})` }))}
          />
          <DatePicker value={closingDate} onChange={setClosingDate} format="YYYY-MM-DD" />
          <InputNumber
            addonBefore="Physical Count"
            precision={2}
            value={physicalCount}
            onChange={(v) => setPhysicalCount(v || 0)}
            style={{ width: 210 }}
          />
          <Input placeholder="Notes" value={closingNotes} onChange={(e) => setClosingNotes(e.target.value)} style={{ width: 200 }} />
          <Tooltip title={!canWriteVouchers ? "No permission" : !closingLedgerId ? "Select Cash/Bank ledger" : ""}>
            <Button type="primary" loading={savingClosing} onClick={handleCreateClosing} disabled={!canWriteVouchers || !closingLedgerId}>
              Save Closing
            </Button>
          </Tooltip>
          {canWriteVouchers && !closingLedgerId && <span style={{ color: "#64748b", fontSize: 12 }}>Select Cash/Bank ledger</span>}
        </Space>

        <Alert
          style={{ marginBottom: 12 }}
          type="info"
          message="Compares system ledger balance as on closing date against physical count (no auto-voucher created)."
        />

        <Table
          size="small"
          rowKey="id"
          loading={closingLoading}
          dataSource={closings}
          pagination={{ pageSize: 15 }}
          columns={[
            { title: "Date", dataIndex: "closing_date", key: "closing_date", width: 110 },
            { title: "Ledger", dataIndex: "ledger_name", key: "ledger_name" },
            { title: "System Balance", dataIndex: "system_balance", key: "system_balance", align: "right", render: (v) => fmt(v) },
            { title: "Physical Count", dataIndex: "physical_count", key: "physical_count", align: "right", render: (v) => fmt(v) },
            {
              title: "Difference",
              dataIndex: "difference",
              key: "difference",
              align: "right",
              render: (v) => <Tag color={Number(v || 0) === 0 ? "green" : "red"}>{fmt(v)}</Tag>,
            },
            { title: "Notes", dataIndex: "notes", key: "notes", ellipsis: true },
            ...(isAdmin
              ? [
                  {
                    title: "Action",
                    key: "act",
                    width: 90,
                    render: (_, r) => (
                      <Button
                        size="small"
                        onClick={() => {
                          setEditRow(r);
                          setEditPhysical(Number(r.physical_count || 0));
                          setEditNotes(r.notes || "");
                        }}
                      >
                        Edit
                      </Button>
                    ),
                  },
                ]
              : []),
          ]}
        />
      </Card>

      <BaseModal
        open={Boolean(editRow)}
        onCancel={() => setEditRow(null)}
        onOk={handleUpdateClosing}
        title={editRow ? `Edit Closing (${editRow.ledger_name} - ${editRow.closing_date})` : "Edit Closing"}
      >
        <Space direction="vertical" style={{ width: "100%" }}>
          <InputNumber
            addonBefore="Physical Count"
            precision={2}
            value={editPhysical}
            onChange={(v) => setEditPhysical(v || 0)}
            style={{ width: "100%" }}
          />
          <Input placeholder="Notes" value={editNotes} onChange={(e) => setEditNotes(e.target.value)} />
        </Space>
      </BaseModal>
    </Space>
  );
};

export default PeriodLockAndCashClosingPanel;
