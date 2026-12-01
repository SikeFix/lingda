import { useEffect, useState } from "react";
import { useNavigate, useParams, useSearchParams } from "react-router";
import { PageContainer, ModalForm, ProFormSelect, ProFormSwitch, ProFormText, ProFormTextArea } from "@ant-design/pro-components";
import { BookOutlined, CheckOutlined, CopyOutlined, CustomerServiceOutlined, DeleteOutlined, FolderOutlined, GlobalOutlined, MessageOutlined, PlusOutlined, RightOutlined, RobotOutlined, SearchOutlined, TeamOutlined, ThunderboltOutlined } from "@ant-design/icons";
import { Avatar, Badge, Button, Card, Col, Empty, Form, Grid, Input, List, Modal, Progress, Radio, Row, Segmented, Select, Space, Statistic, Table, Tag, Tooltip, Typography } from "antd";
import { ROLE_LABELS, ROLES, can, type Role } from "@lingda/shared";
import { del, get, patch, post, put } from "../api";
import { useI18n } from "../i18n";
import { useSession } from "../session";
import { ErrorBox, Loading, confirmDanger, fmtNum, fmtTime, run, toast, useLoad } from "../ui";
import { AvatarPicker } from "../components/avatar-picker";

const { Paragraph, Text } = Typography;

export function useTeamRole(): Role {
  const { teamId } = useParams();
  const { me } = useSession();
  return (me?.teams.find((t) => t.id === teamId)?.role ?? "viewer") as Role;
}

const PROJ_ACCENTS = [
  { bg: "#eff6ff", border: "#bfdbfe", fg: "#2563eb" },
  { bg: "#f5f3ff", border: "#ddd6fe", fg: "#7c3aed" },
  { bg: "#ecfdf5", border: "#a7f3d0", fg: "#059669" },
  { bg: "#fff7ed", border: "#fed7aa", fg: "#ea580c" },
  { bg: "#fdf2f8", border: "#fbcfe8", fg: "#db2777" },
  { bg: "#f0fdfa", border: "#99f6e4", fg: "#0d9488" },
];

function projectAccent(id: string) {
  let hash = 0;
  for (let i = 0; i < id.length; i++) hash = (hash * 31 + id.charCodeAt(i)) >>> 0;
  return PROJ_ACCENTS[hash % PROJ_ACCENTS.length];
}

/* ---------- 项目列表 ---------- */

const PROJECT_TEMPLATES: {
  key: "general" | "ecommerce" | "saas" | "education";
  title: string;
  titleEn: string;
  desc: string;
  descEn: string;
}[] = [
  { key: "general", title: "通用官网客服", titleEn: "Website Advisor", desc: "企业官网接待、产品答疑与留资转化", descEn: "24/7 product Q&A and lead capture" },
  { key: "ecommerce", title: "电商售后客服", titleEn: "E-Commerce Support", desc: "订单发货追踪、退换货指引与开票咨询", descEn: "Order status, returns, and invoicing" },
  { key: "saas", title: "SaaS 技术支持", titleEn: "SaaS Tech Support", desc: "API / SDK 接入排障与套餐订阅解答", descEn: "API integration help & billing Q&A" },
  { key: "education", title: "教育课程顾问", titleEn: "Course Advisor", desc: "课程路线推荐、报名指引与试听预约", descEn: "Syllabus guidance & trial booking" },
];

