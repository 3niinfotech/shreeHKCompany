import React, { useMemo, useState, useRef, useEffect } from 'react';
import { Button, Card, Form, Select, DatePicker, Tag } from 'antd';
import { toastSuccess, toastError, toastWarning } from '../../utils/toastNotify';
import dayjs from 'dayjs';
import useFormHandleChange from '../../hooks/useFormHandleChange';
import { useFetchApi, usePostApiRequest } from '../../api/ApiFunction';
import { ENDPOINTS } from '../../api/endpoints';
import AdvancedFilterPanel, { filterPanelStyles } from '../../components/common/filters/AdvancedFilterPanel';
import { ReloadOutlined } from '@ant-design/icons';
import ExportExcelButton from '../../components/common/ExportExcelButton';
import { exportReportToExcel } from '../../utils/reportExcelExport';
import SkeletonAwareTable from '../../components/common/skeleton/SkeletonAwareTable';
import styles from '../../assets/scss/pages/report/groupReport.module.scss';
import useTableBodyScrollHeight from '../../hooks/useTableBodyScrollHeight';
import { SkuLink } from '../../hooks/useSkuModalAction';
import useBranchCompanies from '../../hooks/useBranchCompanies';

const REPORT_TYPES = [
    { value: 'memo', label: 'Memo' },
    { value: 'lab', label: 'Lab' },
    { value: 'sale', label: 'Sale' },
    { value: 'purchase', label: 'Purchase' },
    { value: 'close_memo', label: 'Close Memo' },
    { value: 'close_sale', label: 'Close Sale' },
];

