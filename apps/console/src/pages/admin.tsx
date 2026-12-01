import { useEffect, useMemo, useState } from "react";
import { Link, Navigate, Route, Routes, useLocation, useNavigate } from "react-router";
import {
  ModalForm,
  PageContainer,
  ProFormDigit,
  ProFormRadio,
  ProFormSelect,
  ProFormSwitch,
  ProFormText,
  ProFormTextArea,
  ProLayout,
} from "@ant-design/pro-components";
import {
  AccountBookOutlined,
  ArrowLeftOutlined,
  AuditOutlined,
  BarChartOutlined,
  CloudServerOutlined,
  CrownOutlined,
  DashboardOutlined,
  DeploymentUnitOutlined,
  FileDoneOutlined,
  GiftOutlined,
  HomeOutlined,
  LineChartOutlined,
  LogoutOutlined,
  PhoneOutlined,
  PlusOutlined,
  ReloadOutlined,
  TeamOutlined,
  ThunderboltOutlined,
  UserOutlined,
} from "@ant-design/icons";
import {
  Button,
  Card,
  Col,
  Drawer,
  Dropdown,
  Empty,
  Form,
  Grid,
  Input,
  Progress,
  Result,
  Row,
  Segmented,
  Select,
  Space,
  Statistic,
  Switch,
  Table,
  Tabs,
  Tag,
  Tooltip,
  Typography,
} from "antd";
import { del, get, patch, post, put } from "../api";
import { useSession } from "../session";
import { ProviderManager } from "./team";
import { Loading, confirmDanger, fmtNum, fmtTime, run, useLoad } from "../ui";

const { Text } = Typography;

export function AdminPage() {
  const { me } = useSession();
  const loc = useLocation();
  const nav = useNavigate();
  const screens = Grid.useBreakpoint();
  const isMobile = !screens.md;

  useEffect(() => {
    document.title = "灵答 · 平台管理后台";
  }, []);

  if (!me) return <Loading />;
  if (!me.user) return <Navigate to="/login?next=/admin" replace />;

  if (!me.user.isPlatformAdmin) {
    return (
      <div style={{ minHeight: "100vh", display: "flex", alignItems: "center", justifyContent: "center", background: "#f8fafc" }}>
        <Result
          status="403"
          title="无平台管理员权限"
          subTitle="当前账号未开通平台管理权限，如需开通请联系超级管理员。"
          extra={
            <Button type="primary" onClick={() => nav("/console")}>
              返回业务控制台
            </Button>
          }
        />
      </div>
    );
  }

  const logout = async () => {
    const r = await post("/api/auth/logout");
    location.href = r.logoutUrl ?? "/login";
  };

  const routes = [
    { path: "/admin", name: "概览", icon: <DashboardOutlined /> },
    { path: "/admin/usage", name: "使用用量", icon: <BarChartOutlined /> },
    { path: "/admin/providers", name: "平台模型", icon: <CloudServerOutlined /> },
    { path: "/admin/embedding", name: "向量模型", icon: <DeploymentUnitOutlined /> },
    { path: "/admin/plans", name: "套餐管理", icon: <CrownOutlined /> },
    { path: "/admin/teams", name: "团队管理", icon: <TeamOutlined /> },
    { path: "/admin/users", name: "用户管理", icon: <UserOutlined /> },
    { path: "/admin/orders", name: "支付订单", icon: <AccountBookOutlined /> },
    { path: "/admin/inquiries", name: "商务线索", icon: <PhoneOutlined /> },
    { path: "/admin/invoices", name: "发票管理", icon: <FileDoneOutlined /> },
    { path: "/admin/audit-logs", name: "审计日志", icon: <AuditOutlined /> },
  ];

  const selectedKey =
    routes.find((r) => loc.pathname === r.path)?.path ??
    routes
      .filter((r) => r.path !== "/admin" && loc.pathname.startsWith(`${r.path}/`))
      .sort((a, b) => b.path.length - a.path.length)[0]?.path ??
    "/admin";

  return (
    <ProLayout
      layout="mix"
      contentWidth="Fluid"
      siderWidth={224}
      fixSiderbar
      title={isMobile ? "灵答管理" : "灵答 · 平台管理"}
      logo="/logo.png"
      onMenuHeaderClick={() => nav("/admin")}
      location={{ pathname: loc.pathname }}
      route={{ path: "/admin", routes }}
      menuProps={{ selectedKeys: [selectedKey] }}
      menuItemRender={(item, dom) => (item.path ? <Link to={item.path}>{dom}</Link> : dom)}
      token={{
        sider: {
          colorMenuBackground: "#ffffff",
          colorTextMenuSelected: "#4F46E5",
          colorBgMenuItemSelected: "#EEF2FF",
        },
        header: {
          colorBgHeader: "#ffffff",
        },
        pageContainer: {
          paddingInlinePageContainerContent: isMobile ? 12 : 28,
          paddingBlockPageContainerContent: isMobile ? 12 : 20,
        },
      }}
      actionsRender={() => [
        <Button key="console" size={isMobile ? "small" : "middle"} icon={<ArrowLeftOutlined />} onClick={() => nav("/console")}>
          {isMobile ? "控制台" : "返回业务控制台"}
        </Button>,
      ]}
      avatarProps={{
        src: me.user.avatar || undefined,
        icon: <UserOutlined />,
        title: isMobile ? undefined : me.user.nickname || "管理员",
        size: "small",
        render: (_, dom) => (
          <Dropdown
            menu={{
              items: [
                { key: "console", icon: <ArrowLeftOutlined />, label: "业务控制台", onClick: () => nav("/console") },
                { key: "home", icon: <HomeOutlined />, label: "返回官网", onClick: () => nav("/") },
                { type: "divider" },
                { key: "logout", icon: <LogoutOutlined />, label: "退出登录", danger: true, onClick: logout },
              ],
            }}
          >
            {dom}
          </Dropdown>
        ),
      }}
    >
      <div style={{ width: "100%" }}>
        <Routes>
          <Route index element={<Overview />} />
          <Route path="usage" element={<UsageAnalytics />} />
          <Route
            path="providers"
            element={
              <ProviderManager
                basePath="/admin/providers"
                title="平台模型"
                desc="平台统一提供给所有团队使用的模型供应商与可用模型列表，按团队套餐额度计量。"
              />
            }
          />
          <Route path="embedding" element={<EmbeddingSettings />} />
          <Route path="plans" element={<Plans />} />
          <Route path="teams" element={<Teams />} />
          <Route path="users" element={<Users />} />
          <Route path="orders" element={<Orders />} />
          <Route path="inquiries" element={<InquiriesAdmin />} />
          <Route path="invoices" element={<InvoicesAdmin />} />
          <Route path="audit-logs" element={<AuditLogs />} />
        </Routes>
      </div>
    </ProLayout>
  );
}

