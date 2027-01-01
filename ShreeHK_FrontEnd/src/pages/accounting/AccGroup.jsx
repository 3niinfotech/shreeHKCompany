import React, { useEffect, useMemo, useRef, useState } from "react";
import { Button, Checkbox, Col, Form, Input, InputNumber, Row, Select, Space, Tabs, Tag, Tree, TreeSelect } from "antd";
import { ReloadOutlined } from "@ant-design/icons";
import { FolderTree, Lock, Plus, BookOpen, Pencil, Trash2 } from "lucide-react";
import { BaseModal, ConfirmDeleteModal } from "../../components/common/modals";
import { MasterListTable } from "../../components/common/table";
import { useFetchApi, usePostApiRequest, useDeleteApiRequest } from "../../api/ApiFunction";
import { ENDPOINTS } from "../../api/endpoints";
import useModal from "../../hooks/common/useModal";
import useAuthUser from "../../hooks/useAuthUser";
import { toastError, toastSuccess } from "../../utils/toastNotify";
import styles from "./AccGroup.module.scss";

const NATURE_COLORS = {
  Asset: "green",
  Liability: "orange",
  Income: "blue",
  Expense: "volcano",
};

const toTreeSelectOptions = (nodes = []) =>
  nodes.map((n) => ({
    value: n.id,
    title: `${n.name} (${n.nature})`,
    children: Array.isArray(n.children) && n.children.length ? toTreeSelectOptions(n.children) : undefined,
  }));