export function TeamHome() {
  const { teamId } = useParams();
  const role = useTeamRole();
  const nav = useNavigate();
  const screens = Grid.useBreakpoint();
  const isMobile = !screens.md;
  const { t } = useI18n();
  const { data, loading, error } = useLoad(() => get<any[]>(`/teams/${teamId}/projects`), [teamId]);
  const [open, setOpen] = useState(false);
  const [createMode, setCreateMode] = useState<"quickstart" | "blank">("quickstart");
  const [tplKey, setTplKey] = useState<"general" | "ecommerce" | "saas" | "education">("general");
  const [siteUrl, setSiteUrl] = useState("");
  const [projName, setProjName] = useState("");
  const [projDesc, setProjDesc] = useState("");
  const [creating, setCreating] = useState(false);
  const [kw, setKw] = useState("");

  const resetCreate = () => {
    setCreateMode("quickstart");
    setTplKey("general");
    setSiteUrl("");
    setProjName("");
    setProjDesc("");
  };

  const handleCreateProject = async () => {
    if (createMode === "blank") {
      if (!projName.trim()) return toast.err(t("请填写项目名称", "Please enter a project name"));
      setCreating(true);
      const p = await run(
        () => post(`/teams/${teamId}/projects`, { name: projName.trim(), description: projDesc.trim() }),
        t("项目已创建", "Project created"),
      );
      setCreating(false);
      if (p) {
        setOpen(false);
        resetCreate();
        nav(`/t/${teamId}/p/${p.id}`);
      }
      return;
    }

    setCreating(true);
    const res = await run(
      () =>
        post<any>(`/teams/${teamId}/projects/quickstart`, {
          template: tplKey,
          websiteUrl: siteUrl.trim(),
          name: projName.trim(),
          description: projDesc.trim(),
        }),
      t("项目已极速生成，知识库正在后台建立索引", "Project launched! Knowledge base is indexing"),
    );
    setCreating(false);
    if (res?.project?.id) {
      setOpen(false);
      resetCreate();
      nav(`/t/${teamId}/p/${res.project.id}/channels`);
    }
  };

  const projects = data ?? [];
  const q = kw.trim().toLowerCase();
  const filtered = q
    ? projects.filter((p) => String(p.name || "").toLowerCase().includes(q) || String(p.description || "").toLowerCase().includes(q))
    : projects;
  const totalAgents = projects.reduce((sum, p) => sum + Number(p.agent_count ?? 0), 0);
  const totalConvs = projects.reduce((sum, p) => sum + Number(p.conversation_count ?? 0), 0);

  return (
    <PageContainer
      title={t("项目", "Projects")}
      content={t(
        "每个项目对应一个业务（网站、App 或产品线），拥有独立的 AI 客服、工具、知识库和渠道。",
        "Each project represents an app or website with its own AI agents, tools, knowledge bases, and channels.",
      )}
      extra={
        <Space size={8} wrap>
          {projects.length > 0 && (
            <Input
              allowClear
              size="middle"
              prefix={<SearchOutlined style={{ color: "#94a3b8" }} />}
              placeholder={t("搜索项目名称或简介…", "Search projects…")}
              value={kw}
              onChange={(e) => setKw(e.target.value)}
              style={{ width: isMobile ? 160 : 220 }}
            />
          )}
          {can(role, "project.manage") && (
            <Button type="primary" icon={<PlusOutlined />} onClick={() => setOpen(true)}>
              {t("新建项目", "New Project")}
            </Button>
          )}
        </Space>
      }
    >
      {loading ? (
        <Loading />
      ) : error ? (
        <ErrorBox error={error} />
      ) : !projects.length ? (
        <Card>
          <Empty description={t("还没有项目，创建第一个项目开始配置你的 AI 客服", "No projects yet — create one to set up your first AI agent")}>
            {can(role, "project.manage") && (
              <Button type="primary" onClick={() => setOpen(true)}>
                {t("新建项目", "New Project")}
              </Button>
            )}
          </Empty>
        </Card>
      ) : (
        <Space direction="vertical" size={16} style={{ width: "100%" }}>
          <Row gutter={[12, 12]}>
            <Col xs={8}>
              <Card size="small">
                <Statistic title={t("项目总数", "Projects")} value={projects.length} prefix={<FolderOutlined style={{ color: "#2563eb" }} />} />
              </Card>
            </Col>
            <Col xs={8}>
              <Card size="small">
                <Statistic title={t("AI 客服", "AI Agents")} value={totalAgents} prefix={<RobotOutlined style={{ color: "#7c3aed" }} />} />
              </Card>
            </Col>
            <Col xs={8}>
              <Card size="small">
                <Statistic title={t("累计会话", "Conversations")} value={totalConvs} prefix={<MessageOutlined style={{ color: "#059669" }} />} />
              </Card>
            </Col>
          </Row>

          {!filtered.length ? (
            <Card>
              <Empty description={t("没有找到匹配的项目", "No matching projects")} />
            </Card>
          ) : (
            <Row gutter={[16, 16]} align="stretch">
              {filtered.map((p) => {
                const accent = projectAccent(p.id);
                return (
                  <Col xs={24} sm={12} xl={8} key={p.id}>
                    <div className="ld-proj-card" onClick={() => nav(`/t/${teamId}/p/${p.id}`)}>
                      <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
                        <div
                          style={{
                            width: 36,
                            height: 36,
                            borderRadius: 9,
                            background: accent.bg,
                            border: `1px solid ${accent.border}`,
                            color: accent.fg,
                            fontSize: 15,
                            fontWeight: 700,
                            display: "flex",
                            alignItems: "center",
                            justifyContent: "center",
                            flexShrink: 0,
                          }}
                        >
                          {String(p.name || "P").slice(0, 1).toUpperCase()}
                        </div>
                        <div style={{ flex: 1, minWidth: 0 }}>
                          <div
                            style={{
                              fontSize: 15.5,
                              fontWeight: 600,
                              color: "#09090b",
                              overflow: "hidden",
                              textOverflow: "ellipsis",
                              whiteSpace: "nowrap",
                            }}
                          >
                            {p.name}
                          </div>
                        </div>
                        <RightOutlined style={{ fontSize: 12, color: "#a1a1aa", flexShrink: 0 }} />
                      </div>

                      <div className="ld-proj-desc">{p.description || t("暂无项目简介", "No description")}</div>

                      <div className="ld-proj-footer">
                        <Space size={12} style={{ fontSize: 12.5, color: "#64748b" }}>
                          <span>
                            <RobotOutlined style={{ marginRight: 4 }} />
                            {p.agent_count} {t("客服", "agents")}
                          </span>
                          <span>
                            <MessageOutlined style={{ marginRight: 4 }} />
                            {p.conversation_count} {t("会话", "chats")}
                          </span>
                        </Space>
                        <Space size={4} onClick={(e) => e.stopPropagation()}>
                          <button type="button" className="ld-proj-quick" onClick={() => nav(`/t/${teamId}/p/${p.id}/agents`)}>
                            {t("客服", "Agents")}
                          </button>
                          <button type="button" className="ld-proj-quick" onClick={() => nav(`/t/${teamId}/p/${p.id}/knowledge`)}>
                            {t("知识库", "KB")}
                          </button>
                          <button type="button" className="ld-proj-quick" onClick={() => nav(`/t/${teamId}/p/${p.id}/channels`)}>
                            {t("渠道", "Channels")}
                          </button>
                        </Space>
                      </div>
                    </div>
                  </Col>
                );
              })}
            </Row>
          )}
        </Space>
      )}
      <Modal
        open={open}
        title={t("新建项目 · 30 秒极速上线或空白创建", "Create Project")}
        onCancel={() => {
          setOpen(false);
          resetCreate();
        }}
        onOk={handleCreateProject}
        confirmLoading={creating}
        okText={createMode === "quickstart" ? t("一键生成并获取浮窗", "Launch Project & Widget") : t("创建空白项目", "Create Blank Project")}
        width={600}
      >
        <div style={{ marginTop: 10 }}>
          <Segmented
            block
            value={createMode}
            onChange={(v) => setCreateMode(v as any)}
            options={[
              {
                value: "quickstart",
                label: (
                  <Space size={6}>
                    <ThunderboltOutlined />
                    <span>{t("极速向导（30秒上线）", "30s Quick-Start Wizard")}</span>
                  </Space>
                ),
              },
              {
                value: "blank",
                label: (
                  <Space size={6}>
                    <BookOutlined />
                    <span>{t("空白项目", "Blank Project")}</span>
                  </Space>
                ),
              },
            ]}
            style={{ marginBottom: 16 }}
          />

          {createMode === "quickstart" ? (
            <Space direction="vertical" size={14} style={{ width: "100%" }}>
              <div>
                <Text strong style={{ display: "block", marginBottom: 8 }}>
                  {t("1. 选择行业场景模板（自动配好客服人设、双语欢迎语与基础 FAQ）", "1. Choose Industry Template")}
                </Text>
                <Row gutter={[10, 10]}>
                  {PROJECT_TEMPLATES.map((tpl) => {
                    const active = tplKey === tpl.key;
                    return (
                      <Col xs={24} sm={12} key={tpl.key}>
                        <div
                          onClick={() => setTplKey(tpl.key)}
                          style={{
                            padding: "10px 12px",
                            borderRadius: 10,
                            border: active ? "1.5px solid #2563eb" : "1px solid #e4e4e7",
                            background: active ? "#eff6ff" : "#fafafa",
                            cursor: "pointer",
                          }}
                        >
                          <div style={{ fontWeight: 600, fontSize: 13.5, color: active ? "#1d4ed8" : "#09090b" }}>
                            {t(tpl.title, tpl.titleEn)}
                          </div>
                          <div style={{ fontSize: 12, color: "#64748b", marginTop: 2 }}>{t(tpl.desc, tpl.descEn)}</div>
                        </div>
                      </Col>
                    );
                  })}
                </Row>
              </div>
              <Form layout="vertical">
                <Form.Item
                  label={t("2. 官网 / 帮助中心网址（选填）", "2. Website or Docs URL (Optional)")}
                  extra={t(
                    "填入后将自动抓取网页内容写入默认知识库，开启每天定时自动同步，并生成官网浮窗接入代码",
                    "Automatically crawls page content into your KB with 24h auto-sync and allows its origin on the widget",
                  )}
                >
                  <Input
                    prefix={<GlobalOutlined style={{ color: "#94a3b8" }} />}
                    placeholder="https://example.com"
                    value={siteUrl}
                    onChange={(e) => setSiteUrl(e.target.value)}
                  />
                </Form.Item>
                <Form.Item label={t("3. 项目名称（留空则自动根据域名与模板命名）", "3. Project Name (Optional)")}>
                  <Input
                    placeholder={t("例如：星海科技官网客服", "e.g. Acme Website Support")}
                    value={projName}
                    onChange={(e) => setProjName(e.target.value)}
                  />
                </Form.Item>
              </Form>
            </Space>
          ) : (
            <Form layout="vertical">
              <Form.Item label={t("项目名称", "Project Name")} required>
                <Input
                  placeholder={t("例如：官网客服", "e.g. Support Portal")}
                  value={projName}
                  onChange={(e) => setProjName(e.target.value)}
                />
              </Form.Item>
              <Form.Item label={t("项目简介", "Description")}>
                <Input.TextArea rows={3} value={projDesc} onChange={(e) => setProjDesc(e.target.value)} />
              </Form.Item>
            </Form>
          )}
        </div>
      </Modal>
    </PageContainer>
  );
}

