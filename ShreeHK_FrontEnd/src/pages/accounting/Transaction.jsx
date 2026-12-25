import React, { useMemo, useState, useRef, useCallback, useEffect } from 'react';
import { Select, DatePicker, Typography, Button, Tag, Layout, Menu, Drawer, Grid } from 'antd';
import { useSearchParams } from 'react-router-dom';
import SkeletonAwareTable from '../../components/common/skeleton/SkeletonAwareTable';
import DoubleEntryVoucherPanel from './DoubleEntryVoucherPanel';
import LedgerBalancesPanel from './LedgerBalancesPanel';
import TrialBalancePanel from './TrialBalancePanel';
import GroupSummaryPanel from './GroupSummaryPanel';
import ProfitLossPanel from './ProfitLossPanel';
import BalanceSheetPanel from './BalanceSheetPanel';
import PartyLedgerPanel from './PartyLedgerPanel';
import DayBookPanel from './DayBookPanel';
import CashBankBookPanel from './CashBankBookPanel';
import AgeingReportPanel from './AgeingReportPanel';
import PeriodLockAndCashClosingPanel from './PeriodLockAndCashClosingPanel';
import PhaseNOReportsPanel from './PhaseNOReportsPanel';
import CurrencyAndRevalPanel from './CurrencyAndRevalPanel';
import DiamondReportsPanel from './DiamondReportsPanel';
import PhasePQPanel from './PhasePQPanel';
import StockValuationPanel from './StockValuationPanel';
import GstMasterPanel from './GstMasterPanel';
import PhaseJ3R1Panel from './PhaseJ3R1Panel';
import PhaseR3Panel from './PhaseR3Panel';
import PostingSettingsAndLogsPanel from './PostingSettingsAndLogsPanel';
import useAuthUser from '../../hooks/useAuthUser';
import {
    BookOutlined,
    TeamOutlined,
    CalendarOutlined,
    ReloadOutlined,
    BankOutlined,
    MenuOutlined,
} from '@ant-design/icons';
import dayjs from 'dayjs';
import { useFetchApi, usePostApiRequest } from '../../api/ApiFunction';
import { ENDPOINTS } from '../../api/endpoints';
import AdvancedFilterPanel, { FilterField, filterPanelStyles } from '../../components/common/filters/AdvancedFilterPanel';
import ExportExcelButton from '../../components/common/ExportExcelButton';
import { exportPartyReportToExcel } from '../../utils/reportExcelExport';
import { toastSuccess, toastWarning, toastError } from '../../utils/toastNotify';
import styles from '../../assets/scss/pages/accountings/transaction.module.scss';
import useTableBodyScrollHeight from '../../hooks/useTableBodyScrollHeight';
import useBranchCompanies from '../../hooks/useBranchCompanies';
import { hiddenFeatures } from './hiddenFeatures';

const { Option } = Select;
const { Text } = Typography;

