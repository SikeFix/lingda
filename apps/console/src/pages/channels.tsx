import { useEffect, useRef, useState } from "react";
import { useParams, useSearchParams } from "react-router";
import { PageContainer } from "@ant-design/pro-components";
import {
  BookOutlined,
  ClearOutlined,
  CloseOutlined,
  CopyOutlined,
  DeleteOutlined,
  DislikeOutlined,
  DownloadOutlined,
  ExportOutlined,
  EyeOutlined,
  FileTextOutlined,
  GlobalOutlined,
  InboxOutlined,
  InfoCircleOutlined,
  LikeOutlined,
  PictureOutlined,
  PlusOutlined,
  ProfileOutlined,
  ThunderboltOutlined,
  UserOutlined,
} from "@ant-design/icons";
import {
  Alert,
  Avatar,
  Badge,
  Button,
  Card,
  Descriptions,
  Divider,
  Drawer,
  Dropdown,
  Empty,
  Form,
  Grid,
  Input,
  InputNumber,
  List,
  Modal,
  Segmented,
  Select,
  Space,
  Switch,
  Tag,
  Typography,
} from "antd";
import { can } from "@lingda/shared";
import { del, get, patch, post, put } from "../api";
import { ToolCallList } from "../components/tool-call-list";
import { useI18n } from "../i18n";
import { useTeamRole } from "./team";
import { ChatMessageContent, Markdown } from "../markdown";
import { Loading, confirmDanger, fmtTime, run, stripMarkdown, toast, useLoad } from "../ui";

const { Paragraph, Text } = Typography;

const KIND: Record<string, string> = {
  widget: "网页浮窗",
  page: "独立聊天页",
  wechat_mp: "微信公众号",
  wecom: "企业微信客服",
  email: "邮件工单 / 邮箱",
};

const emptyProactive = () => ({ enabled: true, delaySeconds: 3, defaultMessage: "", exitIntent: false, exitMessage: "", rules: [] as any[] });

