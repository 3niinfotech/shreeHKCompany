import React, { useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  Alert,
  Button,
  Card,
  Checkbox,
  Col,
  Descriptions,
  Form,
  Input,
  InputNumber,
  Pagination,
  Popconfirm,
  Row,
  Select,
  Space,
  Switch,
  Table,
  Tabs,
  Tag,
  Tooltip,
  Typography,
} from "antd";
import {
  Building2,
  Eye,
  Filter,
  KeyRound,
  Pause,
  Play,
  RefreshCw,
  Repeat,
  Save,
  Search,
  Send,
  Trash2,
} from "lucide-react";
import dayjs from "dayjs";
import PageHeroHeader from "../../components/common/PageHeroHeader";
import BaseModal from "../../components/common/modals/BaseModal";
import useApiQuery from "../../api/query/useApiQuery";
import useTableBodyScrollHeight from "../../hooks/useTableBodyScrollHeight";
import {
  clearAllRapnetStock,
  fetchRapnetSyncConfig,
  fetchRapnetSyncLogDetail,
  fetchRapnetSyncLogs,
  pauseRapnetSync,
  previewRapnetSyncStock,
  runRapnetSyncNow,
  saveRapnetSyncConfig,
  startRapnetSync,
} from "../../api/services/rapnetSyncService";
import { toastApiError, toastApiSuccess, toastWarning } from "../../utils/toastNotify";
import styles from "../../assets/scss/pages/admin/rapnetSync.module.scss";

const { Text } = Typography;

const QUERY_KEY_CONFIG = ["admin", "rapnet-sync", "config"];
const QUERY_KEY_LOGS = ["admin", "rapnet-sync", "logs"];

const GROUP_TYPE_OPTIONS = [
  { label: "Single", value: "single" },
  { label: "Box", value: "box" },
  { label: "Parcel", value: "parcel" },
  { label: "Pair", value: "pair" },
  { label: "All", value: "all" },
];

const LOG_STATUS_COLORS = {
  SUCCESS: "green",
  PARTIAL: "orange",
  FAILED: "red",
  SKIPPED: "default",
};

const formatDateTime = (val) => {
  if (!val) return "-";
  const d = dayjs(val);
  return d.isValid() ? d.format("YYYY-MM-DD HH:mm:ss") : String(val);
};

