import { useMemo, useState } from "react";
import { useNavigate, useParams } from "react-router";
import { PageContainer } from "@ant-design/pro-components";
import {
  CheckCircleOutlined,
  ClockCircleOutlined,
  CommentOutlined,
  DeleteOutlined,
  DownloadOutlined,
  ExclamationCircleOutlined,
  MessageOutlined,
  PlusOutlined,
  ReloadOutlined,
  SendOutlined,
} from "@ant-design/icons";
import {
  Badge,
  Button,
  Card,
  Col,
  Descriptions,
  Drawer,
  Empty,
  Form,
  Grid,
  Input,
  List,
  Modal,
  Row,
  Segmented,
  Select,
  Space,
  Statistic,
  Table,
  Tag,
  Typography,
} from "antd";
import { can } from "@lingda/shared";
import { del, get, patch, post } from "../api";
import { useTeamRole } from "./team";
import { confirmDanger, fmtTime, run, toast, useLoad } from "../ui";

const { Text, Paragraph } = Typography;

const STATUS_META: Record<string, { label: string; color: string }> = {
  open: { label: "待处理", color: "warning" },
  in_progress: { label: "处理中", color: "processing" },
  resolved: { label: "已解决", color: "success" },
  closed: { label: "已关闭", color: "default" },
};

const PRIO_META: Record<string, { label: string; color: string }> = {
  urgent: { label: "紧急", color: "red" },
  high: { label: "高", color: "orange" },
  normal: { label: "普通", color: "blue" },
  low: { label: "低", color: "default" },
};

const SLA_HOURS: Record<string, number> = { urgent: 2, high: 8, normal: 24, low: 72 };

function formatTicketSla(r: any, nowMs: number): { label: string; color: string; overdue: boolean } {
  if (r.status === "resolved" || r.status === "closed") return { label: "已达标", color: "success", overdue: false };
  const base = r.due_at ? Date.parse(r.due_at) : Date.parse(r.created_at) + (SLA_HOURS[r.priority] ?? 24) * 3600_000;
  if (!Number.isFinite(base)) return { label: "-", color: "default", overdue: false };
  const diffMin = Math.round((base - nowMs) / 60_000);
  if (diffMin < 0) {
    const abs = Math.abs(diffMin);
    return { label: abs >= 60 ? `已超时 ${Math.floor(abs / 60)}h` : `已超时 ${abs}m`, color: "error", overdue: true };
  }
  if (diffMin < 60) return { label: `剩余 ${Math.max(1, diffMin)}m`, color: "warning", overdue: false };
  const hrs = Math.round(diffMin / 60);
  return { label: `剩余 ${hrs}h`, color: diffMin <= 120 ? "warning" : "default", overdue: false };
}

