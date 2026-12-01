import { useEffect, useMemo, useRef, useState } from "react";
import {
  CheckCircleFilled,
  CloseCircleFilled,
  DeleteOutlined,
  EditOutlined,
  HistoryOutlined,
  PlayCircleOutlined,
  PlusOutlined,
  RocketOutlined,
  RollbackOutlined,
  StopOutlined,
} from "@ant-design/icons";
import {
  Alert,
  Badge,
  Button,
  Card,
  Col,
  Descriptions,
  Empty,
  Input,
  List,
  Modal,
  Popconfirm,
  Progress,
  Row,
  Select,
  Space,
  Table,
  Tag,
  Tooltip,
  Typography,
} from "antd";
import { del, get, post, put, streamSSE } from "../api";
import { fmtTime, run, toast, useLoad } from "../ui";

const { Text, Paragraph } = Typography;

type VersionsResp = {
  publishedVersionId: string | null;
  hasUnpublishedChanges: boolean;
  draft: any;
  versions: { id: string; version: number; note: string; created_at: string; created_by_name?: string; is_published: boolean; snapshot: any }[];
};

export function useAgentVersions(agentId: string) {
  return useLoad<VersionsResp>(() => get(`/agents/${agentId}/versions`), [agentId]);
}

/** 顶栏：线上版本标记 + 发布按钮 */
export function AgentPublishBar({
  agentId,
  editable,
  dirty,
  save,
  versions,
}: {
  agentId: string;
  editable: boolean;
  dirty: boolean;
  save: () => Promise<void>;
  versions: ReturnType<typeof useAgentVersions>;
}) {
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const d = versions.data;
  const live = d?.versions.find((v) => v.is_published);
  const pending = dirty || Boolean(d?.hasUnpublishedChanges);

  const publish = async () => {
    setBusy(true);
    try {
      if (dirty) await save();
      const ok = await run(() => post(`/agents/${agentId}/publish`, { note }), "已发布，线上会话将使用新版本");
      if (ok) {
        setOpen(false);
        setNote("");
        versions.reload();
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <Tooltip title={live ? `线上运行 v${live.version}（${fmtTime(live.created_at)} 发布）` : "尚未发布版本：线上会话直接使用当前保存的配置"}>
        <Tag color={live ? "green" : "default"} style={{ marginInlineEnd: 0, height: 32, lineHeight: "30px", paddingInline: 10 }}>
          {live ? `线上 v${live.version}` : "未发布版本"}
        </Tag>
      </Tooltip>
      {editable && (
        <Badge dot={pending && Boolean(live)}>
          <Button type={pending ? "primary" : "default"} icon={<RocketOutlined />} onClick={() => setOpen(true)}>
            发布上线
          </Button>
        </Badge>
      )}
      <Modal
        open={open}
        title="发布新版本"
        okText={dirty ? "保存并发布" : "发布"}
        confirmLoading={busy}
        onOk={publish}
        onCancel={() => setOpen(false)}
      >
        <Paragraph type="secondary" style={{ marginBottom: 12 }}>
          发布后，网页浮窗、公众号、企业微信、邮件等真实会话会切换到这个版本；调试窗口始终使用草稿。发布前建议先在「版本与测试」里跑一遍回归测试。
        </Paragraph>
        <Input.TextArea
          rows={3}
          maxLength={200}
          showCount
          placeholder="版本说明（选填），例如：补充退款政策、调整语气"
          value={note}
          onChange={(e) => setNote(e.target.value)}
        />
      </Modal>
    </>
  );
}

const FIELD_LABELS: Record<string, string> = {
  system_prompt: "系统提示词",
  model_id: "模型",
  temperature: "温度",
  max_tool_calls: "工具调用上限",
  welcome_message: "欢迎语",
  builtin_tools: "内置工具",
  appearance: "外观",
  bindings: "绑定的知识库 / 工具 / Skills",
};

function changedFields(a: any, b: any): string[] {
  if (!a || !b) return [];
  return Object.keys(FIELD_LABELS).filter((k) => JSON.stringify(a[k] ?? null) !== JSON.stringify(b[k] ?? null));
}

function VersionDiffModal({ open, onClose, left, right, leftLabel, rightLabel }: any) {
  const fields = changedFields(left, right);
  return (
    <Modal open={open} onCancel={onClose} footer={null} width={960} title={`对比：${leftLabel} → ${rightLabel}`}>
      {fields.length === 0 ? (
        <Empty description="两个版本配置一致" />
      ) : (
        <Space direction="vertical" style={{ width: "100%" }} size={12}>
          <div>
            变更项：
            {fields.map((f) => (
              <Tag key={f} color="orange">
                {FIELD_LABELS[f]}
              </Tag>
            ))}
          </div>
          {fields.includes("system_prompt") && (
            <Row gutter={12}>
              {[
                [leftLabel, left?.system_prompt],
                [rightLabel, right?.system_prompt],
              ].map(([label, text]) => (
                <Col span={12} key={label as string}>
                  <Text strong>{label as string}</Text>
                  <pre
                    style={{
                      marginTop: 6,
                      maxHeight: 360,
                      overflow: "auto",
                      background: "#f8fafc",
                      padding: 10,
                      borderRadius: 8,
                      fontSize: 12,
                      whiteSpace: "pre-wrap",
                    }}
                  >
                    {(text as string) || "（空）"}
                  </pre>
                </Col>
              ))}
            </Row>
          )}
          <Descriptions size="small" bordered column={1}>
            {fields
              .filter((f) => f !== "system_prompt")
              .map((f) => (
                <Descriptions.Item key={f} label={FIELD_LABELS[f]}>
                  <Text type="secondary" style={{ fontSize: 12 }}>
                    {JSON.stringify(left?.[f] ?? null).slice(0, 300)}
                  </Text>
                  <div style={{ fontSize: 12 }}>→ {JSON.stringify(right?.[f] ?? null).slice(0, 300)}</div>
                </Descriptions.Item>
              ))}
          </Descriptions>
        </Space>
      )}
    </Modal>
  );
}

/** 「版本与测试」标签页 */
export function AgentQualityPanel({
  agentId,
  editable,
  versions,
  onDraftRestored,
}: {
  agentId: string;
  editable: boolean;
  versions: ReturnType<typeof useAgentVersions>;
  onDraftRestored: () => void;
}) {
  return (
    <Space direction="vertical" size={16} style={{ width: "100%" }}>
      <VersionList agentId={agentId} editable={editable} versions={versions} onDraftRestored={onDraftRestored} />
      <TestSuite agentId={agentId} editable={editable} versions={versions.data?.versions ?? []} />
    </Space>
  );
}

function VersionList({ agentId, editable, versions, onDraftRestored }: any) {
  const d: VersionsResp | undefined = versions.data;
  const [diff, setDiff] = useState<any>(null);
  const live = d?.versions.find((v) => v.is_published);

  return (
    <Card size="small" title={<Space><HistoryOutlined />发布记录</Space>}>
      {d?.hasUnpublishedChanges && live && (
        <Alert
          style={{ marginBottom: 12 }}
          type="info"
          showIcon
          message="草稿有尚未发布的修改"
          description={
            <Space wrap>
              <span>线上仍在运行 v{live.version}，调试窗口使用的是草稿。</span>
              <Button size="small" onClick={() => setDiff({ left: live.snapshot, right: d.draft, leftLabel: `线上 v${live.version}`, rightLabel: "当前草稿" })}>
                查看改动
              </Button>
            </Space>
          }
        />
      )}
      {!d?.versions.length ? (
        <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="还没有发布过版本。点击右上角「发布上线」创建第一个版本，之后就可以随时回滚。" />
      ) : (
        <List
          size="small"
          dataSource={d.versions}
          renderItem={(v: any, idx: number) => {
            const prev = d.versions[idx + 1];
            return (
              <List.Item
                actions={[
                  prev && (
                    <Button
                      key="diff"
                      type="link"
                      size="small"
                      onClick={() => setDiff({ left: prev.snapshot, right: v.snapshot, leftLabel: `v${prev.version}`, rightLabel: `v${v.version}` })}
                    >
                      对比上一版
                    </Button>
                  ),
                  editable && !v.is_published && (
                    <Popconfirm
                      key="rb"
                      title={`把线上切回 v${v.version}？`}
                      description="真实会话会立即使用这个版本，草稿不受影响。"
                      onConfirm={() => run(() => post(`/agents/${agentId}/versions/${v.id}/rollback`), `已回滚到 v${v.version}`).then(versions.reload)}
                    >
                      <Button type="link" size="small" danger icon={<RollbackOutlined />}>
                        回滚为线上
                      </Button>
                    </Popconfirm>
                  ),
                  editable && (
                    <Popconfirm
                      key="rs"
                      title={`用 v${v.version} 覆盖当前草稿？`}
                      description="未发布的草稿修改会丢失，线上不受影响。"
                      onConfirm={() =>
                        run(() => post(`/agents/${agentId}/versions/${v.id}/restore`), "已恢复到草稿").then(() => {
                          versions.reload();
                          onDraftRestored();
                        })
                      }
                    >
                      <Button type="link" size="small">
                        恢复到草稿
                      </Button>
                    </Popconfirm>
                  ),
                ].filter(Boolean)}
              >
                <List.Item.Meta
                  title={
                    <Space>
                      <Text strong>v{v.version}</Text>
                      {v.is_published && <Tag color="green">线上</Tag>}
                      <Text type="secondary" style={{ fontSize: 12 }}>
                        {fmtTime(v.created_at)} · {v.created_by_name || "-"}
                      </Text>
                    </Space>
                  }
                  description={v.note || <Text type="secondary">无版本说明</Text>}
                />
              </List.Item>
            );
          }}
        />
      )}
      <VersionDiffModal open={!!diff} onClose={() => setDiff(null)} {...(diff ?? {})} />
    </Card>
  );
}

function TestSuite({ agentId, editable, versions }: { agentId: string; editable: boolean; versions: any[] }) {
  const data = useLoad<{ cases: any[]; runs: any[] }>(() => get(`/agents/${agentId}/test-cases`), [agentId]);
  const [bulkOpen, setBulkOpen] = useState(false);
  const [bulkText, setBulkText] = useState("");
  const [editing, setEditing] = useState<any>(null);
  const [target, setTarget] = useState("draft");
  const [running, setRunning] = useState(false);
  const [live, setLive] = useState<any[]>([]);
  const [viewRun, setViewRun] = useState<any>(null);
  const abortRef = useRef<AbortController | null>(null);
  const cases = data.data?.cases ?? [];
  const runs = data.data?.runs ?? [];

  useEffect(() => () => abortRef.current?.abort(), []);

  const targetOptions = useMemo(
    () => [
      { value: "draft", label: "当前草稿" },
      ...versions.map((v) => ({ value: v.id, label: `v${v.version}${v.is_published ? "（线上）" : ""}` })),
    ],
    [versions],
  );
  const targetLabel = (t: string) => (t === "draft" ? "草稿" : `v${versions.find((v) => v.id === t)?.version ?? "?"}`);

  const addBulk = async () => {
    const items = bulkText
      .split("\n")
      .map((l) => l.trim())
      .filter(Boolean)
      .map((l) => {
        const [q, ...rest] = l.split(/\s*[|｜]\s*/);
        return { question: q.trim(), expected: rest.join(" | ").trim() };
      })
      .filter((x) => x.question);
    if (!items.length) return toast.err("请至少输入一行问题");
    const ok = await run(() => post(`/agents/${agentId}/test-cases`, { cases: items.slice(0, 50) }), `已添加 ${Math.min(50, items.length)} 条用例`);
    if (ok) {
      setBulkOpen(false);
      setBulkText("");
      data.reload();
    }
  };

  const startRun = async () => {
    setRunning(true);
    setLive([]);
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    try {
      await streamSSE(
        `/agents/${agentId}/test-runs`,
        { target },
        (ev, payload) => {
          if (ev === "case") setLive((l) => [...l, payload]);
          if (ev === "done") {
            toast.ok(`测试完成：通过 ${payload.passed}/${payload.total}`);
            data.reload();
          }
          if (ev === "error") toast.err(payload?.message ?? "运行失败");
        },
        ctrl.signal,
      );
    } catch (e: any) {
      if (e?.name !== "AbortError") toast.err(e?.message ?? "运行失败");
    } finally {
      setRunning(false);
      abortRef.current = null;
    }
  };

  const passedLive = live.filter((x) => x.pass).length;
  const resultColumns = [
    {
      title: "结果",
      dataIndex: "pass",
      width: 70,
      render: (v: boolean) => (v ? <CheckCircleFilled style={{ color: "#16a34a" }} /> : <CloseCircleFilled style={{ color: "#dc2626" }} />),
    },
    { title: "问题", dataIndex: "question", width: 200 },
    {
      title: "实际回答",
      dataIndex: "answer",
      render: (v: string) => (
        <Paragraph ellipsis={{ rows: 3, expandable: true, symbol: "展开" }} style={{ marginBottom: 0, fontSize: 12 }}>
          {v || "（空）"}
        </Paragraph>
      ),
    },
    { title: "评审理由", dataIndex: "reason", width: 220, render: (v: string) => <Text type="secondary" style={{ fontSize: 12 }}>{v}</Text> },
  ];

  return (
    <Card
      size="small"
      title={<Space><PlayCircleOutlined />回归测试集</Space>}
      extra={
        editable && (
          <Space wrap>
            <Button size="small" icon={<PlusOutlined />} onClick={() => setBulkOpen(true)}>
              添加用例
            </Button>
            <Select size="small" style={{ width: 130 }} value={target} options={targetOptions} onChange={setTarget} disabled={running} />
            {running ? (
              <Button size="small" danger icon={<StopOutlined />} onClick={() => abortRef.current?.abort()}>
                停止
              </Button>
            ) : (
              <Button size="small" type="primary" icon={<PlayCircleOutlined />} disabled={!cases.length} onClick={startRun}>
                运行测试
              </Button>
            )}
          </Space>
        )
      }
    >
      <Paragraph type="secondary" style={{ fontSize: 12 }}>
        把常见问题和「期望回答要点」存成用例，改完提示词或知识库后一键批量跑，由 AI 评审判断回答是否仍然正确。每次最多运行 30 条，会消耗少量 Token。
      </Paragraph>

      {(running || live.length > 0) && (
        <div style={{ marginBottom: 16 }}>
          <Progress
            percent={cases.length ? Math.round((live.length / Math.min(30, cases.length)) * 100) : 0}
            status={running ? "active" : passedLive === live.length ? "success" : "exception"}
            format={() => `${passedLive}/${live.length} 通过`}
          />
          <Table rowKey={(r: any) => r.caseId} size="small" pagination={false} dataSource={live} columns={resultColumns} scroll={{ x: 640 }} />
        </div>
      )}

      <Table
        rowKey="id"
        size="small"
        dataSource={cases}
        pagination={{ pageSize: 8, hideOnSinglePage: true }}
        locale={{ emptyText: "还没有测试用例，点击「添加用例」，每行一个问题，可用 | 分隔期望要点" }}
        scroll={{ x: 560 }}
        columns={[
          { title: "问题", dataIndex: "question" },
          { title: "期望要点", dataIndex: "expected", render: (v: string) => v || <Text type="secondary">未填写（只检查切题与不编造）</Text> },
          ...(editable
            ? [
                {
                  title: "",
                  width: 80,
                  render: (_: any, r: any) => (
                    <Space size={0}>
                      <Button type="text" size="small" icon={<EditOutlined />} onClick={() => setEditing({ ...r })} />
                      <Popconfirm title="删除该用例？" onConfirm={() => run(() => del(`/test-cases/${r.id}`)).then(data.reload)}>
                        <Button type="text" size="small" danger icon={<DeleteOutlined />} />
                      </Popconfirm>
                    </Space>
                  ),
                },
              ]
            : []),
        ]}
      />

      {runs.length > 0 && (
        <>
          <Text strong style={{ display: "block", margin: "16px 0 8px" }}>
            最近运行
          </Text>
          <List
            size="small"
            dataSource={runs}
            renderItem={(r: any) => {
              const pct = r.total ? Math.round((r.passed / r.total) * 100) : 0;
              return (
                <List.Item actions={[<Button key="v" type="link" size="small" onClick={() => setViewRun(r)}>查看明细</Button>]}>
                  <Space wrap>
                    <Tag color={pct === 100 ? "green" : pct >= 80 ? "gold" : "red"}>
                      {r.passed}/{r.total} 通过
                    </Tag>
                    <Text>{targetLabel(r.target)}</Text>
                    <Text type="secondary" style={{ fontSize: 12 }}>
                      {fmtTime(r.created_at)} · {r.created_by_name || "-"}
                    </Text>
                  </Space>
                </List.Item>
              );
            }}
          />
        </>
      )}

      <Modal open={bulkOpen} title="批量添加测试用例" onOk={addBulk} onCancel={() => setBulkOpen(false)} okText="添加" width={640}>
        <Paragraph type="secondary" style={{ fontSize: 12 }}>
          每行一条：<Text code>问题 | 期望回答要点</Text>，要点可以不写。例如：
          <br />
          <Text code>怎么申请退款 | 7 天内可在订单页申请；需提供订单号</Text>
        </Paragraph>
        <Input.TextArea rows={10} value={bulkText} onChange={(e) => setBulkText(e.target.value)} />
      </Modal>

      <Modal
        open={!!editing}
        title="编辑用例"
        onCancel={() => setEditing(null)}
        onOk={() =>
          run(() => put(`/test-cases/${editing.id}`, { question: editing.question, expected: editing.expected }), "已保存").then((ok) => {
            if (ok) {
              setEditing(null);
              data.reload();
            }
          })
        }
      >
        <Space direction="vertical" style={{ width: "100%" }}>
          <Text>问题</Text>
          <Input.TextArea rows={2} value={editing?.question} onChange={(e) => setEditing({ ...editing, question: e.target.value })} />
          <Text>期望回答要点</Text>
          <Input.TextArea rows={4} value={editing?.expected} onChange={(e) => setEditing({ ...editing, expected: e.target.value })} />
        </Space>
      </Modal>

      <Modal open={!!viewRun} onCancel={() => setViewRun(null)} footer={null} width={960} title={viewRun ? `运行明细 · ${targetLabel(viewRun.target)} · ${fmtTime(viewRun.created_at)}` : ""}>
        <Table rowKey={(r: any) => r.caseId} size="small" pagination={{ pageSize: 10 }} dataSource={viewRun?.results ?? []} columns={resultColumns} scroll={{ x: 640 }} />
      </Modal>
    </Card>
  );
}
