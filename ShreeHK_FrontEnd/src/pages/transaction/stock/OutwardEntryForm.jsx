import React, { useEffect, useMemo, useState, useCallback } from 'react';
import { Form, Input, Button, Table, InputNumber, Select, Upload, Tag } from 'antd';
import { UploadOutlined } from '@ant-design/icons';
import { toastWarning } from '../../../utils/toastNotify';
import { RefreshCcw, PlusCircle, Trash2, CheckCircle, FileSpreadsheet } from 'lucide-react';
import { SwapOutlined } from '@ant-design/icons';
import dayjs from 'dayjs';
import { useNavigate } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import DynamicForm from '../../../components/common/ui/DynamicFormField';
import { useFetchApi } from '../../../api/ApiFunction';
import { ENDPOINTS } from '../../../api/endpoints';
import { fetchProductDetail } from '../../../api/services/productService';
import { sendToOutward } from '../../../api/services/outwardService';
import { TRANSACTION_STOCK_KEYS } from '../../../api/services/transactionStockService';
import { toastApiError, toastApiSuccess } from '../../../utils/toastNotify';
import useFormHandleChange from '../../../hooks/useFormHandleChange';
import PageHeroHeader, { pageHeroHeaderStyles } from '../../../components/common/PageHeroHeader';
import { BaseModal } from '../../../components/common/modals';
import styles from '../../../assets/scss/pages/transaction/inwardpurchase.module.scss';
import { SkuLink } from '../../../hooks/useSkuModalAction';
import { loadXlsx } from '../../../utils/loadXlsx';
import useBranchCompanies from '../../../hooks/useBranchCompanies';
import { formatOutwardEntryNo, formatOutwardInvoiceNo } from '../../../utils/outwardInvoiceNo';
import { calculateAmount, calculatePriceFromRap, calculateDiscountFromPrice } from '../../../utils/diamondCalculations';

const CONFIRM_TABLE_COLUMNS = [
  { title: 'No.', width: 50, render: (_, __, i) => i + 1 },
  { title: 'Parent SKU', dataIndex: 'parent_sku', width: 110, render: (v, r) => v || r.parent_sku || r.parentSku || '—' },
  { title: 'SKU', dataIndex: 'sku', width: 120, ellipsis: true, render: (text, record) => <SkuLink sku={text} record={record} /> },
  { title: 'Shape', dataIndex: 'shape', width: 90, render: (v) => v || '—' },
  {
    title: 'Carat',
    dataIndex: 'polishCarat',
    width: 80,
    align: 'right',
    render: (v) => (Number(v) || 0).toFixed(2),
  },
  { title: 'Color', dataIndex: 'color', width: 80, render: (v) => v || '—' },
  { title: 'Clarity', dataIndex: 'clarity', width: 80, render: (v) => v || '—' },
  { title: 'Lab', dataIndex: 'lab', width: 70, render: (v) => v || '—' },
  {
    title: 'Price',
    dataIndex: 'price',
    width: 90,
    align: 'right',
    render: (v) => (Number(v) || 0).toFixed(2),
  },
  {
    title: 'AMOUNT',
    dataIndex: 'amount',
    width: 100,
    align: 'right',
    render: (v) => (Number(v) || 0).toFixed(2),
  },
];

const OUTWARD_TYPE_LABELS = {
  lab: 'GIA',
  memo: 'MEMO',
  sale: 'SALE',
  export: 'EXPORT',
  consign: 'CONSIGN',
};

const OUTWARD_TYPE_CONFIG = {
  lab: {
    title: 'GIA / Lab Outward Entry',
    type: 'lab',
    status: 'on_lab',
    returnPath: '/transaction/gia-memo',
    requireOnHand: true,
    confirmBeforeSubmit: true,
    confirmTitle: 'Confirm Lab Outward',
  },
  memo: {
    title: 'Out Memo Entry',
    type: 'memo',
    status: 'on_memo',
    returnPath: '/transaction/out-memo',
    requireOnHand: true,
  },
  sale: {
    title: 'Sale Entry',
    type: 'sale',
    status: 'on_sale',
    returnPath: '/transaction/sale',
    requireOnMemo: false,
    showSaleFields: true,
  },
  export: {
    title: 'Export Entry',
    type: 'export',
    status: 'on_export',
    returnPath: '/outward',
    requireOnHand: true,
  },
  consign: {
    title: 'Consignment Entry',
    type: 'consign',
    status: 'on_consign',
    returnPath: '/outward',
    requireOnHand: true,
  },
};

const INITIAL_LINE = {
  sku: '',
  parent_sku: '',
  parentSku: '',
  productId: null,
  mfg_code: '',
  diamond_no: '',
  cost: 0,
  location: '',
  report_no: '',
  shape: '',
  clarity: '',
  intensity: '',
  overtone: '',
  lab: '',
  color: '',
  size: '',
  polish: '',
  symmentry: '',
  cut: '',
  f_intensity: '',
  mesurment: '',
  table_pc: '',
  depth_pc: '',
  gridle: '',
  bgm: '',
  eyeclean: '',
  remark: '',
  polishPcs: 0,
  polishCarat: 0,
  rapPrice: 0,
  disc: 0,
  price: 0,
  amount: 0,
  groupType: '',
};

