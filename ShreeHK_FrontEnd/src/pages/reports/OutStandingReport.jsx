import React, { useState, useMemo, useEffect, useRef } from 'react';
import { Button, Card, Form, Table, Tag } from 'antd';
import { toastSuccess, toastError, toastWarning } from '../../utils/toastNotify';
import dayjs from 'dayjs';
import { cssVar } from '../../theme';
import { useLocation } from 'react-router-dom';
import { ReloadOutlined } from '@ant-design/icons';
import TransactionInvoicePreviewModal from '../../components/transaction/invoice/TransactionInvoicePreviewModal';
import { fetchOutwardById } from '../../api/services/outwardService';
import api from '../../api/client/axiosInstance';
import { ENDPOINTS } from '../../api/endpoints';
import AIResultPanel from '../../components/ai/AIResultPanel';
import useAiSalesReport from '../../components/ai/useAiSalesReport';
import useFiltersFormFields from '../../components/common/filters/FilterFormFields';
import { useFetchApi, usePostApiRequest } from '../../api/ApiFunction';
import OutstandingCalculationModal from './OutstandingcalculationModal';
import AdvancedFilterPanel, { filterPanelStyles } from '../../components/common/filters/AdvancedFilterPanel';
import ExportExcelButton from '../../components/common/ExportExcelButton';
import { exportReportToExcel } from '../../utils/reportExcelExport';
import useTableBodyScrollHeight from '../../hooks/useTableBodyScrollHeight';
import styles from '../../assets/scss/pages/report/outStanding.module.scss';
import SkeletonAwareTable from '../../components/common/skeleton/SkeletonAwareTable';
import useBranchCompanies from '../../hooks/useBranchCompanies';
import CompanyCodeBadge from '../../components/common/CompanyCodeBadge';

