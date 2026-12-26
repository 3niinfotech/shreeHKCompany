import React, { useState, useEffect } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { Card, Form, Input, Tag, Button, Switch, Tabs, Tooltip, Badge, Modal, Spin, Table } from 'antd';
import { toastSuccess, toastError, toastWarning } from '../../utils/toastNotify';
import { ReloadOutlined, FileTextOutlined } from '@ant-design/icons';
import { fetchOutwardById } from '../../api/services/outwardService';
import TransactionInvoicePreviewModal from '../../components/transaction/invoice/TransactionInvoicePreviewModal';
import useAuthStore from '../../store/Auth.Store';
import { hasPagePermission } from '../../config/permissionRegistry';
import dayjs from 'dayjs';
import {
    CircleDot, ScanText, History, BookOpen, Image,
    Pencil, ExternalLink, Link2, BadgeCheck, Tag as TagIcon,
    ShieldAlert, Award, Gem, Network, Info,
    CornerDownRight, Layers, Activity,
} from 'lucide-react';
import useFormHandleChange from '../../hooks/useFormHandleChange';
import DynamicForm from '../../components/common/ui/DynamicFormField';
import { api } from '../../api/client/axiosInstance';
import { ENDPOINTS } from '../../api/endpoints';
import AdvancedFilterPanel, { filterPanelStyles } from '../../components/common/filters/AdvancedFilterPanel';
import ExportExcelButton from '../../components/common/ExportExcelButton';
import { exportReportToExcel } from '../../utils/reportExcelExport';
import { buildStoneUpdateUrl } from '../../utils/inventorySkuNavigation';
import styles from '../../assets/scss/pages/report/stoneHistory.module.scss';
import { toastApiError } from '../../utils/toastNotify';
import SkeletonAwareTable from '../../components/common/skeleton/SkeletonAwareTable';
import LineageTreePanel from '../../components/report/LineageTreePanel';
import useTableBodyScrollHeight from '../../hooks/useTableBodyScrollHeight';

