import { Suspense, lazy, StrictMode, type ComponentType } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, Navigate, Route, Routes } from "react-router";
import { App as AntdApp, ConfigProvider } from "antd";
import zhCN from "antd/locale/zh_CN";
import enUS from "antd/locale/en_US";
import dayjs from "dayjs";
import "dayjs/locale/zh-cn";
import "dayjs/locale/en";
import "./index.css";
import { I18nProvider, useI18n } from "./i18n";
import { SessionProvider, useSession } from "./session";
import { AntdBridge, Loading } from "./ui";
import { HomePage } from "./pages/home";
import { LoginPage } from "./pages/auth";
import { OfficialSupportWidget } from "./components/official-widget";

dayjs.locale("zh-cn");

function lazyNamed<T extends Record<string, ComponentType<any>>, K extends keyof T>(
  loader: () => Promise<T>,
  key: K,
) {
  return lazy(() => loader().then((m) => ({ default: m[key] })));
}

const AppLayout = lazyNamed(() => import("./layout"), "AppLayout");
const DocsPage = lazyNamed(() => import("./pages/docs"), "DocsPage");
const TermsPage = lazyNamed(() => import("./pages/legal"), "TermsPage");
const PrivacyPage = lazyNamed(() => import("./pages/legal"), "PrivacyPage");
const OnboardingPage = lazyNamed(() => import("./pages/auth"), "OnboardingPage");
const InvitePage = lazyNamed(() => import("./pages/auth"), "InvitePage");
const TeamHome = lazyNamed(() => import("./pages/team"), "TeamHome");
const MembersPage = lazyNamed(() => import("./pages/team"), "MembersPage");
const ModelsPage = lazyNamed(() => import("./pages/team"), "ModelsPage");
const BillingPage = lazyNamed(() => import("./pages/team"), "BillingPage");
const TeamSettingsPage = lazyNamed(() => import("./pages/team"), "TeamSettingsPage");
const AuditPage = lazyNamed(() => import("./pages/audit"), "AuditPage");
const ProjectOverview = lazyNamed(() => import("./pages/agents"), "ProjectOverview");
const AgentsPage = lazyNamed(() => import("./pages/agents"), "AgentsPage");
const AgentEditPage = lazyNamed(() => import("./pages/agents"), "AgentEditPage");
const ToolsPage = lazyNamed(() => import("./pages/tools"), "ToolsPage");
const ToolSourcePage = lazyNamed(() => import("./pages/tools"), "ToolSourcePage");
const IntegrationsPage = lazyNamed(() => import("./pages/integrations"), "IntegrationsPage");
const SkillsPage = lazyNamed(() => import("./pages/tools"), "SkillsPage");
const KnowledgePage = lazyNamed(() => import("./pages/knowledge"), "KnowledgePage");
const KnowledgeBasePage = lazyNamed(() => import("./pages/knowledge"), "KnowledgeBasePage");
const ChannelsPage = lazyNamed(() => import("./pages/channels"), "ChannelsPage");
const ConversationsPage = lazyNamed(() => import("./pages/channels"), "ConversationsPage");
const TicketsPage = lazyNamed(() => import("./pages/tickets"), "TicketsPage");
const ContactsPage = lazyNamed(() => import("./pages/contacts"), "ContactsPage");
const AdminPage = lazyNamed(() => import("./pages/admin"), "AdminPage");
const DeskPage = lazyNamed(() => import("./pages/desk"), "DeskPage");

function ConsoleRoot() {
  const { me } = useSession();
  if (!me) return <Loading />;
  if (!me.user) return <Navigate to="/login" replace />;
  if (!me.teams.length) return <Navigate to="/onboarding" replace />;
  const last = localStorage.getItem("lingda:team");
  const team = me.teams.find((t) => t.id === last) ?? me.teams[0];
  return <Navigate to={team.role === "agent" ? `/t/${team.id}/desk` : `/t/${team.id}`} replace />;
}

function DeskRoot() {
  const { me } = useSession();
  if (!me) return <Loading />;
  if (!me.user) return <Navigate to="/login?next=%2Fdesk" replace />;
  if (!me.teams.length) return <Navigate to="/onboarding" replace />;
  const last = localStorage.getItem("lingda:team");
  const team = me.teams.find((t) => t.id === last) ?? me.teams[0];
  return <Navigate to={`/t/${team.id}/desk`} replace />;
}

/** 根路径：配置了官网首页时展示首页，否则（自部署默认）直接进控制台 */
function RootPage() {
  const { me } = useSession();
  if (!me) return <Loading />;
  if (me.auth?.homepage !== "landing") return <Navigate to="/console" replace />;
  return <HomePage />;
}

