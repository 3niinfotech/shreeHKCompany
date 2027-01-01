import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Alert, Button, Checkbox, Col, DatePicker, Form, Input, InputNumber, Modal, Popconfirm, Row, Select, Space, Table, Tabs, Tag, Tooltip } from "antd";
import { Copy, Pencil, Plus, RotateCcw, Save, Trash2 } from "lucide-react";
import dayjs from "dayjs";
import { useFetchApi, usePostApiRequest } from "../../api/ApiFunction";
import { ENDPOINTS } from "../../api/endpoints";
import { api } from "../../api/client/axiosInstance";
import useAuthUser from "../../hooks/useAuthUser";
import { toastError, toastSuccess } from "../../utils/toastNotify";

const { RangePicker } = DatePicker;
const toCents = (v) => Math.round((Number(v) || 0) * 100);
const fromCents = (c) => (c / 100).toFixed(2);

const FieldBox = ({ label, children }) => (
  <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
    <span style={{ fontSize: 11.5, fontWeight: 600, color: "#475569", lineHeight: 1.2 }}>
      {label}
    </span>
    {children}
  </div>
);

const VOUCHER_TYPES = ["Journal", "Payment", "Receipt", "Contra", "Credit Note", "Debit Note", "Expense", "Income", "Brokerage", "Sales", "Purchase"];
const emptyLine = (key) => ({ key, ledger_id: undefined, debit: 0, credit: 0, packet_ref: "", cert_no: "" });
const emptyPartyLine = (key) => ({ key, ledger_id: undefined, amount: 0 });