/* ---------- 通用柱状趋势图组件 ---------- */

function DailyBarChart({
  data,
  valueKey,
  unit = "Token",
  color = "#4F46E5",
  height = 170,
}: {
  data: any[];
  valueKey: string;
  unit?: string;
  color?: string;
  height?: number;
}) {
  if (!data?.length) return <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无趋势数据" />;
  const maxVal = Math.max(1, ...data.map((d) => Number(d[valueKey] ?? 0)));
  const midIdx = Math.floor(data.length / 2);

  return (
    <div>
      <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12, color: "#94a3b8", marginBottom: 8 }}>
        <span>峰值：{fmtNum(maxVal)} {unit}</span>
        <span>共 {data.length} 天</span>
      </div>
      <div
        style={{
          height,
          display: "flex",
          alignItems: "flex-end",
          gap: data.length > 40 ? 2 : 6,
          padding: "10px 6px 4px",
          background: "#f8fafc",
          borderRadius: 10,
          border: "1px solid #eef2f7",
        }}
      >
        {data.map((d) => {
          const val = Number(d[valueKey] ?? 0);
          const pct = val > 0 ? Math.max(4, Math.round((val / maxVal) * 100)) : 2;
          return (
            <Tooltip
              key={d.full_date || d.date}
              title={
                <div style={{ fontSize: 12 }}>
                  <div>{d.full_date || d.date}</div>
                  <div>
                    {unit}：{fmtNum(val)}
                  </div>
                  {d.conversations !== undefined && <div>会话：{d.conversations}</div>}
                </div>
              }
            >
              <div
                style={{
                  flex: 1,
                  height: "100%",
                  display: "flex",
                  alignItems: "flex-end",
                  cursor: "pointer",
                }}
              >
                <div
                  style={{
                    width: "100%",
                    height: `${pct}%`,
                    minHeight: val > 0 ? 4 : 2,
                    borderRadius: "4px 4px 2px 2px",
                    background: val > 0 ? color : "#e2e8f0",
                    opacity: val > 0 ? 0.92 : 0.6,
                    transition: "height .25s ease, opacity .2s ease",
                  }}
                />
              </div>
            </Tooltip>
          );
        })}
      </div>
      <div style={{ display: "flex", justifyContent: "space-between", fontSize: 11, color: "#94a3b8", marginTop: 6 }}>
        <span>{data[0]?.date}</span>
        <span>{data[midIdx]?.date}</span>
        <span>{data[data.length - 1]?.date}</span>
      </div>
    </div>
  );
}

/* ---------- 1. 概览 ---------- */

function Overview() {
  const s = useLoad(() => get<any>("/admin/overview"), []);
  const items = s.data
    ? [
        ["注册用户", s.data.users],
        ["团队数量", s.data.teams],
        ["项目总数", s.data.projects],
        ["24h 会话", s.data.conversations_24h],
        ["24h Token", fmtNum(s.data.tokens_24h)],
        ["本月计费 Token", fmtNum(s.data.billable_tokens_month)],
        ["本月营收", `¥${(Number(s.data.revenue_month_fen) / 100).toFixed(2)}`],
        ["累计营收", `¥${(Number(s.data.revenue_fen) / 100).toFixed(2)}`],
        ["待跟进线索", s.data.pending_inquiries ?? 0],
        ["待开具发票", s.data.pending_invoices ?? 0],
      ]
    : [];

  return (
    <PageContainer title="平台概览" content="查看全平台运行规模、近 14 天 Token 消耗趋势及团队额度排行。">
      {!s.data ? (
        <Loading />
      ) : (
        <Space direction="vertical" size={20} style={{ width: "100%" }}>
          <Row gutter={[16, 16]}>
            {items.map(([k, v]) => (
              <Col xs={12} sm={8} lg={6} key={k as string}>
                <Card>
                  <Statistic title={k} value={v} />
                </Card>
              </Col>
            ))}
          </Row>

          <Row gutter={[16, 16]}>
            <Col xs={24} lg={13}>
              <Card title="近 14 天每日 Token 消耗" extra={<Text type="secondary">总消耗 {fmtNum(s.data.tokens_month)}（本月）</Text>}>
                <DailyBarChart data={s.data.daily ?? []} valueKey="tokens" unit="LLM Token" />
              </Card>
            </Col>
            <Col xs={24} lg={11}>
              <Card title="本月团队用量 Top 10" extra={<Link to="/admin/usage">查看全部用量 →</Link>}>
                <Table
                  size="small"
                  rowKey="team_id"
                  pagination={false}
                  dataSource={s.data.top_teams ?? []}
                  columns={[
                    { title: "团队", dataIndex: "team_name", ellipsis: true, render: (v) => <Text strong>{v}</Text> },
                    { title: "套餐", dataIndex: "plan_name", width: 88, render: (v, r: any) => <Tag color="indigo">{v || r.plan}</Tag> },
                    {
                      title: "本月额度",
                      width: 170,
                      render: (_, r: any) => {
                        const used = Number(r.billable_tokens || 0);
                        const quota = Number(r.monthly_tokens || 0);
                        const pct = quota > 0 ? Math.min(100, Math.round((used / quota) * 100)) : 0;
                        return (
                          <div>
                            <div style={{ fontSize: 12 }}>
                              {fmtNum(used)} / {quota > 0 ? fmtNum(quota) : "不限"}
                            </div>
                            {quota > 0 && <Progress percent={pct} size="small" showInfo={false} status={pct >= 90 ? "exception" : "active"} />}
                          </div>
                        );
                      },
                    },
                  ]}
                />
              </Card>
            </Col>
          </Row>
        </Space>
      )}
    </PageContainer>
  );
}

/* ---------- 2. 使用用量 ---------- */

const USAGE_KIND: Record<string, { color: string; label: string }> = {
  llm_tokens: { color: "indigo", label: "LLM Token" },
  embedding_tokens: { color: "cyan", label: "向量 Token" },
  tool_call: { color: "purple", label: "工具调用" },
  sandbox_seconds: { color: "orange", label: "沙箱耗时" },
};