/** 控制台客服浮窗：仅在实例配置了支持渠道时挂载 */
function OfficialWidgetGate() {
  const { me } = useSession();
  const channel = me?.auth?.supportChannel;
  return channel ? <OfficialSupportWidget channel={channel} /> : null;
}

function Router() {
  return (
    <BrowserRouter>
      <Suspense fallback={<Loading />}>
        <Routes>
          <Route path="/" element={<RootPage />} />
          <Route path="/docs" element={<DocsPage />} />
          <Route path="/terms" element={<TermsPage />} />
          <Route path="/privacy" element={<PrivacyPage />} />
          <Route path="/console" element={<ConsoleRoot />} />
          <Route path="/desk" element={<DeskRoot />} />
          <Route path="/t/:teamId/desk" element={<DeskPage />} />
          <Route path="/login" element={<LoginPage />} />
          <Route path="/onboarding" element={<OnboardingPage />} />
          <Route path="/invite/:code" element={<InvitePage />} />
          <Route path="/admin/*" element={<AdminPage />} />
          <Route path="/t/:teamId" element={<AppLayout />}>
            <Route index element={<TeamHome />} />
            <Route path="members" element={<MembersPage />} />
            <Route path="models" element={<ModelsPage />} />
            <Route path="billing" element={<BillingPage />} />
            <Route path="settings" element={<TeamSettingsPage />} />
            <Route path="audit" element={<AuditPage />} />
            <Route path="p/:projectId" element={<ProjectOverview />} />
            <Route path="p/:projectId/agents" element={<AgentsPage />} />
            <Route path="p/:projectId/agents/:agentId" element={<AgentEditPage />} />
            <Route path="p/:projectId/tools" element={<ToolsPage />} />
            <Route path="p/:projectId/tools/:sourceId" element={<ToolSourcePage />} />
            <Route path="p/:projectId/integrations" element={<IntegrationsPage />} />
            <Route path="p/:projectId/skills" element={<SkillsPage />} />
            <Route path="p/:projectId/knowledge" element={<KnowledgePage />} />
            <Route path="p/:projectId/knowledge/:kbId" element={<KnowledgeBasePage />} />
            <Route path="p/:projectId/channels" element={<ChannelsPage />} />
            <Route path="p/:projectId/conversations" element={<ConversationsPage />} />
            <Route path="p/:projectId/tickets" element={<TicketsPage />} />
            <Route path="p/:projectId/contacts" element={<ContactsPage />} />
            <Route path="admin/*" element={<Navigate to="/admin" replace />} />
          </Route>
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
        <OfficialWidgetGate />
      </Suspense>
    </BrowserRouter>
  );
}

function AntdRoot() {
  const { lang } = useI18n();
  return (
    <ConfigProvider
      locale={lang === "en" ? enUS : zhCN}
      theme={{
        token: {
          colorPrimary: "#2563EB",
          colorInfo: "#2563EB",
          colorText: "#09090B",
          colorTextSecondary: "#52525B",
          colorTextTertiary: "#71717A",
          colorBorder: "#E4E4E7",
          colorBorderSecondary: "#F4F4F5",
          colorBgLayout: "#FAFAFA",
          colorBgContainer: "#FFFFFF",
          borderRadius: 8,
          borderRadiusLG: 12,
          controlHeight: 36,
          fontFamily: '"Inter", -apple-system, BlinkMacSystemFont, "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif',
          boxShadowSecondary: "0 12px 32px rgba(9, 9, 11, 0.08)",
        },
        components: {
          Layout: { bodyBg: "#FAFAFA", headerBg: "#FFFFFF", siderBg: "#FAFAFA" },
          Card: { borderRadiusLG: 12, headerFontSize: 14, headerHeight: 46 },
          Button: { fontWeight: 500, primaryShadow: "none", defaultBorderColor: "#D4D4D8", borderRadius: 8 },
          Table: { headerBg: "#FAFAFA", headerColor: "#52525B", borderColor: "#F4F4F5", rowHoverBg: "#FAFAFA", headerBorderRadius: 8 },
          Input: { activeShadow: "0 0 0 3px rgba(37, 99, 235, 0.12)", hoverBorderColor: "#A1A1AA" },
          Select: { optionSelectedBg: "#EFF6FF" },
          Tag: { borderRadiusSM: 6 },
          Segmented: { trackBg: "#F4F4F5", itemSelectedBg: "#FFFFFF", itemColor: "#52525B", itemSelectedColor: "#09090B" },
        },
      }}
    >
      <AntdApp style={{ height: "100%" }}>
        <AntdBridge />
        <SessionProvider>
          <Router />
        </SessionProvider>
      </AntdApp>
    </ConfigProvider>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <I18nProvider>
      <AntdRoot />
    </I18nProvider>
  </StrictMode>,
);
