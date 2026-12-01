import { useEffect, useState } from "react";
import { Link } from "react-router";
import { ArrowRightOutlined, CopyOutlined, MessageOutlined, SearchOutlined } from "@ant-design/icons";
import { Button, Input, Segmented, Space, Tag, Typography } from "antd";
import { InquiryModal, PublicFooter, PublicHeader, type InquiryType } from "../components/public-shell";
import { useI18n } from "../i18n";
import { usePageSeo } from "../lib/seo";
import { toast } from "../ui";

const { Title, Paragraph, Text } = Typography;

type BiText = { zh: string; en: string };
const pick = (b: BiText, isEn: boolean) => (isEn ? b.en : b.zh);

const DOC_SECTIONS: { id: string; title: BiText }[] = [
  { id: "quickstart", title: { zh: "1. 快速开始与接入路径", en: "1. Quick Start & Onboarding" } },
  { id: "widget-sdk", title: { zh: "2. 网页浮窗、JS SDK 与图片传输", en: "2. Web Widget, JS SDK & Images" } },
  { id: "hmac-auth", title: { zh: "3. 访客身份签名 (HMAC-SHA256)", en: "3. Visitor Auth (HMAC-SHA256)" } },
  { id: "mcp-server", title: { zh: "4. 远程 MCP Server 规范", en: "4. Remote MCP Server Spec" } },
  { id: "openapi", title: { zh: "5. OpenAPI 3.0 业务接口规范", en: "5. OpenAPI 3.0 Tool Integration" } },
  { id: "skills", title: { zh: "6. Agent Skills 编排规范", en: "6. Agent Skills (SKILL.md)" } },
  { id: "webhooks", title: { zh: "7. 实时运营告警 Webhook", en: "7. Real-Time Alert Webhooks" } },
  { id: "business-api", title: { zh: "8. 客户与订单业务 API 对接", en: "8. Customer & Order Business API" } },
  { id: "desk-sla", title: { zh: "9. 客服工作台、SLA 工单与 CSAT", en: "9. Agent Desk, SLA Tickets & CSAT" } },
  { id: "self-host", title: { zh: "10. 私有化部署与 Nginx 配置", en: "10. Self-Hosting & Nginx Setup" } },
];

const HMAC_EXAMPLES: Record<string, { title: string; code: string }> = {
  nodejs: {
    title: "Node.js (Express / Hono / Next.js)",
    code: `import crypto from "node:crypto";

// Compute signature on your backend (never expose LINGDA_IDENTITY_SECRET to the browser)
const hash = crypto
  .createHmac("sha256", process.env.LINGDA_IDENTITY_SECRET!)
  .update(String(currentUser.id))
  .digest("hex");

// Call in the browser after user sign-in
window.LingDa?.identify({
  id: String(currentUser.id),
  name: currentUser.name,
  email: currentUser.email,
  hash,
});`,
  },
  python: {
    title: "Python (FastAPI / Flask / Django)",
    code: `import hmac, hashlib, os

def sign_lingda_visitor(user_id: str) -> str:
    secret = os.environ["LINGDA_IDENTITY_SECRET"].encode("utf-8")
    return hmac.new(secret, str(user_id).encode("utf-8"), hashlib.sha256).hexdigest()`,
  },
  php: {
    title: "PHP 8 (Laravel / ThinkPHP)",
    code: `<?php
$secret = getenv('LINGDA_IDENTITY_SECRET');
$hash = hash_hmac('sha256', (string)$currentUser->id, $secret);`,
  },
  go: {
    title: "Go (net/http / Gin)",
    code: `mac := hmac.New(sha256.New, []byte(os.Getenv("LINGDA_IDENTITY_SECRET")))
mac.Write([]byte(userID))
hash := hex.EncodeToString(mac.Sum(nil))`,
  },
};

