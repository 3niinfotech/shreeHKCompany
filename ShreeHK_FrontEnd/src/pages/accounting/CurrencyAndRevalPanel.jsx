import React, { useEffect, useState } from "react";
import { Alert, Button, Card, Checkbox, DatePicker, Input, InputNumber, Popconfirm, Select, Space, Table, Tag, Tooltip } from "antd";
import { Pencil, Trash2 } from "lucide-react";
import dayjs from "dayjs";
import { api } from "../../api/client/axiosInstance";
import { ENDPOINTS } from "../../api/endpoints";
import useAuthUser from "../../hooks/useAuthUser";
import { toastError, toastSuccess } from "../../utils/toastNotify";

const fmt = (v) => Number(v || 0).toFixed(2);

const CurrencyAndRevalPanel = () => {
  const authUser = useAuthUser();
  const isAdmin = Boolean(
    authUser?.isSuperAdmin ||
      authUser?.role === "super_admin" ||
      Number(authUser?.roll) === 1
  );
  const perms = authUser?.permissions || [];
  const canWrite = isAdmin || perms.includes("all") || perms.includes("accounting.vouchers_write");
  const [savingRate, setSavingRate] = useState(false);

  const [currencies, setCurrencies] = useState([]);
  const [rates, setRates] = useState([]);
  const [loading, setLoading] = useState(false);

  // Add / Edit Currency
  const [editingCurrencyId, setEditingCurrencyId] = useState(null);
  const [currCode, setCurrCode] = useState("");
  const [currName, setCurrName] = useState("");
  const [currIsBase, setCurrIsBase] = useState(false);

  // Add Rate
  const [rateCode, setRateCode] = useState(undefined);
  const [rateDate, setRateDate] = useState(dayjs());
  const [rateVal, setRateVal] = useState(1);

  // Revaluation
  const [revalCurr, setRevalCurr] = useState(undefined);
  const [revalAsOn, setRevalAsOn] = useState(dayjs());
  const [revalRate, setRevalRate] = useState(1);
  const [preview, setPreview] = useState(null);
  const [revalLoading, setRevalLoading] = useState(false);
  const [postingReval, setPostingReval] = useState(false);

  const loadAll = async () => {
    setLoading(true);
    try {
      const [cRes, rRes] = await Promise.all([
        api.get(ENDPOINTS.accountingReport.currency),
        api.get(ENDPOINTS.accountingReport.currencyRates),
      ]);
      const cList = cRes?.data?.Data || [];
      setCurrencies(cList);
      setRates(rRes?.data?.Data || []);
      const nonBase = cList.filter((c) => !c.is_base);
      const nonBaseCodes = new Set(nonBase.map((c) => c.code));
      if (nonBase.length) {
        if (!rateCode || !nonBaseCodes.has(rateCode)) setRateCode(nonBase[0].code);
        if (!revalCurr || !nonBaseCodes.has(revalCurr)) setRevalCurr(nonBase[0].code);
      } else {
        setRateCode(undefined);
        setRevalCurr(undefined);
      }
    } catch (err) {
      toastError(err?.response?.data?.error || "Failed to load currency data");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadAll();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleSaveCurrency = async () => {
    if (!currCode.trim()) {
      toastError("Currency code is required");
      return;
    }
    try {
      await api.post(ENDPOINTS.accountingReport.currency, {
        ...(editingCurrencyId ? { id: editingCurrencyId } : {}),
        code: currCode.trim().toUpperCase(),
        name: currName.trim() || currCode.trim().toUpperCase(),
        is_base: currIsBase,
      });
      toastSuccess(editingCurrencyId ? "Currency updated" : "Currency saved");
      setEditingCurrencyId(null);
      setCurrCode("");
      setCurrName("");
      setCurrIsBase(false);
      loadAll();
    } catch (err) {
      toastError(err?.response?.data?.error || "Failed to save currency");
    }
  };

  const handleEditCurrency = (row) => {
    setEditingCurrencyId(row.id);
    setCurrCode(row.code || "");
    setCurrName(row.name || "");
    setCurrIsBase(Number(row.is_base) === 1 || row.is_base === true);
  };

  const handleCancelEditCurrency = () => {
    setEditingCurrencyId(null);
    setCurrCode("");
    setCurrName("");
    setCurrIsBase(false);
  };

  const handleDeleteCurrency = async (row) => {
    try {
      await api.delete(`${ENDPOINTS.accountingReport.currency}/${row.id}`);
      toastSuccess("Currency deleted");
      if (editingCurrencyId === row.id) handleCancelEditCurrency();
      loadAll();
    } catch (err) {
      toastError(err?.response?.data?.error || "Failed to delete currency");
    }
  };

  const handleSaveRate = async () => {
    if (!rateCode || !rateDate || !rateVal) {
      toastError("Select currency, date, and rate > 0");
      return;
    }
    setSavingRate(true);
    try {
      await api.post(ENDPOINTS.accountingReport.currencyRates, {
        currency_code: rateCode,
        rate_date: rateDate.format("YYYY-MM-DD"),
        rate: Number(rateVal),
      });
      toastSuccess("Exchange rate saved");
      loadAll();
    } catch (err) {
      toastError(err?.response?.data?.error || "Failed to save rate");
    } finally {
      setSavingRate(false);
    }
  };

  const handlePreviewReval = async () => {
    if (!revalCurr || !revalRate) {
      toastError("Select foreign currency and closing rate");
      return;
    }
    setRevalLoading(true);
    try {
      const res = await api.get(ENDPOINTS.accountingReport.revaluationPreview, {
        params: {
          currency: revalCurr,
          as_on: (revalAsOn || dayjs()).format("YYYY-MM-DD"),
          rate: Number(revalRate),
        },
      });
      setPreview(res?.data?.Data || null);
    } catch (err) {
      toastError(err?.response?.data?.error || "Failed to preview revaluation");
    } finally {
      setRevalLoading(false);
    }
  };

  const handlePostReval = async () => {
    if (!revalCurr || !revalRate) return;
    setPostingReval(true);
    try {
      const res = await api.post(ENDPOINTS.accountingReport.revaluationPost, {
        currency: revalCurr,
        as_on: (revalAsOn || dayjs()).format("YYYY-MM-DD"),
        rate: Number(revalRate),
      });
      toastSuccess(res?.data?.voucher_no ? `Revaluation posted as ${res.data.voucher_no}` : "Revaluation posted");
      setPreview(null);
    } catch (err) {
      toastError(err?.response?.data?.error || "Failed to post revaluation");
    } finally {
      setPostingReval(false);
    }
  };

  const nonBaseOptions = currencies.filter((c) => !c.is_base).map((c) => ({ value: c.code, label: `${c.code} - ${c.name}` }));

  return (
    <Space direction="vertical" size="middle" style={{ width: "100%" }}>
      <Card size="small" title="Currency Master">
        {isAdmin && (
          <Space wrap style={{ marginBottom: 12 }}>
            <Input placeholder="Code (e.g. EUR)" value={currCode} onChange={(e) => setCurrCode(e.target.value)} style={{ width: 140 }} />
            <Input placeholder="Name" value={currName} onChange={(e) => setCurrName(e.target.value)} style={{ width: 200 }} />
            <Checkbox checked={currIsBase} onChange={(e) => setCurrIsBase(e.target.checked)}>Base Currency</Checkbox>
            <Button type="primary" onClick={handleSaveCurrency}>
              {editingCurrencyId ? "Update Currency" : "Save Currency"}
            </Button>
            {editingCurrencyId && (
              <Button onClick={handleCancelEditCurrency}>Cancel</Button>
            )}
          </Space>
        )}
        <Table
          size="small"
          rowKey="id"
          loading={loading}
          pagination={false}
          dataSource={currencies}
          columns={[
            { title: "Code", dataIndex: "code", key: "code", width: 100 },
            { title: "Name", dataIndex: "name", key: "name" },
            { title: "Base", dataIndex: "is_base", key: "is_base", width: 100, render: (v) => (v ? <Tag color="green">BASE</Tag> : "-") },
            ...(isAdmin
              ? [
                  {
                    title: "Action",
                    key: "action",
                    width: 110,
                    align: "center",
                    render: (_, row) => (
                      <Space size={8}>
                        <Button type="text" size="small" icon={<Pencil size={15} />} onClick={() => handleEditCurrency(row)} />
                        <Popconfirm
                          title={`Delete currency ${row.code}?`}
                          disabled={Boolean(row.is_base)}
                          onConfirm={() => handleDeleteCurrency(row)}
                        >
                          <Button
                            type="text"
                            size="small"
                            danger
                            disabled={Boolean(row.is_base)}
                            icon={<Trash2 size={15} />}
                          />
                        </Popconfirm>
                      </Space>
                    ),
                  },
                ]
              : []),
          ]}
        />
      </Card>

      <Card size="small" title="Exchange Rates by Date">
        <Space wrap style={{ marginBottom: 12 }}>
          <Select placeholder="Currency" style={{ width: 180 }} value={rateCode} onChange={setRateCode} options={nonBaseOptions} />
          <DatePicker value={rateDate} onChange={setRateDate} format="YYYY-MM-DD" />
          <InputNumber min={0.000001} precision={6} addonBefore="Rate" value={rateVal} onChange={(v) => setRateVal(v || 1)} style={{ width: 180 }} />
          <Tooltip title={!canWrite ? "No permission" : !rateCode ? "Select currency" : ""}>
            <Button type="primary" loading={savingRate} disabled={!canWrite} onClick={handleSaveRate}>Save Rate</Button>
          </Tooltip>
        </Space>
        <Table
          size="small"
          rowKey="id"
          loading={loading}
          pagination={{ pageSize: 10 }}
          dataSource={rates}
          columns={[
            { title: "Currency", dataIndex: "currency_code", key: "currency_code", width: 110 },
            { title: "Date", dataIndex: "rate_date", key: "rate_date", width: 120 },
            { title: "Rate", dataIndex: "rate", key: "rate", align: "right", render: (v) => Number(v || 0).toFixed(6) },
          ]}
        />
      </Card>

      <Card size="small" title="Month-End FX Revaluation (Preview First)">
        <Space wrap style={{ marginBottom: 12 }}>
          <Select placeholder="Foreign Currency" style={{ width: 180 }} value={revalCurr} onChange={setRevalCurr} options={nonBaseOptions} />
          <DatePicker value={revalAsOn} onChange={setRevalAsOn} format="YYYY-MM-DD" />
          <InputNumber min={0.000001} precision={6} addonBefore="Closing Rate" value={revalRate} onChange={(v) => setRevalRate(v || 1)} style={{ width: 200 }} />
          <Tooltip title={!canWrite ? "No permission" : !revalCurr ? "Select foreign currency" : ""}>
            <Button type="primary" loading={revalLoading} disabled={!canWrite} onClick={handlePreviewReval}>Preview Revaluation</Button>
          </Tooltip>
          {preview?.parties?.length > 0 && canWrite && (
            <Popconfirm title="Post ONE Journal voucher for this revaluation?" onConfirm={handlePostReval}>
              <Button danger loading={postingReval}>Confirm & Post Journal</Button>
            </Popconfirm>
          )}
        </Space>

        {preview && (
          <>
            <Alert
              style={{ marginBottom: 10 }}
              type="info"
              message={`Revaluation Preview (${preview.currency} @ ${preview.rate} as on ${preview.as_on}) — Total FX Diff: ${fmt(preview.total_fx_diff)}`}
            />
            <Table
              size="small"
              rowKey="ledger_id"
              pagination={false}
              dataSource={preview.parties || []}
              columns={[
                { title: "Party", dataIndex: "ledger_name", key: "ledger_name" },
                { title: "Foreign Bal", dataIndex: "foreign_balance", key: "foreign_balance", align: "right", render: (v) => Number(v || 0).toFixed(4) },
                { title: "Current Base", dataIndex: "current_base_balance", key: "current_base_balance", align: "right", render: (v) => fmt(v) },
                { title: "Revalued Base", dataIndex: "revalued_base_balance", key: "revalued_base_balance", align: "right", render: (v) => fmt(v) },
                { title: "FX Diff", dataIndex: "fx_diff", key: "fx_diff", align: "right", render: (v) => <Tag color={Number(v) >= 0 ? "green" : "red"}>{fmt(v)}</Tag> },
              ]}
            />
          </>
        )}
      </Card>
    </Space>
  );
};

export default CurrencyAndRevalPanel;
