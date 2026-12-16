import React, { useMemo, useState, useRef, useEffect } from 'react';
import {
    Button, Card, Typography, Checkbox, Form, Select, Input, DatePicker, Tag,
} from 'antd';
import { toastSuccess, toastError, toastWarning } from '../../utils/toastNotify';
import { SearchOutlined, ReloadOutlined } from '@ant-design/icons';
import dayjs from 'dayjs';
import { formatDateDisplay } from '../../utils/dateDisplayFormat';
import { useFetchApi, usePostApiRequest } from '../../api/ApiFunction';
import { ENDPOINTS } from '../../api/endpoints';
import useFormHandleChange from '../../hooks/useFormHandleChange';
import AdvancedFilterPanel, { filterPanelStyles } from '../../components/common/filters/AdvancedFilterPanel';
import SkeletonAwareTable from '../../components/common/skeleton/SkeletonAwareTable';
import ExportExcelButton from '../../components/common/ExportExcelButton';
import { exportReportToExcel } from '../../utils/reportExcelExport';
import styles from '../../assets/scss/pages/report/TransactionReport.module.scss';
import useTableBodyScrollHeight from '../../hooks/useTableBodyScrollHeight';
import { SkuLink } from '../../hooks/useSkuModalAction';
import useAiSalesReport from '../../components/ai/useAiSalesReport';
import AIResultPanel from '../../components/ai/AIResultPanel';
import useBranchCompanies from '../../hooks/useBranchCompanies';

const { Text } = Typography;
const SALE_STATUS_OPTIONS = [
    { value: 'sale', label: 'Sale' },
    { value: 'memo', label: 'Memo' },
    { value: 'lab', label: 'Lab' },
    { value: 'purchase', label: 'Purchase' },
    { value: 'export', label: 'Export' },
    { value: 'open', label: 'Open Sale' },
    { value: 'close', label: 'Close Sale' },
];
const TYPE_OPTIONS = [
    { value: 'company', label: 'Party' },
    { value: 'sku', label: 'SKU' },
];

const PARTY_COLUMNS = [
    { title: 'No', dataIndex: 'no', key: 'no', width: 60, align: 'center' },
    {
        title: 'Company',
        dataIndex: 'company',
        key: 'company',
        width: 100,
        align: 'center',
        render: (v, r) => {
            const code = r.company_code || v || '';
            const baseName = r.company_name || '';
            if (!code || code === '-') return '-';
            return (
                <Tag color="blue" title={baseName || undefined} style={{ fontWeight: 600 }}>
                    {code}
                </Tag>
            );
        },
    },
    { title: 'Party', dataIndex: 'party', key: 'party', align: 'center', render: (v, r) => v || r.party_name || '-' },
    { title: 'Invoice', dataIndex: 'invoice', key: 'invoice', align: 'center' },
    { title: 'Date', dataIndex: 'date', key: 'date', align: 'center', render: (v) => formatDateDisplay(v) },
    { title: 'Pcs', dataIndex: 'pcs', key: 'pcs', align: 'center' },
    { title: 'Carat', dataIndex: 'carat', key: 'carat', align: 'center' },
    {
        title: 'Price',
        dataIndex: 'price',
        key: 'price',
        align: 'right',
        render: (v) => <span style={{ color: 'var(--color-success-dark)' }}>{v ?? '-'}</span>,
    },
    {
        title: 'Amount',
        dataIndex: 'amount',
        key: 'amount',
        align: 'right',
        render: (v) => <span style={{ color: 'var(--color-primary-dark)' }}>{v ?? '-'}</span>,
    },
    { title: 'Term', dataIndex: 'term', key: 'term', align: 'center' },
    { title: 'Due Date', dataIndex: 'dueDate', key: 'dueDate', align: 'center', render: (v) => formatDateDisplay(v) },
    { title: 'Reference', dataIndex: 'reference', key: 'reference', align: 'center' },
];