const DoubleEntryVoucherPanel = ({ initialMode = "Receipt", initialTab = "entry" } = {}) => {
  const authUser = useAuthUser();
  const canWriteVouchers =
    authUser?.isSuperAdmin ||
    (authUser?.permissions || []).includes("all") ||
    (authUser?.permissions || []).includes("accounting.vouchers_write");
  const canWriteLedgers =
    authUser?.isSuperAdmin ||
    (authUser?.permissions || []).includes("all") ||
    (authUser?.permissions || []).includes("accounting.ledgers_write") ||
    (authUser?.permissions || []).includes("accounting.group");

  const [quickLedgerOpen, setQuickLedgerOpen] = useState(false);
  const [quickLedgerSaving, setQuickLedgerSaving] = useState(false);
  const [quickLedgerForm] = Form.useForm();
  const [groupOptions, setGroupOptions] = useState([]);
  const [alterTarget, setAlterTarget] = useState(null);
  const [altering, setAltering] = useState(false);
  const [selectedListVoucher, setSelectedListVoucher] = useState(null);

  const [entryMode, setEntryMode] = useState(initialMode || "Receipt");
  const [prevInitialMode, setPrevInitialMode] = useState(initialMode);
  const [date, setDate] = useState(dayjs());
  const [dueDate, setDueDate] = useState(null);
  const [chequeNo, setChequeNo] = useState("");
  const [chequeDate, setChequeDate] = useState(null);
  const [bankDate, setBankDate] = useState(null);
  const [isPdc, setIsPdc] = useState(false);
  const [billRefType, setBillRefType] = useState("AGST_REF");
  const [billRefNo, setBillRefNo] = useState("");
  const [tdsSections, setTdsSections] = useState([]);
  const [tdsSectionCode, setTdsSectionCode] = useState(undefined);
  const [tdsRate, setTdsRate] = useState(null);
  const [narration, setNarration] = useState("");
  const [lines, setLines] = useState([emptyLine(1), emptyLine(2)]);
  const formBodyRef = useRef(null);
  const savingRef = useRef(false);
  const entryModeRef = useRef(entryMode);
  entryModeRef.current = entryMode;
  const [formOpenInList, setFormOpenInList] = useState(false);

  // Guided form states (Receipt, Payment, Contra, Credit Note, Debit Note)
  const [cashBankLedgerId, setCashBankLedgerId] = useState(undefined);
  const [toCashBankLedgerId, setToCashBankLedgerId] = useState(undefined);
  const [contraAmount, setContraAmount] = useState(0);
  const [partyLines, setPartyLines] = useState([emptyPartyLine(1)]);
  const [noteReturnLedgerId, setNoteReturnLedgerId] = useState(undefined);
  const [notePartyLedgerId, setNotePartyLedgerId] = useState(undefined);
  const [noteAmount, setNoteAmount] = useState(0);
  const [referenceVoucherId, setReferenceVoucherId] = useState(undefined);
  const [expIncLedgerId, setExpIncLedgerId] = useState(undefined);
  const [expIncAmount, setExpIncAmount] = useState(0);
  const [dealAmount, setDealAmount] = useState(0);
  const [brokeragePct, setBrokeragePct] = useState(0);
  const [gstHsnList, setGstHsnList] = useState([]);
  const [gstTaxable, setGstTaxable] = useState(0);
  const [gstHsnCode, setGstHsnCode] = useState(undefined);
  const [gstRate, setGstRate] = useState(0);
  const [gstPreview, setGstPreview] = useState(null);
  const [isExport, setIsExport] = useState(false);
  const [exportType, setExportType] = useState("LUT_ZERO_RATED");
  const [shippingBillNo, setShippingBillNo] = useState("");
  const [shippingBillDate, setShippingBillDate] = useState(null);

  if (initialMode && initialMode !== prevInitialMode) {
    setPrevInitialMode(initialMode);
    setEntryMode(initialMode);
    setAlterTarget(null);
    setNarration("");
    setLines([emptyLine(1), emptyLine(2)]);
    setCashBankLedgerId(undefined);
    setToCashBankLedgerId(undefined);
    setContraAmount(0);
    setPartyLines([emptyPartyLine(1)]);
    setNoteReturnLedgerId(undefined);
    setNotePartyLedgerId(undefined);
    setNoteAmount(0);
    setReferenceVoucherId(undefined);
    setExpIncLedgerId(undefined);
    setExpIncAmount(0);
    setGstTaxable(0);
    setGstHsnCode(undefined);
    setGstRate(0);
    setGstPreview(null);
  }

  useLayoutEffect(() => {
    if (!canWriteVouchers || (initialTab === "list" && !formOpenInList)) return;
    const focusFirst = () => {
      const first = formBodyRef.current?.querySelector('input:not([disabled]):not([tabindex="-1"])');
      if (first && first.offsetParent !== null) {
        first.focus();
        return true;
      }
      return false;
    };
    focusFirst();
    const raf = requestAnimationFrame(() => {
      if (!formBodyRef.current?.contains(document.activeElement)) {
        focusFirst();
      }
    });
    return () => cancelAnimationFrame(raf);
  }, [entryMode, canWriteVouchers, initialTab, formOpenInList]);

  const focusNextInForm = (fromEl) => {
    const root = formBodyRef.current;
    if (!root) return;
    const inputs = [...root.querySelectorAll('input:not([disabled]):not([type="checkbox"]):not([data-skip-enter="true"])')].filter(
      (el) => el.offsetParent !== null
    );
    const idx = inputs.indexOf(fromEl);
    if (idx >= 0 && idx + 1 < inputs.length) {
      const nextEl = inputs[idx + 1];
      nextEl.focus();
      nextEl.select?.();
    } else {
      const saveBtn = document.querySelector('button[data-tally-save="true"]');
      if (saveBtn && !saveBtn.disabled) saveBtn.focus();
    }
  };

  const handleFormKeyDown = (e) => {
    if (e.key !== "Enter") return;
    const active = document.activeElement;
    if (!active || active.tagName === "TEXTAREA") return;
    const selectWrap = active.closest?.(".ant-select");
    if (selectWrap) {
      if (selectWrap.classList.contains("ant-select-open")) {
        const obs = new MutationObserver(() => {
          if (!selectWrap.classList.contains("ant-select-open")) {
            obs.disconnect();
            focusNextInForm(active);
          }
        });
        obs.observe(selectWrap, { attributes: true, attributeFilter: ["class"] });
        setTimeout(() => obs.disconnect(), 300);
      } else {
        e.preventDefault();
        focusNextInForm(active);
      }
      return;
    }
    if (active.getAttribute("data-journal-cr") === "true") {
      e.preventDefault();
      if (active.getAttribute("data-last-journal-cr") === "true" && !totals.canSave) {
        setLines((p) => [...p, emptyLine(Date.now())]);
        setTimeout(() => {
          const root = formBodyRef.current;
          if (!root) return;
          const allSelects = [...root.querySelectorAll('input[role="combobox"]:not([disabled])')].filter((el) => el.offsetParent !== null);
          if (allSelects.length) allSelects[allSelects.length - 1].focus();
        }, 50);
        return;
      }
      // Jump directly to next row's Ledger combobox (skipping Packet Ref / Cert No)
      const root = formBodyRef.current;
      const allInputs = [...root.querySelectorAll('input:not([disabled]):not([type="checkbox"])')].filter((el) => el.offsetParent !== null);
      const curIdx = allInputs.indexOf(active);
      const nextCombo = allInputs.slice(curIdx + 1).find((el) => el.getAttribute("role") === "combobox");
      if (nextCombo) nextCombo.focus();
      else focusNextInForm(active);
      return;
    }
    if (active.tagName === "INPUT") {
      e.preventDefault();
      focusNextInForm(active);
    }
  };

  useEffect(() => {
    api.get(ENDPOINTS.accountingReport.gstHsn).then((res) => setGstHsnList(res?.data?.Data || [])).catch(() => {});
    api.get(ENDPOINTS.accountingReport.tdsSections).then((r) => setTdsSections(r?.data?.Data || [])).catch(() => {});
  }, []);

  useEffect(() => {
    if ((entryMode !== "Sales" && entryMode !== "Purchase") || !notePartyLedgerId || toCents(gstTaxable) <= 0) {
      setGstPreview(null);
      return;
    }
    api.get(ENDPOINTS.accountingReport.gstCalculate, {
      params: {
        party_ledger_id: notePartyLedgerId,
        taxable_amount: gstTaxable,
        rate: gstRate,
        is_export: entryMode === "Sales" && isExport ? 1 : 0,
        export_type: entryMode === "Sales" && isExport ? exportType : undefined,
      },
    })
      .then((res) => setGstPreview(res?.data?.Data || null))
      .catch(() => setGstPreview(null));
  }, [entryMode, notePartyLedgerId, gstTaxable, gstRate, isExport, exportType]);
  const [currencies, setCurrencies] = useState([]);
  const [currencyCode, setCurrencyCode] = useState(undefined);
  const [fxRate, setFxRate] = useState(1);

  useEffect(() => {
    api.get(ENDPOINTS.accountingReport.currency)
      .then((res) => {
        const list = res?.data?.Data || [];
        setCurrencies(list);
        const base = list.find((c) => c.is_base) || list[0];
        if (base && !currencyCode) setCurrencyCode(base.code);
      })
      .catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
    api.get(ENDPOINTS.accountingReport.tdsSections).then((r) => setTdsSections(r?.data?.Data || [])).catch(() => {});
  }, []);

  const isForeignCurrency = useMemo(() => {
    const c = currencies.find((x) => x.code === currencyCode);
    return Boolean(c && !c.is_base);
  }, [currencies, currencyCode]);

  useEffect(() => {
    if (!currencyCode || !date) return;
    api.get(ENDPOINTS.accountingReport.currencyRateLookup, {
      params: { code: currencyCode, date: date.format("YYYY-MM-DD") },
    })
      .then((res) => {
        if (res?.data?.Data?.rate) setFxRate(Number(res.data.Data.rate));
      })
      .catch(() => {});
  }, [currencyCode, date]);

  // Voucher list filters
  const [listTypeFilter, setListTypeFilter] = useState(undefined);
  const [listDateRange, setListDateRange] = useState(null);
  const [reversingId, setReversingId] = useState(null);

  // Bill allocation state (Receipt / Payment)
  const [openBills, setOpenBills] = useState([]);
  const [billAllocs, setBillAllocs] = useState({});
  const activePartyLedgerId = useMemo(
    () => (entryMode === "Receipt" || entryMode === "Payment" ? partyLines[0]?.ledger_id : undefined),
    [entryMode, partyLines]
  );

  useEffect(() => {
    if (!activePartyLedgerId || (entryMode !== "Receipt" && entryMode !== "Payment")) {
      setOpenBills([]);
      setBillAllocs({});
      return;
    }
    let cancelled = false;
    api
      .get(ENDPOINTS.accountingVoucher.openBills, {
        params: { ledger_id: activePartyLedgerId, voucher_type: entryMode },
      })
      .then((res) => {
        if (!cancelled) {
          setOpenBills(res?.data?.Data || []);
          setBillAllocs({});
        }
      })
      .catch(() => {
        if (!cancelled) setOpenBills([]);
      });
    return () => {
      cancelled = true;
    };
  }, [activePartyLedgerId, entryMode]);

  const totalPartyPayCents = useMemo(
    () => partyLines.reduce((acc, p) => acc + toCents(p.amount), 0),
    [partyLines]
  );

  const totalAllocatedCents = useMemo(
    () => Object.values(billAllocs).reduce((acc, v) => acc + toCents(v), 0),
    [billAllocs]
  );

  const autoFillOldestFirst = () => {
    let rem = totalPartyPayCents;
    const next = {};
    for (const b of openBills) {
      if (rem <= 0) break;
      const outCents = toCents(b.outstanding_amount);
      const take = Math.min(rem, outCents);
      if (take > 0) {
        next[b.voucher_id] = Number(fromCents(take));
        rem -= take;
      }
    }
    setBillAllocs(next);
  };

  const listQueryUrl = useMemo(() => {
    const qs = new URLSearchParams();
    if (listTypeFilter) qs.set("voucher_type", listTypeFilter);
    if (listDateRange?.[0]) qs.set("from", listDateRange[0].format("YYYY-MM-DD"));
    if (listDateRange?.[1]) qs.set("to", listDateRange[1].format("YYYY-MM-DD"));
    const str = qs.toString();
    return str ? `${ENDPOINTS.accountingVoucher.list}?${str}` : ENDPOINTS.accountingVoucher.list;
  }, [listTypeFilter, listDateRange]);

  const { data: ledgerRes, refetch: refetchLedgers } = useFetchApi("accLedgers", ENDPOINTS.accountingLedger.list);
  const { data: balRes, refetch: refetchBalances } = useFetchApi("accLedgerBalances", ENDPOINTS.accountingLedger.balances);
  const { data: voucherRes, isLoading, refetch } = useFetchApi(["accVouchers", listQueryUrl], listQueryUrl);
  const { mutate: saveVoucher, isPending: saving } = usePostApiRequest(
    ENDPOINTS.accountingVoucher.save,
    "accVouchers",
    { showToast: false }
  );

  const ledgers = useMemo(() => ledgerRes?.Data || [], [ledgerRes]);
  const balanceByLedgerId = useMemo(() => {
    const m = new Map();
    for (const r of balRes?.Data || []) {
      m.set(Number(r.ledger_id), r);
    }
    return m;
  }, [balRes]);

  const renderCurBal = (ledgerId) => {
    if (!ledgerId) return null;
    const b = balanceByLedgerId.get(Number(ledgerId));
    if (!b) return null;
    const dr = Number(b.closing_debit || 0);
    const cr = Number(b.closing_credit || 0);
    if (dr > 0) return <Tag color="green" style={{ margin: 0 }}>Cur Bal: {dr.toFixed(2)} Dr</Tag>;
    if (cr > 0) return <Tag color="volcano" style={{ margin: 0 }}>Cur Bal: {cr.toFixed(2)} Cr</Tag>;
    return <Tag style={{ margin: 0 }}>Cur Bal: 0.00</Tag>;
  };

  const openQuickLedgerModal = () => {
    if (!canWriteLedgers) return;
    setQuickLedgerOpen(true);
    if (!groupOptions.length) {
      api
        .get(ENDPOINTS.accountingGroup.tree)
        .then((res) => {
          const raw = res?.data?.Data;
          const list = Array.isArray(raw) ? raw : raw?.flat || [];
          setGroupOptions(list.map((g) => ({ value: g.id, label: `${g.name} (${g.nature || ""})` })));
        })
        .catch(() => {});
    }
  };

  useEffect(() => {
    if (!canWriteLedgers) return;
    const onKeyDown = (e) => {
      if (e.altKey && e.key.toLowerCase() === "c") {
        e.preventDefault();
        openQuickLedgerModal();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canWriteLedgers, groupOptions.length]);

  const handleQuickLedgerSave = async () => {
    try {
      const vals = await quickLedgerForm.validateFields();
      setQuickLedgerSaving(true);
      await api.post(ENDPOINTS.accountingLedger.save, {
        name: vals.name,
        group_id: vals.group_id,
        code: vals.code || null,
        gstin: vals.gstin || null,
        state_name: vals.state_name || null,
      });
      toastSuccess("Ledger created");
      quickLedgerForm.resetFields();
      setQuickLedgerOpen(false);
      refetchLedgers();
      refetchBalances();
    } catch (err) {
      if (err?.errorFields) return;
      toastError(err?.response?.data?.error || err?.message || "Failed to create ledger");
    } finally {
      setQuickLedgerSaving(false);
    }
  };
  const ledgerOptions = useMemo(
    () => ledgers.map((l) => ({ value: l.id, label: `${l.name} (${l.group_name})` })),
    [ledgers]
  );
  const cashBankOptions = useMemo(
    () =>
      ledgers
        .filter((l) => ["cash-in-hand", "bank accounts"].includes(String(l.group_name || "").toLowerCase()))
        .map((l) => ({ value: l.id, label: `${l.name} (${l.group_name})` })),
    [ledgers]
  );
  const partyOptions = useMemo(
    () =>
      ledgers
        .filter((l) => ["sundry debtors", "sundry creditors"].includes(String(l.group_name || "").toLowerCase()))
        .map((l) => ({ value: l.id, label: `${l.name} (${l.group_name})` })),
    [ledgers]
  );
  const paymentTargetOptions = useMemo(
    () =>
      ledgers
        .filter((l) => !["cash-in-hand", "bank accounts"].includes(String(l.group_name || "").toLowerCase()))
        .map((l) => ({ value: l.id, label: `${l.name} (${l.group_name})` })),
    [ledgers]
  );
  const salesOptions = useMemo(
    () =>
      ledgers
        .filter((l) => String(l.group_nature || "") === "Income" || String(l.group_name || "").toLowerCase() === "sales accounts")
        .map((l) => ({ value: l.id, label: `${l.name} (${l.group_name})` })),
    [ledgers]
  );
  const purchaseOptions = useMemo(
    () =>
      ledgers
        .filter((l) => String(l.group_nature || "") === "Expense" || String(l.group_name || "").toLowerCase() === "purchase accounts")
        .map((l) => ({ value: l.id, label: `${l.name} (${l.group_name})` })),
    [ledgers]
  );
  const refVoucherOptions = useMemo(
    () => (voucherRes?.Data || []).map((v) => ({ value: v.id, label: `${v.voucher_no} (${v.voucher_type})` })),
    [voucherRes]
  );

  // Build normalized entries for current mode
  const builtEntries = useMemo(() => {
    let raw = [];
    if (entryMode === "Journal") {
      raw = lines.map((l) => ({
        ledger_id: l.ledger_id,
        debit: Number(l.debit || 0),
        credit: Number(l.credit || 0),
        ...(l.packet_ref ? { packet_ref: l.packet_ref } : {}),
        ...(l.cert_no ? { cert_no: l.cert_no } : {}),
      }));
    } else if (entryMode === "Receipt") {
      const validParties = partyLines.filter((p) => p.ledger_id && toCents(p.amount) > 0);
      const totalCents = validParties.reduce((acc, p) => acc + toCents(p.amount), 0);
      if (!cashBankLedgerId || totalCents <= 0 || validParties.length !== partyLines.length) return [];
      raw = [
        { ledger_id: cashBankLedgerId, debit: Number(fromCents(totalCents)), credit: 0 },
        ...validParties.map((p) => ({ ledger_id: p.ledger_id, debit: 0, credit: Number(p.amount || 0) })),
      ];
    } else if (entryMode === "Payment") {
      const validParties = partyLines.filter((p) => p.ledger_id && toCents(p.amount) > 0);
      const totalCents = validParties.reduce((acc, p) => acc + toCents(p.amount), 0);
      if (!cashBankLedgerId || totalCents <= 0 || validParties.length !== partyLines.length) return [];
      raw = [
        ...validParties.map((p) => ({ ledger_id: p.ledger_id, debit: Number(p.amount || 0), credit: 0 })),
        { ledger_id: cashBankLedgerId, debit: 0, credit: Number(fromCents(totalCents)) },
      ];
    } else if (entryMode === "Contra") {
      if (!cashBankLedgerId || !toCashBankLedgerId || cashBankLedgerId === toCashBankLedgerId || toCents(contraAmount) <= 0) return [];
      raw = [
        { ledger_id: toCashBankLedgerId, debit: Number(contraAmount), credit: 0 },
        { ledger_id: cashBankLedgerId, debit: 0, credit: Number(contraAmount) },
      ];
    } else if (entryMode === "Credit Note") {
      if (!noteReturnLedgerId || !notePartyLedgerId || toCents(noteAmount) <= 0) return [];
      raw = [
        { ledger_id: noteReturnLedgerId, debit: Number(noteAmount), credit: 0 },
        { ledger_id: notePartyLedgerId, debit: 0, credit: Number(noteAmount) },
      ];
    } else if (entryMode === "Debit Note") {
      if (!notePartyLedgerId || !noteReturnLedgerId || toCents(noteAmount) <= 0) return [];
      raw = [
        { ledger_id: notePartyLedgerId, debit: Number(noteAmount), credit: 0 },
        { ledger_id: noteReturnLedgerId, debit: 0, credit: Number(noteAmount) },
      ];
    } else if (entryMode === "Expense") {
      if (!expIncLedgerId || !cashBankLedgerId || toCents(expIncAmount) <= 0) return [];
      raw = [
        { ledger_id: expIncLedgerId, debit: Number(expIncAmount), credit: 0 },
        { ledger_id: cashBankLedgerId, debit: 0, credit: Number(expIncAmount) },
      ];
    } else if (entryMode === "Income") {
      if (!cashBankLedgerId || !expIncLedgerId || toCents(expIncAmount) <= 0) return [];
      raw = [
        { ledger_id: cashBankLedgerId, debit: Number(expIncAmount), credit: 0 },
        { ledger_id: expIncLedgerId, debit: 0, credit: Number(expIncAmount) },
      ];
    } else if (entryMode === "Brokerage") {
      if (!expIncLedgerId || !notePartyLedgerId || toCents(expIncAmount) <= 0) return [];
      raw = [
        { ledger_id: expIncLedgerId, debit: Number(expIncAmount), credit: 0 },
        { ledger_id: notePartyLedgerId, debit: 0, credit: Number(expIncAmount) },
      ];
    } else if (entryMode === "Sales") {
      if (!notePartyLedgerId || !noteReturnLedgerId || toCents(gstTaxable) <= 0) return [];
      const grand = gstPreview ? Number(gstPreview.grand_total) : Number(gstTaxable);
      raw = [
        { ledger_id: notePartyLedgerId, debit: grand, credit: 0 },
        { ledger_id: noteReturnLedgerId, debit: 0, credit: grand },
      ];
    } else if (entryMode === "Purchase") {
      if (!notePartyLedgerId || !noteReturnLedgerId || toCents(gstTaxable) <= 0) return [];
      const grand = gstPreview ? Number(gstPreview.grand_total) : Number(gstTaxable);
      raw = [
        { ledger_id: noteReturnLedgerId, debit: grand, credit: 0 },
        { ledger_id: notePartyLedgerId, debit: 0, credit: grand },
      ];
    }

    if (!isForeignCurrency || !raw.length) return raw;
    const rate = Number(fxRate || 1);
    return raw.map((e) => {
      const fAmt = Number(e.debit || 0) > 0 ? Number(e.debit) : Number(e.credit || 0);
      const baseCents = Math.round(fAmt * rate * 100);
      return {
        ledger_id: e.ledger_id,
        debit: Number(e.debit || 0) > 0 ? Number(fromCents(baseCents)) : 0,
        credit: Number(e.credit || 0) > 0 ? Number(fromCents(baseCents)) : 0,
        currency: currencyCode,
        fx_rate: rate,
        foreign_amount: fAmt,
        ...(e.packet_ref ? { packet_ref: e.packet_ref } : {}),
        ...(e.cert_no ? { cert_no: e.cert_no } : {}),
      };
    });
  }, [entryMode, lines, cashBankLedgerId, toCashBankLedgerId, contraAmount, partyLines, noteReturnLedgerId, notePartyLedgerId, noteAmount, expIncLedgerId, expIncAmount, isForeignCurrency, currencyCode, fxRate, gstPreview, gstTaxable]);

  const totals = useMemo(() => {
    let drCents = 0;
    let crCents = 0;
    let validLines = 0;
    for (const l of builtEntries) {
      const d = toCents(l.debit);
      const c = toCents(l.credit);
      drCents += d;
      crCents += c;
      if (l.ledger_id && ((d > 0 && c === 0) || (c > 0 && d === 0))) validLines += 1;
    }
    const diffCents = drCents - crCents;
    const canSave = builtEntries.length >= 2 && validLines === builtEntries.length && drCents > 0 && diffCents === 0 && Boolean(date);
    let disabledReason = "";
    if (!date) disabledReason = "Select voucher date";
    else if (["Receipt", "Payment"].includes(entryMode) && (!cashBankLedgerId || !partyLines.some((p) => p.ledger_id && Number(p.amount) > 0))) {
      disabledReason = "Select Cash/Bank and Party with amount > 0";
    } else if (["Sales", "Purchase"].includes(entryMode) && (!notePartyLedgerId || !noteReturnLedgerId || toCents(gstTaxable) <= 0)) {
      disabledReason = "Select Party, Sales/Purchase ledger, and taxable amount > 0";
    } else if (entryMode === "Contra" && (!cashBankLedgerId || !toCashBankLedgerId || toCents(contraAmount) <= 0)) {
      disabledReason = "Select Source, Destination Cash/Bank, and amount > 0";
    } else if (["Credit Note", "Debit Note"].includes(entryMode) && (!noteReturnLedgerId || !notePartyLedgerId || toCents(noteAmount) <= 0)) {
      disabledReason = "Select Return ledger, Party, and amount > 0";
    } else if (["Expense", "Income", "Brokerage"].includes(entryMode) && (!expIncLedgerId || !(entryMode === "Brokerage" ? notePartyLedgerId : cashBankLedgerId) || toCents(expIncAmount) <= 0)) {
      disabledReason = "Select both ledgers and amount > 0";
    } else if (diffCents !== 0) {
      disabledReason = `Unbalanced: Dr ${fromCents(drCents)} != Cr ${fromCents(crCents)}`;
    } else if (!canSave) {
      disabledReason = "Enter at least 2 valid lines with Dr = Cr > 0";
    }
    return { drCents, crCents, diffCents, canSave, disabledReason };
  }, [builtEntries, date, entryMode, cashBankLedgerId, partyLines, notePartyLedgerId, noteReturnLedgerId, gstTaxable, toCashBankLedgerId, contraAmount, noteAmount, expIncLedgerId, expIncAmount]);

  const loadVoucherIntoForm = (r, { isAlter = false } = {}) => {
    if (!r) return;
    setFormOpenInList(true);
    const ents = r.entries || [];
    setAlterTarget(isAlter ? { id: r.id, voucher_no: r.voucher_no } : null);
    setDate(isAlter && r.date ? dayjs(r.date) : dayjs());
    setNarration(r.narration || "");
    setReferenceVoucherId(undefined);
    setBillAllocs({});
    setShippingBillNo("");
    setShippingBillDate(null);

    const drEnts = ents.filter((e) => Number(e.debit || 0) > 0);
    const crEnts = ents.filter((e) => Number(e.credit || 0) > 0);

    if (r.voucher_type === "Receipt" && drEnts.length === 1 && crEnts.length >= 1) {
      setEntryMode("Receipt");
      setCashBankLedgerId(drEnts[0].ledger_id);
      setPartyLines(crEnts.map((e, idx) => ({ key: Date.now() + idx, ledger_id: e.ledger_id, amount: Number(e.credit || 0) })));
    } else if (r.voucher_type === "Payment" && crEnts.length === 1 && drEnts.length >= 1) {
      setEntryMode("Payment");
      setCashBankLedgerId(crEnts[0].ledger_id);
      setPartyLines(drEnts.map((e, idx) => ({ key: Date.now() + idx, ledger_id: e.ledger_id, amount: Number(e.debit || 0) })));
    } else if (r.voucher_type === "Contra" && drEnts.length === 1 && crEnts.length === 1) {
      setEntryMode("Contra");
      setCashBankLedgerId(crEnts[0].ledger_id);
      setToCashBankLedgerId(drEnts[0].ledger_id);
      setContraAmount(Number(drEnts[0].debit || 0));
    } else {
      setEntryMode("Journal");
      setLines(
        ents.length >= 2
          ? ents.map((e, idx) => ({
              key: Date.now() + idx,
              ledger_id: e.ledger_id,
              debit: Number(e.debit || 0),
              credit: Number(e.credit || 0),
              packet_ref: "",
              cert_no: "",
            }))
          : [emptyLine(Date.now()), emptyLine(Date.now() + 1)]
      );
    }
    toastSuccess(isAlter ? `Loaded ${r.voucher_no} for Alter` : `Duplicated ${r.voucher_no} into new draft`);
  };

  useEffect(() => {
    if (!canWriteVouchers) return;
    const onAlt2 = (e) => {
      if (e.altKey && e.key === "2") {
        const target = selectedListVoucher || (voucherRes?.Data || [])[0];
        if (target) {
          e.preventDefault();
          loadVoucherIntoForm(target, { isAlter: false });
        }
      }
    };
    window.addEventListener("keydown", onAlt2);
    return () => window.removeEventListener("keydown", onAlt2);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canWriteVouchers, selectedListVoucher, voucherRes]);

  useEffect(() => {
    if (!canWriteVouchers) return;
    const onShortcut = (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "a") {
        const tag = (document.activeElement?.tagName || "").toLowerCase();
        if (tag === "textarea") return;
        const btn = document.querySelector('button[data-tally-save="true"]');
        if (btn) {
          e.preventDefault();
          if (!btn.disabled) btn.click();
        }
      } else if (e.key === "Escape" && alterTarget) {
        setAlterTarget(null);
        setFormOpenInList(false);
      }
    };
    window.addEventListener("keydown", onShortcut);
    return () => window.removeEventListener("keydown", onShortcut);
  }, [canWriteVouchers, alterTarget]);

  const handleSave = async () => {
    if (savingRef.current || saving || altering || !totals.canSave) return;
    savingRef.current = true;
    const savedMode = entryMode;
    let allocPayload = [];
    if (entryMode === "Receipt" || entryMode === "Payment") {
      if (billRefType === "AGST_REF") {
        allocPayload = Object.entries(billAllocs)
          .map(([billId, amt]) => ({ bill_voucher_id: Number(billId), ref_type: "AGST_REF", amount: Number(amt || 0) }))
          .filter((a) => a.amount > 0);
      } else if (totalPartyPayCents > 0) {
        allocPayload = [{ ref_type: billRefType, bill_ref_no: billRefNo.trim() || null, amount: Number(fromCents(totalPartyPayCents)) }];
      }
    }
    const payload = {
      voucher_type: entryMode,
      date: date.format("YYYY-MM-DD"),
      ...((entryMode === "Sales" || entryMode === "Purchase") && dueDate ? { due_date: dueDate.format("YYYY-MM-DD") } : {}),
      ...((entryMode === "Receipt" || entryMode === "Payment") && chequeNo.trim()
        ? {
            cheque_no: chequeNo.trim(),
            cheque_date: chequeDate ? chequeDate.format("YYYY-MM-DD") : date.format("YYYY-MM-DD"),
            ...(bankDate ? { bank_date: bankDate.format("YYYY-MM-DD") } : {}),
            is_pdc: isPdc,
          }
        : {}),
      narration,
      ...(referenceVoucherId && (entryMode === "Credit Note" || entryMode === "Debit Note")
        ? { reference_voucher_id: referenceVoucherId }
        : {}),
      ...(allocPayload.length ? { allocations: allocPayload } : {}),
      ...((["Payment", "Receipt", "Sales", "Purchase"].includes(entryMode)) && (tdsSectionCode || (tdsRate != null && Number(tdsRate) > 0))
        ? {
            tds_tcs: {
              type: ["Payment", "Receipt"].includes(entryMode) ? "TDS" : "TCS",
              ...(tdsSectionCode ? { section_code: tdsSectionCode } : {}),
              ...(tdsRate != null ? { rate: Number(tdsRate) } : {}),
              gross_amount: ["Payment", "Receipt"].includes(entryMode)
                ? Number(fromCents(totalPartyPayCents))
                : Number(gstPreview ? gstPreview.grand_total : gstTaxable),
              party_ledger_id: ["Payment", "Receipt"].includes(entryMode) ? partyLines[0]?.ledger_id : notePartyLedgerId,
              counter_ledger_id: ["Payment", "Receipt"].includes(entryMode) ? cashBankLedgerId : noteReturnLedgerId,
            },
          }
        : {}),
      ...((entryMode === "Sales" || entryMode === "Purchase") && (Number(gstRate || 0) > 0 || (entryMode === "Sales" && isExport))
        ? {
            gst_tax: {
              party_ledger_id: notePartyLedgerId,
              base_ledger_id: noteReturnLedgerId,
              taxable_amount: Number(gstTaxable),
              hsn_code: gstHsnCode || null,
              rate: Number(gstRate),
              ...(entryMode === "Sales" && isExport
                ? {
                    is_export: true,
                    export_type: exportType,
                    shipping_bill_no: shippingBillNo || null,
                    shipping_bill_date: shippingBillDate ? shippingBillDate.format("YYYY-MM-DD") : null,
                  }
                : {}),
            },
          }
        : { entries: builtEntries }),
    };

    const resetFormAfterPost = () => {
      setAlterTarget(null);
      setNarration("");
      setLines([emptyLine(Date.now()), emptyLine(Date.now() + 1)]);
      setPartyLines([emptyPartyLine(Date.now())]);
      setContraAmount(0);
      setNoteAmount(0);
      setExpIncAmount(0);
      setReferenceVoucherId(undefined);
      setBillAllocs({});
      setDueDate(null);
      setChequeNo("");
      setChequeDate(null);
      setBankDate(null);
      setIsPdc(false);
      setBillRefType("AGST_REF");
      setBillRefNo("");
      setTdsSectionCode(undefined);
      setTdsRate(null);
      setFormOpenInList(false);
      refetch();
      refetchBalances();
    };

    if (alterTarget) {
      setAltering(true);
      try {
        const res = await api.post(ENDPOINTS.accountingVoucher.alter(alterTarget.id), payload);
        toastSuccess(res?.data?.message || "Voucher altered");
        resetFormAfterPost();
      } catch (err) {
        toastError(err?.response?.data?.error || err?.message || "Failed to alter voucher");
      } finally {
        savingRef.current = false;
        setAltering(false);
      }
      return;
    }

    saveVoucher(payload, {
      onSuccess: (res) => {
        savingRef.current = false;
        toastSuccess(res?.message || "Voucher posted");
        if (entryModeRef.current === savedMode) {
          resetFormAfterPost();
        } else {
          refetch();
          refetchBalances();
        }
      },
      onError: (err) => {
        savingRef.current = false;
        toastError(err?.response?.data?.error || err?.message || "Failed to post voucher");
      },
    });
  };

  const handleReverse = async (id) => {
    setReversingId(id);
    try {
      const res = await api.post(ENDPOINTS.accountingVoucher.reverse(id), {});
      toastSuccess(res?.data?.message || "Voucher reversed");
      refetch();
      refetchBalances();
    } catch (err) {
      toastError(err?.response?.data?.error || err?.message || "Failed to reverse voucher");
    } finally {
      setReversingId(null);
    }
  };

  const updateLine = (key, field, value) => {
    setLines((prev) =>
      prev.map((l) => {
        if (l.key !== key) return l;
        if (field === "debit" && Number(value) > 0) return { ...l, debit: value, credit: 0 };
        if (field === "credit" && Number(value) > 0) return { ...l, credit: value, debit: 0 };
        return { ...l, [field]: value };
      })
    );
  };

  const voucherColumns = [
    { title: "Voucher No", dataIndex: "voucher_no", key: "voucher_no", width: 115 },
    { title: "Type", dataIndex: "voucher_type", key: "voucher_type", width: 110 },
    { title: "Date", dataIndex: "date", key: "date", width: 110, render: (v) => (v ? dayjs(v).format("DD-MM-YYYY") : "-") },
    { title: "Narration", dataIndex: "narration", key: "narration", render: (v) => v || "-" },
    {
      title: "Amount",
      key: "amount",
      align: "right",
      width: 115,
      render: (_, r) => (r.entries || []).reduce((acc, e) => acc + Number(e.debit || 0), 0).toFixed(2),
    },
    {
      title: "Status",
      dataIndex: "status",
      key: "status",
      width: 145,
      render: (v, r) => (
        <Space size={4} wrap>
          <Tag color={v === "REVERSED" ? "red" : "green"}>{v}</Tag>
          {r.alter_of_voucher_id ? <Tag color="blue">Altered #{r.alter_of_voucher_id}</Tag> : null}
        </Space>
      ),
    },
    {
      title: "Action",
      key: "action",
      width: 230,
      align: "center",
      render: (_, r) =>
        canWriteVouchers ? (
          <Space size={4}>
            {!r.source_table && r.status === "POSTED" && !r.is_reversal ? (
              <Button size="small" icon={<Pencil size={12} />} onClick={() => loadVoucherIntoForm(r, { isAlter: true })}>
                Alter
              </Button>
            ) : null}
            <Button size="small" icon={<Copy size={12} />} onClick={() => loadVoucherIntoForm(r, { isAlter: false })}>
              Duplicate
            </Button>
            {r.status === "POSTED" ? (
              <Popconfirm title={`Reverse ${r.voucher_no}?`} onConfirm={() => handleReverse(r.id)}>
                <Button size="small" icon={<RotateCcw size={13} />} loading={reversingId === r.id}>
                  Reverse
                </Button>
              </Popconfirm>
            ) : null}
          </Space>
        ) : (
          "-"
        ),
    },
  ];

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      {canWriteVouchers && (initialTab !== "list" || formOpenInList) ? (
        <div style={{ background: "#fff", padding: 16, borderRadius: 10, border: "1px solid #e5e7eb" }}>
          {alterTarget ? (
            <Alert
              style={{ marginBottom: 10 }}
              type="warning"
              showIcon
              message={`Altering Voucher ${alterTarget.voucher_no} — saving will reverse the original and post a new voucher`}
              action={
                <Button size="small" onClick={() => { setAlterTarget(null); setFormOpenInList(false); }}>
                  Cancel Alter
                </Button>
              }
            />
          ) : null}
          <Tabs
            size="small"
            activeKey={entryMode}
            onChange={setEntryMode}
            items={VOUCHER_TYPES.map((t) => ({ key: t, label: t }))}
          />

          <Row gutter={[12, 10]} align="bottom" style={{ marginBottom: 14 }}>
            <Col xs={12} sm={6} md={4}>
              <FieldBox label="Voucher Date">
                <DatePicker style={{ width: "100%" }} value={date} onChange={setDate} format="DD-MM-YYYY" allowClear={false} />
              </FieldBox>
            </Col>
            {(entryMode === "Sales" || entryMode === "Purchase") && (
              <Col xs={12} sm={6} md={4}>
                <FieldBox label="Due Date (Optional)">
                  <DatePicker style={{ width: "100%" }} placeholder="Due Date" value={dueDate} onChange={setDueDate} format="DD-MM-YYYY" />
                </FieldBox>
              </Col>
            )}
            <Col xs={12} sm={6} md={3}>
              <FieldBox label="Currency">
                <Select
                  placeholder="Currency"
                  style={{ width: "100%" }}
                  value={currencyCode}
                  onChange={setCurrencyCode}
                  options={currencies.map((c) => ({ value: c.code, label: c.is_base ? `${c.code} (Base)` : c.code }))}
                />
              </FieldBox>
            </Col>
            {isForeignCurrency && (
              <Col xs={12} sm={6} md={4}>
                <FieldBox label="FX Rate">
                  <InputNumber min={0.000001} precision={6} value={fxRate} onChange={(v) => setFxRate(v || 1)} style={{ width: "100%" }} />
                </FieldBox>
              </Col>
            )}
            <Col flex="1 1 220px">
              <FieldBox label="Narration / Remarks">
                <Input placeholder="Narration / remarks" value={narration} onChange={(e) => setNarration(e.target.value)} style={{ width: "100%" }} />
              </FieldBox>
            </Col>
            {canWriteLedgers && (
              <Col flex="none">
                <Button icon={<Plus size={14} />} onClick={openQuickLedgerModal}>
                  Alt+C: New Ledger
                </Button>
              </Col>
            )}
          </Row>

          <div ref={formBodyRef} onKeyDownCapture={handleFormKeyDown}>
          {entryMode === "Journal" ? (
            <>
              <div style={{ marginBottom: 8 }}>
                <Button tabIndex={-1} size="small" icon={<Plus size={14} />} onClick={() => setLines((p) => [...p, emptyLine(Date.now())])}>
                  Add Line
                </Button>
              </div>
              <Table
                size="small"
                pagination={false}
                rowKey="key"
                dataSource={lines}
                columns={[
                  {
                    title: "Ledger",
                    key: "ledger",
                    render: (_, r) => (
                      <Space direction="vertical" size={2} style={{ width: "100%" }}>
                        <Select showSearch optionFilterProp="label" style={{ width: "100%" }} placeholder="Select Ledger" value={r.ledger_id} options={ledgerOptions} onChange={(v) => updateLine(r.key, "ledger_id", v)} />
                        {renderCurBal(r.ledger_id)}
                      </Space>
                    ),
                  },
                  {
                    title: "Debit (Dr)",
                    key: "debit",
                    width: 160,
                    render: (_, r) => <InputNumber min={0} precision={2} style={{ width: "100%" }} value={r.debit} onChange={(v) => updateLine(r.key, "debit", v || 0)} />,
                  },
                  {
                    title: "Credit (Cr)",
                    key: "credit",
                    width: 140,
                    render: (_, r, idx) => (
                      <InputNumber
                        min={0}
                        precision={2}
                        style={{ width: "100%" }}
                        data-journal-cr="true"
                        data-last-journal-cr={idx === lines.length - 1 ? "true" : undefined}
                        value={r.credit}
                        onChange={(v) => updateLine(r.key, "credit", v || 0)}
                      />
                    ),
                  },
                  {
                    title: "Packet Ref",
                    key: "packet_ref",
                    width: 130,
                    render: (_, r) => <Input data-skip-enter="true" size="small" placeholder="Packet" value={r.packet_ref} onChange={(e) => updateLine(r.key, "packet_ref", e.target.value)} />,
                  },
                  {
                    title: "Cert No",
                    key: "cert_no",
                    width: 130,
                    render: (_, r) => <Input data-skip-enter="true" size="small" placeholder="GIA/IGI" value={r.cert_no} onChange={(e) => updateLine(r.key, "cert_no", e.target.value)} />,
                  },
                  {
                    title: "",
                    key: "act",
                    width: 50,
                    render: (_, r) => <Button tabIndex={-1} size="small" type="text" danger disabled={lines.length <= 2} icon={<Trash2 size={14} />} onClick={() => setLines((p) => p.filter((x) => x.key !== r.key))} />,
                  },
                ]}
              />
            </>
          ) : null}

          {entryMode === "Receipt" || entryMode === "Payment" ? (
            <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              <Row gutter={[12, 10]} align="bottom">
                <Col xs={24} sm={14} md={10}>
                  <FieldBox label={entryMode === "Receipt" ? "Deposit To (Cash/Bank — Dr)" : "Paid From (Cash/Bank — Cr)"}>
                    <Select
                      showSearch
                      optionFilterProp="label"
                      style={{ width: "100%" }}
                      placeholder={entryMode === "Receipt" ? "Select Cash/Bank" : "Select Cash/Bank"}
                      value={cashBankLedgerId}
                      options={cashBankOptions}
                      onChange={setCashBankLedgerId}
                    />
                  </FieldBox>
                  {cashBankLedgerId ? <div style={{ marginTop: 4 }}>{renderCurBal(cashBankLedgerId)}</div> : null}
                </Col>
                <Col flex="none">
                  <Button icon={<Plus size={14} />} onClick={() => setPartyLines((p) => [...p, emptyPartyLine(Date.now())])}>
                    Add {entryMode === "Receipt" ? "Party" : "Party/Expense"} Line
                  </Button>
                </Col>
              </Row>
              <Table
                size="small"
                pagination={false}
                rowKey="key"
                dataSource={partyLines}
                columns={[
                  {
                    title: entryMode === "Receipt" ? "Party Ledger (Cr)" : "Party / Expense Ledger (Dr)",
                    key: "ledger",
                    render: (_, r) => (
                      <Space direction="vertical" size={2} style={{ width: "100%" }}>
                        <Select
                          showSearch
                          optionFilterProp="label"
                          style={{ width: "100%" }}
                          placeholder="Select Ledger"
                          value={r.ledger_id}
                          options={entryMode === "Receipt" ? partyOptions : paymentTargetOptions}
                          popupMatchSelectWidth={false}
                          onChange={(v) => setPartyLines((p) => p.map((x) => (x.key === r.key ? { ...x, ledger_id: v } : x)))}
                        />
                        {renderCurBal(r.ledger_id)}
                      </Space>
                    ),
                  },
                  {
                    title: "Amount",
                    key: "amount",
                    width: 180,
                    render: (_, r) => (
                      <InputNumber
                        min={0}
                        precision={2}
                        style={{ width: "100%" }}
                        value={r.amount}
                        onChange={(v) => setPartyLines((p) => p.map((x) => (x.key === r.key ? { ...x, amount: v || 0 } : x)))}
                      />
                    ),
                  },
                  {
                    title: "",
                    key: "act",
                    width: 50,
                    render: (_, r) => (
                      <Button size="small" type="text" danger disabled={partyLines.length <= 1} icon={<Trash2 size={14} />} onClick={() => setPartyLines((p) => p.filter((x) => x.key !== r.key))} />
                    ),
                  },
                ]}
              />
            </div>
          ) : null}

          {entryMode === "Contra" ? (
            <Row gutter={[12, 10]} align="top">
              <Col xs={24} sm={12} md={9}>
                <FieldBox label="From Cash/Bank (Cr)">
                  <Select showSearch optionFilterProp="label" style={{ width: "100%" }} placeholder="Select Source Account" value={cashBankLedgerId} options={cashBankOptions} onChange={setCashBankLedgerId} />
                </FieldBox>
                {cashBankLedgerId ? <div style={{ marginTop: 4 }}>{renderCurBal(cashBankLedgerId)}</div> : null}
              </Col>
              <Col xs={24} sm={12} md={9}>
                <FieldBox label="To Cash/Bank (Dr)">
                  <Select showSearch optionFilterProp="label" style={{ width: "100%" }} placeholder="Select Destination Account" value={toCashBankLedgerId} options={cashBankOptions} onChange={setToCashBankLedgerId} />
                </FieldBox>
                {toCashBankLedgerId ? <div style={{ marginTop: 4 }}>{renderCurBal(toCashBankLedgerId)}</div> : null}
              </Col>
              <Col xs={24} sm={12} md={6}>
                <FieldBox label="Amount">
                  <InputNumber min={0} precision={2} style={{ width: "100%" }} placeholder="0.00" value={contraAmount} onChange={(v) => setContraAmount(v || 0)} />
                </FieldBox>
              </Col>
            </Row>
          ) : null}

          {entryMode === "Credit Note" || entryMode === "Debit Note" ? (
            <Row gutter={[12, 10]} align="top">
              <Col xs={24} sm={12} md={7}>
                <FieldBox label={entryMode === "Credit Note" ? "Sales Account (Dr)" : "Purchase Account (Cr)"}>
                  <Select
                    showSearch
                    optionFilterProp="label"
                    style={{ width: "100%" }}
                    placeholder={entryMode === "Credit Note" ? "Select Sales Account" : "Select Purchase Account"}
                    value={noteReturnLedgerId}
                    options={entryMode === "Credit Note" ? salesOptions : purchaseOptions}
                    onChange={setNoteReturnLedgerId}
                  />
                </FieldBox>
                {noteReturnLedgerId ? <div style={{ marginTop: 4 }}>{renderCurBal(noteReturnLedgerId)}</div> : null}
              </Col>
              <Col xs={24} sm={12} md={7}>
                <FieldBox label={entryMode === "Credit Note" ? "Party Ledger (Cr)" : "Party Ledger (Dr)"}>
                  <Select
                    showSearch
                    optionFilterProp="label"
                    style={{ width: "100%" }}
                    placeholder="Select Party Ledger"
                    value={notePartyLedgerId}
                    options={partyOptions}
                    popupMatchSelectWidth={false}
                    onChange={setNotePartyLedgerId}
                  />
                </FieldBox>
                {notePartyLedgerId ? <div style={{ marginTop: 4 }}>{renderCurBal(notePartyLedgerId)}</div> : null}
              </Col>
              <Col xs={12} sm={8} md={4}>
                <FieldBox label="Amount">
                  <InputNumber min={0} precision={2} style={{ width: "100%" }} placeholder="0.00" value={noteAmount} onChange={(v) => setNoteAmount(v || 0)} />
                </FieldBox>
              </Col>
              <Col xs={12} sm={16} md={6}>
                <FieldBox label="Original Voucher (Optional)">
                  <Select
                    allowClear
                    showSearch
                    optionFilterProp="label"
                    style={{ width: "100%" }}
                    placeholder="Select Voucher"
                    value={referenceVoucherId}
                    options={refVoucherOptions}
                    onChange={setReferenceVoucherId}
                  />
                </FieldBox>
              </Col>
            </Row>
          ) : null}

          {(entryMode === "Expense" || entryMode === "Income") ? (
            <Row gutter={[12, 10]} align="top">
              <Col xs={24} sm={12} md={9}>
                <FieldBox label={entryMode === "Expense" ? "Expense Ledger (Dr)" : "Income Ledger (Cr)"}>
                  <Select
                    showSearch
                    optionFilterProp="label"
                    style={{ width: "100%" }}
                    placeholder={entryMode === "Expense" ? "Select Expense Ledger" : "Select Income Ledger"}
                    value={expIncLedgerId}
                    options={entryMode === "Expense" ? purchaseOptions : salesOptions}
                    onChange={setExpIncLedgerId}
                  />
                </FieldBox>
                {expIncLedgerId ? <div style={{ marginTop: 4 }}>{renderCurBal(expIncLedgerId)}</div> : null}
              </Col>
              <Col xs={24} sm={12} md={9}>
                <FieldBox label={entryMode === "Expense" ? "Cash/Bank Account (Cr)" : "Cash/Bank Account (Dr)"}>
                  <Select
                    showSearch
                    optionFilterProp="label"
                    style={{ width: "100%" }}
                    placeholder="Select Cash/Bank Account"
                    value={cashBankLedgerId}
                    options={cashBankOptions}
                    onChange={setCashBankLedgerId}
                  />
                </FieldBox>
                {cashBankLedgerId ? <div style={{ marginTop: 4 }}>{renderCurBal(cashBankLedgerId)}</div> : null}
              </Col>
              <Col xs={24} sm={12} md={6}>
                <FieldBox label="Amount">
                  <InputNumber min={0} precision={2} style={{ width: "100%" }} placeholder="0.00" value={expIncAmount} onChange={(v) => setExpIncAmount(v || 0)} />
                </FieldBox>
              </Col>
            </Row>
          ) : null}

          {entryMode === "Brokerage" ? (
            <Row gutter={[12, 10]} align="top">
              <Col xs={24} sm={12} md={6}>
                <FieldBox label="Brokerage Expense (Dr)">
                  <Select
                    showSearch
                    optionFilterProp="label"
                    style={{ width: "100%" }}
                    placeholder="Select Expense Ledger"
                    value={expIncLedgerId}
                    options={purchaseOptions}
                    onChange={setExpIncLedgerId}
                  />
                </FieldBox>
              </Col>
              <Col xs={24} sm={12} md={6}>
                <FieldBox label="Broker Ledger (Cr)">
                  <Select
                    showSearch
                    optionFilterProp="label"
                    style={{ width: "100%" }}
                    placeholder="Select Broker Ledger"
                    value={notePartyLedgerId}
                    options={partyOptions}
                    popupMatchSelectWidth={false}
                    onChange={setNotePartyLedgerId}
                  />
                </FieldBox>
              </Col>
              <Col xs={12} sm={8} md={4}>
                <FieldBox label="Deal Amount">
                  <InputNumber
                    min={0}
                    precision={2}
                    style={{ width: "100%" }}
                    placeholder="0.00"
                    value={dealAmount}
                    onChange={(v) => {
                      const da = Number(v || 0);
                      setDealAmount(da);
                      if (da > 0 && brokeragePct > 0) setExpIncAmount(Number(((da * brokeragePct) / 100).toFixed(2)));
                    }}
                  />
                </FieldBox>
              </Col>
              <Col xs={12} sm={8} md={4}>
                <FieldBox label="Brokerage %">
                  <InputNumber
                    min={0}
                    max={100}
                    precision={2}
                    style={{ width: "100%" }}
                    placeholder="0.00"
                    value={brokeragePct}
                    onChange={(v) => {
                      const pct = Number(v || 0);
                      setBrokeragePct(pct);
                      if (dealAmount > 0 && pct > 0) setExpIncAmount(Number(((dealAmount * pct) / 100).toFixed(2)));
                    }}
                  />
                </FieldBox>
              </Col>
              <Col xs={24} sm={8} md={4}>
                <FieldBox label="Brokerage Amount">
                  <InputNumber min={0} precision={2} style={{ width: "100%" }} placeholder="0.00" value={expIncAmount} onChange={(v) => setExpIncAmount(v || 0)} />
                </FieldBox>
              </Col>
            </Row>
          ) : null}

          {(entryMode === "Sales" || entryMode === "Purchase") ? (
            <Space direction="vertical" size={10} style={{ width: "100%" }}>
              <Row gutter={[12, 10]} align="top">
                <Col xs={24} sm={12} md={6}>
                  <FieldBox label={entryMode === "Sales" ? "Customer (Dr)" : "Supplier (Cr)"}>
                    <Select
                      showSearch
                      optionFilterProp="label"
                      style={{ width: "100%" }}
                      placeholder={entryMode === "Sales" ? "Select Customer" : "Select Supplier"}
                      value={notePartyLedgerId}
                      options={partyOptions}
                      popupMatchSelectWidth={false}
                      onChange={setNotePartyLedgerId}
                    />
                  </FieldBox>
                  {notePartyLedgerId ? <div style={{ marginTop: 4 }}>{renderCurBal(notePartyLedgerId)}</div> : null}
                </Col>
                <Col xs={24} sm={12} md={6}>
                  <FieldBox label={entryMode === "Sales" ? "Sales Ledger (Cr)" : "Purchase Ledger (Dr)"}>
                    <Select
                      showSearch
                      optionFilterProp="label"
                      style={{ width: "100%" }}
                      placeholder={entryMode === "Sales" ? "Select Sales Ledger" : "Select Purchase Ledger"}
                      value={noteReturnLedgerId}
                      options={entryMode === "Sales" ? salesOptions : purchaseOptions}
                      onChange={setNoteReturnLedgerId}
                    />
                  </FieldBox>
                  {noteReturnLedgerId ? <div style={{ marginTop: 4 }}>{renderCurBal(noteReturnLedgerId)}</div> : null}
                </Col>
                <Col xs={24} sm={8} md={4}>
                  <FieldBox label="HSN (Optional)">
                    <Select
                      allowClear
                      showSearch
                      optionFilterProp="label"
                      style={{ width: "100%" }}
                      placeholder="Select HSN"
                      value={gstHsnCode}
                      options={gstHsnList.map((h) => ({ value: h.hsn_code, label: `${h.hsn_code} (${h.default_rate}%)` }))}
                      onChange={(code) => {
                        setGstHsnCode(code);
                        const hit = gstHsnList.find((h) => h.hsn_code === code);
                        if (hit) setGstRate(Number(hit.default_rate || 0));
                      }}
                    />
                  </FieldBox>
                </Col>
                <Col xs={12} sm={8} md={4}>
                  <FieldBox label="Taxable Amount">
                    <InputNumber min={0} precision={2} value={gstTaxable} onChange={(v) => setGstTaxable(v || 0)} style={{ width: "100%" }} placeholder="0.00" />
                  </FieldBox>
                </Col>
                <Col xs={12} sm={8} md={4}>
                  <FieldBox label="GST %">
                    <InputNumber min={0} max={100} precision={2} value={gstRate} onChange={(v) => setGstRate(v || 0)} style={{ width: "100%" }} placeholder="0.00" />
                  </FieldBox>
                </Col>
              </Row>
              {entryMode === "Sales" && (
                <Row gutter={[12, 10]} align="middle">
                  <Col flex="none">
                    <Checkbox checked={isExport} onChange={(e) => setIsExport(e.target.checked)}>Export Invoice</Checkbox>
                  </Col>
                  {isExport && (
                    <>
                      <Col xs={24} sm={8} md={6}>
                        <FieldBox label="Export Type">
                          <Select
                            style={{ width: "100%" }}
                            value={exportType}
                            onChange={setExportType}
                            options={[
                              { value: "LUT_ZERO_RATED", label: "LUT (Zero-Rated)" },
                              { value: "WITH_PAYMENT", label: "With Payment (IGST)" },
                            ]}
                          />
                        </FieldBox>
                      </Col>
                      <Col xs={12} sm={8} md={5}>
                        <FieldBox label="Shipping Bill No">
                          <Input placeholder="Shipping Bill No" value={shippingBillNo} onChange={(e) => setShippingBillNo(e.target.value)} style={{ width: "100%" }} />
                        </FieldBox>
                      </Col>
                      <Col xs={12} sm={8} md={4}>
                        <FieldBox label="SB Date">
                          <DatePicker placeholder="SB Date" value={shippingBillDate} onChange={setShippingBillDate} format="YYYY-MM-DD" style={{ width: "100%" }} />
                        </FieldBox>
                      </Col>
                    </>
                  )}
                </Row>
              )}
              {gstPreview && (
                <Space wrap>
                  <Tag color="blue">{gstPreview.supply_type}</Tag>
                  {gstPreview.cgst_amount > 0 && <Tag>CGST: {Number(gstPreview.cgst_amount).toFixed(2)}</Tag>}
                  {gstPreview.sgst_amount > 0 && <Tag>SGST: {Number(gstPreview.sgst_amount).toFixed(2)}</Tag>}
                  {gstPreview.igst_amount > 0 && <Tag>IGST: {Number(gstPreview.igst_amount).toFixed(2)}</Tag>}
                  <Tag color="green">Grand Total: {Number(gstPreview.grand_total).toFixed(2)}</Tag>
                </Space>
              )}
            </Space>
          ) : null}
          </div>

          <div
            style={{
              marginTop: 12,
              padding: "10px 14px",
              borderRadius: 8,
              background: totals.diffCents === 0 && totals.drCents > 0 ? "#f0fdf4" : "#fff7ed",
              border: "1px solid #e2e8f0",
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              flexWrap: "wrap",
              gap: 12,
            }}
          >
            <Space size={16}>
              <span><strong>Dr Total:</strong> {fromCents(totals.drCents)}</span>
              <span><strong>Cr Total:</strong> {fromCents(totals.crCents)}</span>
              <Tag color={totals.diffCents === 0 ? "green" : "red"}>
                Difference: {fromCents(Math.abs(totals.diffCents))}
              </Tag>
              {!totals.canSave && totals.disabledReason && (
                <span style={{ color: "#b45309", fontSize: 12 }}>{totals.disabledReason}</span>
              )}
            </Space>
            <Tooltip title={!totals.canSave ? totals.disabledReason : ""}>
              <Button type="primary" data-tally-save="true" icon={<Save size={15} />} disabled={!totals.canSave} loading={saving || altering} onClick={handleSave}>
                {alterTarget ? `Save Alter (${alterTarget.voucher_no})` : `Post ${entryMode}`}
              </Button>
            </Tooltip>
          </div>

          {["Payment", "Receipt", "Sales", "Purchase"].includes(entryMode) && (
            <Row gutter={[12, 10]} align="bottom" style={{ marginTop: 12 }}>
              <Col xs={14} sm={8} md={6}>
                <FieldBox label={entryMode === "Payment" || entryMode === "Receipt" ? "TDS Section (Optional)" : "TCS Section (Optional)"}>
                  <Select
                    allowClear
                    placeholder="Select Section"
                    style={{ width: "100%" }}
                    value={tdsSectionCode}
                    onChange={(val) => {
                      setTdsSectionCode(val);
                      const sec = tdsSections.find((s) => s.section_code === val);
                      if (sec) setTdsRate(Number(sec.rate || 0));
                      else if (!val) setTdsRate(null);
                    }}
                    options={tdsSections
                      .filter((s) => s.type === (entryMode === "Payment" || entryMode === "Receipt" ? "TDS" : "TCS"))
                      .map((s) => ({ value: s.section_code, label: `${s.section_code} (${Number(s.rate || 0)}%)` }))}
                  />
                </FieldBox>
              </Col>
              <Col xs={10} sm={6} md={4}>
                <FieldBox label={entryMode === "Payment" || entryMode === "Receipt" ? "TDS %" : "TCS %"}>
                  <InputNumber
                    min={0}
                    max={100}
                    precision={3}
                    placeholder="Rate %"
                    value={tdsRate}
                    onChange={(v) => setTdsRate(v)}
                    style={{ width: "100%" }}
                  />
                </FieldBox>
              </Col>
            </Row>
          )}

          {(entryMode === "Receipt" || entryMode === "Payment") && (
            <Row gutter={[12, 10]} align="bottom" style={{ marginTop: 10 }}>
              <Col xs={12} sm={7} md={5}>
                <FieldBox label="Cheque No (Optional)">
                  <Input placeholder="Cheque No" value={chequeNo} onChange={(e) => setChequeNo(e.target.value)} style={{ width: "100%" }} />
                </FieldBox>
              </Col>
              <Col xs={12} sm={6} md={4}>
                <FieldBox label="Cheque Date">
                  <DatePicker
                    style={{ width: "100%" }}
                    placeholder="Cheque Date"
                    value={chequeDate}
                    onChange={(d) => {
                      setChequeDate(d);
                      if (d && date && d.isAfter(date, "day")) setIsPdc(true);
                    }}
                    format="DD-MM-YYYY"
                  />
                </FieldBox>
              </Col>
              <Col xs={12} sm={6} md={4}>
                <FieldBox label="Bank Date">
                  <DatePicker style={{ width: "100%" }} placeholder="Bank Date" value={bankDate} onChange={setBankDate} format="DD-MM-YYYY" />
                </FieldBox>
              </Col>
              <Col flex="none" style={{ paddingBottom: 5 }}>
                <Checkbox checked={isPdc} onChange={(e) => setIsPdc(e.target.checked)}>
                  PDC (Post-Dated)
                </Checkbox>
              </Col>
            </Row>
          )}

          {(entryMode === "Receipt" || entryMode === "Payment") && (openBills.length > 0 || billRefType !== "AGST_REF" || totalPartyPayCents > 0) ? (
            <div style={{ marginTop: 12, padding: 12, borderRadius: 8, border: "1px solid #e2e8f0", background: "#f8fafc" }}>
              <Space style={{ width: "100%", justifyContent: "space-between", marginBottom: 8 }} wrap>
                <Space wrap>
                  <span style={{ fontWeight: 600 }}>Bill Reference</span>
                  <Select
                    size="small"
                    style={{ width: 145 }}
                    value={billRefType}
                    onChange={setBillRefType}
                    options={[
                      { value: "AGST_REF", label: "Agst Ref" },
                      { value: "NEW_REF", label: "New Ref" },
                      { value: "ADVANCE", label: "Advance" },
                      { value: "ON_ACCOUNT", label: "On Account" },
                    ]}
                  />
                  {billRefType !== "AGST_REF" && (
                    <Input
                      size="small"
                      placeholder="Ref No (optional)"
                      value={billRefNo}
                      onChange={(e) => setBillRefNo(e.target.value)}
                      style={{ width: 160 }}
                    />
                  )}
                </Space>
                {billRefType === "AGST_REF" && openBills.length > 0 && (
                  <Space>
                    <Tag color="blue">Allocated: {fromCents(totalAllocatedCents)}</Tag>
                    <Tag color="gold">
                      On-Account Advance: {fromCents(Math.max(0, totalPartyPayCents - totalAllocatedCents))}
                    </Tag>
                    <Button size="small" onClick={autoFillOldestFirst} disabled={totalPartyPayCents <= 0}>
                      Auto-fill Oldest First
                    </Button>
                  </Space>
                )}
              </Space>
              {billRefType === "AGST_REF" && openBills.length > 0 && (
                <Table
                  size="small"
                  pagination={false}
                  rowKey="voucher_id"
                  dataSource={openBills}
                  columns={[
                    { title: "Bill No", dataIndex: "voucher_no", key: "voucher_no", width: 130 },
                    { title: "Date", dataIndex: "date", key: "date", width: 110 },
                    { title: "Bill Amt", dataIndex: "bill_amount", key: "bill_amount", align: "right", render: (v) => Number(v || 0).toFixed(2) },
                    { title: "Outstanding", dataIndex: "outstanding_amount", key: "outstanding_amount", align: "right", render: (v) => Number(v || 0).toFixed(2) },
                    {
                      title: "Allocate",
                      key: "allocate",
                      width: 150,
                      render: (_, b) => (
                        <InputNumber
                          size="small"
                          min={0}
                          max={Number(b.outstanding_amount || 0)}
                          precision={2}
                          value={billAllocs[b.voucher_id] ?? 0}
                          onChange={(val) =>
                            setBillAllocs((prev) => ({ ...prev, [b.voucher_id]: Number(val || 0) }))
                          }
                        />
                      ),
                    },
                  ]}
                />
              )}
            </div>
          ) : null}
        </div>
      ) : null}

      <div style={{ background: "#fff", padding: 16, borderRadius: 10, border: "1px solid #e5e7eb" }}>
        <Space wrap style={{ width: "100%", justifyContent: "space-between", marginBottom: 10 }}>
          <span style={{ fontWeight: 600 }}>Voucher List</span>
          <Space wrap>
            <Select
              allowClear
              placeholder="Filter Type"
              style={{ width: 150 }}
              value={listTypeFilter}
              onChange={setListTypeFilter}
              options={VOUCHER_TYPES.map((t) => ({ value: t, label: t }))}
            />
            <RangePicker value={listDateRange} onChange={setListDateRange} format="DD-MM-YYYY" />
          </Space>
        </Space>
        <Table
          size="small"
          rowKey="id"
          loading={isLoading}
          dataSource={voucherRes?.Data || []}
          columns={voucherColumns}
          onRow={(r) => ({ onClick: () => setSelectedListVoucher(r) })}
          expandable={{
            expandedRowRender: (r) => (
              <Table
                size="small"
                pagination={false}
                rowKey="id"
                dataSource={r.entries || []}
                columns={[
                  { title: "Ledger", dataIndex: "ledger_name", key: "ledger_name" },
                  { title: "Debit", dataIndex: "debit", key: "debit", align: "right", render: (v) => Number(v || 0).toFixed(2) },
                  { title: "Credit", dataIndex: "credit", key: "credit", align: "right", render: (v) => Number(v || 0).toFixed(2) },
                ]}
              />
            ),
          }}
        />
      </div>

      <Modal
        title="Create Ledger (Alt+C)"
        open={quickLedgerOpen}
        onCancel={() => setQuickLedgerOpen(false)}
        onOk={handleQuickLedgerSave}
        confirmLoading={quickLedgerSaving}
        okText="Create Ledger"
        destroyOnClose
      >
        <Form form={quickLedgerForm} layout="vertical" size="small">
          <Form.Item name="name" label="Ledger Name" rules={[{ required: true, message: "Enter ledger name" }]}>
            <Input placeholder="e.g. HDFC Bank / New Party" autoFocus />
          </Form.Item>
          <Form.Item name="group_id" label="Under Group" rules={[{ required: true, message: "Select group" }]}>
            <Select showSearch optionFilterProp="label" placeholder="Select Group" options={groupOptions} />
          </Form.Item>
          <Space style={{ width: "100%" }} size={8}>
            <Form.Item name="code" label="Code (optional)" style={{ flex: 1 }}>
              <Input placeholder="Optional code" />
            </Form.Item>
            <Form.Item name="gstin" label="GSTIN (optional)" style={{ flex: 1 }}>
              <Input placeholder="15-char GSTIN" />
            </Form.Item>
          </Space>
          <Form.Item name="state_name" label="State (optional)">
            <Input placeholder="e.g. Gujarat / Maharashtra" />
          </Form.Item>
        </Form>
      </Modal>
    </div>
  );
};

export default DoubleEntryVoucherPanel;
