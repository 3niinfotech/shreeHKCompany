import React, { useState, useMemo, useRef, useLayoutEffect, useEffect } from 'react';
import {
    Card,
    Row,
    Col,
    Table,
    Tag,
    Select,
    Input,
    Button,
    Modal,
    Form,
    DatePicker,
    Space,
    Segmented,
    Empty,
    Progress,
    Tooltip,
    Checkbox,
    Spin
} from 'antd';
import {
    NotebookPen,
    Plus,
    Search,
    Filter,
    CheckCircle2,
    Clock,
    AlertCircle,
    Calendar,
    Edit2,
    Trash2,
    List,
    Kanban,
    ArrowLeft,
    CheckSquare,
    RotateCcw,
    GripVertical
} from 'lucide-react';
import { toastSuccess, toastWarning, toastError, toastInfo } from '../utils/toastNotify';
import EnableEditButton from '../components/common/ui/EnableEditButton';
import { ReloadOutlined } from '@ant-design/icons';
import dayjs from 'dayjs';
import { formatDateDisplay } from '../utils/dateDisplayFormat';
import { useNavigate } from 'react-router-dom';
import { useFetchApi, usePostApiRequest, usePutApiRequest, useDeleteApiRequest } from '../api/ApiFunction';
import { ENDPOINTS } from '../api/endpoints';
import '../assets/scss/pages/dashboard.scss';
import PageHeroHeader from '../components/common/PageHeroHeader';
import DeleteConfirmModal from '../components/common/masterCommon/DeleteConfirmModal';
import useAuthStore from '../store/Auth.Store';

const SORT_OPTIONS = [
    { label: 'Sort: Newest First', value: 'NEWEST' },
    { label: 'Sort: Oldest First', value: 'OLDEST' },
    { label: 'Sort: User (A to Z)', value: 'USER_ASC' },
    { label: 'Sort: User (Z to A)', value: 'USER_DESC' },
    { label: 'Sort: Due Date (Earliest)', value: 'DUE_ASC' },
    { label: 'Sort: Due Date (Latest)', value: 'DUE_DESC' },
    { label: 'Sort: Priority (High to Low)', value: 'PRIORITY_HIGH' },
    { label: 'Sort: Priority (Low to High)', value: 'PRIORITY_LOW' },
    { label: 'Sort: Title (A to Z)', value: 'TITLE_ASC' },
    { label: 'Sort: Title (Z to A)', value: 'TITLE_DESC' },
];