const PACKET_COLUMNS = [
    { title: 'No', dataIndex: 'no', key: 'no', width: 40, align: 'center' },
    { title: 'Date', dataIndex: 'out_date', key: 'out_date', width: 100, align: 'center', render: (v) => formatDateDisplay(v) },
    { title: 'Sku', dataIndex: 'sku', key: 'sku', width: 160, align: 'center', render: (text, record) => <SkuLink sku={text} record={record} /> },
    { title: 'Lab', dataIndex: 'lab', key: 'lab', width: 70, align: 'center' },
    { title: 'Report No.', dataIndex: 'report_no', key: 'report_no', width: 120, align: 'center' },
    { title: 'P.Pcs', dataIndex: 'polish_pcs', key: 'polish_pcs', width: 70, align: 'center' },
    { title: 'P.Carat', dataIndex: 'polish_carat', key: 'polish_carat', width: 80, align: 'center' },
    {
        title: 'Price',
        dataIndex: 'sell_price',
        key: 'sell_price',
        width: 90,
        align: 'right',
        render: (v, row) => (
            <span style={{ color: 'var(--color-success-dark)' }}>{v ?? row.purchase_price ?? '-'}</span>
        ),
    },
    {
        title: 'Amount',
        dataIndex: 'sell_amount',
        key: 'sell_amount',
        width: 100,
        align: 'right',
        render: (v, row) => (
            <span style={{ color: 'var(--color-primary-dark)' }}>{v ?? row.purchase_amount ?? '-'}</span>
        ),
    },
    { title: 'Shape', dataIndex: 'shape', key: 'shape', width: 90, align: 'center' },
    { title: 'Color', dataIndex: 'color', key: 'color', width: 70, align: 'center' },
    { title: 'Clarity', dataIndex: 'clarity', key: 'clarity', width: 80, align: 'center' },
    { title: 'Remark', dataIndex: 'remark', key: 'remark', width: 160, align: 'center' },
    {
        title: 'Company',
        dataIndex: 'company',
        key: 'company',
        width: 110,
        align: 'center',
        render: (v, r) => {
            const code = r.company_code || v || '';
            const baseName = r.company_name || '';
            if (!code || code === '-') return '-';
            return (
                <Tag color="blue" title={baseName || undefined} style={{ fontWeight: 600 }}>
                    {code}
                </Tag>
            );
        },
    },
    { title: 'Party', dataIndex: 'party', key: 'party', width: 180, align: 'center', render: (v, r) => v || r.party_name || '-' },
];

const formatExcelDate = (value) => formatDateDisplay(value, '');

const PARTY_EXCEL_HEADERS = [
    { title: 'NO', key: 'no', width: 6, align: 'center' },
    { title: 'Company', key: 'company', width: 32, align: 'left', accessor: (row) => String(row.company || row.company_name || '').toUpperCase() },
    { title: 'Type', key: 'type', width: 14, align: 'center', accessor: (row) => String(row.type || '').toUpperCase() },
    { title: 'Party', key: 'party', width: 32, align: 'left', accessor: (row) => String(row.party || row.party_name || '').toUpperCase() },
    { title: 'Invoice', key: 'invoice', width: 12, align: 'center' },
    { title: 'Date', key: 'date', width: 14, align: 'center', accessor: (row) => formatExcelDate(row.date) },
    { title: 'Term', key: 'term', width: 8, align: 'center' },
    { title: 'Due Date', key: 'dueDate', width: 14, align: 'center', accessor: (row) => formatExcelDate(row.dueDate) },
    { title: 'Pcs', key: 'pcs', width: 8, align: 'right', type: 'n', total: true, decimals: 0 },
    { title: 'Carat', key: 'carat', width: 10, align: 'right', type: 'n', total: true, decimals: 3 },
    { title: 'Price', key: 'price', width: 10, align: 'right', type: 'n', total: true, decimals: 2 },
    { title: 'Amount', key: 'amount', width: 14, align: 'right', type: 'n', total: true, decimals: 2 },
    { title: 'Reference', key: 'reference', width: 32, align: 'left' },
    { title: 'Paid Amt.', key: 'paid_amount', width: 12, align: 'right', type: 'n', total: true, decimals: 2, accessor: (row) => Number(row.paid_amount ?? 0) },
    { title: 'Due Amt.', key: 'due_amount', width: 14, align: 'right', type: 'n', total: true, decimals: 2, accessor: (row) => Number(row.due_amount ?? ((Number(row.amount) || 0) - (Number(row.paid_amount) || 0))) },
];