const OutStandingReport = () => {
    const [tableData, setTableData] = useState([]);
    const [open, setOpen] = useState(false);
    const [selectedRow, setSelectedRow] = useState(null);
    const [exporting, setExporting] = useState(false);
    const [invoiceModal, setInvoiceModal] = useState({ open: false, record: null });

    const handleOpenInvoiceModal = async (record) => {
        if (!record || !record.id) return;
        const isInward = record.type === 'purchase' || record.type === 'import';
        try {
            if (isInward) {
                const res = await api.get(`/inward/?id=${record.id}`);
                if (res?.data?.status && res?.data?.Data) {
                    setInvoiceModal({
                        open: true,
                        record: {
                            ...record,
                            ...res.data.Data,
                            products: Array.isArray(res.data.products) ? res.data.products : [],
                        },
                    });
                    return;
                }
            } else {
                const res = await fetchOutwardById(record.id);
                if (res?.status && res?.Data) {
                    setInvoiceModal({
                        open: true,
                        record: {
                            ...record,
                            ...res.Data,
                            products: Array.isArray(res.products) ? res.products : [],
                        },
                    });
                    return;
                }
            }
        } catch (err) {
            console.error('Failed to load invoice details', err);
        }
        setInvoiceModal({ open: true, record });
    };
    const location = useLocation();
    const { data: companyData, isLoading: isCompanyLoading } = useFetchApi('GetCompany', ENDPOINTS.company.options);
    const { options: branchCompanyOptions, defaultCompanyId, isLoading: isBranchCompanyLoading } = useBranchCompanies();
    const { mutate: fetchData, isPending: isSubmitting } = usePostApiRequest(ENDPOINTS.report.outstanding, 'outstanding', { showToast: false });
    const {
        loading: aiReportLoading,
        result: aiReportResult,
        error: aiReportError,
        panelOpen: aiPanelOpen,
        setPanelOpen: setAiPanelOpen,
    } = useAiSalesReport();

    const companyOptions = useMemo(() => {
        const actualData = companyData?.Data || (Array.isArray(companyData) ? companyData : []);
        return [{ value: '', label: 'All Party' }, ...actualData.map(item => ({
            value: String(item.id),
            label: item.name ? item.name.trim() : `Unknown (${item.id})`
        }))];
    }, [companyData]);

    const { renderFilters, form } = useFiltersFormFields(
        ['company', 'invoice', 'type', 'party', 'date'],
        {
            companyOptions: branchCompanyOptions,
            isCompanyLoading: isBranchCompanyLoading,
            typeOptions: [{ value: 'sale', label: 'Sale Type' }, { value: 'purchase', label: 'Purchase Type' }],
            partyOptions: companyOptions,
            isPartyLoading: isCompanyLoading,
            separateDate: true,
        }
    );

    const initializedCompanyRef = useRef(null);
    const invoiceDebounceRef = useRef(null);

    useEffect(() => () => {
        if (invoiceDebounceRef.current) clearTimeout(invoiceDebounceRef.current);
    }, []);

    useEffect(() => {
        if (defaultCompanyId && initializedCompanyRef.current !== defaultCompanyId) {
            initializedCompanyRef.current = defaultCompanyId;
            form.setFieldsValue({ filterCompanyId: Number(defaultCompanyId) });
        }
    }, [defaultCompanyId, form]);

    const handleFilterValuesChange = (changedValues, allValues) => {
        if (invoiceDebounceRef.current) {
            clearTimeout(invoiceDebounceRef.current);
            invoiceDebounceRef.current = null;
        }
        if (Object.prototype.hasOwnProperty.call(changedValues, 'invoiceNo')) {
            invoiceDebounceRef.current = setTimeout(() => {
                handleSearch(allValues);
            }, 350);
            return;
        }
        handleSearch(allValues);
    };

    const selectedType = Form.useWatch('type', form) || 'sale';
    const isPurchase = selectedType === 'purchase';

    const handleSearch = (currentValues) => {
        const fromDateVal = currentValues.startDate || currentValues.dateRange?.[0];
        const toDateVal = currentValues.endDate || currentValues.dateRange?.[1];

        const payload = {
            filterCompanyId: currentValues.filterCompanyId || undefined,
            from: fromDateVal ? dayjs(fromDateVal).format('YYYY-MM-DD') : "",
            to: toDateVal ? dayjs(toDateVal).format('YYYY-MM-DD') : "",
            invoiceno: currentValues.invoiceNo || "",
            party: currentValues.party || "",
            type: currentValues.type || "sale",
        };

        fetchData(payload, {
            onSuccess: (res) => {
                const rawData = res?.Data || res?.data || [];

                if (Array.isArray(rawData)) {
                    setTableData(rawData);
                } else {
                    setTableData([]);
                }
            }
        });
    };

    const columns = [
        {
            title: 'No',
            key: 'no',
            width: 50,
            align: 'center',
            render: (_, __, idx) => idx + 1
        },
        {
            title: 'Entry No',
            dataIndex: 'entryno',
            key: 'entryno',
            align: 'center',
            render: (text, record) => (
                <span
                    style={{ color: '#1F2937', cursor: 'pointer', fontWeight: 600, fontSize: '14px' }}
                    onClick={() => openModal(record)}
                >
                    {text ? (String(text).startsWith('#') ? text : `#${text}`) : '-'}
                </span>
            )
        },
        {
            title: 'Company',
            dataIndex: 'company_code',
            key: 'company',
            width: 100,
            align: 'center',
            render: (v, record) => {
                const code = record.company_code || record.company_shortcut || v || '';
                const baseName = record.company_name || '';
                if (!code || code === '-') return '-';
                return (
                    <CompanyCodeBadge
                        companyId={record.company}
                        code={code}
                        name={baseName}
                        title={baseName || undefined}
                    />
                );
            },
        },
        { title: 'Party', dataIndex: 'name', key: 'party', width: 220, align: 'center', render: (v, r) => v || r.party_name || '-' },
        {
            title: 'Invoice',
            dataIndex: 'invoiceno',
            key: 'invoiceno',
            align: 'center',
            render: (v, record) => {
                if (!v) return '-';
                return (
                    <a
                        href={`#invoice-${v}`}
                        role="button"
                        style={{ fontWeight: 600, textDecoration: 'none', color: '#1677ff' }}
                        onClick={(e) => {
                            e.preventDefault();
                            e.stopPropagation();
                            handleOpenInvoiceModal(record);
                        }}
                        title={`View Invoice ${v}`}
                    >
                        {v}
                    </a>
                );
            },
        },
        { title: 'Date', dataIndex: 'invoicedate', key: 'invoicedate', align: 'center', render: (v) => (v && dayjs(v).isValid() ? dayjs(v).format('DD-MM-YYYY') : (v || '-')) },
        {
            title: 'Term',
            dataIndex: 'terms',
            key: 'terms',
            align: 'center',
            render: (val) => <Tag color="blue">{val || 0} Days</Tag>
        },
        { title: 'Due Date', dataIndex: 'due_date', key: 'due_date', align: 'center', render: (v) => (v && dayjs(v).isValid() ? dayjs(v).format('DD-MM-YYYY') : (v || '-')) },
        {
            title: 'Pcs',
            dataIndex: 'pcs',
            key: 'pcs',
            align: 'right',
            render: (val) => Number(val || 0).toLocaleString()
        },
        {
            title: 'Carat',
            dataIndex: 'carat',
            key: 'carat',
            align: 'right',
            render: (val) => Number(val || 0).toFixed(3)
        },
        { title: 'Reference', dataIndex: 'reference', key: 'reference', align: 'center' },
        {
            title: 'Amount',
            dataIndex: 'final_amount',
            key: 'amount',
            align: 'right',
            render: (val, record) => (
                <b style={{ color: cssVar('color-primary-dark') }}>
                    {Number(val ?? record?.amount ?? 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </b>
            ),
        },
        {
            title: isPurchase ? 'Paid Amount' : 'Received Amount',
            dataIndex: 'paid_amount',
            key: isPurchase ? 'paid_amount' : 'received_amount',
            align: 'right',
            render: (val, record) => (
                <span style={{ color: cssVar('color-success') }}>
                    {Number(val ?? record?.received_amount ?? record?.paid_amount ?? 0).toLocaleString(undefined, { minimumFractionDigits: 2 })}
                </span>
            )
        },
        {
            title: 'Due Amount',
            dataIndex: 'due_amount',
            key: 'due_amount',
            align: 'right',
            render: (val) => <span style={{ color: cssVar('color-error') }}>{Number(val || 0).toLocaleString(undefined, { minimumFractionDigits: 2 })}</span>
        },
    ];

    const openModal = (record) => {
        setSelectedRow(record);
        setOpen(true);
    };

    const closeModal = () => {
        setOpen(false);
        setSelectedRow(null);
    };

    const exportHeaders = [
        { title: 'Entry No', key: 'entryno', width: 16, align: 'center', accessor: (row) => row.entryno ? (String(row.entryno).startsWith('#') ? row.entryno : `#${row.entryno}`) : '' },
        { title: 'Company', key: 'company_code', width: 14, align: 'center', accessor: (row) => String(row.company_code || row.company || '').toUpperCase() },
        { title: 'Party', key: 'name', width: 42, align: 'center', accessor: (row) => String(row.name || row.party_name || '').toUpperCase() },
        { title: 'Invoice', key: 'invoiceno', width: 12, align: 'center' },
        { title: 'Date', key: 'invoicedate', width: 14, align: 'center' },
        { title: 'Term', key: 'terms', width: 10, align: 'center' },
        { title: 'Due Date', key: 'due_date', width: 14, align: 'center' },
        { title: 'Pcs', key: 'pcs', width: 8, align: 'center', type: 'n', total: true, decimals: 0, accessor: (row) => Number(row.pcs) || 0 },
        { title: 'Carat', key: 'carat', width: 10, align: 'center', type: 'n', total: true, decimals: 3, accessor: (row) => Number(row.carat) || 0 },
        {
            title: 'Price', key: 'price', width: 10, align: 'center', type: 'n', total: true, decimals: 2, accessor: (row) => {
                const carat = Number(row.carat) || 0;
                const amount = Number(row.final_amount) || 0;
                return carat > 0 ? Number((amount / carat).toFixed(2)) : 0;
            }
        },
        { title: 'Amount', key: 'final_amount', width: 14, align: 'center', type: 'n', total: true, decimals: 2, accessor: (row) => Number(row.final_amount) || 0 },
        { title: 'Reference', key: 'reference', width: 32, align: 'center' },
        { title: isPurchase ? 'Paid Amt.' : 'Received Amt.', key: 'paid_amount', width: 14, align: 'center', type: 'n', total: true, decimals: 2, accessor: (row) => Number(row.paid_amount ?? row.received_amount) || 0 },
        { title: 'Due Amt.', key: 'due_amount', width: 14, align: 'center', type: 'n', total: true, decimals: 2, accessor: (row) => Number(row.due_amount) || 0 },
    ];

    const handleExport = async () => {
        if (!tableData.length) {
            toastWarning('Run search first — no data to export.');
            return;
        }
        setExporting(true);
        try {
            const rows = tableData.map((row, idx) => ({ ...row, no: idx + 1 }));
            await exportReportToExcel({
                headers: exportHeaders,
                rows,
                fileName: 'outstanding_report',
                sheetName: 'Outstanding',
                title: 'Outstanding Report',
                totals: true,
            });
            toastSuccess('Exported to Excel');
        } catch (err) {
            toastError(err.message || 'Export failed');
        } finally {
            setExporting(false);
        }
    };

    // Prefill filters from navigation state only — do not auto-fetch.
    useEffect(() => {
        const incomingRange = location.state?.dateRange;
        if (incomingRange && incomingRange.length === 2) {
            form.setFieldsValue({
                dateRange: [dayjs(incomingRange[0]), dayjs(incomingRange[1])],
            });
            window.history.replaceState({}, document.title);
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    const tableRef = useRef(null);
    const tableHeight = useTableBodyScrollHeight(tableRef, [tableData.length, isSubmitting]);

    return (
        <div className={styles.pageContainer}>
            <AdvancedFilterPanel
                title="Outstanding Report"
                // subtitle="Filter by type, party, invoice, and date range."
                showClear={false}
                onSearch={() => handleSearch(form.getFieldsValue())}
                searchLoading={isSubmitting}
                extraActions={(
                    <>
                        <Button
                            type="default"
                            icon={<ReloadOutlined />}
                            className={filterPanelStyles.btnClear}
                            onClick={() => handleSearch(form.getFieldsValue())}
                            loading={isSubmitting}
                        >
                            Reload
                        </Button>
                        <ExportExcelButton
                            loading={exporting}
                            onClick={handleExport}
                            disabled={!tableData.length}
                        />
                    </>
                )}
            >
                <div className={`${filterPanelStyles.filterInlineRow} ${styles.filterRow}`}>
                    <Form form={form} onValuesChange={handleFilterValuesChange}>
                        {renderFilters()}
                    </Form>
                </div>
            </AdvancedFilterPanel>

            <AIResultPanel
                title="AI Sales Report"
                loading={aiReportLoading}
                result={aiReportResult}
                error={aiReportError}
                open={aiPanelOpen}
                onOpenChange={setAiPanelOpen}
            />

            <Card styles={{ body: { padding: 0 } }} className={styles.tableCard}>
                <div ref={tableRef} className="erp-table-container">
                    <SkeletonAwareTable
                        columns={columns}
                        dataSource={tableData}
                        pagination={false}
                        bordered
                        size="small"
                        loading={isSubmitting}
                        rowKey="id"
                        scroll={{ x: "max-content", y: tableHeight }}
                        className={styles.customTable}
                        summary={(pageData) => {
                            if (!pageData || !pageData.length) return null;
                            let totalPcs = 0;
                            let totalCarat = 0;
                            let totalAmount = 0;
                            let totalPaid = 0;
                            let totalDue = 0;
                            pageData.forEach((row) => {
                                totalPcs += Number(row.pcs || 0);
                                totalCarat += Number(row.carat || 0);
                                totalAmount += Number(row.final_amount ?? row.amount ?? 0);
                                totalPaid += Number(row.paid_amount ?? row.received_amount ?? 0);
                                totalDue += Number(row.due_amount || 0);
                            });
                            return (
                                <Table.Summary fixed="bottom">
                                    <Table.Summary.Row style={{ background: '#fafafa', fontWeight: 700 }}>
                                        <Table.Summary.Cell index={0} align="center">
                                            Total
                                        </Table.Summary.Cell>
                                        <Table.Summary.Cell index={1} />
                                        <Table.Summary.Cell index={2} />
                                        <Table.Summary.Cell index={3} />
                                        <Table.Summary.Cell index={4} />
                                        <Table.Summary.Cell index={5} />
                                        <Table.Summary.Cell index={6} />
                                        <Table.Summary.Cell index={7} />
                                        <Table.Summary.Cell index={8} align="right">
                                            {totalPcs.toLocaleString()}
                                        </Table.Summary.Cell>
                                        <Table.Summary.Cell index={9} align="right">
                                            {totalCarat.toFixed(3)}
                                        </Table.Summary.Cell>
                                        <Table.Summary.Cell index={10} />
                                        <Table.Summary.Cell index={11} align="right">
                                            <span style={{ color: cssVar('color-primary-dark') }}>
                                                {totalAmount.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                            </span>
                                        </Table.Summary.Cell>
                                        <Table.Summary.Cell index={12} align="right">
                                            <span style={{ color: cssVar('color-success') }}>
                                                {totalPaid.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                            </span>
                                        </Table.Summary.Cell>
                                        <Table.Summary.Cell index={13} align="right">
                                            <span style={{ color: cssVar('color-error') }}>
                                                {totalDue.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                            </span>
                                        </Table.Summary.Cell>
                                    </Table.Summary.Row>
                                </Table.Summary>
                            );
                        }}
                    />
                </div>

                <OutstandingCalculationModal
                    open={open}
                    data={selectedRow}
                    onClose={closeModal}
                    onSaved={() => {
                        closeModal();
                        handleSearch(form.getFieldsValue());
                    }}
                />

                <TransactionInvoicePreviewModal
                    open={invoiceModal.open}
                    onClose={() => setInvoiceModal({ open: false, record: null })}
                    record={invoiceModal.record}
                    printType={invoiceModal.record?.type === 'purchase' || invoiceModal.record?.type === 'import' ? 'purchase' : 'sale'}
                    invoiceTitle={
                        invoiceModal.record?.type === 'purchase' || invoiceModal.record?.type === 'import'
                            ? 'Purchase Invoice'
                            : invoiceModal.record?.type === 'export'
                            ? 'Export Invoice'
                            : 'Sale Invoice'
                    }
                />
            </Card>
        </div>
    );
};

export default OutStandingReport;