const formatHistoryDateTime = (row) => {
    if (row?.date_display) return row.date_display;
    if (!row?.date) return '—';
    const parsed = new Date(row.date);
    if (Number.isNaN(parsed.getTime())) return String(row.date);
    return parsed.toLocaleString('en-GB', {
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hour12: false,
    }).replace(',', '').replace(/\//g, '-');
};

const formatHistoryDate = (row) => {
    if (!row?.date) return '—';
    const parsed = new Date(row.date);
    if (Number.isNaN(parsed.getTime())) return String(row.date).slice(0, 10);
    const dd = String(parsed.getDate()).padStart(2, '0');
    const mm = String(parsed.getMonth() + 1).padStart(2, '0');
    const yyyy = parsed.getFullYear();
    return `${dd}-${mm}-${yyyy}`;
};

/** Outward / stock-out actions must show as debit even if dai_history.type was saved wrong. */
const HISTORY_DEBIT_ACTIONS = new Set([
    'memo', 'sale', 'lab', 'export', 'consign',
    'purchase_return', 'purchase_delete',
    'sale_close', 'close_sale', 'memo_close', 'close_memo',
    'lab_close', 'close_lab', 'consign_close',
]);
const HISTORY_CREDIT_ACTIONS = new Set([
    'import', 'in_import', 'purchase', 'in_memo', 'in_consign',
    'memo_return', 'sale_return', 'lab_return', 'consign_return',
    'hold', 'unhold', 'price_change', 'boxing', 'sku_change',
    'stone_update', 'remark_change', 'export_close',
]);

const isHistoryCredit = (row, isContainer = false) => {
    const action = String(row?.action || '').toLowerCase().trim();
    if (isContainer) {
        if (action === 'unboxing' || action === 'from_box' || action === 'from_parcel') return false;
        if (action === 'box_add' || action === 'to_box' || action === 'boxing' || action === 'parcel_add') return true;
    } else {
        if (action === 'unboxing' || action === 'from_box' || action === 'from_parcel') return true;
        if (action === 'box_add' || action === 'to_box' || action === 'boxing' || action === 'parcel_add') return false;
    }
    if (HISTORY_DEBIT_ACTIONS.has(action)) return false;
    if (HISTORY_CREDIT_ACTIONS.has(action)) return true;
    return String(row?.type || '').toLowerCase().trim() === 'cr';
};

/** History stores absolute pcs/carat + type cr|dr; UI shows signed movement. */
const signedQty = (row, field, isContainer = false) => {
    const n = Number(row?.[field]);
    if (!Number.isFinite(n)) return 0;
    const abs = Math.abs(n);
    return isHistoryCredit(row, isContainer) ? abs : -abs;
};

const formatQtyCell = (value) => {
    if (value == null || value === '') return '—';
    const n = Number(value);
    if (!Number.isFinite(n)) return value;
    // Keep integers clean; show up to 3 dp for carat without trailing zeros noise
    if (Number.isInteger(n)) return String(n);
    return String(Number(n.toFixed(3)));
};

/** Route invoice click by stone-history action → matching transaction list. */
const getInvoiceLinkForAction = (action, invoice) => {
    const value = String(invoice || '').trim();
    if (!value) return null;
    const a = String(action || '').toLowerCase().trim();
    let path = '/transaction/purchase';
    if (
        a === 'memo' ||
        a === 'memo_return' ||
        a === 'memo_close' ||
        a === 'close_memo' ||
        a === 'consign' ||
        a === 'consign_return' ||
        a === 'consign_close'
    ) {
        path = '/transaction/out-memo';
    } else if (a === 'in_memo' || a === 'in_consign') {
        path = '/transaction/in-memo';
    } else if (
        a === 'sale' ||
        a === 'sale_return' ||
        a === 'sale_close' ||
        a === 'close_sale' ||
        a === 'export' ||
        a === 'export_close'
    ) {
        path = '/transaction/sale';
    } else if (
        a === 'lab' ||
        a === 'lab_return' ||
        a === 'lab_close' ||
        a === 'close_lab'
    ) {
        path = '/transaction/gia-memo';
    } else if (a === 'import' || a === 'purchase' || a === 'purchase_delete') {
        path = '/transaction/purchase';
    }
    const params = new URLSearchParams({ invoice: value });
    return `${path}?${params.toString()}`;
};


const KNOWN_INVOICE_PREFIXES = [
    'ANT-INV-', 'ANT-MEMO-', 'ANT-LAB-',
    'HK-INV-', 'HK-MEMO-', 'HK-LAB-',
    'IND-INV-', 'IND-MEMO-', 'IND-LAB-',
    'DXB-INV-', 'DXB-MEMO-', 'DXB-LAB-',
    'USA-INV-', 'USA-MEMO-', 'USA-LAB-',
    'ANT-', 'HK-', 'IND-', 'DXB-', 'USA-',
    'INV-', 'MEMO-', 'LAB-', 'TRF-',
];

const stripExactInvoicePrefix = (value) => {
    if (!value) return '';
    const upper = String(value).trim().toUpperCase();
    for (const prefix of KNOWN_INVOICE_PREFIXES) {
        if (upper.startsWith(prefix)) {
            return upper.slice(prefix.length);
        }
    }
    return upper;
};

const isExactInvoiceMatch = (invA, invB) => {
    const a = String(invA || '').trim().toUpperCase();
    const b = String(invB || '').trim().toUpperCase();
    if (!a || !b) return false;
    if (a === b) return true;
    const cleanA = stripExactInvoicePrefix(a);
    const cleanB = stripExactInvoicePrefix(b);
    return cleanA === cleanB;
};

const canViewInvoiceVoucher = (row, user, permissions) => {
    if (!row) return false;
    const inv = String(row.invoice || '').trim();
    if (!inv || inv === '-' || inv === '—') return false;

    if (user?.roll === 1 || permissions?.includes?.('all')) return true;

    const action = String(row.action || '').toLowerCase().trim();
    const entryFrom = String(row.entry_from || '').toLowerCase().trim();
    const isInward = entryFrom === 'inward' || ['import', 'in_import', 'purchase', 'in_memo', 'in_consign'].includes(action);

    if (isInward) {
        return (
            hasPagePermission(permissions, 'transaction.inward') ||
            hasPagePermission(permissions, 'transaction.purchase_stock') ||
            hasPagePermission(permissions, 'transaction.in_memo')
        );
    }

    return (
        hasPagePermission(permissions, 'outward.main') ||
        hasPagePermission(permissions, 'transaction.sale_stock') ||
        hasPagePermission(permissions, 'transaction.out_memo')
    );
};

const renderInvoiceCell = (invoice, row, allRows, onJump, onOpenInvoice, canViewInvoice) => {
    const value = String(invoice || '').trim();
    if (!value) return '—';
    const to = getInvoiceLinkForAction(row?.action, value);
    const showIcon = canViewInvoice ? canViewInvoice(row) : false;

    const invoiceIcon = showIcon && onOpenInvoice ? (
        <FileTextOutlined
            style={{
                cursor: 'pointer',
                color: '#1677ff',
                marginLeft: 4,
                fontSize: 13,
                flexShrink: 0,
                verticalAlign: 'middle',
            }}
            onClick={(e) => {
                e.stopPropagation();
                onOpenInvoice(row);
            }}
            title={`View Invoice ${value}`}
        />
    ) : null;

    const hasRelatedRow = (allRows || []).some(
        (r) =>
            String(r.invoice || '').trim().toLowerCase() === value.toLowerCase() &&
            r.key !== row?.key
    ) || Boolean(row?.linked_memo);

    if (hasRelatedRow && onJump) {
        return (
            <div className={styles.invoiceCellWrap}>
                <button
                    type="button"
                    className={styles.invoiceLink}
                    style={{ background: 'none', border: 'none', padding: 0, cursor: 'pointer', textAlign: 'left' }}
                    onClick={(e) => {
                        e.stopPropagation();
                        const directId = row?.linked_memo?.parent_row_id ? `h-${row.linked_memo.parent_row_id}` : null;
                        const targetInv = row?.linked_memo?.invoice || value;
                        onJump(targetInv, 'memo', row, directId);
                    }}
                    title={row?.linked_memo ? `Jump to parent Memo #${row.linked_memo.invoice}` : `Jump to related history entry for ${value}`}
                >
                    {value}
                </button>
                {invoiceIcon}
            </div>
        );
    }

    return (
        <div className={styles.invoiceCellWrap}>
            {to ? (
                <Link
                    className={styles.invoiceLink}
                    to={to}
                    onClick={(e) => e.stopPropagation()}
                    title="Open related invoice"
                >
                    {value}
                </Link>
            ) : (
                <span className={styles.invoiceText}>{value}</span>
            )}
            {invoiceIcon}
        </div>
    );
};

const NON_INVOICE_WORDS = new Set([
    '1pcs', '0pcs', '2pcs', '3pcs', '4pcs', '5pcs', 'pcs', 'ct', 'carat',
    'settled', 'left', 'return', 'returns', 'outward', 'inward', 'purchase',
    'import', 'sale', 'sold', 'party', 'original', 'active', 'pending',
    'memo', 'inv', 'invoice', 'ref'
]);

const isRealInvoiceIdentifier = (candidate, fullMatch, knownInvoices) => {
    if (!candidate) return false;
    const clean = candidate.trim().toLowerCase();
    if (!clean || NON_INVOICE_WORDS.has(clean)) return false;

    // Check if it exists in known history invoices
    if ((knownInvoices || []).some((k) => k.toLowerCase() === clean)) {
        return true;
    }

    // Check standard patterns like INV-3, MEMO-4, SALE-1
    if (/^(?:INV|MEMO|SALE)[-_]\d+/i.test(candidate)) {
        return true;
    }

    // Has digits and is preceded by REF, INVOICE, INV, MEMO followed by colon or hash (e.g. Ref: 10002, Memo #INV-3)
    if (/\d+/.test(candidate) && /^(?:REF|INVOICE|INV|MEMO)\s*[:#-]\s*[A-Za-z0-9_-]+/i.test(fullMatch)) {
        return true;
    }

    return false;
};

/**
 * Splits description text to convert references like "REF INV-4" or standalone invoice numbers
 * into clickable jump links that scroll directly to the matching memo/history row.
 */
const renderParsedDescriptionText = (text, row, knownInvoices, onJump) => {
    if (!text) return '—';

    const escapeRegExp = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

    const sortedInvoices = [...(knownInvoices || [])].sort((a, b) => b.length - a.length);
    const invoicePattern = sortedInvoices.length
        ? `|\\b(?:${sortedInvoices.map(escapeRegExp).join('|')})\\b`
        : '';

    const regex = new RegExp(
        `(?:REF|INVOICE|INV|MEMO)\\s*[:#-]?\\s*([A-Za-z0-9_-]+)|\\b(INV-[A-Za-z0-9_-]+|MEMO-[A-Za-z0-9_-]+|SALE-[A-Za-z0-9_-]+)\\b${invoicePattern}`,
        'gi'
    );

    const parts = [];
    let lastIndex = 0;
    let match;

    while ((match = regex.exec(text)) !== null) {
        const matchStart = match.index;
        const matchEnd = regex.lastIndex;
        const fullMatch = match[0];
        const invCandidate = (
            match[1] ||
            match[2] ||
            fullMatch.replace(/^(?:REF|INVOICE|INV|MEMO)\s*[:#-]?\s*/i, '')
        ).trim();

        if (matchStart > lastIndex) {
            parts.push(text.slice(lastIndex, matchStart));
        }

        const isValidInvoice = isRealInvoiceIdentifier(invCandidate, fullMatch, knownInvoices);

        if (isValidInvoice && invCandidate && onJump) {
            const isMemoRef = /memo/i.test(fullMatch);
            const directTargetId =
                isMemoRef && row?.linked_memo?.parent_row_id
                    ? `h-${row.linked_memo.parent_row_id}`
                    : null;
            const targetInv =
                isMemoRef && row?.linked_memo?.invoice
                    ? row.linked_memo.invoice
                    : invCandidate;

            parts.push(
                <button
                    key={`jump-${matchStart}`}
                    type="button"
                    className={styles.historyJumpPill}
                    onClick={(e) => {
                        e.stopPropagation();
                        onJump(targetInv, 'memo', row, directTargetId);
                    }}
                    title={`Jump to history entry for ${targetInv}`}
                >
                    <span>{fullMatch}</span>
                </button>
            );
        } else {
            parts.push(fullMatch);
        }

        lastIndex = matchEnd;
    }

    if (lastIndex < text.length) {
        parts.push(text.slice(lastIndex));
    }

    return parts.length ? parts : text;
};

const extractDiffsFromText = (text) => {
    if (!text) return [];
    const t = String(text).trim();
    const diffs = [];

    const priceMatch = t.match(/old price\s*:\s*([\d.]+)\s*,\s*new price\s*:\s*([\d.]+)/i);
    if (priceMatch) {
        diffs.push({ field: 'Price', old: priceMatch[1], new: priceMatch[2] });
        return diffs;
    }

    const remarkMatch = t.match(/remark changed:\s*"([^"]*)"\s*→\s*"([^"]*)"/i);
    if (remarkMatch) {
        diffs.push({ field: 'Remark', old: remarkMatch[1] || '—', new: remarkMatch[2] || '—' });
        return diffs;
    }

    const clean = t.replace(/^stone detail updated:\s*/i, '');
    const regex = /([A-Za-z0-9_ ]+):\s*([^→;]+)\s*→\s*([^;]+)/g;
    let m;
    while ((m = regex.exec(clean)) !== null) {
        diffs.push({ field: m[1].trim(), old: m[2].trim(), new: m[3].trim() });
    }
    return diffs;
};

const renderDescriptionCell = (value, row, historyRows, oldHistoryRows, onJump, onSearchSku, currentSku) => {
    const rawText = String(value || '').trim();
    const a = String(row?.action || '').toLowerCase().trim();
    const text = a === 'hold'
        ? rawText.replace(/^.*?\bput on Hold for while\.?\s*(?:User Description:\s*)?/i, '').trim()
        : rawText;
    const isReturn = a === 'memo_return' || a === 'consign_return';

    const allRows = [...(historyRows || []), ...(oldHistoryRows || [])];
    const knownInvoices = Array.from(
        new Set(allRows.map((r) => String(r.invoice || '').trim()).filter(Boolean))
    );

    const ml = row?.memo_lifecycle;
    const lm = row?.linked_memo;
    const isInwardAdd = row?.is_inward_addition;
    const textHasSettlement = text.includes('[✓ Memo Settled') || text.includes('[⏳ Active Memo');
    const textHasParentMemo = lm && (text.includes(`Memo #${lm.invoice}`) || text.includes(`against Memo #${lm.invoice}`) || text.includes(`from Memo #${lm.invoice}`));
    const isParentMemoJumpable = Boolean(lm && onJump);

    const diffsToRender = (row?.diff_list && row.diff_list.length > 0)
        ? row.diff_list
        : extractDiffsFromText(text);

    const handleJumpToParentMemo = (e) => {
        if (e && e.stopPropagation) e.stopPropagation();
        if (lm && onJump) {
            onJump(lm.invoice, 'memo', row, lm.parent_row_id ? `h-${lm.parent_row_id}` : null);
        }
    };

    return (
        <div
            className={`${styles.descCellWrap} ${isParentMemoJumpable ? styles.clickableDescCell : ''}`}
            title={isParentMemoJumpable ? `Click to jump to parent Memo #${lm.invoice}` : text}
            onClick={isParentMemoJumpable ? handleJumpToParentMemo : undefined}
        >
            <span className={`${styles.descText} ${isReturn ? styles.memoReturnDesc : ''}`}>
                {isInwardAdd && (
                    <Tag color="geekblue" className={styles.inwardAddTag}>
                        + Stock Addition
                    </Tag>
                )}
                {renderParsedDescriptionText(text, row, knownInvoices, onJump)}
            </span>

            {/* Old vs New visual diff badges if attributes changed */}
            {diffsToRender.length > 0 && (
                <span className={styles.diffBadgesWrap}>
                    {diffsToRender.map((d, dIdx) => (
                        <span key={dIdx} className={styles.diffItem}>
                            <strong style={{ fontSize: 10, color: '#334155', textTransform: 'uppercase' }}>
                                {String(d.field || '').toUpperCase()}:
                            </strong>
                            <Tag color="error" style={{ textDecoration: 'line-through', margin: 0, padding: '0 4px', fontSize: 10, lineHeight: '16px' }}>
                                {String(d.old != null && d.old !== '' ? d.old : '—')}
                            </Tag>
                            <span style={{ color: '#64748b', fontSize: 10, fontWeight: 'bold' }}>→</span>
                            <Tag color="success" style={{ margin: 0, padding: '0 4px', fontSize: 10, fontWeight: 700, lineHeight: '16px' }}>
                                {String(d.new != null && d.new !== '' ? d.new : '—')}
                            </Tag>
                        </span>
                    ))}
                </span>
            )}

            {/* If this is a Memo row, show linked return/sale jump pills cleanly without duplicate settlement tag */}
            {ml && (
                <span className={styles.memoLifecycleWrap}>
                    {!textHasSettlement && (
                        ml.status === 'OPEN' ? (
                            <Tag color="warning" className={styles.memoStatusTag}>
                                ⏳ Active Memo: {ml.pending_carat} ct Pending
                            </Tag>
                        ) : (
                            <Tag color="success" className={styles.memoStatusTag}>
                                ✓ Memo Settled
                            </Tag>
                        )
                    )}

                    {ml.linked_returns?.map((ret) => (
                        <button
                            key={`ret-${ret.id}`}
                            type="button"
                            className={styles.historyJumpPill}
                            onClick={(e) => {
                                e.stopPropagation();
                                onJump(ret.invoice, 'memo_return', row, `h-${ret.id}`);
                            }}
                            title={`Jump to Return row (${ret.carat} ct)`}
                        >
                            <span>↳ Ret: {ret.carat} ct</span>
                            <CornerDownRight size={10} className={styles.historyJumpIcon} />
                        </button>
                    ))}

                    {ml.linked_sales?.map((sale) => (
                        <button
                            key={`sale-${sale.id}`}
                            type="button"
                            className={styles.historyJumpPill}
                            onClick={(e) => {
                                e.stopPropagation();
                                onJump(sale.invoice, 'sale', row, `h-${sale.id}`);
                            }}
                            title={`Jump to Sale row (${sale.carat} ct)`}
                        >
                            <span>↳ Sale: {sale.carat} ct</span>
                            <CornerDownRight size={10} className={styles.historyJumpIcon} />
                        </button>
                    ))}
                </span>
            )}

            {/* If this is a Return or Sale row linked to a parent memo, show jump pill ONLY if not already linked in text */}
            {lm && !textHasParentMemo && (
                <span className={styles.memoLifecycleWrap}>
                    <button
                        type="button"
                        className={styles.historyJumpPill}
                        onClick={handleJumpToParentMemo}
                        title={`Jump to parent Memo #${lm.invoice} (Original: ${lm.total_memo_carat} ct)`}
                    >
                        <span>↰ Memo #{lm.invoice} ({lm.total_memo_carat} ct)</span>
                        <CornerDownRight size={10} className={styles.historyJumpIcon} />
                    </button>
                    {lm.status === 'OPEN' ? (
                        <Tag color="warning" className={styles.memoStatusTagSm}>
                            ⏳ {lm.pending_carat} ct Left
                        </Tag>
                    ) : (
                        <Tag color="success" className={styles.memoStatusTagSm}>
                            ✓ Settled
                        </Tag>
                    )}
                </span>
            )}

            {/* Voucher Co-Stones (other stones included in this same outward voucher) */}
            {row?.voucher_stones && row.voucher_stones.length > 0 && (
                <span className={styles.memoLifecycleWrap} style={{ marginTop: 4, display: 'flex', flexWrap: 'wrap', gap: 4, alignItems: 'center' }}>
                    <span style={{ fontSize: 11, color: '#64748b', fontWeight: 600 }}>
                        + Voucher Stones:
                    </span>
                    {row.voucher_stones.map((vs) => (
                        <button
                            key={`vs-${vs.sku}`}
                            type="button"
                            className={styles.historyJumpPill}
                            onClick={(e) => {
                                e.stopPropagation();
                                if (onSearchSku) onSearchSku(vs.sku);
                            }}
                            title={`Click to view history for ${vs.sku} (${vs.carat} ct)`}
                            style={{ borderColor: '#c7d2fe', color: '#4338ca', background: '#eef2ff' }}
                        >
                            <span>↳ {vs.sku} ({vs.carat} ct)</span>
                            <CornerDownRight size={10} className={styles.historyJumpIcon} />
                        </button>
                    ))}
                </span>
            )}

            {/* Box / Container movement pill */}
            {(() => {
                if (!onSearchSku) return null;
                const isBoxAction = ['unboxing', 'boxing', 'to_box', 'from_box', 'box_add', 'parcel_add', 'from_parcel'].includes(a);
                if (!isBoxAction) return null;

                let targetSku = '';
                let label = '';
                const parensMatch = text.match(/\(([A-Za-z0-9_-]{3,})\)/);
                const fromToMatch = text.match(/(?:from|to)\s+(?:box|parcel)\s+([A-Za-z0-9_-]+)/i);

                if (parensMatch && parensMatch[1] && parensMatch[1] !== currentSku) {
                    targetSku = parensMatch[1];
                    label = `↰ View Stone ${targetSku}`;
                } else if (fromToMatch && fromToMatch[1] && fromToMatch[1] !== currentSku) {
                    targetSku = fromToMatch[1];
                    label = `↰ View Container ${targetSku}`;
                } else if (row?.sku && row.sku !== currentSku) {
                    targetSku = row.sku;
                    label = `↰ View SKU ${targetSku}`;
                }

                if (!targetSku) return null;

                return (
                    <span className={styles.memoLifecycleWrap}>
                        <button
                            type="button"
                            className={styles.historyJumpPill}
                            onClick={(e) => {
                                e.stopPropagation();
                                onSearchSku(targetSku);
                            }}
                            title={`Search & view history for ${targetSku}`}
                            style={{ borderColor: '#93c5fd', color: '#1d4ed8', background: '#eff6ff' }}
                        >
                            <span>{label}</span>
                            <CornerDownRight size={10} className={styles.historyJumpIcon} />
                        </button>
                    </span>
                );
            })()}
        </div>
    );
};

const mapDetailToForm = (d) => ({
    mfgCode: d.mfg_code || '',
    sku: d.sku || '',
    lab: d.lab || '',
    pcs: d.polish_pcs || '',
    carat: d.polish_carat || '',
    fullColor: d.main_color || '',
    cost: d.cost || '',
    price: d.price || '',
    amount: d.amount || '',
    loc: d.location || '',
    remark: d.remark || '',
    main: d.main_group || '',
    sub: d.sub_group || '',
    inHouseCla: d.in_house_clarity || '',
    argyleColor: d.argyle_color || '',
    mining: d.mining || '',
    origin: d.origin || '',
    certificate: d.report_no || '',
    shape: d.shape || '',
    clarity: d.clarity || '',
    size: d.size || '',
    fluorescence: d.f_intensity || '',
    cut: d.cut || '',
    polish: d.polish || '',
    symm: d.symmentry || '',
    table: d.table_pc || '',
    depth: d.depth_pc || '',
    msurmnt: d.mesurment || '',
    girdle: d.gridle || '',
    intensity: d.intensity || '',
    overtone: d.overtone || '',
    color: d.color || '',
    package: d.package || '',
    stoneType: d.group_type || '',
    category: d.category || '',
    rap: d.rap_price || '',
    bgm: d.bgm || '',
    eyeClean: d.eyeclean || '',
});

const isFlagOn = (value) => value === 1 || value === '1' || value === true;

const formatHoldDate = (value) => {
    if (!value) return '—';
    const parsed = new Date(value);
    if (Number.isNaN(parsed.getTime())) return String(value);
    const dd = String(parsed.getDate()).padStart(2, '0');
    const mm = String(parsed.getMonth() + 1).padStart(2, '0');
    const yyyy = parsed.getFullYear();
    return `${dd}-${mm}-${yyyy}`;
};

const extraStatusMeta = (outward) => {
    const value = String(outward || '').toLowerCase();
    if (!value) return { key: 'available', label: 'Available', Icon: BadgeCheck };
    if (value === 'sale' || value === 'export') return { key: 'sale', label: 'Sale', Icon: TagIcon };
    if (value === 'memo') return { key: 'memo', label: 'Memo', Icon: TagIcon };
    if (value === 'consign') return { key: 'consign', label: 'Consignment', Icon: TagIcon };
    if (value === 'lab') return { key: 'lab', label: 'Lab', Icon: Award };
    return { key: 'other', label: String(outward).toUpperCase(), Icon: TagIcon };
};

const ExtraFlagTile = ({ label, on }) => (
    <div className={`${styles.flagTile} ${on ? styles.flagTileOn : ''}`}>
        <span>{label}</span>
        <Switch size="small" checked={on} disabled />
    </div>
);

const ExtraMetric = ({ value, label }) => {
    const isPriceOrAmount = typeof label === 'string' && (label.includes('Price') || label.includes('Amount'));
    return (
        <div className={styles.metric}>
            <span className={styles.metricValue} style={isPriceOrAmount ? { color: '#16A34A', fontWeight: 600 } : undefined}>
                {value}
            </span>
            <span className={styles.metricLabel}>{label}</span>
        </div>
    );
};

const ExtraDetailPanel = ({ stoneDetail, holdInfo, onPairClick }) => {
    const status = extraStatusMeta(stoneDetail.outward);
    const StatusIcon = status.Icon;
    const pairSku = String(stoneDetail.pair || '').trim();
    const shapeLine = [stoneDetail.shape, stoneDetail.main_color, stoneDetail.clarity].filter(Boolean).join(' | ') || '—';

    return (
        <div className={styles.extraWrap}>
            <aside className={styles.extraSide}>
                <div className={`${styles.statusBadge} ${styles[`status_${status.key}`]}`}>
                    <StatusIcon size={15} />
                    <span>{status.label}</span>
                </div>
                {pairSku ? (
                    <button type="button" className={styles.pairBtn} onClick={() => onPairClick(pairSku)}>
                        <Link2 size={13} />
                        {pairSku.toUpperCase()}
                    </button>
                ) : null}
                <div className={styles.extraLinks}>
                    <Link to={buildStoneUpdateUrl(stoneDetail.sku)} className={`${styles.extraBtn} ${styles.extraBtnDanger}`}>
                        <Pencil size={13} />
                        Update Detail
                    </Link>
                    <a
                        href={`https://www.shreehk.com/rapnet.php?sku=${encodeURIComponent(stoneDetail.sku || '')}`}
                        target="_blank"
                        rel="noreferrer"
                        className={`${styles.extraBtn} ${styles.extraBtnPrimary}`}
                    >
                        <ExternalLink size={13} />
                        Rapnet Page
                    </a>
                </div>
                {isFlagOn(stoneDetail.hold) && holdInfo ? (
                    <div className={styles.holdAlert}>
                        <div className={styles.holdAlertTitle}>
                            <ShieldAlert size={14} />
                            On Hold
                        </div>
                        <p><b>Hold By</b>: {holdInfo.user_name || '—'}</p>
                        <p><b>Date</b>: {formatHoldDate(holdInfo.date)}</p>
                        <p><b>Description</b>: {holdInfo.description || '—'}</p>
                    </div>
                ) : null}
            </aside>
            <div className={styles.extraMain}>
                <div className={styles.flagRow}>
                    <ExtraFlagTile label="Is Hold" on={isFlagOn(stoneDetail.hold)} />
                    <ExtraFlagTile label="Site Upload" on={isFlagOn(stoneDetail.is_uploadsite)} />
                    <ExtraFlagTile label="Rapnet Upload" on={isFlagOn(stoneDetail.is_uploadrapnet)} />
                    <ExtraFlagTile label="Hide" on={isFlagOn(stoneDetail.hide)} />
                </div>
                <div className={styles.labLine}>
                    <span className={styles.labBadge}>
                        <Award size={13} />
                        {String(stoneDetail.lab || '').toUpperCase() || '—'}
                    </span>
                    <span className={styles.labCert}>{String(stoneDetail.report_no || '').toUpperCase() || '—'}</span>
                </div>
                <div className={styles.metricRow}>
                    <div className={`${styles.metricGroup} ${styles.metricGroupCurrent}`}>
                        <div className={styles.metricGroupTitle}>Current Stock</div>
                        <div className={styles.metricGrid}>
                            <ExtraMetric
                                value={`${stoneDetail.polish_pcs || 0} pcs · ${stoneDetail.polish_carat || 0} cts`}
                                label="Carat"
                            />
                            <ExtraMetric value={stoneDetail.price || 0} label="Price" />
                            <ExtraMetric value={stoneDetail.amount || 0} label="Amount" />
                        </div>
                    </div>
                    <div className={`${styles.metricGroup} ${styles.metricGroupPurchase}`}>
                        <div className={styles.metricGroupTitle}>Purchase</div>
                        <div className={styles.metricGrid}>
                            <ExtraMetric
                                value={`${stoneDetail.purchase_pcs || 0} pcs · ${stoneDetail.purchase_carat || 0} cts`}
                                label="Purchase Carat"
                            />
                            <ExtraMetric value={stoneDetail.purchase_price || 0} label="Purchase Price" />
                            <ExtraMetric value={stoneDetail.purchase_amount || 0} label="Purchase Amount" />
                        </div>
                    </div>
                </div>
                <div className={styles.shapeLine}>
                    <Gem size={14} />
                    {shapeLine}
                </div>
            </div>
        </div>
    );
};

const encodeSkuPath = (sku) => encodeURIComponent(String(sku || '').trim());

const stoneMediaOrigin = () => {
    if (import.meta.env.DEV) return '';
    return String(import.meta.env.VITE_NODE_API_URL || '').replace(/\/$/, '');
};

const stoneImageUrls = (sku) => {
    const safe = String(sku || '').trim();
    if (!safe) return [];
    const encoded = encodeSkuPath(safe);
    const origin = stoneMediaOrigin();
    return [1, 2, 3, 4].map((n) => (
        `${origin}/media/v360video/imaged/${encoded}/${encoded}-${n}.jpg`
    ));
};

const stoneVideoUrl = (sku) => {
    const safe = String(sku || '').trim();
    if (!safe) return '';
    return `${stoneMediaOrigin()}/media/v360video/Vision360.html?d=${encodeSkuPath(safe)}`;
};

const stoneVideoExternalUrl = (sku) => {
    const safe = String(sku || '').trim();
    if (!safe) return '';
    return `https://www.shreehk.com/media/v360video/Vision360.html?d=${encodeSkuPath(safe)}`;
};

const ChangeHistoryPanel = ({ logs, currentSku, loading }) => {
    const relevantLogs = (logs || []).filter(
        (l) => l.action_type !== 'API_READ' && l.action_type !== 'LOGIN'
    );

    const changeColumns = [
        {
            title: '#',
            key: 'idx',
            width: 45,
            align: 'center',
            render: (_, __, index) => index + 1,
        },
        {
            title: 'Date & Time',
            dataIndex: 'created_at',
            key: 'created_at',
            width: 170,
            render: (val, row) => (
                <span style={{ whiteSpace: 'nowrap', fontWeight: 500 }}>
                    {row.created_at_display || formatHistoryDateTime({ date: val })}
                </span>
            ),
        },
        {
            title: 'Action / Module',
            key: 'action_module',
            width: 160,
            render: (_, row) => {
                const mod = String(row.module_name || row.action || '').trim();
                let color = 'default';
                const lower = mod.toLowerCase();
                if (lower.includes('update') || lower === 'stone_update') color = 'cyan';
                else if (lower.includes('price')) color = 'gold';
                else if (lower.includes('hold')) color = lower.includes('unhold') ? 'green' : 'volcano';
                else if (lower.includes('remark')) color = 'purple';
                else if (lower.includes('box') || lower.includes('parcel')) color = 'geekblue';
                else if (lower.includes('stock')) color = 'blue';

                return (
                    <Tag color={color} style={{ fontWeight: 600, padding: '2px 8px', borderRadius: 4 }}>
                        {mod || row.action_type || 'Update'}
                    </Tag>
                );
            },
        },
        {
            title: 'Changed By',
            key: 'changed_by',
            width: 150,
            render: (_, row) => (
                <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                    <span style={{ fontWeight: 600, color: '#1e293b' }}>
                        {row.user_name || 'superadmin'}
                    </span>
                    {row.user_role && (
                        <Tag color="geekblue" style={{ fontSize: 10, margin: 0, lineHeight: '16px' }}>
                            {row.user_role}
                        </Tag>
                    )}
                </div>
            ),
        },
        {
            title: 'Field(s) Changed',
            key: 'fields_changed',
            width: 160,
            render: (_, row) => {
                if (row.diff_list && row.diff_list.length > 0) {
                    return (
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
                            {row.diff_list.map((d, i) => (
                                <Tag key={i} color="blue" style={{ fontSize: 10, margin: 0, textTransform: 'uppercase', fontWeight: 600 }}>
                                    {d.field}
                                </Tag>
                            ))}
                        </div>
                    );
                }
                const rawFields = row.changed_fields;
                if (Array.isArray(rawFields) && rawFields.length > 0) {
                    return (
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
                            {rawFields.map((f, i) => (
                                <Tag key={i} color="blue" style={{ fontSize: 10, margin: 0, textTransform: 'uppercase', fontWeight: 600 }}>
                                    {f}
                                </Tag>
                            ))}
                        </div>
                    );
                }
                return <span style={{ color: '#94a3b8' }}>—</span>;
            },
        },
        {
            title: 'Old Value vs New Value (Changes)',
            key: 'changes_diff',
            width: 340,
            render: (_, row) => {
                const diffs = row.diff_list || [];
                if (diffs.length > 0) {
                    return (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                            {diffs.map((d, i) => (
                                <div key={i} style={{ display: 'inline-flex', alignItems: 'center', gap: 6, background: '#f8fafc', padding: '2px 8px', borderRadius: 4, border: '1px solid #e2e8f0' }}>
                                    <span style={{ fontSize: 11, fontWeight: 700, color: '#475569', minWidth: 65, textTransform: 'uppercase' }}>
                                        {d.field}:
                                    </span>
                                    <Tag color="error" style={{ textDecoration: 'line-through', margin: 0, fontSize: 11, padding: '0 6px' }}>
                                        {String(d.old != null && d.old !== '' ? d.old : '—')}
                                    </Tag>
                                    <span style={{ color: '#64748b', fontWeight: 'bold' }}>→</span>
                                    <Tag color="success" style={{ margin: 0, fontSize: 11, fontWeight: 700, padding: '0 6px' }}>
                                        {String(d.new != null && d.new !== '' ? d.new : '—')}
                                    </Tag>
                                </div>
                            ))}
                        </div>
                    );
                }
                return (
                    <span style={{ color: '#64748b', fontSize: 12 }}>
                        {row.description || 'Action recorded'}
                    </span>
                );
            },
        },
        {
            title: 'Activity Description & Notes',
            dataIndex: 'description',
            key: 'description',
            ellipsis: true,
            render: (val) => (
                <span style={{ color: '#334155', fontSize: 12 }}>
                    {val || '—'}
                </span>
            ),
        },
    ];

    if (!relevantLogs.length) {
        return (
            <div style={{ textAlign: 'center', padding: '40px 20px', color: '#64748b' }}>
                <History size={32} style={{ marginBottom: 8, opacity: 0.5 }} />
                <div style={{ fontWeight: 600, fontSize: 14 }}>No specification or property changes recorded yet.</div>
                <div style={{ fontSize: 12, marginTop: 4 }}>Any stone specification edit, price change, hold, or unboxing will appear here with full Old vs New audit details.</div>
            </div>
        );
    }

    return (
        <div className={styles.changeHistorySection}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', background: '#f1f5f9', padding: '8px 14px', borderRadius: 6 }}>
                <span style={{ fontSize: 13, fontWeight: 600, color: '#0f172a' }}>
                    Complete Change & Specification Audit History ({relevantLogs.length} record{relevantLogs.length > 1 ? 's' : ''})
                </span>
                <span style={{ fontSize: 12, color: '#64748b' }}>
                    Showing all attribute updates, unboxing, boxing, price edits, and status changes for <strong>{currentSku}</strong>
                </span>
            </div>
            <SkeletonAwareTable
                loading={loading}
                columns={changeColumns}
                dataSource={relevantLogs.map((l, i) => ({ ...l, key: l.id ? `change-${l.id}` : `change-${i}` }))}
                rowKey="key"
                pagination={{ pageSize: 15, showSizeChanger: true, pageSizeOptions: ['10', '15', '25', '50'] }}
                size="middle"
                scroll={{ x: 'max-content' }}
            />
        </div>
    );
};

const StoneHistory = () => {
    const navigate = useNavigate();
    const [searchParams] = useSearchParams();
    const [showForm, setShowForm] = useState(true);
    const [activeTab, setActiveTab] = useState('history');
    const [historyRows, setHistoryRows] = useState([]);
    const [invoiceModal, setInvoiceModal] = useState({ open: false, record: null, invoiceTitle: 'Sale Invoice', printType: 'sale' });
    const authUser = useAuthStore((s) => s.user);
    const authPermissions = useAuthStore((s) => s.permissions);
    const authCompanyId = useAuthStore((s) => s.companyId);
    const [oldHistoryRows, setOldHistoryRows] = useState([]);
    const [highlightedRowKey, setHighlightedRowKey] = useState(null);
    const highlightTimerRef = React.useRef(null);
    const [status, setStatus] = useState('');
    const [lastUpdated, setLastUpdated] = useState('');
    const [purchaseCompany, setPurchaseCompany] = useState({ name: '', code: '' });
    const [stoneDetail, setStoneDetail] = useState(null);
    const [byParty, setByParty] = useState([]);
    const isContainer = Boolean(stoneDetail?.is_container);
    const [stockSummary, setStockSummary] = useState(null);
    const [lineage, setLineage] = useState(null);
    const [activityLogs, setActivityLogs] = useState([]);
    const [holdInfo, setHoldInfo] = useState(null);
    const [hiddenImages, setHiddenImages] = useState({});
    const [loading, setLoading] = useState(false);
    const [exporting, setExporting] = useState(false);
    const [oldLoading, setOldLoading] = useState(false);
    const [popupSku, setPopupSku] = useState(null);
    const [popupLoading, setPopupLoading] = useState(false);
    const [popupData, setPopupData] = useState(null);
    const [searchForm] = Form.useForm();
    const { form, resetAll } = useFormHandleChange();
    const tableRef = React.useRef(null);
    const tableScrollY = useTableBodyScrollHeight(tableRef, [
        historyRows.length,
        oldHistoryRows.length,
        loading,
        stockSummary,
        activeTab,
    ]);

    const fetchOldHistoryData = async (skuValue, detailObj, showToast = false) => {
        if (!skuValue) return [];
        setOldLoading(true);
        try {
            const res = await api.get(ENDPOINTS.report.stoneDetailOld, { params: { sku: skuValue } });
            const history = res.data?.history || [];
            const basePrice = Number(detailObj?.price) || Number(detailObj?.purchase_price) || 0;
            const baseCarat = Number(detailObj?.polish_carat) || 0;
            let lastPrice = basePrice;
            let lastAmount = Number(detailObj?.amount) || Number((basePrice * baseCarat).toFixed(2)) || 0;

            const resolvedOld = history.map((h, i) => {
                if (h.price != null && h.price !== '' && Number(h.price) > 0) {
                    lastPrice = Number(h.price);
                }
                const rowPrice = h.price != null && h.price !== '' && Number(h.price) > 0
                    ? Number(h.price)
                    : (lastPrice > 0 ? lastPrice : (basePrice > 0 ? basePrice : null));

                let rowAmount = h.amount != null && h.amount !== '' && Number(h.amount) > 0
                    ? Number(h.amount)
                    : null;
                if (rowAmount == null || rowAmount === 0) {
                    const c = Number(h.balance_carat || h.carat || baseCarat || 0);
                    if (c > 0 && rowPrice > 0) {
                        rowAmount = Number((c * rowPrice).toFixed(2));
                    } else if (lastAmount > 0) {
                        rowAmount = lastAmount;
                    } else if (detailObj?.amount) {
                        rowAmount = Number(detailObj.amount);
                    }
                } else {
                    lastAmount = rowAmount;
                }

                return {
                    ...h,
                    price: rowPrice > 0 ? rowPrice : h.price,
                    amount: rowAmount > 0 ? rowAmount : h.amount,
                    key: h.id != null ? `old-${h.id}` : `old-${i}`,
                };
            });
            setOldHistoryRows(resolvedOld);
            if (showToast) {
                if (!history.length) {
                    toastWarning('No old history found for this SKU.');
                } else {
                    toastSuccess(`Loaded ${history.length} old history row(s) into table`);
                }
            }
            return resolvedOld;
        } catch (err) {
            if (showToast) toastApiError(err);
            return [];
        } finally {
            setOldLoading(false);
        }
    };

    const applyDetailResponse = async (res) => {
        const { detail, history, status: st, stock_summary, lineage: lin, activity_logs, byParty: partyData } = res.data || {};
        if (!detail) return false;
        form.setFieldsValue(mapDetailToForm(detail));
        setStoneDetail(detail);
        setByParty(partyData || []);
        setHistoryRows((history || [])
            .map((h, i) => ({ ...h, key: h.id != null ? `h-${h.id}` : `h-${i}` })));
        setOldHistoryRows([]);
        setHighlightedRowKey(null);
        setStatus(st || '');
        setLastUpdated(detail?.last_updated_display || '');
        const pName = detail?.purchase_company_name || res.data?.purchase_company_name || detail?.company_name || res.data?.company_name || '';
        const pCode = detail?.purchase_company_code || res.data?.purchase_company_code || detail?.company_code || res.data?.company_code || '';
        setPurchaseCompany({ name: pName, code: pCode });
        setStockSummary(stock_summary || null);
        setLineage(lin || null);
        setActivityLogs(activity_logs || []);
        setHiddenImages({});
        setActiveTab('history');
        setShowForm(true);
        setHoldInfo(null);
        if (isFlagOn(detail.hold) && detail.id) {
            try {
                const holdRes = await api.get(ENDPOINTS.product.holdDetail, {
                    params: { productId: detail.id },
                });
                setHoldInfo(holdRes.data?.data || null);
            } catch {
                setHoldInfo(null);
            }
        }
        return true;
    };

    const topFields = [
        { name: 'mfgCode', label: 'Mfg.Code', span: 6, disabled: true },
        { name: 'sku', label: 'Sku', span: 6, disabled: true },
        { name: 'lab', label: 'Lab', span: 6, disabled: true },
        { name: 'pcs', label: 'Pcs', span: 6, disabled: true },
        { name: 'carat', label: 'Carat', span: 6, disabled: true },
        { name: 'fullColor', label: 'Full Color', span: 6, disabled: true },
        { name: 'cost', label: 'Cost', span: 6, disabled: true },
        { name: 'price', label: 'Price', span: 6, disabled: true },
        { name: 'amount', label: 'Amount', span: 6, disabled: true },
        { name: 'loc', label: 'LOC', span: 6, disabled: true },
        { name: 'remark', label: 'Remark', span: 6, disabled: true },
        { name: 'main', label: 'Main', span: 6, disabled: true },
        { name: 'sub', label: 'Sub', span: 6, disabled: true },
        { name: 'inHouseCla', label: 'In House Cla', span: 6, disabled: true },
        { name: 'argyleColor', label: 'Argyle Color', span: 6, disabled: true },
        { name: 'mining', label: 'Mining', span: 6, disabled: true },
        { name: 'origin', label: 'Origin', span: 6, disabled: true },
    ];

    const bottomFields = [
        { name: 'certificate', label: 'Certificate.', span: 6, disabled: true },
        { name: 'shape', label: 'Shape', span: 6, disabled: true },
        { name: 'clarity', label: 'Clarity', span: 6, disabled: true },
        { name: 'size', label: 'Size', span: 6, disabled: true },
        { name: 'fluorescence', label: 'Fluorescence', span: 6, disabled: true },
        { name: 'cut', label: 'Cut', span: 6, disabled: true },
        { name: 'polish', label: 'Polish', span: 6, disabled: true },
        { name: 'symm', label: 'Symm', span: 6, disabled: true },
        { name: 'table', label: 'Table', span: 6, disabled: true },
        { name: 'depth', label: 'Depth', span: 6, disabled: true },
        { name: 'msurmnt', label: 'Msurmnt', span: 6, disabled: true },
        { name: 'girdle', label: 'Girdle', span: 6, disabled: true },
        { name: 'intensity', label: 'Intensity', span: 6, disabled: true },
        { name: 'overtone', label: 'Overtone', span: 6, disabled: true },
        { name: 'color', label: 'Color', span: 6, disabled: true },
        { name: 'package', label: 'Package', span: 6, disabled: true },
        { name: 'stoneType', label: 'Stone Type', span: 6, disabled: true },
        { name: 'category', label: 'Category', span: 6, disabled: true },
        { name: 'rap', label: 'Rap', span: 6, disabled: true },
        { name: 'bgm', label: 'BGM', span: 6, disabled: true },
        { name: 'eyeClean', label: 'Eye Clean', span: 6, disabled: true },
    ];

    const getActionTagColor = (action) => {
        const a = String(action || '').toLowerCase().trim();
        if (a === 'memo_return' || a === 'consign_return' || a.includes('import')) return 'cyan';
        if (a === 'purchase') return 'purple';
        if (a === 'sale_return' || a === 'lab_return' || a === 'purchase_return' || a === 'sale') return 'green';
        if (a === 'memo') return 'orange';
        if (a === 'consign') return 'magenta';
        if (a === 'export' || a === 'export_close') return 'blue';
        if (a === 'lab') return 'blue';
        if (a.includes('transfer')) return 'geekblue';
        if (a === 'unboxing' || a === 'from_box' || a === 'from_parcel') return 'volcano';
        if (a === 'boxing' || a === 'to_box' || a === 'box_add' || a === 'parcel_add') return 'geekblue';
        if (a === 'stone_update') return 'cyan';
        if (a === 'remark_change') return 'purple';
        if (a === 'price_change') return 'gold';
        if (a === 'hold') return 'volcano';
        if (a === 'unhold') return 'green';
        return 'default';
    };

    const handleJumpToRow = (targetKey, invLabel) => {
        if (!targetKey) return;
        if (activeTab !== 'history') {
            setActiveTab('history');
        }
        setHighlightedRowKey(targetKey);
        if (highlightTimerRef.current) {
            clearTimeout(highlightTimerRef.current);
        }
        highlightTimerRef.current = setTimeout(() => {
            setHighlightedRowKey(null);
        }, 3800);

        requestAnimationFrame(() => {
            setTimeout(() => {
                const el =
                    document.querySelector(`[data-history-row-key="${targetKey}"]`) ||
                    document.getElementById(`stone-history-row-${targetKey}`);
                if (el) {
                    el.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'nearest' });
                    const tableBody = el.closest('.ant-table-body') || document.querySelector('.ant-table-body');
                    if (tableBody) {
                        const rowTop = el.offsetTop;
                        const targetScroll = Math.max(0, rowTop - (tableBody.clientHeight / 2) + (el.clientHeight / 2));
                        tableBody.scrollTo({ top: targetScroll, behavior: 'smooth' });
                    }
                }
            }, 60);
        });
    };

    const findTargetRow = (invoice, preferredAction, sourceRow) => {
        const inv = String(invoice || '').trim();
        const allRows = [...(historyRows || []), ...(oldHistoryRows || [])];
        if (!allRows.length) return null;

        // Direct parent memo check if sourceRow has linked_memo
        if (sourceRow?.linked_memo) {
            if (sourceRow.linked_memo.parent_row_id) {
                const directKey = `h-${sourceRow.linked_memo.parent_row_id}`;
                const m = allRows.find((r) => r.key === directKey);
                if (m) return m;
            }
            if (sourceRow.linked_memo.invoice) {
                const memoInv = String(sourceRow.linked_memo.invoice).trim().toLowerCase();
                const m = allRows.find(
                    (r) =>
                        String(r.invoice || '').trim().toLowerCase() === memoInv &&
                        ['memo', 'consign', 'in_memo', 'in_consign'].includes(String(r.action || '').toLowerCase().trim())
                );
                if (m) return m;
            }
        }

        // 1. If preferredAction is specified (e.g. 'memo'), look for that first
        if (preferredAction && inv) {
            const prefMatch = allRows.find(
                (r) =>
                    String(r.invoice || '').trim().toLowerCase() === inv.toLowerCase() &&
                    String(r.action || '').toLowerCase().trim() === preferredAction.toLowerCase() &&
                    r.key !== sourceRow?.key
            );
            if (prefMatch) return prefMatch;
        }

        // 2. If source row is a return or sale from memo, prefer the parent memo/consign
        const sourceAction = String(sourceRow?.action || '').toLowerCase().trim();
        if (
            sourceAction === 'memo_return' ||
            sourceAction === 'consign_return' ||
            sourceAction === 'sale' ||
            sourceAction === 'export' ||
            sourceAction === 'close_memo' ||
            sourceAction === 'memo_close'
        ) {
            if (inv) {
                const memoMatch = allRows.find(
                    (r) =>
                        String(r.invoice || '').trim().toLowerCase() === inv.toLowerCase() &&
                        ['memo', 'consign', 'in_memo', 'in_consign'].includes(
                            String(r.action || '').toLowerCase().trim()
                        ) &&
                        r.key !== sourceRow?.key
                );
                if (memoMatch) return memoMatch;
            }

            // Fallback for sale from memo: match memo row for the same party
            const party = String(sourceRow?.party_name || sourceRow?.party || '').trim().toLowerCase();
            if (party) {
                const partyMemo = allRows.find(
                    (r) =>
                        String(r.party_name || r.party || '').trim().toLowerCase() === party &&
                        ['memo', 'consign', 'in_memo', 'in_consign'].includes(String(r.action || '').toLowerCase().trim()) &&
                        r.key !== sourceRow?.key
                );
                if (partyMemo) return partyMemo;
            }
        }

        // 3. If source row is a lab_return, prefer the parent lab
        if (sourceAction === 'lab_return' || sourceAction === 'close_lab') {
            const labMatch = allRows.find(
                (r) =>
                    String(r.invoice || '').trim().toLowerCase() === inv.toLowerCase() &&
                    String(r.action || '').toLowerCase().trim() === 'lab' &&
                    r.key !== sourceRow?.key
            );
            if (labMatch) return labMatch;
        }

        // 4. If source row is a purchase_return, prefer purchase
        if (sourceAction === 'purchase_return') {
            const purchMatch = allRows.find(
                (r) =>
                    String(r.invoice || '').trim().toLowerCase() === inv.toLowerCase() &&
                    ['purchase', 'import', 'in_import'].includes(
                        String(r.action || '').toLowerCase().trim()
                    ) &&
                    r.key !== sourceRow?.key
            );
            if (purchMatch) return purchMatch;
        }

        // 5. If source row is a parent memo, prefer return or sale
        if (sourceAction === 'memo' || sourceAction === 'consign') {
            const childMatch = allRows.find(
                (r) =>
                    String(r.invoice || '').trim().toLowerCase() === inv.toLowerCase() &&
                    ['memo_return', 'consign_return', 'sale', 'export'].includes(
                        String(r.action || '').toLowerCase().trim()
                    ) &&
                    r.key !== sourceRow?.key
            );
            if (childMatch) return childMatch;
        }

        // 6. Otherwise find any other row with this invoice
        const anyOtherMatch = allRows.find(
            (r) =>
                String(r.invoice || '').trim().toLowerCase() === inv.toLowerCase() &&
                r.key !== sourceRow?.key
        );
        if (anyOtherMatch) return anyOtherMatch;

        // 7. Fallback: match any row with that invoice
        return (
            allRows.find(
                (r) => String(r.invoice || '').trim().toLowerCase() === inv.toLowerCase()
            ) || null
        );
    };


    const handleOpenInvoiceModal = async (row) => {
        const rawInvoice = String(row?.invoice || '').trim();
        if (!rawInvoice || rawInvoice === '-' || rawInvoice === '—') return;

        const action = String(row?.action || '').toLowerCase().trim();
        const entryFrom = String(row?.entry_from || '').toLowerCase().trim();
        const isInward = entryFrom === 'inward' || ['import', 'in_import', 'purchase', 'in_memo', 'in_consign'].includes(action);

        let printType = 'sale';
        let invoiceTitle = 'Sale Invoice';
        if (['memo', 'memo_return', 'memo_close', 'consign', 'consign_return', 'consign_close'].includes(action)) {
            printType = 'memo';
            invoiceTitle = action.includes('consign') ? 'Consignment Note' : 'Memo Invoice';
        } else if (['export', 'export_close'].includes(action)) {
            printType = 'export';
            invoiceTitle = 'Export Invoice';
        } else if (['lab', 'lab_return', 'lab_close', 'close_lab'].includes(action)) {
            printType = 'lab';
            invoiceTitle = 'Lab Memo Note';
        } else if (['purchase', 'import', 'in_import'].includes(action)) {
            printType = 'purchase';
            invoiceTitle = 'Purchase Invoice';
        } else if (['in_memo', 'in_consign'].includes(action)) {
            printType = 'in_memo';
            invoiceTitle = 'In Memo Note';
        } else if (action === 'transfer') {
            printType = 'transfer';
            invoiceTitle = 'Company Transfer Invoice';
        }

        try {
            let voucherRecord = null;
            const sessionCompId = String(authCompanyId || '').trim();
            const accessibleCompanies = Array.isArray(authUser?.accessible_companies) ? authUser.accessible_companies : [];
            const accessibleCompanyIds = [
                sessionCompId,
                ...accessibleCompanies.map((c) => String(c?.id ?? c).trim()),
            ].filter(Boolean);

            const targetCompanyId = String(stoneDetail?.company || '').trim();
            if (!targetCompanyId || !accessibleCompanyIds.length) {
                toastWarning('Invoice could not be identified.');
                return;
            }

            // 1. entryno present: open by (type from entry_from, id)
            if (row?.entryno != null && String(row.entryno).trim() !== '' && !isNaN(Number(row.entryno))) {
                const entryId = Number(row.entryno);
                if (isInward) {
                    const res = await api.get(`/inward/?id=${entryId}`);
                    if (res?.data?.status && res?.data?.Data) {
                        voucherRecord = {
                            ...res.data.Data,
                            products: Array.isArray(res.data.products) ? res.data.products : [],
                        };
                    }
                } else {
                    const res = await fetchOutwardById(entryId);
                    if (res?.status && res?.Data) {
                        voucherRecord = {
                            ...res.Data,
                            products: Array.isArray(res.products) ? res.products : [],
                        };
                    }
                }

                if (!voucherRecord) {
                    toastWarning('Invoice record not found or voucher has been deleted.');
                    return;
                }

                // Strict company check for EVERY role: voucher company must equal targetCompanyId AND be accessible
                const voucherCompId = String(voucherRecord.company || '').trim();
                if (voucherCompId !== targetCompanyId || !accessibleCompanyIds.includes(voucherCompId)) {
                    toastWarning('You do not have access to this company voucher.');
                    return;
                }

                // Strict exact-equality invoice verification
                const recInv = voucherRecord.invoiceno || voucherRecord.invoice || voucherRecord.entryno || '';
                if (!isExactInvoiceMatch(recInv, rawInvoice)) {
                    toastWarning('Invoice could not be identified.');
                    return;
                }
            } else {
                // 2. entryno null: resolve using company + type (from action) + invoiceno + stone in voucher products
                const sku = stoneDetail?.sku || row?.sku;
                const productId = stoneDetail?.id || row?.product_id;

                let stockType = 'memo';
                if (['sale', 'sale_return', 'close_sale'].includes(action)) stockType = 'sale';
                else if (['export', 'close_export'].includes(action)) stockType = 'export';
                else if (['consign', 'consign_return'].includes(action)) stockType = 'consign';

                const cleanInv = stripExactInvoicePrefix(rawInvoice);
                const listEndpoint = isInward
                    ? ENDPOINTS.transactionStock.inward.list
                    : ENDPOINTS.transactionStock.outward.list;

                const payload = {
                    stockType,
                    invoice: cleanInv,
                    invoiceno: cleanInv,
                    company: targetCompanyId,
                    fromCompany: targetCompanyId,
                    sku: sku || undefined,
                    limit: 50,
                };

                const listRes = await api.post(listEndpoint, payload);
                const candidates = Array.isArray(listRes?.data?.Data) ? listRes.data.Data : [];

                // Filter strictly: company must equal targetCompanyId and be accessible + exact invoice match + stone in products
                const matchingVouchers = candidates.filter((v) => {
                    const vCompId = String(v.company || '').trim();
                    const compMatch = vCompId === targetCompanyId && accessibleCompanyIds.includes(vCompId);

                    const vInv = v.invoiceno || v.invoice || '';
                    const invMatch = isExactInvoiceMatch(vInv, rawInvoice);

                    const prods = Array.isArray(v.products) ? v.products : [];
                    const stoneMatch = prods.some(
                        (p) =>
                            (sku && p.sku === sku) ||
                            (productId && Number(p.id) === Number(productId))
                    );

                    return compMatch && invMatch && stoneMatch;
                });

                if (matchingVouchers.length !== 1) {
                    toastWarning('Invoice could not be identified.');
                    return;
                }

                voucherRecord = matchingVouchers[0];
            }

            if (voucherRecord) {
                setInvoiceModal({
                    open: true,
                    record: voucherRecord,
                    invoiceTitle,
                    printType,
                });
            }
        } catch (err) {
            if (err?.response?.status === 403) {
                toastWarning('You do not have permission to view this invoice voucher.');
            } else {
                toastWarning('Invoice record not found or voucher has been deleted.');
            }
        }
    };

    const handleJumpToInvoice = (invoice, preferredAction, sourceRow, directKey) => {
        if (directKey) {
            handleJumpToRow(directKey, invoice);
            return;
        }
        const target = findTargetRow(invoice, preferredAction, sourceRow);
        if (target) {
            handleJumpToRow(target.key, invoice);
        } else {
            toastWarning(`No corresponding history record found for invoice ${invoice}`);
        }
    };

    const historyRowClassName = (row) => {
        if (row?.isOldHistoryHeader) {
            return styles.oldHistoryHeaderRow;
        }
        const classes = [];
        if (highlightedRowKey === row.key) {
            classes.push('stone-row-highlighted', styles.rowHighlighted);
        }
        if (row?.key && String(row.key).startsWith('old-')) {
            classes.push(styles.oldHistoryRow);
        }
        if (row?.is_from_memo) classes.push(styles.rowFromMemo);
        const a = String(row?.action || '').toLowerCase().trim();
        if (a === 'memo_return' || a === 'consign_return') {
            classes.push(
                row?.is_partial_memo_return
                    ? 'stone-row-memo-return-partial'
                    : 'stone-row-memo-return'
            );
        } else if (a === 'memo' || a === 'consign') {
            classes.push('stone-row-memo-out');
        }
        return classes.join(' ');
    };

    const handleOpenHistoryModal = (targetSku) => {
        if (!targetSku) return;
        setPopupSku(targetSku);
        setPopupLoading(true);
        setPopupData(null);
        const companyId = (searchParams.get('companyId') || '').trim();
        api.get(ENDPOINTS.report.stoneDetail, {
            params: {
                sku: targetSku,
                ...(companyId ? { companyId } : {}),
            },
        })
            .then((res) => {
                setPopupData(res?.data || null);
            })
            .catch((err) => {
                toastApiError(err);
                setPopupData(null);
            })
            .finally(() => {
                setPopupLoading(false);
            });
    };

    const popupColumns = [
        {
            title: 'Action',
            dataIndex: 'action',
            key: 'action',
            width: 130,
            render: (value, row) => {
                const raw = value || row.action || '';
                const label = String(raw).replace(/_/g, ' ').trim();
                if (!label) return '—';
                const display = label.toLowerCase().replace(/\b\w/g, (ch) => ch.toUpperCase());
                return (
                    <Tag color={getActionTagColor(row.action)}>
                        {display}
                    </Tag>
                );
            },
        },
        {
            title: 'Date & Time',
            dataIndex: 'date',
            key: 'date',
            width: 170,
            render: (_, row) => (
                <span style={{ whiteSpace: 'nowrap' }}>{formatHistoryDateTime(row)}</span>
            ),
        },
        {
            title: 'Party',
            dataIndex: 'party_name',
            key: 'party',
            width: 150,
            ellipsis: true,
            render: (value, row) => value || row.party || '—',
        },
        {
            title: 'Invoice',
            dataIndex: 'invoice',
            key: 'invoice',
            width: 110,
            render: (value, row) => value || row.invoice_no || '—',
        },
        {
            title: 'Description',
            dataIndex: 'description',
            key: 'description',
            width: 340,
            ellipsis: true,
            render: (v) => (v ? <Tooltip title={v}><span>{v}</span></Tooltip> : "—"),
        },
        {
            title: 'Pcs',
            dataIndex: 'pcs',
            key: 'pcs',
            width: 55,
            align: 'right',
            render: (v) => (v != null && v !== '' ? v : '—'),
        },
        {
            title: 'Carat',
            dataIndex: 'carat',
            key: 'carat',
            width: 70,
            align: 'right',
            render: (v) => (v != null && v !== '' ? Number(v).toFixed(2) : '—'),
        },
        {
            title: 'Price',
            dataIndex: 'price',
            key: 'price',
            width: 80,
            align: 'right',
            render: (v) => (v != null && v !== '' && Number(v) > 0 ? `$${Number(v).toLocaleString()}` : '—'),
        },
        {
            title: 'Amount',
            dataIndex: 'amount',
            key: 'amount',
            width: 90,
            align: 'right',
            render: (v) => (v != null && v !== '' && Number(v) > 0 ? `$${Number(v).toLocaleString()}` : '—'),
        },
        {
            title: 'B.Pcs',
            dataIndex: 'balance_pcs',
            key: 'balance_pcs',
            width: 60,
            align: 'right',
            render: (v) => (v != null && v !== '' ? v : '—'),
        },
        {
            title: 'B.Carat',
            dataIndex: 'balance_carat',
            key: 'balance_carat',
            width: 75,
            align: 'right',
            render: (v) => (v != null && v !== '' ? Number(v).toFixed(2) : '—'),
        },
    ];

    const handleSearchSku = (targetSku) => {
        if (!targetSku) return;
        searchForm.setFieldsValue({ searchSku: targetSku });
        const companyId = (searchParams.get('companyId') || '').trim();
        navigate(`/report/stone-history?sku=${encodeURIComponent(targetSku)}${companyId ? `&companyId=${encodeURIComponent(companyId)}` : ''}`);
    };

    const getStatusClass = (st) => {
        const s = (st || '').toUpperCase();
        if (s.includes('SALE') || s.includes('SOLD')) return styles.status_sale;
        if (s.includes('MEMO') || s.includes('CONSIGN')) return styles.status_memo;
        if (s.includes('LAB')) return styles.status_lab;
        return styles.status_available;
    };

    const activePartyBlocks = React.useMemo(() => {
        return (byParty || []).filter(
            (block) => (block.memoHistory?.length > 0) || (block.saleHistory?.length > 0)
        );
    }, [byParty]);

    const partyHistoryColumns = [
        { title: 'Sr.', key: 'srNo', width: 50, align: 'center', render: (_, __, index) => index + 1 },
        {
            title: 'Action',
            dataIndex: 'action',
            key: 'action',
            width: 120,
            render: (text) => {
                const act = (text || '').toLowerCase();
                let color = 'default';
                if (act.includes('memo')) color = 'orange';
                else if (act.includes('sale')) color = 'green';
                else if (act.includes('export')) color = 'blue';
                else if (act.includes('consign')) color = 'magenta';
                else if (act.includes('purchase')) color = 'purple';
                else if (act.includes('import') || act.includes('inward')) color = 'cyan';
                else if (act.includes('transfer')) color = 'geekblue';
                else if (act.includes('lab')) color = 'blue';
                return <Tag color={color} style={{ fontWeight: 600 }}>{String(text || '').replace(/_/g, ' ').toUpperCase().trim()}</Tag>;
            }
        },
        { title: 'Date', dataIndex: 'date', key: 'date', width: 110, render: (v) => (v && dayjs(v).isValid() ? dayjs(v).format('DD-MM-YYYY') : (v || '-')) },
        { title: 'Invoice / Ref', dataIndex: 'invoice', key: 'invoice', width: 120, render: (v) => <strong>{v || '-'}</strong> },
        { title: 'Description', dataIndex: 'description', key: 'description', width: 180, ellipsis: true },
        { title: 'Pcs', dataIndex: 'pcs', key: 'pcs', width: 65, align: 'right' },
        { title: 'Carat', dataIndex: 'carat', key: 'carat', width: 80, align: 'right' },
        {
            title: 'Price / Rate',
            dataIndex: 'price',
            key: 'price',
            width: 110,
            align: 'right',
            render: (v) => (v != null ? <span style={{ color: 'var(--color-success-dark, #15803d)' }}>${Number(v).toLocaleString()}</span> : '-'),
        },
        {
            title: 'Amount',
            dataIndex: 'amount',
            key: 'amount',
            width: 120,
            align: 'right',
            render: (v) => (v != null ? <span style={{ color: 'var(--color-primary-dark, #3f2eb5)' }}>${Number(v).toLocaleString()}</span> : '-'),
        },
    ];

    const historyColumns = [
        {
            title: 'Action',
            dataIndex: 'action_label',
            key: 'action',
            width: 140,
            render: (value, row) => {
                const raw = value || row.action || '';
                const label = String(raw).replace(/_/g, ' ').trim();
                if (!label) return '—';
                const display = label
                    .toLowerCase()
                    .replace(/\b\w/g, (ch) => ch.toUpperCase());
                return (
                    <div className={styles.actionCellWrap}>
                        <Tag color={getActionTagColor(row.action)} className={styles.actionMainTag}>
                            {display}
                        </Tag>
                    </div>
                );
            },
        },
        {
            title: 'Date & Time',
            dataIndex: 'date_display',
            key: 'date_display',
            width: 170,
            render: (_, row) => (
                <span style={{ whiteSpace: 'nowrap' }}>{formatHistoryDateTime(row)}</span>
            ),
        },
        {
            title: 'Invoice',
            dataIndex: 'invoice',
            key: 'invoice',
            width: 125,
            render: (value, row) =>
                renderInvoiceCell(
                    value,
                    row,
                    [...historyRows, ...oldHistoryRows],
                    handleJumpToInvoice,
                    handleOpenInvoiceModal,
                    (r) => canViewInvoiceVoucher(r, authUser, authPermissions)
                ),
        },
        {
            title: 'Party',
            dataIndex: 'party_name',
            key: 'party',
            width: 210,
            ellipsis: true,
            render: (value, row) => {
                const name = String(value || row.party || '').trim();
                return <span style={{ whiteSpace: 'nowrap' }}>{name || '—'}</span>;
            },
        },
        {
            title: 'Description',
            dataIndex: 'description',
            key: 'description',
            width: 800,
            render: (value, row) =>
                renderDescriptionCell(
                    value,
                    row,
                    historyRows,
                    oldHistoryRows,
                    handleJumpToInvoice,
                    handleOpenHistoryModal,
                    stoneDetail?.sku
                ),
        },
        {
            title: 'Pcs',
            dataIndex: 'pcs',
            key: 'pcs',
            width: 55,
            align: 'right',
            render: (_, row) => formatQtyCell(signedQty(row, 'pcs', isContainer)),
        },
        {
            title: 'Carat',
            dataIndex: 'carat',
            key: 'carat',
            width: 80,
            align: 'right',
            render: (_, row) => {
                const val = formatQtyCell(signedQty(row, 'carat', isContainer));
                if (row?.is_from_memo) {
                    return (
                        <div className={styles.memoQtyWrap}>
                            <span className={styles.memoQtyVal}>{val}</span>
                            <Tooltip title={row.balance_note || "Sold from open Memo balance. Carat was already debited from on-hand stock when Memo was issued, so B.Carat does not deduct again."}>
                                <Info size={13} className={styles.memoInfoIcon} />
                            </Tooltip>
                        </div>
                    );
                }
                return val;
            },
        },
        {
            title: 'B.Pcs',
            dataIndex: 'balance_pcs',
            key: 'balance_pcs',
            width: 55,
            align: 'right',
            onHeaderCell: () => ({
                className: 'stone-balance-col',
                style: { background: '#ccfbf1', color: '#0f766e', fontWeight: 700 },
            }),
            onCell: () => ({
                className: 'stone-balance-col',
                style: { background: '#ecfdf5', fontWeight: 600 },
            }),
            render: (value) => formatQtyCell(value),
        },
        {
            title: 'B.Carat',
            dataIndex: 'balance_carat',
            key: 'balance_carat',
            width: 80,
            align: 'right',
            onHeaderCell: () => ({
                className: 'stone-balance-col',
                style: { background: '#ccfbf1', color: '#0f766e', fontWeight: 700 },
            }),
            onCell: () => ({
                className: 'stone-balance-col',
                style: { background: '#ecfdf5', fontWeight: 600 },
            }),
            render: (value) => formatQtyCell(value),
        },
        {
            title: 'Price',
            dataIndex: 'price',
            key: 'price',
            width: 90,
            align: 'right',
            render: (value) => {
                const formatted = formatQtyCell(value);
                if (formatted === '—') return formatted;
                return (
                    <span style={{ color: '#16A34A', fontWeight: 600 }}>
                        {formatted}
                    </span>
                );
            },
        },
        {
            title: 'Amount',
            dataIndex: 'amount',
            key: 'amount',
            width: 100,
            align: 'right',
            render: (value) => {
                const formatted = formatQtyCell(value);
                if (formatted === '—') return formatted;
                return (
                    <span style={{ color: '#16A34A', fontWeight: 600 }}>
                        {formatted}
                    </span>
                );
            },
        },
        {
            title: 'Updated By',
            dataIndex: 'updated_by',
            key: 'updated_by',
            width: 130,
            ellipsis: true,
            render: (value, row) => {
                const name = String(value || row?.user_name || '').trim();
                if (name && name !== '—') return name;
                if (row?.user != null && String(row.user).trim() !== '') {
                    return `User #${row.user}`;
                }
                return '—';
            },
        },
    ];

    // Fixed min table width so zoom / narrow view scrolls instead of clipping columns
    const historyTableScrollX = historyColumns.reduce(
        (sum, col) => sum + (Number(col.width) || 120),
        0
    );

    const displayedHistoryRows = React.useMemo(() => {
        const revCurrent = [...(historyRows || [])].reverse();
        if (!oldHistoryRows || !oldHistoryRows.length) return revCurrent;
        return [
            ...revCurrent,
            {
                key: '__old_history_section_header__',
                isOldHistoryHeader: true,
            },
            ...[...oldHistoryRows].reverse(),
        ];
    }, [historyRows, oldHistoryRows]);

    const finalHistoryColumns = React.useMemo(() => {
        return historyColumns.map((col, idx) => {
            const origOnCell = col.onCell;
            const origRender = col.render;

            if (idx === 0) {
                return {
                    ...col,
                    onCell: (record) => {
                        if (record?.isOldHistoryHeader) {
                            return {
                                colSpan: historyColumns.length,
                                className: styles.oldHistoryHeaderCellTd,
                            };
                        }
                        return origOnCell ? origOnCell(record) : {};
                    },
                    render: (val, record, rIdx) => {
                        if (record?.isOldHistoryHeader) {
                            return (
                                <div className={styles.tableSectionDivider}>
                                    <div className={styles.tableSectionDividerLeft}>
                                        <History size={15} className={styles.tableSectionDividerIcon} />
                                        <span className={styles.tableSectionDividerTitle}>Old History</span>
                                        <Tag color="blue" className={styles.tableSectionDividerTag}>
                                            Previous Financial Years ({oldHistoryRows.length} records)
                                        </Tag>
                                    </div>
                                    <span className={styles.tableSectionDividerDesc}>
                                        Historical records prior to current financial year
                                    </span>
                                </div>
                            );
                        }
                        return origRender ? origRender(val, record, rIdx) : val;
                    },
                };
            }

            return {
                ...col,
                onCell: (record) => {
                    if (record?.isOldHistoryHeader) {
                        return { colSpan: 0 };
                    }
                    return origOnCell ? origOnCell(record) : {};
                },
                render: (val, record, rIdx) => {
                    if (record?.isOldHistoryHeader) {
                        return null;
                    }
                    return origRender ? origRender(val, record, rIdx) : val;
                },
            };
        });
    }, [historyColumns, oldHistoryRows.length]);

    const handleSearch = async () => {
        const skuValue = (searchForm.getFieldValue('searchSku') || '').trim();
        if (!skuValue) return;
        const companyId = (searchParams.get('companyId') || '').trim();
        setLoading(true);
        try {
            const params = { sku: skuValue };
            if (companyId) params.companyId = companyId;
            const res = await api.get(ENDPOINTS.report.stoneDetail, { params });
            const applied = await applyDetailResponse(res);
            if (!applied) {
                toastApiError({ response: { data: res.data } }, { id: `stone-history-err-${skuValue}` });
            }
        } catch (err) {
            toastApiError(err, { id: `stone-history-err-${skuValue}` });
        } finally {
            setLoading(false);
        }
    };

    const handleExport = async () => {
        if (!historyRows.length && !oldHistoryRows.length) {
            toastWarning('Search for a SKU first — no history to export.');
            return;
        }
        setExporting(true);
        try {
            await exportReportToExcel({
                headers: historyColumns.map((c) => ({
                    title: c.title,
                    key: c.dataIndex || c.key,
                    width: 14,
                })),
                rows: [...historyRows, ...oldHistoryRows].map((row) => ({
                    ...row,
                    date: formatHistoryDate(row),
                    date_display: formatHistoryDateTime(row),
                    pcs: signedQty(row, 'pcs', isContainer),
                    carat: signedQty(row, 'carat', isContainer),
                })),
                fileName: 'stone_history',
                sheetName: 'History',
            });
            toastSuccess('Exported to Excel');
        } catch (err) {
            toastError(err.message || 'Export failed');
        } finally {
            setExporting(false);
        }
    };

    useEffect(() => {
        const skuFromUrl = (searchParams.get('sku') || '').trim();
        if (!skuFromUrl) return;
        const companyId = (searchParams.get('companyId') || '').trim();
        searchForm.setFieldsValue({ searchSku: skuFromUrl });
        let cancelled = false;
        const run = async () => {
            setLoading(true);
            try {
                const params = { sku: skuFromUrl };
                if (companyId) params.companyId = companyId;
                const res = await api.get(ENDPOINTS.report.stoneDetail, { params });
                if (cancelled) return;
                await applyDetailResponse(res);
            } catch (err) {
                // Deduplicate StrictMode double-mount toasts
                if (!cancelled) toastApiError(err, { id: `stone-history-err-${skuFromUrl}` });
            } finally {
                if (!cancelled) setLoading(false);
            }
        };
        run();
        return () => {
            cancelled = true;
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps -- only re-run when URL sku/company changes
    }, [searchParams]);

    const handleLoadOld = async () => {
        const skuValue = (searchForm.getFieldValue('searchSku') || stoneDetail?.sku || '').trim();
        if (!skuValue) {
            toastWarning('Search for a SKU first.');
            return;
        }
        await fetchOldHistoryData(skuValue, stoneDetail, true);
    };

    const handleReset = () => {
        searchForm.resetFields();
        resetAll();
        setHistoryRows([]);
        setOldHistoryRows([]);
        setHighlightedRowKey(null);
        if (highlightTimerRef.current) clearTimeout(highlightTimerRef.current);
        setStatus('');
        setLastUpdated('');
        setPurchaseCompany({ name: '', code: '' });
        setStoneDetail(null);
        setByParty([]);
        setStockSummary(null);
        setLineage(null);
        setActivityLogs([]);
        setHoldInfo(null);
        setHiddenImages({});
        setActiveTab('history');
        setShowForm(true);
    };

    const searchSku = Form.useWatch('searchSku', searchForm);

    return (
        <div className={styles.pageContainer}>
            <AdvancedFilterPanel
                // title="Filter Stone History"
                title="Stone History"
                // subtitle="Enter stone ID or SKU to load detail and transaction history."
                activeCount={searchSku ? 1 : 0}
                onClear={handleReset}
                clearLabel="Reset"
                onSearch={handleSearch}
                searchLoading={loading}
                extraActions={(
                    <Button type="default" icon={<ReloadOutlined />} className={filterPanelStyles.btnClear} onClick={handleSearch} loading={loading}>
                        Reload
                    </Button>
                )}
            >
                <div className={styles.stoneSearchRow}>
                    <Form form={searchForm} className={styles.searchForm} layout="inline">
                        <Form.Item name="searchSku" className={styles.searchFieldItem}>
                            <Input
                                id="stone-history-sku"
                                placeholder="DKG-010"
                                className={`${filterPanelStyles.filterControl} ${styles.skuSearchInput}`}
                                onPressEnter={handleSearch}
                                allowClear
                                autoComplete="off"
                            />
                        </Form.Item>
                    </Form>
                    {(status || lastUpdated || purchaseCompany.name || purchaseCompany.code) ? (
                        <div className={styles.headerMeta}>
                            {(purchaseCompany.code || purchaseCompany.name) ? (
                                <span className={styles.headerMetaItem}>
                                    <span className={styles.headerMetaLabel}>Company:</span>
                                    <Tag
                                        color="blue"
                                        className={styles.headerStatusTag}
                                        title={purchaseCompany.name || undefined}
                                        style={{ fontWeight: 600 }}
                                    >
                                        {purchaseCompany.code || purchaseCompany.name}
                                    </Tag>
                                </span>
                            ) : null}
                            {status ? (
                                <span className={styles.headerMetaItem}>
                                    <span className={styles.headerMetaLabel}>Status:</span>
                                    <Tag color="blue" className={styles.headerStatusTag}>{status}</Tag>
                                </span>
                            ) : null}
                            {lastUpdated ? (
                                <span className={styles.headerMetaItem}>
                                    <span className={styles.headerMetaLabel}>Last Updated:</span>
                                    <span className={styles.headerMetaValue}>{lastUpdated}</span>
                                </span>
                            ) : null}
                        </div>
                    ) : null}
                </div>
            </AdvancedFilterPanel>

            {showForm && (
                <div className={styles.sectionsWrap}>
                    <Card className={styles.detailsCard}>
                        <Tabs
                            activeKey={activeTab}
                            onChange={setActiveTab}
                            className={styles.detailTabs}
                            tabBarExtraContent={
                                activeTab === 'history' ? (
                                    <span className={styles.historyTabActions}>
                                        <Button
                                            size="small"
                                            icon={<History size={14} />}
                                            loading={oldLoading}
                                            onClick={handleLoadOld}
                                        >
                                            {oldHistoryRows.length ? `Reload Old History (${oldHistoryRows.length})` : 'Old History'}
                                        </Button>
                                        <ExportExcelButton
                                            size="small"
                                            loading={exporting}
                                            onClick={handleExport}
                                            disabled={!historyRows.length && !oldHistoryRows.length}
                                        />
                                    </span>
                                ) : null
                            }
                            items={[
                                {
                                    key: 'history',
                                    label: (
                                        <span className={styles.tabLabel}>
                                            <History size={14} />
                                            History
                                            {(historyRows.length > 0 || oldHistoryRows.length > 0) && (
                                                <Badge
                                                    count={historyRows.length + oldHistoryRows.length}
                                                    style={{ backgroundColor: '#0284c7', marginLeft: 4 }}
                                                />
                                            )}
                                        </span>
                                    ),
                                    children: (
                                        <div className={styles.historyTabContent}>
                                            {stockSummary && (
                                                <div className={styles.stockSummaryContainer}>
                                                    <div className={styles.summaryCardsGrid}>
                                                        <div className={styles.summaryKpiCard}>
                                                            <div className={styles.summaryKpiHeader}>
                                                                <span className={styles.summaryKpiLabel}>Total Inward</span>
                                                                <Tag color="blue" style={{ margin: 0, fontSize: 10, lineHeight: '16px' }}>
                                                                    Purchase / Import
                                                                </Tag>
                                                            </div>
                                                            <div className={styles.summaryKpiRow}>
                                                                <div className={styles.summaryKpiValue}>
                                                                    {formatQtyCell(stockSummary.total_inward_carat || stockSummary.initial_carat)} ct
                                                                </div>
                                                                <div className={styles.summaryKpiSub}>
                                                                    <span>{stockSummary.total_inward_pcs || stockSummary.initial_pcs} pcs</span>
                                                                    {stockSummary.additional_inward_carat > 0 && (
                                                                        <Tag color="cyan" style={{ margin: 0, fontSize: 10, lineHeight: '16px' }}>
                                                                            Initial {stockSummary.initial_carat} ct + {stockSummary.additional_inward_carat} ct add
                                                                        </Tag>
                                                                    )}
                                                                </div>
                                                            </div>
                                                        </div>

                                                        <div className={styles.summaryKpiCard}>
                                                            <div className={styles.summaryKpiHeader}>
                                                                <span className={styles.summaryKpiLabel}>On-Hand Stock</span>
                                                                <Tag color="success" style={{ margin: 0, fontSize: 10, lineHeight: '16px' }}>
                                                                    In Office / Safe
                                                                </Tag>
                                                            </div>
                                                            <div className={styles.summaryKpiRow}>
                                                                <div className={styles.summaryKpiValue} style={{ color: '#16a34a' }}>
                                                                    {formatQtyCell(stockSummary.onhand_carat)} ct
                                                                </div>
                                                                <div className={styles.summaryKpiSub}>
                                                                    <span>{stockSummary.onhand_pcs} pcs available for sale</span>
                                                                </div>
                                                            </div>
                                                        </div>

                                                        <div className={styles.summaryKpiCard}>
                                                            <div className={styles.summaryKpiHeader}>
                                                                <span className={styles.summaryKpiLabel}>Pending on Memo</span>
                                                                {stockSummary.open_memo_carat > 0 ? (
                                                                    <Tag color="warning" style={{ margin: 0, fontSize: 10, lineHeight: '16px' }}>
                                                                        {stockSummary.active_memos?.length || 1} Active Memo
                                                                    </Tag>
                                                                ) : (
                                                                    <Tag color="default" style={{ margin: 0, fontSize: 10, lineHeight: '16px' }}>
                                                                        None Pending
                                                                    </Tag>
                                                                )}
                                                            </div>
                                                            <div className={styles.summaryKpiRow}>
                                                                <div className={styles.summaryKpiValue} style={{ color: stockSummary.open_memo_carat > 0 ? '#d97706' : 'inherit' }}>
                                                                    {formatQtyCell(stockSummary.open_memo_carat)} ct
                                                                </div>
                                                                <div className={styles.summaryKpiSub}>
                                                                    <span>{stockSummary.open_memo_pcs || 0} pcs with party</span>
                                                                </div>
                                                            </div>
                                                        </div>

                                                        <div className={styles.summaryKpiCard}>
                                                            <div className={styles.summaryKpiHeader}>
                                                                <span className={styles.summaryKpiLabel}>Total Sold</span>
                                                                <Tag color="purple" style={{ margin: 0, fontSize: 10, lineHeight: '16px' }}>
                                                                    Completed Sales
                                                                </Tag>
                                                            </div>
                                                            <div className={styles.summaryKpiRow}>
                                                                <div className={styles.summaryKpiValue}>
                                                                    {formatQtyCell(stockSummary.total_sold_carat != null ? stockSummary.total_sold_carat : stockSummary.sold_from_memo_carat)} ct
                                                                </div>
                                                                <div className={styles.summaryKpiSub}>
                                                                    <span>
                                                                        {stockSummary.sold_from_memo_carat > 0
                                                                            ? `From Memo: ${stockSummary.sold_from_memo_carat} ct`
                                                                            : 'Direct Sale'}
                                                                    </span>
                                                                </div>
                                                            </div>
                                                        </div>
                                                    </div>
                                                </div>
                                            )}
                                            <div ref={tableRef} className={styles.historyTableScroll}>
                                                <SkeletonAwareTable
                                                    columns={finalHistoryColumns}
                                                    dataSource={displayedHistoryRows}
                                                    loading={loading}
                                                    size="small"
                                                    bordered
                                                    pagination={false}
                                                    tableLayout="fixed"
                                                    scroll={{ x: historyTableScrollX, y: tableScrollY }}
                                                    rowClassName={historyRowClassName}
                                                    rowKey="key"
                                                    onRow={(record) => ({
                                                        id: `stone-history-row-${record.key}`,
                                                        'data-history-row-key': record.key,
                                                        'data-invoice': record.invoice || '',
                                                    })}
                                                />
                                            </div>
                                        </div>
                                    ),
                                },
                                {
                                    key: 'party_wise',
                                    label: (
                                        <span className={styles.tabLabel}>
                                            <Layers size={14} />
                                            Party-Wise History
                                            {activePartyBlocks.length > 0 && (
                                                <Badge
                                                    count={activePartyBlocks.length}
                                                    style={{ backgroundColor: '#10b981', marginLeft: 4 }}
                                                />
                                            )}
                                        </span>
                                    ),
                                    children: (
                                        <div className={styles.partyWiseTabContent}>
                                            {activePartyBlocks.length === 0 ? (
                                                <div style={{ padding: '32px 16px', textAlign: 'center', color: '#64748b' }}>
                                                    No party transaction history found for this stone.
                                                </div>
                                            ) : (
                                                activePartyBlocks.map((block) => {
                                                    const hasMemo = block.memoHistory && block.memoHistory.length > 0;
                                                    const hasSale = block.saleHistory && block.saleHistory.length > 0;

                                                    return (
                                                        <div key={block.party_id} className={styles.partyBlock}>
                                                            {hasMemo ? (
                                                                <div style={{ marginBottom: hasSale ? 12 : 0 }}>
                                                                    <div className={styles.partyHeaderRow}>
                                                                        <div className={styles.partyBlockTitle}>
                                                                            <Activity size={16} />
                                                                            <span>Party: {block.party_name || `Party ID: ${block.party_id}`}</span>
                                                                        </div>
                                                                        <span className={styles.partyHeaderSep}>•</span>
                                                                        <span className={`${styles.historySubTitle} ${styles.historySubTitleMemo}`}>
                                                                            Memo / Consign History
                                                                        </span>
                                                                    </div>
                                                                    <SkeletonAwareTable
                                                                        size="small"
                                                                        columns={partyHistoryColumns}
                                                                        dataSource={block.memoHistory.map((r, i) => ({ ...r, key: `memo-${i}` }))}
                                                                        pagination={false}
                                                                        bordered
                                                                        rowKey="key"
                                                                        scroll={{ x: 'max-content' }}
                                                                    />
                                                                </div>
                                                            ) : null}

                                                            {hasSale ? (
                                                                <div>
                                                                    <div className={styles.partyHeaderRow}>
                                                                        {!hasMemo ? (
                                                                            <>
                                                                                <div className={styles.partyBlockTitle}>
                                                                                    <Activity size={16} />
                                                                                    <span>Party: {block.party_name || `Party ID: ${block.party_id}`}</span>
                                                                                </div>
                                                                                <span className={styles.partyHeaderSep}>•</span>
                                                                            </>
                                                                        ) : null}
                                                                        <span className={`${styles.historySubTitle} ${styles.historySubTitleSale}`}>
                                                                            Sale / Export History
                                                                        </span>
                                                                    </div>
                                                                    <SkeletonAwareTable
                                                                        size="small"
                                                                        columns={partyHistoryColumns}
                                                                        dataSource={block.saleHistory.map((r, i) => ({ ...r, key: `sale-${i}` }))}
                                                                        pagination={false}
                                                                        bordered
                                                                        rowKey="key"
                                                                        scroll={{ x: 'max-content' }}
                                                                    />
                                                                </div>
                                                            ) : null}
                                                        </div>
                                                    );
                                                })
                                            )}
                                        </div>
                                    ),
                                },
                                // do not uncomment this code ok 
                                // {
                                //     key: 'change_history',
                                //     label: (
                                //         <span className={styles.tabLabel}>
                                //             <History size={14} />
                                //             Change History (Old vs New)
                                //             {(activityLogs || []).filter((l) => l.action_type !== 'API_READ' && l.action_type !== 'LOGIN').length > 0 && (
                                //                 <Badge
                                //                     count={(activityLogs || []).filter((l) => l.action_type !== 'API_READ' && l.action_type !== 'LOGIN').length}
                                //                     style={{ backgroundColor: '#0284c7', marginLeft: 4 }}
                                //                 />
                                //             )}
                                //         </span>
                                //     ),
                                //     children: (
                                //         <ChangeHistoryPanel
                                //             logs={activityLogs}
                                //             currentSku={stoneDetail?.sku}
                                //             loading={loading}
                                //         />
                                //     ),
                                // },
                                {
                                    key: 'lineage',
                                    label: (
                                        <span className={styles.tabLabel}>
                                            <Network size={14} />
                                            Tree & Lineage
                                            {lineage?.has_lineage ? (
                                                <Tag color="cyan" style={{ fontSize: '10px', margin: 0, padding: '0 4px', lineHeight: '16px' }}>
                                                    {lineage.children?.length ? `${lineage.children.length} stones` : 'Active'}
                                                </Tag>
                                            ) : null}
                                        </span>
                                    ),
                                    children: (
                                        <LineageTreePanel
                                            lineage={lineage}
                                            currentDetail={stoneDetail}
                                            onNavigateSku={(sku) => {
                                                searchForm.setFieldsValue({ searchSku: sku });
                                                navigate(`/report/stone-history?sku=${encodeURIComponent(sku)}${searchParams.get('companyId') ? `&companyId=${searchParams.get('companyId')}` : ''}`);
                                            }}
                                        />
                                    ),
                                },
                                {
                                    key: 'general',
                                    label: (
                                        <span className={styles.tabLabel}>
                                            <CircleDot size={14} />
                                            General Detail
                                        </span>
                                    ),
                                    children: (
                                        <Form form={form} className={styles.customFormDesign}>
                                            <div className={styles.tabSectionTitle}>
                                                <CircleDot size={13} />
                                                General Information
                                            </div>
                                            <DynamicForm fields={topFields} />
                                            <div className={styles.tabSectionTitle}>
                                                <ScanText size={13} />
                                                Advanced Information
                                            </div>
                                            <DynamicForm fields={bottomFields} />
                                        </Form>
                                    ),
                                },
                                {
                                    key: 'extra',
                                    label: (
                                        <span className={styles.tabLabel}>
                                            <BookOpen size={14} />
                                            Extra Detail
                                        </span>
                                    ),
                                    children: stoneDetail ? (
                                        <ExtraDetailPanel
                                            stoneDetail={stoneDetail}
                                            holdInfo={holdInfo}
                                            onPairClick={(sku) => navigate(`/report/stone-history?sku=${encodeURIComponent(sku)}`)}
                                        />
                                    ) : null,
                                },
                                {
                                    key: 'media',
                                    label: (
                                        <span className={styles.tabLabel}>
                                            <Image size={14} />
                                            Image / Video
                                        </span>
                                    ),
                                    children: stoneDetail?.sku ? (
                                        <div className={styles.mediaWrap}>
                                            <div className={styles.thumbRow}>
                                                {stoneImageUrls(stoneDetail.sku).map((src, idx) => (
                                                    hiddenImages[src] ? (
                                                        <div key={src} className={styles.thumbFallback}>
                                                            No image {idx + 1}
                                                        </div>
                                                    ) : (
                                                        <img
                                                            key={src}
                                                            src={src}
                                                            alt={`${stoneDetail.sku}-${idx + 1}`}
                                                            className={styles.thumb}
                                                            referrerPolicy="no-referrer"
                                                            onError={() => setHiddenImages((prev) => ({ ...prev, [src]: true }))}
                                                        />
                                                    )
                                                ))}
                                            </div>
                                            {activeTab === 'media' ? (
                                                <iframe
                                                    title={`Vision360 ${stoneDetail.sku}`}
                                                    src={stoneVideoUrl(stoneDetail.sku)}
                                                    className={styles.visionFrame}
                                                    scrolling="no"
                                                    width="480"
                                                    height="530"
                                                    frameBorder="0"
                                                    referrerPolicy="no-referrer"
                                                    allow="fullscreen"
                                                />
                                            ) : null}
                                            <a
                                                className={styles.visionLink}
                                                href={stoneVideoExternalUrl(stoneDetail.sku)}
                                                target="_blank"
                                                rel="noreferrer"
                                            >
                                                Open 360 video in new tab
                                            </a>
                                        </div>
                                    ) : null,
                                },
                            ]}
                        />
                    </Card>
                </div>
            )}

            {/* Pop-up Stone History Modal */}
            <Modal
                open={Boolean(popupSku)}
                onCancel={() => {
                    setPopupSku(null);
                    setPopupData(null);
                }}
                footer={[
                    <Button
                        key="fullHistory"
                        type="default"
                        icon={<ExternalLink size={14} />}
                        onClick={() => {
                            const skuToSearch = popupSku;
                            setPopupSku(null);
                            setPopupData(null);
                            handleSearchSku(skuToSearch);
                        }}
                    >
                        Open Full Page
                    </Button>,
                    <Button
                        key="close"
                        type="primary"
                        onClick={() => {
                            setPopupSku(null);
                            setPopupData(null);
                        }}
                    >
                        Close
                    </Button>,
                ]}
                width={1350}
                centered
                destroyOnClose
                title={
                    <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                        <History size={18} style={{ color: 'var(--color-primary, #1e3a8a)' }} />
                        <span style={{ fontWeight: 700, fontSize: 16 }}>Stone History: {popupSku}</span>
                        {popupData?.detail?.shape && (
                            <Tag color="blue">{popupData.detail.shape}</Tag>
                        )}
                        {popupData?.detail?.polish_carat != null && (
                            <Tag color="cyan">{Number(popupData.detail.polish_carat).toFixed(2)} ct</Tag>
                        )}
                        {popupData?.status && (
                            <Tag color={popupData.status === 'available' ? 'green' : 'orange'}>
                                {String(popupData.status).toUpperCase()}
                            </Tag>
                        )}
                    </div>
                }
            >
                {popupLoading ? (
                    <div style={{ padding: 40, textAlign: 'center' }}>
                        <Spin tip="Loading stone history..." size="large" />
                    </div>
                ) : popupData ? (
                    <div>
                        {popupData.detail && (
                            <div
                                style={{
                                    display: 'flex',
                                    flexWrap: 'wrap',
                                    gap: 16,
                                    padding: '12px 18px',
                                    background: '#f8fafc',
                                    borderRadius: 8,
                                    marginTop: 14,
                                    marginBottom: 18,
                                    fontSize: 12,
                                    border: '1px solid #e2e8f0',
                                }}
                            >
                                <span><b>SKU:</b> {popupData.detail.sku || popupSku}</span>
                                <span><b>Carat:</b> {Number(popupData.detail.polish_carat || 0).toFixed(2)} ct</span>
                                {popupData.detail.shape && <span><b>Shape:</b> {popupData.detail.shape}</span>}
                                {popupData.detail.color && <span><b>Color:</b> {popupData.detail.color}</span>}
                                {popupData.detail.clarity && <span><b>Clarity:</b> {popupData.detail.clarity}</span>}
                                {popupData.detail.cut && <span><b>Cut:</b> {popupData.detail.cut}</span>}
                                {popupData.detail.polish && <span><b>Polish:</b> {popupData.detail.polish}</span>}
                                {Number(popupData.detail.price || 0) > 0 && (
                                    <span><b>Price:</b> ${Number(popupData.detail.price).toLocaleString()}</span>
                                )}
                                {popupData.detail.location && <span><b>Location:</b> {popupData.detail.location}</span>}
                            </div>
                        )}

                        <style>{`
                            .stone-history-popup-table .ant-table-body {
                                max-height: 340px !important;
                                overflow-y: auto !important;
                            }
                        `}</style>

                        <Table
                            className="stone-history-popup-table"
                            dataSource={[...(popupData.history || [])].reverse()}
                            rowKey={(r, i) => r.id || `${r.action}-${r.date}-${i}`}
                            size="small"
                            pagination={false}
                            bordered
                            scroll={{ y: (popupData.history || []).length > 6 ? 340 : undefined, x: 1300 }}
                            columns={popupColumns}
                            locale={{ emptyText: 'No history records found for this stone.' }}
                        />
                    </div>
                ) : (
                    <div style={{ padding: 30, textAlign: 'center', color: '#94a3b8' }}>
                        No history found for {popupSku}
                    </div>
                )}
            </Modal>

            <TransactionInvoicePreviewModal
                open={invoiceModal.open}
                onClose={() => setInvoiceModal((p) => ({ ...p, open: false, record: null }))}
                record={invoiceModal.record}
                invoiceTitle={invoiceModal.invoiceTitle}
                printType={invoiceModal.printType}
            />
        </div>
    );
};

export default StoneHistory;
