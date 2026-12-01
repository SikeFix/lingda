import { useEffect, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { PageContainer } from "@ant-design/pro-components";
import {
  BookOutlined,
  CheckCircleOutlined,
  CloseCircleOutlined,
  CopyOutlined,
  DeleteOutlined,
  DislikeOutlined,
  LikeOutlined,
  LoadingOutlined,
  PlusOutlined,
  ReloadOutlined,
  SendOutlined,
  SettingOutlined,
  ThunderboltOutlined,
} from "@ant-design/icons";
import {
  Alert,
  Avatar,
  Badge,
  Button,
  Card,
  Checkbox,
  Col,
  ColorPicker,
  Drawer,
  Empty,
  Form,
  Grid,
  Input,
  InputNumber,
  List,
  Modal,
  Radio,
  Row,
  Segmented,
  Select,
  Slider,
  Space,
  Statistic,
  Steps,
  Switch,
  Table,
  Tabs,
  Tag,
  Tooltip,
  Typography,
} from "antd";
import { BUILTIN_TOOLS, can } from "@lingda/shared";
import { del, get, patch, post, put, streamSSE } from "../api";
import { useTeamRole } from "./team";
import { Markdown, MarkdownEditor } from "../markdown";
import { Loading, confirmDanger, fmtNum, fmtTime, run, toast, useLoad } from "../ui";
import { openCopilot } from "../copilot";
import { AvatarPicker } from "../components/avatar-picker";
import { AgentPublishBar, AgentQualityPanel, useAgentVersions } from "../components/agent-quality";
import { ProjectInsights } from "../components/project-insights";

const { Text } = Typography;

/* ---------- 项目概览 ---------- */

const SCENARIO_TEMPLATES = [
  {
    label: "电商售后客服",
    prompt: "我想搭建一个「电商售后客服」，主要负责售前咨询与售后退换货/物流/发票解答，请先向我确认具体业务规则和外观偏好，再帮我创建客服、Skill 和网页浮窗。",
  },
  {
    label: "SaaS 产品顾问",
    prompt: "我想搭建一个「SaaS 产品顾问」，负责解答产品功能、定价、API 集成与账号开通问题，请先向我确认产品信息和需求细节，再帮我完成配置与渠道发布。",
  },
  {
    label: "教育课程咨询",
    prompt: "我想搭建一个「课程咨询老师」，负责解答课程大纲、报名流程、开课时间与试听预约（含收集联系方式），请先向我确认课程细节，再帮我创建并生成嵌入代码。",
  },
  {
    label: "企业官网接待",
    prompt: "我想搭建一个「官网在线客服」，负责礼貌接待访客、介绍公司产品与合作咨询，请先向我确认品牌与服务重点，再帮我创建并生成网页浮窗。",
  },
];

export function ProjectOverview() {
  const { teamId, projectId } = useParams();
  const role = useTeamRole();
  const nav = useNavigate();
  const project = useLoad(() => get(`/projects/${projectId}`), [projectId]);
  const stats = useLoad(() => get(`/projects/${projectId}/stats`), [projectId]);
  const base = `/t/${teamId}/p/${projectId}`;
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [webhookUrl, setWebhookUrl] = useState("");
  const [notifyEvents, setNotifyEvents] = useState<string[]>(["handoff", "contact", "negative_feedback", "ticket"]);
  const [cannedReplies, setCannedReplies] = useState<{ id?: string; title: string; content: string }[]>([]);
  const [bhEnabled, setBhEnabled] = useState(false);
  const [bhDays, setBhDays] = useState<number[]>([1, 2, 3, 4, 5]);
  const [bhStart, setBhStart] = useState("09:00");
  const [bhEnd, setBhEnd] = useState("18:00");
  const [bhOfflineMsg, setBhOfflineMsg] = useState("");
  const [testingWebhook, setTestingWebhook] = useState(false);
  const [faqModal, setFaqModal] = useState<{ messageId?: number; question: string; answer: string; kbId?: string } | null>(null);
  const [govOpen, setGovOpen] = useState(false);
  const [govStatus, setGovStatus] = useState<"pending" | "resolved" | "all">("pending");
  const kbs = useLoad(() => get<any[]>(`/projects/${projectId}/knowledge-bases`), [projectId]);
  const govQueue = useLoad(
    () => (govOpen ? get<any>(`/projects/${projectId}/feedback-queue?status=${govStatus}`) : Promise.resolve(null)),
    [projectId, govOpen, govStatus],
  );

  if (project.loading) return <Loading />;

  const openSettings = () => {
    const s = project.data?.settings ?? {};
    setWebhookUrl(s.notifyWebhookUrl ?? "");
    setNotifyEvents(Array.isArray(s.notifyEvents) ? s.notifyEvents : ["handoff", "contact", "negative_feedback", "ticket"]);
    setCannedReplies(Array.isArray(s.cannedReplies) ? s.cannedReplies : []);
    const bh = s.businessHours ?? {};
    setBhEnabled(Boolean(bh.enabled));
    setBhDays(Array.isArray(bh.days) && bh.days.length ? bh.days : [1, 2, 3, 4, 5]);
    setBhStart(bh.start || "09:00");
    setBhEnd(bh.end || "18:00");
    setBhOfflineMsg(bh.offlineMessage || "");
    setSettingsOpen(true);
  };

  const saveSettings = async () => {
    const cleanReplies = cannedReplies.filter((r) => r.title.trim() && r.content.trim());
    const ok = await run(
      () =>
        put(`/projects/${projectId}/settings`, {
          notifyWebhookUrl: webhookUrl.trim(),
          notifyEvents,
          cannedReplies: cleanReplies,
          businessHours: {
            enabled: bhEnabled,
            days: bhDays,
            start: /^\d{2}:\d{2}$/.test(bhStart.trim()) ? bhStart.trim() : "09:00",
            end: /^\d{2}:\d{2}$/.test(bhEnd.trim()) ? bhEnd.trim() : "18:00",
            offlineMessage: bhOfflineMsg.trim(),
          },
        }),
      "项目设置已保存",
    );
    if (ok) {
      setSettingsOpen(false);
      project.reload();
    }
  };

  const testWebhook = async () => {
    setTestingWebhook(true);
    await run(() => post(`/projects/${projectId}/settings/test-webhook`, { url: webhookUrl.trim() }), "测试通知已发送");
    setTestingWebhook(false);
  };

  const saveFaq = async () => {
    if (!faqModal?.question.trim() || !faqModal?.answer.trim()) return toast.err("请填写问题与标准答案");
    const ok = await run(
      () =>
        faqModal.messageId
          ? post(`/projects/${projectId}/feedback-queue/${faqModal.messageId}/resolve`, {
              action: "faq",
              knowledgeBaseId: faqModal.kbId,
              question: faqModal.question.trim(),
              answer: faqModal.answer.trim(),
            })
          : post(`/projects/${projectId}/faq-from-chat`, {
              question: faqModal.question.trim(),
              answer: faqModal.answer.trim(),
            }),
      "已写入知识库并完成标记，正在索引",
    );
    if (ok) {
      setFaqModal(null);
      stats.reload();
      if (govOpen) govQueue.reload();
    }
  };

  const dismissFeedback = async (messageId: number) => {
    const ok = await run(
      () => post(`/projects/${projectId}/feedback-queue/${messageId}/resolve`, { action: "dismiss" }),
      "已标记忽略",
    );
    if (ok) {
      stats.reload();
      if (govOpen) govQueue.reload();
    }
  };

  const daily: any[] = stats.data?.daily ?? [];
  const maxConv = Math.max(1, ...daily.map((d) => Number(d.messages ?? d.conversations ?? 0)));
  const negs: any[] = stats.data?.negative_feedbacks ?? [];

  return (
    <PageContainer
      title={project.data?.name ?? "项目"}
      content={project.data?.description}
      extra={
        can(role, "config.edit") && (
          <Button icon={<SettingOutlined />} onClick={openSettings}>
            告警与快捷话术设置
          </Button>
        )
      }
    >
      <Space direction="vertical" size={20} style={{ width: "100%" }}>
        <Row gutter={[16, 16]}>
          <Col xs={12} sm={8} lg={4}>
            <Card>
              <Statistic title="会话总数" value={stats.data?.conversations ?? 0} />
            </Card>
          </Col>
          <Col xs={12} sm={8} lg={4}>
            <Card>
              <Statistic title="AI 解决率" value={stats.data?.ai_resolution_rate ?? 100} suffix="%" />
            </Card>
          </Col>
          <Col xs={12} sm={8} lg={4}>
            <Card>
              <Statistic
                title="访客满意度"
                value={stats.data?.csat_rate != null ? `${stats.data.csat_rate}%` : "-"}
                suffix={
                  <Text type="secondary" style={{ fontSize: 12 }}>
                    <Space size={6}>
                      <Space size={3}>
                        <LikeOutlined />
                        {stats.data?.feedback_up ?? 0}
                      </Space>
                      <Space size={3}>
                        <DislikeOutlined />
                        {stats.data?.feedback_down ?? 0}
                      </Space>
                    </Space>
                  </Text>
                }
              />
            </Card>
          </Col>
          <Col xs={12} sm={8} lg={4}>
            <Card hoverable onClick={() => nav(`${base}/conversations`)} style={{ cursor: "pointer" }}>
              <Statistic title="待人工处理" value={stats.data?.human_queue ?? 0} />
            </Card>
          </Col>
          <Col xs={12} sm={8} lg={4}>
            <Card hoverable onClick={() => nav(`${base}/tickets`)} style={{ cursor: "pointer" }}>
              <Statistic title="待处理工单" value={stats.data?.open_tickets ?? 0} />
            </Card>
          </Col>
          <Col xs={12} sm={8} lg={4}>
            <Card hoverable onClick={() => nav(`${base}/contacts`)} style={{ cursor: "pointer" }}>
              <Statistic title="客户线索" value={stats.data?.contacts_count ?? 0} />
            </Card>
          </Col>
          <Col xs={12} sm={8} lg={4}>
            <Card>
              <Statistic title="本月 Token" value={fmtNum(stats.data?.tokens_month)} />
            </Card>
          </Col>
        </Row>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: 13, color: "#64748b", padding: "2px 4px" }}>
          <span>24h 消息量：{stats.data?.messages_24h ?? 0} 条</span>
          <a onClick={() => nav(`${base}/tickets`)}>
            前往服务工单（{stats.data?.open_tickets ?? 0} 条待处理） →
          </a>
        </div>

        <Row gutter={[16, 16]}>
          <Col xs={24} lg={12}>
            <Card title="近 14 天消息与会话趋势" extra={<Text type="secondary">24h 消息：{stats.data?.messages_24h ?? 0}</Text>}>
              {!daily.length ? (
                <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无趋势数据" />
              ) : (
                <div>
                  <div
                    style={{
                      height: 150,
                      display: "flex",
                      alignItems: "flex-end",
                      gap: 6,
                      padding: "10px 6px 4px",
                      background: "#f8fafc",
                      borderRadius: 10,
                      border: "1px solid #eef2f7",
                    }}
                  >
                    {daily.map((d) => {
                      const val = Number(d.messages ?? 0);
                      const pct = val > 0 ? Math.max(5, Math.round((val / maxConv) * 100)) : 2;
                      return (
                        <Tooltip key={d.full_date} title={`${d.full_date} · 会话 ${d.conversations} / 消息 ${d.messages}`}>
                          <div style={{ flex: 1, height: "100%", display: "flex", alignItems: "flex-end", cursor: "pointer" }}>
                            <div
                              style={{
                                width: "100%",
                                height: `${pct}%`,
                                borderRadius: "4px 4px 2px 2px",
                                background: val > 0 ? "#4F46E5" : "#e2e8f0",
                                opacity: val > 0 ? 0.9 : 0.6,
                              }}
                            />
                          </div>
                        </Tooltip>
                      );
                    })}
                  </div>
                  <div style={{ display: "flex", justifyContent: "space-between", fontSize: 11, color: "#94a3b8", marginTop: 6 }}>
                    <span>{daily[0]?.date}</span>
                    <span>{daily[Math.floor(daily.length / 2)]?.date}</span>
                    <span>{daily[daily.length - 1]?.date}</span>
                  </div>
                </div>
              )}
            </Card>
          </Col>

          <Col xs={24} lg={12}>
            <Card
              title="待优化差评问答"
              extra={
                <Space size={8}>
                  {can(role, "config.edit") && (
                    <Button size="small" type="primary" ghost onClick={() => setGovOpen(true)}>
                      全部治理
                    </Button>
                  )}
                  <Link to={`${base}/conversations`}>会话工作台 →</Link>
                </Space>
              }
            >
              {!negs.length ? (
                <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无待处理差评记录，表现很棒！" />
              ) : (
                <List
                  size="small"
                  dataSource={negs.slice(0, 4)}
                  renderItem={(fb: any) => (
                    <List.Item
                      actions={[
                        <Button
                          key="view"
                          size="small"
                          type="link"
                          onClick={() => nav(`${base}/conversations?conv=${fb.conversation_id}`)}
                        >
                          查看
                        </Button>,
                        can(role, "config.edit") ? (
                          <Button
                            key="faq"
                            size="small"
                            type="link"
                            icon={<BookOutlined />}
                            onClick={() =>
                              setFaqModal({
                                messageId: Number(fb.message_id),
                                question: fb.question || "",
                                answer: fb.answer || "",
                                kbId: kbs.data?.[0]?.id,
                              })
                            }
                          >
                            沉淀 FAQ
                          </Button>
                        ) : null,
                        can(role, "config.edit") ? (
                          <Button key="dismiss" size="small" type="link" onClick={() => dismissFeedback(Number(fb.message_id))}>
                            忽略
                          </Button>
                        ) : null,
                      ].filter(Boolean)}
                    >
                      <List.Item.Meta
                        title={
                          <Space size={6}>
                            <Text ellipsis style={{ maxWidth: 220 }}>
                              {fb.question || "（访客提问）"}
                            </Text>
                            {fb.reason && <Tag color="warning">{fb.reason}</Tag>}
                          </Space>
                        }
                        description={
                          <Text type="secondary" ellipsis style={{ fontSize: 12 }}>
                            {fb.answer}
                          </Text>
                        }
                      />
                    </List.Item>
                  )}
                />
              )}
            </Card>
          </Col>
        </Row>

        <ProjectInsights
          teamId={teamId!}
          projectId={projectId!}
          editable={can(role, "config.edit")}
          settings={project.data?.settings ?? {}}
          onSettingsChanged={() => project.reload()}
        />

        {can(role, "config.edit") && (
          <Card
            title={
              <Space>
                <ThunderboltOutlined style={{ color: "#4F46E5" }} />
                <span>AI 一键配置</span>
              </Space>
            }
            extra={
              <Button type="link" size="small" onClick={() => openCopilot()}>
                打开配置助手
              </Button>
            }
          >
            <div style={{ color: "#64748b", marginBottom: 12 }}>
              不想逐页手动填表单？选一个场景，让 AI 配置助手简短确认后帮你建好客服、快捷问题和网页浮窗：
            </div>
            <Space wrap>
              {SCENARIO_TEMPLATES.map((tpl) => (
                <Button key={tpl.label} icon={<ThunderboltOutlined />} onClick={() => openCopilot(tpl.prompt)}>
                  {tpl.label}
                </Button>
              ))}
            </Space>
          </Card>
        )}
        <Card title="快速开始">
          <Steps
            current={-1}
            items={[
              { title: "1. 创建 AI 客服", description: "设置提示词、模型和欢迎语", onClick: () => nav(`${base}/agents`), style: { cursor: "pointer" } },
              { title: "2. 导入知识库", description: "上传文档或抓取网站", onClick: () => nav(`${base}/knowledge`), style: { cursor: "pointer" } },
              { title: "3. 接入工具", description: "MCP、OpenAPI 或内置工具", onClick: () => nav(`${base}/tools`), style: { cursor: "pointer" } },
              { title: "4. 发布到网站", description: "复制一行代码嵌入浮窗", onClick: () => nav(`${base}/channels`), style: { cursor: "pointer" } },
            ]}
          />
        </Card>
      </Space>

      <Modal
        open={settingsOpen}
        onCancel={() => setSettingsOpen(false)}
        onOk={saveSettings}
        title="项目设置 · 告警 Webhook 与快捷话术"
        okText="保存设置"
        width={640}
      >
        <Form layout="vertical">
          <Form.Item
            label="通知 Webhook 地址"
            extra="支持飞书、钉钉、企业微信群机器人地址或自定义 HTTP/HTTPS Webhook，发生告警时实时推送"
          >
            <Space.Compact style={{ width: "100%" }}>
              <Input
                value={webhookUrl}
                onChange={(e) => setWebhookUrl(e.target.value)}
                placeholder="https://open.feishu.cn/open-apis/bot/v2/hook/..."
              />
              <Button loading={testingWebhook} onClick={testWebhook}>
                测试推送
              </Button>
            </Space.Compact>
          </Form.Item>
          <Form.Item label="触发告警的事件">
            <Checkbox.Group
              value={notifyEvents}
              onChange={(vals) => setNotifyEvents(vals as string[])}
              options={[
                { label: "AI / 访客转人工", value: "handoff" },
                { label: "新建服务工单", value: "ticket" },
                { label: "新客户留资", value: "contact" },
                { label: "访客点踩差评", value: "negative_feedback" },
              ]}
            />
          </Form.Item>
          <Form.Item label="人工服务工作时间（按北京时间）">
            <Card size="small" style={{ background: "#f8fafc" }}>
              <Space direction="vertical" size={10} style={{ width: "100%" }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                  <span>启用营业时段检测与离线引导</span>
                  <Switch checked={bhEnabled} onChange={setBhEnabled} />
                </div>
                {bhEnabled && (
                  <>
                    <Checkbox.Group
                      value={bhDays}
                      onChange={(vals) => setBhDays(vals as number[])}
                      options={[
                        { label: "周一", value: 1 },
                        { label: "周二", value: 2 },
                        { label: "周三", value: 3 },
                        { label: "周四", value: 4 },
                        { label: "周五", value: 5 },
                        { label: "周六", value: 6 },
                        { label: "周日", value: 0 },
                      ]}
                    />
                    <Space>
                      <Input style={{ width: 96 }} value={bhStart} onChange={(e) => setBhStart(e.target.value)} placeholder="09:00" />
                      <span>至</span>
                      <Input style={{ width: 96 }} value={bhEnd} onChange={(e) => setBhEnd(e.target.value)} placeholder="18:00" />
                    </Space>
                    <Input.TextArea
                      rows={2}
                      value={bhOfflineMsg}
                      onChange={(e) => setBhOfflineMsg(e.target.value)}
                      placeholder="非工作时间提示（留空则使用默认引导：当前为非人工服务时段，请留下联系方式或让我们为您创建服务工单）"
                    />
                  </>
                )}
              </Space>
            </Card>
          </Form.Item>
          <Form.Item label="坐席工作台快捷话术">
            <Space direction="vertical" size={8} style={{ width: "100%" }}>
              {cannedReplies.map((r, idx) => (
                <Card key={idx} size="small" style={{ background: "#f8fafc" }}>
                  <Space direction="vertical" size={6} style={{ width: "100%" }}>
                    <div style={{ display: "flex", gap: 8 }}>
                      <Input
                        placeholder="话术标题（如：退款说明）"
                        value={r.title}
                        onChange={(e) => {
                          const next = [...cannedReplies];
                          next[idx] = { ...next[idx], title: e.target.value };
                          setCannedReplies(next);
                        }}
                      />
                      <Button
                        danger
                        icon={<DeleteOutlined />}
                        onClick={() => setCannedReplies(cannedReplies.filter((_, i) => i !== idx))}
                      />
                    </div>
                    <Input.TextArea
                      rows={2}
                      placeholder="话术正文..."
                      value={r.content}
                      onChange={(e) => {
                        const next = [...cannedReplies];
                        next[idx] = { ...next[idx], content: e.target.value };
                        setCannedReplies(next);
                      }}
                    />
                  </Space>
                </Card>
              ))}
              <Button
                block
                type="dashed"
                icon={<PlusOutlined />}
                onClick={() => setCannedReplies([...cannedReplies, { title: "", content: "" }])}
              >
                添加快捷话术
              </Button>
            </Space>
          </Form.Item>
        </Form>
      </Modal>

      <Drawer
        open={govOpen}
        onClose={() => setGovOpen(false)}
        width={680}
        title="问答质量闭环治理（低分差评汇总）"
        extra={
          <Segmented
            size="small"
            value={govStatus}
            onChange={(v) => setGovStatus(v as any)}
            options={[
              { value: "pending", label: `待处理 (${govQueue.data?.counts?.pending ?? 0})` },
              { value: "resolved", label: `已解决 (${govQueue.data?.counts?.resolved ?? 0})` },
              { value: "all", label: `全部 (${govQueue.data?.counts?.total ?? 0})` },
            ]}
          />
        }
      >
        {govQueue.loading ? (
          <Loading />
        ) : !govQueue.data?.items?.length ? (
          <Empty description="当前筛选下暂无差评记录" />
        ) : (
          <List
            dataSource={govQueue.data.items}
            renderItem={(fb: any) => (
              <List.Item style={{ paddingInline: 0 }}>
                <Card size="small" style={{ width: "100%", background: "#fafafa" }}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 8, marginBottom: 8 }}>
                    <Space size={6} wrap>
                      <Tag color={fb.resolved ? "success" : "warning"}>{fb.resolved ? (fb.dismissed ? "已忽略" : "已沉淀 FAQ") : "待处理"}</Tag>
                      {fb.reason && <Tag>{fb.reason}</Tag>}
                      {fb.agent_name && <Tag color="indigo">{fb.agent_name}</Tag>}
                    </Space>
                    <Text type="secondary" style={{ fontSize: 12 }}>
                      {fmtTime(fb.created_at)}
                    </Text>
                  </div>
                  <div style={{ fontWeight: 600, fontSize: 13.5, color: "#09090b", marginBottom: 6 }}>
                    问：{fb.question || "（访客提问）"}
                  </div>
                  <div style={{ fontSize: 13, color: "#52525b", whiteSpace: "pre-wrap", marginBottom: 10 }}>
                    原答：{fb.answer}
                  </div>
                  <Space wrap>
                    <Button size="small" onClick={() => nav(`${base}/conversations?conv=${fb.conversation_id}`)}>
                      打开原会话
                    </Button>
                    {!fb.resolved && can(role, "config.edit") && (
                      <>
                        <Button
                          size="small"
                          type="primary"
                          icon={<BookOutlined />}
                          onClick={() =>
                            setFaqModal({
                              messageId: Number(fb.message_id),
                              question: fb.question || "",
                              answer: fb.answer || "",
                              kbId: kbs.data?.[0]?.id,
                            })
                          }
                        >
                          修正并沉淀 FAQ
                        </Button>
                        <Button size="small" onClick={() => dismissFeedback(Number(fb.message_id))}>
                          忽略
                        </Button>
                      </>
                    )}
                  </Space>
                </Card>
              </List.Item>
            )}
          />
        )}
      </Drawer>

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
            {!!kbs.data?.length && faqModal.messageId && (
              <Form.Item label="目标知识库">
                <Select
                  value={faqModal.kbId || kbs.data[0].id}
                  onChange={(v) => setFaqModal({ ...faqModal, kbId: v })}
                  options={kbs.data.map((kb: any) => ({ value: kb.id, label: kb.name }))}
                />
              </Form.Item>
            )}
            <Form.Item label="访客问题">
              <Input value={faqModal.question} onChange={(e) => setFaqModal({ ...faqModal, question: e.target.value })} />
            </Form.Item>
            <Form.Item label="标准答案（请修正后写入知识库）">
              <Input.TextArea
                rows={6}
                value={faqModal.answer}
                onChange={(e) => setFaqModal({ ...faqModal, answer: e.target.value })}
              />
            </Form.Item>
          </Form>
        )}
      </Modal>
    </PageContainer>
  );
}