export function ChannelsPage() {
  const { projectId } = useParams();
  const role = useTeamRole();
  const editable = can(role, "config.edit");
  const list = useLoad(() => get<any[]>(`/projects/${projectId}/channels`), [projectId]);
  const agents = useLoad(() => get<any[]>(`/projects/${projectId}/agents`), [projectId]);
  const [form, setForm] = useState<any>(null);
  const [previewPrompt, setPreviewPrompt] = useState<{ name: string; content: string } | null>(null);

  const save = async () => {
    let config: Record<string, any> = {};
    if (form.kind === "wechat_mp") {
      config = { appId: form.appId, appSecret: form.appSecret, token: form.token, aesKey: form.aesKey };
    } else if (form.kind === "wecom") {
      config = { corpId: form.corpId, secret: form.secret, token: form.token, aesKey: form.aesKey };
    } else if (form.kind === "email") {
      config = {
        supportEmail: form.supportEmail ?? "",
        autoCreateTicket: form.autoCreateTicket ?? true,
        autoReplyAi: form.autoReplyAi ?? true,
        outboundWebhookUrl: form.outboundWebhookUrl ?? "",
      };
    } else if (form.kind === "widget") {
      const p = form.proactive ?? emptyProactive();
      config = {
        proactive: {
          enabled: p.enabled ?? true,
          delaySeconds: Number(p.delaySeconds ?? 3),
          defaultMessage: String(p.defaultMessage ?? "").trim(),
          exitIntent: Boolean(p.exitIntent),
          exitMessage: String(p.exitMessage ?? "").trim(),
          rules: (Array.isArray(p.rules) ? p.rules : [])
            .filter((r: any) => String(r?.pathContains || "").trim())
            .map((r: any) => ({
              pathContains: String(r.pathContains).trim(),
              delaySeconds: Number(r.delaySeconds ?? 3),
              message: String(r.message ?? "").trim(),
            })),
        },
      };
    }
    const payload = {
      name: form.name,
      kind: form.kind,
      agentId: form.agentId || null,
      allowedOrigins: form.origins ?? [],
      config,
      enabled: form.enabled ?? true,
    };
    const ok = await run(() => (form.id ? put(`/channels/${form.id}`, payload) : post(`/projects/${projectId}/channels`, payload)), "已保存");
    if (ok) {
      setForm(null);
      list.reload();
    }
  };

  return (
    <PageContainer
      title="渠道"
      content="把 AI 客服发布到网站浮窗、独立聊天页、微信公众号、企业微信或邮件工单接入。"
      extra={
        editable && (
          <Button
            type="primary"
            icon={<PlusOutlined />}
            onClick={() =>
              setForm({
                name: "官网浮窗",
                kind: "widget",
                agentId: agents.data?.[0]?.id ?? "",
                origins: [],
                proactive: emptyProactive(),
                autoCreateTicket: true,
                autoReplyAi: true,
              })
            }
          >
            新建渠道
          </Button>
        )
      }
    >
      {list.loading ? (
        <Loading />
      ) : !list.data?.length ? (
        <Card>
          <Empty description="还没有渠道，新建一个网页浮窗、企业微信或邮件工单渠道即可上线" />
        </Card>
      ) : (
        <Space direction="vertical" size={16} style={{ width: "100%" }}>
          {list.data.map((c) => (
            <Card
              key={c.id}
              title={
                <Space>
                  <span>{c.name}</span>
                  <Tag color="indigo">{KIND[c.kind] || c.kind}</Tag>
                  {!c.enabled && <Tag>已停用</Tag>}
                </Space>
              }
              extra={
                editable && (
                  <Space>
                    <Button
                      size="small"
                      onClick={() =>
                        setForm({
                          id: c.id,
                          name: c.name,
                          kind: c.kind,
                          agentId: c.agent_id ?? "",
                          origins: c.allowed_origins ?? [],
                          enabled: c.enabled,
                          proactive: c.config?.proactive ? { ...emptyProactive(), ...c.config.proactive } : emptyProactive(),
                          ...(c.config ?? {}),
                        })
                      }
                    >
                      编辑
                    </Button>
                    <Button size="small" danger onClick={() => confirmDanger("确定删除该渠道？", () => run(() => del(`/channels/${c.id}`)).then(list.reload))}>
                      删除
                    </Button>
                  </Space>
                )
              }
            >
              <Descriptions column={1} size="small">
                <Descriptions.Item label="接待客服">{c.agent_name ?? <Text type="danger">未绑定</Text>}</Descriptions.Item>
                {c.embed_code && (
                  <Descriptions.Item label="嵌入代码">
                    <Paragraph
                      copyable
                      style={{
                        margin: 0,
                        padding: "8px 12px",
                        background: "#f8fafc",
                        borderRadius: 8,
                        fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
                        fontSize: 12.5,
                        wordBreak: "break-all",
                      }}
                    >
                      {c.embed_code}
                    </Paragraph>
                  </Descriptions.Item>
                )}
                {c.kind === "widget" && c.config?.proactive && (
                  <Descriptions.Item label="主动营销弹窗">
                    <Space size={6} wrap>
                      <Tag color={c.config.proactive.enabled === false ? "default" : "blue"}>
                        {c.config.proactive.enabled === false ? "已关闭自动气泡" : `延迟 ${c.config.proactive.delaySeconds ?? 3}s 弹出`}
                      </Tag>
                      {c.config.proactive.exitIntent && <Tag color="purple">桌面端退出挽留</Tag>}
                      {!!c.config.proactive.rules?.length && <Tag color="cyan">{c.config.proactive.rules.length} 条路径定向规则</Tag>}
                    </Space>
                  </Descriptions.Item>
                )}
                {(c.kind === "widget" || c.kind === "page") && (
                  <Descriptions.Item label="聊天页链接">
                    <Space wrap>
                      <Text code copyable style={{ wordBreak: "break-all" }}>
                        {c.chat_url}
                      </Text>
                      <a href={c.chat_url} target="_blank" rel="noreferrer">
                        <Button size="small" icon={<ExportOutlined />}>
                          打开
                        </Button>
                      </a>
                    </Space>
                  </Descriptions.Item>
                )}
                {c.wechat_callback && (
                  <Descriptions.Item label="公众号回调">
                    <Text code copyable style={{ wordBreak: "break-all" }}>
                      {c.wechat_callback}
                    </Text>
                  </Descriptions.Item>
                )}
                {c.wecom_callback && (
                  <Descriptions.Item label="企微回调 URL">
                    <Text code copyable style={{ wordBreak: "break-all" }}>
                      {c.wecom_callback}
                    </Text>
                  </Descriptions.Item>
                )}
                {c.email_inbound_url && (
                  <Descriptions.Item label="邮件入站接口">
                    <div>
                      <Text code copyable style={{ wordBreak: "break-all" }}>
                        {c.email_inbound_url}
                      </Text>
                      <div style={{ fontSize: 12, color: "#64748b", marginTop: 4 }}>
                        支持 Cloudflare Email Worker / Resend / Mailgun Webhook 转发邮件至此接口（请求头携带{" "}
                        <code>X-Lingda-Webhook-Secret</code>），自动生成 CRM 客户、服务工单并触发 AI 回复。
                      </div>
                      <Button
                        size="small"
                        style={{ marginTop: 6 }}
                        icon={<CopyOutlined />}
                        onClick={() => {
                          const cmd = `curl -X POST "${c.email_inbound_url}" -H "Content-Type: application/json" -H "X-Lingda-Webhook-Secret: ${c.identity_secret}" -d '{"from":"customer@example.com","subject":"咨询套餐与发票","text":"您好，请问如何申请企业增值税发票？"}'`;
                          navigator.clipboard?.writeText(cmd);
                          toast.ok("已复制邮件入站测试命令");
                        }}
                      >
                        复制测试 cURL
                      </Button>
                    </div>
                  </Descriptions.Item>
                )}
                {(c.kind === "widget" || c.kind === "email") && (
                  <Descriptions.Item label={c.kind === "email" ? "Webhook 验签密钥" : "身份验证密钥"}>
                    <div>
                      <Text code copyable style={{ wordBreak: "break-all" }}>
                        {c.identity_secret}
                      </Text>
                      {c.kind === "widget" && (
                        <div style={{ fontSize: 12, color: "#64748b", marginTop: 4 }}>
                          已登录用户：在后端计算 HMAC-SHA256(密钥, 用户ID) 作为 hash，前端调用 LingDa.identify({"{ id, name, hash }"})
                        </div>
                      )}
                    </div>
                  </Descriptions.Item>
                )}
                {c.ai_integration_prompt && (
                  <Descriptions.Item label="AI 一键接入">
                    <div>
                      <Space wrap>
                        <Button
                          size="small"
                          type="primary"
                          ghost
                          icon={<CopyOutlined />}
                          onClick={() => {
                            navigator.clipboard?.writeText(c.ai_integration_prompt);
                            toast.ok("已复制 AI 接入提示词");
                          }}
                        >
                          复制 AI 接入提示词
                        </Button>
                        <Button
                          size="small"
                          icon={<EyeOutlined />}
                          onClick={() => setPreviewPrompt({ name: c.name, content: c.ai_integration_prompt })}
                        >
                          预览提示词
                        </Button>
                      </Space>
                      <div style={{ fontSize: 12, color: "#64748b", marginTop: 6 }}>
                        粘贴给 Cursor / Claude Code / Codex 等 AI 编程助手，自动为你开发业务 MCP/OpenAPI、生成知识库与 SKILL.md 并完成集成（不含密钥明文）
                      </div>
                    </div>
                  </Descriptions.Item>
                )}
              </Descriptions>
            </Card>
          ))}
        </Space>
      )}

      <Modal
        open={previewPrompt !== null}
        onCancel={() => setPreviewPrompt(null)}
        title={previewPrompt ? `AI 一键接入提示词 · ${previewPrompt.name}` : "AI 一键接入提示词"}
        width={760}
        footer={[
          <Button key="close" onClick={() => setPreviewPrompt(null)}>
            关闭
          </Button>,
          <Button
            key="copy"
            type="primary"
            icon={<CopyOutlined />}
            onClick={() => {
              if (!previewPrompt) return;
              navigator.clipboard?.writeText(previewPrompt.content);
              toast.ok("已复制 AI 接入提示词");
            }}
          >
            复制完整提示词
          </Button>,
        ]}
      >
        {previewPrompt && (
          <div style={{ maxHeight: "65vh", overflowY: "auto", padding: "4px 2px" }}>
            <Markdown>{previewPrompt.content}</Markdown>
          </div>
        )}
      </Modal>

      <Modal open={form !== null} width={620} onCancel={() => setForm(null)} title={form?.id ? "编辑渠道" : "新建渠道"} okText="保存" onOk={save}>
        {form && (
          <Form layout="vertical" style={{ marginTop: 12 }}>
            {!form.id && (
              <Form.Item label="类型">
                <Select
                  value={form.kind}
                  onChange={(v) => setForm({ ...form, kind: v, proactive: form.proactive || emptyProactive() })}
                  options={[
                    { value: "widget", label: "网页浮窗" },
                    { value: "page", label: "独立聊天页" },
                    { value: "wechat_mp", label: "微信公众号" },
                    { value: "wecom", label: "企业微信客服" },
                    { value: "email", label: "邮件工单 / 邮箱" },
                  ]}
                />
              </Form.Item>
            )}
            <Form.Item label="名称">
              <Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
            </Form.Item>
            <Form.Item label="接待客服">
              <Select
                value={form.agentId}
                onChange={(v) => setForm({ ...form, agentId: v })}
                options={[{ value: "", label: "不绑定" }, ...(agents.data ?? []).map((a) => ({ value: a.id, label: a.name }))]}
              />
            </Form.Item>
            {form.kind === "widget" && (
              <>
                <Form.Item label="允许的网站域名" extra="输入完整 Origin 后回车，例如 https://www.example.com；留空表示不限制">
                  <Select mode="tags" value={form.origins} onChange={(v) => setForm({ ...form, origins: v })} placeholder="https://www.example.com" />
                </Form.Item>
                <Divider style={{ margin: "12px 0" }}>主动营销弹窗触发器（Proactive）</Divider>
                <Form.Item label="自动弹出欢迎提示气泡">
                  <Switch
                    checked={form.proactive?.enabled ?? true}
                    onChange={(v) => setForm({ ...form, proactive: { ...(form.proactive ?? emptyProactive()), enabled: v } })}
                  />
                </Form.Item>
                {(form.proactive?.enabled ?? true) && (
                  <>
                    <Space size={12} style={{ width: "100%", marginBottom: 12 }} wrap>
                      <div>
                        <div style={{ fontSize: 12, color: "#64748b", marginBottom: 4 }}>默认延迟（秒）</div>
                        <InputNumber
                          min={0}
                          max={60}
                          value={form.proactive?.delaySeconds ?? 3}
                          onChange={(v) => setForm({ ...form, proactive: { ...(form.proactive ?? emptyProactive()), delaySeconds: Number(v ?? 3) } })}
                        />
                      </div>
                      <div style={{ flex: 1, minWidth: 220 }}>
                        <div style={{ fontSize: 12, color: "#64748b", marginBottom: 4 }}>自定义主动引导语（留空用客服欢迎语）</div>
                        <Input
                          value={form.proactive?.defaultMessage ?? ""}
                          placeholder="例如：正在了解套餐价格？我可以 10 秒为您推荐方案"
                          onChange={(e) => setForm({ ...form, proactive: { ...(form.proactive ?? emptyProactive()), defaultMessage: e.target.value } })}
                        />
                      </div>
                    </Space>
                    <Form.Item label="桌面端离开页面挽留提示（鼠标移至浏览器顶部时触发）">
                      <Switch
                        checked={Boolean(form.proactive?.exitIntent)}
                        onChange={(v) => setForm({ ...form, proactive: { ...(form.proactive ?? emptyProactive()), exitIntent: v } })}
                      />
                    </Form.Item>
                    <Form.Item label="按页面路径匹配差异化提示规则">
                      <Space direction="vertical" size={8} style={{ width: "100%" }}>
                        {(form.proactive?.rules ?? []).map((r: any, idx: number) => (
                          <Card key={idx} size="small" style={{ background: "#f8fafc" }}>
                            <Space direction="vertical" size={6} style={{ width: "100%" }}>
                              <Space style={{ width: "100%" }}>
                                <Input
                                  placeholder="URL 路径关键字（如 /pricing 或 /checkout）"
                                  value={r.pathContains ?? ""}
                                  onChange={(e) => {
                                    const next = [...(form.proactive?.rules ?? [])];
                                    next[idx] = { ...next[idx], pathContains: e.target.value };
                                    setForm({ ...form, proactive: { ...form.proactive, rules: next } });
                                  }}
                                />
                                <InputNumber
                                  min={0}
                                  max={60}
                                  addonAfter="秒"
                                  value={r.delaySeconds ?? 3}
                                  onChange={(v) => {
                                    const next = [...(form.proactive?.rules ?? [])];
                                    next[idx] = { ...next[idx], delaySeconds: Number(v ?? 3) };
                                    setForm({ ...form, proactive: { ...form.proactive, rules: next } });
                                  }}
                                />
                                <Button
                                  danger
                                  type="text"
                                  icon={<DeleteOutlined />}
                                  onClick={() => {
                                    const next = (form.proactive?.rules ?? []).filter((_: any, i: number) => i !== idx);
                                    setForm({ ...form, proactive: { ...form.proactive, rules: next } });
                                  }}
                                />
                              </Space>
                              <Input
                                placeholder="匹配该路径时的专属弹窗话术"
                                value={r.message ?? ""}
                                onChange={(e) => {
                                  const next = [...(form.proactive?.rules ?? [])];
                                  next[idx] = { ...next[idx], message: e.target.value };
                                  setForm({ ...form, proactive: { ...form.proactive, rules: next } });
                                }}
                              />
                            </Space>
                          </Card>
                        ))}
                        <Button
                          block
                          type="dashed"
                          icon={<PlusOutlined />}
                          onClick={() => {
                            const cur = form.proactive ?? emptyProactive();
                            setForm({ ...form, proactive: { ...cur, rules: [...(cur.rules ?? []), { pathContains: "/pricing", delaySeconds: 5, message: "" }] } });
                          }}
                        >
                          添加路径触发规则
                        </Button>
                      </Space>
                    </Form.Item>
                  </>
                )}
              </>
            )}
            {form.kind === "wechat_mp" && (
              <>
                <Form.Item label="AppID">
                  <Input value={form.appId ?? ""} onChange={(e) => setForm({ ...form, appId: e.target.value })} />
                </Form.Item>
                <Form.Item label="AppSecret">
                  <Input.Password value={form.appSecret ?? ""} onChange={(e) => setForm({ ...form, appSecret: e.target.value })} />
                </Form.Item>
                <Form.Item label="Token">
                  <Input value={form.token ?? ""} onChange={(e) => setForm({ ...form, token: e.target.value })} />
                </Form.Item>
                <Form.Item label="EncodingAESKey">
                  <Input value={form.aesKey ?? ""} onChange={(e) => setForm({ ...form, aesKey: e.target.value })} />
                </Form.Item>
              </>
            )}
            {form.kind === "wecom" && (
              <>
                <div style={{ fontSize: 12, color: "#64748b", lineHeight: 1.7, marginBottom: 12, padding: "8px 12px", background: "#f8fafc", borderRadius: 8 }}>
                  支持两种接入：<b>自建应用</b>（员工在企业微信内对话，填应用 Secret，并开启「接收消息」API）和 <b>微信客服</b>
                  （微信用户咨询，填「微信客服」Secret，并把客服账号的接待方式设为 API）。保存后把下方生成的回调 URL、Token、EncodingAESKey
                  填到企业微信后台；记得把服务器出口 IP 加入企业可信 IP。
                </div>
                <Form.Item label="企业 ID（CorpID）">
                  <Input value={form.corpId ?? ""} onChange={(e) => setForm({ ...form, corpId: e.target.value })} />
                </Form.Item>
                <Form.Item label="应用 Secret / 微信客服 Secret">
                  <Input.Password value={form.secret ?? ""} onChange={(e) => setForm({ ...form, secret: e.target.value })} />
                </Form.Item>
                <Form.Item label="接收消息 Token">
                  <Input value={form.token ?? ""} onChange={(e) => setForm({ ...form, token: e.target.value })} />
                </Form.Item>
                <Form.Item label="EncodingAESKey">
                  <Input value={form.aesKey ?? ""} onChange={(e) => setForm({ ...form, aesKey: e.target.value })} />
                </Form.Item>
              </>
            )}
            {form.kind === "email" && (
              <>
                <Form.Item label="客服接收邮箱地址（展示用途）">
                  <Input placeholder="support@example.com" value={form.supportEmail ?? ""} onChange={(e) => setForm({ ...form, supportEmail: e.target.value })} />
                </Form.Item>
                <Form.Item label="来信自动创建服务工单（TK-xxxx，24h SLA）">
                  <Switch checked={form.autoCreateTicket ?? true} onChange={(v) => setForm({ ...form, autoCreateTicket: v })} />
                </Form.Item>
                <Form.Item label="来信由 AI 自动生成答复并记录在会话中">
                  <Switch checked={form.autoReplyAi ?? true} onChange={(v) => setForm({ ...form, autoReplyAi: v })} />
                </Form.Item>
                <Form.Item label="回信转发 Webhook URL（选填）" extra="AI 回复后平台将 POST { to, subject, text, ticketNo } 到您的发信网关">
                  <Input placeholder="https://api.example.com/mail/send" value={form.outboundWebhookUrl ?? ""} onChange={(e) => setForm({ ...form, outboundWebhookUrl: e.target.value })} />
                </Form.Item>
              </>
            )}
            {form.id && (
              <Form.Item label="启用">
                <Switch checked={form.enabled} onChange={(v) => setForm({ ...form, enabled: v })} />
              </Form.Item>
            )}
          </Form>
        )}
      </Modal>
    </PageContainer>
  );
}