function CodeBlock({ title, code, copyLabel, copiedMsg }: { title: string; code: string; copyLabel: string; copiedMsg: string }) {
  return (
    <div className="ld-code-win" style={{ margin: "14px 0 22px", borderRadius: 12 }}>
      <div className="ld-code-bar" style={{ padding: "8px 14px" }}>
        <Text style={{ color: "#94a3b8", fontSize: 12.5, fontFamily: "ui-monospace, monospace" }}>{title}</Text>
        <Button
          size="small"
          ghost
          icon={<CopyOutlined />}
          onClick={() => navigator.clipboard.writeText(code).then(() => toast.ok(copiedMsg))}
        >
          {copyLabel}
        </Button>
      </div>
      <pre
        style={{
          margin: 0,
          padding: "14px 16px",
          fontSize: 13,
          lineHeight: 1.65,
          color: "#e2e8f0",
          overflowX: "auto",
          fontFamily: "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace",
        }}
      >
        <code>{code}</code>
      </pre>
    </div>
  );
}

export function DocsPage() {
  const { isEn, t } = useI18n();
  const [activeId, setActiveId] = useState("quickstart");
  const [tocQuery, setTocQuery] = useState("");
  const [hmacLang, setHmacLang] = useState("nodejs");
  const [inquiryOpen, setInquiryOpen] = useState(false);
  const [inquiryType, setInquiryType] = useState<InquiryType>("demo");

  usePageSeo({
    title: t(
      "开发者接入中心 · 灵答 LingDa — 网页浮窗 SDK、MCP 与 OpenAPI 文档",
      "Developer Docs · LingDa — Web Widget SDK, Remote MCP & OpenAPI",
    ),
    description: t(
      "灵答 LingDa 官方开发者文档：涵盖一行脚本接入多语言网页浮窗、HMAC-SHA256 访客身份验签、远程 MCP Server、OpenAPI 3.0 业务接口、Agent Skills、运营 Webhook 与 Docker 私有化部署。",
      "Official LingDa integration docs: 5-language widget SDK, HMAC-SHA256 visitor auth, remote MCP, OpenAPI 3.0 tools, Agent Skills, webhooks, and Docker private deployment.",
    ),
    canonicalPath: "/docs",
  });

  useEffect(() => {
    window.scrollTo(0, 0);
  }, []);

  const openInquiry = (type: InquiryType = "demo") => {
    setInquiryType(type);
    setInquiryOpen(true);
  };

  const jumpTo = (id: string) => {
    setActiveId(id);
    document.getElementById(id)?.scrollIntoView({ behavior: "smooth" });
  };

  const visibleSections = DOC_SECTIONS.filter(
    (s) => !tocQuery.trim() || pick(s.title, isEn).toLowerCase().includes(tocQuery.trim().toLowerCase()),
  );
  const activeHmac = HMAC_EXAMPLES[hmacLang] ?? HMAC_EXAMPLES.nodejs;
  const copyLabel = t("复制", "Copy");
  const copiedMsg = t("已复制代码", "Copied to clipboard");

  return (
    <div style={{ background: "#f8fafc", minHeight: "100%" }}>
      <PublicHeader onOpenInquiry={openInquiry} />

      <div style={{ background: "#ffffff", borderBottom: "1px solid #e2e8f0", padding: "36px 0 32px" }}>
        <div className="ld-home-container">
          <Tag color="indigo" style={{ borderRadius: 6, marginBottom: 10 }}>
            Developer Documentation
          </Tag>
          <Title level={1} style={{ margin: "0 0 10px", fontSize: 30, fontWeight: 700, color: "#0f172a" }}>
            {t("灵答 LingDa 开发者接入与运营中心", "LingDa Developer & Integration Hub")}
          </Title>
          <Paragraph style={{ color: "#475569", fontSize: 15.5, maxWidth: 740, margin: "0 0 18px" }}>
            {t(
              "涵盖网页浮窗 SDK（含图片/截图收发）、多语言 HMAC-SHA256 身份验签、远程 MCP 服务（Streamable HTTP）、OpenAPI 3.0 导入、Agent Skills 编排、SLA 客服工作台以及私有化生产部署指南。",
              "Covers the 5-language expandable widget SDK, HMAC-SHA256 visitor authentication, remote MCP (Streamable HTTP), OpenAPI 3.0 specs, Agent Skills, SLA ticketing, and Docker private deployment.",
            )}
          </Paragraph>
          <Space wrap size={12}>
            <Link to="/console">
              <Button type="primary" className="ld-btn-primary-dark" icon={<ArrowRightOutlined />} iconPosition="end">
                {t("进入控制台获取渠道密钥", "Open Console & Get Keys")}
              </Button>
            </Link>
            <Button icon={<MessageOutlined />} onClick={() => (window as any).LingDa?.open?.()}>
              {t("在线咨询 AI 技术顾问", "Ask Live AI Advisor")}
            </Button>
            <Button onClick={() => openInquiry("custom")}>{t("申请企业对接支持", "Request Integration Help")}</Button>
          </Space>
        </div>
      </div>

      <div className="ld-home-container">
        <div className="ld-doc-layout">
          <aside className="ld-doc-sidebar">
            <Input
              allowClear
              size="small"
              prefix={<SearchOutlined style={{ color: "#94a3b8" }} />}
              placeholder={t("筛选文档章节...", "Filter sections...")}
              value={tocQuery}
              onChange={(e) => setTocQuery(e.target.value)}
              style={{ marginBottom: 10 }}
            />
            <Text strong style={{ display: "block", padding: "4px 12px 8px", fontSize: 12.5, color: "#64748b" }}>
              {t("文档目录", "Contents")}
            </Text>
            {visibleSections.map((s) => (
              <div
                key={s.id}
                className={`ld-doc-nav-item${activeId === s.id ? " active" : ""}`}
                onClick={() => jumpTo(s.id)}
              >
                {pick(s.title, isEn)}
              </div>
            ))}
          </aside>

          <main className="ld-doc-content">
            <h2 id="quickstart">{pick(DOC_SECTIONS[0].title, isEn)}</h2>
            <p>
              {t(
                "在灵答控制台创建团队与项目后，支持从极速向导或场景模板一键初始化客服、知识库与网页浮窗，只需 4 步即可上线具备真实业务办理能力的企业 AI 客服：",
                "Create a team and launch via the 30-second Quick-Start Wizard or industry templates—go live with full RAG and API tools in 4 steps:",
              )}
            </p>
            <ol>
              <li>
                <strong>{t("准备模型与知识库", "Configure Models & Knowledge Base")}</strong>：
                {t(
                  "使用平台内置模型，或在团队「模型」中绑定自有 API Key（BYOK）；上传 PDF/Word/Markdown/CSV 文档或抓取官网页面至知识库（支持每天/每周自动重抓更新）。",
                  "Use built-in models or bind your own provider API keys (BYOK). Upload PDF/Word/Markdown/CSV files or crawl website URLs with optional scheduled auto-sync.",
                )}
              </li>
              <li>
                <strong>{t("接入业务工具与 SOP", "Attach Tools & Agent Skills")}</strong>：
                {t(
                  "在「工具 / MCP」接入只读或业务执行接口（支持远程 MCP、OpenAPI 3.0 与工单/订单查询内置工具），在「Skills」创建标准服务流程模板。",
                  "Connect remote MCP servers, OpenAPI 3.0 specs, and built-in ticket/CRM tools, then define modular SOPs under Skills.",
                )}
              </li>
              <li>
                <strong>{t("创建 AI 客服并调试", "Create & Test Your AI Agent")}</strong>：
                {t(
                  "选择行业模板配置提示词、头像、5 语言翻译与快捷问题（按 ⌘S / Ctrl+S 保存），在内置 Playground 实测工具调用。",
                  "Set your prompt, avatar, 5-language overrides, and quick replies, then verify tool invocations inside the live Playground.",
                )}
              </li>
              <li>
                <strong>{t("嵌入网站或接入企微 / 邮件", "Deploy Widget, WeCom, or Email")}</strong>：
                {t(
                  "复制网页浮窗 <script> 代码到网站 HTML、接入公众号/企业微信/邮件工单，或复制「全栈 AI 接入提示词」交给 Cursor / Claude Code 自动集成。",
                  "Paste the widget <script> snippet into your site, connect Email/WeChat channels, or export the AI Integration Prompt for Cursor / Claude Code.",
                )}
              </li>
            </ol>

            <h2 id="widget-sdk">{pick(DOC_SECTIONS[1].title, isEn)}</h2>
            <p>
              {t(
                "将如下脚本置于网站 HTML 的 </body> 标签之前即可自动初始化可拖拽悬浮客服按钮（异步加载，不阻塞首屏）。支持 5 语言切换、主动营销弹窗规则、Ctrl+V 粘贴截图与 CSAT 评分：",
                "Place this async snippet before </body> to render the draggable 5-language support widget with proactive triggers, Ctrl+V image upload, and CSAT ratings:",
              )}
            </p>
            <CodeBlock
              title={t("HTML 嵌入代码", "HTML Embed Snippet")}
              copyLabel={copyLabel}
              copiedMsg={copiedMsg}
              code={`<script
  src="https://kf.keorigin.com/widget.js"
  data-channel="ch_your_public_key"
  async
></script>`}
            />
            <h3>{t("前端全局对象 window.LingDa API", "Global window.LingDa JavaScript API")}</h3>
            <table className="ld-doc-table">
              <thead>
                <tr>
                  <th>{t("方法", "Method")}</th>
                  <th>{t("参数说明", "Arguments")}</th>
                  <th>{t("用途", "Description")}</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td><code>LingDa.open()</code></td>
                  <td>{t("无", "None")}</td>
                  <td>{t("程序化展开客服对话窗口", "Open the chat widget programmatically")}</td>
                </tr>
                <tr>
                  <td><code>LingDa.close()</code></td>
                  <td>{t("无", "None")}</td>
                  <td>{t("收起对话窗口，保留浮窗入口图标", "Minimize chat window while keeping launcher")}</td>
                </tr>
                <tr>
                  <td><code>LingDa.hide()</code> / <code>show()</code></td>
                  <td>{t("无", "None")}</td>
                  <td>{t("在特定路由动态隐藏或重新显示浮窗按钮", "Hide or show launcher on specific routes")}</td>
                </tr>
                <tr>
                  <td><code>LingDa.setLang(lang)</code></td>
                  <td><code>"zh-CN" | "en" | "zh-TW" | "ja" | "ko"</code></td>
                  <td>{t("与宿主网页联动切换浮窗界面与欢迎语语言", "Sync widget UI & welcome language dynamically")}</td>
                </tr>
                <tr>
                  <td><code>LingDa.identify(user)</code></td>
                  <td><code>{`{ id, name?, email?, phone?, hash }`}</code></td>
                  <td>{t("传入后端签发的 HMAC-SHA256 签名，绑定登录访客身份", "Bind authenticated visitor using server HMAC-SHA256 hash")}</td>
                </tr>
              </tbody>
            </table>

            <h2 id="hmac-auth">{pick(DOC_SECTIONS[2].title, isEn)}</h2>
            <p>
              {t(
                "为防止前端伪造用户 ID 查询他人订单或工单数据，灵答强制校验 hash 签名。身份验证密钥（Identity Secret）仅可在服务端计算摘要，严禁暴露在浏览器或公开仓库中：",
                "To prevent client spoofing, LingDa validates an HMAC-SHA256 hash before associating a visitor with customer records. Never expose your Identity Secret in frontend code:",
              )}
            </p>
            <div style={{ margin: "10px 0 8px" }}>
              <Segmented
                value={hmacLang}
                onChange={(v) => setHmacLang(String(v))}
                options={[
                  { value: "nodejs", label: "Node.js" },
                  { value: "python", label: "Python" },
                  { value: "php", label: "PHP" },
                  { value: "go", label: "Go" },
                ]}
              />
            </div>
            <CodeBlock title={activeHmac.title} code={activeHmac.code} copyLabel={copyLabel} copiedMsg={copiedMsg} />

            <h2 id="mcp-server">{pick(DOC_SECTIONS[3].title, isEn)}</h2>
            <p>
              {t(
                "灵答支持遵循 Model Context Protocol 的远程 HTTP（Streamable HTTP）服务端。AI 客服触发业务意图时将携带加密鉴权头实时调用，并将结果纳入推理上下文：",
                "LingDa natively connects to remote Model Context Protocol servers over Streamable HTTP POST with encrypted credentials:",
              )}
            </p>
            <ul>
              <li><strong>{t("传输协议", "Transport")}</strong>：{t("标准 HTTP/HTTPS POST 端点", "Standard HTTPS POST endpoint")}（<code>https://api.example.com/api/lingda/mcp</code>）</li>
              <li><strong>{t("鉴权方式", "Authentication")}</strong>：{t("Bearer Token 或自定义 Header，服务端 AES-256-GCM 密文存储", "Bearer Token or custom headers encrypted with AES-256-GCM")}</li>
              <li><strong>{t("网络安全", "SSRF Defense")}</strong>：{t("内置内网 IP 段探测拦截，目标地址需可公网解析", "Private/loopback IP ranges are automatically blocked")}</li>
            </ul>

            <h2 id="openapi">{pick(DOC_SECTIONS[4].title, isEn)}</h2>
            <p>
              {t(
                "已有 RESTful 接口可直接导入 OpenAPI 3.0 JSON/YAML 文档，平台自动解析路径与参数 Schema 注册为客服工具：",
                "Import existing REST APIs directly via OpenAPI 3.0 JSON/YAML specs — LingDa generates callable tool schemas automatically:",
              )}
            </p>
            <CodeBlock
              title={t("最小可用 OpenAPI 3.0 片段示例", "Minimal OpenAPI 3.0 Example")}
              copyLabel={copyLabel}
              copiedMsg={copiedMsg}
              code={`{
  "openapi": "3.0.3",
  "info": { "title": "Order Lookup Service", "version": "1.0.0" },
  "servers": [{ "url": "https://api.example.com" }],
  "paths": {
    "/v1/orders/{orderNo}": {
      "get": {
        "operationId": "getOrderDetail",
        "summary": "Query live fulfillment and shipping status by orderNo",
        "parameters": [
          { "name": "orderNo", "in": "path", "required": true, "schema": { "type": "string" } }
        ]
      }
    }
  }
}`}
            />

            <h2 id="skills">{pick(DOC_SECTIONS[5].title, isEn)}</h2>
            <p>
              {t(
                "Agent Skills 采用按需加载机制，仅在命中相关服务意图时注入完整 SOP 指令，兼顾合规准确率与 Token 成本：",
                "Agent Skills use progressive disclosure — full SOP instructions are loaded only when a visitor's intent matches the skill description:",
              )}
            </p>
            <CodeBlock
              title="aftersales-refund.md"
              copyLabel={copyLabel}
              copiedMsg={copiedMsg}
              code={`---
name: aftersales-refund
description: Handle refund policies, return requests, and tracking inquiries
---

# Return & Refund Playbook
1. Verify orderNo and current delivery status using get_customer_business_context or MCP tools.
2. Follow the 7-day return eligibility policy stored in the knowledge base.
3. Call create_ticket when human follow-up is required and share the TK- number.
4. Escalate immediately via handoff_to_human for disputes or high-value refunds.`}
            />

            <h2 id="webhooks">{pick(DOC_SECTIONS[6].title, isEn)}</h2>
            <p>
              {t(
                "支持飞书、钉钉、企业微信群机器人及自定义 HTTP Webhook，实时推送以下运营事件：",
                "Receive real-time alerts in Feishu, DingTalk, WeCom, or custom HTTP webhooks for:",
              )}
            </p>
            <ul>
              <li><code>handoff</code>: {t("访客申请转人工、AI 转接或官网预约新线索", "Human handoff requests or website inquiry leads")}</li>
              <li><code>ticket</code>: {t("AI、邮件入站或坐席新建服务工单", "New support tickets created via AI, email inbound, or agents")}</li>
              <li><code>contact</code>: {t("AI 自动收集访客联系方式与客户档案", "Visitor contact info captured by AI")}</li>
              <li><code>negative_feedback</code>: {t("访客点踩差评反馈（可直接进入待优化差评问答闭环治理）", "Downvoted AI responses queued for FAQ remediation")}</li>
            </ul>
            <CodeBlock
              title={t("Webhook JSON 推送体示例", "Webhook JSON Payload")}
              copyLabel={copyLabel}
              copiedMsg={copiedMsg}
              code={`{
  "event": "handoff",
  "projectId": "uuid",
  "title": "Human Agent Handoff Requested",
  "lines": [
    "Visitor: Alex Chen",
    "Assignee: Sarah Lin",
    "Reason: Enterprise annual contract review"
  ],
  "timestamp": "2026-11-28T10:00:00.000Z"
}`}
            />

            <h2 id="business-api">{pick(DOC_SECTIONS[7].title, isEn)}</h2>
            <p>
              {t(
                "支持通过 Pull 回调或 Open API Push (/api/open/v1/*) 将客户等级、余额、近期订单与物流单号直接展示在工作台右侧 360° 客户面板及 AI 工具上下文中：",
                "Sync customer tiers, balances, and recent orders into the Desk 360° sidebar and get_customer_business_context tool via Pull webhooks or Push Open API:",
              )}
            </p>
            <CodeBlock
              title={t("主动同步客户资料与订单快照 (/api/open/v1/contacts/sync)", "Sync Customer & Order Context (/api/open/v1/contacts/sync)")}
              copyLabel={copyLabel}
              copiedMsg={copiedMsg}
              code={`curl -X POST "https://kf.keorigin.com/api/open/v1/contacts/sync" \\
  -H "Authorization: Bearer ldk_your_project_key" \\
  -H "Content-Type: application/json" \\
  -d '{
    "externalUserId": "10086",
    "name": "Alex Chen",
    "phone": "+1-555-0199",
    "tier": "Enterprise VIP",
    "orders": [
      { "orderNo": "20261126001", "title": "Annual SaaS Plan", "status": "Shipped", "amount": "$499.00" }
    ]
  }'`}
            />

            <h2 id="desk-sla">{pick(DOC_SECTIONS[8].title, isEn)}</h2>
            <ul>
              <li><strong>{t("ACD 智能路由", "ACD Smart Routing")}</strong>：{t("转人工时自动优先分配给在线且活跃接待量最少的坐席，支持工作日营业时段检测。", "Routes handoffs automatically to the least-busy online agent and respects configured business hours.")}</li>
              <li><strong>{t("工单 SLA 时效", "SLA Deadlines")}</strong>：{t("紧急 2h · 高 8h · 普通 24h · 低 72h，支持批量流转与 CSV 导出。", "Urgent 2h, High 8h, Normal 24h, Low 72h with bulk updates & CSV export.")}</li>
              <li><strong>{t("问答质量治理闭环", "Feedback Quality Loop")}</strong>：{t("项目概览汇总低分差评回答，坐席可修正并一键沉淀入指定 FAQ 知识库。", "Inspect downvoted replies and promote corrected answers straight into your FAQ knowledge base.")}</li>
            </ul>

            <h2 id="self-host">{pick(DOC_SECTIONS[9].title, isEn)}</h2>
            <p>
              {t(
                "全栈容器化部署（PostgreSQL 16 + pgvector、Redis 7、Node.js 22），推荐反向代理配置如下：",
                "Containerized architecture (PostgreSQL 16 + pgvector, Redis 7, Node.js 22). Recommended Nginx reverse proxy config:",
              )}
            </p>
            <CodeBlock
              title={t("Nginx 生产反向代理配置", "Nginx Reverse Proxy Configuration")}
              copyLabel={copyLabel}
              copiedMsg={copiedMsg}
              code={`server {
  listen 443 ssl http2;
  server_name kf.example.com;
  client_max_body_size 25m;

  location / {
    proxy_pass http://127.0.0.1:19501;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_buffering off;
    proxy_cache off;
    proxy_read_timeout 3600s;
  }
}`}
            />
          </main>
        </div>
      </div>

      <PublicFooter onOpenInquiry={openInquiry} />
      <InquiryModal open={inquiryOpen} defaultType={inquiryType} onClose={() => setInquiryOpen(false)} />
    </div>
  );
}