function createLineItems(count = 1) {
  const base = Date.now();
  return Array.from({ length: Math.max(1, count) }, (_, i) => ({
    ...INITIAL_LINE,
    key: base + i,
  }));
}

function recalcLine(item) {
  const carat = Number(item.polishCarat) || 0;
  const price = Number(item.price) || 0;
  const rap = Number(item.rapPrice) || 0;
  const disc = calculateDiscountFromPrice(rap, price, item.disc);
  const amount = calculateAmount(carat, price);
  return { ...item, disc, amount };
}

function buildLineFromProduct(row, p) {
  const price = Number(p.sell_price || p.price) || 0;
  const onhandCarat = Number(p.onhand_carat != null ? p.onhand_carat : p.polish_carat) || 0;
  const onhandPcs = Number(p.onhand_pcs != null ? p.onhand_pcs : p.polish_pcs) || 0;
  const carat = onhandCarat > 0 ? onhandCarat : (Number(p.polish_carat) || 0);
  const pcs = onhandPcs > 0 ? onhandPcs : (Number(p.polish_pcs) || 0);
  const rap = Number(p.rapnet_price || p.rap_price || 0);
  return recalcLine({
    ...row,
    sku: p.sku,
    parent_sku: p.parent_sku || p.parentSku || '',
    parentSku: p.parent_sku || p.parentSku || '',
    productId: p.id,
    mfg_code: p.mfg_code || p.mfgCode || '',
    diamond_no: p.diamond_no || p.d_no || p.diamondNo || '',
    cost: p.cost != null ? p.cost : (p.purchase_price || 0),
    location: p.location || p.loc || '',
    report_no: p.report_no || p.certificate || '',
    shape: p.shape || '',
    clarity: p.clarity || '',
    intensity: p.intensity || '',
    overtone: p.overtone || '',
    lab: p.lab || '',
    color: p.color || p.main_color || '',
    size: p.size || '',
    polish: p.polish || '',
    symmentry: p.symmentry || p.symm || p.symmetry || '',
    cut: p.cut || '',
    f_intensity: p.f_intensity || p.floIntensity || p.flo_intensity || '',
    mesurment: p.mesurment || p.measurements || p.measurement || '',
    table_pc: p.table_pc || p.tablePer || '',
    depth_pc: p.depth_pc || p.depthPer || '',
    gridle: p.gridle || p.girdle || '',
    bgm: p.bgm || '',
    eyeclean: p.eyeclean || p.eye_clean || '',
    remark: p.remark || '',
    polishPcs: pcs,
    polishCarat: carat,
    rapPrice: rap,
    price,
    groupType: p.group_type || '',
  });
}

function getSkuValidationError(p, trimmed, config) {
  if (!p?.id) {
    return `SKU "${trimmed}" not found`;
  }
  if (p.hold == 1) {
    return `SKU ${trimmed} is on hold`;
  }
  const outward = String(p.outward || '').toLowerCase();
  if (config.outwardType === 'memo' || config.outwardType === 'consign') {
    const onhandCarat = Number(p.onhand_carat != null ? p.onhand_carat : p.polish_carat) || 0;
    const onhandPcs = Number(p.onhand_pcs != null ? p.onhand_pcs : p.polish_pcs) || 0;
    if (onhandCarat <= 0.0001 && onhandPcs <= 0) {
      return `SKU ${trimmed} has no available stock (0 pcs / 0 ct)`;
    }
    return null;
  }
  if (config.outwardType === 'sale') {
    if (outward && outward !== 'memo' && outward !== 'consign') {
      return `SKU ${trimmed} is already on ${p.outward}`;
    }
    const onhandCarat = Number(p.onhand_carat != null ? p.onhand_carat : p.polish_carat) || 0;
    const onhandPcs = Number(p.onhand_pcs != null ? p.onhand_pcs : p.polish_pcs) || 0;
    if (outward !== 'memo' && onhandCarat <= 0.0001 && onhandPcs <= 0) {
      return `SKU ${trimmed} has no available stock (0 pcs / 0 ct)`;
    }
    return null;
  }
  if (config.requireOnHand && outward) {
    return `SKU ${trimmed} is already on ${p.outward}`;
  }
  if (config.requireOnMemo && outward !== 'memo') {
    return `SKU ${trimmed} must be on memo for sale`;
  }
  return null;
}