const PACKET_EXCEL_HEADERS = [
    { title: 'NO', key: 'no', width: 6, align: 'center' },
    { title: 'Date', key: 'out_date', width: 14, align: 'center', accessor: (row) => formatExcelDate(row.out_date) },
    { title: 'Sku', key: 'sku', width: 18, align: 'left' },
    { title: 'Lab', key: 'lab', width: 8, align: 'center' },
    { title: 'Report No.', key: 'report_no', width: 14, align: 'left' },
    { title: 'P.Pcs', key: 'polish_pcs', width: 10, align: 'right', type: 'n', total: true, decimals: 0 },
    { title: 'P.Carat', key: 'polish_carat', width: 10, align: 'right', type: 'n', total: true, decimals: 3 },
    { title: 'Price', key: 'sell_price', width: 12, align: 'right', type: 'n', total: true, decimals: 2, accessor: (row) => row.sell_price ?? row.purchase_price ?? '' },
    { title: 'Amount', key: 'sell_amount', width: 14, align: 'right', type: 'n', total: true, decimals: 2, accessor: (row) => row.sell_amount ?? row.purchase_amount ?? '' },
    { title: 'Shape', key: 'shape', width: 12, align: 'left' },
    { title: 'Color', key: 'color', width: 10, align: 'center' },
    { title: 'Clarity', key: 'clarity', width: 10, align: 'center' },
    { title: 'Company', key: 'company', width: 22, align: 'left', accessor: (row) => String(row.company || row.company_name || '').toUpperCase() },
    { title: 'Type', key: 'type', width: 14, align: 'center', accessor: (row) => String(row.type || '').toUpperCase() },
    { title: 'Party', key: 'party', width: 22, align: 'left', accessor: (row) => String(row.party || row.party_name || '').toUpperCase() },
    { title: 'Remark', key: 'remark', width: 18, align: 'left' },
];

