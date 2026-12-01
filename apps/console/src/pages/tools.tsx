import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { PageContainer } from "@ant-design/pro-components";
import { ApiOutlined, PlusOutlined, SyncOutlined } from "@ant-design/icons";
import { Badge, Button, Card, Col, Descriptions, Drawer, Empty, Form, Input, Modal, Row, Segmented, Select, Space, Switch, Table, Tag, Typography } from "antd";
import { can } from "@lingda/shared";
import { del, get, patch, post, put } from "../api";
import { useTeamRole } from "./team";
import { MarkdownEditor } from "../markdown";
import { Loading, confirmDanger, fmtTime, run, toast, useLoad } from "../ui";

const { Paragraph, Text } = Typography;

const KIND_LABEL: Record<string, string> = {
  mcp_http: "远程 MCP",
  mcp_stdio: "本地 MCP (stdio)",
  openapi: "OpenAPI",
  builtin: "内置工具",
};

function statusNode(s: string) {
  if (s === "ok") return <Badge status="success" text="正常" />;
  if (s === "error") return <Badge status="error" text="异常" />;
  return <Badge status="default" text={s} />;
}

type SourceForm = {
  kind: string;
  name: string;
  description: string;
  url: string;
  headers: string;
  specUrl: string;
  spec: string;
  baseUrl: string;
  authType: string;
  authName: string;
  authValue: string;
  marketId: string;
  market: Record<string, string>;
};

const emptyForm: SourceForm = {
  kind: "mcp_http",
  name: "",
  description: "",
  url: "",
  headers: "",
  specUrl: "",
  spec: "",
  baseUrl: "",
  authType: "none",
  authName: "",
  authValue: "",
  marketId: "",
  market: {},
};

function parseHeaders(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of text.split("\n")) {
    const i = line.indexOf(":");
    if (i > 0) out[line.slice(0, i).trim()] = line.slice(i + 1).trim();
  }
  return out;
}

function buildConfig(f: SourceForm, market: any[]) {
  if (f.kind === "mcp_http") return { url: f.url, headers: parseHeaders(f.headers) };
  if (f.kind === "openapi")
    return {
      specUrl: f.specUrl || undefined,
      spec: f.spec || undefined,
      baseUrl: f.baseUrl || undefined,
      auth: { type: f.authType, name: f.authName, value: f.authValue },
    };
  if (f.kind === "builtin") {
    const item = market.find((m) => m.id === f.marketId);
    const cfg: any = { marketId: f.marketId };
    for (const fld of item?.configFields ?? []) {
      const v = f.market[fld.key];
      if (fld.type === "json" && v) {
        try {
          cfg[fld.key] = JSON.parse(v);
        } catch {
          cfg[fld.key] = v;
        }
      } else cfg[fld.key] = v;
    }
    return cfg;
  }
  return {};
}