/* ---------- 成员 ---------- */

const ROLE_DESCRIPTIONS: Record<Role, string> = {
  owner: "团队最高权限：含成员管理、模型计费与删除团队",
  admin: "团队管理员：管理成员、模型与全部项目配置",
  developer: "配置工程师：创建与编辑 AI 客服、知识库、工具与渠道",
  agent: "客服坐席：进入客服工作台接待访客、流转工单与客户线索",
  viewer: "只读观察者：查看数据统计与对话记录，不可修改配置",
};

const PRESENCE_DOT: Record<string, { label: string; color: string }> = {
  online: { label: "在线接待", color: "#10b981" },
  busy: { label: "忙碌勿扰", color: "#f59e0b" },
  offline: { label: "离线", color: "#94a3b8" },
};

export function MembersPage() {
  const { teamId } = useParams();
  const role = useTeamRole();
  const nav = useNavigate();
  const screens = Grid.useBreakpoint();
  const isMobile = !screens.md;
  const { me, refresh } = useSession();
  const teamName = me?.teams.find((t) => t.id === teamId)?.name || "灵答团队";
  const members = useLoad(() => get<any[]>(`/teams/${teamId}/members`), [teamId]);
  const canHandle = can(role, "conversation.handle");
  const presence = useLoad(
    () => (teamId && canHandle ? get<any[]>(`/teams/${teamId}/desk/presence`).catch(() => []) : Promise.resolve([])),
    [teamId, canHandle],
  );
  const canManage = can(role, "member.manage");
  const teamProjects = useLoad(() => (canManage ? get<any[]>(`/teams/${teamId}/projects`) : Promise.resolve([])), [teamId, canManage]);
  const invites = useLoad(() => (canManage ? get<any[]>(`/teams/${teamId}/invitations`) : Promise.resolve([])), [teamId, canManage]);
  const [inviteRole, setInviteRole] = useState<Role>("agent");
  const [inviteDays, setInviteDays] = useState(7);
  const [inviteMaxUses, setInviteMaxUses] = useState(10);
  const [kw, setKw] = useState("");
  const [roleFilter, setRoleFilter] = useState("");
  const [busy, setBusy] = useState(false);
  const [editingMember, setEditingMember] = useState<any>(null);
  const [memberAvatar, setMemberAvatar] = useState<string | null>(null);
  const [memberForm] = Form.useForm();

  const createInvite = async () => {
    setBusy(true);
    await run(() => post(`/teams/${teamId}/invitations`, { role: inviteRole, maxUses: inviteMaxUses, days: inviteDays }), "邀请链接已生成");
    setBusy(false);
    invites.reload();
  };

  const presMap = new Map((presence.data ?? []).map((p: any) => [p.id, p]));
  const onlineCount = (presence.data ?? []).filter((p: any) => p.status === "online" || p.status === "busy").length;
  const filteredMembers = (members.data ?? []).filter((m: any) => {
    if (roleFilter && m.role !== roleFilter) return false;
    const q = kw.trim().toLowerCase();
    if (!q) return true;
    return [m.effective_name, m.nickname, m.effective_title, m.display_title]
      .filter(Boolean)
      .some((v) => String(v).toLowerCase().includes(q));
  });

  const copyText = (text: string, msg: string) => {
    navigator.clipboard?.writeText(text).then(() => toast.ok(msg)).catch(() => toast.err("复制失败，请手动复制"));
  };

  return (
    <PageContainer
      title="成员与客服形象"
      content="管理团队角色、坐席对外形象及邀请链接，支持一键复制带引导说明的邀请文案。"
      extra={
        canHandle && (
          <Button icon={<CustomerServiceOutlined style={{ color: "#4f46e5" }} />} onClick={() => nav(`/t/${teamId}/desk`)}>
            进入客服工作台
          </Button>
        )
      }
    >
      <Space direction="vertical" size={16} style={{ width: "100%" }}>
        <Row gutter={[16, 16]}>
          <Col xs={8}>
            <Card size="small">
              <Statistic title="团队成员" value={members.data?.length ?? 0} prefix={<TeamOutlined style={{ color: "#4f46e5" }} />} />
            </Card>
          </Col>
          <Col xs={8}>
            <Card size="small">
              <Statistic title="在线坐席" value={onlineCount} valueStyle={{ color: onlineCount > 0 ? "#10b981" : undefined }} />
            </Card>
          </Col>
          <Col xs={8}>
            <Card size="small">
              <Statistic title="有效邀请链接" value={invites.data?.length ?? 0} />
            </Card>
          </Col>
        </Row>

        {canManage && (
          <Card title="快速邀请成员">
            <Space direction="vertical" size={10} style={{ width: "100%" }}>
              <Space wrap size={8}>
                <Select
                  value={inviteRole}
                  onChange={(v) => setInviteRole(v as Role)}
                  style={{ width: 140 }}
                  options={ROLES.filter((r) => r !== "owner").map((r) => ({ value: r, label: ROLE_LABELS[r] }))}
                />
                <Select
                  value={inviteDays}
                  onChange={setInviteDays}
                  style={{ width: 112 }}
                  options={[
                    { value: 3, label: "3 天有效" },
                    { value: 7, label: "7 天有效" },
                    { value: 30, label: "30 天有效" },
                  ]}
                />
                <Select
                  value={inviteMaxUses}
                  onChange={setInviteMaxUses}
                  style={{ width: 118 }}
                  options={[
                    { value: 5, label: "限 5 人" },
                    { value: 10, label: "限 10 人" },
                    { value: 50, label: "限 50 人" },
                  ]}
                />
                <Button type="primary" icon={<PlusOutlined />} loading={busy} onClick={createInvite}>
                  生成邀请链接
                </Button>
              </Space>
              <Text type="secondary" style={{ fontSize: 12 }}>
                权限说明：{ROLE_DESCRIPTIONS[inviteRole]}
              </Text>
            </Space>
            {!!invites.data?.length && (
              <List
                style={{ marginTop: 14 }}
                bordered
                size="small"
                dataSource={invites.data}
                renderItem={(i: any) => {
                  const url = `${location.origin}/invite/${i.code}`;
                  const shareMsg = `邀请你加入「${teamName}」灵答智能客服团队（角色：${ROLE_LABELS[i.role as Role]}），点击链接登录加入：${url}`;
                  return (
                    <List.Item
                      actions={[
                        <Button key="cp" size="small" icon={<CopyOutlined />} onClick={() => copyText(url, "邀请链接已复制")}>
                          复制链接
                        </Button>,
                        <Button key="msg" size="small" type="primary" ghost onClick={() => copyText(shareMsg, "已复制完整邀请文案")}>
                          复制邀请文案
                        </Button>,
                        <Button
                          key="del"
                          size="small"
                          type="text"
                          danger
                          icon={<DeleteOutlined />}
                          onClick={() => run(() => del(`/teams/${teamId}/invitations/${i.id}`)).then(invites.reload)}
                        />,
                      ]}
                    >
                      <Space wrap style={{ width: "100%" }}>
                        <Tag color="indigo">{ROLE_LABELS[i.role as Role]}</Tag>
                        <Text code>{url}</Text>
                        <Text type="secondary" style={{ fontSize: 12 }}>
                          已用 {i.used_count}/{i.max_uses} · {fmtTime(i.expires_at)} 过期
                        </Text>
                      </Space>
                    </List.Item>
                  );
                }}
              />
            )}
          </Card>
        )}

        <Card>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 10, marginBottom: 14 }}>
            <Segmented
              value={roleFilter}
              onChange={(v) => setRoleFilter(String(v))}
              options={[
                { value: "", label: "全部" },
                ...ROLES.map((r) => ({ value: r, label: ROLE_LABELS[r] })),
              ]}
            />
            <Input.Search
              allowClear
              placeholder="搜索姓名或客服头衔"
              style={{ width: isMobile ? "100%" : 220 }}
              value={kw}
              onChange={(e) => setKw(e.target.value)}
            />
          </div>
          <Table
            rowKey="id"
            loading={members.loading}
            dataSource={filteredMembers}
            scroll={isMobile ? { x: 640 } : undefined}
            pagination={false}
            columns={[
              {
                title: "成员 / 客服形象",
                render: (_, m: any) => (
                  <Space size={10}>
                    <Avatar src={m.effective_avatar || m.avatar || undefined} size={36} style={{ background: "#4f46e5", flexShrink: 0 }}>
                      {(m.effective_name || m.nickname || "客").slice(0, 1)}
                    </Avatar>
                    <div>
                      <Space size={6}>
                        <Text strong>{m.effective_name || m.nickname || "未命名"}</Text>
                        {m.id === me?.user?.id && <Tag color="indigo">我</Tag>}
                      </Space>
                      {(m.effective_title || m.display_title) && (
                        <div style={{ fontSize: 12, color: "#64748b" }}>{m.effective_title || m.display_title}</div>
                      )}
                    </div>
                  </Space>
                ),
              },
              {
                title: "实时坐席态",
                width: 128,
                render: (_, m: any) => {
                  const p = presMap.get(m.id);
                  const dot = PRESENCE_DOT[p?.status ?? "offline"] ?? PRESENCE_DOT.offline;
                  return (
                    <Space size={6}>
                      <span style={{ width: 7, height: 7, borderRadius: "50%", background: dot.color, display: "inline-block" }} />
                      <span style={{ fontSize: 12.5 }}>{dot.label}</span>
                      {p?.active_conversations > 0 && <Tag color="processing" style={{ marginInlineEnd: 0, fontSize: 11 }}>{p.active_conversations}</Tag>}
                    </Space>
                  );
                },
              },
              {
                title: "角色权限",
                width: 132,
                render: (_, m: any) =>
                  canManage && m.id !== me?.user?.id ? (
                    <Select
                      size="small"
                      value={m.role}
                      style={{ width: 112 }}
                      options={ROLES.map((r) => ({ value: r, label: ROLE_LABELS[r] }))}
                      onChange={(val) => run(() => patch(`/teams/${teamId}/members/${m.id}`, { role: val }), "角色已更新").then(members.reload)}
                    />
                  ) : (
                    <Tag>{ROLE_LABELS[m.role as Role]}</Tag>
                  ),
              },
              {
                title: (
                  <Tooltip title="限定后，该成员（开发者 / 坐席 / 只读）只能看到选中的项目，工作台也只显示这些项目的会话与工单；不选即全部项目。所有者和管理员始终可以访问全部项目。">
                    可访问项目
                  </Tooltip>
                ),
                width: 220,
                render: (_, m: any) => {
                  const ids: string[] = m.project_ids ?? [];
                  if (m.role === "owner" || m.role === "admin") return <Text type="secondary" style={{ fontSize: 12 }}>全部项目</Text>;
                  if (!canManage) {
                    return ids.length ? (
                      <Text style={{ fontSize: 12 }}>{ids.length} 个项目</Text>
                    ) : (
                      <Text type="secondary" style={{ fontSize: 12 }}>全部项目</Text>
                    );
                  }
                  return (
                    <Select
                      size="small"
                      mode="multiple"
                      allowClear
                      maxTagCount="responsive"
                      placeholder="全部项目"
                      style={{ width: 200 }}
                      value={ids}
                      options={(teamProjects.data ?? []).map((p: any) => ({ value: p.id, label: p.name }))}
                      onChange={(val: string[]) =>
                        run(() => put(`/teams/${teamId}/members/${m.id}/projects`, { projectIds: val }), val.length ? "已限定可访问项目" : "已恢复为全部项目").then(
                          members.reload,
                        )
                      }
                    />
                  );
                },
              },
              {
                title: "加入时间",
                dataIndex: "created_at",
                width: 118,
                render: (v) => <Text type="secondary" style={{ fontSize: 12 }}>{fmtTime(v)}</Text>,
              },
              {
                title: "操作",
                width: 156,
                align: "right",
                render: (_, m: any) => (
                  <Space size={4} style={{ whiteSpace: "nowrap" }}>
                    {(canManage || m.id === me?.user?.id) && (
                      <Button
                        size="small"
                        type="link"
                        onClick={() => {
                          setEditingMember(m);
                          setMemberAvatar(m.display_avatar ?? m.avatar ?? null);
                          memberForm.setFieldsValue({
                            displayName: m.display_name || m.nickname || "",
                            displayTitle: m.display_title || m.title || "",
                          });
                        }}
                      >
                        设定形象
                      </Button>
                    )}
                    {canManage && m.role !== "owner" && m.id !== me?.user?.id && (
                      <Button
                        size="small"
                        danger
                        type="link"
                        onClick={() =>
                          confirmDanger("确定移除该成员？", () => run(() => del(`/teams/${teamId}/members/${m.id}`), "已移除").then(members.reload))
                        }
                      >
                        移除
                      </Button>
                    )}
                  </Space>
                ),
              },
            ]}
          />
        </Card>
      </Space>

      <Modal
        open={!!editingMember}
        onCancel={() => setEditingMember(null)}
        footer={null}
        title={editingMember ? `设定团队客服形象 · ${editingMember.effective_name || editingMember.nickname}` : "设定客服形象"}
        width={480}
        destroyOnHidden
      >
        <Form
          form={memberForm}
          layout="vertical"
          onFinish={async (values) => {
            if (!editingMember) return;
            const res = await run(
              () =>
                patch(`/teams/${teamId}/members/${editingMember.id}/profile`, {
                  displayName: values.displayName ?? "",
                  displayTitle: values.displayTitle ?? "",
                  displayAvatar: memberAvatar,
                }),
              "成员客服形象已保存",
            );
            if (res) {
              setEditingMember(null);
              members.reload();
              await refresh();
            }
          }}
        >
          <Form.Item label="团队客服头像">
            <AvatarPicker
              value={memberAvatar}
              onChange={setMemberAvatar}
              fallbackText={memberForm.getFieldValue("displayName") || editingMember?.nickname || "客"}
            />
          </Form.Item>
          <Form.Item name="displayName" label="对外展示客服名" extra="留空则默认使用成员个人昵称">
            <Input placeholder="例如：小灵 · 售后专员" maxLength={40} />
          </Form.Item>
          <Form.Item name="displayTitle" label="坐席头衔 / 工号">
            <Input placeholder="例如：高级客服代表 · 002" maxLength={40} />
          </Form.Item>
          <div style={{ textAlign: "right" }}>
            <Button type="primary" htmlType="submit">
              保存形象
            </Button>
          </div>
        </Form>
      </Modal>
    </PageContainer>
  );
}

