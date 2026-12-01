import { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { PageContainer, ModalForm, ProFormText } from "@ant-design/pro-components";
import { BookOutlined, EyeOutlined, InboxOutlined, PlusOutlined, ReloadOutlined, UploadOutlined } from "@ant-design/icons";
import { Alert, Button, Card, Col, Drawer, Empty, Form, Input, List, Modal, Row, Segmented, Select, Space, Statistic, Table, Tabs, Tag, Typography, Upload } from "antd";
import { can } from "@lingda/shared";
import { del, get, post, put } from "../api";
import { useTeamRole } from "./team";
import { MarkdownEditor } from "../markdown";
import { Loading, confirmDanger, fmtTime, run, toast, useLoad } from "../ui";

const { Paragraph, Text } = Typography;

export function KnowledgePage() {
  const { teamId, projectId } = useParams();
  const role = useTeamRole();
  const nav = useNavigate();
  const list = useLoad(() => get<any[]>(`/projects/${projectId}/knowledge-bases`), [projectId]);
  const [open, setOpen] = useState(false);

  return (
    <PageContainer
      title="知识库"
      content="导入产品文档、FAQ 或网站内容，客服通过「知识库检索」工具引用它们回答问题。"
      extra={
        can(role, "config.edit") && (
          <Button type="primary" icon={<PlusOutlined />} onClick={() => setOpen(true)}>
            新建知识库
          </Button>
        )
      }
    >
      {list.loading ? (
        <Loading />
      ) : !list.data?.length ? (
        <Card>
          <Empty description="还没有知识库" />
        </Card>
      ) : (
        <Row gutter={[16, 16]}>
          {list.data.map((k) => (
            <Col xs={24} sm={12} lg={8} key={k.id}>
              <Link to={`/t/${teamId}/p/${projectId}/knowledge/${k.id}`}>
                <Card hoverable style={{ height: "100%" }}>
                  <Space style={{ marginBottom: 6 }}>
                    <BookOutlined style={{ color: "#4F46E5" }} />
                    <Text strong>{k.name}</Text>
                  </Space>
                  <Paragraph type="secondary" ellipsis={{ rows: 2 }} style={{ minHeight: 44, marginBottom: 12 }}>
                    {k.description || "暂无描述"}
                  </Paragraph>
                  <Text type="secondary" style={{ fontSize: 12 }}>
                    {k.document_count} 篇文档
                  </Text>
                </Card>
              </Link>
            </Col>
          ))}
        </Row>
      )}
      <ModalForm
        title="新建知识库"
        open={open}
        onOpenChange={setOpen}
        modalProps={{ destroyOnClose: true }}
        onFinish={async (values) => {
          const kb = await run(() => post(`/projects/${projectId}/knowledge-bases`, values));
          if (kb) {
            nav(`/t/${teamId}/p/${projectId}/knowledge/${kb.id}`);
            return true;
          }
          return false;
        }}
      >
        <ProFormText name="name" label="名称" rules={[{ required: true }]} />
        <ProFormText name="description" label="描述" />
      </ModalForm>
    </PageContainer>
  );
}

const STATUS: Record<string, JSX.Element> = {
  pending: <Tag>排队中</Tag>,
  processing: <Tag color="processing">处理中</Tag>,
  ready: <Tag color="success">就绪</Tag>,
  error: <Tag color="error">失败</Tag>,
};

export function KnowledgeBasePage() {
  const { teamId, projectId, kbId } = useParams();
  const role = useTeamRole();
  const nav = useNavigate();
  const editable = can(role, "config.edit");
  const kb = useLoad(() => get(`/knowledge-bases/${kbId}`), [kbId]);
  const [adding, setAdding] = useState<{ sourceType: string; title: string; sourceUrl: string; content: string; syncIntervalHours: number } | null>(null);
  const [hits, setHits] = useState<any[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [docId, setDocId] = useState<string | null>(null);
  const [docEdit, setDocEdit] = useState<{ title: string; content: string; sourceUrl: string; syncIntervalHours: number } | null>(null);
  const [savingDoc, setSavingDoc] = useState(false);
  const [syncingAll, setSyncingAll] = useState(false);
  const docDetail = useLoad(() => (docId ? get<any>(`/documents/${docId}`) : Promise.resolve(null)), [docId]);

  const docs: any[] = kb.data?.documents ?? [];
  const hasPending = docs.some((d) => d.status === "pending" || d.status === "processing");

  useEffect(() => {
    if (!hasPending) return;
    const t = setInterval(kb.reload, 3000);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasPending, kbId]);

  useEffect(() => {
    if (!docDetail.data) {
      setDocEdit(null);
      return;
    }
    setDocEdit({
      title: docDetail.data.title ?? "",
      content: docDetail.data.content ?? "",
      sourceUrl: docDetail.data.source_url ?? "",
      syncIntervalHours: Number(docDetail.data.sync_interval_hours ?? 0),
    });
  }, [docDetail.data]);

  const add = async () => {
    if (!adding) return;
    const payload: any = { sourceType: adding.sourceType, title: adding.title || adding.sourceUrl || "未命名" };
    if (adding.sourceType === "url") {
      payload.sourceUrl = adding.sourceUrl;
      payload.syncIntervalHours = Number(adding.syncIntervalHours ?? 0);
    } else payload.content = adding.content;
    const ok = await run(() => post(`/knowledge-bases/${kbId}/documents`, payload), "已加入处理队列");
    if (ok) {
      setAdding(null);
      kb.reload();
    }
  };

  const saveDoc = async () => {
    if (!docId || !docEdit) return;
    setSavingDoc(true);
    const ok = await run(
      () =>
        put(`/documents/${docId}`, {
          title: docEdit.title,
          content: docEdit.content,
          sourceUrl: docEdit.sourceUrl,
          syncIntervalHours: Number(docEdit.syncIntervalHours ?? 0),
        }),
      "已保存并重新排队索引",
    );
    setSavingDoc(false);
    if (ok) {
      setDocId(null);
      kb.reload();
    }
  };

  const syncAllUrls = async () => {
    setSyncingAll(true);
    const r = await run(() => post<{ count: number }>(`/knowledge-bases/${kbId}/sync-urls`, {}), "已触发全部网址重新抓取");
    setSyncingAll(false);
    if (r) kb.reload();
  };

  const search = async (query: string) => {
    if (!query.trim()) return;
    setSearching(true);
    const r = await run(() => post(`/knowledge-bases/${kbId}/search`, { query }));
    setSearching(false);
    if (r) setHits(r);
  };

  if (kb.loading || !kb.data) return <Loading />;

  const readyDocs = docs.filter((d) => d.status === "ready").length;
  const totalChunks = docs.reduce((s, d) => s + Number(d.chunk_count ?? 0), 0);

  return (
    <PageContainer
      title={kb.data.name}
      content={<Link to={`/t/${teamId}/p/${projectId}/knowledge`}>← 返回知识库列表</Link>}
      extra={
        <Space wrap>
          <Button icon={<ReloadOutlined />} onClick={kb.reload}>
            刷新
          </Button>
          {editable && docs.some((d) => d.source_type === "url") && (
            <Button icon={<ReloadOutlined />} loading={syncingAll} onClick={syncAllUrls}>
              同步全部网址
            </Button>
          )}
          {editable && (
            <>
              <Button
                danger
                onClick={() =>
                  confirmDanger("删除知识库及全部文档？", () =>
                    run(() => del(`/knowledge-bases/${kbId}`)).then(() => nav(`/t/${teamId}/p/${projectId}/knowledge`)),
                  )
                }
              >
                删除
              </Button>
              <Upload
                multiple
                showUploadList={false}
                accept=".pdf,.docx,.txt,.md,.markdown,.csv,.json,.html,.htm"
                customRequest={async ({ file, onSuccess, onError }) => {
                  const fd = new FormData();
                  fd.append("file", file as File);
                  try {
                    const res = await fetch(`/api/v1/knowledge-bases/${kbId}/upload`, { method: "POST", body: fd });
                    const data = await res.json();
                    if (!res.ok) throw new Error(data.error ?? "上传失败");
                    toast.ok(`${(file as File).name} 已上传`);
                    onSuccess?.(data);
                    kb.reload();
                  } catch (e: any) {
                    toast.err(e.message ?? "上传失败");
                    onError?.(e);
                  }
                }}
              >
                <Button icon={<UploadOutlined />}>上传文件</Button>
              </Upload>
              <Button type="primary" icon={<PlusOutlined />} onClick={() => setAdding({ sourceType: "text", title: "", sourceUrl: "", content: "", syncIntervalHours: 24 })}>
                添加内容
              </Button>
            </>
          )}
        </Space>
      }
    >
      <Space direction="vertical" size={16} style={{ width: "100%" }}>
        <Row gutter={[16, 16]}>
          <Col xs={8}>
            <Card size="small">
              <Statistic title="文档总数" value={docs.length} />
            </Card>
          </Col>
          <Col xs={8}>
            <Card size="small">
              <Statistic title="已就绪文档" value={readyDocs} suffix={hasPending ? "（处理中…）" : undefined} />
            </Card>
          </Col>
          <Col xs={8}>
            <Card size="small">
              <Statistic title="总切片分块" value={totalChunks} />
            </Card>
          </Col>
        </Row>

        {editable && (
          <Upload.Dragger
            multiple
            showUploadList={false}
            accept=".pdf,.docx,.txt,.md,.markdown,.csv,.json,.html,.htm"
            customRequest={async ({ file, onSuccess, onError }) => {
              const fd = new FormData();
              fd.append("file", file as File);
              try {
                const res = await fetch(`/api/v1/knowledge-bases/${kbId}/upload`, { method: "POST", body: fd });
                const data = await res.json();
                if (!res.ok) throw new Error(data.error ?? "上传失败");
                toast.ok(`${(file as File).name} 已加入处理队列`);
                onSuccess?.(data);
                kb.reload();
              } catch (e: any) {
                toast.err(e.message ?? "上传失败");
                onError?.(e);
              }
            }}
          >
            <p className="ant-upload-drag-icon" style={{ marginBottom: 6 }}>
              <InboxOutlined />
            </p>
            <p className="ant-upload-text" style={{ fontSize: 14 }}>
              点击或拖拽多个文件到此处批量上传（支持 PDF / Word / Markdown / TXT / CSV / HTML）
            </p>
          </Upload.Dragger>
        )}

        <Card title="检索测试">
          <Input.Search placeholder="输入问题测试检索效果" enterButton="检索" loading={searching} onSearch={search} />
          {hits && (
            <List
              style={{ marginTop: 16 }}
              bordered
              locale={{ emptyText: "没有命中" }}
              dataSource={hits}
              renderItem={(h: any) => (
                <List.Item>
                  <div style={{ width: "100%" }}>
                    <Space style={{ marginBottom: 4 }}>
                      <Text strong>《{h.title}》</Text>
                      <Tag color="blue">相关度 {h.score.toFixed(3)}</Tag>
                    </Space>
                    <Paragraph ellipsis={{ rows: 4 }} style={{ margin: 0, whiteSpace: "pre-wrap" }}>
                      {h.content}
                    </Paragraph>
                  </div>
                </List.Item>
              )}
            />
          )}
        </Card>

        <Card>
          {!docs.length ? (
            <Empty description="还没有文档，支持文本、问答、网址抓取，以及 PDF / Word / TXT / MD / HTML / CSV 文件上传" />
          ) : (
            <Table
              rowKey="id"
              dataSource={docs}
              scroll={{ x: "max-content" }}
              pagination={{ pageSize: 20 }}
              columns={[
                {
                  title: "标题",
                  dataIndex: "title",
                  render: (v, d: any) => (
                    <a onClick={() => setDocId(d.id)}>
                      <Text strong style={{ color: "#4F46E5" }}>
                        {v}
                      </Text>
                    </a>
                  ),
                },
                {
                  title: "来源",
                  render: (_, d: any) => (
                    <Space direction="vertical" size={2}>
                      <Text type="secondary" style={{ fontSize: 12 }}>
                        {d.source_type === "url" ? d.source_url : d.source_type}
                      </Text>
                      {d.source_type === "url" && Number(d.sync_interval_hours) > 0 && (
                        <Tag color="blue" style={{ marginInlineEnd: 0, fontSize: 11 }}>
                          {Number(d.sync_interval_hours) >= 168 ? "每周自动同步" : `每 ${d.sync_interval_hours}h 自动同步`}
                          {d.last_synced_at ? ` · 上次 ${fmtTime(d.last_synced_at)}` : ""}
                        </Tag>
                      )}
                    </Space>
                  ),
                },
                {
                  title: "状态",
                  render: (_, d: any) => (
                    <>
                      {STATUS[d.status]}
                      {d.error && <div style={{ maxWidth: 260, fontSize: 12, color: "#ef4444" }}>{d.error}</div>}
                    </>
                  ),
                },
                { title: "分块", dataIndex: "chunk_count" },
                { title: "时间", dataIndex: "created_at", render: (v) => <Text type="secondary">{fmtTime(v)}</Text> },
                {
                  title: "",
                  align: "right",
                  render: (_, d: any) => (
                    <Space>
                      <Button size="small" icon={<EyeOutlined />} onClick={() => setDocId(d.id)}>
                        查看/切片
                      </Button>
                      {editable && (
                        <>
                          <Button size="small" onClick={() => run(() => post(`/documents/${d.id}/reindex`), "已重新排队").then(kb.reload)}>
                            重建
                          </Button>
                          <Button size="small" danger onClick={() => confirmDanger("确定删除该文档？", () => run(() => del(`/documents/${d.id}`)).then(kb.reload))}>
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
      </Space>

      <Drawer
        open={docId !== null}
        width={820}
        onClose={() => setDocId(null)}
        title={docDetail.data ? `文档详情 · ${docDetail.data.title}` : "文档详情"}
        extra={
          editable &&
          docDetail.data &&
          ["text", "qa", "url"].includes(docDetail.data.source_type) && (
            <Button type="primary" loading={savingDoc} onClick={saveDoc}>
              保存并重建索引
            </Button>
          )
        }
      >
        {!docDetail.data || !docEdit ? (
          <Loading />
        ) : (
          <Tabs
            items={[
              {
                key: "content",
                label: docDetail.data.source_type === "upload" ? "解析正文" : "原文与编辑",
                children: (
                  <Space direction="vertical" size={14} style={{ width: "100%" }}>
                    <Form layout="vertical">
                      <Form.Item label="标题">
                        <Input
                          value={docEdit.title}
                          disabled={!editable || docDetail.data.source_type === "upload"}
                          onChange={(e) => setDocEdit({ ...docEdit, title: e.target.value })}
                        />
                      </Form.Item>
                      {docDetail.data.source_type === "url" ? (
                        <>
                          <Form.Item label="抓取网址">
                            <Input
                              value={docEdit.sourceUrl}
                              disabled={!editable}
                              onChange={(e) => setDocEdit({ ...docEdit, sourceUrl: e.target.value })}
                            />
                          </Form.Item>
                          <Form.Item label="定时自动同步频率" extra="后台 Worker 将按选定周期自动重抓该网页并更新向量切片">
                            <Select
                              value={docEdit.syncIntervalHours}
                              disabled={!editable}
                              onChange={(v) => setDocEdit({ ...docEdit, syncIntervalHours: Number(v) })}
                              options={[
                                { value: 0, label: "不自动同步（仅手动重建）" },
                                { value: 24, label: "每天自动同步一次（24h）" },
                                { value: 168, label: "每周自动同步一次（168h）" },
                              ]}
                            />
                          </Form.Item>
                        </>
                      ) : (
                        <Form.Item label="正文内容">
                          <MarkdownEditor
                            value={docEdit.content}
                            disabled={!editable || docDetail.data.source_type === "upload"}
                            minRows={16}
                            defaultMode={docDetail.data.source_type === "upload" ? "preview" : "split"}
                            onChange={(v) => setDocEdit({ ...docEdit, content: v })}
                          />
                        </Form.Item>
                      )}
                    </Form>
                    {docDetail.data.error && <Alert type="error" message={`最近处理失败：${docDetail.data.error}`} />}
                  </Space>
                ),
              },
              {
                key: "chunks",
                label: `切片分块预览 (${docDetail.data.chunks?.length ?? 0})`,
                children: !docDetail.data.chunks?.length ? (
                  <Empty description="暂无切片数据，请等待索引完成或点击“重建”" />
                ) : (
                  <List
                    dataSource={docDetail.data.chunks}
                    renderItem={(ch: any, idx: number) => (
                      <List.Item style={{ paddingInline: 0 }}>
                        <Card size="small" style={{ width: "100%", background: "#f8fafc" }}>
                          <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 6 }}>
                            <Tag color="indigo">切片 #{idx + 1}</Tag>
                            <Text type="secondary" style={{ fontSize: 12 }}>
                              {ch.content?.length ?? 0} 字符
                            </Text>
                          </div>
                          <div style={{ whiteSpace: "pre-wrap", fontSize: 13.5, lineHeight: 1.65, color: "#0f172a" }}>
                            {ch.content}
                          </div>
                        </Card>
                      </List.Item>
                    )}
                  />
                ),
              },
            ]}
          />
        )}
      </Drawer>

      <Modal open={adding !== null} width={720} onCancel={() => setAdding(null)} title="添加内容" okText="添加" onOk={add}>
        {adding && (
          <Form layout="vertical" style={{ marginTop: 12 }}>
            <Form.Item label="类型">
              <Segmented
                value={adding.sourceType}
                onChange={(v) => setAdding({ ...adding, sourceType: String(v) })}
                options={[
                  { value: "text", label: "文本" },
                  { value: "qa", label: "问答对" },
                  { value: "url", label: "网址抓取" },
                ]}
              />
            </Form.Item>
            <Form.Item label="标题">
              <Input value={adding.title} onChange={(e) => setAdding({ ...adding, title: e.target.value })} />
            </Form.Item>
            {adding.sourceType === "url" ? (
              <>
                <Form.Item label="网址">
                  <Input value={adding.sourceUrl} onChange={(e) => setAdding({ ...adding, sourceUrl: e.target.value })} placeholder="https://" />
                </Form.Item>
                <Form.Item label="定时自动同步频率" extra="支持后台定时增量抓取网页更新，避免文档过期">
                  <Select
                    value={adding.syncIntervalHours}
                    onChange={(v) => setAdding({ ...adding, syncIntervalHours: Number(v) })}
                    options={[
                      { value: 0, label: "不自动同步（仅本次抓取）" },
                      { value: 24, label: "每天自动同步一次（24h）" },
                      { value: 168, label: "每周自动同步一次（168h）" },
                    ]}
                  />
                </Form.Item>
              </>
            ) : (
              <Form.Item label="内容" extra={adding.sourceType === "qa" ? "每组问答之间空一行，例如：问：…… 答：……" : undefined}>
                <Input.TextArea rows={12} value={adding.content} onChange={(e) => setAdding({ ...adding, content: e.target.value })} />
              </Form.Item>
            )}
          </Form>
        )}
      </Modal>
    </PageContainer>
  );
}
