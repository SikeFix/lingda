import { useEffect, useState } from "react";
import { Link } from "react-router";
import {
  BulbOutlined,
  FileTextOutlined,
  LockOutlined,
  RobotOutlined,
  SendOutlined,
} from "@ant-design/icons";
import {
  Alert,
  Badge,
  Button,
  Card,
  Checkbox,
  Col,
  Drawer,
  Empty,
  Input,
  InputNumber,
  List,
  Modal,
  Row,
  Segmented,
  Select,
  Space,
  Statistic,
  Switch,
  Tag,
  Typography,
} from "antd";
import { get, post, put } from "../api";
import { fmtNum, fmtTime, run, toast, useLoad } from "../ui";

const { Text, Paragraph } = Typography;

const REASON_LABEL: Record<string, { text: string; color: string }> = {
  kb_miss: { text: "知识库未命中", color: "orange" },
  uncertain: { text: "AI 不确定", color: "gold" },
  handoff: { text: "转人工", color: "red" },
};

type Cluster = {
  key: string;
  question: string;
  count: number;
  reasons: Record<string, number>;
  ids: string[];
  samples: { id: string; question: string; reply: string; reason: string; conversation_id: string | null; agent_name?: string; created_at: string }[];
  lastAt: string;
};

export function ProjectInsights({ teamId, projectId, editable, settings, onSettingsChanged }: {
  teamId: string;
  projectId: string;
  editable: boolean;
  settings: any;
  onSettingsChanged: () => void;
}) {
  return (
    <Row gutter={[16, 16]}>
      <Col xs={24} xl={12}>
        <KnowledgeGapsCard teamId={teamId} projectId={projectId} editable={editable} />
      </Col>
      <Col xs={24} xl={12}>
        <Space direction="vertical" size={16} style={{ width: "100%" }}>
          <ReportCard projectId={projectId} editable={editable} />
          <PrivacyCard projectId={projectId} editable={editable} settings={settings} onChanged={onSettingsChanged} />
        </Space>
      </Col>
    </Row>
  );
}

/* ---------------- 知识盲区 ---------------- */