/* ---------- 会话 / 坐席工作台 ---------- */

const STATUS_LABEL: Record<string, { label: string; color: string }> = {
  ai: { label: "AI 接待", color: "indigo" },
  pending_human: { label: "待人工", color: "warning" },
  human: { label: "人工接待", color: "success" },
  closed: { label: "已结束", color: "default" },
};

export function ConversationsPage() {
  const { teamId, projectId } = useParams();
  const [searchParams] = useSearchParams();
  const role = useTeamRole();
  const { t } = useI18n();
  const screens = Grid.useBreakpoint();
  const isCompact = !screens.lg;
  const [filter, setFilter] = useState("");
  const [kw, setKw] = useState("");
  const [housekeeping, setHousekeeping] = useState(false);
  const list = useLoad(() => {
    const params = new URLSearchParams();
    if (filter) params.set("status", filter);
    if (kw.trim()) params.set("q", kw.trim());
    const qs = params.toString();
    return get<any[]>(`/projects/${projectId}/conversations${qs ? `?${qs}` : ""}`);
  }, [projectId, filter, kw]);
  const members = useLoad(() => get<any[]>(`/teams/${teamId}/members`).catch(() => []), [teamId]);
  const [activeId, setActiveId] = useState<string | null>(() => searchParams.get("conv"));
  const [rev, setRev] = useState(0);
  const activeRef = useRef<string | null>(null);
  activeRef.current = activeId;

  useEffect(() => {
    const cid = searchParams.get("conv");
    if (cid) setActiveId(cid);
  }, [searchParams]);

  useEffect(() => {
    const t = setInterval(list.reload, 30000);
    const es = new EventSource(`/api/v1/projects/${projectId}/events`);
    const onEvent = (e: MessageEvent) => {
      list.reload();
      if (e.type === "handoff") toast.ok("收到新的转人工请求，请及时处理");
      try {
        const d = JSON.parse(e.data);
        if (d.conversationId && d.conversationId === activeRef.current) setRev((r) => r + 1);
      } catch {
        /* ignore */
      }
    };
    es.addEventListener("message", onEvent);
    es.addEventListener("handoff", onEvent);
    es.addEventListener("status", onEvent);
    es.addEventListener("housekeeping", onEvent);
    return () => {
      clearInterval(t);
      es.close();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId, filter]);

  const pendingCount = (list.data ?? []).filter((c) => c.status === "pending_human").length;
  const runAiHousekeeping = async () => {
    if (!projectId || housekeeping) return;
    setHousekeeping(true);
    try {
      const res = await post(`/projects/${projectId}/conversations/housekeeping`, { useAi: true });
      const closedCnt = Number(res?.autoClosedAi ?? 0) + Number(res?.autoClosedHuman ?? 0);
      const archCnt = Number(res?.archivedOldClosed ?? 0) + Number(res?.archivedRuleNoise ?? 0) + Number(res?.archivedByAi ?? 0);
      toast.ok(
        t(
          `整理完成：自动结束 ${closedCnt} 个，归档 ${archCnt} 个会话`,
          `Cleaned: auto-closed ${closedCnt}, archived ${archCnt}`,
        ),
      );
      list.reload();
    } finally {
      setHousekeeping(false);
    }
  };

  return (
    <PageContainer
      title={t("会话", "Conversations")}
      content={t("搜索访客对话、查看客户线索与反馈，支持 AI 帮写回复、快捷话术与沉淀知识库。", "Search visitor chats, inspect source environment, reply with AI drafts, and archive idle threads.")}
      extra={
        can(role, "conversation.handle") ? (
          <Button size="small" icon={<ClearOutlined />} loading={housekeeping} onClick={runAiHousekeeping}>
            {t("AI 整理归档", "AI Clean & Archive")}
          </Button>
        ) : undefined
      }
    >
      <Card
        styles={{
          body: {
            padding: 0,
            display: "flex",
            height: isCompact ? "calc(100dvh - 170px)" : "calc(100vh - 220px)",
            minHeight: isCompact ? 460 : 520,
            overflow: "hidden",
          },
        }}
      >
        <div
          style={{
            width: isCompact ? "100%" : 330,
            borderRight: isCompact ? "none" : "1px solid #f0f0f0",
            display: isCompact && activeId ? "none" : "flex",
            flexDirection: "column",
            flexShrink: 0,
          }}
        >
          <div style={{ padding: 10, borderBottom: "1px solid #f0f0f0", display: "flex", flexDirection: "column", gap: 8 }}>
            <Input.Search
              allowClear
              size="small"
              placeholder="搜索访客、客户名或消息内容"
              onSearch={(v) => setKw(v)}
              onChange={(e) => {
                if (!e.target.value) setKw("");
              }}
            />
            <Segmented
              block
              size="small"
              value={filter}
              onChange={(v) => setFilter(String(v))}
              options={[
                { value: "", label: t("全部", "All") },
                { value: "pending_human", label: !filter && pendingCount > 0 ? `${t("待人工", "Pending")}(${pendingCount})` : t("待人工", "Pending") },
                { value: "human", label: t("人工", "Human") },
                { value: "ai", label: "AI" },
                { value: "closed", label: t("结束", "Closed") },
                { value: "archived", label: t("归档", "Archived") },
              ]}
            />
          </div>
          <div style={{ flex: 1, overflowY: "auto" }}>
            <List
              dataSource={list.data ?? []}
              locale={{ emptyText: "暂无会话" }}
              renderItem={(c: any) => {
                const st = STATUS_LABEL[c.status] ?? { label: c.status, color: "default" };
                const active = activeId === c.id;
                return (
                  <List.Item
                    onClick={() => setActiveId(c.id)}
                    style={{
                      padding: "12px 14px",
                      cursor: "pointer",
                      background: active ? "#EEF2FF" : undefined,
                    }}
                  >
                    <List.Item.Meta
                      avatar={
                        <Badge dot={c.status === "pending_human"} offset={[-2, 2]}>
                          <Avatar style={{ background: "#4F46E5" }}>{(c.contact_name || c.title || c.visitor_id || "访").slice(0, 1)}</Avatar>
                        </Badge>
                      }
                      title={
                        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 4 }}>
                          <Text ellipsis strong style={{ flex: 1 }}>
                            {c.contact_name || c.title || c.visitor_id}
                          </Text>
                          {c.has_downvote && (
                            <Tag color="error" style={{ marginInlineEnd: 0, fontSize: 11 }}>
                              差评
                            </Tag>
                          )}
                          <Tag color={st.color} style={{ marginInlineEnd: 0 }}>
                            {st.label}
                          </Tag>
                        </div>
                      }
                      description={
                        <>
                          <Text type="secondary" ellipsis style={{ display: "block", fontSize: 12.5 }}>
                            {stripMarkdown(c.last_message) || "-"}
                          </Text>
                          <Text type="secondary" style={{ fontSize: 11 }}>
                            {c.channel_name ?? c.source}
                            {c.assignee_name ? ` · ${c.assignee_name}` : ""}
                            {" · "}
                            {fmtTime(c.last_message_at)}
                          </Text>
                          {Array.isArray(c.tags) && c.tags.length > 0 && (
                            <div style={{ marginTop: 4, display: "flex", flexWrap: "wrap", gap: 4 }}>
                              {c.tags.slice(0, 3).map((t: string) => (
                                <Tag key={t} style={{ marginInlineEnd: 0, fontSize: 10.5, lineHeight: "16px" }}>
                                  {t}
                                </Tag>
                              ))}
                            </div>
                          )}
                        </>
                      }
                    />
                  </List.Item>
                );
              }}
            />
          </div>
        </div>

        <div style={{ flex: 1, minWidth: 0, display: isCompact && !activeId ? "none" : "flex", flexDirection: "column" }}>
          {activeId ? (
            <ConversationView
              id={activeId}
              projectId={projectId!}
              members={members.data ?? []}
              rev={rev}
              canHandle={can(role, "conversation.handle")}
              canEdit={can(role, "config.edit")}
              isCompact={isCompact}
              onBack={isCompact ? () => setActiveId(null) : undefined}
              onChange={list.reload}
            />
          ) : (
            <div style={{ height: "100%", display: "flex", alignItems: "center", justifyContent: "center" }}>
              <Empty description="选择左侧会话查看" />
            </div>
          )}
        </div>
      </Card>
    </PageContainer>
  );
}