/* ---------- 模型供应商（团队与平台共用） ---------- */

const PRESETS = [
  { name: "DeepSeek", baseUrl: "https://api.deepseek.com/v1", models: ["deepseek-chat"] },
  { name: "通义千问", baseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1", models: ["qwen-plus"] },
  { name: "智谱 GLM", baseUrl: "https://open.bigmodel.cn/api/paas/v4", models: ["glm-4-flash"] },
  { name: "Kimi", baseUrl: "https://api.moonshot.cn/v1", models: ["moonshot-v1-32k"] },
  { name: "OpenAI", baseUrl: "https://api.openai.com/v1", models: ["gpt-4o-mini"] },
  { name: "Gemini", baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai", models: ["gemini-2.0-flash"] },
  { name: "Ollama / vLLM", baseUrl: "http://your-host:11434/v1", models: ["qwen2.5:7b"] },
];

export function ProviderManager({ basePath, title, desc, embedInPage }: { basePath: string; title: string; desc: string; embedInPage?: boolean }) {
  const list = useLoad(() => get<any[]>(basePath), [basePath]);
  const screens = Grid.useBreakpoint();
  const isMobile = !screens.md;
  const [editing, setEditing] = useState<any | null>(null);
  const [testing, setTesting] = useState<string | null>(null);
  const [fetchingModels, setFetchingModels] = useState(false);
  const [remoteModels, setRemoteModels] = useState<string[]>([]);
  const [form] = Form.useForm();

  const openEdit = (p: any | null) => {
    setEditing(p ?? {});
    setRemoteModels((p?.models ?? []).map((m: any) => m.id));
    form.setFieldsValue(
      p
        ? {
            name: p.name,
            kind: p.kind,
            baseUrl: p.base_url,
            apiKey: "",
            models: p.models.map((m: any) => m.id),
            isDefault: p.is_default,
            enabled: p.enabled,
          }
        : { name: "", kind: "openai-compatible", baseUrl: "", apiKey: "", models: [], isDefault: false, enabled: true },
    );
  };

  const fetchModels = async () => {
    const baseUrl = String(form.getFieldValue("baseUrl") ?? "").trim();
    if (!baseUrl) return toast.err("请先填写 Base URL");
    setFetchingModels(true);
    const res = await run<{ models: string[] }>(() =>
      post(`${basePath}/fetch-models`, {
        baseUrl,
        apiKey: String(form.getFieldValue("apiKey") ?? "").trim() || undefined,
        credentialId: editing?.id || undefined,
      }),
    );
    setFetchingModels(false);
    if (res?.models) {
      setRemoteModels(res.models);
      if (res.models.length > 0) toast.ok(`已拉取 ${res.models.length} 个可用模型`);
      else toast.err("网关返回空模型列表，请手动输入模型 ID");
    }
  };

  const setDefault = async (p: any) => {
    const ok = await run(
      () =>
        put(`${basePath}/${p.id}`, {
          name: p.name,
          kind: p.kind,
          baseUrl: p.base_url,
          models: (p.models ?? []).map((m: any) => ({ id: m.id })),
          isDefault: true,
          enabled: Boolean(p.enabled),
        }),
      `已将「${p.name}」设为默认供应商`,
    );
    if (ok) list.reload();
  };

  const test = async (id: string) => {
    setTesting(id);
    const r = await run(() => post(`${basePath}/${id}/test`));
    setTesting(null);
    if (r?.ok) toast.ok(`连接成功（${r.ms}ms）：${r.reply}`);
    else if (r) toast.err(`连接失败：${r.error}`);
  };

  const content = (
    <>
      <Card
        title={embedInPage ? title : undefined}
        extra={
          embedInPage && (
            <Button type="primary" icon={<PlusOutlined />} onClick={() => openEdit(null)}>
              添加供应商
            </Button>
          )
        }
      >
        <Table
          rowKey="id"
          loading={list.loading}
          dataSource={list.data ?? []}
          scroll={isMobile ? { x: 720 } : undefined}
          pagination={false}
          locale={{ emptyText: "还没有配置模型供应商" }}
          columns={[
            {
              title: "供应商 / 接口",
              render: (_, p: any) => (
                <div>
                  <Space size={6}>
                    <Text strong>{p.name}</Text>
                    {p.is_default && <Tag color="indigo">默认</Tag>}
                  </Space>
                  <div style={{ fontSize: 12, color: "#64748b", wordBreak: "break-all" }}>{p.base_url}</div>
                </div>
              ),
            },
            {
              title: "可用模型",
              render: (_, p: any) => (
                <Space wrap size={4}>
                  {p.models.slice(0, 4).map((m: any) => (
                    <Tag key={m.id} style={{ marginInlineEnd: 0 }}>{m.id}</Tag>
                  ))}
                  {p.models.length > 4 && (
                    <Tooltip title={p.models.slice(4).map((m: any) => m.id).join("、")}>
                      <Tag color="default" style={{ marginInlineEnd: 0 }}>+{p.models.length - 4}</Tag>
                    </Tooltip>
                  )}
                </Space>
              ),
            },
            { title: "Key", dataIndex: "api_key_masked", width: 110, render: (v) => <Text code>{v || "-"}</Text> },
            {
              title: "状态",
              dataIndex: "enabled",
              width: 76,
              render: (v) => (v ? <Tag color="success">启用</Tag> : <Tag>停用</Tag>),
            },
            {
              title: "操作",
              width: 210,
              align: "right",
              render: (_, p: any) => (
                <Space size={4} style={{ whiteSpace: "nowrap" }}>
                  <Button size="small" loading={testing === p.id} onClick={() => test(p.id)}>
                    测试
                  </Button>
                  {!p.is_default && p.enabled && (
                    <Button size="small" type="link" onClick={() => setDefault(p)}>
                      设为默认
                    </Button>
                  )}
                  <Button size="small" onClick={() => openEdit(p)}>
                    编辑
                  </Button>
                  <Button
                    size="small"
                    danger
                    onClick={() =>
                      confirmDanger("确定删除该供应商？", () => run(() => del(`${basePath}/${p.id}`), "已删除").then(list.reload), "使用它的客服将回落到默认模型。")
                    }
                  >
                    删除
                  </Button>
                </Space>
              ),
            },
          ]}
        />
      </Card>

      <ModalForm
        form={form}
        title={editing?.id ? "编辑供应商" : "添加供应商"}
        open={editing !== null}
        onOpenChange={(v) => !v && setEditing(null)}
        onFinish={async (values) => {
          const payload = {
            name: values.name,
            kind: values.kind,
            baseUrl: values.baseUrl,
            apiKey: values.apiKey || undefined,
            models: (values.models ?? []).map((id: string) => ({ id })),
            isDefault: Boolean(values.isDefault),
            enabled: Boolean(values.enabled),
          };
          const ok = await run(() => (editing?.id ? put(`${basePath}/${editing.id}`, payload) : post(basePath, payload)), "已保存");
          if (ok) {
            setEditing(null);
            list.reload();
            return true;
          }
          return false;
        }}
      >
        {!editing?.id && (
          <div style={{ marginBottom: 16 }}>
            <div style={{ fontSize: 12, color: "#64748b", marginBottom: 8 }}>快速填入预设：</div>
            <Space wrap size={6}>
              {PRESETS.map((p) => (
                <Button key={p.name} size="small" onClick={() => form.setFieldsValue({ name: p.name, baseUrl: p.baseUrl, models: p.models })}>
                  {p.name}
                </Button>
              ))}
            </Space>
          </div>
        )}
        <ProFormText name="name" label="名称" rules={[{ required: true }]} />
        <ProFormSelect
          name="kind"
          label="接口协议"
          options={[
            { value: "openai-compatible", label: "OpenAI 兼容（国产模型、Gemini、vLLM、Ollama 等）" },
            { value: "anthropic", label: "Anthropic Messages" },
          ]}
        />
        <ProFormText name="baseUrl" label="Base URL" tooltip="例如 https://api.deepseek.com/v1" rules={[{ required: true }]} />
        <Form.Item name="apiKey" label="API Key" extra={editing?.id ? "留空表示不修改" : undefined}>
          <Input.Password />
        </Form.Item>
        <Form.Item
          name="models"
          label={
            <Space size={8}>
              <span>模型 ID</span>
              <Button size="small" type="link" style={{ padding: 0, height: "auto" }} loading={fetchingModels} onClick={fetchModels}>
                拉取模型
              </Button>
            </Space>
          }
          extra="点击「拉取模型」自动获取或手动输入模型名后回车，第一个将作为默认模型"
          rules={[{ required: true, message: "至少填写一个模型" }]}
        >
          <Select
            mode="tags"
            placeholder="例如 deepseek-chat"
            tokenSeparators={[","]}
            options={remoteModels.map((m) => ({ value: m, label: m }))}
          />
        </Form.Item>
        <Space size={24}>
          <ProFormSwitch name="isDefault" label="设为默认" />
          <ProFormSwitch name="enabled" label="启用" />
        </Space>
      </ModalForm>
    </>
  );

  if (embedInPage) return content;

  return (
    <PageContainer
      title={title}
      content={desc}
      extra={
        <Button type="primary" icon={<PlusOutlined />} onClick={() => openEdit(null)}>
          添加供应商
        </Button>
      }
    >
      {content}
    </PageContainer>
  );
}

export function ModelsPage() {
  const { teamId } = useParams();
  const role = useTeamRole();
  const models = useLoad(() => get<any[]>(`/teams/${teamId}/models`), [teamId]);
  const platform = (models.data ?? []).filter((m) => m.is_platform);

  return (
    <PageContainer title="模型" content="可以使用平台提供的模型（按套餐计费），也可以接入团队自己的 API Key（不计 Token 费用）。">
      <Space direction="vertical" size={16} style={{ width: "100%" }}>
        {can(role, "provider.manage") && <ProviderManager embedInPage basePath={`/teams/${teamId}/providers`} title="团队自有模型" desc="" />}
        <Card title="平台提供的模型">
          <List
            dataSource={platform}
            locale={{ emptyText: "暂无平台模型" }}
            renderItem={(m: any) => (
              <List.Item>
                <Space wrap>
                  <Tag color="indigo">平台</Tag>
                  <Text strong>{m.name}</Text>
                  {m.models.map((x: any) => (
                    <Tag key={x.id}>{x.id}</Tag>
                  ))}
                </Space>
              </List.Item>
            )}
          />
        </Card>
      </Space>
    </PageContainer>
  );
}

/* ---------- 套餐与用量 ---------- */

export function BillingPage() {
  const { teamId } = useParams();
  const role = useTeamRole();
  const screens = Grid.useBreakpoint();
  const [params] = useSearchParams();
  const usage = useLoad(() => get(`/teams/${teamId}/usage`), [teamId]);
  const plans = useLoad(() => get<any[]>(`/billing/plans`), []);
  // 下单与发票接口由计费扩展提供，未开启计费的实例不请求
  const { me } = useSession();
  const billingOn = !!me?.auth?.billing;
  const orders = useLoad(() => (billingOn && can(role, "team.billing") ? get<any[]>(`/billing/teams/${teamId}/orders`) : Promise.resolve([])), [teamId, billingOn]);
  const invoices = useLoad(() => (billingOn && can(role, "team.billing") ? get<any[]>(`/billing/teams/${teamId}/invoices`) : Promise.resolve([])), [teamId, billingOn]);
  const [paying, setPaying] = useState<any>(null);
  const [invoiceOrder, setInvoiceOrder] = useState<any>(null);
  const [invoiceForm] = Form.useForm();

  useEffect(() => {
    const orderId = paying?.orderId ?? params.get("order");
    if (!orderId) return;
    let stop = false;
    const tick = async () => {
      if (stop) return;
      const o = await get(`/billing/teams/${teamId}/orders/${orderId}`).catch(() => null);
      if (o?.status === "paid") {
        toast.ok("支付成功，套餐已生效");
        setPaying(null);
        usage.reload();
        orders.reload();
        return;
      }
      setTimeout(tick, 3000);
    };
    tick();
    return () => {
      stop = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [paying?.orderId, params, teamId]);

  const buy = async (planId: string, channel: "wechat" | "alipay") => {
    const r = await run(() => post(`/billing/teams/${teamId}/orders`, { planId, channel }));
    if (!r) return;
    if (channel === "alipay" && r.alipayUrl) location.href = r.alipayUrl;
    else setPaying(r);
  };

  const q = usage.data?.quota;
  // 自部署实例未开启计费：只展示用量，不展示套餐购买
  const selfhost = q?.planId === "selfhost";
  const pct = q && !selfhost ? Math.min(100, Math.round((q.usedTokens / Math.max(q.monthlyTokens, 1)) * 100)) : 0;

  return (
    <PageContainer
      title={selfhost ? "用量统计" : "套餐与用量"}
      content={selfhost ? "自部署版不限额度，这里统计本月使用平台模型消耗的 Token。" : "使用平台模型时按套餐 Token 额度计量；使用团队自有 Key 不占用额度。"}
    >
      <Space direction="vertical" size={20} style={{ width: "100%" }}>
        {q && (
          <Card>
            <Row gutter={[24, 16]} align="middle">
              <Col xs={24} md={8}>
                <Statistic title="当前套餐" value={q.planName} />
                {q.periodEnd && <Text type="secondary" style={{ fontSize: 12 }}>有效期至 {fmtTime(q.periodEnd)}</Text>}
              </Col>
              <Col xs={24} md={16}>
                <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 6 }}>
                  <Text type="secondary">本月平台 Token 用量</Text>
                  <Text strong>
                    {fmtNum(q.usedTokens)} / {selfhost ? "不限" : fmtNum(q.monthlyTokens)}
                  </Text>
                </div>
                {!selfhost && <Progress percent={pct} strokeColor={{ from: "#4F46E5", to: "#14B8A6" }} />}
              </Col>
            </Row>
          </Card>
        )}

        {!selfhost && (<>
        <Row gutter={[16, 16]}>
          {(plans.data ?? []).map((p: any) => {
            const isCurrent = q?.planId === p.id;
            return (
              <Col xs={24} md={8} key={p.id}>
                <Badge.Ribbon text="当前套餐" color="#4F46E5" style={{ display: isCurrent ? undefined : "none" }}>
                  <Card
                    style={{
                      height: "100%",
                      borderColor: isCurrent ? "#4F46E5" : undefined,
                      borderWidth: isCurrent ? 2 : 1,
                    }}
                  >
                    <Typography.Title level={4} style={{ marginTop: 0 }}>
                      {p.name}
                    </Typography.Title>
                    <div style={{ margin: "8px 0 16px" }}>
                      <span style={{ fontSize: 28, fontWeight: 700 }}>{p.price_fen ? `¥${(p.price_fen / 100).toFixed(0)}` : "免费"}</span>
                      {p.price_fen > 0 && <Text type="secondary"> / {p.period_days} 天</Text>}
                    </div>
                    <Space direction="vertical" size={6} style={{ marginBottom: 20 }}>
                      {(p.features ?? []).map((f: string) => (
                        <div key={f}>
                          <CheckOutlined style={{ color: "#14b8a6", marginRight: 8 }} />
                          {f}
                        </div>
                      ))}
                    </Space>
                    {p.price_fen > 0 && can(role, "team.billing") && (
                      <Space style={{ width: "100%" }}>
                        <Button type="primary" onClick={() => buy(p.id, "wechat")}>
                          微信支付
                        </Button>
                        <Button onClick={() => buy(p.id, "alipay")}>支付宝</Button>
                      </Space>
                    )}
                  </Card>
                </Badge.Ribbon>
              </Col>
            );
          })}
        </Row>

        <Card title="企业级定制与对公开票">
          <Row gutter={[16, 16]} align="middle" justify="space-between">
            <Col xs={24} md={16}>
              <Text strong style={{ display: "block", marginBottom: 4 }}>
                支持对公银行转账、增值税电子普通 / 专用发票与私有化整套部署
              </Text>
              <Text type="secondary" style={{ fontSize: 13 }}>
                如您的团队需要年度合约、批量席位定制、ERP/CRM 深度接口适配或本地服务器私有化部署方案，可随时联系企业商务顾问评估。
              </Text>
            </Col>
            <Col xs={24} md={8} style={{ textAlign: screens.md ? "right" : "left" }}>
              <Space wrap>
                <a href="/docs" target="_blank" rel="noreferrer">
                  <Button>查看接入文档</Button>
                </a>
                <a href="/#pricing">
                  <Button type="primary">了解企业定制版</Button>
                </a>
              </Space>
            </Col>
          </Row>
        </Card>

        {!!orders.data?.length && (
          <Card title="订单记录">
            <Table
              rowKey="id"
              dataSource={orders.data}
              scroll={{ x: "max-content" }}
              pagination={false}
              columns={[
                { title: "时间", dataIndex: "created_at", render: fmtTime },
                { title: "套餐", dataIndex: "plan_name" },
                { title: "金额", dataIndex: "amount_fen", render: (v) => `¥${(v / 100).toFixed(2)}` },
                { title: "渠道", dataIndex: "channel", render: (v) => (v === "wechat" ? "微信支付" : "支付宝") },
                {
                  title: "状态",
                  dataIndex: "status",
                  render: (v) =>
                    v === "paid" ? (
                      <Tag color="success">已支付</Tag>
                    ) : v === "pending" ? (
                      <Tag color="processing">待支付</Tag>
                    ) : (
                      <Tag>{v === "closed" ? "已关闭" : v}</Tag>
                    ),
                },
                {
                  title: "操作",
                  width: 120,
                  align: "right",
                  render: (_, r: any) => {
                    if (r.status !== "paid") return "-";
                    const requested = (invoices.data ?? []).some((inv: any) => inv.order_id === r.id && inv.status !== "rejected");
                    return requested ? (
                      <Tag color="blue">已申请开票</Tag>
                    ) : (
                      <Button
                        size="small"
                        type="link"
                        onClick={() => {
                          setInvoiceOrder(r);
                          invoiceForm.setFieldsValue({ invoiceType: "normal", title: "", taxNo: "", email: "" });
                        }}
                      >
                        申请开票
                      </Button>
                    );
                  },
                },
              ]}
            />
          </Card>
        )}

        {!!invoices.data?.length && (
          <Card title="发票申请记录">
            <Table
              rowKey="id"
              dataSource={invoices.data}
              scroll={{ x: "max-content" }}
              pagination={false}
              columns={[
                { title: "申请时间", dataIndex: "created_at", render: fmtTime },
                { title: "类型", dataIndex: "invoice_type", render: (v) => <Tag>{v === "special" ? "专用发票" : "电子普票"}</Tag> },
                { title: "发票抬头", dataIndex: "title" },
                { title: "税号", dataIndex: "tax_no", render: (v) => v || "-" },
                { title: "金额", dataIndex: "amount_fen", render: (v) => `¥${(Number(v) / 100).toFixed(2)}` },
                { title: "收票邮箱", dataIndex: "email" },
                {
                  title: "状态",
                  dataIndex: "status",
                  render: (v) =>
                    v === "issued" ? (
                      <Tag color="success">已开具</Tag>
                    ) : v === "rejected" ? (
                      <Tag color="error">已驳回</Tag>
                    ) : (
                      <Tag color="processing">开具中</Tag>
                    ),
                },
                { title: "说明", dataIndex: "remark", render: (v) => v || "-" },
              ]}
            />
          </Card>
        )}
        </>)}
      </Space>

      <Modal
        open={!!invoiceOrder}
        onCancel={() => setInvoiceOrder(null)}
        footer={null}
        title={invoiceOrder ? `申请开票 · ¥${(Number(invoiceOrder.amount_fen) / 100).toFixed(2)}` : "申请开票"}
        width={480}
        destroyOnHidden
      >
        <Form
          form={invoiceForm}
          layout="vertical"
          onFinish={async (values) => {
            const res = await run(
              () => post(`/billing/teams/${teamId}/invoices`, { ...values, orderId: invoiceOrder.id }),
              "开票申请已提交，审核通过后将发送至收票邮箱",
            );
            if (res) {
              setInvoiceOrder(null);
              invoices.reload();
            }
          }}
        >
          <Form.Item name="invoiceType" label="发票类型" rules={[{ required: true }]}>
            <Radio.Group
              options={[
                { value: "normal", label: "增值税电子普通发票" },
                { value: "special", label: "增值税专用发票" },
              ]}
            />
          </Form.Item>
          <Form.Item name="title" label="发票抬头（公司全称）" rules={[{ required: true, message: "请填写发票抬头" }]}>
            <Input placeholder="例如：XX 科技有限公司" />
          </Form.Item>
          <Form.Item name="taxNo" label="纳税人识别号 / 统一社会信用代码" rules={[{ required: true, message: "请填写税号" }]}>
            <Input placeholder="18 位统一社会信用代码" />
          </Form.Item>
          <Form.Item
            name="email"
            label="收票电子邮箱"
            rules={[
              { required: true, message: "请填写收票邮箱" },
              { type: "email", message: "邮箱格式不正确" },
            ]}
          >
            <Input placeholder="finance@company.com" />
          </Form.Item>
          <div style={{ textAlign: "right" }}>
            <Button type="primary" htmlType="submit">
              提交开票申请
            </Button>
          </div>
        </Form>
      </Modal>

      <Modal open={!!paying} onCancel={() => setPaying(null)} footer={null} title="微信扫码支付" centered>
        <div style={{ textAlign: "center", padding: "12px 0" }}>
          {paying?.qrcodeUrl ? (
            <img src={paying.qrcodeUrl} style={{ width: 220, height: 220 }} alt="支付二维码" />
          ) : (
            <Paragraph type="secondary">二维码生成失败，请重试或改用支付宝</Paragraph>
          )}
          <Paragraph type="secondary" style={{ marginTop: 12, marginBottom: 0 }}>
            请使用微信扫码完成支付，支付完成后页面自动刷新。
          </Paragraph>
        </div>
      </Modal>
    </PageContainer>
  );
}

/* ---------- 团队设置 ---------- */

export function TeamSettingsPage() {
  const { teamId } = useParams();
  const role = useTeamRole();
  const { refresh } = useSession();
  const nav = useNavigate();
  const team = useLoad(() => get(`/teams/${teamId}`), [teamId]);
  const logs = useLoad(() => (can(role, "member.manage") ? get<any[]>(`/teams/${teamId}/audit-logs`) : Promise.resolve([])), [teamId]);
  const [form] = Form.useForm();
  const [delOpen, setDelOpen] = useState(false);
  const [confirmText, setConfirmText] = useState("");

  useEffect(() => {
    if (team.data?.name) form.setFieldsValue({ name: team.data.name });
  }, [team.data, form]);

  return (
    <PageContainer title="团队设置">
      <Space direction="vertical" size={16} style={{ width: "100%" }}>
        <Card title="基本信息">
          <Form
            form={form}
            layout="inline"
            onFinish={(v) => run(() => patch(`/teams/${teamId}`, { name: v.name }), "已保存").then(refresh)}
          >
            <Form.Item name="name" label="团队名称" rules={[{ required: true }]}>
              <Input disabled={!can(role, "team.manage")} style={{ width: "100%", maxWidth: 280 }} />
            </Form.Item>
            {can(role, "team.manage") && (
              <Form.Item>
                <Button type="primary" htmlType="submit">
                  保存
                </Button>
              </Form.Item>
            )}
          </Form>
        </Card>

        {can(role, "member.manage") && (
          <Card title="操作日志" extra={<a onClick={() => nav(`/t/${teamId}/audit`)}>查看完整审计日志 →</a>}>
            <Table
              rowKey="id"
              size="small"
              scroll={{ x: "max-content" }}
              dataSource={logs.data ?? []}
              pagination={{ pageSize: 10 }}
              columns={[
                { title: "时间", dataIndex: "created_at", width: 160, render: fmtTime },
                { title: "操作人", dataIndex: "nickname", width: 140, render: (v) => v ?? "-" },
                { title: "动作", dataIndex: "action" },
              ]}
            />
          </Card>
        )}

        {can(role, "team.manage") && (
          <Card title="危险操作">
            <Button danger onClick={() => (setConfirmText(""), setDelOpen(true))}>
              删除团队
            </Button>
          </Card>
        )}
      </Space>

      <Modal
        open={delOpen}
        title="删除团队"
        onCancel={() => setDelOpen(false)}
        okText="确认删除"
        okButtonProps={{ danger: true, disabled: confirmText !== team.data?.name }}
        onOk={async () => {
          const ok = await run(() => del(`/teams/${teamId}`), "团队已删除");
          if (ok) {
            await refresh();
            nav("/console");
          }
        }}
      >
        <Paragraph>
          此操作不可恢复，将删除团队下的所有项目、客服、知识库与会话记录。请输入团队名称 <Text strong>{team.data?.name}</Text> 确认：
        </Paragraph>
        <Input value={confirmText} onChange={(e) => setConfirmText(e.target.value)} />
      </Modal>
    </PageContainer>
  );
}