const AccGroup = () => {
  const authUser = useAuthUser();
  const canWriteLedgers =
    authUser?.isSuperAdmin ||
    (authUser?.permissions || []).includes("all") ||
    (authUser?.permissions || []).includes("accounting.ledgers_write");
  const [activeTab, setActiveTab] = useState("groups");
  const [groupForm] = Form.useForm();
  const [ledgerForm] = Form.useForm();
  const [search, setSearch] = useState("");
  const [editGroup, setEditGroup] = useState(null);
  const [editLedger, setEditLedger] = useState(null);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [expandedGroupKeys, setExpandedGroupKeys] = useState([]);
  const [ledgerTableScrollY, setLedgerTableScrollY] = useState(undefined);
  const ledgerWrapRef = useRef(null);

  useEffect(() => {
    if (activeTab !== "ledgers") return;
    const measure = () => {
      const wrap = ledgerWrapRef.current;
      if (!wrap) return;
      const container = wrap.querySelector(".erp-table-container");
      if (!container) return;
      const rectHeight = container.getBoundingClientRect().height;
      if (rectHeight <= 0) return;
      const header = container.querySelector(".ant-table-header");
      const headerH = header instanceof HTMLElement ? header.offsetHeight : 39;
      const nextY = Math.floor(rectHeight - headerH - 2);
      if (nextY > 160) {
        setLedgerTableScrollY(nextY);
      }
    };
    measure();
    const rafId = window.requestAnimationFrame(measure);
    const timer = window.setTimeout(measure, 120);
    let ro;
    if (typeof ResizeObserver !== "undefined" && ledgerWrapRef.current) {
      ro = new ResizeObserver(measure);
      ro.observe(ledgerWrapRef.current);
    }
    window.addEventListener("resize", measure);
    return () => {
      window.cancelAnimationFrame(rafId);
      window.clearTimeout(timer);
      ro?.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [activeTab]);

  const groupModal = useModal();
  const ledgerModal = useModal();
  const deleteModal = useModal();

  const { data: groupRes, isLoading: groupsLoading, refetch: refetchGroups } = useFetchApi(
    "accGroupTree",
    ENDPOINTS.accountingGroup.tree
  );
  const { data: ledgerRes, isLoading: ledgersLoading, refetch: refetchLedgers } = useFetchApi(
    "accLedgers",
    ENDPOINTS.accountingLedger.list
  );

  const { mutate: saveGroup, isPending: savingGroup } = usePostApiRequest(
    ENDPOINTS.accountingGroup.treeSave,
    "accGroupTree",
    { showToast: false }
  );
  const { mutate: deleteGroup, isPending: deletingGroup } = useDeleteApiRequest(
    ENDPOINTS.accountingGroup.treeDelete,
    "accGroupTree",
    { queryParam: "deleteId" }
  );
  const { mutate: saveLedger, isPending: savingLedger } = usePostApiRequest(
    ENDPOINTS.accountingLedger.save,
    "accLedgers",
    { showToast: false }
  );
  const { mutate: deleteLedger, isPending: deletingLedger } = useDeleteApiRequest(
    ENDPOINTS.accountingLedger.delete,
    "accLedgers",
    { queryParam: "deleteId" }
  );

  const flatGroups = useMemo(() => groupRes?.Data || [], [groupRes]);
  const treeGroups = useMemo(() => groupRes?.Tree || [], [groupRes]);
  const ledgers = useMemo(() => ledgerRes?.Data || [], [ledgerRes]);

  const treeSelectData = useMemo(() => toTreeSelectOptions(treeGroups), [treeGroups]);

  const openAddGroup = (parentId = null, parentNature = "Asset") => {
    setEditGroup(null);
    groupForm.resetFields();
    groupForm.setFieldsValue({ parent_id: parentId || undefined, nature: parentNature });
    groupModal.openModal();
  };

  const openEditGroup = (node) => {
    setEditGroup(node);
    groupForm.setFieldsValue({
      name: node.name,
      parent_id: node.parent_id || undefined,
      nature: node.nature,
    });
    groupModal.openModal();
  };

  const handleSaveGroup = () => {
    groupForm.validateFields().then((values) => {
      saveGroup(
        {
          ...(editGroup ? { id: editGroup.id } : {}),
          name: values.name,
          parent_id: values.parent_id || null,
          nature: values.nature,
        },
        {
          onSuccess: () => {
            toastSuccess(editGroup ? "Group updated" : "Group created");
            groupModal.closeModal();
            refetchGroups();
          },
          onError: (err) => toastError(err?.response?.data?.error || err?.message || "Failed to save group"),
        }
      );
    });
  };

  const openAddLedger = () => {
    setEditLedger(null);
    ledgerForm.resetFields();
    ledgerForm.setFieldsValue({ opening_type: "dr", opening_amount: 0 });
    ledgerModal.openModal();
  };

  const openEditLedger = (row) => {
    setEditLedger(row);
    const cr = Number(row.opening_credit || 0);
    const dr = Number(row.opening_debit || 0);
    ledgerForm.setFieldsValue({
      name: row.name,
      code: row.code || "",
      group_id: row.group_id,
      opening_type: cr > 0 ? "cr" : "dr",
      opening_amount: cr > 0 ? cr : dr,
      credit_limit: Number(row.credit_limit || 0),
      credit_days: Number(row.credit_days || 0),
      gstin: row.gstin || "",
      state_code: row.state_code || "",
      maintain_bill_by_bill: Boolean(row.maintain_bill_by_bill),
      bank_name: row.bank_name || "",
      bank_account_no: row.bank_account_no || "",
      bank_ifsc: row.bank_ifsc || "",
      bank_branch: row.bank_branch || "",
    });
    ledgerModal.openModal();
  };

  const handleSaveLedger = () => {
    ledgerForm.validateFields().then((values) => {
      const amt = Number(values.opening_amount || 0);
      const isCr = values.opening_type === "cr";
      saveLedger(
        {
          ...(editLedger ? { id: editLedger.id } : {}),
          name: values.name,
          code: values.code || null,
          group_id: values.group_id,
          opening_debit: isCr ? 0 : amt,
          opening_credit: isCr ? amt : 0,
          credit_limit: Number(values.credit_limit || 0),
          credit_days: Number(values.credit_days || 0),
          gstin: values.gstin || null,
          state_code: values.state_code || null,
          maintain_bill_by_bill: values.maintain_bill_by_bill ? 1 : 0,
          bank_name: values.bank_name || null,
          bank_account_no: values.bank_account_no || null,
          bank_ifsc: values.bank_ifsc || null,
          bank_branch: values.bank_branch || null,
        },
        {
          onSuccess: () => {
            toastSuccess(editLedger ? "Ledger updated" : "Ledger created");
            ledgerModal.closeModal();
            refetchLedgers();
          },
          onError: (err) => toastError(err?.response?.data?.error || err?.message || "Failed to save ledger"),
        }
      );
    });
  };

  const handleConfirmDelete = () => {
    if (!deleteTarget) return;
    const { kind, row } = deleteTarget;
    if (kind === "group") {
      deleteGroup(row.id, {
        onSuccess: () => {
          toastSuccess("Group deleted");
          deleteModal.closeModal();
          refetchGroups();
        },
        onError: (err) => toastError(err?.response?.data?.error || "Cannot delete group"),
      });
    } else {
      deleteLedger(row.id, {
        onSuccess: () => {
          toastSuccess("Ledger deleted");
          deleteModal.closeModal();
          refetchLedgers();
        },
        onError: (err) => toastError(err?.response?.data?.error || "Cannot delete ledger"),
      });
    }
  };

  const toggleGroupExpand = (key) => {
    setExpandedGroupKeys((prev) =>
      prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]
    );
  };

  const allExpandableGroupKeys = useMemo(() => {
    const keys = [];
    const walk = (nodes = []) => {
      for (const n of nodes) {
        if (Array.isArray(n.children) && n.children.length > 0) {
          keys.push(String(n.id));
          walk(n.children);
        }
      }
    };
    walk(treeGroups);
    return keys;
  }, [treeGroups]);

  const mapTreeNodes = (nodes = []) =>
    nodes.map((node) => {
      const hasChildren = Array.isArray(node.children) && node.children.length > 0;
      const nodeKey = String(node.id);
      return {
        key: nodeKey,
        title: (
          <div
            onClick={() => {
              if (hasChildren) toggleGroupExpand(nodeKey);
            }}
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 12,
              padding: "2px 0",
              cursor: hasChildren ? "pointer" : "default",
            }}
          >
            <Space size={8}>
              <span style={{ fontWeight: node.is_system || hasChildren ? 600 : 500 }}>{node.name}</span>
              <Tag color={NATURE_COLORS[node.nature] || "default"} style={{ margin: 0 }}>{node.nature}</Tag>
              {hasChildren ? (
                <Tag color="cyan" style={{ margin: 0 }}>{node.children.length} Sub</Tag>
              ) : null}
              {Number(node.is_system) === 1 ? (
                <Tag icon={<Lock size={11} />} style={{ margin: 0 }}>System</Tag>
              ) : null}
            </Space>
            {canWriteLedgers ? (
            <Space size={4} onClick={(e) => e.stopPropagation()}>
              <Button size="small" type="text" icon={<Plus size={13} />} onClick={() => openAddGroup(node.id, node.nature)}>
                Sub
              </Button>
              <Button size="small" type="text" icon={<Pencil size={13} />} onClick={() => openEditGroup(node)} />
              {Number(node.is_system) !== 1 ? (
                <Button
                  size="small"
                  type="text"
                  danger
                  icon={<Trash2 size={13} />}
                  onClick={() => {
                    setDeleteTarget({ kind: "group", row: node });
                    deleteModal.openModal();
                  }}
                />
              ) : null}
            </Space>
            ) : null}
          </div>
        ),
        children: hasChildren ? mapTreeNodes(node.children) : undefined,
      };
    });

  const antTreeData = mapTreeNodes(treeGroups);

  const filteredLedgers = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return ledgers;
    return ledgers.filter(
      (l) =>
        String(l.name || "").toLowerCase().includes(q) ||
        String(l.group_name || "").toLowerCase().includes(q) ||
        String(l.code || "").toLowerCase().includes(q)
    );
  }, [ledgers, search]);

  const ledgerColumns = [
    { title: "Sr.", key: "sr", width: 60, align: "center", render: (_, __, i) => i + 1 },
    { title: "Ledger Name", dataIndex: "name", key: "name" },
    { title: "Code", dataIndex: "code", key: "code", width: 100, render: (v) => v || "-" },
    {
      title: "Account Group",
      dataIndex: "group_name",
      key: "group_name",
      render: (v, r) => (
        <Space size={6}>
          <span>{v}</span>
          <Tag color={NATURE_COLORS[r.group_nature] || "default"} style={{ margin: 0 }}>{r.group_nature}</Tag>
        </Space>
      ),
    },
    {
      title: "Opening Balance (FY)",
      key: "opening",
      align: "right",
      render: (_, r) => {
        const dr = Number(r.opening_debit || 0);
        const cr = Number(r.opening_credit || 0);
        if (dr > 0) return <Tag color="green">{dr.toFixed(2)} Dr</Tag>;
        if (cr > 0) return <Tag color="volcano">{cr.toFixed(2)} Cr</Tag>;
        return "0.00";
      },
    },
  ];

  return (
    <div className={styles.root}>
      <Tabs
        className={styles.tabs}
        activeKey={activeTab}
        onChange={setActiveTab}
        items={[
          {
            key: "groups",
            label: (
              <Space size={6}>
                <FolderTree size={15} />
                <span>Account Groups (Tree)</span>
              </Space>
            ),
            children: (
              <div style={{ height: "100%", overflowY: "auto", background: "#fff", padding: 16, borderRadius: 10, border: "1px solid #e5e7eb", boxSizing: "border-box" }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
                  <span style={{ fontWeight: 600, fontSize: 15 }}>Chart of Accounts — Groups ({flatGroups.length})</span>
                  <Space>
                    {allExpandableGroupKeys.length > 0 ? (
                      <Button
                        onClick={() =>
                          setExpandedGroupKeys(
                            expandedGroupKeys.length >= allExpandableGroupKeys.length ? [] : allExpandableGroupKeys
                          )
                        }
                      >
                        {expandedGroupKeys.length >= allExpandableGroupKeys.length ? "Collapse All" : "Expand All"}
                      </Button>
                    ) : null}
                    <Button icon={<ReloadOutlined />} onClick={() => refetchGroups()} loading={groupsLoading}>
                      Refresh
                    </Button>
                    {canWriteLedgers ? (
                    <Button type="primary" icon={<Plus size={15} />} onClick={() => openAddGroup(null, "Asset")}>
                      Add Group
                    </Button>
                    ) : null}
                  </Space>
                </div>
                <Tree
                  showLine
                  selectable={false}
                  treeData={antTreeData}
                  expandedKeys={expandedGroupKeys}
                  onExpand={setExpandedGroupKeys}
                  blockNode
                />
              </div>
            ),
          },
          {
            key: "ledgers",
            label: (
              <Space size={6}>
                <BookOpen size={15} />
                <span>Ledger Master &amp; Opening Balance</span>
              </Space>
            ),
            children: (
              <div ref={ledgerWrapRef} className={styles.ledgersWrap}>
                <MasterListTable
                  key={activeTab === "ledgers" ? "ledgers-active" : "ledgers-idle"}
                  title="Ledger Master"
                  tableScrollY={ledgerTableScrollY}
                  dataSource={filteredLedgers}
                  columns={ledgerColumns}
                  loading={ledgersLoading}
                  rowKey="id"
                  searchValue={search}
                  onSearchChange={setSearch}
                  searchPlaceholder="Search ledger, code, or group..."
                  onAdd={canWriteLedgers ? openAddLedger : undefined}
                  addButtonText="Add Ledger"
                  onEdit={canWriteLedgers ? openEditLedger : undefined}
                  onDelete={canWriteLedgers ? (row) => {
                    setDeleteTarget({ kind: "ledger", row });
                    deleteModal.openModal();
                  } : undefined}
                  extraHeaderActions={
                    <Button icon={<ReloadOutlined />} onClick={() => refetchLedgers()} loading={ledgersLoading} />
                  }
                />
              </div>
            ),
          },
        ]}
      />

      <BaseModal
        title={editGroup ? "Edit Account Group" : "Add Account Group"}
        isOpen={groupModal.open}
        onClose={groupModal.closeModal}
        onSave={handleSaveGroup}
        loading={savingGroup}
        width={480}
        content={
          <Form form={groupForm} layout="vertical">
            <Form.Item name="name" label="Group Name" rules={[{ required: true, message: "Group name is required" }]}>
              <Input placeholder="e.g. Office Expenses" />
            </Form.Item>
            <Form.Item name="parent_id" label="Parent Group (optional)">
              <TreeSelect
                allowClear
                treeData={treeSelectData}
                placeholder="Top-level (Primary Group)"
                treeDefaultExpandAll
              />
            </Form.Item>
            <Form.Item name="nature" label="Nature" rules={[{ required: true, message: "Nature is required" }]}>
              <Select
                disabled={Boolean(editGroup?.is_system)}
                options={[
                  { value: "Asset", label: "Asset" },
                  { value: "Liability", label: "Liability" },
                  { value: "Income", label: "Income" },
                  { value: "Expense", label: "Expense" },
                ]}
              />
            </Form.Item>
          </Form>
        }
      />

      <BaseModal
        title={editLedger ? "Edit Ledger" : "Add Ledger"}
        isOpen={ledgerModal.open}
        onClose={ledgerModal.closeModal}
        onSave={handleSaveLedger}
        loading={savingLedger}
        width={500}
        content={
          <Form form={ledgerForm} layout="vertical">
            <Form.Item name="name" label="Ledger Name" rules={[{ required: true, message: "Ledger name is required" }]}>
              <Input placeholder="e.g. HDFC Current Account" />
            </Form.Item>
            <Form.Item name="code" label="Ledger Code (optional)">
              <Input placeholder="e.g. BANK-01" />
            </Form.Item>
            <Form.Item name="group_id" label="Account Group" rules={[{ required: true, message: "Account group is required" }]}>
              <TreeSelect
                treeData={treeSelectData}
                placeholder="Select Account Group"
                treeDefaultExpandAll
                showSearch
              />
            </Form.Item>
            <Row gutter={12}>
              <Col span={16}>
                <Form.Item name="opening_amount" label="FY Opening Balance">
                  <InputNumber min={0} precision={2} style={{ width: "100%" }} placeholder="0.00" />
                </Form.Item>
              </Col>
              <Col span={8}>
                <Form.Item name="opening_type" label="Dr / Cr">
                  <Select
                    style={{ width: "100%" }}
                    options={[
                      { value: "dr", label: "Dr (Debit)" },
                      { value: "cr", label: "Cr (Credit)" },
                    ]}
                  />
                </Form.Item>
              </Col>
            </Row>
            <Row gutter={12}>
              <Col span={14}>
                <Form.Item name="credit_limit" label="Credit Limit">
                  <InputNumber min={0} precision={2} style={{ width: "100%" }} placeholder="0.00" />
                </Form.Item>
              </Col>
              <Col span={10}>
                <Form.Item name="credit_days" label="Credit Days">
                  <InputNumber min={0} max={365} precision={0} style={{ width: "100%" }} placeholder="0" />
                </Form.Item>
              </Col>
            </Row>
            <Row gutter={12}>
              <Col span={14}>
                <Form.Item name="gstin" label="GSTIN (15 chars)">
                  <Input placeholder="27ABCDE1234F1Z5" maxLength={15} />
                </Form.Item>
              </Col>
              <Col span={10}>
                <Form.Item name="state_code" label="State Code">
                  <Input placeholder="27" maxLength={2} />
                </Form.Item>
              </Col>
            </Row>
            <Form.Item name="maintain_bill_by_bill" valuePropName="checked" style={{ marginBottom: 10 }}>
              <Checkbox>Maintain balances bill-by-bill</Checkbox>
            </Form.Item>
            <Row gutter={12}>
              <Col span={12}>
                <Form.Item name="bank_name" label="Bank Name">
                  <Input placeholder="Optional bank name" />
                </Form.Item>
              </Col>
              <Col span={12}>
                <Form.Item name="bank_account_no" label="Bank Account No">
                  <Input placeholder="Optional A/C no" />
                </Form.Item>
              </Col>
            </Row>
            <Row gutter={12}>
              <Col span={12}>
                <Form.Item
                  name="bank_ifsc"
                  label="IFSC (11 chars)"
                  rules={[
                    {
                      validator: (_, val) => {
                        const s = (val || "").trim();
                        if (!s || s.length === 11) return Promise.resolve();
                        return Promise.reject(new Error("IFSC must be 11 characters"));
                      },
                    },
                  ]}
                >
                  <Input placeholder="e.g. HDFC0001234" maxLength={11} />
                </Form.Item>
              </Col>
              <Col span={12}>
                <Form.Item name="bank_branch" label="Bank Branch">
                  <Input placeholder="Optional branch" />
                </Form.Item>
              </Col>
            </Row>
          </Form>
        }
      />

      <ConfirmDeleteModal
        isOpen={deleteModal.open}
        onClose={deleteModal.closeModal}
        onConfirm={handleConfirmDelete}
        loading={deletingGroup || deletingLedger}
        itemName={deleteTarget?.row?.name || ""}
      />
    </div>
  );
};

export default AccGroup;