export function TicketsPage() {
  const { teamId, projectId } = useParams();
  const role = useTeamRole();
  const nav = useNavigate();
  const screens = Grid.useBreakpoint();
  const isMobile = !screens.md;
  const canHandle = can(role, "conversation.handle");
  const canEdit = can(role, "config.edit");
  const nowMs = Date.now();

  const [statusFilter, setStatusFilter] = useState("");
  const [prioFilter, setPrioFilter] = useState("");
  const [kw, setKw] = useState("");
  const [createOpen, setCreateOpen] = useState(false);
  const [active, setActive] = useState<any>(null);
  const [commentText, setCommentText] = useState("");
  const [form] = Form.useForm();

  const list = useLoad(() => get<any[]>(`/projects/${projectId}/tickets`), [projectId]);
  const members = useLoad(() => get<any[]>(`/teams/${teamId}/members`).catch(() => []), [teamId]);

  const rows = useMemo(() => {
    const q = kw.trim().toLowerCase();
    return (list.data ?? []).filter((r) => {
      if (statusFilter && r.status !== statusFilter) return false;
      if (prioFilter && r.priority !== prioFilter) return false;
      if (q) {
        const hit = [r.ticket_no, r.title, r.description, r.contact_name, r.assignee_name]
          .filter(Boolean)
          .some((v) => String(v).toLowerCase().includes(q));
        if (!hit) return false;
      }
      return true;
    });
  }, [list.data, statusFilter, prioFilter, kw]);

  const counts = useMemo(() => {
    const all = list.data ?? [];
    return {
      open: all.filter((t) => t.status === "open").length,
      in_progress: all.filter((t) => t.status === "in_progress").length,
      urgent: all.filter((t) => t.priority === "urgent" && t.status !== "closed" && t.status !== "resolved").length,
      resolved: all.filter((t) => t.status === "resolved").length,
    };
  }, [list.data]);

  const memberOpts = useMemo(
    () => (members.data ?? []).map((m: any) => ({ value: m.id, label: m.nickname || m.id })),
    [members.data],
  );

  const createTicket = async (values: any) => {
    const created = await run(() => post(`/projects/${projectId}/tickets`, values), "工单已创建");
    if (created) {
      setCreateOpen(false);
      form.resetFields();
      list.reload();
    }
  };

  const updateTicket = async (id: string, patchData: any) => {
    const updated = await run(() => patch(`/tickets/${id}`, patchData), "已更新");
    if (updated) {
      list.reload();
      if (active?.id === id) {
        const assigneeName = memberOpts.find((m) => m.value === updated.assignee_id)?.label ?? null;
        setActive((cur: any) => (cur ? { ...cur, ...updated, assignee_name: assigneeName } : null));
      }
    }
  };

  const addComment = async () => {
    if (!active || !commentText.trim()) return;
    const updated = await run(() => post(`/tickets/${active.id}/comments`, { text: commentText.trim() }), "跟进记录已添加");
    if (updated) {
      setCommentText("");
      setActive((cur: any) => (cur ? { ...cur, comments: updated.comments, updated_at: updated.updated_at } : null));
      list.reload();
    }
  };

  const exportCsv = () => {
    if (!rows.length) return toast.err("暂无服务工单可导出");
    const esc = (v: unknown) => `"${String(v ?? "").replace(/"/g, '""')}"`;
    const headers = ["工单号", "标题", "状态", "优先级", "SLA状态", "关联客户", "指派坐席", "创建时间"];
    const lines = [
      headers.map(esc).join(","),
      ...rows.map((r) =>
        [
          r.ticket_no,
          r.title,
          STATUS_META[r.status]?.label ?? r.status,
          PRIO_META[r.priority]?.label ?? r.priority,
          formatTicketSla(r, nowMs).label,
          r.contact_name || r.contact_phone || "-",
          r.assignee_name || "未指派",
          fmtTime(r.created_at),
        ]
          .map(esc)
          .join(","),
      ),
    ];
    const blob = new Blob(["\uFEFF" + lines.join("\n")], { type: "text/csv;charset=utf-8;" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `project-tickets-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  return (
    <PageContainer
      title="服务工单"
      content="统一跟踪 AI 自动建单、对话转工单与人工录入的售后/技术支持工单，支持 SLA 时效管理与内部协同跟进。"
      extra={
        <Space wrap>
          <Button icon={<DownloadOutlined />} onClick={exportCsv}>
            导出 CSV
          </Button>
          <Button icon={<ReloadOutlined />} onClick={list.reload} loading={list.loading}>
            刷新
          </Button>
          {canHandle && (
            <Button type="primary" icon={<PlusOutlined />} onClick={() => setCreateOpen(true)}>
              新建工单
            </Button>
          )}
        </Space>
      }
    >
      <Space direction="vertical" size={16} style={{ width: "100%" }}>
        <Row gutter={[16, 16]}>
          <Col xs={12} md={6}>
            <Card hoverable onClick={() => setStatusFilter((s) => (s === "open" ? "" : "open"))} style={{ cursor: "pointer" }}>
              <Statistic title="待处理" value={counts.open} valueStyle={{ color: counts.open > 0 ? "#d97706" : undefined }} />
            </Card>
          </Col>
          <Col xs={12} md={6}>
            <Card hoverable onClick={() => setStatusFilter((s) => (s === "in_progress" ? "" : "in_progress"))} style={{ cursor: "pointer" }}>
              <Statistic title="处理中" value={counts.in_progress} valueStyle={{ color: "#4f46e5" }} />
            </Card>
          </Col>
          <Col xs={12} md={6}>
            <Card hoverable onClick={() => setPrioFilter((p) => (p === "urgent" ? "" : "urgent"))} style={{ cursor: "pointer" }}>
              <Statistic title="未解决紧急单" value={counts.urgent} valueStyle={{ color: counts.urgent > 0 ? "#dc2626" : undefined }} />
            </Card>
          </Col>
          <Col xs={12} md={6}>
            <Card hoverable onClick={() => setStatusFilter((s) => (s === "resolved" ? "" : "resolved"))} style={{ cursor: "pointer" }}>
              <Statistic title="已解决" value={counts.resolved} valueStyle={{ color: "#10b981" }} />
            </Card>
          </Col>
        </Row>

        <Card>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 12, marginBottom: 16 }}>
            <Segmented
              value={statusFilter}
              onChange={(v) => setStatusFilter(String(v))}
              options={[
                { value: "", label: "全部状态" },
                { value: "open", label: "待处理" },
                { value: "in_progress", label: "处理中" },
                { value: "resolved", label: "已解决" },
                { value: "closed", label: "已关闭" },
              ]}
            />
            <Space wrap>
              <Select
                allowClear
                placeholder="全部优先级"
                style={{ width: 130 }}
                value={prioFilter || undefined}
                onChange={(v) => setPrioFilter(v || "")}
                options={[
                  { value: "urgent", label: "紧急" },
                  { value: "high", label: "高" },
                  { value: "normal", label: "普通" },
                  { value: "low", label: "低" },
                ]}
              />
              <Input.Search
                allowClear
                placeholder="搜索工单号 / 标题 / 客户"
                style={{ width: isMobile ? "100%" : 220 }}
                value={kw}
                onChange={(e) => setKw(e.target.value)}
              />
            </Space>
          </div>

          {!list.loading && !rows.length ? (
            <Empty description="暂无服务工单" />
          ) : isMobile ? (
            <div className="ld-m-list">
              {rows.map((r: any) => {
                const sla = formatTicketSla(r, nowMs);
                return (
                  <div key={r.id} className="ld-m-card" onClick={() => setActive(r)} style={{ cursor: "pointer" }}>
                    <div className="ld-m-card-head">
                      <Space wrap size={4}>
                        <Text code style={{ fontSize: 11.5 }}>{r.ticket_no}</Text>
                        <Tag color={PRIO_META[r.priority]?.color} style={{ marginInlineEnd: 0 }}>
                          {PRIO_META[r.priority]?.label ?? r.priority}
                        </Tag>
                        <Tag color={STATUS_META[r.status]?.color} style={{ marginInlineEnd: 0 }}>
                          {STATUS_META[r.status]?.label ?? r.status}
                        </Tag>
                      </Space>
                      <Tag color={sla.color} icon={sla.overdue ? <ExclamationCircleOutlined /> : <ClockCircleOutlined />} style={{ marginInlineEnd: 0, flexShrink: 0 }}>
                        {sla.label}
                      </Tag>
                    </div>
                    <Text strong style={{ fontSize: 14 }}>{r.title}</Text>
                    <div className="ld-m-card-meta">
                      <span>客户：{r.contact_name || r.contact_phone || "未关联"}</span>
                      <span>· {r.assignee_name || "未指派"}</span>
                      <span style={{ marginLeft: "auto" }}>{fmtTime(r.created_at)}</span>
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <Table
              rowKey="id"
              loading={list.loading}
              dataSource={rows}
              scroll={{ x: 820 }}
              onRow={(r) => ({ onClick: () => setActive(r), style: { cursor: "pointer" } })}
              columns={[
                {
                  title: "工单信息",
                  width: 240,
                  render: (_, r: any) => (
                    <div style={{ minWidth: 0 }}>
                      <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                        <Text code style={{ fontSize: 11.5 }}>{r.ticket_no}</Text>
                        <Text strong>{r.title}</Text>
                        {r.source === "ai" && <Tag color="purple" style={{ marginInlineEnd: 0, fontSize: 11 }}>AI 建单</Tag>}
                      </div>
                      <div style={{ fontSize: 12, color: "#64748b", marginTop: 3 }}>
                        客户：{r.contact_name || r.contact_phone || "未关联"}
                        {Array.isArray(r.comments) && r.comments.length > 0 ? ` · 跟进 ${r.comments.length} 条` : ""}
                      </div>
                    </div>
                  ),
                },
                {
                  title: "优先级 / 状态",
                  width: 146,
                  render: (_, r: any) => (
                    <Space size={4} wrap>
                      <Tag color={PRIO_META[r.priority]?.color} style={{ marginInlineEnd: 0 }}>{PRIO_META[r.priority]?.label ?? r.priority}</Tag>
                      <Tag color={STATUS_META[r.status]?.color} style={{ marginInlineEnd: 0 }}>{STATUS_META[r.status]?.label ?? r.status}</Tag>
                    </Space>
                  ),
                },
                {
                  title: "SLA 时效",
                  width: 114,
                  render: (_, r: any) => {
                    const sla = formatTicketSla(r, nowMs);
                    return (
                      <Tag color={sla.color} icon={sla.overdue ? <ExclamationCircleOutlined /> : <ClockCircleOutlined />} style={{ marginInlineEnd: 0 }}>
                        {sla.label}
                      </Tag>
                    );
                  },
                },
                {
                  title: "指派坐席",
                  dataIndex: "assignee_name",
                  width: 110,
                  render: (v) => v || <Text type="secondary">未指派</Text>,
                },
                {
                  title: "创建时间",
                  dataIndex: "created_at",
                  width: 112,
                  render: (v) => <Text type="secondary" style={{ fontSize: 12 }}>{fmtTime(v)}</Text>,
                },
              ]}
            />
          )}
        </Card>
      </Space>

      <Modal
        open={createOpen}
        onCancel={() => setCreateOpen(false)}
        footer={null}
        title="新建服务工单"
        width={520}
        destroyOnHidden
      >
        <Form form={form} layout="vertical" initialValues={{ priority: "normal" }} onFinish={createTicket}>
          <Form.Item name="title" label="工单标题" rules={[{ required: true, message: "请输入工单标题" }]}>
            <Input placeholder="例如：核实订单 20261126001 异常拦截原因" maxLength={160} />
          </Form.Item>
          <Row gutter={12}>
            <Col span={12}>
              <Form.Item name="priority" label="优先级">
                <Select
                  options={[
                    { value: "low", label: "低" },
                    { value: "normal", label: "普通" },
                    { value: "high", label: "高" },
                    { value: "urgent", label: "紧急" },
                  ]}
                />
              </Form.Item>
            </Col>
            <Col span={12}>
              <Form.Item name="assigneeId" label="指派处理人">
                <Select allowClear placeholder="暂不指派" options={memberOpts} />
              </Form.Item>
            </Col>
          </Row>
          <Form.Item name="description" label="详细描述">
            <Input.TextArea rows={4} placeholder="记录客户诉求、关联订单或系统排查信息..." maxLength={4000} />
          </Form.Item>
          <div style={{ textAlign: "right" }}>
            <Button type="primary" htmlType="submit">
              创建工单
            </Button>
          </div>
        </Form>
      </Modal>

      <Drawer
        open={!!active}
        onClose={() => setActive(null)}
        width={540}
        title={
          active && (
            <Space>
              <Text code>{active.ticket_no}</Text>
              <span>工单详情</span>
            </Space>
          )
        }
        extra={
          active &&
          canEdit && (
            <Button
              danger
              size="small"
              icon={<DeleteOutlined />}
              onClick={() =>
                confirmDanger("确定删除该工单？", async () => {
                  await run(() => del(`/tickets/${active.id}`), "已删除");
                  setActive(null);
                  list.reload();
                })
              }
            >
              删除
            </Button>
          )
        }
      >
        {active && (
          <Space direction="vertical" size={18} style={{ width: "100%" }}>
            <div>
              <Typography.Title level={4} style={{ margin: "0 0 8px" }}>
                {active.title}
              </Typography.Title>
              <Paragraph style={{ background: "#f8fafc", padding: "12px 14px", borderRadius: 10, border: "1px solid #e2e8f0", whiteSpace: "pre-wrap", margin: 0 }}>
                {active.description || "暂无详细描述"}
              </Paragraph>
            </div>

            <Descriptions column={2} size="small" bordered>
              <Descriptions.Item label="工单状态">
                <Select
                  size="small"
                  style={{ width: 110 }}
                  disabled={!canHandle}
                  value={active.status}
                  onChange={(v) => updateTicket(active.id, { status: v })}
                  options={Object.entries(STATUS_META).map(([k, m]) => ({ value: k, label: m.label }))}
                />
              </Descriptions.Item>
              <Descriptions.Item label="优先级">
                <Select
                  size="small"
                  style={{ width: 100 }}
                  disabled={!canHandle}
                  value={active.priority}
                  onChange={(v) => updateTicket(active.id, { priority: v })}
                  options={Object.entries(PRIO_META).map(([k, m]) => ({ value: k, label: m.label }))}
                />
              </Descriptions.Item>
              <Descriptions.Item label="指派坐席">
                <Select
                  size="small"
                  allowClear
                  placeholder="未指派"
                  style={{ width: 130 }}
                  disabled={!canHandle}
                  value={active.assignee_id || undefined}
                  onChange={(v) => updateTicket(active.id, { assigneeId: v ?? null })}
                  options={memberOpts}
                />
              </Descriptions.Item>
              <Descriptions.Item label="关联客户">{active.contact_name || active.contact_phone || "-"}</Descriptions.Item>
              <Descriptions.Item label="创建时间" span={2}>
                {fmtTime(active.created_at)}
              </Descriptions.Item>
            </Descriptions>

            {active.conversation_id && (
              <Button
                icon={<MessageOutlined />}
                onClick={() => nav(`/t/${teamId}/p/${projectId}/conversations?conv=${active.conversation_id}`)}
              >
                前往关联客服会话
              </Button>
            )}

            <Card
              size="small"
              title={
                <Space>
                  <CommentOutlined />
                  <span>跟进记录（{Array.isArray(active.comments) ? active.comments.length : 0}）</span>
                </Space>
              }
            >
              <List
                size="small"
                locale={{ emptyText: "暂无内部跟进记录" }}
                dataSource={Array.isArray(active.comments) ? active.comments : []}
                renderItem={(c: any) => (
                  <List.Item style={{ paddingInline: 0 }}>
                    <div style={{ width: "100%" }}>
                      <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12, color: "#64748b", marginBottom: 4 }}>
                        <Text strong style={{ fontSize: 12.5 }}>{c.author}</Text>
                        <span>{fmtTime(c.at)}</span>
                      </div>
                      <div style={{ fontSize: 13.5, color: "#0f172a", whiteSpace: "pre-wrap" }}>{c.text}</div>
                    </div>
                  </List.Item>
                )}
              />
              {canHandle && (
                <div style={{ display: "flex", gap: 8, marginTop: 12 }}>
                  <Input.TextArea
                    autoSize={{ minRows: 1, maxRows: 3 }}
                    value={commentText}
                    onChange={(e) => setCommentText(e.target.value)}
                    placeholder="添加内部排查进展或跟进备注..."
                  />
                  <Button type="primary" icon={<SendOutlined />} onClick={addComment}>
                    记录
                  </Button>
                </div>
              )}
            </Card>

            {canHandle && active.status !== "resolved" && (
              <Button
                type="primary"
                block
                icon={<CheckCircleOutlined />}
                onClick={() => {
                  updateTicket(active.id, { status: "resolved" });
                  toast.ok("工单已标记为已解决");
                }}
              >
                标记为已解决
              </Button>
            )}
          </Space>
        )}
      </Drawer>
    </PageContainer>
  );
}
