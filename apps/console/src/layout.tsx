import { useEffect, useMemo, useState } from "react";
import { Link, Outlet, useLocation, useNavigate, useParams } from "react-router";
import { ProLayout } from "@ant-design/pro-components";
import {
  KeyOutlined,
  ApiOutlined,
  AppstoreOutlined,
  BookOutlined,
  CloudServerOutlined,
  CreditCardOutlined,
  CustomerServiceOutlined,
  DashboardOutlined,
  DownOutlined,
  FolderOutlined,
  GlobalOutlined,
  HomeOutlined,
  IdcardOutlined,
  LogoutOutlined,
  MessageOutlined,
  PlusOutlined,
  ProfileOutlined,
  RobotOutlined,
  SafetyCertificateOutlined,
  SearchOutlined,
  SendOutlined,
  SettingOutlined,
  TeamOutlined,
  ThunderboltOutlined,
  UserOutlined,
  AuditOutlined,
} from "@ant-design/icons";
import { Badge, Button, Dropdown, Grid, Input, Modal, Result, Space, Tag, Tooltip, Typography } from "antd";
import { ROLE_LABELS, can, type Role } from "@lingda/shared";
import { get, post } from "./api";
import { useSession } from "./session";
import { Loading } from "./ui";
import { CopilotDrawer, openCopilot } from "./copilot";
import { ProfileModal } from "./components/avatar-picker";
import { ChangePasswordModal } from "./components/change-password";
import { useI18n } from "./i18n";