function KnowledgeGapsCard({ teamId, projectId, editable }: { teamId: string; projectId: string; editable: boolean }) {
  const [status, setStatus] = useState<"pending" | "resolved" | "dismissed">("pending");
  const [days, setDays] = useState(30);
  const [open, setOpen] = useState(false);
  const data = useLoad<{ counts: any; clusters: Cluster[] }>(
    () => get(`/projects/${projectId}/knowledge-gaps?status=${status}&days=${days}`),
    [projectId, status, days],
  );
  const kbs = useLoad(() => get<any[]>(`/projects/${projectId}/knowledge-bases`), [projectId]);
  const agents = useLoad(() => get<any[]>(`/projects/${projectId}/agents`), [projectId]);
  const [faq, setFaq] = useState<{ ids: string[]; question: string; answer: string; kbId?: string } | null>(null);
  const [drafting, setDrafting] = useState(false);
  const [toTest, setToTest] = useState<{ question: string; agentId?: string; expected: string } | null>(null);

  const clusters = data.data?.clusters ?? [];
  const pending = data.data?.counts?.pending ?? 0;

  const openFaq = async (c: Cluster) => {
    setFaq({ ids: c.ids, question: c.question, answer: "" });
  };

  const aiDraft = async () => {
    if (!faq) return;
    setDrafting(true);
    const r = await run(() => post<{ question: string; answer: string }>(`/projects/${projectId}/knowledge-gaps/draft`, { ids: faq.ids.slice(0, 50) }));
    setDrafting(false);
    if (r) setFaq({ ...faq, question: r.question || faq.question, answer: r.answer });
  };

  const saveFaq = async () => {
    if (!faq?.question.trim() || !faq.answer.trim()) return toast.err("请填写标准问题与答案");
    if (/【待补充/.test(faq.answer)) return toast.err("答案里还有【待补充】标记，请补全后再保存");
    const ok = await run(
      () =>
        post(`/projects/${projectId}/knowledge-gaps/resolve`, {
          ids: faq.ids,
          action: "faq",
          question: faq.question.trim(),
          answer: faq.answer.trim(),
          knowledgeBaseId: faq.kbId,
        }),
      "已写入知识库，正在索引",
    );
    if (ok) {
      setFaq(null);
      data.reload();
    }
  };

  const dismiss = (c: Cluster) =>
    run(() => post(`/projects/${projectId}/knowledge-gaps/resolve`, { ids: c.ids, action: "dismiss" }), "已忽略").then(data.reload);

  const renderCluster = (c: Cluster, compact = false) => (
    <List.Item
      key={c.key}
      actions={
        editable && status === "pending"
          ? [
              <Button key="faq" type="link" size="small" onClick={() => openFaq(c)}>
                补充答案
              </Button>,
              ...(compact
                ? []
                : [
                    <Button key="test" type="link" size="small" onClick={() => setToTest({ question: c.question, expected: "", agentId: agents.data?.[0]?.id })}>
                      加入测试集
                    </Button>,
                    <Button key="dis" type="link" size="small" danger onClick={() => dismiss(c)}>
                      忽略
                    </Button>,
                  ]),
            ]
          : []
      }
    >
      <List.Item.Meta
        title={
          <Space wrap size={6}>
            <Badge count={c.count} color={c.count >= 5 ? "#dc2626" : "#f59e0b"} overflowCount={999} />
            <Text>{c.question}</Text>
          </Space>
        }
        description={
          <Space wrap size={4}>
            {Object.entries(c.reasons)
              .filter(([, n]) => n > 0)
              .map(([r, n]) => (
                <Tag key={r} color={REASON_LABEL[r]?.color} style={{ marginInlineEnd: 0 }}>
                  {REASON_LABEL[r]?.text ?? r} {n}
                </Tag>
              ))}
            <Text type="secondary" style={{ fontSize: 12 }}>
              最近 {fmtTime(c.lastAt)}
            </Text>
          </Space>
        }
      />
      {!compact && (
        <div style={{ width: "100%", marginTop: 8 }}>
          {c.samples.slice(0, 3).map((s) => (
            <div key={s.id} style={{ fontSize: 12, color: "#64748b", borderLeft: "2px solid #e2e8f0", paddingLeft: 8, marginBottom: 6 }}>
              <div>
                问：{s.question}
                {s.conversation_id && (
                  <Link to={`/t/${teamId}/desk?conv=${s.conversation_id}&view=inbox`} style={{ marginLeft: 6 }}>
                    查看会话
                  </Link>
                )}
              </div>
              <div style={{ color: "#94a3b8" }}>AI：{s.reply.slice(0, 120) || "（无回答）"}</div>
            </div>
          ))}
        </div>
      )}
    </List.Item>
  );

  return (
    <Card
      title={
        <Space>
          <BulbOutlined style={{ color: "#f59e0b" }} />
          <span>知识盲区</span>
          {pending > 0 && status === "pending" && <Tag color="orange">{pending} 条待补充</Tag>}
        </Space>
      }
      extra={
        <Button type="link" size="small" onClick={() => setOpen(true)}>
          全部治理
        </Button>
      }
    >
      <Paragraph type="secondary" style={{ fontSize: 12 }}>
        自动收集知识库没搜到、AI 回答不确定、以及转了人工的访客问题，相似问题已合并，按出现次数排序。补一条 FAQ，同类问题下次就能答上来。
      </Paragraph>
      {status === "pending" && clusters.length === 0 ? (
        <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="近 30 天没有发现知识盲区" />
      ) : (
        <List size="small" dataSource={clusters.slice(0, 5)} renderItem={(c) => renderCluster(c, true)} />
      )}

      <Drawer
        open={open}
        onClose={() => setOpen(false)}
        width={Math.min(760, typeof window !== "undefined" ? window.innerWidth : 760)}
        title="知识盲区治理"
        extra={
          <Space>
            <Select
              size="small"
              value={days}
              onChange={setDays}
              options={[
                { value: 7, label: "近 7 天" },
                { value: 30, label: "近 30 天" },
                { value: 90, label: "近 90 天" },
              ]}
            />
            <Segmented
              size="small"
              value={status}
              onChange={(v) => setStatus(v as any)}
              options={[
                { value: "pending", label: `待补充 (${data.data?.counts?.pending ?? 0})` },
                { value: "resolved", label: `已沉淀 (${data.data?.counts?.resolved ?? 0})` },
                { value: "dismissed", label: `已忽略 (${data.data?.counts?.dismissed ?? 0})` },
              ]}
            />
          </Space>
        }
      >
        {clusters.length === 0 ? <Empty description="暂无数据" /> : <List dataSource={clusters} renderItem={(c) => renderCluster(c)} />}
      </Drawer>

      <Modal
        open={!!faq}
        title={`补充标准答案（合并 ${faq?.ids.length ?? 0} 条相似提问）`}
        onCancel={() => setFaq(null)}
        onOk={saveFaq}
        okText="写入知识库"
        width={640}
      >
        <Space direction="vertical" style={{ width: "100%" }}>
          <Text>标准问题</Text>
          <Input value={faq?.question} onChange={(e) => setFaq(faq && { ...faq, question: e.target.value })} />
          <Space style={{ justifyContent: "space-between", width: "100%" }}>
            <Text>标准答案</Text>
            <Button size="small" icon={<RobotOutlined />} loading={drafting} onClick={aiDraft}>
              AI 起草
            </Button>
          </Space>
          <Input.TextArea
            rows={8}
            value={faq?.answer}
            placeholder="写下准确的答案。AI 起草时，不确定的地方会标成【待补充：xxx】，请补全后再保存。"
            onChange={(e) => setFaq(faq && { ...faq, answer: e.target.value })}
          />
          <Text>写入知识库</Text>
          <Select
            style={{ width: "100%" }}
            allowClear
            placeholder="默认写入项目第一个知识库"
            value={faq?.kbId}
            onChange={(v) => setFaq(faq && { ...faq, kbId: v })}
            options={(kbs.data ?? []).map((k: any) => ({ value: k.id, label: k.name }))}
          />
        </Space>
      </Modal>

      <Modal
        open={!!toTest}
        title="加入回归测试集"
        onCancel={() => setToTest(null)}
        onOk={() =>
          run(
            () => post(`/projects/${projectId}/knowledge-gaps/to-tests`, { agentId: toTest?.agentId, question: toTest?.question, expected: toTest?.expected }),
            "已加入测试集",
          ).then((ok) => ok && setToTest(null))
        }
      >
        <Space direction="vertical" style={{ width: "100%" }}>
          <Text>客服</Text>
          <Select
            style={{ width: "100%" }}
            value={toTest?.agentId}
            onChange={(v) => setToTest(toTest && { ...toTest, agentId: v })}
            options={(agents.data ?? []).map((a: any) => ({ value: a.id, label: a.name }))}
          />
          <Text>问题</Text>
          <Input value={toTest?.question} onChange={(e) => setToTest(toTest && { ...toTest, question: e.target.value })} />
          <Text>期望回答要点</Text>
          <Input.TextArea rows={3} value={toTest?.expected} onChange={(e) => setToTest(toTest && { ...toTest, expected: e.target.value })} />
        </Space>
      </Modal>
    </Card>
  );
}