const RapnetSync = () => {
  const queryClient = useQueryClient();
  const [form] = Form.useForm();
  const logsTableContainerRef = useRef(null);

  const [activeTab, setActiveTab] = useState("config");
  const [remarkOverrides, setRemarkOverrides] = useState({});
  const [clearPassword, setClearPassword] = useState(false);
  const [clearClientSecret, setClearClientSecret] = useState(false);
  const [previewModalOpen, setPreviewModalOpen] = useState(false);
  const [previewData, setPreviewData] = useState(null);
  const [clearAllModalOpen, setClearAllModalOpen] = useState(false);
  const [clearAllPassword, setClearAllPassword] = useState("");
  const [resetLocalFlagsOnClear, setResetLocalFlagsOnClear] = useState(true);

  const [logFilters, setLogFilters] = useState({
    page: 1,
    limit: 25,
    status: "",
    trigger_type: "",
    search: "",
  });
  const [searchDraft, setSearchDraft] = useState("");
  const [selectedLog, setSelectedLog] = useState(null);
  const [logModalOpen, setLogModalOpen] = useState(false);
  const [logDetailLoading, setLogDetailLoading] = useState(false);

  const selectedCompanyIds = Form.useWatch("company_ids", form);

  const {
    data: dashboardResp,
    isLoading: configLoading,
    refetch: refetchConfig,
  } = useApiQuery({
    queryKey: QUERY_KEY_CONFIG,
    queryFn: fetchRapnetSyncConfig,
    staleTime: 30 * 1000,
  });

  const dashboardData = dashboardResp?.Data || null;
  const config = dashboardData?.config || null;
  const companies = useMemo(() => dashboardData?.companies || [], [dashboardData]);
  const availableLabs = useMemo(() => dashboardData?.availableLabs || [], [dashboardData]);
  const runtime = dashboardData?.runtime || {};

  const {
    data: logsResp,
    isFetching: logsFetching,
    refetch: refetchLogs,
  } = useApiQuery({
    queryKey: [...QUERY_KEY_LOGS, logFilters],
    queryFn: () =>
      fetchRapnetSyncLogs({
        page: logFilters.page,
        limit: logFilters.limit,
        status: logFilters.status || undefined,
        trigger_type: logFilters.trigger_type || undefined,
        search: logFilters.search || undefined,
      }),
    staleTime: 15 * 1000,
  });

  const logsPayload = logsResp?.Data || { items: [], total: 0, page: 1, limit: 25 };

  const tableScrollY = useTableBodyScrollHeight(logsTableContainerRef, [
    activeTab,
    logsPayload.items?.length,
    logsFetching,
  ]);

  useEffect(() => {
    if (!config) return;
    form.setFieldsValue({
      rapnet_id: config.rapnet_id || "",
      rapnet_password: config.has_password ? config.rapnet_password_masked : "",
      rapnet_client_id: config.rapnet_client_id || "",
      rapnet_client_secret: config.has_client_secret ? config.rapnet_client_secret_masked : "",
      company_ids: config.company_ids || [],
      group_types: config.group_types?.length ? config.group_types : ["single"],
      min_carat: config.min_carat,
      max_carat: config.max_carat,
      labs: config.labs || [],
      require_non_blank_lab: config.require_non_blank_lab ?? true,
      only_upload_permitted: config.only_upload_permitted ?? true,
      only_pending_upload: config.only_pending_upload ?? true,
      remove_unavailable_via_rest: config.remove_unavailable_via_rest ?? true,
      max_stones_per_run: config.max_stones_per_run ?? 100,
      sync_interval_minutes: config.sync_interval_minutes || 5,
    });
    setRemarkOverrides(config.company_remark_map || {});
    setClearPassword(false);
    setClearClientSecret(false);
  }, [config, form]);

  const invalidateSyncQueries = () => {
    queryClient.invalidateQueries({ queryKey: QUERY_KEY_CONFIG });
    queryClient.invalidateQueries({ queryKey: QUERY_KEY_LOGS });
  };

  const saveConfigMutation = useMutation({
    mutationFn: saveRapnetSyncConfig,
    onSuccess: (res) => {
      invalidateSyncQueries();
      if (res?.status === false) toastApiError({ response: { data: res } });
      else toastApiSuccess(res);
    },
    onError: (err) => toastApiError(err),
  });

  const startMutation = useMutation({
    mutationFn: startRapnetSync,
    onSuccess: (res) => {
      invalidateSyncQueries();
      if (res?.status === false) toastApiError({ response: { data: res } });
      else toastApiSuccess(res);
    },
    onError: (err) => toastApiError(err),
  });

  const pauseMutation = useMutation({
    mutationFn: pauseRapnetSync,
    onSuccess: (res) => {
      invalidateSyncQueries();
      if (res?.status === false) toastApiError({ response: { data: res } });
      else toastApiSuccess(res);
    },
    onError: (err) => toastApiError(err),
  });

  const previewMutation = useMutation({
    mutationFn: previewRapnetSyncStock,
    onSuccess: (res) => {
      setPreviewData(res?.Data || null);
      setPreviewModalOpen(true);
    },
    onError: (err) => toastApiError(err),
  });

  const runNowMutation = useMutation({
    mutationFn: runRapnetSyncNow,
    onSuccess: (res) => {
      invalidateSyncQueries();
      if (res?.status === false) {
        toastApiError({ response: { data: res } });
      } else if (res?.skipped) {
        toastWarning(res?.message || "Sync skipped.");
      } else {
        toastApiSuccess(res);
      }
    },
    onError: (err) => toastApiError(err),
  });

  const clearAllMutation = useMutation({
    mutationFn: clearAllRapnetStock,
    onSuccess: (res) => {
      invalidateSyncQueries();
      if (res?.status === false) {
        toastApiError({ response: { data: res } });
      } else {
        toastApiSuccess(res);
        setClearAllModalOpen(false);
        setClearAllPassword("");
      }
    },
    onError: (err) => {
      setClearAllPassword("");
      toastApiError(err);
    },
  });

  const handleConfirmClearAll = () => {
    if (!clearAllPassword.trim()) {
      toastWarning("Enter confirmation password to proceed.");
      return;
    }
    clearAllMutation.mutate({
      password: clearAllPassword.trim(),
      resetLocalUploadFlags: resetLocalFlagsOnClear,
    });
  };

  const selectedCompaniesList = useMemo(() => {
    const idSet = new Set((selectedCompanyIds || []).map(Number));
    return companies.filter((c) => idSet.has(Number(c.id)));
  }, [companies, selectedCompanyIds]);

  const buildPayloadFromForm = (values) => ({
    rapnet_id: values.rapnet_id,
    rapnet_username: values.rapnet_id,
    rapnet_password: clearPassword ? "" : values.rapnet_password,
    clear_password: clearPassword,
    rapnet_client_id: values.rapnet_client_id || "",
    rapnet_client_secret: clearClientSecret ? "" : values.rapnet_client_secret,
    clear_client_secret: clearClientSecret,
    company_ids: values.company_ids || [],
    company_remark_map: remarkOverrides,
    group_types: values.group_types || ["single"],
    min_carat: values.min_carat ?? null,
    max_carat: values.max_carat ?? null,
    labs: values.labs || [],
    require_non_blank_lab: Boolean(values.require_non_blank_lab),
    only_upload_permitted: Boolean(values.only_upload_permitted),
    only_pending_upload: Boolean(values.only_pending_upload),
    include_memo_as_m: false,
    remove_unavailable_via_rest: Boolean(values.remove_unavailable_via_rest),
    replace_all: false,
    batch_size: config?.batch_size || 200,
    max_stones_per_run:
      values.max_stones_per_run === null || values.max_stones_per_run === undefined || values.max_stones_per_run === ""
        ? 100
        : Number(values.max_stones_per_run),
    sync_interval_minutes: values.sync_interval_minutes || 5,
    image_base_url: config?.image_base_url || "https://www.shreehk.com/rapnet.php?sku=",
  });

  const handleSaveConfig = async () => {
    try {
      const values = await form.validateFields();
      saveConfigMutation.mutate(buildPayloadFromForm(values));
    } catch {
      /* validation displayed inline */
    }
  };

  const handlePreviewMatch = () => {
    const values = form.getFieldsValue();
    previewMutation.mutate({
      ...buildPayloadFromForm(values),
      company_remark_map: remarkOverrides,
    });
  };

  const handleViewLogDetail = async (record) => {
    setSelectedLog(record);
    setLogModalOpen(true);
    setLogDetailLoading(true);
    try {
      const res = await fetchRapnetSyncLogDetail(record.id);
      if (res?.Data) setSelectedLog(res.Data);
    } catch (err) {
      toastApiError(err);
    } finally {
      setLogDetailLoading(false);
    }
  };

  const isRunning = config?.sync_status === "RUNNING";

  const logColumns = [
    { title: "ID", dataIndex: "id", key: "id", width: 64 },
    {
      title: "Started At",
      dataIndex: "started_at",
      key: "started_at",
      width: 165,
      render: (val) => formatDateTime(val),
    },
    {
      title: "Trigger",
      dataIndex: "trigger_type",
      key: "trigger_type",
      width: 88,
      render: (val) => (
        <Tag color={val === "CRON" ? "blue" : val === "AUTO" ? "cyan" : "purple"}>{val}</Tag>
      ),
    },
    {
      title: "Status",
      dataIndex: "status",
      key: "status",
      width: 90,
      render: (val) => <Tag color={LOG_STATUS_COLORS[val] || "default"}>{val}</Tag>,
    },
    {
      title: "Companies",
      dataIndex: "company_breakdown",
      key: "company_breakdown",
      width: 190,
      render: (breakdown) => {
        const entries = Object.entries(breakdown || {});
        if (!entries.length) return <Text type="secondary">-</Text>;
        return (
          <Space size={4} wrap>
            {entries.map(([code, cnt]) => (
              <Tag key={code} color="cyan">
                {code}: {cnt}
              </Tag>
            ))}
          </Space>
        );
      },
    },
    { title: "Matched", dataIndex: "total_matched", key: "total_matched", width: 80, align: "right" },
    {
      title: "Uploaded",
      dataIndex: "total_uploaded",
      key: "total_uploaded",
      width: 82,
      align: "right",
      render: (v) => <Text strong>{v}</Text>,
    },
    {
      title: "Removed",
      dataIndex: "total_removed",
      key: "total_removed",
      width: 82,
      align: "right",
      render: (v) => (v > 0 ? <Tag color="volcano">{v}</Tag> : 0),
    },
    {
      title: "Failed",
      dataIndex: "failed_count",
      key: "failed_count",
      width: 72,
      align: "right",
      render: (v) => (v > 0 ? <Tag color="red">{v}</Tag> : 0),
    },
    {
      title: "Duration",
      dataIndex: "duration_ms",
      key: "duration_ms",
      width: 88,
      align: "right",
      render: (ms) => (ms >= 1000 ? `${(ms / 1000).toFixed(2)}s` : `${ms || 0}ms`),
    },
    {
      title: "By",
      dataIndex: "triggered_by_name",
      key: "triggered_by_name",
      width: 120,
      ellipsis: true,
      render: (val) => val || "-",
    },
    {
      title: "View",
      key: "actions",
      width: 82,
      align: "center",
      fixed: "right",
      render: (_, record) => (
        <Button size="small" icon={<Eye size={14} />} onClick={() => handleViewLogDetail(record)}>
          View
        </Button>
      ),
    },
  ];

  const previewColumns = [
    { title: "SKU", dataIndex: "sku", key: "sku", width: 120 },
    {
      title: "Tag",
      dataIndex: "remark_code",
      key: "remark_code",
      width: 96,
      render: (v) => <Tag color="blue">{v}</Tag>,
    },
    { title: "Lab", dataIndex: "lab", key: "lab", width: 76 },
    { title: "Carat", dataIndex: "polish_carat", key: "polish_carat", width: 80, align: "right" },
    {
      title: "Action",
      dataIndex: "sync_action",
      key: "sync_action",
      width: 92,
      render: (v) => <Tag color={v === "REMOVE" ? "red" : "green"}>{v || "UPLOAD"}</Tag>,
    },
    { title: "Comment", dataIndex: "member_comment", key: "member_comment", ellipsis: true },
  ];

  const tabItems = [
    {
      key: "config",
      label: "Configuration & Filters",
      children: (
        <div className={styles.configScroll}>
          <Form form={form} layout="vertical" size="middle">
            <Row gutter={[10, 10]}>
              <Col xs={24} lg={11}>
                <Card
                  size="small"
                  className={styles.sectionCard}
                  title={
                    <span className={styles.cardHeading}>
                      <KeyRound size={14} />
                      Credentials & Schedule
                    </span>
                  }
                >
                  <Row gutter={[10, 0]}>
                    <Col xs={12}>
                      <Form.Item
                        label="RapNet ID"
                        name="rapnet_id"
                        rules={[{ required: true, message: "Required" }]}
                      >
                        <Input placeholder="e.g. 91552" />
                      </Form.Item>
                    </Col>
                    <Col xs={12}>
                      <Form.Item
                        name="rapnet_password"
                        label={
                          <span className={styles.labelWithAction}>
                            <span>RapNet Password</span>
                            {config?.has_password ? (
                              <Button
                                type="link"
                                size="small"
                                danger
                                style={{ padding: 0, height: "auto", fontSize: 11 }}
                                onClick={() => {
                                  setClearPassword(true);
                                  form.setFieldValue("rapnet_password", "");
                                }}
                              >
                                Clear
                              </Button>
                            ) : null}
                          </span>
                        }
                      >
                        <Input.Password
                          placeholder="Leave masked to keep"
                          onChange={() => setClearPassword(false)}
                        />
                      </Form.Item>
                    </Col>
                    <Col xs={12}>
                      <Form.Item label="REST Client ID" name="rapnet_client_id">
                        <Input placeholder="REST Client ID" />
                      </Form.Item>
                    </Col>
                    <Col xs={12}>
                      <Form.Item
                        name="rapnet_client_secret"
                        label={
                          <span className={styles.labelWithAction}>
                            <span>REST Client Secret</span>
                            {config?.has_client_secret ? (
                              <Button
                                type="link"
                                size="small"
                                danger
                                style={{ padding: 0, height: "auto", fontSize: 11 }}
                                onClick={() => {
                                  setClearClientSecret(true);
                                  form.setFieldValue("rapnet_client_secret", "");
                                }}
                              >
                                Clear
                              </Button>
                            ) : null}
                          </span>
                        }
                      >
                        <Input.Password
                          placeholder="Leave masked to keep"
                          onChange={() => setClearClientSecret(false)}
                        />
                      </Form.Item>
                    </Col>
                    <Col xs={12}>
                      <Form.Item
                        label="Max Stones / Run"
                        name="max_stones_per_run"
                        tooltip="0 = all matching up to 5000"
                      >
                        <InputNumber min={0} max={5000} style={{ width: "100%" }} />
                      </Form.Item>
                    </Col>
                    <Col xs={12}>
                      <Form.Item
                        label="Interval (Min)"
                        name="sync_interval_minutes"
                        rules={[{ required: true }]}
                      >
                        <InputNumber min={1} max={1440} style={{ width: "100%" }} />
                      </Form.Item>
                    </Col>
                  </Row>
                </Card>
              </Col>

              <Col xs={24} lg={13}>
                <Card
                  size="small"
                  className={styles.sectionCard}
                  title={
                    <span className={styles.cardHeading}>
                      <Building2 size={14} />
                      Company Stock Scope
                    </span>
                  }
                >
                  <Form.Item
                    label="Companies to Synchronize"
                    name="company_ids"
                    rules={[{ required: true, message: "Select at least one company" }]}
                  >
                    <Select
                      mode="multiple"
                      placeholder="Select companies"
                      optionFilterProp="label"
                      options={companies.map((c) => ({
                        value: c.id,
                        label: `${c.name}${c.shortcutName ? ` (${c.shortcutName})` : ""}`,
                      }))}
                    />
                  </Form.Item>

                  {selectedCompaniesList.length > 0 ? (
                    <Form.Item label="Member Comment Tags" style={{ marginBottom: 0 }}>
                      <div className={styles.remarkRow}>
                        {selectedCompaniesList.map((comp) => {
                          const key = String(comp.id);
                          const currentVal =
                            remarkOverrides[key] ?? comp.defaultRemarkCode ?? `company-${comp.id}`;
                          return (
                            <div key={comp.id} className={styles.remarkPill}>
                              <span className={styles.remarkCompanyName} title={comp.name}>
                                {comp.shortcutName || comp.name}
                              </span>
                              <Input
                                size="small"
                                className={styles.remarkInput}
                                value={currentVal}
                                onChange={(e) =>
                                  setRemarkOverrides((prev) => ({
                                    ...prev,
                                    [key]: e.target.value,
                                  }))
                                }
                              />
                            </div>
                          );
                        })}
                      </div>
                    </Form.Item>
                  ) : null}
                </Card>
              </Col>

              <Col xs={24}>
                <Card
                  size="small"
                  className={styles.sectionCard}
                  title={
                    <span className={styles.cardHeading}>
                      <Filter size={14} />
                      Diamond Filters & Sync Rules
                    </span>
                  }
                >
                  <Row gutter={[10, 0]}>
                    <Col xs={24} md={7}>
                      <Form.Item label="Group Type" name="group_types">
                        <Select mode="multiple" placeholder="Group" options={GROUP_TYPE_OPTIONS} />
                      </Form.Item>
                    </Col>
                    <Col xs={12} md={4}>
                      <Form.Item label="Min Carat" name="min_carat">
                        <InputNumber min={0} step={0.01} placeholder="Any" style={{ width: "100%" }} />
                      </Form.Item>
                    </Col>
                    <Col xs={12} md={4}>
                      <Form.Item label="Max Carat" name="max_carat">
                        <InputNumber min={0} step={0.01} placeholder="Any" style={{ width: "100%" }} />
                      </Form.Item>
                    </Col>
                    <Col xs={24} md={9}>
                      <Form.Item label="Lab Filter (empty = all)" name="labs">
                        <Select
                          mode="tags"
                          placeholder="e.g. GIA, HRD, IGI"
                          options={availableLabs.map((l) => ({ label: l, value: l }))}
                        />
                      </Form.Item>
                    </Col>
                  </Row>

                  <div className={styles.switchBar}>
                    <Tooltip title="Only sync diamonds with a non-blank Lab (GIA, HRD, IGI, etc.)">
                      <div className={styles.switchPill}>
                        <span className={styles.switchLabelText}>Non-Blank Lab</span>
                        <Form.Item name="require_non_blank_lab" valuePropName="checked" noStyle>
                          <Switch size="small" />
                        </Form.Item>
                      </div>
                    </Tooltip>

                    <Tooltip title="Require is_uploadrapnet = 1">
                      <div className={styles.switchPill}>
                        <span className={styles.switchLabelText}>Upload Permitted Only</span>
                        <Form.Item name="only_upload_permitted" valuePropName="checked" noStyle>
                          <Switch size="small" />
                        </Form.Item>
                      </div>
                    </Tooltip>

                    <Tooltip title="Only sync rapnet_upload = 0; uncheck to re-sync all matching">
                      <div className={styles.switchPill}>
                        <span className={styles.switchLabelText}>Pending Only</span>
                        <Form.Item name="only_pending_upload" valuePropName="checked" noStyle>
                          <Switch size="small" />
                        </Form.Item>
                      </div>
                    </Tooltip>

                    <Tooltip title="Automatically delete Sale, Memo & Hold stones via REST API; re-upload on Unhold & Return">
                      <div className={styles.switchPill}>
                        <span className={styles.switchLabelText}>Remove Sold / Memo / Hold (REST)</span>
                        <Form.Item name="remove_unavailable_via_rest" valuePropName="checked" noStyle>
                          <Switch size="small" />
                        </Form.Item>
                      </div>
                    </Tooltip>
                  </div>

                  <div className={styles.formActionsRow}>
                    <Button
                      icon={<Eye size={14} />}
                      loading={previewMutation.isPending}
                      onClick={handlePreviewMatch}
                    >
                      Preview Match
                    </Button>
                    <Button
                      type="primary"
                      icon={<Save size={14} />}
                      loading={saveConfigMutation.isPending}
                      onClick={handleSaveConfig}
                    >
                      Save Configuration
                    </Button>
                  </div>
                </Card>
              </Col>
            </Row>
          </Form>
        </div>
      ),
    },
    {
      key: "logs",
      label: `Sync Logs (${logsPayload.total || 0})`,
      children: (
        <Card className={styles.logsCard} variant="none">
          <div className={styles.logsFilterBar}>
            <Space wrap>
              <Select
                style={{ width: 130 }}
                value={logFilters.status || ""}
                onChange={(val) => setLogFilters((p) => ({ ...p, page: 1, status: val }))}
                options={[
                  { value: "", label: "All Statuses" },
                  { value: "SUCCESS", label: "SUCCESS" },
                  { value: "PARTIAL", label: "PARTIAL" },
                  { value: "FAILED", label: "FAILED" },
                ]}
              />
              <Select
                style={{ width: 120 }}
                value={logFilters.trigger_type || ""}
                onChange={(val) => setLogFilters((p) => ({ ...p, page: 1, trigger_type: val }))}
                options={[
                  { value: "", label: "All Triggers" },
                  { value: "MANUAL", label: "MANUAL" },
                  { value: "CRON", label: "CRON" },
                  { value: "AUTO", label: "AUTO" },
                ]}
              />
              <Input
                allowClear
                style={{ width: 220 }}
                placeholder="Search SKU, error, user..."
                prefix={<Search size={14} />}
                value={searchDraft}
                onChange={(e) => {
                  const v = e.target.value;
                  setSearchDraft(v);
                  if (!v) setLogFilters((p) => ({ ...p, page: 1, search: "" }));
                }}
                onPressEnter={() =>
                  setLogFilters((p) => ({ ...p, page: 1, search: searchDraft.trim() }))
                }
              />
              <Button
                onClick={() =>
                  setLogFilters((p) => ({ ...p, page: 1, search: searchDraft.trim() }))
                }
              >
                Apply
              </Button>
            </Space>
            <Button
              icon={<RefreshCw size={14} />}
              loading={logsFetching}
              onClick={() => refetchLogs()}
            >
              Refresh
            </Button>
          </div>

          <div className={styles.tableContainer} ref={logsTableContainerRef}>
            <Table
              rowKey="id"
              size="small"
              columns={logColumns}
              dataSource={logsPayload.items || []}
              loading={logsFetching}
              pagination={false}
              scroll={{ y: tableScrollY, x: "max-content" }}
              className="custom-ant-table"
            />
          </div>

          <div className={styles.paginationFooter}>
            <Text type="secondary" style={{ fontSize: 12 }}>
              Total Runs: {logsPayload.total || 0}
            </Text>
            <Pagination
              size="small"
              current={logFilters.page}
              pageSize={logFilters.limit}
              total={logsPayload.total || 0}
              showSizeChanger
              pageSizeOptions={[10, 25, 50, 100]}
              onChange={(page, pageSize) =>
                setLogFilters((p) => ({ ...p, page, limit: pageSize }))
              }
            />
          </div>
        </Card>
      ),
    },
  ];

  return (
    <div className={styles.pageWrapper}>
      <PageHeroHeader
        breadcrumb="ADMIN / SUPER ADMIN"
        title="RapNet Synchronization"
        icon={<Repeat size={18} />}
        actions={
          <Space wrap>
            <Button
              icon={<RefreshCw size={14} />}
              loading={configLoading}
              onClick={() => {
                refetchConfig();
                refetchLogs();
              }}
            >
              Refresh
            </Button>
            {isRunning ? (
              <Button
                danger
                icon={<Pause size={14} />}
                loading={pauseMutation.isPending}
                onClick={() => pauseMutation.mutate()}
              >
                Pause Sync
              </Button>
            ) : (
              <Button
                type="primary"
                icon={<Play size={14} />}
                loading={startMutation.isPending}
                onClick={() => startMutation.mutate()}
              >
                Start Sync
              </Button>
            )}
            <Popconfirm
              title="Run RapNet Sync Now?"
              description={`Syncs up to ${config?.max_stones_per_run > 0 ? config.max_stones_per_run : "all"} stone(s) on RapNet ${config?.rapnet_id || ""}.`}
              okText="Sync Now"
              cancelText="Cancel"
              onConfirm={() => runNowMutation.mutate()}
            >
              <Button
                type="primary"
                icon={<Send size={14} />}
                loading={runNowMutation.isPending || runtime?.syncInFlight}
              >
                Sync Now
              </Button>
            </Popconfirm>
            <Button
              danger
              icon={<Trash2 size={14} />}
              disabled={Boolean(runtime?.syncInFlight)}
              onClick={() => {
                setClearAllPassword("");
                setResetLocalFlagsOnClear(true);
                setClearAllModalOpen(true);
              }}
            >
              Remove All Stock
            </Button>
          </Space>
        }
      />

      <Tabs
        activeKey={activeTab}
        onChange={setActiveTab}
        items={tabItems}
        className={styles.tabsContainer}
        tabBarExtraContent={
          <div className={styles.statusBadgeBar}>
            {runtime?.syncInFlight ? <Tag color="processing">Syncing...</Tag> : null}
            <Tag color={isRunning ? "green" : "orange"} style={{ margin: 0 }}>
              <span
                className={`${styles.statusDot} ${
                  isRunning ? styles.statusDotRunning : styles.statusDotPaused
                }`}
              />
              {isRunning ? "RUNNING" : "PAUSED"}
            </Tag>
            <Tooltip title={config?.last_run_message || "No sync run yet"}>
              <Text type="secondary" style={{ fontSize: 12 }}>
                Last: {formatDateTime(config?.last_run_at)}
                {config?.last_run_status ? ` (${config.last_run_status})` : ""}
              </Text>
            </Tooltip>
          </div>
        }
      />

      <BaseModal
        title="Matching Stock Preview"
        isOpen={previewModalOpen}
        onClose={() => setPreviewModalOpen(false)}
        width={860}
        footer={<Button onClick={() => setPreviewModalOpen(false)}>Close</Button>}
        content={
          <div className={styles.detailBlock}>
            <Space wrap>
              <Tag color="blue">Total: {previewData?.totalMatched || 0}</Tag>
              <Tag color="green">Upload: {previewData?.sampleUploadCount || 0}</Tag>
              <Tag color="red">Remove: {previewData?.sampleRemoveCount || 0}</Tag>
              {(previewData?.byCompany || []).map((c) => (
                <Tag key={c.company_id} color="cyan">
                  {c.remark_code}: {c.matched_count}
                </Tag>
              ))}
            </Space>
            <Table
              rowKey="id"
              size="small"
              columns={previewColumns}
              dataSource={previewData?.sample || []}
              pagination={false}
              scroll={{ y: 340, x: "max-content" }}
            />
          </div>
        }
      />

      <BaseModal
        title={`Sync Run #${selectedLog?.id || ""}`}
        isOpen={logModalOpen}
        onClose={() => setLogModalOpen(false)}
        width={780}
        contentLoading={logDetailLoading}
        footer={<Button onClick={() => setLogModalOpen(false)}>Close</Button>}
        content={
          selectedLog ? (
            <div className={styles.detailBlock}>
              <Descriptions bordered size="small" column={2}>
                <Descriptions.Item label="Status">
                  <Tag color={LOG_STATUS_COLORS[selectedLog.status] || "default"}>
                    {selectedLog.status}
                  </Tag>
                </Descriptions.Item>
                <Descriptions.Item label="Trigger">{selectedLog.trigger_type}</Descriptions.Item>
                <Descriptions.Item label="RapNet ID">{selectedLog.rapnet_id || "-"}</Descriptions.Item>
                <Descriptions.Item label="By">{selectedLog.triggered_by_name || "-"}</Descriptions.Item>
                <Descriptions.Item label="Started">{formatDateTime(selectedLog.started_at)}</Descriptions.Item>
                <Descriptions.Item label="Finished">{formatDateTime(selectedLog.finished_at)}</Descriptions.Item>
                <Descriptions.Item label="Matched">{selectedLog.total_matched}</Descriptions.Item>
                <Descriptions.Item label="Uploaded / Removed / Failed">
                  {selectedLog.total_uploaded} / {selectedLog.total_removed || 0} / {selectedLog.failed_count}
                </Descriptions.Item>
              </Descriptions>

              <div>
                <Text strong style={{ fontSize: 12 }}>
                  Uploaded SKUs ({selectedLog.skus?.length ?? selectedLog.skus_count ?? 0})
                </Text>
                <pre className={styles.detailPre}>
                  {(selectedLog.skus || selectedLog.skus_preview || []).join(", ") || "None"}
                </pre>
              </div>

              <div>
                <Text strong style={{ fontSize: 12 }}>
                  Removed SKUs ({selectedLog.removed_skus?.length ?? selectedLog.removed_skus_count ?? 0})
                </Text>
                <pre className={styles.detailPre}>
                  {(selectedLog.removed_skus || selectedLog.removed_skus_preview || []).join(", ") || "None"}
                </pre>
              </div>

              {selectedLog.rapnet_response ? (
                <div>
                  <Text strong style={{ fontSize: 12 }}>RapNet Response</Text>
                  <pre className={styles.detailPre}>{selectedLog.rapnet_response}</pre>
                </div>
              ) : null}

              {selectedLog.error_message ? (
                <div>
                  <Text strong type="danger" style={{ fontSize: 12 }}>Error Message</Text>
                  <pre className={styles.detailPre}>{selectedLog.error_message}</pre>
                </div>
              ) : null}
            </div>
          ) : null
        }
      />

      <BaseModal
        title="Remove Entire RapNet Stock"
        isOpen={clearAllModalOpen}
        onClose={() => setClearAllModalOpen(false)}
        width={480}
        footer={[
          <Button key="cancel" onClick={() => setClearAllModalOpen(false)}>
            Cancel
          </Button>,
          <Button
            key="confirm"
            type="primary"
            danger
            icon={<Trash2 size={14} />}
            loading={clearAllMutation.isPending}
            onClick={handleConfirmClearAll}
          >
            Remove All Stock
          </Button>,
        ]}
        content={
          <div className={styles.detailBlock}>
            <Alert
              type="error"
              showIcon
              message={`Removes ALL stock on RapNet (${config?.rapnet_id || "unconfigured"}) via REST and pauses scheduler.`}
            />
            <Input.Password
              autoFocus
              placeholder="Enter confirmation password"
              value={clearAllPassword}
              onChange={(e) => setClearAllPassword(e.target.value)}
              onPressEnter={handleConfirmClearAll}
            />
            <Checkbox
              checked={resetLocalFlagsOnClear}
              onChange={(e) => setResetLocalFlagsOnClear(e.target.checked)}
            >
              Reset local rapnet_upload flags to 0
            </Checkbox>
          </div>
        }
      />
    </div>
  );
};

export default RapnetSync;
