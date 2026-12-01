import { useEffect, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router";
import { ArrowLeftOutlined, CheckCircleOutlined, LockOutlined, LoginOutlined, MailOutlined, SafetyCertificateOutlined, TeamOutlined, UserOutlined } from "@ant-design/icons";
import { Alert, Button, Card, Form, Grid, Input, Result, Segmented, Space, Tag, Typography } from "antd";
import { ROLE_LABELS, type Role } from "@lingda/shared";
import { get, post } from "../api";
import { useI18n } from "../i18n";
import { usePageSeo } from "../lib/seo";
import { useSession } from "../session";
import { Loading, run } from "../ui";

const { Title, Paragraph, Text } = Typography;

export function LoginPage() {
  const [params] = useSearchParams();
  const { me, refresh } = useSession();
  const { t, isEn } = useI18n();
  const nav = useNavigate();
  const screens = Grid.useBreakpoint();
  const next = params.get("next") ?? "/console";
  const local = me?.auth?.mode !== "oauth";
  const provider = me?.auth?.providerName ?? "SSO";
  // 从 /invite/<code> 跳转过来时带上邀请码，未开放注册的实例也允许受邀人注册
  const inviteCode = next.match(/^\/invite\/([^/?#]+)/)?.[1];
  const canSignup = !!me?.auth?.allowSignup || !!inviteCode;
  const [tab, setTab] = useState<"login" | "register">("login");
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState("");
  useEffect(() => {
    if (me?.auth?.needsSetup) setTab("register");
  }, [me?.auth?.needsSetup]);

  const submitLocal = async (v: { email: string; password: string; nickname?: string }) => {
    setBusy(true);
    setFormError("");
    try {
      await post(tab === "login" ? "/api/auth/local/login" : "/api/auth/local/register", { ...v, invite: inviteCode });
      await refresh();
      nav(next, { replace: true });
    } catch (e: any) {
      setFormError(e?.message ?? t("登录失败，请重试", "Sign-in failed, please retry"));
    } finally {
      setBusy(false);
    }
  };
  const error = params.get("error");

  const errorsMap: Record<string, string> = {
    state: t("登录状态已过期，请重试", "Login state expired, please try again"),
    token: t("换取登录凭证失败，请重试", "Failed to exchange login token, please retry"),
    verify: t("登录凭证校验失败", "Token verification failed"),
    id_token: t("登录服务未返回身份信息", "Identity provider returned no user claims"),
  };

  usePageSeo({
    title: t("登录 · 灵答 LingDa", "Sign in · LingDa AI"),
    description: t("登录灵答 LingDa 企业级 AI 客服管理控制台与人工工作台。", "Sign in to the LingDa Enterprise AI Support Console and Agent Desk."),
    canonicalPath: "/login",
    noindex: true,
  });

  useEffect(() => {
    if (me?.user) nav(next, { replace: true });
  }, [me, nav, next]);

  return (
    <div style={{ display: "flex", minHeight: "100%", background: "#fff" }}>
      {screens.lg && (
        <div className="ld-auth-brand">
          <Link to="/" style={{ display: "inline-flex", alignItems: "center", gap: 12, textDecoration: "none", color: "#fff" }}>
            <img src="/logo.png" alt="灵答" style={{ width: 38, height: 38, borderRadius: 9, background: "#fff", padding: 2 }} />
            <div>
              <div style={{ fontSize: 17, fontWeight: 700, lineHeight: 1.2 }}>{t("灵答 LingDa", "LingDa AI")}</div>
              <div style={{ fontSize: 12, color: "#94a3b8" }}>{t("企业级 AI 客服与业务 Agent 平台", "Enterprise AI Customer Service & Business Agent Platform")}</div>
            </div>
          </Link>

          <div>
            <span style={{ display: "inline-block", fontSize: 11.5, fontWeight: 600, letterSpacing: "0.08em", textTransform: "uppercase", color: "#93c5fd", marginBottom: 14 }}>
              Enterprise AI Support Platform
            </span>
            <Title level={1} style={{ color: "#ffffff", fontSize: 36, lineHeight: 1.24, marginBottom: 24, fontWeight: 700, letterSpacing: "-0.025em" }}>
              {t("连接企业知识与业务接口", "Connect Knowledge & APIs")}
              <br />
              {t("构建自动化服务闭环", "Automate Every Support Flow")}
            </Title>
            <Space direction="vertical" size={14} style={{ fontSize: 15, color: "#cbd5e1" }}>
              {[
                t("一行异步脚本嵌入可放大网页客服浮窗与独立聊天页", "One async script embeds a 5-language expandable support widget"),
                t("原生支持 MCP、OpenAPI 3.0 与 Agent Skills 业务闭环执行", "Native remote MCP, OpenAPI 3.0, and Agent Skills execution"),
                t("知识库向量 + 关键词混合召回，复杂诉求无缝转人工坐席", "Hybrid pgvector + keyword RAG with instant human handoff"),
                t("多团队、多项目严格隔离，支持自有模型 API Key 零额度消耗", "Strict multi-tenant isolation & BYOK with zero platform quota usage"),
              ].map((line) => (
                <Space key={line} size={10} align="start">
                  <CheckCircleOutlined style={{ color: "#34d399", marginTop: 4 }} />
                  <span>{line}</span>
                </Space>
              ))}
            </Space>
          </div>

          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 12, borderTop: "1px solid rgba(255,255,255,0.1)", paddingTop: 18 }}>
            <Space size={16} style={{ fontSize: 12, color: "#a1a1aa" }}>
              <span><SafetyCertificateOutlined style={{ color: "#93c5fd", marginRight: 5 }} />{t("AES-256-GCM 凭据加密", "AES-256-GCM Encryption")}</span>
              <span>{t("多租户隔离", "Multi-tenant Isolation")}</span>
              <span>{local ? t("自部署 · 数据自主可控", "Self-hosted") : t("统一身份认证", "Single Sign-On")}</span>
            </Space>
            <Text style={{ color: "#71717a", fontSize: 12 }}>{isEn ? "© 2026 Keorigin Technology" : "© 2026 重庆科原基算信息科技有限公司"}</Text>
          </div>
        </div>
      )}

      <div style={{ flex: 1, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", padding: 24, background: "#f8fafc" }}>
        <div style={{ width: "100%", maxWidth: 420 }}>
          <div style={{ marginBottom: 16 }}>
            <Link to="/" style={{ color: "#64748b", fontSize: 13.5, display: "inline-flex", alignItems: "center", gap: 6 }}>
              <ArrowLeftOutlined />
              <span>{t("返回灵答官网", "Back to LingDa Home")}</span>
            </Link>
          </div>
          <Card style={{ width: "100%", borderRadius: 16, borderColor: "#e2e8f0", boxShadow: "0 12px 32px rgba(15,23,42,0.06)" }} styles={{ body: { padding: "32px 30px" } }}>
            {!screens.lg && (
              <Space size={10} style={{ marginBottom: 18 }}>
                <img src="/logo.png" alt="灵答" style={{ width: 38, height: 38, borderRadius: 9 }} />
                <Text strong style={{ fontSize: 16 }}>{t("灵答 LingDa", "LingDa AI")}</Text>
              </Space>
            )}
            <Title level={3} style={{ marginTop: 0, marginBottom: 8, color: "#0f172a" }}>
              {t("登录企业控制台", "Sign in to Console")}
            </Title>
{local ? (
              <>
                <Paragraph type="secondary" style={{ marginBottom: 20, fontSize: 13.5, lineHeight: 1.65 }}>
                  {me?.auth?.needsSetup
                    ? t("这是一个全新的灵答实例。注册的第一个账号将成为平台管理员。", "This is a fresh LingDa instance. The first account becomes the platform admin.")
                    : t("使用邮箱和密码登录本实例。", "Sign in to this instance with your email and password.")}
                </Paragraph>
                {canSignup && !me?.auth?.needsSetup && (
                  <Segmented
                    block
                    value={tab}
                    onChange={(v) => setTab(v as "login" | "register")}
                    options={[
                      { value: "login", label: t("登录", "Sign in") },
                      { value: "register", label: t("注册", "Sign up") },
                    ]}
                    style={{ marginBottom: 20 }}
                  />
                )}
                {(error || formError) && (
                  <Alert type="error" showIcon message={formError || errorsMap[error!] || t("登录失败，请重试", "Sign-in failed, please retry")} style={{ marginBottom: 20 }} />
                )}
                <Form layout="vertical" requiredMark={false} onFinish={submitLocal} key={tab}>
                  {tab === "register" && (
                    <Form.Item name="nickname" label={t("昵称", "Name")}>
                      <Input size="large" prefix={<UserOutlined />} placeholder={t("你的名字", "Your name")} maxLength={40} />
                    </Form.Item>
                  )}
                  <Form.Item name="email" label={t("邮箱", "Email")} rules={[{ required: true, type: "email", message: t("请输入正确的邮箱", "Enter a valid email") }]}>
                    <Input size="large" prefix={<MailOutlined />} autoComplete="email" autoFocus />
                  </Form.Item>
                  <Form.Item
                    name="password"
                    label={t("密码", "Password")}
                    rules={[{ required: true, min: tab === "register" ? 8 : 1, message: t("密码至少 8 位", "At least 8 characters") }]}
                  >
                    <Input.Password size="large" prefix={<LockOutlined />} autoComplete={tab === "login" ? "current-password" : "new-password"} />
                  </Form.Item>
                  <Button type="primary" htmlType="submit" size="large" block loading={busy} className="ld-btn-primary-dark" style={{ height: 46, fontWeight: 600, borderRadius: 10 }}>
                    {tab === "login" ? t("登录", "Sign in") : me?.auth?.needsSetup ? t("创建管理员账号", "Create admin account") : t("注册并登录", "Sign up")}
                  </Button>
                </Form>
                {!canSignup && (
                  <Paragraph type="secondary" style={{ fontSize: 12.5, marginTop: 12, marginBottom: 0 }}>
                    {t("本实例未开放注册，请向管理员索取邀请链接。忘记密码请联系管理员重置。", "Sign-up is invite-only here. Ask an admin for an invite link or a password reset.")}
                  </Paragraph>
                )}
              </>
            ) : (
              <>
                        <Paragraph type="secondary" style={{ marginBottom: 24, fontSize: 13.5, lineHeight: 1.65 }}>
              {t(
                `通过${provider}统一认证安全登录；首次使用将自动为您创建账户。`,
                `Sign in securely with ${provider}. An account is created automatically on first sign-in.`,
              )}
            </Paragraph>
            {error && <Alert type="error" showIcon message={errorsMap[error] ?? t("登录失败，请重试", "Sign-in failed, please retry")} style={{ marginBottom: 20 }} />}
            <a href={`/api/auth/login?next=${encodeURIComponent(next)}`}>
              <Button type="primary" size="large" block icon={<LoginOutlined />} className="ld-btn-primary-dark" style={{ height: 46, fontWeight: 600, borderRadius: 10 }}>
                {t(`使用${provider}账号安全登录`, `Sign in with ${provider}`)}
              </Button>
            </a>
              </>
            )}
            <div style={{ marginTop: 20, paddingTop: 16, borderTop: "1px solid #f1f5f9", fontSize: 12.5, color: "#64748b", lineHeight: 1.7 }}>
              {t("登录即表示您已阅读并同意 ", "By signing in, you agree to our ")}
              <Link to="/terms" style={{ color: "#2563eb" }}>
                {t("《用户服务协议》", "Terms of Service")}
              </Link>
              {t(" 与 ", " and ")}
              <Link to="/privacy" style={{ color: "#2563eb" }}>
                {t("《隐私保护政策》", "Privacy Policy")}
              </Link>
              {t("。如需技术对接指南，请查阅 ", ". Need setup guides? View our ")}
              <Link to="/docs" style={{ color: "#2563eb" }}>
                {t("开发者文档", "Developer Docs")}
              </Link>
              {t("。", ".")}
            </div>
          </Card>
        </div>
      </div>
    </div>
  );
}

export function OnboardingPage() {
  const { me, refresh } = useSession();
  const nav = useNavigate();
  const [busy, setBusy] = useState(false);

  if (!me) return <Loading />;
  if (!me.user) {
    nav("/login");
    return null;
  }

  const onFinish = async (values: { name: string }) => {
    setBusy(true);
    const team = await run(() => post("/teams", { name: values.name }));
    setBusy(false);
    if (team) {
      await refresh();
      nav(`/t/${team.id}`);
    }
  };

  return (
    <div style={{ display: "flex", minHeight: "100%", alignItems: "center", justifyContent: "center", padding: 24, background: "#f5f7fa" }}>
      <Card style={{ width: 440, borderRadius: 16 }} styles={{ body: { padding: 32 } }}>
        <Space size={12} style={{ marginBottom: 20 }}>
          <img src="/logo.png" alt="" style={{ width: 40, height: 40, borderRadius: 10 }} />
          <div>
            <Title level={4} style={{ margin: 0 }}>
              创建你的团队
            </Title>
            <Text type="secondary">团队下可以建多个项目，每个项目配置独立的 AI 客服。</Text>
          </div>
        </Space>
        <Form layout="vertical" onFinish={onFinish}>
          <Form.Item name="name" label="团队名称" rules={[{ required: true, message: "请输入团队名称" }]}>
            <Input size="large" placeholder="例如：某某科技客服部" autoFocus />
          </Form.Item>
          <Button type="primary" htmlType="submit" size="large" block loading={busy}>
            创建团队
          </Button>
          {me.teams.length > 0 && (
            <Button type="text" block style={{ marginTop: 8 }} onClick={() => nav("/console")}>
              返回控制台
            </Button>
          )}
        </Form>
        <Paragraph type="secondary" style={{ fontSize: 12, textAlign: "center", marginTop: 16, marginBottom: 0 }}>
          收到了邀请链接？直接打开链接即可加入已有团队。
        </Paragraph>
      </Card>
    </div>
  );
}

export function InvitePage() {
  const { code } = useParams();
  const { me, refresh } = useSession();
  const nav = useNavigate();
  const [inv, setInv] = useState<any>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (me?.user) get(`/invitations/${code}`).then(setInv).catch((e) => setError(e.message));
  }, [me, code]);

  if (!me) return <Loading />;
  if (!me.user) {
    location.href = `/login?next=${encodeURIComponent(`/invite/${code}`)}`;
    return null;
  }

  const accept = async () => {
    setBusy(true);
    const r = await run(() => post(`/invitations/${code}/accept`));
    setBusy(false);
    if (r) {
      await refresh();
      nav(`/t/${r.teamId}`);
    }
  };

  return (
    <div style={{ display: "flex", minHeight: "100%", alignItems: "center", justifyContent: "center", padding: 24, background: "#f5f7fa" }}>
      <Card style={{ width: 460, borderRadius: 16 }}>
        {error ? (
          <Result status="error" title="无法读取邀请" subTitle={error} extra={<Button onClick={() => nav("/console")}>返回控制台</Button>} />
        ) : !inv ? (
          <Loading />
        ) : inv.valid ? (
          <Result
            icon={<TeamOutlined style={{ color: "#2563EB" }} />}
            title={`加入团队「${inv.team_name}」`}
            subTitle={`邀请角色：${ROLE_LABELS[inv.role as Role]}`}
            extra={
              <Button type="primary" size="large" loading={busy} onClick={accept}>
                接受邀请
              </Button>
            }
          />
        ) : (
          <Result status="warning" title="邀请已失效" subTitle="请联系团队管理员重新生成邀请链接" extra={<Button onClick={() => nav("/console")}>返回控制台</Button>} />
        )}
      </Card>
    </div>
  );
}
