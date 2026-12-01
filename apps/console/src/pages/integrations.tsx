import { useEffect, useState } from "react";
import { Link, useParams } from "react-router";
import { PageContainer } from "@ant-design/pro-components";
import {
  ApiOutlined,
  CheckCircleOutlined,
  CopyOutlined,
  DeleteOutlined,
  KeyOutlined,
  PlusOutlined,
  ReloadOutlined,
  SendOutlined,
  ShoppingOutlined,
  UserOutlined,
} from "@ant-design/icons";
import {
  Alert,
  Button,
  Card,
  Col,
  Descriptions,
  Empty,
  Form,
  Input,
  InputNumber,
  Modal,
  Row,
  Space,
  Switch,
  Table,
  Tag,
  Typography,
} from "antd";
import { can } from "@lingda/shared";
import { del, get, post, put } from "../api";
import { useTeamRole } from "./team";
import { confirmDanger, fmtTime, run, toast, useLoad } from "../ui";

const { Text, Paragraph } = Typography;

const CUSTOMER_CONTEXT_SPEC = `// POST https://your-api.example.com/api/lingda/customer-context
// 请求头含：Authorization: Bearer <secret> 与 X-LingDa-Signature: t=...,v1=...
// 请求体示例：
{
  "event": "customer_context",
  "projectId": "...",
  "conversationId": "...",
  "visitorId": "u_10086",
  "externalUserId": "10086",
  "name": "张三",
  "phone": "13800138000",
  "email": "zhangsan@example.com"
}

// 请按如下标准 JSON 结构返回：
{
  "customer": {
    "id": "10086",
    "name": "张三",
    "tier": "企业VIP",
    "phone": "13800138000",
    "email": "zhangsan@example.com",
    "balance": "¥1,280.00",
    "points": 4500,
    "registeredAt": "2025-03-12",
    "profileUrl": "https://admin.example.com/users/10086",
    "tags": ["高价值客户", "年付会员"],
    "fields": { "专属顾问": "李敏", "所在区域": "华东" }
  },
  "orders": [
    {
      "orderNo": "20261126001",
      "title": "灵答企业版年度订阅",
      "status": "已发货",
      "statusColor": "blue",
      "amount": "¥4,999.00",
      "createdAt": "2026-11-26 10:12",
      "trackingNo": "SF1092837465",
      "detailUrl": "https://admin.example.com/orders/20261126001",
      "items": [{ "name": "企业版授权（12个月）", "qty": 1, "price": "¥4,999.00" }]
    }
  ],
  "actions": [
    { "label": "在 ERP 中打开", "url": "https://admin.example.com/users/10086" }
  ]
}`;