export function ToolsPage() {
  const { teamId, projectId } = useParams();
  const role = useTeamRole();
  const nav = useNavigate();
  const list = useLoad(() => get<any[]>(`/projects/${projectId}/tool-sources`), [projectId]);
  const market = useLoad(() => get<any[]>(`/tool-market`), []);
  const [form, setForm] = useState<SourceForm | null>(null);
  const [busy, setBusy] = useState(false);

  const create = async () => {
    if (!form) return;
    setBusy(true);
    const r = await run(() =>
      post(`/projects/${projectId}/tool-sources`, {
        kind: form.kind,
        name: form.name,
        description: form.description,
        config: buildConfig(form, market.data ?? []),
      }),
    );
    setBusy(false);
    if (r) {
      setForm(null);
      list.reload();
      if (r.error) toast.err(`已保存，但同步工具失败：${r.error}`);
      else nav(`/t/${teamId}/p/${projectId}/tools/${r.id}`);
    }
  };

  const marketItem = market.data?.find((m) => m.id === form?.marketId);

  return (
    <PageContainer
      title="工具 / MCP"
      content="让 AI 客服能查询订单、创建工单、调用你的业务接口。工具需要在客服配置中勾选后才会生效。"
      extra={
        can(role, "config.edit") && (
          <Button type="primary" icon={<PlusOutlined />} onClick={() => setForm({ ...emptyForm })}>
            添加工具
          </Button>
        )
      }
    >
      <Space direction="vertical" size={20} style={{ width: "100%" }}>
        <Row gutter={[16, 16]}>
          {(market.data ?? []).map((m) => (
            <Col xs={24} sm={12} lg={6} key={m.id}>
              <Card
                hoverable
                size="small"
                style={{ height: "100%" }}
                onClick={() => can(role, "config.edit") && setForm({ ...emptyForm, kind: "builtin", marketId: m.id, name: m.name })}
              >
                <Space style={{ marginBottom: 6 }}>
                  <ApiOutlined style={{ color: "#4F46E5" }} />
                  <Text strong>{m.name}</Text>
                </Space>
                <Paragraph type="secondary" style={{ fontSize: 12.5, margin: 0 }}>
                  {m.description}
                </Paragraph>
              </Card>
            </Col>
          ))}
        </Row>

        <Card>
          {!list.loading && !list.data?.length ? (
            <Empty description="还没有接入工具，可以从上方工具市场一键添加，或接入远程 MCP / OpenAPI" />
          ) : (
            <Table
              rowKey="id"
              loading={list.loading}
              dataSource={list.data ?? []}
              scroll={{ x: "max-content" }}
              pagination={false}
              onRow={(s) => ({ onClick: () => nav(`/t/${teamId}/p/${projectId}/tools/${s.id}`), style: { cursor: "pointer" } })}
              columns={[
                { title: "名称", dataIndex: "name", render: (v) => <Text strong>{v}</Text> },
                { title: "类型", dataIndex: "kind", render: (v) => <Tag>{KIND_LABEL[v] ?? v}</Tag> },
                { title: "工具数", dataIndex: "tool_count" },
                {
                  title: "状态",
                  render: (_, s: any) => (
                    <>
                      {statusNode(s.status)}
                      {s.last_error && (
                        <div style={{ maxWidth: 260, fontSize: 12, color: "#ef4444" }} className="ellipsis">
                          {s.last_error}
                        </div>
                      )}
                    </>
                  ),
                },
                { title: "最近同步", dataIndex: "last_synced_at", render: (v) => <Text type="secondary">{fmtTime(v)}</Text> },
              ]}
            />
          )}
        </Card>
      </Space>

      <Modal
        open={form !== null}
        width={720}
        onCancel={() => setForm(null)}
        title="添加工具"
        okText="保存并同步"
        confirmLoading={busy}
        okButtonProps={{ disabled: !form?.name.trim() }}
        onOk={create}
      >
        {form && (
          <Form layout="vertical" style={{ marginTop: 12 }}>
            <Form.Item label="类型">
              <Segmented
                value={form.kind}
                onChange={(v) => setForm({ ...form, kind: String(v) })}
                options={[
                  { value: "mcp_http", label: "远程 MCP (HTTP)" },
                  { value: "openapi", label: "OpenAPI / Swagger" },
                  { value: "builtin", label: "内置工具市场" },
                  { value: "mcp_stdio", label: "本地 MCP (待沙箱)", disabled: true },
                ]}
              />
            </Form.Item>
            <Form.Item label="名称" required>
              <Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
            </Form.Item>
            {form.kind === "mcp_http" && (
              <>
                <Form.Item label="MCP 地址" extra="Streamable HTTP 端点，例如 https://mcp.example.com/mcp">
                  <Input value={form.url} onChange={(e) => setForm({ ...form, url: e.target.value })} />
                </Form.Item>
                <Form.Item label="请求头" extra="每行一个，格式 Header: value，例如 Authorization: Bearer xxx">
                  <Input.TextArea rows={3} value={form.headers} onChange={(e) => setForm({ ...form, headers: e.target.value })} />
                </Form.Item>
              </>
            )}
            {form.kind === "openapi" && (
              <>
                <Form.Item label="文档地址" extra="openapi.json / swagger.json / yaml 的 URL，或在下方粘贴">
                  <Input value={form.specUrl} onChange={(e) => setForm({ ...form, specUrl: e.target.value })} />
                </Form.Item>
                <Form.Item label="或粘贴文档内容">
                  <Input.TextArea rows={4} value={form.spec} onChange={(e) => setForm({ ...form, spec: e.target.value })} />
                </Form.Item>
                <Form.Item label="API 地址（可选）" extra="不填则使用文档中的 servers">
                  <Input value={form.baseUrl} onChange={(e) => setForm({ ...form, baseUrl: e.target.value })} />
                </Form.Item>
                <Row gutter={12}>
                  <Col span={8}>
                    <Form.Item label="鉴权">
                      <Select
                        value={form.authType}
                        onChange={(v) => setForm({ ...form, authType: v })}
                        options={[
                          { value: "none", label: "无" },
                          { value: "bearer", label: "Bearer Token" },
                          { value: "header", label: "自定义 Header" },
                          { value: "query", label: "Query 参数" },
                        ]}
                      />
                    </Form.Item>
                  </Col>
                  {(form.authType === "header" || form.authType === "query") && (
                    <Col span={8}>
                      <Form.Item label="参数名">
                        <Input value={form.authName} onChange={(e) => setForm({ ...form, authName: e.target.value })} />
                      </Form.Item>
                    </Col>
                  )}
                  {form.authType !== "none" && (
                    <Col span={8}>
                      <Form.Item label="值">
                        <Input.Password value={form.authValue} onChange={(e) => setForm({ ...form, authValue: e.target.value })} />
                      </Form.Item>
                    </Col>
                  )}
                </Row>
              </>
            )}
            {form.kind === "builtin" && (
              <>
                <Form.Item label="内置工具">
                  <Select
                    value={form.marketId || undefined}
                    placeholder="请选择"
                    onChange={(v) => setForm({ ...form, marketId: v, market: {} })}
                    options={(market.data ?? []).map((m) => ({ value: m.id, label: m.name }))}
                  />
                </Form.Item>
                {marketItem?.configFields.map((fld: any) => (
                  <Form.Item key={fld.key} label={fld.label}>
                    {fld.type === "json" ? (
                      <Input.TextArea
                        rows={3}
                        value={form.market[fld.key] ?? ""}
                        placeholder={fld.placeholder}
                        onChange={(e) => setForm({ ...form, market: { ...form.market, [fld.key]: e.target.value } })}
                      />
                    ) : fld.type === "secret" ? (
                      <Input.Password
                        value={form.market[fld.key] ?? ""}
                        placeholder={fld.placeholder}
                        onChange={(e) => setForm({ ...form, market: { ...form.market, [fld.key]: e.target.value } })}
                      />
                    ) : (
                      <Input
                        value={form.market[fld.key] ?? ""}
                        placeholder={fld.placeholder}
                        onChange={(e) => setForm({ ...form, market: { ...form.market, [fld.key]: e.target.value } })}
                      />
                    )}
                  </Form.Item>
                ))}
              </>
            )}
          </Form>
        )}
      </Modal>
    </PageContainer>
  );
}