const GroupReport = () => {
    const { form } = useFormHandleChange();
    const [tableData, setTableData] = useState([]);
    const [exporting, setExporting] = useState(false);

    const { data: filterOpts } = useFetchApi('reportFilterOpts', ENDPOINTS.report.filterOptions);
    const { data: companyData } = useFetchApi('GetCompany', ENDPOINTS.company.options);
    const { options: branchCompanies, defaultCompanyId, isLoading: isBranchCompanyLoading } = useBranchCompanies();
    const { mutate: fetchGroup, isPending: tableLoading } = usePostApiRequest(ENDPOINTS.report.group, 'groupReport', { showToast: false });

    const companyMetaMap = useMemo(() => {
        const map = new Map();
        for (const opt of branchCompanies || []) {
            map.set(Number(opt.value), {
                code: opt.code || '',
                name: opt.name || '',
            });
        }
        return map;
    }, [branchCompanies]);

    const companyOptions = useMemo(() => {
        const list = companyData?.Data || [];
        return [{ value: '0', label: 'All Party' }, ...list.map((c) => ({ value: String(c.id), label: c.name }))];
    }, [companyData]);

    const mainGroupOptions = useMemo(() => {
        const list = filterOpts?.Data?.mainGroups || [];
        return [{ value: '', label: 'All Main Group' }, ...list];
    }, [filterOpts]);

    const subGroupOptions = useMemo(() => {
        const list = filterOpts?.Data?.subGroups || [];
        return [{ value: '', label: 'All Sub Group' }, ...list];
    }, [filterOpts]);

    const initializedCompanyRef = useRef(null);
    useEffect(() => {
        if (defaultCompanyId && initializedCompanyRef.current !== defaultCompanyId) {
            initializedCompanyRef.current = defaultCompanyId;
            form.setFieldsValue({ filterCompanyId: Number(defaultCompanyId) });
        }
    }, [defaultCompanyId, form]);

    const handleSearch = () => {
        const v = form.getFieldsValue();
        const payload = {
            filterCompanyId: v.filterCompanyId ?? defaultCompanyId ?? undefined,
            report: v.reportType || 'memo',
            main_group: v.mainGroup || '',
            sub_group: v.subGroup || '',
            party: v.company || '0',
            cfrom: v.fromDate ? dayjs(v.fromDate).format('YYYY-MM-DD') : '',
            cto: v.toDate ? dayjs(v.toDate).format('YYYY-MM-DD') : '',
        };
        fetchGroup(payload, {
            onSuccess: (res) => setTableData((res?.Data || []).map((r, i) => ({ ...r, key: i }))),
        });
    };

    useEffect(() => {
        handleSearch();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    const columns = [
        { title: 'No', dataIndex: 'no', key: 'no', width: 60, align: 'center', fixed: 'left' },
        {
            title: 'Company',
            key: 'operating_company',
            width: 90,
            align: 'center',
            ellipsis: true,
            render: (_, record) => {
                const compId = record.company_id != null && record.company_id !== ''
                    ? Number(record.company_id)
                    : (record.operating_company_id != null ? Number(record.operating_company_id) : null);
                const meta = compId ? companyMetaMap.get(compId) : null;
                const code = meta?.code || meta?.name || (compId ? `Company #${compId}` : '—');
                return (
                    <Tag color="blue" title={meta?.name || undefined} style={{ fontWeight: 600 }}>
                        {code}
                    </Tag>
                );
            },
        },
        { title: 'US Date', dataIndex: 'date', key: 'usDate', width: 95, align: 'center', render: (v) => formatReportDate(v, true) },
        { title: 'Date', dataIndex: 'date', key: 'date', width: 100, align: 'center', render: (v) => formatReportDate(v, false) },
        { title: 'Invoice', dataIndex: 'invoice', key: 'invoice', width: 120, align: 'center' },
        { title: 'SKU', dataIndex: 'sku', key: 'sku', width: 100, render: (text, record) => <SkuLink sku={text} record={record} /> },
        { title: 'Lab', dataIndex: 'lab', key: 'lab', width: 50, align: 'center' },
        { title: 'Report No', dataIndex: 'reportNo', key: 'reportNo', width: 120, align: 'center' },
        { title: 'P.pcs', dataIndex: 'pcs', key: 'pcs', align: 'center', width: 50 },
        { title: 'P.Carat', dataIndex: 'carat', key: 'carat', align: 'center', width: 55 },
        {
            title: 'Price',
            dataIndex: 'price',
            key: 'price',
            align: 'right',
            width: 90,
            render: (v) => <span style={{ color: 'var(--color-success-dark)' }}>{v ?? '-'}</span>,
        },
        {
            title: 'Amount',
            dataIndex: 'amount',
            key: 'amount',
            align: 'right',
            width: 110,
            render: (v) => <span style={{ color: 'var(--color-primary-dark)' }}>{v ?? '-'}</span>,
        },
        { title: 'Shape', dataIndex: 'shape', key: 'shape', width: 60, align: 'center' },
        { title: 'Color', dataIndex: 'color', key: 'color', width: 40, align: 'center' },
        { title: 'Clarity', dataIndex: 'clarity', key: 'clarity', width: 80, align: 'center' },
        { title: 'Party', dataIndex: 'company', key: 'company', width: 220 },
        { title: 'Remark', dataIndex: 'remark', key: 'remark', width: 100 },
        { title: 'Main Group', dataIndex: 'mainGroup', key: 'mainGroup', width: 130 },
        { title: 'Sub Group', dataIndex: 'subGroup', key: 'subGroup', width: 130 },
    ];

    const handleClear = () => {
        form.resetFields();
        setTableData([]);
    };

    const getActiveCount = () => {
        const v = form.getFieldsValue();
        return [v.reportType, v.mainGroup, v.subGroup, v.company, v.fromDate, v.toDate].filter(Boolean).length;
    };

    const tableRef = useRef(null);
    const tableHeight = useTableBodyScrollHeight(tableRef, [tableData.length, tableLoading]);

    const formatReportDate = (value, isUsFormat = false) => {
        if (!value) return '-';
        const s = String(value).trim();
        if (!s || s === '-' || s.toLowerCase() === 'invalid date' || s.startsWith('0000-00-00')) return '-';
        const dmy = s.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})$/);
        if (dmy) {
            const dd = dmy[1].padStart(2, '0');
            const mm = dmy[2].padStart(2, '0');
            const yyyy = dmy[3].length === 2 ? `20${dmy[3]}` : dmy[3];
            return isUsFormat ? `${mm}-${dd}-${yyyy}` : `${dd}-${mm}-${yyyy}`;
        }
        const d = dayjs(s);
        if (d.isValid()) {
            return d.format(isUsFormat ? 'MM-DD-YYYY' : 'DD-MM-YYYY');
        }
        return '-';
    };

    const toUsDate = (value) => formatReportDate(value, true);

    const exportHeaders = [
        { title: 'US Date', key: 'usDate', width: 12, type: 'd', dateFormat: 'mm-dd-yyyy', accessor: (row) => row.date },
        { title: 'Date', key: 'date', width: 12, type: 'd', dateFormat: 'dd-mm-yyyy', accessor: (row) => row.date },
        { title: 'Invoice', key: 'invoice', width: 12 },
        { title: 'Sku', key: 'sku', width: 16 },
        { title: 'Lab', key: 'lab', width: 8 },
        { title: 'Report No', key: 'reportNo', width: 16, accessor: (row) => (row.reportNo != null && row.reportNo !== '' ? String(row.reportNo) : '') },
        { title: 'P.Pcs', key: 'pcs', width: 8, type: 'n', total: true, decimals: 0 },
        { title: 'P.Carat', key: 'carat', width: 10, type: 'n', total: true, decimals: 3 },
        { title: 'Price', key: 'price', width: 12, type: 'n', total: true, decimals: 2 },
        { title: 'Amount', key: 'amount', width: 14, type: 'n', total: true, decimals: 2 },
        { title: 'Shape', key: 'shape', width: 12 },
        { title: 'Color', key: 'color', width: 10 },
        { title: 'Clarity', key: 'clarity', width: 10 },
        { title: 'Company', key: 'company', width: 36 },
        { title: 'Remark', key: 'remark', width: 16 },
        { title: 'Main Group', key: 'mainGroup', width: 14 },
        { title: 'Sub_group', key: 'subGroup', width: 16 },
    ];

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
                fileName: 'group_report',
                sheetName: 'Group',
                title: 'Group Report',
                totals: true,
            });
            toastSuccess('Exported to Excel');
        } catch (err) {
            toastError(err.message || 'Export failed');
        } finally {
            setExporting(false);
        }
    };

    return (
        <div className={styles.pageContainer}>
            {/* <PageHeroHeader
                breadcrumb="REPORTS"
                title="Group Report"
                icon={<BarChartOutlined />}
                actions={(
                    <Button type="primary" icon={<FileUp size={16} />} loading={exporting} onClick={handleExport} disabled={!tableData.length}>
                        Export to Excel
                    </Button>
                )}
            /> */}

            <AdvancedFilterPanel
                title="Group Report"
                // subtitle="Choose report type, groups, company, and date range."
                activeCount={getActiveCount()}
                onClear={handleClear}
                clearDisabled={!getActiveCount()}
                onSearch={handleSearch}
                searchLoading={tableLoading}
                extraActions={
                    <>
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
                <div className={`${filterPanelStyles.filterInlineRow} ${styles.saleStockFilterForm}`}>
                    <Form form={form} initialValues={{ reportType: 'memo', company: '0' }}>
                        <div className={styles.filterFieldsFlex}>
                            <Form.Item name="filterCompanyId" className={styles.filterItem}>
                                <Select
                                    allowClear
                                    showSearch
                                    placeholder="All Company"
                                    options={branchCompanies}
                                    loading={isBranchCompanyLoading}
                                    optionFilterProp="label"
                                    popupMatchSelectWidth={false}
                                    className={styles.fieldDate}
                                />
                            </Form.Item>
                            <Form.Item name="reportType" className={styles.filterItem}>
                                <Select
                                    placeholder="Report Type"
                                    options={REPORT_TYPES}
                                    className={styles.fieldDate}
                                />
                            </Form.Item>
                            <Form.Item name="mainGroup" className={styles.filterItem}>
                                <Select
                                    allowClear
                                    showSearch
                                    placeholder="All Main Group"
                                    options={mainGroupOptions}
                                    optionFilterProp="label"
                                    className={styles.fieldDate}
                                />
                            </Form.Item>
                            <Form.Item name="subGroup" className={styles.filterItem}>
                                <Select
                                    allowClear
                                    showSearch
                                    placeholder="All Sub Group"
                                    options={subGroupOptions}
                                    optionFilterProp="label"
                                    className={styles.fieldDate}
                                />
                            </Form.Item>
                            <Form.Item name="company" className={styles.filterItem}>
                                <Select
                                    allowClear
                                    showSearch
                                    placeholder="All Party"
                                    options={companyOptions}
                                    optionFilterProp="label"
                                    className={styles.fieldDate}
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

            <Card className={styles.tableCard}>
                <div ref={tableRef} className="erp-table-container">
                    <SkeletonAwareTable
                        columns={columns}
                        dataSource={tableData}
                        loading={tableLoading}
                        pagination={false}
                        bordered
                        size="small"
                        scroll={{ x: "max-content", y: tableHeight }}
                        className={styles.customTable}
                    />
                </div>
            </Card>
        </div>
    );
};

export default GroupReport;