const Transaction = () => {
    const authUser = useAuthUser();
    const perms = authUser?.permissions || [];
    const canViewVouchers = authUser?.isSuperAdmin || perms.includes('all') || perms.includes('accounting.vouchers_view') || perms.includes('accounting.vouchers_write') || perms.includes('accounting.transactions');
    const canWriteVouchers = authUser?.isSuperAdmin || perms.includes('all') || perms.includes('accounting.vouchers_write');
    const canViewReports = authUser?.isSuperAdmin || perms.includes('all') || perms.includes('accounting.reports_view') || perms.includes('accounting.transactions') || perms.includes('accounting.party_report');
    const [filterCompanyId, setFilterCompanyId] = useState('');
    const [selectedBook, setSelectedBook] = useState('');
    const [party, setParty] = useState('');
    const [otherParty, setOtherParty] = useState('');
    const [fromDate, setFromDate] = useState(null);
    const [toDate, setToDate] = useState(null);
    const [dataSource, setDataSource] = useState([]);
    const [hasSearched, setHasSearched] = useState(false);
    const [exporting, setExporting] = useState(false);

    const { data: bookData } = useFetchApi('accBooks', ENDPOINTS.accountingTxn.books);
    const { data: companyData } = useFetchApi('GetCompany', ENDPOINTS.company.options);
    const { options: branchCompanyOptions, defaultCompanyId, isLoading: isBranchCompanyLoading } = useBranchCompanies();
    const initializedCompanyRef = useRef(null);
    useEffect(() => {
        if (defaultCompanyId && initializedCompanyRef.current !== defaultCompanyId) {
            initializedCompanyRef.current = defaultCompanyId;
            setFilterCompanyId(Number(defaultCompanyId));
        }
    }, [defaultCompanyId]);
    const { mutate: fetchTxn, isPending: mutationLoading } = usePostApiRequest(ENDPOINTS.accountingTxn.list, 'accTransaction', { showToast: false });

    const isTableLoading = mutationLoading;

    const bookOptions = useMemo(() => {
        const list = bookData?.Data || [];
        return list.map((b) => {
            if (b && typeof b === 'object' && b.value != null) {
                return { value: String(b.value), label: String(b.label ?? b.value) };
            }
            const name = b?.name ?? String(b);
            return { value: name, label: name };
        });
    }, [bookData]);

    const partyOptions = useMemo(() => {
        const list = companyData?.Data || [];
        return list.map((c) => ({ value: c.name, label: c.name }));
    }, [companyData]);

    const partyNameById = useMemo(() => {
        const map = new Map();
        (companyData?.Data || []).forEach((c) => {
            if (c?.id != null) map.set(String(c.id), c.name);
            if (c?.name) map.set(String(c.name), c.name);
        });
        return map;
    }, [companyData]);

    const resolvePartyName = (val) => {
        if (val == null || val === '') return '-';
        return partyNameById.get(String(val)) || String(val);
    };

    const columns = [
        { title: 'No', dataIndex: 'no', key: 'no', width: 50, align: 'center' },
        {
            title: 'Company',
            dataIndex: 'company_code',
            key: 'company',
            width: 90,
            align: 'center',
            render: (v, r) => {
                const compOpt = (branchCompanyOptions || []).find((c) => Number(c.value) === Number(r.company));
                const code = v || compOpt?.code || '';
                if (!code) return '-';
                return (
                    <Tag color="blue" title={r.company_name || compOpt?.name || undefined} style={{ fontWeight: 600 }}>
                        {code}
                    </Tag>
                );
            },
        },
        { title: 'Date', dataIndex: 'date', key: 'date', width: 120, render: (v) => (v && dayjs(v).isValid() ? dayjs(v).format('DD-MM-YYYY') : (v || '-')) },
        { title: 'Account', dataIndex: 'account', key: 'account', width: 230 },
        { title: 'Party', dataIndex: 'party', key: 'party', width: 275, render: (v) => resolvePartyName(v) },
        { title: 'Other Party', dataIndex: 'otherParty', key: 'otherParty', width: 120, render: (v) => resolvePartyName(v) },
        { title: 'Cheque', dataIndex: 'cheque', key: 'cheque', width: 160 },
        { title: 'Description', dataIndex: 'description', key: 'description', ellipsis: true },
        {
            title: 'Credit',
            dataIndex: 'credit',
            key: 'credit',
            width: 100,
            align: 'right',
            className: 'text-success',
            render: (v) => (
                v != null && v !== '' && Number(v) !== 0 ? (
                    <Text strong style={{ color: 'var(--color-success, #2f9e6a)' }}>{v}</Text>
                ) : (
                    v || '-'
                )
            ),
        },
        {
            title: 'Debit',
            dataIndex: 'debit',
            key: 'debit',
            width: 100,
            align: 'right',
            className: 'text-danger',
            render: (v) => (
                v != null && v !== '' && Number(v) !== 0 ? (
                    <Text strong style={{ color: 'var(--color-danger, #d93025)' }}>{v}</Text>
                ) : (
                    v || '-'
                )
            ),
        },
        {
            title: 'Balance',
            dataIndex: 'balance',
            key: 'balance',
            width: 110,
            align: 'right',
            render: (v) => {
                if (v == null || v === '') return '-';
                const num = Number(v);
                const color = num > 0
                    ? 'var(--color-success, #2f9e6a)'
                    : num < 0
                        ? 'var(--color-danger, #d93025)'
                        : 'inherit';
                return <Text strong style={{ color }}>{v}</Text>;
            },
        },
    ];

    const handleSearch = useCallback((overrideFilters) => {
        const isOverride = overrideFilters && typeof overrideFilters === 'object' && !overrideFilters.nativeEvent && !overrideFilters.target && !overrideFilters._reactName;
        const filters = isOverride ? overrideFilters : {
            filterCompanyId: filterCompanyId || undefined,
            book: selectedBook || undefined,
            party: party || undefined,
            otherParty: otherParty || undefined,
            fromDate: fromDate ? dayjs(fromDate).format('DD-MM-YYYY') : undefined,
            toDate: toDate ? dayjs(toDate).format('DD-MM-YYYY') : undefined,
        };

        setHasSearched(true);
        fetchTxn(filters, {
            onSuccess: (res) => setDataSource((res?.data || []).map((r, i) => ({ ...r, key: i }))),
        });
    }, [fetchTxn, filterCompanyId, selectedBook, party, otherParty, fromDate, toDate]);

    const handleExport = async () => {
        if (!dataSource.length) {
            toastWarning('Run search first — no data to export.');
            return;
        }
        setExporting(true);
        try {
            const firstRow = dataSource[0] || {};
            const firstParty = resolvePartyName(firstRow.party);
            const firstOtherParty = resolvePartyName(firstRow.otherParty);
            const titleSource = party
                || otherParty
                || (firstParty !== '-' ? firstParty : '')
                || (firstOtherParty !== '-' ? firstOtherParty : '')
                || '';
            const title = titleSource ? `${titleSource} Report` : 'Transaction Report';
            const fileName = titleSource
                ? `${titleSource.replace(/[^a-zA-Z0-9_-]/g, '_')}_Report`
                : 'Transaction_Report';
            const exportRows = dataSource.map((row) => ({
                ...row,
                party: resolvePartyName(row.party),
                otherParty: resolvePartyName(row.otherParty),
            }));
            await exportPartyReportToExcel({
                rows: exportRows,
                title,
                fileName,
                sheetName: titleSource || 'Transaction Report',
            });
            toastSuccess('Exported to Excel');
        } catch (err) {
            toastError(err.message || 'Export failed');
        } finally {
            setExporting(false);
        }
    };

    const handleClearFilters = () => {
        setFilterCompanyId('');
        setSelectedBook('');
        setParty('');
        setOtherParty('');
        setFromDate(null);
        setToDate(null);
        setDataSource([]);
        setHasSearched(false);
    };

    const activeFilterCount = [
        filterCompanyId,
        selectedBook,
        party,
        otherParty,
        fromDate,
        toDate,
    ].filter(Boolean).length;

    const tableRef = useRef(null);
    const tableHeight = useTableBodyScrollHeight(
        tableRef,
        [dataSource.length, isTableLoading, hasSearched],
        { hasPagination: false }
    );

    const [searchParams, setSearchParams] = useSearchParams();
    const screens = Grid.useBreakpoint();
    const isNarrow = screens.md === false;
    const [siderCollapsed, setSiderCollapsed] = useState(false);
    const [drawerOpen, setDrawerOpen] = useState(false);

    const ledgerContent = (
        <div className={styles.ledgerTabPane}>
            <AdvancedFilterPanel
                title="Filter Transactions"
                subtitle=""
                onClear={handleClearFilters}
                clearDisabled={!activeFilterCount}
                onSearch={() => handleSearch()}
                searchLoading={isTableLoading}
                extraActions={(
                    <>
                        <Button type="default" icon={<ReloadOutlined />} className={filterPanelStyles.btnClear} onClick={() => handleSearch()} loading={isTableLoading}>
                            Reload
                        </Button>
                        <ExportExcelButton
                            loading={exporting}
                            onClick={handleExport}
                            disabled={!dataSource.length}
                        />
                    </>
                )}
            >
                <FilterField label="Company" icon={<BankOutlined />}>
                    <Select
                        allowClear
                        showSearch
                        optionFilterProp="label"
                        placeholder="All Company"
                        className={filterPanelStyles.filterControl}
                        value={filterCompanyId || undefined}
                        onChange={(v) => setFilterCompanyId(v || '')}
                        loading={isBranchCompanyLoading}
                        options={branchCompanyOptions}
                        popupMatchSelectWidth={false}
                    />
                </FilterField>

                <FilterField label="Book" icon={<BookOutlined />}>
                    <Select
                        allowClear
                        placeholder="Select book"
                        className={filterPanelStyles.filterControl}
                        value={selectedBook || undefined}
                        onChange={(v) => setSelectedBook(v || '')}
                        options={bookOptions}
                    />
                </FilterField>

                <FilterField label="Party" icon={<TeamOutlined />}>
                    <Select
                        allowClear
                        showSearch
                        optionFilterProp="children"
                        placeholder="Select party"
                        className={filterPanelStyles.filterControl}
                        value={party || undefined}
                        onChange={setParty}
                        virtual
                    >
                        {partyOptions.map((p) => (
                            <Option key={p.value} value={p.value}>{p.label}</Option>
                        ))}
                    </Select>
                </FilterField>

                <FilterField label="Other Party" icon={<TeamOutlined />}>
                    <Select
                        allowClear
                        showSearch
                        optionFilterProp="children"
                        placeholder="Select other party"
                        className={filterPanelStyles.filterControl}
                        value={otherParty || undefined}
                        onChange={setOtherParty}
                    >
                        {partyOptions.map((p) => (
                            <Option key={`o-${p.value}`} value={p.value}>{p.label}</Option>
                        ))}
                    </Select>
                </FilterField>

                <FilterField label="From Date" icon={<CalendarOutlined />}>
                    <DatePicker
                        format="DD-MM-YYYY"
                        value={fromDate}
                        onChange={setFromDate}
                        className={filterPanelStyles.filterControl}
                        placeholder="From date"
                    />
                </FilterField>

                <FilterField label="To Date" icon={<CalendarOutlined />}>
                    <DatePicker
                        format="DD-MM-YYYY"
                        value={toDate}
                        onChange={setToDate}
                        className={filterPanelStyles.filterControl}
                        placeholder="To date"
                    />
                </FilterField>
            </AdvancedFilterPanel>

            <div className={styles.tableWrap}>
                <div
                    ref={tableRef}
                    className={`${styles.tableBodyArea} erp-table-container`}
                    style={{ '--table-scroll-y': `${tableHeight}px` }}
                >
                    <SkeletonAwareTable
                        dataSource={dataSource}
                        columns={columns}
                        loading={isTableLoading}
                        locale={{
                            emptyText: hasSearched
                                ? 'No transactions found'
                                : 'Select filters and click Search to load transactions',
                        }}
                        pagination={false}
                        bordered
                        size="small"
                        scroll={{ x: 'max-content', y: tableHeight }}
                        className={styles.customTable}
                    />
                </div>
            </div>
        </div>
    );

    const tabGroups = [
        {
            key: 'grp-ledger-masters',
            label: 'Ledger and Masters',
            items: [
                { key: 'ledger', label: 'Transaction Ledger', render: () => ledgerContent },
                ...(canViewVouchers ? [{ key: 'balances', label: 'Ledger Balances', render: () => <LedgerBalancesPanel /> }] : []),
                ...(canViewReports ? [
                    { key: 'currency-fx', label: 'Currency & FX', render: () => <CurrencyAndRevalPanel /> },
                    { key: 'gst-hsn', label: 'GST & HSN', render: () => <GstMasterPanel /> },
                ] : []),
            ],
        },
        {
            key: 'grp-vouchers',
            label: 'Vouchers',
            items: canViewVouchers ? [
                { key: 'vouchers', label: 'Double-Entry Vouchers', render: () => <DoubleEntryVoucherPanel /> },
            ] : [],
        },
        {
            key: 'grp-books',
            label: 'Books',
            items: canViewReports ? [
                { key: 'party-ledger', label: 'Party Ledger', render: () => <PartyLedgerPanel /> },
                { key: 'day-book', label: 'Day Book', render: () => <DayBookPanel /> },
                { key: 'cash-bank-book', label: 'Cash & Bank Book', render: () => <CashBankBookPanel /> },
                { key: 'group-summary', label: 'Group Summary', render: () => <GroupSummaryPanel /> },
            ] : [],
        },
        {
            key: 'grp-reports',
            label: 'Reports',
            items: canViewReports ? [
                { key: 'trial-balance', label: 'Trial Balance', render: () => <TrialBalancePanel /> },
                { key: 'profit-loss', label: 'Profit & Loss', render: () => <ProfitLossPanel /> },
                { key: 'balance-sheet', label: 'Balance Sheet', render: () => <BalanceSheetPanel /> },
                { key: 'ageing', label: 'Ageing Report', render: () => <AgeingReportPanel /> },
                { key: 'more-reports', label: 'More Reports', render: () => <PhaseNOReportsPanel /> },
                { key: 'diamond-reports', label: 'Diamond Reports', render: () => <DiamondReportsPanel /> },
                { key: 'stock-valuation', label: 'Stock Valuation', render: () => <StockValuationPanel /> },
                { key: 'j3-r1', label: 'Dashboard & Costing', render: () => <PhaseJ3R1Panel /> },
                { key: 'phase-r3', label: 'Assets, Budget & Consolidation', render: () => <PhaseR3Panel /> },
            ] : [],
        },
        {
            key: 'grp-utilities',
            label: 'Utilities',
            items: canWriteVouchers ? [
                { key: 'period-lock-closing', label: 'Period Lock & Cash Closing', render: () => <PeriodLockAndCashClosingPanel /> },
                { key: 'banking-approvals', label: 'Cheques, Recon & Approvals', render: () => <PhasePQPanel /> },
                { key: 'posting-logs', label: 'Stock Posting', render: () => <PostingSettingsAndLogsPanel /> },
            ] : [],
        },
    ];

    const visibleGroups = tabGroups
        .map((grp) => ({
            ...grp,
            items: grp.items.filter((item) => !hiddenFeatures.includes(item.key)),
        }))
        .filter((grp) => grp.items.length > 0);

    const flatTabs = visibleGroups.flatMap((grp) => grp.items);
    const urlTab = searchParams.get('tab');
    const activeItem = flatTabs.find((t) => t.key === urlTab) || flatTabs[0];
    const activeTab = activeItem?.key || 'ledger';

    const selectTab = (key) => {
        setSearchParams({ tab: key }, { replace: true });
        setDrawerOpen(false);
    };

    const menuItems = visibleGroups.map((grp) => ({
        key: grp.key,
        type: 'group',
        label: grp.label,
        children: grp.items.map((item) => ({
            key: item.key,
            label: item.label,
        })),
    }));

    return (
        <div className={styles.pageContainer}>
            <Layout style={{ flex: 1, minHeight: 0, height: '100%', background: 'transparent' }}>
                {!isNarrow && (
                    <Layout.Sider
                        width={224}
                        collapsedWidth={0}
                        collapsible
                        collapsed={siderCollapsed}
                        onCollapse={setSiderCollapsed}
                        theme="light"
                        style={{
                            borderRight: '1px solid var(--color-border, #e5e7eb)',
                            overflowY: 'auto',
                            height: '100%',
                        }}
                    >
                        <Menu
                            mode="inline"
                            selectedKeys={[activeTab]}
                            items={menuItems}
                            onClick={({ key }) => selectTab(key)}
                            style={{ borderInlineEnd: 0, fontSize: 13 }}
                        />
                    </Layout.Sider>
                )}

                <Layout.Content
                    style={{
                        flex: 1,
                        minWidth: 0,
                        minHeight: 0,
                        height: '100%',
                        display: 'flex',
                        flexDirection: 'column',
                        overflow: 'hidden',
                    }}
                >
                    {isNarrow && (
                        <div style={{ padding: '6px 8px', borderBottom: '1px solid var(--color-border, #e5e7eb)', flexShrink: 0 }}>
                            <Button size="small" icon={<MenuOutlined />} onClick={() => setDrawerOpen(true)}>
                                {activeItem?.label || 'Transaction Ledger'}
                            </Button>
                            <Drawer
                                title="Accounting Sections"
                                placement="left"
                                open={drawerOpen}
                                onClose={() => setDrawerOpen(false)}
                                width={260}
                                styles={{ body: { padding: 0 } }}
                            >
                                <Menu
                                    mode="inline"
                                    selectedKeys={[activeTab]}
                                    items={menuItems}
                                    onClick={({ key }) => selectTab(key)}
                                    style={{ borderInlineEnd: 0, fontSize: 13 }}
                                />
                            </Drawer>
                        </div>
                    )}

                    <div
                        style={
                            activeTab === 'ledger'
                                ? { flex: 1, minHeight: 0, height: '100%', display: 'flex', flexDirection: 'column', overflow: 'hidden' }
                                : { flex: 1, minHeight: 0, height: '100%', overflowY: 'auto', padding: 10 }
                        }
                    >
                        {activeItem?.render()}
                    </div>
                </Layout.Content>
            </Layout>
        </div>
    );
};

export default Transaction;