function ConversationView({
  id,
  projectId,
  members,
  rev,
  canHandle,
  canEdit,
  isCompact,
  onBack,
  onChange,
}: {
  id: string;
  projectId: string;
  members: any[];
  rev: number;
  canHandle: boolean;
  canEdit: boolean;
  isCompact?: boolean;
  onBack?: () => void;
  onChange: () => void;
}) {
  const { t } = useI18n();
  const conv = useLoad(() => get(`/conversations/${id}`), [id]);
  const project = useLoad(() => get(`/projects/${projectId}`), [projectId]);
  const [text, setText] = useState("");
  const [note, setNote] = useState(false);
  const [pendingImg, setPendingImg] = useState<{ url: string; name?: string } | null>(null);
  const [uploadingImg, setUploadingImg] = useState(false);
  const [suggesting, setSuggesting] = useState(false);
  const [summarizing, setSummarizing] = useState(false);
  const [archiving, setArchiving] = useState(false);
  const [infoOpen, setInfoOpen] = useState(false);
  const [faqModal, setFaqModal] = useState<{ question: string; answer: string } | null>(null);
  const [ticketModal, setTicketModal] = useState<{ title: string; description: string; priority: string } | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (rev > 0) conv.reload();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rev]);
  useEffect(() => {
    const t = setInterval(conv.reload, 30000);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);
  useEffect(() => {
    ref.current?.scrollTo({ top: ref.current.scrollHeight });
  }, [conv.data?.messages?.length]);

  if (!conv.data) return <Loading />;
  const c = conv.data;
  const st = STATUS_LABEL[c.status] ?? { label: c.status, color: "default" };
  const cannedReplies: { id: string; title: string; content: string }[] = project.data?.settings?.cannedReplies ?? [];

  const setStatus = async (status: string) => {
    await run(() => post(`/conversations/${id}/status`, { status }));
    conv.reload();
    onChange();
  };

  const toggleArchive = async (archived: boolean) => {
    setArchiving(true);
    try {
      const ok = await run(
        () => post(`/conversations/${id}/archive`, { archived }),
        archived ? t("会话已归档", "Conversation archived") : t("已取消归档", "Conversation unarchived"),
      );
      if (ok) {
        conv.reload();
        onChange();
      }
    } finally {
      setArchiving(false);
    }
  };

  const uploadImage = async (file: File) => {
    if (file.size > 5 * 1024 * 1024) return toast.err("图片大小需在 5MB 以内");
    setUploadingImg(true);
    try {
      const fd = new FormData();
      fd.append("file", file);
      const res = await fetch("/api/v1/uploads/chat", { method: "POST", body: fd, credentials: "include" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.url) throw new Error(data.error || "图片上传失败");
      setPendingImg({ url: data.url, name: data.name || file.name });
    } catch (e: any) {
      toast.err(e?.message || "图片上传失败");
    } finally {
      setUploadingImg(false);
    }
  };

  const send = async () => {
    const content = [text.trim(), pendingImg ? `![图片](${pendingImg.url})` : ""].filter(Boolean).join("\n");
    if (!content) return;
    const ok = await run(() => post(`/conversations/${id}/messages`, { content, note }));
    if (ok) {
      setText("");
      setPendingImg(null);
      conv.reload();
      onChange();
    }
  };

  const suggestReply = async () => {
    setSuggesting(true);
    const res = await run<{ draft: string }>(() => post(`/conversations/${id}/suggest-reply`));
    setSuggesting(false);
    if (res?.draft) {
      setNote(false);
      setText(res.draft);
      toast.ok("已生成 AI 回复草稿，可修改后发送");
    }
  };

  const exportTranscript = () => {
    const lines = (c.messages ?? []).map((m: any) => {
      const who =
        m.role === "user"
          ? "访客"
          : m.role === "assistant"
            ? "AI"
            : m.role === "human_agent"
              ? m.meta?.nickname || "坐席"
              : m.role === "note"
                ? "内部备注"
                : "系统";
      return `### ${who} (${fmtTime(m.created_at)})\n\n${m.content}`;
    });
    const md = `# 会话记录：${c.contact?.name || c.title || c.visitor_id}\n\n` + lines.join("\n\n---\n\n");
    const blob = new Blob([md], { type: "text/markdown;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `conversation-${id.slice(0, 8)}.md`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  const saveFaq = async () => {
    if (!faqModal?.question.trim() || !faqModal?.answer.trim()) return toast.err("请填写问题和标准答案");
    const ok = await run(() => post(`/projects/${projectId}/faq-from-chat`, faqModal), "已沉淀到默认知识库，正在索引");
    if (ok) setFaqModal(null);
  };

  const summarize = async () => {
    setSummarizing(true);
    const res = await run<{ summary: string }>(() => post(`/conversations/${id}/summarize`), "已生成会话摘要");
    setSummarizing(false);
    if (res?.summary) conv.reload();
  };

  const assignTo = async (assigneeId: string | null) => {
    const ok = await run(() => post(`/conversations/${id}/assign`, { assigneeId }), assigneeId ? "已指派坐席" : "已取消指派");
    if (ok) {
      conv.reload();
      onChange();
    }
  };

  const saveTags = async (tags: string[]) => {
    const ok = await run(() => patch(`/conversations/${id}/meta`, { tags }), "标签已更新");
    if (ok) {
      conv.reload();
      onChange();
    }
  };

  const openConvertTicket = () => {
    const recent = (c.messages ?? [])
      .filter((m: any) => m.role !== "system")
      .slice(-6)
      .map((m: any) => `${m.role === "user" ? "访客" : "客服"}：${m.content}`)
      .join("\n");
    setTicketModal({
      title: c.title ? `会话转工单：${c.title}` : `访客 ${c.visitor_id} 服务跟进`,
      description: `${c.summary ? `【会话摘要】\n${c.summary}\n\n` : ""}【最近对话摘录】\n${recent}`,
      priority: "normal",
    });
  };

  const createTicketFromConv = async () => {
    if (!ticketModal?.title.trim()) return toast.err("请填写工单标题");
    const created = await run(
      () =>
        post(`/projects/${projectId}/tickets`, {
          ...ticketModal,
          conversationId: id,
          contactId: c.contact_id ?? null,
        }),
      "已转为服务工单",
    );
    if (created) {
      setTicketModal(null);
      conv.reload();
    }
  };

  const memberOpts = members.map((m: any) => ({ value: m.id, label: m.nickname || m.id }));

  return (
    <div style={{ display: "flex", flexDirection: "column", height: "100%" }}>
      <div style={{ padding: "12px 18px", borderBottom: "1px solid #f0f0f0", display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
        <div style={{ minWidth: 0 }}>
          <Space wrap>
            {onBack && (
              <Button size="small" onClick={onBack}>
                ← 列表
              </Button>
            )}
            <Text strong>{c.contact?.name || c.title || c.visitor_id}</Text>
            <Tag color={st.color}>{st.label}</Tag>
            {c.channel_name && <Tag>{c.channel_name}</Tag>}
            {Array.isArray(c.tags) && c.tags.map((t: string) => <Tag key={t} color="blue">{t}</Tag>)}
          </Space>
          <div style={{ fontSize: 12, color: "#94a3b8" }}>
            创建于 {fmtTime(c.created_at)}
            {c.contact?.phone ? ` · 手机：${c.contact.phone}` : ""}
            {c.contact?.email ? ` · 邮箱：${c.contact.email}` : ""}
          </div>
        </div>
        <Space wrap>
          {canHandle && (
            <Select
              size="small"
              allowClear
              placeholder="指派坐席"
              style={{ width: 120 }}
              value={c.assignee_id || undefined}
              onChange={(v) => assignTo(v ?? null)}
              options={memberOpts}
            />
          )}
          <Button size="small" icon={<FileTextOutlined />} loading={summarizing} onClick={summarize}>
            AI 摘要
          </Button>
          {canHandle && (
            <Button size="small" icon={<ProfileOutlined />} onClick={openConvertTicket}>
              转工单
            </Button>
          )}
          <Button size="small" icon={<DownloadOutlined />} onClick={exportTranscript}>
            导出
          </Button>
          <Button size="small" icon={<InfoCircleOutlined />} onClick={() => setInfoOpen(true)}>
            {t("客户/工具", "Customer / Tools")}
          </Button>
          {canHandle && (
            <>
              {c.status !== "human" && c.status !== "closed" && (
                <Button type="primary" size="small" onClick={() => setStatus("human")}>
                  {t("接管", "Take Over")}
                </Button>
              )}
              {c.status === "human" && (
                <Button size="small" onClick={() => setStatus("ai")}>
                  {t("交回 AI", "Return to AI")}
                </Button>
              )}
              {c.status !== "closed" && (
                <Button size="small" onClick={() => setStatus("closed")}>
                  {t("结束", "Close")}
                </Button>
              )}
              <Button size="small" icon={<InboxOutlined />} loading={archiving} onClick={() => toggleArchive(!c.archived_at)}>
                {c.archived_at ? t("取消归档", "Unarchive") : t("归档", "Archive")}
              </Button>
            </>
          )}
        </Space>
      </div>

      {c.archived_at && (
        <Alert
          type="warning"
          showIcon
          icon={<InboxOutlined />}
          style={{ borderRadius: 0, borderLeft: 0, borderRight: 0, padding: "6px 18px" }}
          message={
            <Text style={{ fontSize: 12.5 }}>
              {t("该会话已归档", "Conversation archived")}（{fmtTime(c.archived_at)} ·{" "}
              {c.archive_reason || t("系统整理归档", "Archived")}）
            </Text>
          }
          action={
            canHandle ? (
              <Button size="small" loading={archiving} onClick={() => toggleArchive(false)}>
                {t("取消归档", "Unarchive")}
              </Button>
            ) : undefined
          }
        />
      )}

      {c.summary && (
        <Alert
          type="info"
          showIcon
          icon={<FileTextOutlined />}
          style={{ borderRadius: 0, borderLeft: 0, borderRight: 0, padding: "8px 18px" }}
          message={<Text strong style={{ fontSize: 12.5 }}>AI 会话摘要</Text>}
          description={<div className="ld-md-compact"><Markdown>{c.summary}</Markdown></div>}
        />
      )}

      <div ref={ref} className="ld-chat-scroll">
        {c.messages.map((m: any, idx: number) => {
          if (m.role === "system")
            return (
              <div key={m.id} style={{ textAlign: "center" }}>
                <Tag>{m.content}</Tag>
              </div>
            );
          if (m.role === "note")
            return (
              <div key={m.id} style={{ maxWidth: 480, margin: "0 auto" }}>
                <Alert type="warning" message={`内部备注（${m.meta?.nickname ?? "成员"}）：${m.content}`} />
              </div>
            );
          const isVisitor = m.role === "user";
          const fb = m.meta?.feedback;
          const prevQuestion = [...c.messages.slice(0, idx)].reverse().find((x: any) => x.role === "user")?.content ?? "";
          return (
            <div key={m.id} style={{ display: "flex", flexDirection: "column", alignItems: isVisitor ? "flex-start" : "flex-end" }}>
              <Space size={6} style={{ marginBottom: 4 }}>
                <Text type="secondary" style={{ fontSize: 11 }}>
                  {isVisitor ? "访客" : m.role === "assistant" ? "AI" : m.meta?.nickname || "坐席"} · {fmtTime(m.created_at)}
                </Text>
                {fb?.rating === "up" && (
                  <Tag color="success" icon={<LikeOutlined />} style={{ fontSize: 11, lineHeight: "16px", marginInlineEnd: 0 }}>
                    好评
                  </Tag>
                )}
                {fb?.rating === "down" && (
                  <Tag color="error" icon={<DislikeOutlined />} style={{ fontSize: 11, lineHeight: "16px", marginInlineEnd: 0 }}>
                    差评{fb.reason ? `：${fb.reason}` : ""}
                  </Tag>
                )}
              </Space>
              <div className={`ld-bubble ${isVisitor ? "ld-bubble-bot" : m.role === "assistant" ? "ld-bubble-user" : "ld-bubble-human"}`}>
                <ChatMessageContent content={m.content} isVisitor={isVisitor} />
              </div>
              {m.role === "assistant" && canEdit && (
                <Button
                  type="link"
                  size="small"
                  icon={<BookOutlined />}
                  style={{ fontSize: 11.5, paddingInline: 4, height: 22, color: "#64748b" }}
                  onClick={() => setFaqModal({ question: prevQuestion || c.title || "", answer: m.content })}
                >
                  沉淀为 FAQ
                </Button>
              )}
            </div>
          );
        })}
      </div>

      {canHandle && c.status !== "closed" && (
        <div style={{ padding: 12, borderTop: "1px solid #f0f0f0", background: "#fff" }}>
          <div style={{ marginBottom: 8, display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
            <Segmented
              size="small"
              value={note ? "note" : "reply"}
              onChange={(v) => setNote(v === "note")}
              options={[
                { value: "reply", label: "回复访客" },
                { value: "note", label: "内部备注" },
              ]}
            />
            <Space size={6}>
              <Button size="small" icon={<ThunderboltOutlined />} loading={suggesting} onClick={suggestReply}>
                AI 帮写回复
              </Button>
              <Dropdown
                menu={{
                  items: cannedReplies.length
                    ? cannedReplies.map((r) => ({
                        key: r.id,
                        label: r.title,
                        onClick: () => setText((prev) => (prev ? `${prev}\n${r.content}` : r.content)),
                      }))
                    : [
                        {
                          key: "empty",
                          disabled: true,
                          label: "可在「项目概览 -> 告警与快捷话术」中添加",
                        },
                      ],
                }}
              >
                <Button size="small">快捷话术</Button>
              </Dropdown>
            </Space>
          </div>
          {pendingImg && (
            <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 8, padding: "6px 10px", background: "#f8fafc", borderRadius: 8, border: "1px solid #e2e8f0" }}>
              <img src={pendingImg.url} alt="" style={{ width: 38, height: 38, borderRadius: 6, objectFit: "cover" }} />
              <Text type="secondary" ellipsis style={{ flex: 1, fontSize: 12 }}>{pendingImg.name || "待发送图片"}</Text>
              <Button size="small" type="text" icon={<CloseOutlined />} onClick={() => setPendingImg(null)} />
            </div>
          )}
          <div style={{ display: "flex", gap: 8, alignItems: "flex-end" }}>
            <input
              ref={fileRef}
              type="file"
              accept="image/png,image/jpeg,image/webp,image/gif"
              style={{ display: "none" }}
              onChange={(e) => {
                const f = e.target.files?.[0];
                e.target.value = "";
                if (f) void uploadImage(f);
              }}
            />
            <Button icon={<PictureOutlined />} loading={uploadingImg} title="上传或 Ctrl+V 粘贴截图" onClick={() => fileRef.current?.click()} />
            <Input.TextArea
              autoSize={{ minRows: 1, maxRows: 4 }}
              value={text}
              onChange={(e) => setText(e.target.value)}
              onPaste={(e) => {
                const items = e.clipboardData?.items;
                if (!items) return;
                for (const it of items) {
                  if (it.type.startsWith("image/")) {
                    const f = it.getAsFile();
                    if (f) {
                      e.preventDefault();
                      void uploadImage(f);
                      break;
                    }
                  }
                }
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  send();
                }
              }}
              placeholder={note ? "仅团队可见" : "回复后会自动接管会话（Enter 发送，支持粘贴截图）"}
            />
            <Button type="primary" onClick={send}>
              发送
            </Button>
          </div>
        </div>
      )}

      <Drawer
        open={infoOpen}
        onClose={() => setInfoOpen(false)}
        width={isCompact ? "100%" : 420}
        title="客户资料与工具调用"
        styles={{ body: { paddingBottom: 80 } }}
      >
        <Space direction="vertical" size={16} style={{ width: "100%" }}>
          <Card size="small" title="会话标签">
            <Select
              mode="tags"
              style={{ width: "100%" }}
              disabled={!canHandle}
              placeholder="输入标签回车（如：VIP客户、售后退款、高意向）"
              value={Array.isArray(c.tags) ? c.tags : []}
              onChange={(vals) => saveTags(vals)}
              options={[
                { value: "高意向", label: "高意向" },
                { value: "VIP客户", label: "VIP客户" },
                { value: "售后跟进", label: "售后跟进" },
                { value: "技术故障", label: "技术故障" },
                { value: "开票咨询", label: "开票咨询" },
              ]}
            />
          </Card>

          <Card size="small" title={<Space><UserOutlined /><span>{t("访客 / 客户信息", "Visitor & Customer Info")}</span></Space>}>
            <Descriptions column={1} size="small">
              <Descriptions.Item label={t("访客 ID", "Visitor ID")}>{c.visitor_id || "-"}</Descriptions.Item>
              <Descriptions.Item label={t("渠道", "Channel")}>{c.channel_name || "-"}</Descriptions.Item>
              {c.meta?.context?.ip && (
                <Descriptions.Item label={t("来源 IP", "Source IP")}>
                  <Space size={4}>
                    <Text code copyable={{ text: c.meta.context.ip }}>{c.meta.context.ip}</Text>
                    {c.meta.context.geo && <Tag style={{ marginInlineEnd: 0 }}>{c.meta.context.geo}</Tag>}
                  </Space>
                </Descriptions.Item>
              )}
              {c.meta?.context?.language && (
                <Descriptions.Item label={t("语言环境", "Language")}>
                  <Tag color="blue" style={{ marginInlineEnd: 0 }}>{c.meta.context.language}</Tag>
                </Descriptions.Item>
              )}
              {c.meta?.context?.timezone && (
                <Descriptions.Item label={t("时区", "Timezone")}>{c.meta.context.timezone}</Descriptions.Item>
              )}
              {c.meta?.context?.device && (
                <Descriptions.Item label={t("终端环境", "Device")}>
                  <Tag style={{ marginInlineEnd: 0 }}>{c.meta.context.device}</Tag>
                </Descriptions.Item>
              )}
              {c.meta?.context?.screen && (
                <Descriptions.Item label={t("分辨率", "Screen")}>{c.meta.context.screen}</Descriptions.Item>
              )}
              {c.meta?.context?.pageUrl && (
                <Descriptions.Item label={t("来源页面", "Page")}>
                  <a href={c.meta.context.pageUrl} target="_blank" rel="noreferrer" style={{ wordBreak: "break-all" }}>
                    {c.meta.context.pageTitle || c.meta.context.pageUrl}
                  </a>
                </Descriptions.Item>
              )}
              {c.meta?.context?.referrer && (
                <Descriptions.Item label={t("前导来源", "Referrer")}>
                  <Text ellipsis={{ tooltip: c.meta.context.referrer }} style={{ maxWidth: 220 }}>
                    {c.meta.context.referrer}
                  </Text>
                </Descriptions.Item>
              )}
              <Descriptions.Item label={t("姓名", "Name")}>{c.contact?.name || "-"}</Descriptions.Item>
              <Descriptions.Item label={t("手机", "Phone")}>{c.contact?.phone ? <Text copyable>{c.contact.phone}</Text> : "-"}</Descriptions.Item>
              <Descriptions.Item label={t("邮箱", "Email")}>{c.contact?.email ? <Text copyable>{c.contact.email}</Text> : "-"}</Descriptions.Item>
              {c.contact?.attributes?.company && (
                <Descriptions.Item label={t("公司", "Company")}>{c.contact.attributes.company}</Descriptions.Item>
              )}
              {c.contact?.attributes?.note && (
                <Descriptions.Item label={t("需求备注", "Note")}>{c.contact.attributes.note}</Descriptions.Item>
              )}
            </Descriptions>
          </Card>

          <Card size="small" title={`工具调用记录（${c.tool_calls?.length ?? 0}）`}>
            <ToolCallList items={c.tool_calls} fmtTime={fmtTime} emptyText="本次会话未触发工具调用" />
          </Card>
        </Space>
      </Drawer>

      <Modal
        open={ticketModal !== null}
        onCancel={() => setTicketModal(null)}
        onOk={createTicketFromConv}
        title="对话转为服务工单"
        okText="创建工单"
        width={580}
      >
        {ticketModal && (
          <Form layout="vertical">
            <Form.Item label="工单标题">
              <Input value={ticketModal.title} onChange={(e) => setTicketModal({ ...ticketModal, title: e.target.value })} />
            </Form.Item>
            <Form.Item label="优先级">
              <Select
                value={ticketModal.priority}
                onChange={(v) => setTicketModal({ ...ticketModal, priority: v })}
                options={[
                  { value: "low", label: "低" },
                  { value: "normal", label: "普通" },
                  { value: "high", label: "高" },
                  { value: "urgent", label: "紧急" },
                ]}
              />
            </Form.Item>
            <Form.Item label="工单描述">
              <Input.TextArea
                rows={6}
                value={ticketModal.description}
                onChange={(e) => setTicketModal({ ...ticketModal, description: e.target.value })}
              />
            </Form.Item>
          </Form>
        )}
      </Modal>

      <Modal
        open={faqModal !== null}
        onCancel={() => setFaqModal(null)}
        onOk={saveFaq}
        title="沉淀为知识库 FAQ"
        okText="写入知识库"
        width={600}
      >
        {faqModal && (
          <Form layout="vertical">
            <Form.Item label="标准问题">
              <Input value={faqModal.question} onChange={(e) => setFaqModal({ ...faqModal, question: e.target.value })} />
            </Form.Item>
            <Form.Item label="标准答案（可修改修正后保存）">
              <Input.TextArea
                rows={6}
                value={faqModal.answer}
                onChange={(e) => setFaqModal({ ...faqModal, answer: e.target.value })}
              />
            </Form.Item>
          </Form>
        )}
      </Modal>
    </div>
  );
}