function UsageAnalytics() {
  const [days, setDays] = useState<number>(30);
  const [teamId, setTeamId] = useState<string>("");
  const [chartMetric, setChartMetric] = useState<"tokens" | "tool_calls">("tokens");
  const teams = useLoad(() => get<any[]>("/admin/teams"), []);
  const data = useLoad(
    () => get<any>(`/admin/usage?days=${days}${teamId ? `&teamId=${teamId}` : ""}`),
    [days, teamId],
  );

  const s = data.data?.summary;
  const teamOptions = useMemo(
    () => [{ value: "", label: "全部团队" }, ...(teams.data ?? []).map((t) => ({ value: t.id, label: t.name }))],
    [teams.data],
  );

  return (
    <PageContainer
      title="使用用量统计"
      content="按时间范围与团队筛选查看 LLM Token（含平台计费与自有 Key）、工具调用次数及原始流水。"
      extra={
        <Space wrap>
          <Segmented
            value={days}
            onChange={(v) => setDays(Number(v))}
            options={[
              { label: "近 7 天", value: 7 },
              { label: "近 30 天", value: 30 },
              { label: "近 90 天", value: 90 },
            ]}
          />
          <Select
            showSearch
            optionFilterProp="label"
            style={{ width: 200 }}
            value={teamId}
            onChange={setTeamId}
            options={teamOptions}
          />
          <Button icon={<ReloadOutlined />} onClick={data.reload} loading={data.loading}>
            刷新
          </Button>
        </Space>
      }
    >
      {!data.data ? (
        <Loading />
      ) : (
        <Space direction="vertical" size={20} style={{ width: "100%" }}>
          <Row gutter={[16, 16]}>
            <Col xs={12} md={6}>
              <Card>
                <Statistic title={`近 ${days} 天总 LLM Token`} value={fmtNum(s?.total_llm_tokens)} />
              </Card>
            </Col>
            <Col xs={12} md={6}>
              <Card>
                <Statistic title="平台模型计费 Token" value={fmtNum(s?.billable_llm_tokens)} />
              </Card>
            </Col>
            <Col xs={12} md={6}>
              <Card>
                <Statistic title="团队自有 Key Token" value={fmtNum(s?.byok_llm_tokens)} />
              </Card>
            </Col>
            <Col xs={12} md={6}>
              <Card>
                <Statistic
                  title="工具调用 / 向量 Token"
                  value={`${fmtNum(s?.tool_calls)} 次`}
                  suffix={<Text type="secondary" style={{ fontSize: 12 }}>/ {fmtNum(s?.embedding_tokens)}</Text>}
                />
              </Card>
            </Col>
          </Row>

          <Card
            title={`近 ${days} 天每日用量趋势`}
            extra={
              <Segmented
                size="small"
                value={chartMetric}
                onChange={(v) => setChartMetric(v as "tokens" | "tool_calls")}
                options={[
                  { label: "LLM Token", value: "tokens" },
                  { label: "工具调用", value: "tool_calls" },
                ]}
              />
            }
          >
            <DailyBarChart
              data={data.data.daily ?? []}
              valueKey={chartMetric}
              unit={chartMetric === "tokens" ? "LLM Token" : "工具调用"}
              color={chartMetric === "tokens" ? "#4F46E5" : "#0ea5e9"}
              height={190}
            />
          </Card>

          <Card>
            <Tabs
              items={[
                {
                  key: "by_team",
                  label: "按团队汇总",
                  children: (
                    <Table
                      rowKey="team_id"
                      loading={data.loading}
                      dataSource={data.data.by_team ?? []}
                      scroll={{ x: 920 }}
                      columns={[
                        { title: "团队", dataIndex: "team_name", render: (v) => <Text strong>{v}</Text> },
                        { title: "套餐", dataIndex: "plan_name", render: (v, r: any) => <Tag color="indigo">{v || r.plan_id}</Tag> },
                        { title: "总 LLM Token", dataIndex: "total_llm_tokens", render: fmtNum },
                        { title: "平台计费 Token", dataIndex: "billable_llm_tokens", render: fmtNum },
                        { title: "自有 Key Token", dataIndex: "byok_llm_tokens", render: fmtNum },
                        { title: "工具调用", dataIndex: "tool_calls", render: fmtNum },
                        {
                          title: "本月额度占用",
                          width: 200,
                          render: (_, r: any) => {
                            const used = Number(r.billable_month || 0);
                            const quota = Number(r.monthly_tokens || 0);
                            const pct = quota > 0 ? Math.min(100, Math.round((used / quota) * 100)) : 0;
                            return (
                              <div>
                                <div style={{ fontSize: 12 }}>
                                  {fmtNum(used)} / {quota > 0 ? fmtNum(quota) : "不限"}
                                </div>
                                {quota > 0 && <Progress percent={pct} size="small" showInfo={false} status={pct >= 90 ? "exception" : "active"} />}
                              </div>
                            );
                          },
                        },
                      ]}
                    />
                  ),
                },
                {
                  key: "recent",
                  label: "用量流水明细（最近 100 条）",
                  children: (
                    <Table
                      rowKey="id"
                      loading={data.loading}
                      dataSource={data.data.recent ?? []}
                      scroll={{ x: 880 }}
                      columns={[
                        { title: "时间", dataIndex: "created_at", width: 150, render: fmtTime },
                        { title: "团队", dataIndex: "team_name", width: 150, render: (v) => v || "-" },
                        { title: "项目", dataIndex: "project_name", width: 140, render: (v) => v || "-" },
                        {
                          title: "类型",
                          dataIndex: "kind",
                          width: 120,
                          render: (v) => {
                            const k = USAGE_KIND[v] ?? { color: "default", label: v };
                            return <Tag color={k.color}>{k.label}</Tag>;
                          },
                        },
                        {
                          title: "数量",
                          dataIndex: "quantity",
                          width: 120,
                          render: (v: number) =>
                            Number(v) < 0 ? (
                              <Tag color="success">赠送 +{fmtNum(Math.abs(Number(v)))}</Tag>
                            ) : (
                              <Text>{fmtNum(v)}</Text>
                            ),
                        },
                        {
                          title: "计费",
                          dataIndex: "billable",
                          width: 90,
                          render: (v) => (v ? <Tag color="blue">平台计费</Tag> : <Tag>自有 Key</Tag>),
                        },
                        {
                          title: "备注/来源",
                          dataIndex: "meta",
                          ellipsis: true,
                          render: (m: any) =>
                            m?.source === "admin_grant" ? (
                              <Text type="success">管理员调整{m.reason ? `：${m.reason}` : ""}</Text>
                            ) : (
                              <Text type="secondary">{m && Object.keys(m).length ? JSON.stringify(m) : "-"}</Text>
                            ),
                        },
                      ]}
                    />
                  ),
                },
              ]}
            />
          </Card>
        </Space>
      )}
    </PageContainer>
  );
}