export function AppLayout() {
  const { teamId, projectId } = useParams();
  const loc = useLocation();
  const { me } = useSession();
  const { lang, toggleLang, t } = useI18n();
  const nav = useNavigate();
  const screens = Grid.useBreakpoint();
  const isMobile = !screens.md;
  const isXs = !screens.sm;
  const [projects, setProjects] = useState<{ id: string; name: string }[]>([]);
  const [savedProjectId, setSavedProjectId] = useState<string | null>(() =>
    teamId ? localStorage.getItem(`lingda:project:${teamId}`) : null,
  );
  const [pendingDeskCount, setPendingDeskCount] = useState(0);
  const [profileOpen, setProfileOpen] = useState(false);
  const [passwordOpen, setPasswordOpen] = useState(false);
  const [cmdOpen, setCmdOpen] = useState(false);
  const [cmdQuery, setCmdQuery] = useState("");
  const [cmdIdx, setCmdIdx] = useState(0);

  useEffect(() => {
    document.title = "灵答 · 控制台";
  }, []);

  useEffect(() => {
    if (teamId && projectId) {
      localStorage.setItem(`lingda:project:${teamId}`, projectId);
      setSavedProjectId(projectId);
    } else if (teamId) {
      setSavedProjectId(localStorage.getItem(`lingda:project:${teamId}`));
    }
  }, [teamId, projectId]);

  useEffect(() => {
    if (!teamId) return;
    localStorage.setItem("lingda:team", teamId);
    get(`/teams/${teamId}/projects`)
      .then(setProjects)
      .catch(() => setProjects([]));
  }, [teamId, projectId]);

  const team = me?.teams.find((t) => t.id === teamId);
  const canHandleDesk = can((team?.role ?? "viewer") as Role, "conversation.handle");

  useEffect(() => {
    if (!teamId || !canHandleDesk) return;
    const loadPending = () =>
      get<{ counts?: { pending_human?: number } }>(`/teams/${teamId}/desk/conversations?bucket=pending_human`)
        .then((d) => setPendingDeskCount(Number(d?.counts?.pending_human ?? 0)))
        .catch(() => {});
    loadPending();
    const timer = setInterval(loadPending, 45000);
    return () => clearInterval(timer);
  }, [teamId, canHandleDesk]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setCmdQuery("");
        setCmdIdx(0);
        setCmdOpen((o) => !o);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const project =
    projects.find((p) => p.id === projectId) ??
    projects.find((p) => p.id === savedProjectId) ??
    projects[0];
  const base = `/t/${teamId}`;

  const { route, leafPaths } = useMemo(() => {
    const routes: any[] = [{ path: base, name: t("项目", "Projects"), icon: <AppstoreOutlined /> }];
    const leaves: string[] = [base];
    if (project) {
      const pb = `${base}/p/${project.id}`;
      const projectChildren = [
        { path: pb, name: t("概览", "Overview"), icon: <DashboardOutlined /> },
        { path: `${pb}/agents`, name: t("AI 客服", "AI Agents"), icon: <RobotOutlined /> },
        { path: `${pb}/tools`, name: t("工具 / MCP", "Tools / MCP"), icon: <ApiOutlined /> },
        { path: `${pb}/integrations`, name: t("业务对接 / API", "Integrations"), icon: <CloudServerOutlined /> },
        { path: `${pb}/skills`, name: "Skills", icon: <ThunderboltOutlined /> },
        { path: `${pb}/knowledge`, name: t("知识库", "Knowledge"), icon: <BookOutlined /> },
        { path: `${pb}/channels`, name: t("渠道", "Channels"), icon: <SendOutlined /> },
        { path: `${pb}/conversations`, name: t("会话", "Conversations"), icon: <MessageOutlined /> },
        { path: `${pb}/tickets`, name: t("服务工单", "Tickets"), icon: <ProfileOutlined /> },
        { path: `${pb}/contacts`, name: t("客户线索", "Contacts"), icon: <IdcardOutlined /> },
      ];
      leaves.push(...projectChildren.map((c) => c.path));
      routes.push({
        path: `${pb}-group`,
        name: project.name,
        icon: <FolderOutlined />,
        routes: projectChildren,
      });
    }
    const teamChildren = [
      { path: `${base}/members`, name: t("成员", "Members"), icon: <TeamOutlined /> },
      { path: `${base}/models`, name: t("模型", "Models"), icon: <CloudServerOutlined /> },
      {
        path: `${base}/billing`,
        name: me?.auth?.billing === false ? t("用量统计", "Usage") : t("套餐与用量", "Billing"),
        icon: <CreditCardOutlined />,
      },
      { path: `${base}/settings`, name: t("团队设置", "Settings"), icon: <SettingOutlined /> },
      ...(can((team?.role ?? "viewer") as Role, "member.manage")
        ? [{ path: `${base}/audit`, name: t("审计日志", "Audit Log"), icon: <AuditOutlined /> }]
        : []),
    ];
    leaves.push(...teamChildren.map((c) => c.path));
    routes.push({
      path: `${base}/team-group`,
      name: t("团队", "Team"),
      icon: <TeamOutlined />,
      routes: teamChildren,
    });
    if (me?.user?.isPlatformAdmin) {
      const adminPath = "/admin";
      leaves.push(adminPath);
      routes.push({ path: adminPath, name: t("平台管理", "Admin"), icon: <SafetyCertificateOutlined /> });
    }
    return { route: { path: "/", routes }, leafPaths: leaves };
  }, [base, project, me?.user?.isPlatformAdmin, me?.auth?.billing, t, team?.role]);

  const selectedKey = useMemo(() => {
    const exact = leafPaths.find((p) => loc.pathname === p);
    if (exact) return exact;
    return leafPaths
      .filter((p) => loc.pathname.startsWith(`${p}/`))
      .sort((a, b) => b.length - a.length)[0];
  }, [leafPaths, loc.pathname]);

  if (!me) return <Loading />;
  if (!me.user) {
    nav("/login");
    return null;
  }
  if (!team) {
    return (
      <Result
        status="404"
        title="团队不存在或无权访问"
        extra={
          <Button type="primary" onClick={() => nav("/console")}>
            返回
          </Button>
        }
      />
    );
  }

  const logout = async () => {
    const r = await post("/api/auth/logout");
    location.href = r.logoutUrl ?? "/login";
  };

    const navItems: { key: string; group: string; label: string; keywords: string; run: () => void }[] = [
      ...(canHandleDesk
        ? [
            { key: "desk-inbox", group: "客服工作台", label: "工作台 · 实时接待队列", keywords: "desk inbox kefu jiedai", run: () => nav(`${base}/desk`) },
            { key: "desk-tickets", group: "客服工作台", label: "工作台 · 跨项目服务工单", keywords: "tickets gongdan sla", run: () => nav(`${base}/desk?view=tickets`) },
            { key: "desk-contacts", group: "客服工作台", label: "工作台 · 团队客户名录", keywords: "contacts crm kehu", run: () => nav(`${base}/desk?view=contacts`) },
            { key: "desk-stats", group: "客服工作台", label: "工作台 · 坐席统计看板", keywords: "stats tongji", run: () => nav(`${base}/desk?view=stats`) },
          ]
        : []),
      ...(project
        ? [
            { key: "proj-overview", group: `项目 · ${project.name}`, label: "项目概览", keywords: "overview gailan", run: () => nav(`${base}/p/${project.id}`) },
            { key: "proj-agents", group: `项目 · ${project.name}`, label: "AI 客服管理", keywords: "agents kefu bot", run: () => nav(`${base}/p/${project.id}/agents`) },
            { key: "proj-kb", group: `项目 · ${project.name}`, label: "知识库与文档", keywords: "knowledge kb", run: () => nav(`${base}/p/${project.id}/knowledge`) },
            { key: "proj-tools", group: `项目 · ${project.name}`, label: "工具 / MCP", keywords: "tools mcp", run: () => nav(`${base}/p/${project.id}/tools`) },
            { key: "proj-api", group: `项目 · ${project.name}`, label: "业务对接 / API", keywords: "integrations api", run: () => nav(`${base}/p/${project.id}/integrations`) },
            { key: "proj-skills", group: `项目 · ${project.name}`, label: "Skills 技能包", keywords: "skills", run: () => nav(`${base}/p/${project.id}/skills`) },
            { key: "proj-channels", group: `项目 · ${project.name}`, label: "发布渠道与嵌入代码", keywords: "channels widget", run: () => nav(`${base}/p/${project.id}/channels`) },
            { key: "proj-convs", group: `项目 · ${project.name}`, label: "项目会话记录", keywords: "conversations", run: () => nav(`${base}/p/${project.id}/conversations`) },
            { key: "proj-tickets", group: `项目 · ${project.name}`, label: "项目服务工单", keywords: "tickets", run: () => nav(`${base}/p/${project.id}/tickets`) },
            { key: "proj-contacts", group: `项目 · ${project.name}`, label: "项目客户线索", keywords: "contacts", run: () => nav(`${base}/p/${project.id}/contacts`) },
          ]
        : []),
      ...projects
        .filter((p) => p.id !== project?.id)
        .map((p) => ({
          key: `switch-${p.id}`,
          group: "切换项目",
          label: `切换到项目：${p.name}`,
          keywords: `project ${p.name}`,
          run: () => nav(`${base}/p/${p.id}`),
        })),
      { key: "team-projects", group: "团队管理", label: "全部项目列表", keywords: "projects", run: () => nav(base) },
      { key: "team-members", group: "团队管理", label: "成员与客服形象管理", keywords: "members chengyuan invite", run: () => nav(`${base}/members`) },
      { key: "team-models", group: "团队管理", label: "模型与供应商配置", keywords: "models llm api key", run: () => nav(`${base}/models`) },
      { key: "team-billing", group: "团队管理", label: "套餐与用量账单", keywords: "billing quota", run: () => nav(`${base}/billing`) },
      { key: "team-settings", group: "团队管理", label: "团队设置", keywords: "settings", run: () => nav(`${base}/settings`) },
      { key: "me-profile", group: "个人设置", label: "设置个人客服名称与头像", keywords: "profile avatar", run: () => setProfileOpen(true) },
    ];
    const q = cmdQuery.trim().toLowerCase();
    const filteredCmds = q
      ? navItems.filter((it) => it.label.toLowerCase().includes(q) || it.group.toLowerCase().includes(q) || it.keywords.includes(q))
      : navItems;

    return (
      <ProLayout
      layout="mix"
      contentWidth="Fluid"
      siderWidth={224}
      fixSiderbar
      title="灵答"
      logo="/logo.png"
      onMenuHeaderClick={() => nav("/console")}
      location={{ pathname: loc.pathname }}
      route={route}
      menu={{ defaultOpenAll: true, ignoreFlatMenu: true }}
      menuProps={{ selectedKeys: selectedKey ? [selectedKey] : [] }}
      menuItemRender={(item, dom) => {
        const content =
          item.pro_layout_parentKeys?.length && item.icon ? (
            <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
              {item.icon}
              <span>{item.name}</span>
            </span>
          ) : (
            dom
          );
        return item.path ? <Link to={item.path}>{content}</Link> : content;
      }}
      token={{
        sider: {
          colorMenuBackground: "#fafafa",
          colorTextMenu: "#3f3f46",
          colorTextMenuSelected: "#09090b",
          colorBgMenuItemSelected: "#eceef2",
          colorTextMenuItemHover: "#09090b",
          colorBgMenuItemHover: "#f4f4f5",
        },
        header: {
          colorBgHeader: "#ffffff",
          heightLayoutHeader: 56,
        },
        pageContainer: {
          paddingInlinePageContainerContent: isMobile ? 12 : 28,
          paddingBlockPageContainerContent: isMobile ? 12 : 20,
        },
      }}
      headerContentRender={() => (
        <div className="ld-hdr-crumbs">
          <Dropdown
            trigger={["click"]}
            menu={{
              items: [
                ...me.teams.map((tm) => ({
                  key: tm.id,
                  label: (
                    <Space>
                      <span>{tm.name}</span>
                      {tm.id === teamId && (
                        <Tag style={{ background: "#eff6ff", borderColor: "#bfdbfe", color: "#1d4ed8", marginInlineEnd: 0 }}>
                          {t("当前", "Active")}
                        </Tag>
                      )}
                    </Space>
                  ),
                  onClick: () => nav(`/t/${tm.id}`),
                })),
                { type: "divider" },
                {
                  key: "new",
                  icon: <PlusOutlined />,
                  label: t("新建团队", "New Team"),
                  onClick: () => nav("/onboarding"),
                },
              ],
            }}
          >
            <button type="button" className="ld-hdr-crumb">
              <span
                style={{
                  width: 18,
                  height: 18,
                  borderRadius: 5,
                  background: "#18181b",
                  color: "#fff",
                  fontSize: 10.5,
                  fontWeight: 700,
                  display: "inline-flex",
                  alignItems: "center",
                  justifyContent: "center",
                  flexShrink: 0,
                }}
              >
                {(team.name || "T").slice(0, 1).toUpperCase()}
              </span>
              <span
                style={{
                  maxWidth: isXs ? 74 : isMobile ? 104 : 150,
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                  whiteSpace: "nowrap",
                }}
              >
                {team.name}
              </span>
              {screens.lg && (
                <Tag style={{ marginInlineEnd: 0, background: "#f4f4f5", borderColor: "#e4e4e7", color: "#52525b", fontSize: 11, lineHeight: "18px" }}>
                  {ROLE_LABELS[team.role as Role]}
                </Tag>
              )}
              <DownOutlined style={{ fontSize: 10, color: "#71717a" }} />
            </button>
          </Dropdown>

          {!isMobile && projects.length > 0 && (
            <>
              <span className="ld-hdr-sep">/</span>
              <Dropdown
                trigger={["click"]}
                menu={{
                  items: [
                    {
                      key: "all-projects",
                      icon: <AppstoreOutlined />,
                      label: t("全部项目", "All Projects"),
                      onClick: () => nav(base),
                    },
                    { type: "divider" },
                    ...projects.map((p) => ({
                      key: p.id,
                      label: (
                        <Space>
                          <span>{p.name}</span>
                          {p.id === project?.id && (
                            <Tag style={{ background: "#eff6ff", borderColor: "#bfdbfe", color: "#1d4ed8", marginInlineEnd: 0 }}>
                              {t("当前", "Active")}
                            </Tag>
                          )}
                        </Space>
                      ),
                      onClick: () => nav(`${base}/p/${p.id}`),
                    })),
                  ],
                }}
              >
                <button type="button" className="ld-hdr-crumb">
                  <FolderOutlined style={{ color: "#71717a", fontSize: 13 }} />
                  <span style={{ maxWidth: 160, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                    {project?.name || t("选择项目", "Select Project")}
                  </span>
                  <DownOutlined style={{ fontSize: 10, color: "#71717a" }} />
                </button>
              </Dropdown>
            </>
          )}
        </div>
      )}
      actionsRender={() => [
        <Tooltip key="cmdk" title={isMobile ? t("快速跳转 (⌘K)", "Quick Jump (⌘K)") : undefined}>
          <Button
            size="small"
            icon={<SearchOutlined />}
            style={{
              height: 32,
              padding: isMobile ? "0 8px" : "0 10px",
              color: "#52525b",
              background: "#f4f4f5",
              borderColor: "#e4e4e7",
              borderRadius: 8,
            }}
            onClick={() => {
              setCmdQuery("");
              setCmdIdx(0);
              setCmdOpen(true);
            }}
          >
            {!isMobile && (
              <>
                {screens.lg ? t("搜索", "Search") : ""}
                <kbd
                  style={{
                    fontSize: 10.5,
                    color: "#71717a",
                    background: "#ffffff",
                    border: "1px solid #d4d4d8",
                    borderRadius: 4,
                    padding: "0 4px",
                    marginLeft: screens.lg ? 6 : 2,
                    fontFamily: "inherit",
                  }}
                >
                  ⌘K
                </kbd>
              </>
            )}
          </Button>
        </Tooltip>,
        ...(canHandleDesk
          ? [
              isMobile ? (
                <Tooltip key="desk" title={t("客服工作台", "Service Desk")}>
                  <Badge count={pendingDeskCount} size="small">
                    <Button
                      size="small"
                      style={{ height: 32, width: 32, borderRadius: 8 }}
                      icon={<CustomerServiceOutlined style={{ color: "#18181b" }} />}
                      onClick={() => nav(`/t/${teamId}/desk`)}
                    />
                  </Badge>
                </Tooltip>
              ) : (
                <Badge key="desk" count={pendingDeskCount} size="small" offset={[-4, 2]}>
                  <Button
                    size="small"
                    style={{ height: 32, padding: "0 11px", borderRadius: 8, fontSize: 13 }}
                    icon={<CustomerServiceOutlined style={{ color: "#18181b" }} />}
                    onClick={() => nav(`/t/${teamId}/desk`)}
                  >
                    {t("客服工作台", "Service Desk")}
                  </Button>
                </Badge>
              ),
            ]
          : []),
        ...(can(team.role as Role, "config.edit")
          ? [
              <Button
                key="copilot"
                type="primary"
                size="small"
                style={{
                  height: 32,
                  padding: isXs ? "0 9px" : "0 12px",
                  background: "#18181b",
                  borderColor: "#18181b",
                  color: "#ffffff",
                  borderRadius: 8,
                  fontSize: 13,
                  boxShadow: "none",
                }}
                icon={<ThunderboltOutlined />}
                onClick={() => openCopilot()}
              >
                {isXs ? "AI" : t("AI 助手", "Copilot")}
              </Button>,
            ]
          : []),
      ]}
      avatarProps={{
        src: team.display_avatar || me.user.avatar || undefined,
        icon: <UserOutlined />,
        title: isMobile ? undefined : team.display_name || me.user.nickname || t("用户", "User"),
        size: "small",
        render: (_, dom) => (
          <Dropdown
            trigger={["click"]}
            placement="bottomRight"
            menu={{
              items: [
                {
                  key: "user-meta",
                  disabled: true,
                  style: { cursor: "default", opacity: 1, paddingBlock: 6 },
                  label: (
                    <div style={{ lineHeight: 1.4 }}>
                      <div style={{ fontWeight: 600, color: "#09090b", fontSize: 13 }}>
                        {team.display_name || me.user?.nickname || t("用户", "User")}
                      </div>
                      <div style={{ fontSize: 11.5, color: "#71717a" }}>
                        {team.name} · {ROLE_LABELS[team.role as Role]}
                      </div>
                    </div>
                  ),
                },
                { type: "divider" },
                {
                  key: "profile",
                  icon: <UserOutlined />,
                  label: t("个人资料与客服形象", "Profile & Agent Persona"),
                  onClick: () => setProfileOpen(true),
                },
                ...(isMobile && canHandleDesk
                  ? [
                      {
                        key: "desk",
                        icon: <CustomerServiceOutlined />,
                        label: t("进入客服工作台", "Open Service Desk"),
                        onClick: () => nav(`/t/${teamId}/desk`),
                      },
                    ]
                  : []),
                {
                  key: "lang",
                  icon: <GlobalOutlined />,
                  label: lang === "en" ? "切换到简体中文" : "Switch to English",
                  onClick: toggleLang,
                },
                ...(me?.user?.isPlatformAdmin
                  ? [
                      {
                        key: "admin",
                        icon: <SafetyCertificateOutlined />,
                        label: t("平台管理后台", "Platform Admin"),
                        onClick: () => nav("/admin"),
                      },
                    ]
                  : []),
                ...(me?.auth?.mode === "local"
                  ? [{ key: "password", icon: <KeyOutlined />, label: t("修改密码", "Change password"), onClick: () => setPasswordOpen(true) }]
                  : []),
                { key: "home", icon: <HomeOutlined />, label: t("返回官网", "Back to Website"), onClick: () => nav("/") },
                { type: "divider" },
                { key: "logout", icon: <LogoutOutlined />, label: t("退出登录", "Sign out"), danger: true, onClick: logout },
              ],
            }}
          >
            {dom}
          </Dropdown>
        ),
      }}
    >
      <div style={{ width: "100%" }}>
        <Outlet />
      </div>
      {can(team.role as Role, "config.edit") && <CopilotDrawer teamId={teamId!} projectId={project?.id} />}
      <ChangePasswordModal open={passwordOpen} onClose={() => setPasswordOpen(false)} />
      <ProfileModal
        open={profileOpen}
        onClose={() => setProfileOpen(false)}
        teamId={teamId}
        initialProfile={{
          nickname: team.display_name || me.user.nickname,
          title: team.display_title || me.user.title,
          avatar: team.display_avatar || me.user.avatar,
        }}
      />
      <Modal
        open={cmdOpen}
        onCancel={() => setCmdOpen(false)}
        footer={null}
        width={520}
        closable={false}
        styles={{ body: { padding: 14 } }}
        destroyOnHidden
      >
        <Input
          autoFocus
          allowClear
          prefix={<SearchOutlined style={{ color: "#94a3b8" }} />}
          placeholder="搜索页面、功能或切换项目（↑↓ 选择，Enter 跳转）"
          value={cmdQuery}
          onChange={(e) => {
            setCmdQuery(e.target.value);
            setCmdIdx(0);
          }}
          onKeyDown={(e) => {
            if (!filteredCmds.length) return;
            if (e.key === "ArrowDown") {
              e.preventDefault();
              setCmdIdx((i) => (i + 1) % filteredCmds.length);
            } else if (e.key === "ArrowUp") {
              e.preventDefault();
              setCmdIdx((i) => (i - 1 + filteredCmds.length) % filteredCmds.length);
            } else if (e.key === "Enter") {
              e.preventDefault();
              const picked = filteredCmds[Math.min(cmdIdx, filteredCmds.length - 1)];
              if (picked) {
                setCmdOpen(false);
                picked.run();
              }
            }
          }}
        />
        <div style={{ maxHeight: 340, overflowY: "auto", marginTop: 10 }}>
          {!filteredCmds.length ? (
            <div style={{ padding: "24px 0", textAlign: "center", color: "#94a3b8", fontSize: 13 }}>未找到匹配的功能或页面</div>
          ) : (
            filteredCmds.map((it, idx) => {
              const active = idx === Math.min(cmdIdx, filteredCmds.length - 1);
              return (
                <div
                  key={it.key}
                  onMouseEnter={() => setCmdIdx(idx)}
                  onClick={() => {
                    setCmdOpen(false);
                    it.run();
                  }}
                  style={{
                    padding: "8px 12px",
                    borderRadius: 8,
                    cursor: "pointer",
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    background: active ? "#eef2ff" : "transparent",
                  }}
                >
                  <Typography.Text strong={active} style={{ fontSize: 13.5, color: active ? "#3730a3" : "#0f172a" }}>
                    {it.label}
                  </Typography.Text>
                  <Typography.Text type="secondary" style={{ fontSize: 11.5 }}>
                    {it.group}
                  </Typography.Text>
                </div>
              );
            })
          )}
        </div>
      </Modal>
    </ProLayout>
  );
}