export function IntegrationsPage() {
  const { projectId } = useParams();
  const role = useTeamRole();
  const editable = can(role, "config.edit");
  const origin = typeof window !== "undefined" ? window.location.origin : "https://kf.keorigin.com";

  const info = useLoad(() => get<any>(`/projects/${projectId}/integration`), [projectId]);
  const [enabled, setEnabled] = useState(false);
  const [url, setUrl] = useState("");
  const [secret, setSecret] = useState("");
  const [hasSecret, setHasSecret] = useState(false);
  const [timeoutMs, setTimeoutMs] = useState(5000);
  const [saving, setSaving] = useState(false);

  const [testUid, setTestUid] = useState("10086");
  const [testPhone, setTestPhone] = useState("");
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<any>(null);

  const [keyOpen, setKeyOpen] = useState(false);
  const [keyName, setKeyName] = useState("");
  const [createdKey, setCreatedKey] = useState<string | null>(null);

  useEffect(() => {
    const crm = info.data?.crmIntegration;
    if (crm) {
      setEnabled(Boolean(crm.enabled));
      setUrl(crm.url ?? "");
      setHasSecret(Boolean(crm.hasSecret));
      setTimeoutMs(Number(crm.timeoutMs || 5000));
    }
  }, [info.data]);

  const saveCrm = async () => {
    setSaving(true);
    const res = await run<any>(
      () =>
        put(`/projects/${projectId}/integration/crm`, {
          enabled,
          url: url.trim(),
          secret: secret.trim() || undefined,
          timeoutMs,
        }),
      "业务系统回调配置已保存",
    );
    setSaving(false);
    if (res) {
      setSecret("");
      setHasSecret(Boolean(res.crmIntegration?.hasSecret));
      info.reload();
    }
  };

  const runTest = async () => {
    if (!url.trim()) return toast.err("请先填写回调接口 URL");
    setTesting(true);
    const res = await run<any>(() =>
      post(`/projects/${projectId}/integration/crm/test`, {
        url: url.trim(),
        secret: secret.trim() || undefined,
        timeoutMs,
        externalUserId: testUid.trim() || "10086",
        phone: testPhone.trim() || undefined,
      }),
    );
    setTesting(false);
    if (res) setTestResult(res);
  };

  const createKey = async () => {
    if (!keyName.trim()) return toast.err("请填写密钥用途名称");
    const res = await run<any>(() => post(`/projects/${projectId}/api-keys`, { name: keyName.trim() }), "API 密钥已生成");
    if (res) {
      setKeyOpen(false);
      setKeyName("");
      setCreatedKey(res.apiKey);
      info.reload();
    }
  };

  return (
    <PageContainer
      title="业务对接 / API"
      content="将您企业内部的客户资料、会员权益、订单物流数据双向打通至「客服工作台」与 AI 客服推理上下文。"
      extra={
        <Space>
          <Link to="/docs#business-api" target="_blank">
            <Button>查看完整 API 文档</Button>
          </Link>
          <Button icon={<ReloadOutlined />} onClick={info.reload} loading={info.loading}>
            刷新
          </Button>
        </Space>
      }
    >
      <Space direction="vertical" size={20} style={{ width: "100%" }}>
        {/* 1. 实时查询回调配置（Pull） */}
        <Card
          title={
            <Space wrap size={6}>
              <ApiOutlined style={{ color: "#4f46e5" }} />
              <span>方式一：实时客户与订单查询 API（Pull 回调）</span>
              <Tag color={enabled ? "success" : "default"}>{enabled ? "已启用" : "未启用"}</Tag>
            </Space>
          }
          extra={
            editable && (
              <Button type="primary" loading={saving} onClick={saveCrm}>
                保存配置
              </Button>
            )
          }
        >
          <Row gutter={[24, 24]}>
            <Col xs={24} lg={13}>
              <Form layout="vertical">
                <Form.Item label="启用实时查询">
                  <Space>
                    <Switch checked={enabled} disabled={!editable} onChange={setEnabled} />
                    <Text type="secondary" style={{ fontSize: 13 }}>
                      开启后，坐席打开会话或 AI 调用「查询客户资料与订单」工具时将实时请求您的业务系统。
                    </Text>
                  </Space>
                </Form.Item>
                <Form.Item label="回调接口 URL（POST JSON，需公网 HTTPS/HTTP 可达）">
                  <Input
                    disabled={!editable}
                    value={url}
                    onChange={(e) => setUrl(e.target.value)}
                    placeholder="https://api.yourcompany.com/api/lingda/customer-context"
                  />
                </Form.Item>
                <Row gutter={12}>
                  <Col xs={24} sm={16}>
                    <Form.Item
                      label="鉴权密钥 Secret（Bearer Token + HMAC-SHA256 签名）"
                      extra={hasSecret ? "当前已加密保存密钥；留空则保持原密钥不变" : "建议设置密钥并在您的接口中校验签名"}
                    >
                      <Input.Password
                        disabled={!editable}
                        value={secret}
                        onChange={(e) => setSecret(e.target.value)}
                        placeholder={hasSecret ? "••••••••（留空不修改）" : "输入自定义密钥"}
                      />
                    </Form.Item>
                  </Col>
                  <Col xs={24} sm={8}>
                    <Form.Item label="请求超时 (ms)">
                      <InputNumber
                        disabled={!editable}
                        min={1000}
                        max={15000}
                        step={500}
                        style={{ width: "100%" }}
                        value={timeoutMs}
                        onChange={(v) => setTimeoutMs(Number(v) || 5000)}
                      />
                    </Form.Item>
                  </Col>
                </Row>
              </Form>
            </Col>

            <Col xs={24} lg={11}>
              <Card size="small" title="在线连通性测试" style={{ background: "#f8fafc", height: "100%" }}>
                <Space direction="vertical" size={10} style={{ width: "100%" }}>
                  <Input
                    addonBefore="externalUserId"
                    value={testUid}
                    onChange={(e) => setTestUid(e.target.value)}
                    placeholder="测试用户 ID"
                  />
                  <Input
                    addonBefore="手机号（可选）"
                    value={testPhone}
                    onChange={(e) => setTestPhone(e.target.value)}
                    placeholder="13800138000"
                  />
                  <Button type="primary" ghost block icon={<SendOutlined />} loading={testing} onClick={runTest}>
                    立即发送测试请求
                  </Button>

                  {testResult && (
                    <div style={{ marginTop: 6 }}>
                      {testResult.source === "live" ? (
                        <Alert
                          type="success"
                          showIcon
                          message={`连接成功（耗时 ${testResult.latencyMs}ms）`}
                          description={
                            <div style={{ fontSize: 12.5, marginTop: 4 }}>
                              {testResult.customer && (
                                <div>
                                  <UserOutlined /> 客户：{testResult.customer.name || "-"} {testResult.customer.tier ? `[${testResult.customer.tier}]` : ""}
                                </div>
                              )}
                              <div>
                                <ShoppingOutlined /> 返回订单数：{testResult.orders?.length ?? 0} 笔
                              </div>
                            </div>
                          }
                        />
                      ) : (
                        <Alert type="error" showIcon message="请求失败" description={testResult.error || "请检查 URL 可达性与响应 JSON 格式"} />
                      )}
                    </div>
                  )}
                </Space>
              </Card>
            </Col>
          </Row>
        </Card>

        {/* 2. 开放 API 密钥管理（Push & Query） */}
        <Card
          title={
            <Space wrap size={6}>
              <KeyOutlined style={{ color: "#4f46e5" }} />
              <span>方式二：灵答项目开放 API（Push 推送客户/订单 & 查询会话/工单）</span>
            </Space>
          }
          extra={
            editable && (
              <Button type="primary" icon={<PlusOutlined />} onClick={() => setKeyOpen(true)}>
                生成 API 密钥
              </Button>
            )
          }
        >
          <Paragraph type="secondary" style={{ marginBottom: 14 }}>
            由您的业务系统主动调用灵答 <Text code>/api/open/v1/*</Text> 接口，同步客户/订单快照或从 ERP 侧创建客服工单、查询客户会话历史。
          </Paragraph>

          <Table
            rowKey="id"
            size="small"
            scroll={{ x: "max-content" }}
            pagination={false}
            dataSource={info.data?.apiKeys ?? []}
            locale={{ emptyText: <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="尚未创建项目开放 API 密钥" /> }}
            columns={[
              { title: "名称", dataIndex: "name", render: (v) => <Text strong>{v}</Text> },
              { title: "密钥前缀", dataIndex: "key_prefix", render: (v) => <Text code>{v}</Text> },
              { title: "最近调用", dataIndex: "last_used_at", render: (v) => (v ? fmtTime(v) : "未使用") },
              { title: "创建时间", dataIndex: "created_at", render: fmtTime },
              {
                title: "操作",
                align: "right",
                render: (_, r: any) =>
                  editable && (
                    <Button
                      size="small"
                      type="link"
                      danger
                      icon={<DeleteOutlined />}
                      onClick={() =>
                        confirmDanger("确定撤销该密钥？撤销后调用方将立即失效。", () =>
                          run(() => del(`/projects/${projectId}/api-keys/${r.id}`), "已撤销").then(info.reload),
                        )
                      }
                    >
                      撤销
                    </Button>
                  ),
              },
            ]}
          />

          <Descriptions size="small" column={1} bordered style={{ marginTop: 18 }} title="开放 API 端点速查">
            <Descriptions.Item label="同步客户/订单快照">
              <Text code copyable style={{ wordBreak: "break-all" }}>{`POST ${origin}/api/open/v1/contacts/sync`}</Text>
            </Descriptions.Item>
            <Descriptions.Item label="查询客户历史会话">
              <Text code copyable style={{ wordBreak: "break-all" }}>{`GET ${origin}/api/open/v1/conversations?externalUserId=10086`}</Text>
            </Descriptions.Item>
            <Descriptions.Item label="外部系统创建/查工单">
              <Text code copyable style={{ wordBreak: "break-all" }}>{`POST / GET ${origin}/api/open/v1/tickets`}</Text>
            </Descriptions.Item>
          </Descriptions>
        </Card>

        {/* 3. 标准接口协议参考 */}
        <Card
          title="标准回调 JSON 协议参考（可复制给 AI 编程助手快速生成后端路由）"
          extra={
            <Button
              size="small"
              icon={<CopyOutlined />}
              onClick={() => navigator.clipboard.writeText(CUSTOMER_CONTEXT_SPEC).then(() => toast.ok("已复制接口协议"))}
            >
              复制协议
            </Button>
          }
        >
          <pre
            style={{
              margin: 0,
              padding: 16,
              background: "#0b1120",
              color: "#e2e8f0",
              borderRadius: 10,
              fontSize: 12.5,
              lineHeight: 1.65,
              overflowX: "auto",
            }}
          >
            <code>{CUSTOMER_CONTEXT_SPEC}</code>
          </pre>
        </Card>
      </Space>

      <Modal open={keyOpen} onCancel={() => setKeyOpen(false)} onOk={createKey} title="生成项目开放 API 密钥" okText="立即生成" destroyOnHidden>
        <Form layout="vertical">
          <Form.Item label="密钥名称 / 用途" extra="例如：订单中心同步服务、CRM 定时任务">
            <Input value={keyName} onChange={(e) => setKeyName(e.target.value)} placeholder="请输入密钥名称" />
          </Form.Item>
        </Form>
      </Modal>

      <Modal
        open={!!createdKey}
        onCancel={() => setCreatedKey(null)}
        footer={[
          <Button
            key="copy"
            type="primary"
            icon={<CopyOutlined />}
            onClick={() => createdKey && navigator.clipboard.writeText(createdKey).then(() => toast.ok("已复制明文密钥"))}
          >
            复制完整密钥
          </Button>,
          <Button key="ok" onClick={() => setCreatedKey(null)}>
            我已保存
          </Button>,
        ]}
        title={
          <Space>
            <CheckCircleOutlined style={{ color: "#10b981" }} />
            <span>API 密钥已生成（仅展示一次）</span>
          </Space>
        }
      >
        <Alert
          type="warning"
          showIcon
          message="出于安全考虑，关闭弹窗后将无法再次查看完整明文密钥，请妥善保存。"
          style={{ marginBottom: 14 }}
        />
        <Paragraph copyable code style={{ padding: 12, background: "#f8fafc", borderRadius: 8, wordBreak: "break-all" }}>
          {createdKey}
        </Paragraph>
      </Modal>
    </PageContainer>
  );
}