/* ---------- 3. 向量模型 ---------- */

function EmbeddingSettings() {
  const providers = useLoad(() => get<any[]>("/admin/providers"), []);
  const current = useLoad(() => get("/admin/settings/embedding"), []);
  const [form] = Form.useForm();

  useEffect(() => {
    form.setFieldsValue({ credentialId: "", model: "", dims: 1024, ...(current.data ?? {}) });
  }, [current.data, form]);

  return (
    <PageContainer title="向量模型配置" content="用于知识库语义检索（维度 1024），未启用时自动回退关键词相似度检索。">
      <Card>
        <Form
          form={form}
          layout="vertical"
          style={{ maxWidth: 520 }}
          onFinish={(v) => run(() => put("/admin/settings/embedding", v), "已保存")}
        >
          <Form.Item name="credentialId" label="使用的平台供应商">
            <Select options={[{ value: "", label: "不启用" }, ...(providers.data ?? []).map((p) => ({ value: p.id, label: p.name }))]} />
          </Form.Item>
          <Form.Item name="model" label="模型 ID" extra="例如 text-embedding-v3、BAAI/bge-m3">
            <Input />
          </Form.Item>
          <Form.Item name="dims" label="向量维度">
            <Input disabled />
          </Form.Item>
          <Button type="primary" htmlType="submit">
            保存配置
          </Button>
        </Form>
      </Card>
    </PageContainer>
  );
}

/* ---------- 4. 套餐管理 ---------- */