/* ---------- 客服列表 ---------- */

const AGENT_TEMPLATES = [
  {
    key: "website",
    label: "官网接待顾问",
    desc: "接待官网访客、解答产品能力与报价",
    name: "官网接待顾问",
    avatar: "/avatars/advisor-female.jpg",
    title: "官网在线顾问",
    welcomeMessage: "你好，我是官网在线顾问，很高兴为您介绍产品与服务，请问有什么可以帮您？",
    systemPrompt: "## 身份与语气\n你是公司的官网产品顾问，语气专业、友好、简洁。\n\n## 核心职责\n- 解答访客关于产品功能、价格套餐与接入流程的问题。\n- 优先检索知识库，不知道的问题不编造，并主动提供转人工或留下联系方式选项。",
    quickReplies: ["你们的产品怎么收费？", "支持私有化部署吗？", "如何预约产品演示？"],
  },
  {
    key: "ecommerce",
    label: "电商售后专员",
    desc: "处理订单物流、退换货与售后开票",
    name: "电商售后专员",
    avatar: "/avatars/support-female.jpg",
    title: "售后专员",
    welcomeMessage: "您好，我是售后客服专员，订单查询、退换货或发票问题都可以直接问我哦~",
    systemPrompt: "## 身份与语气\n你是电商售后专员，耐心共情、处理高效。\n\n## 处理规范\n- 查询订单或售后政策时优先调用工具与知识库。\n- 若客户情绪激动或涉及复杂退款仲裁，及时转接人工坐席。",
    quickReplies: ["查询我的订单状态", "怎么申请退换货？", "如何申请开具发票？"],
  },
  {
    key: "tech",
    label: "SaaS 技术专家",
    desc: "解答 API/SDK 集成与排障问题",
    name: "SaaS 技术支持专家",
    avatar: "/avatars/tech-male.jpg",
    title: "技术支持工程师",
    welcomeMessage: "你好！我是技术支持工程师，接入 API、Webhook 或排查报错请随时发我日志或截图。",
    systemPrompt: "## 身份与语气\n你是资深技术支持工程师，回答结构清晰，擅用代码块与分步骤说明。\n\n## 排障流程\n- 优先根据知识库与工具核实报错原因，给出可执行的排查命令或配置示例。",
    quickReplies: ["如何集成网站浮窗？", "身份签名校验怎么计算？", "Webhook 回调格式是什么？"],
  },
  {
    key: "blank",
    label: "空白自定义",
    desc: "从零自定义提示词与形象",
    name: "新 AI 客服",
    avatar: "/avatars/ai-assistant.jpg",
    title: "智能客服",
    welcomeMessage: "你好，有什么可以帮您？",
    systemPrompt: "你是本公司的在线客服，负责解答用户关于产品和服务的问题。",
    quickReplies: [],
  },
];