const OutwardEntryForm = ({ outwardType = 'memo' }) => {
  const config = OUTWARD_TYPE_CONFIG[outwardType] || OUTWARD_TYPE_CONFIG.memo;
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [submitting, setSubmitting] = useState(false);
  const [isSubmitted, setIsSubmitted] = useState(false);
  const [confirmModalOpen, setConfirmModalOpen] = useState(false);
  const [excelLoading, setExcelLoading] = useState(false);
  const [excelFileName, setExcelFileName] = useState('');

  const handleExcelUpload = async (uploadInfo) => {
    const file = uploadInfo.file?.originFileObj || uploadInfo.file;
    if (!file || uploadInfo.file?.status === 'removed') return;

    setExcelLoading(true);
    try {
      const buffer = await file.arrayBuffer();
      const XLSX = await loadXlsx();
      const workbook = XLSX.read(buffer, { type: 'array' });
      const sheetName = workbook.SheetNames[0];
      if (!sheetName) throw new Error('Excel file has no sheets.');
      const rows = XLSX.utils.sheet_to_json(workbook.Sheets[sheetName], { header: 1, defval: '', raw: false });
      if (!rows || rows.length < 2) throw new Error('Excel file is empty or missing data rows.');

      const headers = rows[0].map(h => String(h || '').trim().toLowerCase());
      const skuIdx = headers.findIndex(h => h.includes('sku') || h.includes('d.no') || h.includes('mfg'));
      const priceIdx = headers.findIndex(h => h.includes('price') || h.includes('rate'));
      const discIdx = headers.findIndex(h => h.includes('disc'));

      if (skuIdx === -1) throw new Error('Excel file must include a SKU column.');

      const loadedSkus = [];
      rows.slice(1).forEach(r => {
        const skuVal = String(r[skuIdx] || '').trim();
        if (skuVal) {
          const priceVal = priceIdx !== -1 ? Number(r[priceIdx]) || undefined : undefined;
          const discVal = discIdx !== -1 ? Number(r[discIdx]) || undefined : undefined;
          loadedSkus.push({ sku: skuVal, customPrice: priceVal, customDisc: discVal });
        }
      });

      if (!loadedSkus.length) throw new Error('No valid SKU rows found in Excel.');

      toast.info(`Fetching details for ${loadedSkus.length} SKU(s) from Excel...`);
      const newItems = [];
      for (const item of loadedSkus) {
        try {
          const fetched = await fetchProductDetail(item.sku, { requireOnHand: config.requireOnHand });
          if (fetched) {
            newItems.push({
              key: Date.now() + Math.random(),
              sku: fetched.sku,
              shape: fetched.shape || '',
              polishCarat: Number(fetched.carats || fetched.polish_carat || 0),
              color: fetched.color || '',
              clarity: fetched.clarity || '',
              lab: fetched.lab || '',
              rap: Number(fetched.rap || fetched.rap_price || 0),
              discount: item.customDisc ?? (Number(fetched.discount) || 0),
              price: item.customPrice ?? (Number(fetched.price) || 0),
              amount: (Number(fetched.carats || fetched.polish_carat || 0)) * (item.customPrice ?? (Number(fetched.price) || 0)),
              remark: fetched.remark || '',
            });
          }
        } catch {
          // If SKU fetch failed, add manual row placeholder
          newItems.push({
            key: Date.now() + Math.random(),
            sku: item.sku,
            price: item.customPrice || 0,
            discount: item.customDisc || 0,
          });
        }
      }

      if (newItems.length) {
        setItems(newItems);
        setExcelFileName(file.name || 'Excel File');
        toast.success(`${newItems.length} line item(s) imported from Excel.`);
      }
    } catch (err) {
      toast.error(err?.message || 'Failed to parse Excel file.');
    } finally {
      setExcelLoading(false);
    }
  };

  const { form, items, setItems, addRow, removeRow, updateTableValue } = useFormHandleChange(
    {},
    createLineItems(1),
  );
  const partyId = Form.useWatch('party', form);

  const { data: companyData, isLoading: isCompanyLoading } = useFetchApi('GetCompany', ENDPOINTS.company.options);
  const {
    options: branchCompanyOptions,
    defaultCompanyId,
    isLoading: isBranchCompanyLoading,
  } = useBranchCompanies();
  const { data: incrementData } = useFetchApi('getIncrement', ENDPOINTS.common.increment);

  const companyOptions = useMemo(() => {
    const raw = companyData?.Data || companyData?.data || [];
    return Array.isArray(raw) ? raw.map((c) => ({ value: c.id, label: c.name })) : [];
  }, [companyData]);

  useEffect(() => {
    if (defaultCompanyId && !form.getFieldValue('operating_company_id')) {
      form.setFieldsValue({ operating_company_id: defaultCompanyId });
    }
  }, [defaultCompanyId, form]);

  useEffect(() => {
    form.setFieldsValue({
      type: OUTWARD_TYPE_LABELS[config.type] || String(config.type || '').toUpperCase(),
    });
  }, [form, config.type]);

  useEffect(() => {
    if (incrementData?.Data) {
      const d = incrementData.Data;
      let prefix = d.invoice_prefix;
      if (config.type === 'lab') prefix = d.lab_prefix;
      else if (config.type === 'consign') prefix = d.consign_prefix || d.memo_prefix || d.invoice_prefix;
      else if (config.type === 'memo') prefix = d.memo_prefix || d.invoice_prefix;

      form.setFieldsValue({
        entryno: formatOutwardEntryNo(config.type, d.outward),
        invoiceno: formatOutwardInvoiceNo(config.type, d.invoice, prefix),
        party: d.company,
        date: dayjs(),
        invoicedate: dayjs(),
        terms: config.showSaleFields ? 30 : undefined,
        duedate: config.showSaleFields ? dayjs().add(30, 'day') : undefined,
        type: OUTWARD_TYPE_LABELS[config.type] || String(config.type || '').toUpperCase(),
      });
    }
  }, [incrementData, form, config]);

  const handleValuesChange = (changed, all) => {
    if (!config.showSaleFields) return;
    if (changed.date !== undefined || changed.terms !== undefined) {
      const { date, terms } = all;
      if (date && terms != null) {
        form.setFieldsValue({ duedate: dayjs(date).add(Number(terms) || 0, 'day') });
      }
    }
  };

  const headerFields = useMemo(() => {
    const companyField = {
      name: 'operating_company_id',
      label: 'Company',
      span: 6,
      type: 'select',
      required: true,
      loading: isBranchCompanyLoading,
      options: branchCompanyOptions,
      placeholder: 'Select Company (e.g. ShreeHK / KG)',
      allowClear: false,
      popupMatchSelectWidth: false,
    };
    const partyField = {
      name: 'party',
      label: 'Party',
      span: 6,
      type: 'select',
      required: true,
      loading: isCompanyLoading,
      options: companyOptions,
    };
    const otherPartyField = {
      name: 'other_party',
      label: 'Other Party',
      span: 6,
      type: 'select',
      options: companyOptions,
    };
    const invoiceDateField = {
      name: 'invoicedate',
      label: 'Invoice Date',
      span: 6,
      type: 'date',
    };
    const dateField = {
      name: 'date',
      label: 'Date',
      span: 6,
      type: 'date',
      required: true,
    };
    const base = [
      { name: 'entryno', label: 'Outward No', span: 6, disabled: true },
      {
        name: 'type',
        label: 'Type',
        span: 6,
        disabled: true,
        placeholder: OUTWARD_TYPE_LABELS[config.type] || String(config.type || '').toUpperCase(),
      },
      { name: 'reference', label: 'Reference', span: 6 },
      { name: 'invoiceno', label: 'Invoice No', span: 6 },
    ];

    const excelAlignedRender = () => (
      <div className={styles.excelUploadFieldAlign}>
        <span className={styles.excelUploadFieldLabel}>Excel Import</span>
        <div className={`${styles.excelUploadPanel} ${styles.excelUploadPanelInline}`}>
          <div className={styles.excelUploadCompact}>
            <div className={styles.excelUploadMeta}>
              <FileSpreadsheet size={18} className={styles.excelUploadIcon} />
              <div className={styles.excelUploadCopy}>
                <span className={styles.excelUploadHint}>Upload .xlsx to auto-load stones</span>
              </div>
            </div>
            <div className={styles.excelUploadActions}>
              {excelFileName ? (
                <Tag color="success" className={styles.excelUploadTag} title={excelFileName}>
                  {excelFileName}
                </Tag>
              ) : null}
              <Upload
                beforeUpload={() => false}
                showUploadList={false}
                accept=".xls,.xlsx"
                onChange={handleExcelUpload}
                disabled={excelLoading}
              >
                <Button size="small" icon={<UploadOutlined />} loading={excelLoading}>
                  {excelFileName ? 'Replace' : 'Upload .xlsx'}
                </Button>
              </Upload>
            </div>
          </div>
        </div>
      </div>
    );

    if (config.showSaleFields) {
      // 16 fields → 4 rows × 4 (span 6 each)
      // 1: Outward No | Type | Reference | Invoice No
      // 2: Party | Other Party | Company | Invoice Date
      // 3: Date | Terms | Due Date | Other Less %
      // 4: Extra Charge | Less % | Excel | Narration
      base.push(
        partyField,
        otherPartyField,
        { ...companyField, span: 6 },
        invoiceDateField,
        dateField,
        { name: 'terms', label: 'Terms (Days)', span: 6, type: 'number' },
        { name: 'duedate', label: 'Due Date', span: 6, type: 'date' },
        { name: 'otherLessPercent', label: 'Other Less %', span: 6, type: 'number' },
        { name: 'extraCharge', label: 'Extra Charge', span: 6, type: 'number' },
        { name: 'lessPercent', label: 'Less %', span: 6, type: 'number' },
        {
          name: 'excel_upload',
          type: 'custom',
          noFormItem: true,
          span: 6,
          render: excelAlignedRender,
        },
        { name: 'narration', label: 'Narration', span: 6, type: 'text' },
      );
      return base;
    }
    // Company → Excel (1 field / date width) → Narration (2 fields)
    base.push(
      partyField,
      dateField,
      { ...companyField, span: 6 },
      {
        name: 'excel_upload',
        type: 'custom',
        noFormItem: true,
        span: 6,
        render: excelAlignedRender,
      },
      { name: 'narration', label: 'Narration', span: 12, type: 'text' },
      otherPartyField,
      invoiceDateField,
    );
    return base;
  }, [config, companyOptions, isCompanyLoading, branchCompanyOptions, isBranchCompanyLoading, excelFileName, excelLoading, handleExcelUpload]);

  const lookupSku = useCallback(async (sku, rowKey) => {
    const trimmed = String(sku || '').trim();
    if (!trimmed) return;

    try {
      const data = await fetchProductDetail({ id: trimmed, by: 'p.sku' });
      const p = data?.Data;
      const validationError = getSkuValidationError(p, trimmed, config);
      if (validationError) {
        toastWarning(validationError);
        return;
      }

      setItems((prev) => prev.map((row) => {
        if (row.key !== rowKey) return row;
        return buildLineFromProduct({ ...row, sku: trimmed }, p);
      }));
    } catch (err) {
      if (err?.response?.status === 404) {
        toastWarning(`SKU "${trimmed}" not found for your company`);
        return;
      }
      toastApiError(err);
    }
  }, [config, setItems]);

  const handleCellChange = (key, field, value) => {
    updateTableValue(key, field, value, (item) => {
      const next = { ...item, [field]: value };
      if (field === 'sku') {
        return { ...next, productId: null };
      }
      if (['polishCarat', 'price', 'disc'].includes(field)) {
        if (field === 'disc') {
          const rap = Number(next.rapPrice) || 0;
          const disc = Number(value) || 0;
          const price = calculatePriceFromRap(rap, disc, next.price);
          return recalcLine({ ...next, price });
        }
        return recalcLine(next);
      }
      return next;
    });
  };

  const filledLines = useMemo(
    () => items.filter((r) => r.productId && String(r.sku || '').trim()),
    [items],
  );

  const totalStats = useMemo(() => filledLines.reduce(
    (acc, row) => {
      acc.pcs += 1;
      acc.carats += Number(row.polishCarat) || 0;
      acc.amount += Number(row.amount) || 0;
      return acc;
    },
    { pcs: 0, carats: 0, amount: 0 },
  ), [filledLines]);

  const handleReset = () => {
    form.resetFields();
    setItems(createLineItems(1));
    setIsSubmitted(false);
    setConfirmModalOpen(false);
    if (incrementData?.Data) {
      const d = incrementData.Data;
      form.setFieldsValue({
        entryno: formatOutwardEntryNo(config.type, d.outward),
        invoiceno: formatOutwardInvoiceNo(config.type, d.invoice),
        party: d.company,
        date: dayjs(),
        invoicedate: dayjs(),
        type: config.type,
      });
    }
  };


  const buildPayload = useCallback(() => {
    const values = form.getFieldsValue();
    const totalAmount = totalStats.amount;
    const lessPct = Number(values.lessPercent) || 0;
    const otherLessPct = Number(values.otherLessPercent) || 0;
    const extra = Number(values.extraCharge) || 0;
    const lessAmt = totalAmount * lessPct / 100;
    const afterLess = totalAmount - lessAmt;
    const otherLessAmt = afterLess * otherLessPct / 100;
    const finalAmount = afterLess - otherLessAmt + extra;

    return {
      type: config.type,
      status: config.status,
      operating_company_id: values.operating_company_id,
      party: values.party,
      other_party: values.other_party,
      entryno: values.entryno,
      invoiceno: values.invoiceno,
      reference: values.reference || '',
      date: values.date?.format?.('YYYY-MM-DD'),
      invoicedate: values.invoicedate?.format?.('YYYY-MM-DD') ?? values.date?.format?.('YYYY-MM-DD'),
      terms: values.terms,
      duedate: values.duedate?.format?.('YYYY-MM-DD'),
      narration: values.narration || '',
      lessPercent: lessPct,
      lessAmount: +lessAmt.toFixed(2),
      otherLessPercent: otherLessPct,
      otherLessAmount: +otherLessAmt.toFixed(2),
      extraCharge: extra,
      finalAmount: +finalAmount.toFixed(2),
      products: filledLines.map((r) => ({
        id: r.productId,
        sku: r.sku,
        polishCarat: r.polishCarat,
        polishPcs: r.polishPcs,
        groupType: r.groupType,
        rapPrice: r.rapPrice,
        disc: r.disc,
        price: r.price,
        amount: r.amount,
      })),
    };
  }, [config, filledLines, form, totalStats.amount]);

  const executeSubmit = async () => {
    setSubmitting(true);
    try {
      const result = await sendToOutward(buildPayload());
      if (!result?.status) {
        throw new Error(result?.message || 'Save failed');
      }
      toastApiSuccess(result);
      setConfirmModalOpen(false);
      queryClient.invalidateQueries({ queryKey: [TRANSACTION_STOCK_KEYS.gia] });
      queryClient.invalidateQueries({ queryKey: [TRANSACTION_STOCK_KEYS.outMemo] });
      queryClient.invalidateQueries({ queryKey: [TRANSACTION_STOCK_KEYS.sale] });
      queryClient.invalidateQueries({ queryKey: ['OutwardList'] });
      queryClient.invalidateQueries({ queryKey: ['GetProductData'] });
      queryClient.invalidateQueries({ queryKey: ['myInventorySummary'] });
      queryClient.invalidateQueries({ queryKey: ['getIncrement'] });
      navigate(config.returnPath);
    } catch (err) {
      if (err?.message) toast.error(err.message);
      else toastApiError(err);
    } finally {
      setSubmitting(false);
    }
  };

  const handleSubmit = async () => {
    setIsSubmitted(true);
    try {
      await form.validateFields();
      if (!filledLines.length) {
        const hasPendingSku = items.some((r) => String(r.sku || '').trim());
        if (!hasPendingSku) {
          toast.error('Add at least one line with a valid SKU.');
        }
        return;
      }

      if (config.confirmBeforeSubmit) {
        setConfirmModalOpen(true);
        return;
      }

      await executeSubmit();
    } catch (err) {
      if (err?.message) toast.error(err.message);
      else if (err?.errorFields) {
        toast.error('Please fill all required header fields.');
      }
    }
  };

  const confirmPartyLabel = useMemo(
    () => companyOptions.find((c) => c.value === partyId)?.label || '—',
    [companyOptions, partyId],
  );

  const renderCell = (record, field, placeholder, type = 'text', cellWidth = 110) => {
    const required = field === 'sku';
    const hasError = isSubmitted && required && !record.productId && String(record.sku || '').trim();
    if (type === 'number') {
      return (
        <InputNumber
          status={hasError ? 'error' : ''}
          value={record[field]}
          onChange={(v) => handleCellChange(record.key, field, v)}
          style={{ width: cellWidth || 90 }}
          min={0}
          step={field === 'polishCarat' || field === 'price' || field === 'cost' ? 0.01 : 1}
        />
      );
    }
    return (
      <Input
        status={hasError ? 'error' : ''}
        value={record[field]}
        onChange={(e) => handleCellChange(record.key, field, e.target.value)}
        onPressEnter={field === 'sku' ? (e) => lookupSku(e.target.value, record.key) : undefined}
        onBlur={field === 'sku' ? (e) => lookupSku(e.target.value, record.key) : undefined}
        placeholder={placeholder}
        style={{ width: cellWidth || 110 }}
      />
    );
  };

  const saleMasterColumns = [
    { title: 'No', width: 50, fixed: 'left', align: 'center', render: (_, __, i) => i + 1 },
    { title: 'Mfg. code', width: 100, render: (_, r) => renderCell(r, 'mfg_code', 'Mfg', 'text', 90) },
    { title: 'D. No.', width: 90, render: (_, r) => renderCell(r, 'diamond_no', 'D.No', 'text', 80) },
    { title: 'Parent SKU', dataIndex: 'parent_sku', width: 130, render: (_, r) => r.parent_sku || r.parentSku || '-' },
    { title: 'SKU', width: 240, fixed: 'left', render: (_, r) => renderCell(r, 'sku', 'SKU', 'text', 220) },
    { title: 'Pcs', width: 105, render: (_, r) => renderCell(r, 'polishPcs', '0', 'number', 90) },
    { title: 'Carat', width: 115, render: (_, r) => renderCell(r, 'polishCarat', '0.00', 'number', 100) },
    { title: 'Cost', width: 120, render: (_, r) => renderCell(r, 'cost', '0.00', 'number', 100) },
    { title: 'Rap Price', width: 100, align: 'right', render: (_, r) => (r.rapPrice ? `$${Number(r.rapPrice).toLocaleString()}` : '-') },
    { title: 'Disc %', width: 90, align: 'right', render: (_, r) => (r.disc != null && r.disc !== '' ? `${Number(r.disc).toFixed(2)}%` : '-') },
    { title: 'Price', width: 120, render: (_, r) => renderCell(r, 'price', '0.00', 'number', 100) },
    { title: 'Amount', width: 130, align: 'right', render: (_, r) => <strong>{(Number(r.amount) || 0).toFixed(2)}</strong> },
    { title: 'LOC', width: 90, render: (_, r) => renderCell(r, 'location', 'LOC', 'text', 80) },
    { title: 'Lab', width: 70, render: (_, r) => renderCell(r, 'lab', 'Lab', 'text', 60) },
    { title: 'Report No.', width: 110, render: (_, r) => renderCell(r, 'report_no', 'Report No.', 'text', 100) },
    { title: 'Shape', width: 110, render: (_, r) => renderCell(r, 'shape', 'Shape', 'text', 100) },
    { title: 'Clarity', width: 80, render: (_, r) => renderCell(r, 'clarity', 'Clarity', 'text', 70) },
    { title: 'Intensity', width: 90, render: (_, r) => renderCell(r, 'intensity', 'Intensity', 'text', 80) },
    { title: 'Overtone', width: 90, render: (_, r) => renderCell(r, 'overtone', 'Overtone', 'text', 80) },
    { title: 'Color', width: 80, render: (_, r) => renderCell(r, 'color', 'Color', 'text', 70) },
    { title: 'Size', width: 70, render: (_, r) => renderCell(r, 'size', 'Size', 'text', 60) },
    { title: 'Polish', width: 70, render: (_, r) => renderCell(r, 'polish', 'Polish', 'text', 60) },
    { title: 'Symm', width: 70, render: (_, r) => renderCell(r, 'symmentry', 'Symm', 'text', 60) },
    { title: 'Cut', width: 70, render: (_, r) => renderCell(r, 'cut', 'Cut', 'text', 60) },
    { title: 'Flo. Intensity', width: 110, render: (_, r) => renderCell(r, 'f_intensity', 'Flo. Intensity', 'text', 100) },
    { title: 'Measurements', width: 180, render: (_, r) => renderCell(r, 'mesurment', 'Measurements', 'text', 160) },
    { title: 'Table%', width: 70, render: (_, r) => renderCell(r, 'table_pc', 'Table%', 'text', 60) },
    { title: 'Depth%', width: 70, render: (_, r) => renderCell(r, 'depth_pc', 'Depth%', 'text', 60) },
    { title: 'Gridle', width: 80, render: (_, r) => renderCell(r, 'gridle', 'Gridle', 'text', 70) },
    { title: 'BGM', width: 60, render: (_, r) => renderCell(r, 'bgm', 'BGM', 'text', 50) },
    { title: 'Eyeclean', width: 80, render: (_, r) => renderCell(r, 'eyeclean', 'Eyeclean', 'text', 70) },
    { title: 'Remark', width: 650, render: (_, r) => renderCell(r, 'remark', 'Remark', 'text', 630) },
    {
      title: '',
      width: 50,
      fixed: 'right',
      render: (_, record) => (
        <Button type="text" danger icon={<Trash2 size={16} />} onClick={() => removeRow(record.key)} />
      ),
    },
  ];

  const genericColumns = [
    { title: 'No', width: 50, fixed: 'left', align: 'center', render: (_, __, i) => i + 1 },
    { title: 'Mfg. code', width: 100, render: (_, r) => r.mfg_code || r.mfgCode || '-' },
    { title: 'D. No.', width: 90, render: (_, r) => r.diamond_no || r.d_no || '-' },
    { title: 'Parent SKU', dataIndex: 'parent_sku', width: 130, render: (_, r) => r.parent_sku || r.parentSku || '-' },
    { title: 'SKU', width: 240, fixed: 'left', render: (_, r) => renderCell(r, 'sku', 'SKU', 'text', 220) },
    { title: 'Pcs', width: 105, render: (_, r) => (r.polishPcs != null && r.polishPcs !== '' ? r.polishPcs : '-') },
    { title: 'Carat', width: 115, render: (_, r) => renderCell(r, 'polishCarat', '0.00', 'number', 100) },
    { title: 'Cost', width: 120, render: (_, r) => r.cost || r.purchase_price || '-' },
    { title: 'Rap Price', width: 100, align: 'right', render: (_, r) => (r.rapPrice ? `$${Number(r.rapPrice).toLocaleString()}` : '-') },
    { title: 'Disc %', width: 90, align: 'right', render: (_, r) => (r.disc != null && r.disc !== '' ? `${Number(r.disc).toFixed(2)}%` : '-') },
    { title: 'Price', width: 120, render: (_, r) => renderCell(r, 'price', '0.00', 'number', 100) },
    { title: 'Amount', width: 130, align: 'right', render: (_, r) => <strong>{(Number(r.amount) || 0).toFixed(2)}</strong> },
    { title: 'LOC', width: 90, render: (_, r) => r.location || r.loc || '-' },
    { title: 'Lab', width: 70, render: (_, r) => r.lab || '-' },
    { title: 'Report No.', width: 110, render: (_, r) => r.report_no || r.certificate || '-' },
    { title: 'Shape', width: 110, render: (_, r) => r.shape || '-' },
    { title: 'Clarity', width: 80, render: (_, r) => r.clarity || '-' },
    { title: 'Intensity', width: 90, render: (_, r) => r.intensity || '-' },
    { title: 'Overtone', width: 90, render: (_, r) => r.overtone || '-' },
    { title: 'Color', width: 80, render: (_, r) => r.color || '-' },
    { title: 'Size', width: 70, render: (_, r) => r.size || '-' },
    { title: 'Polish', width: 70, render: (_, r) => r.polish || '-' },
    { title: 'Symm', width: 70, render: (_, r) => r.symmentry || r.symm || '-' },
    { title: 'Cut', width: 70, render: (_, r) => r.cut || '-' },
    { title: 'Flo. Intensity', width: 110, render: (_, r) => r.f_intensity || r.floIntensity || '-' },
    { title: 'Measurements', width: 180, render: (_, r) => r.mesurment || r.measurements || '-' },
    { title: 'Table%', width: 70, render: (_, r) => r.table_pc || r.tablePer || '-' },
    { title: 'Depth%', width: 70, render: (_, r) => r.depth_pc || r.depthPer || '-' },
    { title: 'Gridle', width: 80, render: (_, r) => r.gridle || r.girdle || '-' },
    { title: 'BGM', width: 60, render: (_, r) => r.bgm || '-' },
    { title: 'Eyeclean', width: 80, render: (_, r) => r.eyeclean || '-' },
    { title: 'Remark', width: 650, render: (_, r) => r.remark || '-' },
    {
      title: '',
      width: 50,
      fixed: 'right',
      render: (_, record) => (
        <Button type="text" danger icon={<Trash2 size={16} />} onClick={() => removeRow(record.key)} />
      ),
    },
  ];

  const columns = config.outwardType === 'sale' ? saleMasterColumns : genericColumns;

  return (
    <div className={`${styles.purchaseContainer} ${styles.purchaseContainerFixed}`}>
      <PageHeroHeader
        breadcrumb="TRANSACTION / STOCK"
        title={config.title}
        icon={<SwapOutlined />}
        actions={(
          <Button className={pageHeroHeaderStyles.actionBtn} icon={<RefreshCcw size={16} />} onClick={handleReset}>
            Reset
          </Button>
        )}
      />
      <Form form={form} layout="vertical" className={styles.formSection} onValuesChange={handleValuesChange}>
        <DynamicForm fields={headerFields} />
      </Form>
      <div className={`${styles.tableSection} ${styles.tableSectionScrollable}`}
      // style={{ '--inward-visible-rows': 1 }}
      >
        <Table
          columns={columns}
          dataSource={items}
          pagination={false}
          size="small"
          scroll={{ x: 3550, y: 4 * 54 }}
        />
        <div className={`${styles.footerStats} ${styles.footerStatsBar}`}>
          <div className={styles.footerStatsTotals}>
            <div className={styles.statItem}><label>Stones</label><span>{totalStats.pcs}</span></div>
            <div className={styles.statItem}><label>Carats</label><span>{totalStats.carats.toFixed(2)}</span></div>
            <div className={styles.statItem}><label>Amount</label><span className={styles.amount}>${totalStats.amount.toLocaleString()}</span></div>
          </div>
          <div className={styles.footerStatsActions}>
            <Button type="dashed" onClick={() => addRow(INITIAL_LINE)} icon={<PlusCircle size={16} />} className={styles.addLineBtn}>
              Add Line
            </Button>
            <Button type="primary" loading={submitting} icon={<CheckCircle size={18} />} className={styles.submitBtn} onClick={handleSubmit}>
              Submit {config.type.toUpperCase()}
            </Button>
          </div>
        </div>
      </div>

      {config.confirmBeforeSubmit ? (
        <BaseModal
          title={config.confirmTitle || `Confirm ${config.type.toUpperCase()} Outward`}
          isOpen={confirmModalOpen}
          onClose={() => setConfirmModalOpen(false)}
          onSave={executeSubmit}
          saveBtnText="Confirm & Submit"
          cancelBtnText="Cancel"
          loading={submitting}
          width={920}
          content={(
            <div>
              <div className={styles.confirmSummary}>
                <span><strong>Outward No:</strong> {form.getFieldValue('entryno') || '—'}</span>
                <span><strong>Party:</strong> {confirmPartyLabel}</span>
                <span><strong>Invoice:</strong> {form.getFieldValue('invoiceno') || '—'}</span>
                <span><strong>Stones:</strong> {totalStats.pcs}</span>
                <span><strong>Carats:</strong> {totalStats.carats.toFixed(2)}</span>
                <span><strong>Amount:</strong> ${totalStats.amount.toLocaleString()}</span>
              </div>
              <Table
                columns={CONFIRM_TABLE_COLUMNS}
                dataSource={filledLines}
                rowKey="key"
                pagination={false}
                size="small"
                bordered
                scroll={{ x: 'max-content', y: 280 }}
              />
            </div>
          )}
        />
      ) : null}
    </div>
  );
};

export default OutwardEntryForm;