function Plans() {
  const list = useLoad(() => get<any[]>("/admin/plans"), []);
  const [modalMode, setModalMode] = useState<"create" | "edit" | null>(null);
  const [editId, setEditId] = useState<string>("");
  const [form] = Form.useForm();

  const openCreate = () => {
    setModalMode("create");
    setEditId("");
    form.resetFields();
    form.setFieldsValue({
      id: "",
      name: "",
      price_fen: 9900,
      period_days: 30,
      monthly_tokens: 5000000,
      max_projects: 10,
      sort: ((list.data ?? []).length || 0) + 1,
      featuresText: "",
      enabled: true,
    });
  };

  const openEdit = (p: any) => {
    setModalMode("edit");
    setEditId(p.id);
    form.setFieldsValue({ ...p, featuresText: (p.features ?? []).join("\n") });
  };

  return (
    <PageContainer
      title="套餐管理"
      content="新建、编辑或删除订阅套餐（价格单位为分，修改后对新订单生效；已有团队或订单的套餐请停用）。"
      extra={
        <Button type="primary" icon={<PlusOutlined />} onClick={openCreate}>
          新建套餐
        </Button>
      }
    >
      <Card>
        <Table
          rowKey="id"
          loading={list.loading}
          dataSource={list.data ?? []}
          pagination={false}
          columns={[
            { title: "排序", dataIndex: "sort", width: 70 },
            { title: "ID", dataIndex: "id", render: (v) => <Text code>{v}</Text> },
            { title: "名称", dataIndex: "name", render: (v) => <Text strong>{v}</Text> },
            { title: "价格", dataIndex: "price_fen", render: (v) => `¥${(v / 100).toFixed(2)}` },
            { title: "周期", dataIndex: "period_days", render: (v) => `${v} 天` },
            { title: "Token/月", dataIndex: "monthly_tokens", render: fmtNum },
            { title: "项目上限", dataIndex: "max_projects" },
            { title: "状态", dataIndex: "enabled", render: (v) => (v ? <Tag color="success">启用</Tag> : <Tag>停用</Tag>) },
            {
              title: "操作",
              align: "right",
              width: 140,
              render: (_, p: any) => (
                <Space size={4}>
                  <Button size="small" onClick={() => openEdit(p)}>
                    编辑
                  </Button>
                  {p.id !== "free" && (
                    <Button
                      size="small"
                      danger
                      onClick={() =>
                        confirmDanger(`确定删除套餐「${p.name}」？`, () =>
                          run(() => del(`/admin/plans/${p.id}`), "已删除").then(list.reload),
                        )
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

        <ModalForm
          form={form}
          open={modalMode !== null}
          title={modalMode === "create" ? "新建套餐" : `编辑套餐 ${editId}`}
          onOpenChange={(v) => !v && setModalMode(null)}
          onFinish={async (v) => {
            const targetId = modalMode === "create" ? String(v.id ?? "").trim() : editId;
            const ok = await run(
              () =>
                put(`/admin/plans/${targetId}`, {
                  name: v.name,
                  priceFen: v.price_fen,
                  periodDays: v.period_days,
                  monthlyTokens: Number(v.monthly_tokens),
                  maxProjects: v.max_projects,
                  sort: Number(v.sort ?? 0),
                  features: String(v.featuresText ?? "")
                    .split("\n")
                    .map((s) => s.trim())
                    .filter(Boolean),
                  enabled: Boolean(v.enabled),
                }),
              "已保存",
            );
            if (ok) {
              setModalMode(null);
              list.reload();
              return true;
            }
            return false;
          }}
        >
          {modalMode === "create" && (
            <ProFormText
              name="id"
              label="套餐 ID"
              placeholder="例如 starter、enterprise_vip"
              rules={[
                { required: true, message: "请输入套餐 ID" },
                { pattern: /^[a-zA-Z0-9_-]{1,32}$/, message: "仅支持字母、数字、下划线或连字符" },
              ]}
            />
          )}
          <ProFormText name="name" label="名称" rules={[{ required: true }]} />
          <Row gutter={12}>
            <Col span={6}>
              <ProFormDigit name="price_fen" label="价格（分）" min={0} fieldProps={{ precision: 0 }} />
            </Col>
            <Col span={6}>
              <ProFormDigit name="period_days" label="周期（天）" min={1} fieldProps={{ precision: 0 }} />
            </Col>
            <Col span={6}>
              <ProFormDigit name="max_projects" label="项目上限" min={1} fieldProps={{ precision: 0 }} />
            </Col>
            <Col span={6}>
              <ProFormDigit name="sort" label="排序" fieldProps={{ precision: 0 }} />
            </Col>
          </Row>
          <ProFormDigit name="monthly_tokens" label="每月 Token" min={0} fieldProps={{ precision: 0 }} />
          <ProFormTextArea name="featuresText" label="卖点（每行一个）" />
          <ProFormSwitch name="enabled" label="启用" />
        </ModalForm>
      </Card>
    </PageContainer>
  );
}

/* ---------- 5. 团队管理（含发放套餐、调整额度、用量抽屉） ---------- */

function Teams() {
  const list = useLoad(() => get<any[]>("/admin/teams"), []);
  const plans = useLoad(() => get<any[]>("/admin/plans"), []);
  const [kw, setKw] = useState("");
  const [grantTarget, setGrantTarget] = useState<any>(null);
  const [quotaTarget, setQuotaTarget] = useState<any>(null);
  const [usageTarget, setUsageTarget] = useState<any>(null);
  const [grantForm] = Form.useForm();
  const [quotaForm] = Form.useForm();

  const planIdWatch = Form.useWatch("planId", grantForm);
  const permanentWatch = Form.useWatch("permanent", grantForm);
  const quotaModeWatch = Form.useWatch("mode", quotaForm);

  const filtered = useMemo(() => {
    const q = kw.trim().toLowerCase();
    const rows = list.data ?? [];
    if (!q) return rows;
    return rows.filter((t) => String(t.name).toLowerCase().includes(q) || String(t.id).toLowerCase().includes(q));
  }, [list.data, kw]);

  const openGrant = (t: any) => {
    setGrantTarget(t);
    grantForm.setFieldsValue({
      planId: t.plan || "pro",
      mode: "replace",
      durationDays: 30,
      permanent: false,
      reason: "",
    });
  };

  const openQuota = (t: any) => {
    setQuotaTarget(t);
    quotaForm.setFieldsValue({
      mode: "bonus",
      tokens: 1000000,
      reason: "",
    });
  };

  return (
    <PageContainer
      title="团队管理"
      content="查看全平台入驻团队及本月额度消耗，支持管理员手动发放/续期套餐、赠送或清零本月额度。"
      extra={
        <Space>
          <Input.Search
            allowClear
            placeholder="搜索团队名称"
            style={{ width: 220 }}
            value={kw}
            onChange={(e) => setKw(e.target.value)}
          />
          <Button icon={<ReloadOutlined />} onClick={list.reload} loading={list.loading}>
            刷新
          </Button>
        </Space>
      }
    >
      <Card>
        <Table
          rowKey="id"
          loading={list.loading}
          dataSource={filtered}
          scroll={{ x: 1080 }}
          columns={[
            {
              title: "团队",
              dataIndex: "name",
              width: 170,
              render: (v, r: any) => (
                <div>
                  <Text strong>{v}</Text>
                  <div style={{ fontSize: 11, color: "#94a3b8" }}>{fmtTime(r.created_at)} 创建</div>
                </div>
              ),
            },
            {
              title: "当前套餐 / 到期时间",
              width: 185,
              render: (_, r: any) => {
                const expired = r.plan !== "free" && r.current_period_end && new Date(r.current_period_end) < new Date();
                return (
                  <Space direction="vertical" size={2}>
                    <Tag color={expired ? "error" : "indigo"}>{r.plan_name || r.plan}</Tag>
                    <Text type={expired ? "danger" : "secondary"} style={{ fontSize: 12 }}>
                      {r.plan === "free"
                        ? "免费版"
                        : r.current_period_end
                          ? `${expired ? "已过期 " : ""}${fmtTime(r.current_period_end)}`
                          : "永久有效"}
                    </Text>
                  </Space>
                );
              },
            },
            {
              title: "本月额度消耗",
              width: 210,
              render: (_, r: any) => {
                const used = Number(r.billable_tokens_month || 0);
                const quota = Number(r.monthly_tokens || 0);
                const pct = quota > 0 ? Math.min(100, Math.round((used / quota) * 100)) : 0;
                return (
                  <div>
                    <div style={{ fontSize: 12, display: "flex", justifyContent: "space-between" }}>
                      <span>{fmtNum(used)}</span>
                      <Text type="secondary">/ {quota > 0 ? fmtNum(quota) : "不限"}</Text>
                    </div>
                    {quota > 0 && <Progress percent={pct} size="small" showInfo={false} status={pct >= 90 ? "exception" : "active"} />}
                    <div style={{ fontSize: 11, color: "#94a3b8" }}>总 LLM：{fmtNum(r.tokens_month)}</div>
                  </div>
                );
              },
            },
            {
              title: "规模",
              width: 140,
              render: (_, r: any) => (
                <div style={{ fontSize: 12, color: "#475569" }}>
                  <div>成员 {r.members} · 项目 {r.projects}/{r.max_projects}</div>
                  <div>客服 {r.agents} · 本月会话 {r.conversations_month}</div>
                </div>
              ),
            },
            {
              title: "操作",
              fixed: "right",
              width: 255,
              render: (_, r: any) => (
                <Space size={6} wrap>
                  <Button size="small" type="primary" ghost icon={<CrownOutlined />} onClick={() => openGrant(r)}>
                    发放套餐
                  </Button>
                  <Button size="small" icon={<GiftOutlined />} onClick={() => openQuota(r)}>
                    调额度
                  </Button>
                  <Button size="small" icon={<LineChartOutlined />} onClick={() => setUsageTarget(r)}>
                    用量
                  </Button>
                </Space>
              ),
            },
          ]}
        />
      </Card>

      <ModalForm
        form={grantForm}
        open={grantTarget !== null}
        title={grantTarget ? `发放/修改套餐 · ${grantTarget.name}` : "发放套餐"}
        onOpenChange={(v) => !v && setGrantTarget(null)}
        onFinish={async (v) => {
          const ok = await run(
            () =>
              post(`/admin/teams/${grantTarget.id}/grant-plan`, {
                planId: v.planId,
                mode: v.mode,
                durationDays: Number(v.durationDays || 30),
                permanent: Boolean(v.permanent),
                reason: v.reason,
              }),
            "套餐已发放",
          );
          if (ok) {
            setGrantTarget(null);
            list.reload();
            return true;
          }
          return false;
        }}
      >
        <ProFormSelect
          name="planId"
          label="目标套餐"
          rules={[{ required: true }]}
          options={(plans.data ?? []).map((p) => ({
            value: p.id,
            label: `${p.name}（${fmtNum(p.monthly_tokens)} Token/月 · ¥${(p.price_fen / 100).toFixed(2)}）`,
          }))}
        />
        {planIdWatch !== "free" && (
          <>
            <ProFormRadio.Group
              name="mode"
              label="生效方式"
              options={[
                { label: "立即覆盖当前到期时间", value: "replace" },
                { label: "同套餐顺延累加时长", value: "extend" },
              ]}
            />
            <ProFormSwitch name="permanent" label="永久有效（不设到期时间）" />
            {!permanentWatch && (
              <Form.Item label="有效天数">
                <Space direction="vertical" style={{ width: "100%" }}>
                  <ProFormDigit noStyle name="durationDays" min={1} max={3650} fieldProps={{ precision: 0, addonAfter: "天" }} />
                  <Space size={6}>
                    {[30, 90, 180, 365].map((d) => (
                      <Button key={d} size="small" onClick={() => grantForm.setFieldValue("durationDays", d)}>
                        {d} 天
                      </Button>
                    ))}
                  </Space>
                </Space>
              </Form.Item>
            )}
          </>
        )}
        <ProFormText name="reason" label="备注原因（写入审计日志）" placeholder="例如：商务合作赠送、活动兑换" />
      </ModalForm>

      <ModalForm
        form={quotaForm}
        open={quotaTarget !== null}
        title={quotaTarget ? `调整本月额度 · ${quotaTarget.name}` : "调整本月额度"}
        onOpenChange={(v) => !v && setQuotaTarget(null)}
        onFinish={async (v) => {
          const ok = await run(
            () =>
              post(`/admin/teams/${quotaTarget.id}/adjust-quota`, {
                mode: v.mode,
                tokens: v.mode === "bonus" ? Number(v.tokens) : undefined,
                reason: v.reason,
              }),
            "额度调整成功",
          );
          if (ok) {
            setQuotaTarget(null);
            list.reload();
            return true;
          }
          return false;
        }}
      >
        <ProFormRadio.Group
          name="mode"
          label="调整方式"
          options={[
            { label: "赠送本月可用 Token 额度（扣减已用量）", value: "bonus" },
            { label: "清零本月已用计费 Token", value: "reset" },
          ]}
        />
        {quotaModeWatch !== "reset" && (
          <Form.Item label="赠送 Token 数量">
            <Space direction="vertical" style={{ width: "100%" }}>
              <ProFormDigit noStyle name="tokens" min={1} max={1000000000} fieldProps={{ precision: 0 }} />
              <Space size={6}>
                {[
                  ["100万", 1000000],
                  ["500万", 5000000],
                  ["1000万", 10000000],
                ].map(([label, val]) => (
                  <Button key={label as string} size="small" onClick={() => quotaForm.setFieldValue("tokens", val)}>
                    +{label}
                  </Button>
                ))}
              </Space>
            </Space>
          </Form.Item>
        )}
        <ProFormText name="reason" label="调整原因（写入审计日志）" placeholder="例如：体验额度补偿" />
      </ModalForm>

      <TeamUsageDrawer team={usageTarget} onClose={() => setUsageTarget(null)} />
    </PageContainer>
  );
}

function TeamUsageDrawer({ team, onClose }: { team: any; onClose: () => void }) {
  const detail = useLoad(
    () => (team ? get<any>(`/admin/teams/${team.id}/usage`) : Promise.resolve(null)),
    [team?.id],
  );

  return (
    <Drawer
      open={team !== null}
      onClose={onClose}
      width={760}
      title={team ? `团队用量详情 · ${team.name}` : "团队用量详情"}
    >
      {!detail.data ? (
        <Loading />
      ) : (
        <Space direction="vertical" size={16} style={{ width: "100%" }}>
          <Row gutter={12}>
            <Col span={8}>
              <Card size="small">
                <Statistic title="当前套餐" value={detail.data.quota.planName} />
              </Card>
            </Col>
            <Col span={8}>
              <Card size="small">
                <Statistic title="本月已用计费 Token" value={fmtNum(detail.data.quota.usedTokens)} />
              </Card>
            </Col>
            <Col span={8}>
              <Card size="small">
                <Statistic
                  title="套餐月额度"
                  value={detail.data.quota.monthlyTokens > 0 ? fmtNum(detail.data.quota.monthlyTokens) : "不限"}
                />
              </Card>
            </Col>
          </Row>

          <Card size="small" title="近 30 天每日 LLM Token">
            <DailyBarChart data={detail.data.daily ?? []} valueKey="tokens" unit="LLM Token" height={150} />
          </Card>

          <Card size="small" title="近 30 天各项目消耗分布">
            <Table
              size="small"
              rowKey={(r: any) => r.project_id ?? "none"}
              pagination={false}
              dataSource={detail.data.by_project ?? []}
              columns={[
                { title: "项目", dataIndex: "project_name" },
                { title: "总 LLM Token", dataIndex: "total_llm_tokens", render: fmtNum },
                { title: "平台计费 Token", dataIndex: "billable_llm_tokens", render: fmtNum },
                { title: "工具调用", dataIndex: "tool_calls", render: fmtNum },
              ]}
            />
          </Card>

          <Card size="small" title="最近 50 条用量流水">
            <Table
              size="small"
              rowKey="id"
              pagination={{ pageSize: 10 }}
              dataSource={detail.data.recent ?? []}
              columns={[
                { title: "时间", dataIndex: "created_at", width: 135, render: fmtTime },
                {
                  title: "类型",
                  dataIndex: "kind",
                  render: (v) => {
                    const k = USAGE_KIND[v] ?? { color: "default", label: v };
                    return <Tag color={k.color}>{k.label}</Tag>;
                  },
                },
                {
                  title: "数量",
                  dataIndex: "quantity",
                  render: (v: number) =>
                    Number(v) < 0 ? (
                      <Tag color="success">
                        <ThunderboltOutlined /> +{fmtNum(Math.abs(Number(v)))}
                      </Tag>
                    ) : (
                      fmtNum(v)
                    ),
                },
                { title: "项目", dataIndex: "project_name", render: (v) => v || "-" },
                {
                  title: "说明",
                  dataIndex: "meta",
                  ellipsis: true,
                  render: (m: any) =>
                    m?.source === "admin_grant" ? (
                      <Text type="success">管理员调整{m.reason ? `：${m.reason}` : ""}</Text>
                    ) : (
                      <Text type="secondary">-</Text>
                    ),
                },
              ]}
            />
          </Card>
        </Space>
      )}
    </Drawer>
  );
}

/* ---------- 6. 用户管理 ---------- */

function Users() {
  const list = useLoad(() => get<any[]>("/admin/users"), []);
  return (
    <PageContainer title="用户管理" content="管理全平台用户账号及平台超级管理员授权。">
      <Card>
        <Table
          rowKey="id"
          loading={list.loading}
          dataSource={list.data ?? []}
          columns={[
            { title: "用户", dataIndex: "nickname", render: (v) => v || "-" },
            { title: "账号标识", dataIndex: "sso_sub", render: (v) => <Text code>{v}</Text> },
            {
              title: "平台管理员",
              dataIndex: "is_platform_admin",
              render: (v, u: any) => (
                <Switch
                  checked={v}
                  onChange={(val) =>
                    run(() => patch(`/admin/users/${u.id}`, { isPlatformAdmin: val }), "已更新").then(list.reload)
                  }
                />
              ),
            },
            { title: "注册时间", dataIndex: "created_at", render: fmtTime },
            { title: "最近登录", dataIndex: "last_login_at", render: fmtTime },
          ]}
        />
      </Card>
    </PageContainer>
  );
}

/* ---------- 7. 支付订单 ---------- */

const ORDER_STATUS: Record<string, { color: string; label: string }> = {
  paid: { color: "success", label: "已支付" },
  pending: { color: "processing", label: "待支付" },
  closed: { color: "default", label: "已关闭" },
  failed: { color: "error", label: "失败" },
};

function Orders() {
  const list = useLoad(() => get<any[]>("/admin/orders"), []);
  return (
    <PageContainer title="支付订单" content="最近 100 条订阅充值订单及支付状态记录。">
      <Card>
        <Table
          rowKey="id"
          loading={list.loading}
          dataSource={list.data ?? []}
          scroll={{ x: 860 }}
          columns={[
            { title: "商户单号", dataIndex: "out_order_no", render: (v) => <Text code>{v}</Text> },
            { title: "团队", dataIndex: "team_name", render: (v, r: any) => v || <Text code>{r.team_id}</Text> },
            { title: "套餐", dataIndex: "plan_name", render: (v, r: any) => v || r.plan_id },
            { title: "金额", dataIndex: "amount_fen", render: (v) => `¥${(Number(v) / 100).toFixed(2)}` },
            { title: "渠道", dataIndex: "channel", render: (v) => <Tag>{v}</Tag> },
            {
              title: "状态",
              dataIndex: "status",
              render: (v) => {
                const s = ORDER_STATUS[v] ?? { color: "default", label: v };
                return <Tag color={s.color}>{s.label}</Tag>;
              },
            },
            { title: "支付时间", dataIndex: "paid_at", render: fmtTime },
            { title: "创建时间", dataIndex: "created_at", render: fmtTime },
          ]}
        />
      </Card>
    </PageContainer>
  );
}

/* ---------- 8. 审计日志 ---------- */

function AuditLogs() {
  const list = useLoad(() => get<any[]>("/admin/audit-logs"), []);
  return (
    <PageContainer title="审计日志" content="最近 200 条关键管理操作与配置变更审计记录。">
      <Card>
        <Table
          rowKey="id"
          loading={list.loading}
          dataSource={list.data ?? []}
          scroll={{ x: 900 }}
          columns={[
            { title: "时间", dataIndex: "created_at", width: 150, render: fmtTime },
            { title: "操作", dataIndex: "action", width: 180, render: (v) => <Tag color="blue">{v}</Tag> },
            {
              title: "操作者",
              width: 150,
              render: (_, r: any) => r.actor_name || (r.actor_sub ? <Text code>{r.actor_sub}</Text> : "-"),
            },
            { title: "团队", dataIndex: "team_name", width: 140, render: (v) => v || "-" },
            { title: "目标", dataIndex: "target", width: 180, render: (v) => (v ? <Text code>{v}</Text> : "-") },
            {
              title: "详情",
              dataIndex: "detail",
              ellipsis: true,
              render: (v) => <Text type="secondary">{v && Object.keys(v).length ? JSON.stringify(v) : "-"}</Text>,
            },
          ]}
        />
      </Card>
    </PageContainer>
  );
}

/* ---------- 9. 官网商务线索 ---------- */

const INQUIRY_STATUS: Record<string, { label: string; color: string }> = {
  new: { label: "待联系", color: "warning" },
  contacted: { label: "已联系", color: "processing" },
  qualified: { label: "重点商机", color: "success" },
  closed: { label: "已归档", color: "default" },
};

const INQUIRY_TYPES: Record<string, string> = {
  demo: "预约演示",
  private: "私有化评估",
  custom: "企业定制",
  pricing: "套餐与开票",
  partner: "生态合作",
};

function InquiriesAdmin() {
  const [status, setStatus] = useState("");
  const [editing, setEditing] = useState<any>(null);
  const [form] = Form.useForm();
  const list = useLoad(() => get<any[]>(`/admin/inquiries${status ? `?status=${status}` : ""}`), [status]);

  const save = async (values: any) => {
    if (!editing) return;
    const ok = await run(() => patch(`/admin/inquiries/${editing.id}`, values), "跟进状态已更新");
    if (ok) {
      setEditing(null);
      list.reload();
    }
  };

  return (
    <PageContainer
      title="商务线索管理"
      content="管理官网提交的预约演示、私有化部署评估与企业定制咨询线索。"
      extra={
        <Space>
          <Segmented
            value={status}
            onChange={(v) => setStatus(String(v))}
            options={[
              { value: "", label: "全部" },
              { value: "new", label: "待联系" },
              { value: "contacted", label: "已联系" },
              { value: "qualified", label: "重点商机" },
              { value: "closed", label: "已归档" },
            ]}
          />
          <Button icon={<ReloadOutlined />} onClick={list.reload} loading={list.loading}>
            刷新
          </Button>
        </Space>
      }
    >
      <Card>
        <Table
          rowKey="id"
          loading={list.loading}
          dataSource={list.data ?? []}
          scroll={{ x: 980 }}
          columns={[
            { title: "单号", dataIndex: "ticket_no", width: 120, render: (v) => <Text code>{v}</Text> },
            { title: "企业 / 组织", dataIndex: "company", render: (v) => <Text strong>{v}</Text> },
            { title: "联系人", dataIndex: "name", width: 110 },
            { title: "联系方式", dataIndex: "contact", width: 170, render: (v) => <Text copyable>{v}</Text> },
            { title: "咨询类型", dataIndex: "type", width: 110, render: (v) => <Tag>{INQUIRY_TYPES[v] ?? v}</Tag> },
            { title: "团队规模", dataIndex: "scale", width: 110, render: (v) => v || "-" },
            { title: "状态", dataIndex: "status", width: 95, render: (v) => <Tag color={INQUIRY_STATUS[v]?.color}>{INQUIRY_STATUS[v]?.label ?? v}</Tag> },
            { title: "提交时间", dataIndex: "created_at", width: 150, render: fmtTime },
            {
              title: "操作",
              width: 100,
              align: "right",
              render: (_, r: any) => (
                <Button
                  size="small"
                  type="link"
                  onClick={() => {
                    setEditing(r);
                    form.setFieldsValue({ status: r.status, notes: r.notes || "" });
                  }}
                >
                  跟进处理
                </Button>
              ),
            },
          ]}
        />
      </Card>

      <ModalForm
        title={editing ? `跟进商务线索 · ${editing.ticket_no}` : "跟进商务线索"}
        open={!!editing}
        form={form}
        modalProps={{ onCancel: () => setEditing(null), destroyOnHidden: true }}
        onFinish={async (values) => {
          await save(values);
          return true;
        }}
      >
        {editing && (
          <div style={{ marginBottom: 16, padding: 12, background: "#f8fafc", borderRadius: 8, fontSize: 13 }}>
            <div><strong>企业：</strong>{editing.company} · {editing.name}（{editing.contact}）</div>
            <div style={{ marginTop: 4 }}><strong>需求说明：</strong>{editing.message || "无"}</div>
          </div>
        )}
        <ProFormSelect
          name="status"
          label="跟进状态"
          options={Object.entries(INQUIRY_STATUS).map(([k, v]) => ({ value: k, label: v.label }))}
        />
        <ProFormTextArea name="notes" label="内部跟进备注" fieldProps={{ rows: 4 }} />
      </ModalForm>
    </PageContainer>
  );
}

/* ---------- 10. 发票申请管理 ---------- */

const INV_STATUS: Record<string, { label: string; color: string }> = {
  pending: { label: "待开具", color: "processing" },
  issued: { label: "已开具", color: "success" },
  rejected: { label: "已驳回", color: "error" },
};

function InvoicesAdmin() {
  const [status, setStatus] = useState("");
  const [editing, setEditing] = useState<any>(null);
  const [form] = Form.useForm();
  const list = useLoad(() => get<any[]>(`/admin/invoices${status ? `?status=${status}` : ""}`), [status]);

  return (
    <PageContainer
      title="发票申请管理"
      content="审核与处理团队提交的增值税电子普票或专用发票申请。"
      extra={
        <Space>
          <Segmented
            value={status}
            onChange={(v) => setStatus(String(v))}
            options={[
              { value: "", label: "全部" },
              { value: "pending", label: "待开具" },
              { value: "issued", label: "已开具" },
              { value: "rejected", label: "已驳回" },
            ]}
          />
          <Button icon={<ReloadOutlined />} onClick={list.reload} loading={list.loading}>
            刷新
          </Button>
        </Space>
      }
    >
      <Card>
        <Table
          rowKey="id"
          loading={list.loading}
          dataSource={list.data ?? []}
          scroll={{ x: 1020 }}
          columns={[
            { title: "申请团队", dataIndex: "team_name", render: (v, r: any) => v || r.team_id },
            { title: "类型", dataIndex: "invoice_type", width: 100, render: (v) => <Tag>{v === "special" ? "专用发票" : "电子普票"}</Tag> },
            { title: "发票抬头", dataIndex: "title", render: (v) => <Text strong>{v}</Text> },
            { title: "税号", dataIndex: "tax_no", width: 180, render: (v) => (v ? <Text copyable>{v}</Text> : "-") },
            { title: "金额", dataIndex: "amount_fen", width: 100, render: (v) => `¥${(Number(v) / 100).toFixed(2)}` },
            { title: "收票邮箱", dataIndex: "email", width: 180, render: (v) => <Text copyable>{v}</Text> },
            { title: "状态", dataIndex: "status", width: 95, render: (v) => <Tag color={INV_STATUS[v]?.color}>{INV_STATUS[v]?.label ?? v}</Tag> },
            { title: "备注", dataIndex: "remark", ellipsis: true, render: (v) => v || "-" },
            { title: "申请时间", dataIndex: "created_at", width: 150, render: fmtTime },
            {
              title: "操作",
              width: 100,
              align: "right",
              render: (_, r: any) => (
                <Button
                  size="small"
                  type="link"
                  onClick={() => {
                    setEditing(r);
                    form.setFieldsValue({ status: r.status === "pending" ? "issued" : r.status, remark: r.remark || "" });
                  }}
                >
                  审核处理
                </Button>
              ),
            },
          ]}
        />
      </Card>

      <ModalForm
        title={editing ? `处理开票申请 · ${editing.title}` : "处理开票申请"}
        open={!!editing}
        form={form}
        modalProps={{ onCancel: () => setEditing(null), destroyOnHidden: true }}
        onFinish={async (values) => {
          const ok = await run(() => patch(`/admin/invoices/${editing.id}`, values), "已更新发票状态");
          if (ok) {
            setEditing(null);
            list.reload();
          }
          return Boolean(ok);
        }}
      >
        <ProFormSelect
          name="status"
          label="开票状态"
          options={Object.entries(INV_STATUS).map(([k, v]) => ({ value: k, label: v.label }))}
        />
        <ProFormText name="remark" label="备注 / 发票号 / 驳回原因" placeholder="例如：已发送至邮箱，发票号 2411..." />
      </ModalForm>
    </PageContainer>
  );
}