export function AgentsPage() {
  const { teamId, projectId } = useParams();
  const role = useTeamRole();
  const nav = useNavigate();
  const screens = Grid.useBreakpoint();
  const isMobile = !screens.md;
  const list = useLoad(() => get<any[]>(`/projects/${projectId}/agents`), [projectId]);
  const [kw, setKw] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [createOpen, setCreateOpen] = useState(false);
  const [tplKey, setTplKey] = useState("website");
  const [creating, setCreating] = useState(false);
  const [draft, setDraft] = useState(() => ({
    name: AGENT_TEMPLATES[0].name,
    welcomeMessage: AGENT_TEMPLATES[0].welcomeMessage,
    systemPrompt: AGENT_TEMPLATES[0].systemPrompt,
    avatar: AGENT_TEMPLATES[0].avatar,
    autoChannel: true,
  }));

  const applyTpl = (key: string) => {
    const t = AGENT_TEMPLATES.find((x) => x.key === key) ?? AGENT_TEMPLATES[0];
    setTplKey(t.key);
    setDraft((d) => ({
      ...d,
      name: t.name,
      welcomeMessage: t.welcomeMessage,
      systemPrompt: t.systemPrompt,
      avatar: t.avatar,
    }));
  };

  const handleCreate = async () => {
    if (!draft.name.trim()) return toast.err("请填写客服名称");
    setCreating(true);
    const tpl = AGENT_TEMPLATES.find((x) => x.key === tplKey) ?? AGENT_TEMPLATES[0];
    const created = await run(
      () =>
        post<any>(`/projects/${projectId}/agents`, {
          name: draft.name.trim(),
          welcomeMessage: draft.welcomeMessage.trim() || "你好，有什么可以帮您？",
          systemPrompt: draft.systemPrompt.trim() || "你是本公司的在线客服。",
          appearance: {
            avatar: draft.avatar || undefined,
            title: tpl.title || draft.name.trim(),
            quickReplies: tpl.quickReplies,
          },
        }),
      "AI 客服已创建",
    );
    if (created && draft.autoChannel) {
      await post(`/projects/${projectId}/channels`, {
        name: `${draft.name.trim()}浮窗`,
        kind: "widget",
        agentId: created.id,
        allowedOrigins: [],
        config: {},
        enabled: true,
      }).catch(() => {});
    }
    setCreating(false);
    if (created) {
      setCreateOpen(false);
      nav(`/t/${teamId}/p/${projectId}/agents/${created.id}`);
    }
  };

  const rows = (list.data ?? []).filter((a: any) => {
    if (statusFilter && a.status !== statusFilter) return false;
    const q = kw.trim().toLowerCase();
    if (!q) return true;
    return [a.name, a.appearance?.title, a.model_id].filter(Boolean).some((v) => String(v).toLowerCase().includes(q));
  });

  return (
    <PageContainer
      title="AI 客服"
      content="每个客服可独立配置提示词、模型、工具、Skills 与知识库；支持从行业模板一键创建并自动发布浮窗渠道。"
      extra={
        can(role, "config.edit") && (
          <Button type="primary" icon={<PlusOutlined />} onClick={() => setCreateOpen(true)}>
            新建客服
          </Button>
        )
      }
    >
      <Card>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 10, marginBottom: 16 }}>
          <Space wrap>
            {[
              { value: "", label: "全部" },
              { value: "published", label: "已发布" },
              { value: "draft", label: "草稿" },
            ].map((it) => (
              <Button
                key={it.value}
                size="small"
                type={statusFilter === it.value ? "primary" : "default"}
                onClick={() => setStatusFilter(it.value)}
              >
                {it.label}
              </Button>
            ))}
          </Space>
          <Input.Search
            allowClear
            placeholder="搜索客服名称 / 对外展示名 / 模型"
            style={{ width: isMobile ? "100%" : 240 }}
            value={kw}
            onChange={(e) => setKw(e.target.value)}
          />
        </div>

        {!list.loading && !rows.length ? (
          <Empty description={kw || statusFilter ? "没有匹配的客服" : "还没有 AI 客服"}>
            {can(role, "config.edit") && !kw && !statusFilter && (
              <Button type="primary" onClick={() => setCreateOpen(true)}>
                从模板新建客服
              </Button>
            )}
          </Empty>
        ) : (
          <Table
            rowKey="id"
            loading={list.loading}
            dataSource={rows}
            scroll={isMobile ? { x: 720 } : undefined}
            pagination={false}
            onRow={(a) => ({ onClick: () => nav(`/t/${teamId}/p/${projectId}/agents/${a.id}`), style: { cursor: "pointer" } })}
            columns={[
              {
                title: "客服头像与名称",
                dataIndex: "name",
                render: (v, a: any) => (
                  <Space size={10}>
                    <Avatar
                      size={36}
                      src={a.appearance?.avatar || undefined}
                      style={{ background: a.appearance?.color || "#4F46E5", flexShrink: 0 }}
                    >
                      {(a.appearance?.title || v || "AI").slice(0, 1)}
                    </Avatar>
                    <div>
                      <Text strong>{v}</Text>
                      <div style={{ fontSize: 12, color: "#64748b" }}>
                        {a.appearance?.title && a.appearance.title !== v ? `对外展示：${a.appearance.title} · ` : ""}
                        {a.model_id ?? "默认模型"}
                      </div>
                    </div>
                  </Space>
                ),
              },
              {
                title: "能力配置",
                render: (_, a: any) => {
                  const hasAny = a.kb_count > 0 || a.tool_count > 0 || a.skill_count > 0 || a.channel_count > 0;
                  if (!hasAny) return <Text type="secondary" style={{ fontSize: 12 }}>基础对话</Text>;
                  return (
                    <Space wrap size={4}>
                      {a.kb_count > 0 && <Tag color="blue" style={{ marginInlineEnd: 0 }}>知识库 {a.kb_count}</Tag>}
                      {a.tool_count > 0 && <Tag color="purple" style={{ marginInlineEnd: 0 }}>工具 {a.tool_count}</Tag>}
                      {a.skill_count > 0 && <Tag color="cyan" style={{ marginInlineEnd: 0 }}>Skill {a.skill_count}</Tag>}
                      {a.channel_count > 0 && <Tag color="green" style={{ marginInlineEnd: 0 }}>渠道 {a.channel_count}</Tag>}
                    </Space>
                  );
                },
              },
              {
                title: "状态",
                dataIndex: "status",
                width: 96,
                render: (v, a: any) =>
                  can(role, "config.edit") ? (
                    <span onClick={(e) => e.stopPropagation()}>
                      <Switch
                        size="small"
                        checked={v === "published"}
                        checkedChildren="已发布"
                        unCheckedChildren="草稿"
                        onChange={(checked) =>
                          run(
                            () => patch(`/agents/${a.id}/status`, { status: checked ? "published" : "draft" }),
                            checked ? "客服已发布上线" : "已切换为草稿",
                          ).then(list.reload)
                        }
                      />
                    </span>
                  ) : v === "published" ? (
                    <Tag color="success">已发布</Tag>
                  ) : (
                    <Tag>草稿</Tag>
                  ),
              },
              {
                title: "更新时间",
                dataIndex: "updated_at",
                width: 118,
                render: (v) => <Text type="secondary" style={{ fontSize: 12 }}>{fmtTime(v)}</Text>,
              },
              {
                title: "操作",
                width: 158,
                align: "right",
                render: (_, a: any) => (
                  <Space size={2} style={{ whiteSpace: "nowrap" }} onClick={(e) => e.stopPropagation()}>
                    <Button type="link" size="small" onClick={() => nav(`/t/${teamId}/p/${projectId}/agents/${a.id}`)}>
                      配置
                    </Button>
                    {can(role, "config.edit") && (
                      <>
                        <Button
                          type="link"
                          size="small"
                          icon={<CopyOutlined />}
                          onClick={() => run(() => post(`/agents/${a.id}/duplicate`), "已复制客服").then(list.reload)}
                        >
                          复制
                        </Button>
                        <Button
                          type="link"
                          size="small"
                          danger
                          onClick={() =>
                            confirmDanger("确定删除该客服？", () => run(() => del(`/agents/${a.id}`), "已删除").then(list.reload))
                          }
                        >
                          删除
                        </Button>
                      </>
                    )}
                  </Space>
                ),
              },
            ]}
          />
        )}
      </Card>

      <Modal
        open={createOpen}
        onCancel={() => setCreateOpen(false)}
        onOk={handleCreate}
        confirmLoading={creating}
        okText="创建并进入配置"
        title="新建 AI 客服 · 选择场景模板"
        width={620}
        destroyOnHidden
      >
        <Space direction="vertical" size={14} style={{ width: "100%" }}>
          <Row gutter={[10, 10]}>
            {AGENT_TEMPLATES.map((t) => {
              const selected = tplKey === t.key;
              return (
                <Col xs={12} key={t.key}>
                  <div
                    onClick={() => applyTpl(t.key)}
                    style={{
                      padding: "10px 12px",
                      borderRadius: 10,
                      border: selected ? "2px solid #4f46e5" : "1px solid #e2e8f0",
                      background: selected ? "#f5f7ff" : "#fff",
                      cursor: "pointer",
                      display: "flex",
                      alignItems: "center",
                      gap: 10,
                    }}
                  >
                    <Avatar size={36} src={t.avatar} style={{ flexShrink: 0 }} />
                    <div style={{ minWidth: 0 }}>
                      <Text strong style={{ fontSize: 13, display: "block" }}>{t.label}</Text>
                      <Text type="secondary" ellipsis style={{ fontSize: 11.5, display: "block" }}>{t.desc}</Text>
                    </div>
                  </div>
                </Col>
              );
            })}
          </Row>
          <Form layout="vertical">
            <Form.Item label="客服名称" required style={{ marginBottom: 10 }}>
              <Input value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} maxLength={40} />
            </Form.Item>
            <Form.Item label="开场欢迎语" style={{ marginBottom: 10 }}>
              <Input value={draft.welcomeMessage} onChange={(e) => setDraft({ ...draft, welcomeMessage: e.target.value })} />
            </Form.Item>
            <Form.Item label="初始系统提示词" style={{ marginBottom: 10 }}>
              <Input.TextArea rows={4} value={draft.systemPrompt} onChange={(e) => setDraft({ ...draft, systemPrompt: e.target.value })} />
            </Form.Item>
            <Checkbox checked={draft.autoChannel} onChange={(e) => setDraft({ ...draft, autoChannel: e.target.checked })}>
              创建后自动生成对应「网页浮窗渠道」，立即可获取嵌入代码上线
            </Checkbox>
          </Form>
        </Space>
      </Modal>
    </PageContainer>
  );
}

