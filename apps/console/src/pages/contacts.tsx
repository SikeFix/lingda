import { useMemo, useState } from "react";
import { useNavigate, useParams } from "react-router";
import { PageContainer } from "@ant-design/pro-components";
import { DeleteOutlined, DownloadOutlined, EditOutlined, MessageOutlined, PlusOutlined, ReloadOutlined } from "@ant-design/icons";
import { Avatar, Button, Card, Col, Drawer, Empty, Form, Grid, Input, Modal, Row, Segmented, Select, Space, Table, Tag, Typography } from "antd";
import { can } from "@lingda/shared";
import { del, get, patch, post } from "../api";
import { useTeamRole } from "./team";
import { confirmDanger, fmtTime, run, toast, useLoad } from "../ui";

const { Text } = Typography;

const LEAD_STATUS: Record<string, { label: string; color: string }> = {
  new: { label: "待跟进", color: "warning" },
  following: { label: "跟进中", color: "processing" },
  converted: { label: "已转化", color: "success" },
  closed: { label: "已关闭", color: "default" },
};

export function ContactsPage() {
  const { teamId, projectId } = useParams();
  const role = useTeamRole();
  const editable = can(role, "config.edit");
  const nav = useNavigate();
  const screens = Grid.useBreakpoint();
  const isMobile = !screens.md;
  const [kw, setKw] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [createOpen, setCreateOpen] = useState(false);
  const [editing, setEditing] = useState<any>(null);
  const [form] = Form.useForm();
  const [editForm] = Form.useForm();

  const list = useLoad(() => get<any[]>(`/projects/${projectId}/contacts`), [projectId]);

  const rows = useMemo(() => {
    const q = kw.trim().toLowerCase();
    return (list.data ?? []).filter((r) => {
      const st = r.attributes?.status || "new";
      if (statusFilter && st !== statusFilter) return false;
      if (!q) return true;
      return [r.name, r.phone, r.email, r.attributes?.company, r.attributes?.note, r.attributes?.source]
        .filter(Boolean)
        .some((v) => String(v).toLowerCase().includes(q));
    });
  }, [list.data, kw, statusFilter]);

  const openEdit = (r: any) => {
    setEditing(r);
    editForm.setFieldsValue({
      name: r.name ?? "",
      phone: r.phone ?? "",
      email: r.email ?? "",
      company: r.attributes?.company ?? "",
      status: r.attributes?.status ?? "new",
      tags: Array.isArray(r.attributes?.tags) ? r.attributes.tags : [],
      note: r.attributes?.note ?? r.attributes?.message ?? "",
    });
  };

  const createContact = async (values: any) => {
    const created = await run(() => post(`/projects/${projectId}/contacts`, values), "客户档案已创建");
    if (created) {
      setCreateOpen(false);
      form.resetFields();
      list.reload();
    }
  };

  const saveEdit = async (values: any) => {
    if (!editing) return;
    const updated = await run(() => patch(`/contacts/${editing.id}`, values), "客户资料已保存");
    if (updated) {
      setEditing(null);
      list.reload();
    }
  };

  const exportCsv = () => {
    if (!rows.length) return toast.err("暂无客户线索可导出");
    const escCsv = (v: unknown) => `"${String(v ?? "").replace(/"/g, '""')}"`;
    const header = ["姓名", "手机/微信", "邮箱", "公司", "跟进状态", "来源", "需求备注", "会话数", "最近活跃", "创建时间"];
    const lines = [
      header.map(escCsv).join(","),
      ...rows.map((r) =>
        [
          r.name ?? "",
          r.phone ?? "",
          r.email ?? "",
          r.attributes?.company ?? "",
          LEAD_STATUS[r.attributes?.status || "new"]?.label ?? "待跟进",
          r.attributes?.source ?? "对话留资",
          r.attributes?.note ?? r.attributes?.message ?? "",
          r.conversation_count ?? 0,
          r.last_active_at ?? "",
          r.created_at ?? "",
        ]
          .map(escCsv)
          .join(","),
      ),
    ];
    const blob = new Blob(["\uFEFF" + lines.join("\n")], { type: "text/csv;charset=utf-8;" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `lingda-contacts-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  const kpi = useMemo(() => {
    const all = list.data ?? [];
    return {
      total: all.length,
      leadNew: all.filter((r) => (r.attributes?.status || "new") === "new").length,
      following: all.filter((r) => r.attributes?.status === "following").length,
      converted: all.filter((r) => r.attributes?.status === "converted").length,
    };
  }, [list.data]);

  return (
    <PageContainer
      title="客户线索 CRM"
      content="汇集对话 AI 自动留资、官网商务咨询、身份验签客户及人工录入的商机线索，支持跟进状态流转与导出 CSV。"
      extra={
        <Space wrap>
          <Input.Search
            allowClear
            placeholder="搜索姓名 / 手机 / 邮箱 / 公司"
            style={{ width: isMobile ? "100%" : 210 }}
            value={kw}
            onChange={(e) => setKw(e.target.value)}
          />
          <Button icon={<ReloadOutlined />} onClick={list.reload} loading={list.loading}>
            刷新
          </Button>
          <Button icon={<DownloadOutlined />} onClick={exportCsv}>
            导出 CSV
          </Button>
          {editable && (
            <Button type="primary" icon={<PlusOutlined />} onClick={() => setCreateOpen(true)}>
              新建客户
            </Button>
          )}
        </Space>
      }
    >
      <Space direction="vertical" size={16} style={{ width: "100%" }}>
        <Row gutter={[10, 10]}>
          <Col xs={12} md={6}>
            <div className={`ld-kpi-card${statusFilter === "" ? " active" : ""}`} onClick={() => setStatusFilter("")}>
              <Text type="secondary" style={{ fontSize: 12 }}>全部客户</Text>
              <div style={{ fontSize: 22, fontWeight: 700, color: "#0f172a", marginTop: 2 }}>{kpi.total}</div>
            </div>
          </Col>
          <Col xs={12} md={6}>
            <div className={`ld-kpi-card${statusFilter === "new" ? " active" : ""}`} onClick={() => setStatusFilter((s) => (s === "new" ? "" : "new"))}>
              <Text type="secondary" style={{ fontSize: 12 }}>待跟进</Text>
              <div style={{ fontSize: 22, fontWeight: 700, color: "#d97706", marginTop: 2 }}>{kpi.leadNew}</div>
            </div>
          </Col>
          <Col xs={12} md={6}>
            <div className={`ld-kpi-card${statusFilter === "following" ? " active" : ""}`} onClick={() => setStatusFilter((s) => (s === "following" ? "" : "following"))}>
              <Text type="secondary" style={{ fontSize: 12 }}>跟进中</Text>
              <div style={{ fontSize: 22, fontWeight: 700, color: "#4f46e5", marginTop: 2 }}>{kpi.following}</div>
            </div>
          </Col>
          <Col xs={12} md={6}>
            <div className={`ld-kpi-card${statusFilter === "converted" ? " active" : ""}`} onClick={() => setStatusFilter((s) => (s === "converted" ? "" : "converted"))}>
              <Text type="secondary" style={{ fontSize: 12 }}>已转化</Text>
              <div style={{ fontSize: 22, fontWeight: 700, color: "#059669", marginTop: 2 }}>{kpi.converted}</div>
            </div>
          </Col>
        </Row>

        <Card>
          <div style={{ marginBottom: 16 }}>
            <Segmented
              value={statusFilter}
              onChange={(v) => setStatusFilter(String(v))}
              options={[
                { value: "", label: "全部客户" },
                { value: "new", label: "待跟进" },
                { value: "following", label: "跟进中" },
                { value: "converted", label: "已转化" },
                { value: "closed", label: "已关闭" },
              ]}
            />
          </div>

          {!list.loading && !rows.length ? (
            <Empty description={kw ? "没有匹配的客户线索" : "还没有客户线索"} />
          ) : isMobile ? (
            <div className="ld-m-list">
              {rows.map((r: any) => {
                const st = LEAD_STATUS[r.attributes?.status || "new"] ?? LEAD_STATUS.new;
                return (
                  <div key={r.id} className="ld-m-card">
                    <div className="ld-m-card-head">
                      <div style={{ display: "flex", alignItems: "center", gap: 10, minWidth: 0, flex: 1 }}>
                        <Avatar size={36} style={{ background: "#4f46e5", flexShrink: 0 }}>
                          {(r.name || "客").slice(0, 1)}
                        </Avatar>
                        <div style={{ minWidth: 0, flex: 1 }}>
                          <Text strong ellipsis style={{ display: "block", fontSize: 14.5 }}>
                            {r.name || "未命名访客"}
                          </Text>
                          <Text type="secondary" ellipsis style={{ display: "block", fontSize: 12 }}>
                            {r.attributes?.company || r.attributes?.note || r.attributes?.message || "访客客户"}
                          </Text>
                        </div>
                      </div>
                      <Tag color={st.color} style={{ marginInlineEnd: 0, flexShrink: 0 }}>{st.label}</Tag>
                    </div>
                    <div className="ld-m-card-meta">
                      <span>{r.phone ? <Text copyable>{r.phone}</Text> : "无手机/微信"}</span>
                      {r.email && <Text copyable type="secondary">{r.email}</Text>}
                      <Tag color="indigo" style={{ marginInlineEnd: 0 }}>{r.conversation_count ?? 0} 次会话</Tag>
                      <span style={{ marginLeft: "auto" }}>{fmtTime(r.last_active_at)}</span>
                    </div>
                    <div className="ld-m-card-actions">
                      {r.latest_conversation_id && (
                        <Button
                          size="small"
                          icon={<MessageOutlined />}
                          onClick={() => nav(`/t/${teamId}/p/${projectId}/conversations?conv=${r.latest_conversation_id}`)}
                          style={{ flex: 1 }}
                        >
                          会话
                        </Button>
                      )}
                      {editable && (
                        <Button size="small" icon={<EditOutlined />} onClick={() => openEdit(r)} style={{ flex: 1 }}>
                          编辑
                        </Button>
                      )}
                      {editable && (
                        <Button
                          size="small"
                          danger
                          icon={<DeleteOutlined />}
                          onClick={() =>
                            confirmDanger("确定删除该客户线索？", () => run(() => del(`/contacts/${r.id}`), "已删除").then(list.reload))
                          }
                        />
                      )}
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
              scroll={{ x: 860 }}
              columns={[
                {
                  title: "客户信息",
                  width: 220,
                  dataIndex: "name",
                  render: (v, r: any) => (
                    <Space size={10} align="start">
                      <Avatar size={32} style={{ background: "#4f46e5", flexShrink: 0 }}>
                        {(v || "客").slice(0, 1)}
                      </Avatar>
                      <div style={{ minWidth: 0 }}>
                        <Text strong>{v || "未命名访客"}</Text>
                        <div style={{ fontSize: 12, color: "#64748b" }}>
                          {r.attributes?.company || r.attributes?.note || r.attributes?.message || "访客客户"}
                        </div>
                        {Array.isArray(r.attributes?.tags) && r.attributes.tags.length > 0 && (
                          <div style={{ marginTop: 4 }}>
                            {r.attributes.tags.slice(0, 3).map((t: string) => (
                              <Tag key={t} style={{ fontSize: 11, marginInlineEnd: 4 }}>
                                {t}
                              </Tag>
                            ))}
                          </div>
                        )}
                      </div>
                    </Space>
                  ),
                },
                {
                  title: "联系方式",
                  width: 195,
                  render: (_, r: any) => (
                    <div style={{ fontSize: 12.5 }}>
                      <div>{r.phone ? <Text copyable>{r.phone}</Text> : <Text type="secondary">无手机/微信</Text>}</div>
                      {r.email && <div style={{ color: "#64748b" }}><Text copyable type="secondary">{r.email}</Text></div>}
                    </div>
                  ),
                },
                {
                  title: "状态 / 来源",
                  width: 120,
                  render: (_, r: any) => {
                    const st = LEAD_STATUS[r.attributes?.status || "new"] ?? LEAD_STATUS.new;
                    return (
                      <Space direction="vertical" size={2}>
                        <Tag color={st.color} style={{ marginInlineEnd: 0 }}>{st.label}</Tag>
                        <Text type="secondary" style={{ fontSize: 11 }}>{r.attributes?.source || "对话留资"}</Text>
                      </Space>
                    );
                  },
                },
                {
                  title: "互动概况",
                  width: 140,
                  render: (_, r: any) => (
                    <div style={{ fontSize: 12 }}>
                      <Tag color="indigo" style={{ marginInlineEnd: 0, marginBottom: 2 }}>{r.conversation_count ?? 0} 次会话</Tag>
                      <div style={{ color: "#64748b" }}>{fmtTime(r.last_active_at)}</div>
                    </div>
                  ),
                },
                {
                  title: "操作",
                  width: 168,
                  align: "right",
                  render: (_, r: any) => (
                    <Space size={2} style={{ whiteSpace: "nowrap" }}>
                      {r.latest_conversation_id && (
                        <Button
                          size="small"
                          type="link"
                          icon={<MessageOutlined />}
                          onClick={() => nav(`/t/${teamId}/p/${projectId}/conversations?conv=${r.latest_conversation_id}`)}
                        >
                          会话
                        </Button>
                      )}
                      {editable && (
                        <Button size="small" type="link" icon={<EditOutlined />} onClick={() => openEdit(r)}>
                          编辑
                        </Button>
                      )}
                      {editable && (
                        <Button
                          size="small"
                          type="link"
                          danger
                          icon={<DeleteOutlined />}
                          onClick={() =>
                            confirmDanger("确定删除该客户线索？", () => run(() => del(`/contacts/${r.id}`), "已删除").then(list.reload))
                          }
                        >
                          删除
                        </Button>
                      )}
                    </Space>
                  ),
                },
              ]}
            />
          )}
        </Card>
      </Space>

      <Modal open={createOpen} onCancel={() => setCreateOpen(false)} footer={null} title="新建客户档案" width={500} destroyOnHidden>
        <Form form={form} layout="vertical" initialValues={{ status: "new" }} onFinish={createContact}>
          <Form.Item name="name" label="客户姓名" rules={[{ required: true, message: "请输入客户姓名" }]}>
            <Input placeholder="例如：李先生" />
          </Form.Item>
          <Form.Item name="company" label="企业 / 组织名称">
            <Input placeholder="例如：XX 科技有限公司" />
          </Form.Item>
          <Form.Item name="phone" label="手机 / 微信号">
            <Input placeholder="手机号或微信号" />
          </Form.Item>
          <Form.Item name="email" label="邮箱">
            <Input placeholder="name@company.com" />
          </Form.Item>
          <Form.Item name="status" label="跟进状态">
            <Select options={Object.entries(LEAD_STATUS).map(([k, v]) => ({ value: k, label: v.label }))} />
          </Form.Item>
          <Form.Item name="tags" label="标签">
            <Select mode="tags" placeholder="输入标签后回车" />
          </Form.Item>
          <Form.Item name="note" label="需求备注">
            <Input.TextArea rows={3} placeholder="记录客户需求或跟进进展..." />
          </Form.Item>
          <div style={{ textAlign: "right" }}>
            <Button type="primary" htmlType="submit">
              创建客户
            </Button>
          </div>
        </Form>
      </Modal>

      <Drawer open={!!editing} onClose={() => setEditing(null)} width={460} title="编辑客户档案与跟进">
        <Form form={editForm} layout="vertical" onFinish={saveEdit}>
          <Form.Item name="name" label="客户姓名" rules={[{ required: true, message: "请填写客户姓名" }]}>
            <Input />
          </Form.Item>
          <Form.Item name="company" label="企业 / 组织名称">
            <Input />
          </Form.Item>
          <Form.Item name="phone" label="手机 / 微信号">
            <Input />
          </Form.Item>
          <Form.Item name="email" label="邮箱">
            <Input />
          </Form.Item>
          <Form.Item name="status" label="跟进状态">
            <Select options={Object.entries(LEAD_STATUS).map(([k, v]) => ({ value: k, label: v.label }))} />
          </Form.Item>
          <Form.Item name="tags" label="客户标签">
            <Select
              mode="tags"
              options={[
                { value: "VIP客户", label: "VIP客户" },
                { value: "企业私有化", label: "企业私有化" },
                { value: "高意向", label: "高意向" },
                { value: "待报价", label: "待报价" },
              ]}
            />
          </Form.Item>
          <Form.Item name="note" label="跟进备注">
            <Input.TextArea rows={4} />
          </Form.Item>
          <Button type="primary" htmlType="submit" block>
            保存客户资料
          </Button>
        </Form>
      </Drawer>
    </PageContainer>
  );
}