/* ---------------- 运营报告 ---------------- */

function ReportCard({ projectId, editable }: { projectId: string; editable: boolean }) {
  const [days, setDays] = useState<1 | 7>(7);
  const data = useLoad<{ report: any; lines: string[]; settings: any }>(() => get(`/projects/${projectId}/report?days=${days}`), [projectId, days]);
  const [cfgOpen, setCfgOpen] = useState(false);
  const [cfg, setCfg] = useState({ daily: false, weekly: false, hour: 9, webhookUrl: "" });
  const [sending, setSending] = useState(false);
  const r = data.data?.report;

  useEffect(() => {
    const s = data.data?.settings ?? {};
    setCfg({ daily: Boolean(s.daily), weekly: Boolean(s.weekly), hour: Number.isInteger(s.hour) ? s.hour : 9, webhookUrl: s.webhookUrl ?? "" });
  }, [data.data?.settings]);

  const enabled = cfg.daily || cfg.weekly;

  return (
    <Card
      title={
        <Space>
          <FileTextOutlined style={{ color: "#4F46E5" }} />
          <span>运营报告</span>
          {enabled && <Tag color="blue">{[cfg.daily && "日报", cfg.weekly && "周报"].filter(Boolean).join(" + ")} · 每天 {cfg.hour}:00</Tag>}
        </Space>
      }
      extra={
        <Space>
          <Segmented size="small" value={days} onChange={(v) => setDays(v as 1 | 7)} options={[{ value: 1, label: "近 24 小时" }, { value: 7, label: "近 7 天" }]} />
          {editable && (
            <Button size="small" onClick={() => setCfgOpen(true)}>
              定时推送
            </Button>
          )}
        </Space>
      }
    >
      {!r ? null : (
        <>
          <Row gutter={[12, 12]}>
            <Col span={8}>
              <Statistic title="会话" value={r.conversations} valueStyle={{ fontSize: 20 }} />
            </Col>
            <Col span={8}>
              <Statistic title="AI 独立解决率" value={r.aiResolutionRate ?? "-"} suffix={r.aiResolutionRate != null ? "%" : ""} valueStyle={{ fontSize: 20 }} />
            </Col>
            <Col span={8}>
              <Statistic title="满意度" value={r.csatAvg ?? "-"} suffix={r.csatCount ? `/5（${r.csatCount}）` : ""} valueStyle={{ fontSize: 20 }} />
            </Col>
            <Col span={8}>
              <Statistic title="转人工" value={r.handoffs} valueStyle={{ fontSize: 20 }} />
            </Col>
            <Col span={8}>
              <Statistic title="强烈不满" value={r.angryConversations} valueStyle={{ fontSize: 20, color: r.angryConversations ? "#dc2626" : undefined }} />
            </Col>
            <Col span={8}>
              <Statistic title="Token" value={fmtNum(r.tokens)} valueStyle={{ fontSize: 20 }} />
            </Col>
          </Row>
          {r.topGaps?.length > 0 && (
            <div style={{ marginTop: 12, fontSize: 12, color: "#64748b" }}>
              高频未覆盖问题：
              {r.topGaps.slice(0, 3).map((g: any) => (
                <Tag key={g.question} style={{ marginTop: 4 }}>
                  {g.question.slice(0, 24)}（{g.count}）
                </Tag>
              ))}
            </div>
          )}
        </>
      )}

      <Modal
        open={cfgOpen}
        title="定时推送运营报告"
        onCancel={() => setCfgOpen(false)}
        onOk={() =>
          run(() => put(`/projects/${projectId}/settings/reports`, cfg), "已保存").then((ok) => {
            if (ok) {
              setCfgOpen(false);
              data.reload();
            }
          })
        }
      >
        <Space direction="vertical" style={{ width: "100%" }} size={12}>
          <Space>
            <Checkbox checked={cfg.daily} onChange={(e) => setCfg({ ...cfg, daily: e.target.checked })}>
              每日日报（前 24 小时）
            </Checkbox>
            <Checkbox checked={cfg.weekly} onChange={(e) => setCfg({ ...cfg, weekly: e.target.checked })}>
              每周一周报（前 7 天）
            </Checkbox>
          </Space>
          <Space>
            <Text>推送时间（北京时间）</Text>
            <InputNumber min={0} max={23} value={cfg.hour} onChange={(v) => setCfg({ ...cfg, hour: Number(v ?? 9) })} addonAfter=":00" />
          </Space>
          <div>
            <Text>推送 Webhook</Text>
            <Input
              style={{ marginTop: 6 }}
              placeholder="留空则使用项目的告警 Webhook；支持飞书、钉钉、企业微信群机器人"
              value={cfg.webhookUrl}
              onChange={(e) => setCfg({ ...cfg, webhookUrl: e.target.value })}
            />
          </div>
          <Button
            icon={<SendOutlined />}
            loading={sending}
            onClick={async () => {
              setSending(true);
              await run(() => post(`/projects/${projectId}/report/send`, { days, webhookUrl: cfg.webhookUrl || undefined }), "已发送一份报告");
              setSending(false);
            }}
          >
            立即发送一份{days === 1 ? "日报" : "周报"}试试
          </Button>
        </Space>
      </Modal>
    </Card>
  );
}