/* ---------- 客服编辑 + 调试 ---------- */

export function AgentEditPage() {
  const { teamId, projectId, agentId } = useParams();
  const role = useTeamRole();
  const nav = useNavigate();
  const screens = Grid.useBreakpoint();
  const editable = can(role, "config.edit");
  const agent = useLoad(() => get(`/agents/${agentId}`), [agentId]);
  const models = useLoad(() => get<any[]>(`/teams/${teamId}/models`), [teamId]);
  const sources = useLoad(() => get<any[]>(`/projects/${projectId}/tool-sources`), [projectId]);
  const skills = useLoad(() => get<any[]>(`/projects/${projectId}/skills`), [projectId]);
  const kbs = useLoad(() => get<any[]>(`/projects/${projectId}/knowledge-bases`), [projectId]);
  const versions = useAgentVersions(agentId!);
  const [f, setF] = useState<any>(null);
  const [saving, setSaving] = useState(false);
  const [dirty, setDirty] = useState(false);

  useEffect(() => {
    const a = agent.data;
    if (!a) return;
    setF({
      name: a.name,
      systemPrompt: a.system_prompt,
      modelCredentialId: a.model_credential_id,
      modelId: a.model_id,
      temperature: a.temperature,
      maxToolCalls: a.max_tool_calls,
      welcomeMessage: a.welcome_message,
      builtinTools: a.builtin_tools,
      toolSourceIds: a.tool_source_ids,
      skillIds: a.skill_ids,
      knowledgeBaseIds: a.knowledge_base_ids,
      appearance: a.appearance ?? {},
      status: a.status,
    });
    setDirty(false);
  }, [agent.data]);

  const save = async (status?: string) => {
    if (!f) return;
    setSaving(true);
    const ok = await run(() => put(`/agents/${agentId}`, { ...f, status: status ?? f.status }), "已保存");
    setSaving(false);
    if (ok) setDirty(false);
    agent.reload();
    versions.reload();
  };

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        if (editable && dirty && !saving && f) void save();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editable, dirty, saving, f]);

  if (!f) return <Loading />;
  const set = (patch: any) => {
    setF({ ...f, ...patch });
    setDirty(true);
  };
  const modelValue = f.modelCredentialId && f.modelId ? `${f.modelCredentialId}|${f.modelId}` : "";

  const platformModels = (models.data ?? []).filter((p) => p.is_platform);
  const teamModels = (models.data ?? []).filter((p) => !p.is_platform);
  const modelOptions = [
    { value: "", label: "默认模型" },
    ...(platformModels.length
      ? [
          {
            label: "平台模型",
            options: platformModels.flatMap((p) => p.models.map((m: any) => ({ value: `${p.id}|${m.id}`, label: `${p.name} / ${m.id}` }))),
          },
        ]
      : []),
    ...(teamModels.length
      ? [
          {
            label: "团队模型",
            options: teamModels.flatMap((p) => p.models.map((m: any) => ({ value: `${p.id}|${m.id}`, label: `${p.name} / ${m.id}` }))),
          },
        ]
      : []),
  ];

  const previewColor = f.appearance.color || "#4F46E5";

  return (
    <PageContainer
      title={f.name}
      content={<Link to={`/t/${teamId}/p/${projectId}/agents`}>← 返回客服列表</Link>}
      extra={
        editable && (
          <Space wrap>
            <Button
              danger
              onClick={() =>
                confirmDanger("确定删除该客服？", () =>
                  run(() => del(`/agents/${agentId}`)).then(() => nav(`/t/${teamId}/p/${projectId}/agents`)),
                )
              }
            >
              删除
            </Button>
            <Badge dot={dirty}>
              <Button type={dirty && f.status === "published" ? "primary" : "default"} loading={saving} onClick={() => save()}>
                {dirty ? "保存修改" : "保存"}
              </Button>
            </Badge>
            <AgentPublishBar agentId={agentId!} editable={editable} dirty={dirty} save={() => save()} versions={versions} />
          </Space>
        )
      }
    >
      <Row gutter={[24, 24]}>
        {editable && dirty && (
          <Col span={24} style={{ marginBottom: -8 }}>
            <Alert
              type="warning"
              showIcon
              message="当前客服配置有未保存的修改（⌘S / Ctrl+S 保存；已发布过版本时，保存后需「发布上线」才会影响真实会话）"
              action={
                <Button size="small" type="primary" loading={saving} onClick={() => save()}>
                  立即保存
                </Button>
              }
            />
          </Col>
        )}
        <Col xs={24} xl={14}>
          <Card>
            <Tabs
              items={[
                {
                  key: "basic",
                  label: "基础设置",
                  children: (
                    <Form layout="vertical">
                      <Form.Item label="名称">
                        <Input value={f.name} onChange={(e) => set({ name: e.target.value })} disabled={!editable} />
                      </Form.Item>
                      <Form.Item label="系统提示词" extra="支持 Markdown 排版与实时预览，描述客服的身份、语气、业务范围与处理规则">
                        <MarkdownEditor
                          value={f.systemPrompt ?? ""}
                          onChange={(v) => set({ systemPrompt: v })}
                          disabled={!editable}
                          minRows={10}
                          defaultMode="preview"
                          placeholder="支持 Markdown，例如 ## 身份与语气、## 职责范围、- 处理规则..."
                        />
                      </Form.Item>
                      <Form.Item label="欢迎语">
                        <Input value={f.welcomeMessage} onChange={(e) => set({ welcomeMessage: e.target.value })} disabled={!editable} />
                      </Form.Item>
                      <Row gutter={16}>
                        <Col xs={24} sm={10}>
                          <Form.Item label="模型">
                            <Select
                              value={modelValue}
                              disabled={!editable}
                              options={modelOptions}
                              onChange={(val) => {
                                const [cid, mid] = val ? val.split("|") : [null, null];
                                set({ modelCredentialId: cid, modelId: mid });
                              }}
                            />
                          </Form.Item>
                        </Col>
                        <Col xs={12} sm={7}>
                          <Form.Item label={`温度 (${f.temperature})`}>
                            <Slider min={0} max={1.5} step={0.1} value={f.temperature} onChange={(v) => set({ temperature: v })} disabled={!editable} />
                          </Form.Item>
                        </Col>
                        <Col xs={12} sm={7}>
                          <Form.Item label="每轮最多工具调用">
                            <InputNumber
                              min={0}
                              max={32}
                              value={f.maxToolCalls}
                              onChange={(v) => set({ maxToolCalls: v ?? 8 })}
                              disabled={!editable}
                              style={{ width: "100%" }}
                            />
                          </Form.Item>
                        </Col>
                      </Row>
                    </Form>
                  ),
                },
                {
                  key: "caps",
                  label: "能力",
                  children: (
                    <Space direction="vertical" size={16} style={{ width: "100%" }}>
                      <Row gutter={[16, 16]}>
                        <Col xs={24} sm={12}>
                          <Card size="small" title="内置工具">
                            <Checkbox.Group
                              disabled={!editable}
                              value={f.builtinTools}
                              onChange={(v) => set({ builtinTools: v })}
                              style={{ display: "flex", flexDirection: "column", gap: 8 }}
                              options={Object.entries(BUILTIN_TOOLS).map(([value, label]) => ({ value, label }))}
                            />
                          </Card>
                        </Col>
                        <Col xs={24} sm={12}>
                          <Card size="small" title="知识库">
                            {kbs.data?.length ? (
                              <Checkbox.Group
                                disabled={!editable}
                                value={f.knowledgeBaseIds}
                                onChange={(v) => {
                                  const nextIds = v as string[];
                                  const curTools: string[] = Array.isArray(f.builtinTools) ? f.builtinTools : [];
                                  if (nextIds.length > 0 && !curTools.includes("kb_search")) {
                                    set({ knowledgeBaseIds: nextIds, builtinTools: [...curTools, "kb_search"] });
                                    toast.ok("已自动为您开启「知识库检索」内置工具");
                                  } else {
                                    set({ knowledgeBaseIds: nextIds });
                                  }
                                }}
                                style={{ display: "flex", flexDirection: "column", gap: 8 }}
                                options={kbs.data.map((k) => ({ value: k.id, label: `${k.name}（${k.document_count} 篇）` }))}
                              />
                            ) : (
                              <Text type="secondary">项目下还没有知识库</Text>
                            )}
                          </Card>
                        </Col>
                        <Col xs={24} sm={12}>
                          <Card size="small" title="工具 / MCP">
                            {sources.data?.length ? (
                              <Checkbox.Group
                                disabled={!editable}
                                value={f.toolSourceIds}
                                onChange={(v) => set({ toolSourceIds: v })}
                                style={{ display: "flex", flexDirection: "column", gap: 8 }}
                                options={sources.data.map((s) => ({
                                  value: s.id,
                                  label: `${s.name}（${s.kind} · ${s.tool_count} 个${s.status !== "ok" ? " · 异常" : ""}）`,
                                }))}
                              />
                            ) : (
                              <Text type="secondary">项目下还没有工具</Text>
                            )}
                          </Card>
                        </Col>
                        <Col xs={24} sm={12}>
                          <Card size="small" title="Skills">
                            {skills.data?.length ? (
                              <Checkbox.Group
                                disabled={!editable}
                                value={f.skillIds}
                                onChange={(v) => set({ skillIds: v })}
                                style={{ display: "flex", flexDirection: "column", gap: 8 }}
                                options={skills.data.map((s) => ({ value: s.id, label: s.name }))}
                              />
                            ) : (
                              <Text type="secondary">项目下还没有 Skill</Text>
                            )}
                          </Card>
                        </Col>
                      </Row>
                      <Text type="secondary" style={{ fontSize: 12 }}>
                        提示：知识库检索需要同时勾选内置工具「知识库检索」。
                      </Text>
                    </Space>
                  ),
                },
                {
                  key: "appearance",
                  label: "外观",
                  children: (
                    <Row gutter={24}>
                      <Col xs={24} md={13}>
                        <Form layout="vertical">
                          <Form.Item label="标题">
                            <Input
                              value={f.appearance.title ?? ""}
                              onChange={(e) => set({ appearance: { ...f.appearance, title: e.target.value } })}
                              placeholder={f.name}
                              disabled={!editable}
                            />
                          </Form.Item>
                          <Form.Item label="客服头像">
                            <AvatarPicker
                              value={f.appearance.avatar ?? null}
                              onChange={(url) => set({ appearance: { ...f.appearance, avatar: url ?? "" } })}
                              disabled={!editable}
                              fallbackText={f.appearance.title || f.name || "AI"}
                            />
                          </Form.Item>
                          <Row gutter={16}>
                            <Col span={10}>
                              <Form.Item label="主题色">
                                <ColorPicker
                                  value={previewColor}
                                  disabled={!editable}
                                  showText
                                  onChange={(c) => set({ appearance: { ...f.appearance, color: c.toHexString() } })}
                                />
                              </Form.Item>
                            </Col>
                            <Col span={14}>
                              <Form.Item label="浮窗位置">
                                <Radio.Group
                                  value={f.appearance.position ?? "right"}
                                  disabled={!editable}
                                  onChange={(e) => set({ appearance: { ...f.appearance, position: e.target.value } })}
                                >
                                  <Radio.Button value="right">右下角</Radio.Button>
                                  <Radio.Button value="left">左下角</Radio.Button>
                                </Radio.Group>
                              </Form.Item>
                            </Col>
                          </Row>
                          <Form.Item label="快捷问题" extra="最多 6 个，访客打开浮窗后可直接点击发送">
                            <Select
                              mode="tags"
                              maxCount={6}
                              disabled={!editable}
                              value={f.appearance.quickReplies ?? []}
                              onChange={(v) => set({ appearance: { ...f.appearance, quickReplies: v } })}
                              placeholder="输入问题后回车，例如：怎么退款？"
                            />
                          </Form.Item>
                        </Form>
                      </Col>
                      <Col xs={24} md={11}>
                        <div style={{ fontSize: 12, color: "#64748b", marginBottom: 8 }}>高保真浮窗预览</div>
                        <div
                          style={{
                            border: "1px solid #e2e8f0",
                            borderRadius: 16,
                            overflow: "hidden",
                            background: "#f7f8fa",
                            boxShadow: "0 12px 30px rgba(15,23,42,0.08)",
                          }}
                        >
                          <div
                            style={{
                              background: `linear-gradient(135deg, ${previewColor}, ${previewColor}dd)`,
                              color: "#fff",
                              padding: "12px 14px",
                              display: "flex",
                              alignItems: "center",
                              gap: 10,
                            }}
                          >
                            <Avatar
                              size={32}
                              src={f.appearance.avatar || undefined}
                              style={{ background: "rgba(255,255,255,0.22)", border: "1px solid rgba(255,255,255,0.35)" }}
                            >
                              {(f.appearance.title || f.name || "AI").slice(0, 1)}
                            </Avatar>
                            <div>
                              <div style={{ fontSize: 13.5, fontWeight: 600 }}>{f.appearance.title || f.name}</div>
                              <div style={{ fontSize: 11, opacity: 0.9, display: "flex", alignItems: "center", gap: 5 }}>
                                <span style={{ width: 6, height: 6, borderRadius: "50%", background: "#4ade80", display: "inline-block" }} />
                                在线 · 通常几秒内回复
                              </div>
                            </div>
                          </div>
                          <div style={{ padding: 14 }}>
                            <div
                              style={{
                                background: "#fff",
                                padding: "10px 12px",
                                borderRadius: "14px 14px 14px 4px",
                                fontSize: 12.5,
                                boxShadow: "0 2px 6px rgba(15,23,42,0.05)",
                              }}
                            >
                              <Markdown>{f.welcomeMessage || "你好，有什么可以帮你？"}</Markdown>
                            </div>
                            {!!(f.appearance.quickReplies ?? []).length && (
                              <Space wrap size={5} style={{ marginTop: 10 }}>
                                {(f.appearance.quickReplies ?? []).map((q: string) => (
                                  <span
                                    key={q}
                                    style={{
                                      fontSize: 11.5,
                                      padding: "3px 10px",
                                      borderRadius: 999,
                                      border: `1px solid ${previewColor}44`,
                                      background: "#fff",
                                      color: previewColor,
                                    }}
                                  >
                                    {q}
                                  </span>
                                ))}
                              </Space>
                            )}
                          </div>
                          <div style={{ padding: "8px 12px", background: "#fff", borderTop: "1px solid #e2e8f0", fontSize: 11.5, color: "#94a3b8" }}>
                            输入你的问题，Enter 发送
                          </div>
                        </div>
                      </Col>
                    </Row>
                  ),
                },
                {
                  key: "quality",
                  label: "版本与测试",
                  children: (
                    <AgentQualityPanel
                      agentId={agentId!}
                      editable={editable}
                      versions={versions}
                      onDraftRestored={() => agent.reload()}
                    />
                  ),
                },
              ]}
            />
          </Card>
        </Col>

        <Col xs={24} xl={10}>
          <Playground
            agentId={agentId!}
            disabled={!editable}
            dirty={dirty}
            welcome={f.welcomeMessage}
            quickReplies={f.appearance.quickReplies ?? []}
            avatar={f.appearance.avatar}
            name={f.appearance.title || f.name}
            isStacked={!screens.xl}
          />
        </Col>
      </Row>
    </PageContainer>
  );
}