const TransactionReport = () => {
    const { form } = useFormHandleChange();
    const [tableData, setTableData] = useState([]);
    const [exporting, setExporting] = useState(false);
    const [viewType, setViewType] = useState('party');

    const { data: companyData, isLoading: isCompanyLoading } = useFetchApi('GetCompany', ENDPOINTS.company.options);
    const { options: branchCompanyOptions, defaultCompanyId, isLoading: isBranchCompanyLoading } = useBranchCompanies();
    const { mutate: fetchTransaction, isPending: tableLoading } = usePostApiRequest(ENDPOINTS.report.transaction, 'transactionReport', { showToast: false });

    const initializedCompanyRef = useRef(null);
    useEffect(() => {
        if (defaultCompanyId && initializedCompanyRef.current !== defaultCompanyId) {
            initializedCompanyRef.current = defaultCompanyId;
            form.setFieldsValue({ filterCompanyId: Number(defaultCompanyId) });
        }
    }, [defaultCompanyId, form]);

    const companyOptions = useMemo(() => {
        const actualData = Array.isArray(companyData)
            ? companyData?.Data
            : (companyData?.Data || []);

        if (actualData.length === 0) {
            return [{ value: 'all', label: 'All Party' }];
        }

        const apiOptions = actualData.map(item => ({
            value: String(item.id),
            label: item.name ? item.name.trim() : `Unknown (${item.id})`
        }));

        return [{ value: 'all', label: 'All Party' }, ...apiOptions];
    }, [companyData]);

    const {
        loading: aiReportLoading,
        result: aiReportResult,
        error: aiReportError,
        panelOpen: aiPanelOpen,
        setPanelOpen: setAiPanelOpen,
    } = useAiSalesReport();

    const handleSearch = () => {
        const v = form.getFieldsValue();
        // Form uses "location" select (company list); keep company as fallback.
        const selectedParty = v.location || v.company;
        const company = selectedParty && selectedParty !== 'all' ? selectedParty : '0';
        const type = v.type === 'sku' ? 'packet' : 'party';
        const saleStatus = v.saleStatus || 'sale';

        fetchTransaction({
            filterCompanyId: v.filterCompanyId || undefined,
            type,
            saleStatus,
            report: saleStatus === 'close' ? 'close_sale' : saleStatus === 'open' || saleStatus === 'report' ? 'sale' : saleStatus,
            party: company,
            company,
            invoice: (v.invoiceNo || '').trim(),
            cfrom: v.fromDate ? dayjs(v.fromDate).format('YYYY-MM-DD') : '',
            cto: v.toDate ? dayjs(v.toDate).format('YYYY-MM-DD') : '',
            gia: v.gia || false,
            nonGia: v.nonGia || false,
            limit: 10000,
        }, {
            onSuccess: (res) => {
                setViewType(type);
                const rows = res?.Data || res?.data || [];
                setTableData((Array.isArray(rows) ? rows : []).map((row, i) => ({
                    ...row,
                    type: String(row.type || row.outward_type || row.inward_type || saleStatus || '').toUpperCase(),
                    key: row.key ?? i + 1,
                })));
            },
        });
    };

    const isPacket = viewType === 'packet';
    const columns = isPacket ? PACKET_COLUMNS : PARTY_COLUMNS;
    const exportHeaders = isPacket ? PACKET_EXCEL_HEADERS : PARTY_EXCEL_HEADERS;

    const handleExport = async () => {
        if (!tableData.length) {
            toastWarning('Run search first — no data to export.');
            return;
        }
        setExporting(true);
        try {
            await exportReportToExcel({
                headers: exportHeaders,
                rows: tableData,
                fileName: isPacket ? 'sku_report' : 'company_report',
                sheetName: isPacket ? 'SKU Report' : 'Company Report',
                title: isPacket ? 'Stock Report' : 'Company Report',
                totals: true,
            });
            toastSuccess('Exported to Excel');
        } catch (err) {
            toastError(err.message || 'Export failed');
        } finally {
            setExporting(false);
        }
    };

    const totals = useMemo(() => {
        let totalPcs = 0;
        let totalCarat = 0;
        let totalAmount = 0;
        tableData.forEach((row) => {
            if (isPacket) {
                totalPcs += Number(row.polish_pcs) || 0;
                totalCarat += Number(row.polish_carat) || 0;
                totalAmount += Number(row.sell_amount ?? row.purchase_amount) || 0;
            } else {
                totalPcs += Number(row.pcs) || 0;
                totalCarat += Number(row.carat) || 0;
                totalAmount += Number(row.amount) || 0;
            }
        });
        return {
            count: tableData.length,
            totalPcs,
            totalCarat,
            totalAmount,
        };
    }, [tableData, isPacket]);

    const tableRef = useRef(null);
    // Totals bar is a sibling below the table (not Table.Summary) so it cannot be clipped
    const tableHeight = useTableBodyScrollHeight(tableRef, [tableData.length, tableLoading, totals.count]);

    return (
        <div className={styles.pageContainer}>
            {/* <PageHeroHeader
                breadcrumb="REPORTS"
                title="Transaction Report"
                icon={<BarChartOutlined />}
                actions={(
                    <>
                        <Button
                            icon={<Sparkles size={16} />}
                            onClick={() => runSalesReport(tableData)}
                            loading={aiReportLoading}
                            disabled={!tableData.length}
                        >
                            Generate AI Report
                        </Button>
                        <Button type="primary" icon={<FileUp />} className={styles.exportBtn} loading={exporting} onClick={handleExport} disabled={!tableData.length}>
                            Export to Excel
                        </Button>
                    </>
                )}
            /> */}

            <AdvancedFilterPanel
                // title="Filter Transaction Report"
                title="Transaction Report"
                // subtitle="Refine by sale status, company, location, invoice, and dates."
                showClear={false}
                onSearch={handleSearch}
                searchLoading={tableLoading}
                extraActions={
                    <>
                        {/* <Button
                            icon={<Sparkles size={16} />}
                            onClick={() => runSalesReport(tableData)}
                            loading={aiReportLoading}
                            disabled={!tableData.length}
                        >
                            Generate AI Report
                        </Button> */}
                        <Button type="default" icon={<ReloadOutlined />} className={filterPanelStyles.btnClear} onClick={handleSearch} loading={tableLoading}>
                            Reload
                        </Button>
                        <ExportExcelButton
                            loading={exporting}
                            onClick={handleExport}
                            disabled={!tableData.length}
                        />
                    </>
                }
            >
                <div className={`${filterPanelStyles.filterInlineRow} ${styles.transactionFilterForm}`}>
                    <Form
                        form={form}
                        initialValues={{ saleStatus: 'sale', type: 'company', company: 'all', location: 'all', gia: false, nonGia: false }}
                    >
                        <div className={styles.filterFieldsFlex}>
                            <Form.Item name="filterCompanyId" className={styles.filterItem}>
                                <Select
                                    allowClear
                                    showSearch
                                    placeholder="All Company"
                                    options={branchCompanyOptions}
                                    loading={isBranchCompanyLoading}
                                    optionFilterProp="label"
                                    popupMatchSelectWidth={false}
                                    className={styles.fieldMd}
                                />
                            </Form.Item>

                            <Form.Item name="saleStatus" className={styles.filterItem}>
                                <Select
                                    placeholder="Sale Status"
                                    options={SALE_STATUS_OPTIONS}
                                    className={styles.fieldMd}
                                />
                            </Form.Item>

                            <Form.Item name="type" className={styles.filterItem}>
                                <Select
                                    placeholder="Type"
                                    options={TYPE_OPTIONS}
                                    className={styles.fieldMd}
                                />
                            </Form.Item>

                            {/* <Form.Item name="company" className={styles.filterItem}>
                                <Select
                                    allowClear
                                    showSearch
                                    placeholder="All Companies"
                                    options={companyOptions}
                                    loading={isCompanyLoading}
                                    optionFilterProp="label"
                                    virtual
                                    className={styles.fieldLg}
                                />
                            </Form.Item> */}

                            <Form.Item name="location" className={styles.filterItem}>
                                <Select
                                    allowClear
                                    showSearch
                                    placeholder="All Party"
                                    options={companyOptions}
                                    loading={isCompanyLoading}
                                    optionFilterProp="label"
                                    className={styles.fieldLg}
                                />
                            </Form.Item>

                            <div className={styles.giaChecks}>
                                <Form.Item name="gia" valuePropName="checked" noStyle>
                                    <Checkbox>GIA</Checkbox>
                                </Form.Item>
                                <Form.Item name="nonGia" valuePropName="checked" noStyle>
                                    <Checkbox>N-GIA</Checkbox>
                                </Form.Item>
                            </div>

                            <Form.Item name="invoiceNo" className={styles.filterItem}>
                                <Input
                                    allowClear
                                    placeholder="Invoice No..."
                                    prefix={<SearchOutlined />}
                                    className={styles.fieldLg}
                                    onPressEnter={handleSearch}
                                />
                            </Form.Item>

                            <Form.Item name="fromDate" className={styles.filterItem}>
                                <DatePicker placeholder="From Date" className={styles.fieldDate} format="DD-MM-YYYY" />
                            </Form.Item>

                            <Form.Item name="toDate" className={styles.filterItem}>
                                <DatePicker placeholder="To Date" className={styles.fieldDate} format="DD-MM-YYYY" />
                            </Form.Item>
                        </div>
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

            <Card className={styles.tableCard}>
                <div ref={tableRef} className="erp-table-container">
                    <SkeletonAwareTable
                        columns={columns}
                        dataSource={tableData}
                        loading={tableLoading}
                        pagination={false}
                        bordered
                        size="small"
                        className={styles.customTable}
                        scroll={{ x: "max-content", y: tableHeight }}
                    />
                </div>
                {totals.count > 0 ? (
                    <div className={styles.totalsBar} role="status">
                        <Text strong className={styles.totalsLabel}>
                            Total ({totals.count})
                        </Text>
                        <div className={styles.totalsMetrics}>
                            <span>
                                Pcs: <Text strong>{totals.totalPcs}</Text>
                            </span>
                            <span>
                                Carat: <Text strong>{totals.totalCarat.toFixed(3)}</Text>
                            </span>
                            <span>
                                Amount: <Text strong>{totals.totalAmount.toFixed(2)}</Text>
                            </span>
                        </div>
                    </div>
                ) : null}
            </Card>
        </div>
    );
};

export default TransactionReport;