/* ---------------- 隐私脱敏 ---------------- */

function PrivacyCard({ projectId, editable, settings, onChanged }: { projectId: string; editable: boolean; settings: any; onChanged: () => void }) {
  const on = Boolean(settings?.privacy?.maskPII);
  const [busy, setBusy] = useState(false);
  return (
    <Card
      size="small"
      title={
        <Space>
          <LockOutlined style={{ color: "#16a34a" }} />
          <span>隐私脱敏</span>
        </Space>
      }
      extra={
        <Switch
          checked={on}
          loading={busy}
          disabled={!editable}
          onChange={async (v) => {
            setBusy(true);
            await run(() => put(`/projects/${projectId}/settings/privacy`, { maskPII: v }), v ? "已开启隐私脱敏" : "已关闭隐私脱敏");
            setBusy(false);
            onChanged();
          }}
        />
      }
    >
      <Text type="secondary" style={{ fontSize: 12 }}>
        开启后，访客消息里的手机号、身份证号、银行卡号在发给大模型前替换成占位符，工具调用时自动还原（查订单等功能不受影响）；工具调用日志与知识盲区记录统一打码。坐席工作台仍可看到完整原文。
      </Text>
      {on && <Alert style={{ marginTop: 8 }} type="success" showIcon message="已开启：大模型服务商看不到访客的敏感号码" />}
    </Card>
  );
}