type PgBlock =
  | { type: "text"; text: string }
  | { type: "tool"; id: string; name: string; done: boolean; isError?: boolean };

type PgMsg = { role: "user" | "assistant" | "system"; text?: string; blocks?: PgBlock[] };

function Playground({
  agentId,
  disabled,
  dirty,
  welcome,
  quickReplies,
  avatar,
  name,
  isStacked,
}: {
  agentId: string;
  disabled: boolean;
  dirty: boolean;
  welcome?: string;
  quickReplies: string[];
  avatar?: string | null;
  name?: string;
  isStacked?: boolean;
}) {
  const [msgs, setMsgs] = useState<PgMsg[]>([]);
  const [history, setHistory] = useState<any[]>([]);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = listRef.current;
    if (!el) return;
    requestAnimationFrame(() => el.scrollTo({ top: el.scrollHeight, behavior: "smooth" }));
  }, [msgs]);

  const send = async (override?: string) => {
    const t = (override ?? text).trim();
    if (!t || busy) return;
    if (!override) setText("");
    setBusy(true);
    setMsgs((m) => [...m, { role: "user", text: t }, { role: "assistant", blocks: [] }]);
    const updateLast = (fn: (last: PgMsg) => PgMsg) =>
      setMsgs((m) => {
        const copy = [...m];
        copy[copy.length - 1] = fn(copy[copy.length - 1]);
        return copy;
      });
    try {
      await streamSSE(`/agents/${agentId}/playground`, { text: t, history }, (event, data) => {
        if (event === "delta") {
          updateLast((l) => {
            const blocks = [...(l.blocks ?? [])];
            const tail = blocks[blocks.length - 1];
            if (tail && tail.type === "text") {
              blocks[blocks.length - 1] = { type: "text", text: tail.text + data.text };
            } else {
              blocks.push({ type: "text", text: data.text });
            }
            return { ...l, blocks };
          });
        } else if (event === "tool_start") {
          updateLast((l) => ({
            ...l,
            blocks: [...(l.blocks ?? []), { type: "tool", id: data.id, name: data.name, done: false }],
          }));
        } else if (event === "tool_end") {
          updateLast((l) => ({
            ...l,
            blocks: (l.blocks ?? []).map((b) =>
              b.type === "tool" && b.id === data.id ? { ...b, done: true, isError: data.isError } : b,
            ),
          }));
        } else if (event === "history") {
          setHistory(data);
        } else if (event === "handoff") {
          setMsgs((m) => [...m.slice(0, -1), { role: "system", text: `触发转人工：${data.reason}` }, m[m.length - 1]]);
        } else if (event === "error") {
          updateLast((l) => ({ ...l, role: "system", text: `出错：${data.message}` }));
        }
      });
    } catch (e: any) {
      updateLast((l) => ({ ...l, role: "system", text: `出错：${e.message}` }));
    }
    setBusy(false);
  };

  return (
    <Card
      title="调试预览"
      extra={
        <Button size="small" icon={<ReloadOutlined />} onClick={() => (setMsgs([]), setHistory([]))}>
          清空
        </Button>
      }
      style={isStacked ? undefined : { position: "sticky", top: 72 }}
      styles={{ body: { padding: 0, display: "flex", flexDirection: "column", height: isStacked ? 460 : "calc(100vh - 220px)", minHeight: isStacked ? 400 : 440 } }}
    >
      {dirty && (
        <Alert
          type="warning"
          banner
          message="当前左侧有未保存修改，点击「保存修改」后右侧调试将应用最新配置"
        />
      )}
      <div ref={listRef} className="ld-chat-scroll">
        {!msgs.length && (
          <div style={{ padding: "18px 8px" }}>
            <div style={{ textAlign: "center", marginBottom: 14, color: "#94a3b8", fontSize: 12.5 }}>
              预览客服开场或直接输入问题测试（调试不计入正式会话记录）
            </div>
            {welcome && (
              <div style={{ display: "flex", alignItems: "flex-start", gap: 8, marginBottom: 10 }}>
                <Avatar size={28} src={avatar || undefined} style={{ background: "#4F46E5", flexShrink: 0, fontSize: 12 }}>
                  {(name || "灵").slice(0, 1)}
                </Avatar>
                <div className="ld-bubble ld-bubble-bot">
                  <Markdown>{welcome}</Markdown>
                </div>
              </div>
            )}
            {!!quickReplies.length && (
              <Space wrap size={6} style={{ marginLeft: 36 }}>
                {quickReplies.map((q) => (
                  <Button key={q} size="small" shape="round" disabled={disabled} onClick={() => send(q)}>
                    {q}
                  </Button>
                ))}
              </Space>
            )}
          </div>
        )}
        {msgs.map((m, i) =>
          m.role === "system" ? (
            <div key={i} className="ld-chat-row" style={{ textAlign: "center" }}>
              <Tag color="warning">{m.text}</Tag>
            </div>
          ) : m.role === "user" ? (
            <div key={i} className="ld-chat-row" style={{ display: "flex", justifyContent: "flex-end" }}>
              <div className="ld-bubble ld-bubble-user" style={{ whiteSpace: "pre-wrap" }}>
                {m.text}
              </div>
            </div>
          ) : (
            (() => {
              const blocks = m.blocks ?? [];
              const isLast = busy && i === msgs.length - 1;
              return (
                <div key={i} className="ld-chat-row" style={{ display: "flex", alignItems: "flex-start", gap: 8 }}>
                  <Avatar size={28} src={avatar || undefined} style={{ background: "#4F46E5", flexShrink: 0, fontSize: 12, marginTop: 2 }}>
                    {(name || "灵").slice(0, 1)}
                  </Avatar>
                  <div className="ld-bubble ld-bubble-bot">
                    {blocks.map((b, bi) =>
                      b.type === "tool" ? (
                        <div key={b.id} className={`ld-tool-step ${b.done ? (b.isError ? "error" : "done") : "running"}`}>
                          {b.done ? b.isError ? <CloseCircleOutlined /> : <CheckCircleOutlined /> : <LoadingOutlined />}
                          <span>{b.name}</span>
                        </div>
                      ) : (
                        <div key={bi} style={{ marginTop: bi > 0 ? 6 : 0 }}>
                          <Markdown>{b.text}</Markdown>
                        </div>
                      ),
                    )}
                    {isLast && !blocks.length && (
                      <Space size={8} style={{ color: "#64748b", fontSize: 13 }}>
                        <span className="ld-typing-dots">
                          <i />
                          <i />
                          <i />
                        </span>
                        <span>正在思考…</span>
                      </Space>
                    )}
                  </div>
                </div>
              );
            })()
          ),
        )}
      </div>
      <div style={{ padding: 12, borderTop: "1px solid #f0f0f0", display: "flex", gap: 8, alignItems: "flex-end", background: "#fff" }}>
        <Input.TextArea
          autoSize={{ minRows: 1, maxRows: 4 }}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              send();
            }
          }}
          placeholder="输入测试问题（Enter 发送，Shift+Enter 换行）"
          disabled={disabled}
        />
        <Button type="primary" icon={<SendOutlined />} loading={busy} disabled={disabled || !text.trim()} onClick={() => send()} />
      </div>
    </Card>
  );
}