export function ToolSourcePage() {
  const { teamId, projectId, sourceId } = useParams();
  const role = useTeamRole();
  const nav = useNavigate();
  const src = useLoad(() => get(`/tool-sources/${sourceId}`), [sourceId]);
  const [syncing, setSyncing] = useState(false);
  const editable = can(role, "config.edit");

  const sync = async () => {
    setSyncing(true);
    const r = await run(() => post(`/tool-sources/${sourceId}/sync`), "同步完成");
    setSyncing(false);
    if (r) src.reload();
  };

  if (src.loading || !src.data) return <Loading />;
  const s = src.data;
  return (
    <PageContainer
      title={s.name}
      content={<Link to={`/t/${teamId}/p/${projectId}/tools`}>← 返回工具列表</Link>}
      extra={
        editable && (
          <Space>
            <Button
              danger
              onClick={() =>
                confirmDanger("确定删除该工具源？", () =>
                  run(() => del(`/tool-sources/${sourceId}`)).then(() => nav(`/t/${teamId}/p/${projectId}/tools`)),
                )
              }
            >
              删除
            </Button>
            <Button icon={<SyncOutlined />} loading={syncing} onClick={sync}>
              重新同步
            </Button>
          </Space>
        )
      }
    >
      <Space direction="vertical" size={16} style={{ width: "100%" }}>
        <Card title="配置">
          <Descriptions column={2} size="small">
            <Descriptions.Item label="类型">{KIND_LABEL[s.kind] ?? s.kind}</Descriptions.Item>
            <Descriptions.Item label="状态">{statusNode(s.status)}</Descriptions.Item>
            {s.last_error && (
              <Descriptions.Item label="错误" span={2}>
                <Text type="danger">{s.last_error}</Text>
              </Descriptions.Item>
            )}
          </Descriptions>
          <pre style={{ marginTop: 12, padding: 12, borderRadius: 8, background: "#f8fafc", overflow: "auto", fontSize: 12 }}>
            {JSON.stringify(s.config, null, 2)}
          </pre>
        </Card>

        <Card title={`工具列表（${s.tools.length}）`}>
          <Table
            rowKey="id"
            dataSource={s.tools}
            scroll={{ x: "max-content" }}
            pagination={false}
            columns={[
              { title: "工具", dataIndex: "name", render: (v) => <Text code>{v}</Text> },
              { title: "说明", dataIndex: "description" },
              {
                title: "启用",
                width: 90,
                render: (_, t: any) => (
                  <Switch
                    checked={t.enabled}
                    disabled={!editable}
                    onChange={(v) => run(() => patch(`/tools/${t.id}`, { enabled: v })).then(src.reload)}
                  />
                ),
              },
            ]}
          />
        </Card>
      </Space>
    </PageContainer>
  );
}