export default function TaskManager() {
    const navigate = useNavigate();
    const user = useAuthStore((state) => state.user);
    const isSuperAdmin = user?.roll === 1 || Number(user?.roll) === 1;

    // Temporarily stopped /dashboard/quick-notes API call
    // const { data: apiResponse, isLoading, isFetching, refetch, dataUpdatedAt } = useFetchApi(
    //     'quickNotes',
    //     ENDPOINTS.quickNotes.list,
    //     {},
    //     'GET',
    //     {
    //         enabled: false,
    //         staleTime: 0,
    //         gcTime: 0,
    //         refetchOnMount: false,
    //         placeholderData: undefined,
    //     }
    // );
    const apiResponse = null;
    const isLoading = false;
    const isFetching = false;
    const refetch = async () => ({ data: { Data: [] } });
    const dataUpdatedAt = 0;
    const { data: usersRes } = useFetchApi('usersList', ENDPOINTS.admin.users, {}, 'GET', { enabled: isSuperAdmin });

    const createMutation = usePostApiRequest(ENDPOINTS.quickNotes.create, 'quickNotes');
    const updateMutation = usePutApiRequest(ENDPOINTS.quickNotes.update, 'quickNotes', { showToast: false });
    const deleteMutation = useDeleteApiRequest(ENDPOINTS.quickNotes.delete, 'quickNotes');

    // Local list so UI updates immediately after create/update/delete
    const [tasks, setTasks] = useState([]);

    useEffect(() => {
        setTasks(Array.isArray(apiResponse?.Data) ? apiResponse.Data : []);
    }, [apiResponse, dataUpdatedAt]);

    const refreshTasks = async () => {
        const result = await refetch();
        if (Array.isArray(result?.data?.Data)) {
            setTasks(result.data.Data);
        }
    };

    const userOptions = useMemo(() => {
        if (!Array.isArray(usersRes?.Data)) return [];
        return usersRes.Data.map(u => ({
            label: `${u.fname || ''} ${u.lname || ''}`.trim() || u.username || `User ${u.id}`,
            value: u.id
        }));
    }, [usersRes]);

    const allUserOptions = useMemo(() => {
        if (Array.isArray(userOptions) && userOptions.length > 0) {
            return userOptions;
        }
        const map = new Map();
        tasks.forEach(t => {
            const uid = t.assigned_to || t.user_id;
            const uname = t.assigned_to_name?.trim();
            if (uid && uname && !map.has(uid)) {
                map.set(uid, { label: uname, value: uid });
            }
        });
        return Array.from(map.values());
    }, [userOptions, tasks]);

    // Local states
    const [searchText, setSearchText] = useState('');
    const [statusFilter, setStatusFilter] = useState('ALL'); // ALL, PENDING, COMPLETED
    const [priorityFilter, setPriorityFilter] = useState('ALL'); // ALL, High, Medium, Low
    const [dateFilter, setDateFilter] = useState('ALL'); // ALL, TODAY, OVERDUE, UPCOMING
    const [userFilter, setUserFilter] = useState('ALL'); // ALL, or userId
    const [viewMode, setViewMode] = useState('BOARD'); // TABLE, BOARD
    const [sortBy, setSortBy] = useState('NEWEST');

    // Modal states
    const [isAddModalOpen, setIsAddModalOpen] = useState(false);
    const [editingTask, setEditingTask] = useState(null);
    const [isEditEnabled, setIsEditEnabled] = useState(false);
    const [deleteModal, setDeleteModal] = useState({ open: false, record: null, bulk: false });
    const [form] = Form.useForm();
    const [selectedRowKeys, setSelectedRowKeys] = useState([]);

    // Dynamic content height calculation for internal scroll
    const [containerHeight, setContainerHeight] = useState(450);
    const contentContainerRef = useRef(null);

    useLayoutEffect(() => {
        const updateHeight = () => {
            if (contentContainerRef.current) {
                const rect = contentContainerRef.current.getBoundingClientRect();
                if (rect.height > 100) {
                    setContainerHeight(rect.height);
                }
            }
        };
        updateHeight();
        window.addEventListener('resize', updateHeight);
        let ro;
        if (typeof ResizeObserver !== 'undefined' && contentContainerRef.current) {
            ro = new ResizeObserver(updateHeight);
            ro.observe(contentContainerRef.current);
        }
        return () => {
            window.removeEventListener('resize', updateHeight);
            ro?.disconnect();
        };
    }, []);

    // Stats calculations
    const stats = useMemo(() => {
        const total = tasks.length;
        const completed = tasks.filter(t => t.completed).length;
        const pending = total - completed;
        const todayStr = dayjs().format('YYYY-MM-DD');
        const overdue = tasks.filter(t => !t.completed && t.target_date && t.target_date < todayStr).length;
        const highPriority = tasks.filter(t => !t.completed && t.priority === 'High').length;
        const completionRate = total > 0 ? Math.round((completed / total) * 100) : 0;

        return { total, completed, pending, overdue, highPriority, completionRate };
    }, [tasks]);

    // Filtered tasks
    const filteredTasks = useMemo(() => {
        const todayStr = dayjs().format('YYYY-MM-DD');
        const list = tasks.filter(task => {
            // Search text
            if (searchText.trim() && !task.text.toLowerCase().includes(searchText.toLowerCase().trim())) {
                return false;
            }
            // User filter
            if (userFilter !== 'ALL') {
                const taskAssignedId = Number(task.assigned_to || task.user_id || 0);
                if (taskAssignedId !== Number(userFilter)) return false;
            }
            // Status
            if (statusFilter === 'PENDING' && task.completed) return false;
            if (statusFilter === 'COMPLETED' && !task.completed) return false;

            // Priority
            if (priorityFilter !== 'ALL' && task.priority !== priorityFilter) return false;

            // Date
            if (dateFilter === 'TODAY' && task.target_date !== todayStr) return false;
            if (dateFilter === 'OVERDUE' && (task.completed || !task.target_date || task.target_date >= todayStr)) return false;
            if (dateFilter === 'UPCOMING' && (!task.target_date || task.target_date <= todayStr)) return false;

            return true;
        });

        const priorityRank = { high: 3, medium: 2, low: 1 };

        return [...list].sort((a, b) => {
            switch (sortBy) {
                case 'NEWEST':
                    return Number(b.id || 0) - Number(a.id || 0);
                case 'OLDEST':
                    return Number(a.id || 0) - Number(b.id || 0);
                case 'USER_ASC': {
                    const uA = (a.assigned_to_name || '').trim();
                    const uB = (b.assigned_to_name || '').trim();
                    return uA.localeCompare(uB);
                }
                case 'USER_DESC': {
                    const uA = (a.assigned_to_name || '').trim();
                    const uB = (b.assigned_to_name || '').trim();
                    return uB.localeCompare(uA);
                }
                case 'DUE_ASC': {
                    if (!a.target_date) return 1;
                    if (!b.target_date) return -1;
                    return a.target_date.localeCompare(b.target_date);
                }
                case 'DUE_DESC': {
                    if (!a.target_date) return 1;
                    if (!b.target_date) return -1;
                    return b.target_date.localeCompare(a.target_date);
                }
                case 'PRIORITY_HIGH': {
                    const pA = priorityRank[a.priority?.toLowerCase()] || 0;
                    const pB = priorityRank[b.priority?.toLowerCase()] || 0;
                    return pB - pA;
                }
                case 'PRIORITY_LOW': {
                    const pA = priorityRank[a.priority?.toLowerCase()] || 0;
                    const pB = priorityRank[b.priority?.toLowerCase()] || 0;
                    return pA - pB;
                }
                case 'TITLE_ASC':
                    return (a.text || '').localeCompare(b.text || '');
                case 'TITLE_DESC':
                    return (b.text || '').localeCompare(a.text || '');
                default:
                    return 0;
            }
        });
    }, [tasks, searchText, userFilter, statusFilter, priorityFilter, dateFilter, sortBy]);

    // Form submission (Add / Edit)
    const handleFormSubmit = (values) => {
        const payload = {
            text: values.text.trim(),
            target_date: values.target_date ? values.target_date.format('YYYY-MM-DD') : dayjs().format('YYYY-MM-DD'),
            priority: values.priority || 'Medium',
            assigned_to: values.assigned_to || null,
        };

        if (editingTask) {
            const taskId = editingTask.id;
            // Instant UI update (before API returns)
            setTasks((prev) =>
                prev.map((task) =>
                    Number(task.id) === Number(taskId)
                        ? {
                            ...task,
                            ...payload,
                            assigned_to_name:
                                userOptions.find((u) => Number(u.value) === Number(payload.assigned_to))?.label
                                || task.assigned_to_name,
                        }
                        : task
                )
            );
            setEditingTask(null);
            form.resetFields();
            toastSuccess("Task updated successfully");

            updateMutation.mutate(
                { id: taskId, payload },
                {
                    onSuccess: (data) => {
                        if (data?.Data) {
                            setTasks((prev) =>
                                prev.map((task) =>
                                    Number(task.id) === Number(data.Data.id) ? { ...task, ...data.Data } : task
                                )
                            );
                        }
                        refreshTasks();
                    },
                    onError: () => {
                        refreshTasks();
                    },
                }
            );
        } else {
            createMutation.mutate(payload, {
                onSuccess: (data) => {
                    if (data?.Data) {
                        setTasks((prev) => [data.Data, ...prev]);
                    }
                    setIsAddModalOpen(false);
                    form.resetFields();
                    refreshTasks();
                }
            });
        }
    };

    const handleOpenEdit = (task) => {
        setEditingTask(task);
        form.setFieldsValue({
            text: task.text,
            target_date: task.target_date ? dayjs(task.target_date) : dayjs(),
            priority: task.priority || 'Medium',
            assigned_to: task.assigned_to || task.user_id,
        });
    };

    const handleToggleComplete = (task) => {
        const nextCompleted = !task.completed;
        setTasks((prev) =>
            prev.map((item) =>
                Number(item.id) === Number(task.id)
                    ? { ...item, completed: nextCompleted ? 1 : 0 }
                    : item
            )
        );
        toastSuccess(nextCompleted ? "Task marked as completed" : "Task marked as pending");
        updateMutation.mutate(
            {
                id: task.id,
                payload: { completed: nextCompleted }
            },
            {
                onSuccess: (data) => {
                    if (data?.Data) {
                        setTasks((prev) =>
                            prev.map((item) =>
                                Number(item.id) === Number(data.Data.id) ? { ...item, ...data.Data } : item
                            )
                        );
                    }
                    refreshTasks();
                },
                onError: () => refreshTasks(),
            }
        );
    };

    const openDeleteTask = (task) => {
        setDeleteModal({ open: true, record: task, bulk: false });
    };

    const openBulkDelete = () => {
        if (!selectedRowKeys.length) return;
        setDeleteModal({ open: true, record: null, bulk: true });
    };

    const closeDeleteModal = () => {
        setDeleteModal({ open: false, record: null, bulk: false });
    };

    const handleConfirmDelete = () => {
        if (deleteModal.bulk) {
            if (!selectedRowKeys.length) {
                closeDeleteModal();
                return;
            }
            const ids = [...selectedRowKeys];
            setTasks((prev) => prev.filter((task) => !ids.map(Number).includes(Number(task.id))));
            setSelectedRowKeys([]);
            closeDeleteModal();
            ids.forEach((id) => {
                deleteMutation.mutate(id, { onSuccess: () => refreshTasks() });
            });
            return;
        }

        const id = deleteModal.record?.id;
        if (!id) {
            closeDeleteModal();
            return;
        }
        setTasks((prev) => prev.filter((task) => Number(task.id) !== Number(id)));
        closeDeleteModal();
        deleteMutation.mutate(id, {
            onSuccess: () => refreshTasks(),
            onError: () => refreshTasks(),
        });
    };

    // Bulk actions
    const handleBulkMarkDone = () => {
        if (!selectedRowKeys.length) return;
        const ids = selectedRowKeys.map(Number);
        setTasks((prev) =>
            prev.map((task) =>
                ids.includes(Number(task.id)) ? { ...task, completed: 1 } : task
            )
        );
        selectedRowKeys.forEach(id => {
            updateMutation.mutate(
                { id, payload: { completed: true } },
                { onSuccess: () => refreshTasks() }
            );
        });
        setSelectedRowKeys([]);
    };

    const renderPriorityTag = (p) => {
        switch (p?.toLowerCase()) {
            case 'high':
                return <Tag color="red" style={{ fontWeight: 600, margin: 0 }}>High</Tag>;
            case 'medium':
                return <Tag color="gold" style={{ fontWeight: 600, margin: 0 }}>Medium</Tag>;
            case 'low':
            default:
                return <Tag color="green" style={{ fontWeight: 600, margin: 0 }}>Low</Tag>;
        }
    };

    const renderTargetDateTag = (tDate, completed) => {
        const todayStr = dayjs().format('YYYY-MM-DD');
        if (!tDate) return null;

        if (completed) {
            return <span style={{ color: '#64748b', fontSize: '0.8rem' }}>{formatDateDisplay(tDate)}</span>;
        }

        if (tDate < todayStr) {
            return (
                <Tag color="volcano" style={{ fontWeight: 600, margin: 0 }}>
                    Overdue ({formatDateDisplay(tDate)})
                </Tag>
            );
        }

        if (tDate === todayStr) {
            return (
                <Tag color="cyan" style={{ fontWeight: 600, margin: 0 }}>
                    Today
                </Tag>
            );
        }

        return <span style={{ color: '#0f172a', fontWeight: 500, fontSize: '0.8rem' }}>{formatDateDisplay(tDate)}</span>;
    };

    // Table columns
    const columns = [
        {
            title: 'Status',
            dataIndex: 'completed',
            key: 'completed',
            width: 110,
            align: 'center',
            render: (completed, record) => (
                <Tag
                    color={completed ? 'success' : 'warning'}
                    style={{
                        cursor: 'pointer',
                        borderRadius: 6,
                        fontWeight: 600,
                        padding: '2px 8px',
                        userSelect: 'none'
                    }}
                    onClick={() => handleToggleComplete(record)}
                >
                    {completed ? 'Completed' : 'Pending'}
                </Tag>
            ),
        },
        {
            title: 'Task Description',
            dataIndex: 'text',
            key: 'text',
            render: (text, record) => (
                <span className={record.completed ? 'text-strikethrough' : ''} style={{ fontWeight: 500, color: record.completed ? '#94a3b8' : '#0f172a' }}>
                    {text}
                </span>
            ),
        },
        ...(isSuperAdmin ? [
            {
                title: 'Assigned To',
                dataIndex: 'assigned_to_name',
                key: 'assigned_to_name',
                width: 140,
                align: 'center',
                render: (name, record) => (
                    <Tag color="purple" style={{ fontWeight: 500, margin: 0 }}>
                        {name?.trim() || record.assigned_to_name || 'Self'}
                    </Tag>
                ),
            }
        ] : []),
        {
            title: 'Target Date',
            dataIndex: 'target_date',
            key: 'target_date',
            width: 140,
            align: 'center',
            render: (tDate, record) => renderTargetDateTag(tDate, record.completed),
        },
        {
            title: 'Priority',
            dataIndex: 'priority',
            key: 'priority',
            width: 110,
            align: 'center',
            render: (priority) => renderPriorityTag(priority),
        },
        {
            title: 'Assign Time & Date',
            key: 'assigned_at',
            width: 160,
            align: 'center',
            render: (_, record) => {
                const timeStr = record.assigned_at || record.created_at;
                return (
                    <span style={{ color: '#475569', fontSize: '0.78rem', whiteSpace: 'nowrap' }}>
                        {timeStr ? dayjs(timeStr).format('DD-MM-YYYY, hh:mm A') : '-'}
                    </span>
                );
            },
        },
        {
            title: 'Done Info',
            key: 'completed_info',
            width: 190,
            align: 'left',
            render: (_, record) => {
                if (!record.completed) {
                    return <span style={{ color: '#94a3b8', fontSize: '0.78rem' }}>-</span>;
                }
                const doneBy = record.completed_by_name?.trim() || record.assigned_to_name?.trim() || 'User';
                const doneTime = record.completed_at ? dayjs(record.completed_at).format('DD-MM-YYYY, hh:mm A') : null;
                return (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                        <Tag color="green" style={{ fontWeight: 600, margin: 0, width: 'fit-content', fontSize: '0.74rem' }}>
                            Done by: {doneBy}
                        </Tag>
                        {doneTime && (
                            <span style={{ color: '#059669', fontSize: '0.74rem', fontWeight: 500 }}>
                                {doneTime}
                            </span>
                        )}
                    </div>
                );
            },
        },
        ...(isSuperAdmin ? [
            {
                title: 'Actions',
                key: 'actions',
                width: 100,
                align: 'center',
                render: (_, record) => (
                    <Space size="small">
                        <Button
                            type="text"
                            size="small"
                            icon={<Edit2 size={15} style={{ color: '#0284c7' }} />}
                            onClick={() => handleOpenEdit(record)}
                        />
                        <Button
                            type="text"
                            size="small"
                            icon={<Trash2 size={15} style={{ color: '#ef4444' }} />}
                            onClick={() => openDeleteTask(record)}
                        />
                    </Space>
                ),
            }
        ] : []),
    ];

    // Board columns grouping
    const boardColumns = useMemo(() => {
        const todayStr = dayjs().format('YYYY-MM-DD');
        return {
            overdue: filteredTasks.filter(t => !t.completed && t.target_date && t.target_date < todayStr),
            today: filteredTasks.filter(t => !t.completed && t.target_date === todayStr),
            upcoming: filteredTasks.filter(t => !t.completed && (!t.target_date || t.target_date > todayStr)),
            completed: filteredTasks.filter(t => t.completed),
        };
    }, [filteredTasks]);

    // Drag and Drop states for Board View
    const [draggedTaskId, setDraggedTaskId] = useState(null);
    const [dragOverColKey, setDragOverColKey] = useState(null);

    // Global reset on dragend or drop to guarantee draggedTaskId/dragOverColKey are never stuck
    useEffect(() => {
        const handleGlobalDragReset = () => {
            setDraggedTaskId(null);
            setDragOverColKey(null);
        };
        window.addEventListener('dragend', handleGlobalDragReset);
        window.addEventListener('drop', handleGlobalDragReset);
        return () => {
            window.removeEventListener('dragend', handleGlobalDragReset);
            window.removeEventListener('drop', handleGlobalDragReset);
        };
    }, []);

    const getTaskColumnKey = (task) => {
        const todayStr = dayjs().format('YYYY-MM-DD');
        if (task.completed) return 'completed';
        if (task.target_date && task.target_date < todayStr) return 'overdue';
        if (task.target_date === todayStr) return 'today';
        return 'upcoming';
    };

    const handleDragStart = (e, task) => {
        setDraggedTaskId(task.id);
        e.dataTransfer.setData('text/plain', String(task.id));
        e.dataTransfer.effectAllowed = 'move';
    };

    const handleDragEnd = () => {
        setDraggedTaskId(null);
        setDragOverColKey(null);
    };

    const handleDragOver = (e, targetColKey) => {
        if (targetColKey === 'overdue') return;
        e.preventDefault();
        e.dataTransfer.dropEffect = 'move';
        if (dragOverColKey !== targetColKey) {
            setDragOverColKey(targetColKey);
        }
    };

    const handleDragLeave = (e, targetColKey) => {
        if (e.currentTarget.contains(e.relatedTarget)) return;
        if (dragOverColKey === targetColKey) {
            setDragOverColKey(null);
        }
    };

    const handleDrop = (e, targetColKey) => {
        e.preventDefault();
        setDragOverColKey(null);
        setDraggedTaskId(null);

        if (targetColKey === 'overdue') {
            toastInfo("Tasks automatically become overdue based on target date");
            return;
        }

        const rawId = draggedTaskId || e.dataTransfer.getData('text/plain');
        const taskId = Number(rawId);
        if (!taskId) return;

        const task = tasks.find(t => Number(t.id) === taskId);
        if (!task) return;

        const sourceColKey = getTaskColumnKey(task);

        // Same column drop -> do nothing (no API call)
        if (sourceColKey === targetColKey) {
            return;
        }

        const todayStr = dayjs().format('YYYY-MM-DD');
        let newCompleted = task.completed ? 1 : 0;
        let newTargetDate = task.target_date;
        let dateChanged = false;

        if (targetColKey === 'completed') {
            newCompleted = 1;
        } else if (targetColKey === 'today') {
            newCompleted = 0;
            if (task.target_date !== todayStr) {
                newTargetDate = todayStr;
                dateChanged = true;
            }
        } else if (targetColKey === 'upcoming') {
            newCompleted = 0;
            if (!task.target_date || task.target_date <= todayStr) {
                newTargetDate = dayjs().add(1, 'day').format('YYYY-MM-DD');
                dateChanged = true;
            }
        }

        // Permission check: Non-superadmin cannot change due date
        if (dateChanged && !isSuperAdmin) {
            toastWarning("Only admin can change due date");
            return;
        }

        const payload = {
            completed: Boolean(newCompleted),
        };

        if (isSuperAdmin && dateChanged) {
            payload.target_date = newTargetDate;
        }

        // Optimistic UI update
        const previousTasks = [...tasks];
        setTasks(prev =>
            prev.map(t =>
                Number(t.id) === taskId
                    ? { ...t, completed: newCompleted, target_date: newTargetDate }
                    : t
            )
        );

        if (targetColKey === 'completed') {
            toastSuccess("Task marked as completed");
        } else if (dateChanged) {
            toastSuccess(`Due date changed to ${formatDateDisplay(newTargetDate)}`);
        } else {
            toastSuccess("Task status updated");
        }

        updateMutation.mutate(
            { id: taskId, payload },
            {
                onSuccess: (data) => {
                    if (data?.Data) {
                        setTasks(prev =>
                            prev.map(t =>
                                Number(t.id) === Number(data.Data.id) ? { ...t, ...data.Data } : t
                            )
                        );
                    }
                    refreshTasks();
                },
                onError: (error) => {
                    // Rollback on error
                    setTasks(previousTasks);
                    toastError(error?.message || "Failed to update task");
                    refreshTasks();
                }
            }
        );
    };

    return (
        <div className="task-manager-page page-shell" style={{ height: '100%', display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0, overflow: 'hidden' }}>
            <div className="task-manager-top-section">
                <PageHeroHeader
                    breadcrumb="Task Manager"
                    title="Task & Note Manager"
                    icon={<NotebookPen size={22} />}
                    actions={(
                        <Space size="small" wrap>
                            {isSuperAdmin && allUserOptions.length > 0 && (
                                <Select
                                    value={userFilter}
                                    onChange={setUserFilter}
                                    style={{ width: 170 }}
                                    showSearch
                                    optionFilterProp="label"
                                    placeholder="Filter by User"
                                    options={[
                                        { label: 'All Users', value: 'ALL' },
                                        ...allUserOptions,
                                    ]}
                                />
                            )}
                            <Select
                                value={sortBy}
                                onChange={setSortBy}
                                style={{ width: 190 }}
                                options={isSuperAdmin ? SORT_OPTIONS : SORT_OPTIONS.filter((o) => !o.value.startsWith('USER_'))}
                                placeholder="Sort Tasks"
                            />
                            <Button
                                icon={<ReloadOutlined />}
                                onClick={() => refreshTasks()}
                                loading={isLoading || isFetching}
                                style={{ borderRadius: 8 }}
                            >
                                Refresh
                            </Button>
                            <Button
                                icon={<ArrowLeft size={16} />}
                                onClick={() => navigate(-1)}
                                style={{ borderRadius: 8 }}
                            >
                                Back
                            </Button>
                            {isSuperAdmin && (
                                <Button
                                    type="primary"
                                    icon={<Plus size={16} />}
                                    onClick={() => {
                                        form.resetFields();
                                        setEditingTask(null);
                                        setIsAddModalOpen(true);
                                    }}
                                    style={{
                                        // background: 'linear-gradient(135deg, #059669 0%, #047857 100%)',
                                        borderColor: '#059669',
                                        borderRadius: 10,
                                        fontWeight: 600,
                                        height: 38,
                                        boxShadow: '0 4px 12px rgba(5, 150, 105, 0.25)'
                                    }}
                                >
                                    Create New Task
                                </Button>
                            )}
                        </Space>
                    )}
                />

                {/* KPI Cards Header */}
                <Row gutter={[16, 16]} style={{ padding: '10px 0px' }}>
                    <Col xs={12} sm={6} lg={4}>
                        <Card bordered={false} style={{ borderRadius: 14, background: '#ffffff', boxShadow: '0 4px 14px rgba(15, 23, 42, 0.05)' }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                                <div style={{ width: 40, height: 40, borderRadius: 10, background: '#eff6ff', color: '#2563eb', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                                    <CheckSquare size={20} />
                                </div>
                                <div>
                                    <div style={{ fontSize: '0.72rem', color: '#64748b', fontWeight: 600, textTransform: 'uppercase' }}>Total Tasks</div>
                                    <div style={{ fontSize: '1.25rem', fontWeight: 800, color: '#0f172a' }}>{stats.total}</div>
                                </div>
                            </div>
                        </Card>
                    </Col>
                    <Col xs={12} sm={6} lg={4}>
                        <Card bordered={false} style={{ borderRadius: 14, background: '#ffffff', boxShadow: '0 4px 14px rgba(15, 23, 42, 0.05)' }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                                <div style={{ width: 40, height: 40, borderRadius: 10, background: '#fffbeb', color: '#d97706', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                                    <Clock size={20} />
                                </div>
                                <div>
                                    <div style={{ fontSize: '0.72rem', color: '#64748b', fontWeight: 600, textTransform: 'uppercase' }}>Pending</div>
                                    <div style={{ fontSize: '1.25rem', fontWeight: 800, color: '#d97706' }}>{stats.pending}</div>
                                </div>
                            </div>
                        </Card>
                    </Col>
                    <Col xs={12} sm={6} lg={4}>
                        <Card bordered={false} style={{ borderRadius: 14, background: '#ffffff', boxShadow: '0 4px 14px rgba(15, 23, 42, 0.05)' }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                                <div style={{ width: 40, height: 40, borderRadius: 10, background: '#ecfdf5', color: '#059669', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                                    <CheckCircle2 size={20} />
                                </div>
                                <div>
                                    <div style={{ fontSize: '0.72rem', color: '#64748b', fontWeight: 600, textTransform: 'uppercase' }}>Completed</div>
                                    <div style={{ fontSize: '1.25rem', fontWeight: 800, color: '#059669' }}>{stats.completed}</div>
                                </div>
                            </div>
                        </Card>
                    </Col>
                    <Col xs={12} sm={6} lg={4}>
                        <Card bordered={false} style={{ borderRadius: 14, background: '#ffffff', boxShadow: '0 4px 14px rgba(15, 23, 42, 0.05)' }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                                <div style={{ width: 40, height: 40, borderRadius: 10, background: '#fef2f2', color: '#dc2626', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                                    <AlertCircle size={20} />
                                </div>
                                <div>
                                    <div style={{ fontSize: '0.72rem', color: '#64748b', fontWeight: 600, textTransform: 'uppercase' }}>Overdue</div>
                                    <div style={{ fontSize: '1.25rem', fontWeight: 800, color: '#dc2626' }}>{stats.overdue}</div>
                                </div>
                            </div>
                        </Card>
                    </Col>
                    <Col xs={24} sm={12} lg={8}>
                        <Card bordered={false} style={{ borderRadius: 14, background: '#ffffff', boxShadow: '0 4px 14px rgba(15, 23, 42, 0.05)' }}>
                            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                                <div>
                                    <div style={{ fontSize: '0.72rem', color: '#64748b', fontWeight: 600, textTransform: 'uppercase' }}>Completion Progress</div>
                                    <div style={{ fontSize: '1.1rem', fontWeight: 700, color: '#0f172a' }}>{stats.completed} of {stats.total} Tasks Done</div>
                                </div>
                                <Progress type="circle" percent={stats.completionRate} width={42} strokeColor="#059669" />
                            </div>
                        </Card>
                    </Col>
                </Row>

                {/* Toolbar Filter Section */}
                <Card bordered={false} style={{ borderRadius: 16, marginBottom: 12, boxShadow: '0 4px 16px rgba(15, 23, 42, 0.06)' }}>
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 14 }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap', flex: 1 }}>
                            <Input
                                placeholder="Search tasks..."
                                prefix={<Search size={16} style={{ color: '#94a3b8' }} />}
                                value={searchText}
                                onChange={(e) => setSearchText(e.target.value)}
                                allowClear
                                style={{ width: 240, borderRadius: 4 }}
                            />
                            <Select
                                value={statusFilter}
                                onChange={setStatusFilter}
                                style={{ width: 140 }}
                                options={[
                                    { label: 'All Status', value: 'ALL' },
                                    { label: 'Pending Only', value: 'PENDING' },
                                    { label: 'Completed', value: 'COMPLETED' },
                                ]}
                            />
                            <Select
                                value={priorityFilter}
                                onChange={setPriorityFilter}
                                style={{ width: 140 }}
                                options={[
                                    { label: 'All Priorities', value: 'ALL' },
                                    { label: 'High Priority', value: 'High' },
                                    { label: 'Medium Priority', value: 'Medium' },
                                    { label: 'Low Priority', value: 'Low' },
                                ]}
                            />
                            <Select
                                value={dateFilter}
                                onChange={setDateFilter}
                                style={{ width: 140 }}
                                options={[
                                    { label: 'All Dates', value: 'ALL' },
                                    { label: 'Due Today', value: 'TODAY' },
                                    { label: 'Overdue', value: 'OVERDUE' },
                                    { label: 'Upcoming', value: 'UPCOMING' },
                                ]}
                            />
                            {isSuperAdmin && allUserOptions.length > 0 && (
                                <Select
                                    value={userFilter}
                                    onChange={setUserFilter}
                                    style={{ width: 150 }}
                                    showSearch
                                    optionFilterProp="label"
                                    placeholder="All Users"
                                    options={[
                                        { label: 'All Users', value: 'ALL' },
                                        ...allUserOptions,
                                    ]}
                                />
                            )}
                        </div>

                        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                            {selectedRowKeys.length > 0 && (
                                <Space>
                                    <Button size="small" type="primary" onClick={handleBulkMarkDone}>
                                        Mark ({selectedRowKeys.length}) Done
                                    </Button>
                                    {isSuperAdmin && (
                                        <Button size="small" danger onClick={openBulkDelete}>
                                            Delete ({selectedRowKeys.length})
                                        </Button>
                                    )}
                                </Space>
                            )}
                            <Segmented
                                value={viewMode}
                                onChange={setViewMode}
                                options={[
                                    { label: 'Table View', value: 'TABLE', icon: <List size={14} /> },
                                    { label: 'Board View', value: 'BOARD', icon: <Kanban size={14} /> },
                                ]}
                            />
                        </div>
                    </div>
                </Card>
            </div>

            {/* Content Area (Table or Board) with Internal Scroll */}
            <div ref={contentContainerRef} className="task-manager-content-area" style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
                {viewMode === 'TABLE' ? (
                    <Card
                        bordered={false}
                        className="task-manager-table-card"
                        style={{
                            flex: 1,
                            minHeight: 0,
                            display: 'flex',
                            flexDirection: 'column',
                            borderRadius: 16,
                            boxShadow: '0 4px 16px rgba(15, 23, 42, 0.06)',
                            overflow: 'hidden'
                        }}
                    >
                        <Table
                            rowKey="id"
                            columns={columns}
                            dataSource={filteredTasks}
                            loading={isLoading || isFetching}
                            rowSelection={{
                                selectedRowKeys,
                                onChange: setSelectedRowKeys,
                            }}
                            scroll={{ y: Math.max(180, containerHeight - 110), x: 'max-content' }}
                            pagination={{ pageSize: 15, showSizeChanger: true, style: { marginBottom: 0, marginTop: 8 } }}
                        />
                    </Card>
                ) : (
                    <Spin
                        spinning={isLoading || isFetching}
                        wrapperClassName="task-board-spin-wrapper"
                        style={{ flex: 1, minHeight: 0, height: '100%', display: 'flex', flexDirection: 'column' }}
                    >
                        <Row
                            gutter={[16, 16]}
                            className="task-board-row"
                            style={{ flex: 1, height: '100%', minHeight: 0, overflowX: 'auto', flexWrap: 'nowrap' }}
                        >
                            {[
                                { key: 'overdue', title: 'Overdue', color: '#dc2626', bg: '#fef2f2', items: boardColumns.overdue, isDropTarget: false },
                                { key: 'today', title: 'Due Today', color: '#0284c7', bg: '#f0f9ff', items: boardColumns.today, isDropTarget: true },
                                { key: 'upcoming', title: 'Upcoming', color: '#d97706', bg: '#fffbeb', items: boardColumns.upcoming, isDropTarget: true },
                                { key: 'completed', title: 'Completed', color: '#059669', bg: '#ecfdf5', items: boardColumns.completed, isDropTarget: true },
                            ].map((col) => {
                                const isOver = col.isDropTarget && dragOverColKey === col.key;
                                return (
                                    <Col
                                        xs={24}
                                        sm={12}
                                        lg={6}
                                        key={col.key}
                                        className="task-board-col"
                                        style={{ height: '100%', display: 'flex', flexDirection: 'column', minWidth: 260 }}
                                    >
                                        <Card
                                            bordered={false}
                                            className="task-board-card"
                                            onDragOver={(e) => col.isDropTarget && handleDragOver(e, col.key)}
                                            onDragLeave={(e) => col.isDropTarget && handleDragLeave(e, col.key)}
                                            onDrop={(e) => col.isDropTarget && handleDrop(e, col.key)}
                                            title={
                                                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                                                    <span style={{ color: col.color, fontWeight: 700, fontSize: '0.9rem' }}>{col.title}</span>
                                                    <Tag color={col.color} style={{ fontWeight: 700 }}>{col.items.length}</Tag>
                                                </div>
                                            }
                                            style={{
                                                height: '100%',
                                                display: 'flex',
                                                flexDirection: 'column',
                                                flex: 1,
                                                minHeight: 0,
                                                borderRadius: 16,
                                                background: col.bg,
                                                border: isOver ? `2px dashed ${col.color}` : '2px solid transparent',
                                                boxShadow: isOver ? `0 8px 24px ${col.color}25` : '0 4px 14px rgba(15, 23, 42, 0.04)',
                                                transition: 'border 0.2s ease, background 0.2s ease, box-shadow 0.2s ease',
                                                overflow: 'hidden'
                                            }}
                                            bodyStyle={{
                                                flex: 1,
                                                minHeight: 0,
                                                height: '100%',
                                                overflowY: 'auto',
                                                padding: '12px',
                                                display: 'flex',
                                                flexDirection: 'column'
                                            }}
                                        >
                                            <div style={{ display: 'flex', flexDirection: 'column', gap: 10, flex: 1, minHeight: 0, justifyContent: col.items.length > 0 ? 'flex-start' : 'center' }}>
                                                {col.items.length > 0 ? (
                                                    col.items.map(task => {
                                                        const isDragging = draggedTaskId === task.id;
                                                        return (
                                                            <Card
                                                                key={task.id}
                                                                bordered={false}
                                                                size="small"
                                                                draggable={true}
                                                                onDragStart={(e) => handleDragStart(e, task)}
                                                                onDragEnd={handleDragEnd}
                                                                style={{
                                                                    borderRadius: 10,
                                                                    background: '#ffffff',
                                                                    boxShadow: isDragging ? '0 8px 20px rgba(15, 23, 42, 0.15)' : '0 2px 6px rgba(15, 23, 42, 0.04)',
                                                                    cursor: isDragging ? 'grabbing' : 'grab',
                                                                    opacity: isDragging ? 0.45 : 1,
                                                                    transform: isDragging ? 'scale(0.98)' : 'none',
                                                                    transition: 'all 0.15s ease',
                                                                    userSelect: 'none',
                                                                }}
                                                            >
                                                                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                                                                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                                                                        <Space size={4}>
                                                                            <GripVertical size={14} style={{ color: '#94a3b8', cursor: 'grab', flexShrink: 0 }} />
                                                                            {renderPriorityTag(task.priority)}
                                                                            {isSuperAdmin && task.assigned_to_name && (
                                                                                <Tag color="purple" style={{ fontWeight: 500, margin: 0, fontSize: '0.72rem' }}>
                                                                                    Assign To : {task.assigned_to_name}
                                                                                </Tag>
                                                                            )}
                                                                        </Space>
                                                                        <Checkbox
                                                                            checked={!!task.completed}
                                                                            onChange={() => handleToggleComplete(task)}
                                                                        />
                                                                    </div>
                                                                    <div style={{ fontWeight: 600, fontSize: '0.86rem', color: task.completed ? '#94a3b8' : '#0f172a', textDecoration: task.completed ? 'line-through' : 'none' }}>
                                                                        {task.text}
                                                                    </div>
                                                                    <div style={{ fontSize: '0.72rem', color: '#64748b', display: 'flex', alignItems: 'center', gap: 4 }}>
                                                                        <Clock size={12} />
                                                                        <span>Assign: {(task.assigned_at || task.created_at) ? dayjs(task.assigned_at || task.created_at).format('DD-MM-YYYY, hh:mm A') : '-'}</span>
                                                                    </div>
                                                                    {task.completed && (
                                                                        <div style={{ background: '#ecfdf5', borderRadius: 6, padding: '4px 8px', border: '1px solid #a7f3d0' }}>
                                                                            <div style={{ color: '#047857', fontWeight: 600, fontSize: '0.72rem' }}>
                                                                                Done by: {task.completed_by_name?.trim() || task.assigned_to_name?.trim() || 'User'}
                                                                            </div>
                                                                            {task.completed_at && (
                                                                                <div style={{ color: '#059669', fontSize: '0.7rem' }}>
                                                                                    Done: {dayjs(task.completed_at).format('DD-MM-YYYY, hh:mm A')}
                                                                                </div>
                                                                            )}
                                                                        </div>
                                                                    )}
                                                                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', paddingTop: 4, borderTop: '1px solid #f1f5f9' }}>
                                                                        {renderTargetDateTag(task.target_date, task.completed)}
                                                                        {isSuperAdmin && (
                                                                            <Space size={4}>
                                                                                <Button type="text" size="small" icon={<Edit2 size={13} />} onClick={() => handleOpenEdit(task)} />
                                                                                <Button type="text" size="small" icon={<Trash2 size={13} style={{ color: '#ef4444' }} />} onClick={() => openDeleteTask(task)} />
                                                                            </Space>
                                                                        )}
                                                                    </div>
                                                                </div>
                                                            </Card>
                                                        );
                                                    })
                                                ) : (
                                                    <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="No tasks" style={{ margin: 0 }} />
                                                )}
                                            </div>
                                        </Card>
                                    </Col>
                                );
                            })}
                        </Row>
                    </Spin>
                )}
            </div>

            {isSuperAdmin && (
                <DeleteConfirmModal
                    open={deleteModal.open}
                    title={deleteModal.bulk ? "Delete Tasks" : "Delete Task"}
                    entityName={
                        deleteModal.bulk
                            ? `${selectedRowKeys.length} selected task(s)`
                            : (deleteModal.record?.text || "this task")
                    }
                    loading={deleteMutation.isPending}
                    onCancel={closeDeleteModal}
                    onConfirm={handleConfirmDelete}
                />
            )}

            {/* Create / Edit Modal (Super Admin only) */}
            {isSuperAdmin && (
                <Modal
                    title={(
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', width: '100%' }}>
                            <span>{editingTask ? "Edit Task" : "Create New Task"}</span>
                            {editingTask ? (
                                <EnableEditButton
                                    isEnabled={isEditEnabled}
                                    onToggle={() => setIsEditEnabled((prev) => !prev)}
                                />
                            ) : null}
                        </div>
                    )}
                    open={isAddModalOpen || !!editingTask}
                    onCancel={() => {
                        setIsEditEnabled(false);
                        setIsAddModalOpen(false);
                        setEditingTask(null);
                        form.resetFields();
                    }}
                    onOk={() => form.submit()}
                    okText={editingTask ? "Update Task" : "Create Task"}
                    centered
                    destroyOnClose
                    closable={false}
                    maskClosable={false}
                    mask={{ closable: false }}
                    className="task-modal"
                    rootClassName="task-modal-root"
                    styles={{
                        header: { paddingInlineEnd: 0, paddingRight: 0 },
                    }}
                >
                    <Form
                        form={form}
                        layout="vertical"
                        disabled={Boolean(editingTask) && !isEditEnabled}
                        onFinish={handleFormSubmit}
                        initialValues={{
                            priority: 'Medium',
                            target_date: dayjs(),
                        }}
                    >
                        <Form.Item
                            name="text"
                            label="Task Description / Note"
                            rules={[{ required: true, message: 'Please enter task text' }]}
                        >
                            <Input.TextArea rows={3} placeholder="Enter task details..." />
                        </Form.Item>

                        <Form.Item name="assigned_to" label="Assign To User">
                            <Select
                                placeholder="Select User to Assign"
                                options={userOptions}
                                allowClear
                            />
                        </Form.Item>

                        <Row gutter={16}>
                            <Col span={12}>
                                <Form.Item name="target_date" label="Target Date">
                                    <DatePicker style={{ width: '100%' }} format="DD-MM-YYYY" />
                                </Form.Item>
                            </Col>
                            <Col span={12}>
                                <Form.Item name="priority" label="Priority">
                                    <Select
                                        options={[
                                            { label: 'High', value: 'High' },
                                            { label: 'Medium', value: 'Medium' },
                                            { label: 'Low', value: 'Low' },
                                        ]}
                                    />
                                </Form.Item>
                            </Col>
                        </Row>
                    </Form>
                </Modal>
            )}
        </div>
    );
}