/* ---------- Skills ---------- */

const SKILL_TEMPLATE = `---
name: refund-policy
description: 处理退款、退货相关咨询。当用户询问如何退款、退货条件、退款进度时使用。
---

# 退款处理

1. 先确认用户的订单号；如果绑定了订单查询工具，调用它核实订单状态。
2. 签收 7 天内且商品完好可无理由退货。
3. 退款原路返回，1-3 个工作日到账。
4. 超出政策范围的请求，调用 handoff_to_human 转人工。
`;

export function SkillsPage() {
  const { projectId } = useParams();
  const role = useTeamRole();
  const list = useLoad(() => get<any[]>(`/projects/${projectId}/skills`), [projectId]);
  const [editing, setEditing] = useState<{ id: string | null; markdown: string } | null>(null);

  const open = async (id: string) => {
    const s = await run(() => get(`/skills/${id}`));
    if (s) setEditing({ id, markdown: `---\nname: ${s.name}\ndescription: ${s.description}\n---\n\n${s.content}` });
  };

  const save = async () => {
    if (!editing) return;
    const m = editing.markdown.match(/^---\s*\n([\s\S]*?)\n---\s*\n?([\s\S]*)$/);
    if (!m) return toast.err("需要以 --- frontmatter 开头，包含 name 和 description");
    const get1 = (k: string) => m[1].match(new RegExp(`^${k}:\\s*(.+)$`, "m"))?.[1]?.trim() ?? "";
    const payload = { name: get1("name"), description: get1("description"), content: m[2].trim() };
    const ok = await run(() => (editing.id ? put(`/skills/${editing.id}`, payload) : post(`/projects/${projectId}/skills`, payload)), "已保存");
    if (ok) {
      setEditing(null);
      list.reload();
    }
  };

  return (
    <PageContainer
      title="Skills"
      content="Skill 是一份处理特定类型问题的说明书（Agent Skills 规范的 SKILL.md）。客服只在需要时加载，节省上下文。"
      extra={
        can(role, "config.edit") && (
          <Button type="primary" icon={<PlusOutlined />} onClick={() => setEditing({ id: null, markdown: SKILL_TEMPLATE })}>
            新建 Skill
          </Button>
        )
      }
    >
      <Card>
        {!list.loading && !list.data?.length ? (
          <Empty description="还没有 Skill，例如：退款流程、发票开具、会员权益说明" />
        ) : (
          <Table
            rowKey="id"
            loading={list.loading}
            dataSource={list.data ?? []}
            scroll={{ x: "max-content" }}
            pagination={false}
            onRow={(s) => ({ onClick: () => open(s.id), style: { cursor: "pointer" } })}
            columns={[
              { title: "名称", dataIndex: "name", render: (v) => <Text code>{v}</Text> },
              { title: "说明", dataIndex: "description" },
              { title: "版本", dataIndex: "version", render: (v) => <Tag>v{v}</Tag> },
              { title: "更新时间", dataIndex: "updated_at", render: (v) => <Text type="secondary">{fmtTime(v)}</Text> },
            ]}
          />
        )}
      </Card>

      <Drawer
        open={editing !== null}
        width={840}
        onClose={() => setEditing(null)}
        title={editing?.id ? "编辑 Skill" : "新建 Skill"}
        extra={
          <Space>
            {editing?.id && can(role, "config.edit") && (
              <Button
                danger
                onClick={() =>
                  confirmDanger("确定删除该 Skill？", () =>
                    run(() => del(`/skills/${editing.id}`)).then(() => (setEditing(null), list.reload())),
                  )
                }
              >
                删除
              </Button>
            )}
            {can(role, "config.edit") && (
              <Button type="primary" onClick={save}>
                保存
              </Button>
            )}
          </Space>
        }
      >
        {editing && (
          <Space direction="vertical" size={12} style={{ width: "100%" }}>
            <MarkdownEditor
              value={editing.markdown}
              onChange={(v) => setEditing({ ...editing, markdown: v })}
              minRows={18}
              defaultMode="split"
              placeholder="编写 Skill 的 SKILL.md 规范与处理流程（支持 Markdown 分栏预览）..."
            />
            <Text type="secondary" style={{ fontSize: 12 }}>
              带脚本的 Skill 需要沙箱执行，将在沙箱模块开放后支持。
            </Text>
          </Space>
        )}
      </Drawer>
    </PageContainer>
  );
}
