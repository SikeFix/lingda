import { useEffect, useState } from "react";
import { Link } from "react-router";
import {
  ApiOutlined,
  ArrowRightOutlined,
  AuditOutlined,
  BellOutlined,
  BookOutlined,
  CalendarOutlined,
  CheckCircleOutlined,
  CheckOutlined,
  CloudServerOutlined,
  CodeOutlined,
  CopyOutlined,
  CustomerServiceOutlined,
  DatabaseOutlined,
  KeyOutlined,
  LockOutlined,
  MessageOutlined,
  MinusOutlined,
  RobotOutlined,
  SafetyCertificateOutlined,
  SendOutlined,
  ThunderboltOutlined,
  ToolOutlined,
  UserSwitchOutlined,
} from "@ant-design/icons";
import { Avatar, Button, Card, Col, Collapse, Grid, Row, Segmented, Space, Steps, Tag, Typography } from "antd";
import { InquiryModal, PublicFooter, PublicHeader, type InquiryType } from "../components/public-shell";
import { useI18n } from "../i18n";
import { usePageSeo } from "../lib/seo";
import { useSession } from "../session";
import { fmtNum, toast } from "../ui";

const { Title, Paragraph, Text } = Typography;

type Plan = {
  id: string;
  name: string;
  price_fen: number;
  period_days: number;
  monthly_tokens: number;
  max_projects: number;
  features: string[];
};

type BiText = { zh: string; en: string };
const pick = (b: BiText, isEn: boolean) => (isEn ? b.en : b.zh);

const DEMO_SCENES = [
  {
    key: "order",
    label: { zh: "电商订单履约", en: "E-commerce Order" },
    channel: { zh: "订单售后通道 · 已验签客户", en: "Order Support · Verified Customer" },
    user: {
      zh: "您好，请帮我查询订单 20261126001 的当前物流进度，顺便申请开具电子普票。",
      en: "Hi, can you check shipment status for order 20261126001 and issue a digital invoice?",
    },
    tool: "MCP · lookup_order · 186ms · 200 OK",
    kbTag: { zh: "知识库溯源：发票开具规则 v2.4", en: "KB Source: Invoicing Policy v2.4" },
    reply: {
      zh: "已为您核实订单 20261126001：货物已于今日 10:12 从杭州仓发出（顺丰 SF1092****），预计明日 14:00 前送达。订单已签收或发货后即可自助开具电子发票，请确认接收邮箱或开票抬头。",
      en: "Verified order 20261126001: dispatched at 10:12 today from our Hangzhou hub (SF1092****), ETA tomorrow 14:00. You can request your digital invoice immediately—please confirm your recipient email or billing title.",
    },
    chips: [
      { zh: "登记开票邮箱", en: "Submit Invoice Email" },
      { zh: "变更收货地址", en: "Update Address" },
      { zh: "转人工坐席", en: "Talk to Human" },
    ],
  },
  {
    key: "saas",
    label: { zh: "SaaS 计费与排障", en: "SaaS Billing & Docs" },
    channel: { zh: "官网顾问通道 · 开发者咨询", en: "Developer Advisor · Live Website" },
    user: {
      zh: "我们后台已经购买了 OpenAI 与 DeepSeek 企业 Key，接入后平台 Token 额度怎么计算？",
      en: "We already have enterprise OpenAI and DeepSeek API keys. How does BYOK quota billing work?",
    },
    tool: { zh: "知识库 · kb_search · 94ms · 命中 3 条", en: "Knowledge · kb_search · 94ms · 3 hits" },
    kbTag: { zh: "知识库溯源：灵答计费与 BYOK 说明", en: "KB Source: Billing & BYOK Guide" },
    reply: {
      zh: "灵答支持团队自有模型 API Key（BYOK）。您在「模型」管理中绑定自有 Key 并将客服切换至对应模型后，对话产生的 Token 由您的模型账户直接结算，不扣减平台套餐额度。",
      en: "LingDa supports Bring Your Own Key (BYOK). Once you bind your own API key under Team Models and assign it to an agent, all inference tokens are billed directly by your provider with zero platform quota deduction.",
    },
    chips: [
      { zh: "查看模型兼容列表", en: "Supported Models" },
      { zh: "接入 OpenAPI 文档", en: "OpenAPI Docs" },
      { zh: "预约架构师演示", en: "Book Architect Demo" },
    ],
  },
  {
    key: "enterprise",
    label: { zh: "企业商机建单", en: "Enterprise Lead" },
    channel: { zh: "大客户专线 · CRM 自动同步", en: "Enterprise Desk · CRM Sync" },
    user: {
      zh: "我们是连锁零售企业，日均咨询约 5000 条，希望私有化部署并对接内部 ERP。",
      en: "We run a retail chain with ~5,000 daily tickets and need private deployment plus ERP integration.",
    },
    tool: { zh: "Skill · enterprise-lead & collect_contact · 完成", en: "Skill · enterprise-lead & collect_contact · Done" },
    kbTag: { zh: "SOP 执行：企业大客户售前建单规范", en: "SOP: Enterprise Presales Lead Flow" },
    reply: {
      zh: "灵答支持 Docker / Kubernetes 私有化交付及内网 vLLM/Ollama 模型直连。已为您匹配零售行业解决方案档案，您可点击下方补充联系信息或直接提交演示预约，架构师将在 1 个工作日内提供部署评估。",
      en: "LingDa supports full Docker / Kubernetes private delivery and internal vLLM / Ollama models. I have matched your retail profile—share your contact details or book a demo below, and our solutions architect will respond within 1 business day.",
    },
    chips: [
      { zh: "预约私有化演示", en: "Book Private Demo" },
      { zh: "查看安全架构", en: "Security Architecture" },
      { zh: "了解企业定制报价", en: "Custom Pricing" },
    ],
  },
];

const LIVE_SHOWCASE = [
  { name: "流光 Lumora", enName: "Lumora", role: { zh: "3D 光影相册", en: "3D Photo App" }, url: "https://lumora.keorigin.com", color: "#8B5CF6" },
  { name: "这次能过", enName: "PassThisTime", role: { zh: "英语四六级备考", en: "CET-4/6 Prep" }, url: "https://english.keorigin.com", color: "#F59E0B" },
  { name: "软软岛 Squishle", enName: "Squishle", role: { zh: "解压休闲工具", en: "Cozy Relaxation" }, url: "https://squishle.keorigin.com", color: "#FB7185" },
  { name: "瓶瓶 PingPing", enName: "PingPing", role: { zh: "护肤成分搭配", en: "Skincare Tracker" }, url: "https://pingping.keorigin.com", color: "#3B82F6" },
  { name: "腕上英雄", enName: "WristHero", role: { zh: "Apple Watch 游戏", en: "Watch RPG" }, url: "https://wristhero.keorigin.com", color: "#EA580C" },
  { name: "腕力制造", enName: "WristWare", role: { zh: "手表体感合集", en: "Motion Games" }, url: "https://wristware.keorigin.com", color: "#E11D48" },
  { name: "科原云课堂", enName: "Keorigin Course", role: { zh: "在线课程平台", en: "Course Platform" }, url: "https://course.keorigin.com", color: "#2563EB" },
];

const FEATURES = [
  {
    icon: <MessageOutlined />,
    tag: { zh: "多端渠道", en: "Omnichannel" },
    title: { zh: "可放大网页浮窗与独立聊天页", en: "5-Language Expandable Web Widget" },
    desc: {
      zh: "一行异步脚本嵌入企业官网或业务后台，支持桌面端 440px / 780px 宽屏切换、5 语言自适应、长按拖拽停靠及 HMAC-SHA256 访客验签。",
      en: "One async script embeds a responsive chat widget with 440px/780px view modes, 5-language switching, drag-and-dock positioning, and HMAC-SHA256 visitor verification.",
    },
  },
  {
    icon: <ApiOutlined />,
    tag: { zh: "实时执行", en: "Real-Time Tools" },
    title: { zh: "MCP 与 OpenAPI 业务接口直连", en: "Remote MCP & OpenAPI 3.0 Execution" },
    desc: {
      zh: "支持远程 MCP 服务（Streamable HTTP）与 OpenAPI 3.0 文档自动解析，让 AI 客服直接查询订单、核验权益、创建售后工单。",
      en: "Connect remote MCP servers (Streamable HTTP) and OpenAPI 3.0 specs so AI agents can check orders, verify plans, and open tickets in real time.",
    },
  },
  {
    icon: <BookOutlined />,
    tag: { zh: "混合检索引擎", en: "Hybrid RAG" },
    title: { zh: "企业知识库向量 + 关键词双路召回", en: "Vector + Keyword Knowledge Retrieval" },
    desc: {
      zh: "支持 PDF / Word / Markdown 批量上传、网页抓取与结构化 FAQ 录入，结合 pgvector 向量检索与关键词精排，回答严谨可溯源。",
      en: "Ingest PDF, Word, Markdown, web crawls, and structured FAQs with pgvector semantic recall and keyword reranking for grounded, source-cited answers.",
    },
  },
  {
    icon: <RobotOutlined />,
    tag: { zh: "标准编排", en: "Standard SOP" },
    title: { zh: "Agent Skills 标准化业务流程", en: "Agent Skills Service Orchestration" },
    desc: {
      zh: "基于 SKILL.md 规范按需加载退换货、报价审批、线索登记等服务 SOP，仅在命中意图时注入上下文，兼顾合规性与推理成本。",
      en: "Load standardized SKILL.md SOPs on demand for refunds, approvals, or lead capture—keeping policy compliance high and token cost low.",
    },
  },
  {
    icon: <UserSwitchOutlined />,
    tag: { zh: "人机协同", en: "Human Desk" },
    title: { zh: "坐席工作台与智能回复辅助", en: "Desktop & Mobile Agent Desk" },
    desc: {
      zh: "疑难与高客诉会话一键转人工，全端适配手机与桌面工作台，支持实时接管、生成 AI 回复草稿、快捷话术与 SLA 工单。",
      en: "Escalate complex cases seamlessly to live agents across desktop and mobile card UIs with AI reply drafts, quick macros, and SLA ticket tracking.",
    },
  },
  {
    icon: <BellOutlined />,
    tag: { zh: "运营闭环", en: "Ops & CRM" },
    title: { zh: "客户线索 CRM 与实时告警推送", en: "Built-in CRM & Real-Time Alerts" },
    desc: {
      zh: "自动沉淀访客档案、来源 IP/语言环境与留资线索，智能定期归档闲置对话，并将转人工与差评实时推送飞书、钉钉或企微。",
      en: "Capture visitor profiles, locale context, and leads with CSV export, auto-archive stale threads, and stream handoff/CSAT alerts to Feishu, DingTalk, or WeCom.",
    },
  },
];

const SOLUTIONS = [
  {
    key: "ecommerce",
    label: { zh: "电商零售与新消费", en: "E-Commerce & Retail" },
    pain: {
      zh: "大促咨询并发激增、查单改地址反复转人工、退换货规则口径不一致。",
      en: "Traffic spikes during promotions, repetitive order lookups, and inconsistent refund policy replies.",
    },
    solution: {
      zh: "通过 MCP 直连订单与物流接口实时核验履约节点；结合售后退换货 Skill 与多维度 FAQ 知识库自动受理 80% 常规售后诉求。",
      en: "Query live order & shipping APIs via MCP and combine return-policy Skills with structured FAQs to resolve ~80% of post-sales inquiries automatically.",
    },
    tools: ["lookup_order (MCP)", "aftersales_policy (Skill)", "collect_contact_info", "transfer_to_human"],
    metrics: [
      { value: "78%+", label: { zh: "常规查单与售后自助解决率", en: "Self-service order resolution" } },
      { value: "< 1.2s", label: { zh: "高并发下首字流式响应时间", en: "First-token SSE latency" } },
      { value: "100%", label: { zh: "已登录会员订单越权拦截", en: "HMAC-verified order access" } },
    ],
    steps: [
      { zh: "访客输入订单号或自动通过 HMAC 验签绑定会员 ID", en: "Identify logged-in buyers automatically via signed HMAC tokens" },
      { zh: "AI 调用只读订单 MCP 工具核验签收状态与物流单号", en: "Invoke read-only MCP tools to fetch live carrier & fulfillment details" },
      { zh: "匹配退换货 Skill 规范输出指引，复杂赔付即时转人工坐席", en: "Apply return SOP Skills or escalate edge-case disputes to live agents" },
    ],
  },
  {
    key: "saas",
    label: { zh: "SaaS 软件与开发者工具", en: "SaaS & Developer Tools" },
    pain: {
      zh: "技术文档更新频繁、用户排障描述模糊、付费升级与工单分流效率低。",
      en: "Fast-changing docs, vague bug reports, and slow triage between billing and engineering.",
    },
    solution: {
      zh: "同步官网文档与更新日志至混合检索知识库，绑定 OpenAPI 账单与状态查询接口，辅助用户完成接口排查与订阅指引。",
      en: "Sync product docs and changelogs into hybrid RAG, bind OpenAPI status/billing endpoints, and guide users through auth debugging and upgrades.",
    },
    tools: ["kb_search (RAG)", "OpenAPI Endpoints", "AI Reply Drafts", "Webhook Alerts"],
    metrics: [
      { value: "65%↓", label: { zh: "研发与一线技术支持工单负荷", en: "Tier-1 engineering ticket reduction" } },
      { value: "10 s", label: { zh: "通过 AI 配置助手生成接入框架", en: "Bootstrap setup with AI Copilot" } },
      { value: "BYOK", label: { zh: "支持接入企业自有大模型 Key", en: "Bring Your Own LLM Key" } },
    ],
    steps: [
      { zh: "爬取产品帮助中心与 API 文档切片入库，实时更新口径", en: "Crawl help centers & API docs into vector + keyword chunks" },
      { zh: "准确返回接口鉴权、报错码排查步骤与可复制代码示例", en: "Provide accurate auth troubleshooting steps and copyable code examples" },
      { zh: "识别企业采购意向后自动收集联系方式并同步团队告警群", en: "Detect enterprise buying signals and sync leads straight to CRM & Slack/Feishu" },
    ],
  },
  {
    key: "education",
    label: { zh: "在线教育与知识付费", en: "EdTech & Courses" },
    pain: {
      zh: "夜间与周末咨询流失率高、课程体系繁多顾问难记忆、试听留资转化断层。",
      en: "After-hours visitor drop-off, complex course catalogs, and fragmented lead capture.",
    },
    solution: {
      zh: "24 小时在线承接官网与落地页流量，基于课程大纲知识库精准推荐班型，并在高意向节点引导留下手机/微信同步至 CRM。",
      en: "Engage learners 24/7 with syllabus-grounded recommendations and naturally capture qualified trial leads into the built-in CRM.",
    },
    tools: ["Course KB RAG", "course_consult (Skill)", "CRM Lead Sync", "CSV Export"],
    metrics: [
      { value: "24×7", label: { zh: "全天候无间断线索承接", en: "Always-on learner support" } },
      { value: "2.3×", label: { zh: "非工作时间有效留资转化提升", en: "Off-hours lead conversion lift" } },
      { value: "1 Click", label: { zh: "客户线索导出对接外部呼叫/SCRM", en: "One-click CSV export to CRM" } },
    ],
    steps: [
      { zh: "根据学员基础与目标匹配推荐课程体系并输出对比表格", en: "Recommend course tracks tailored to each learner's goals" },
      { zh: "遵循留资 Skill 话术自然收集学员称呼、电话与需求", en: "Collect contact preferences cleanly with onboarding Skills" },
      { zh: "线索实时写入 CRM 列表并推送班主任/销售飞书通知", en: "Notify admissions advisors immediately via team webhooks" },
    ],
  },
  {
    key: "b2b",
    label: { zh: "B2B 企业服务与制造", en: "B2B & Enterprise" },
    pain: {
      zh: "政企客户关注数据不出域、多产品线官网需统一管理、项目招投标文档检索难。",
      en: "Strict data-residency requirements, multi-brand portals, and dense technical RFP specs.",
    },
    solution: {
      zh: "多团队与多项目隔离架构统一纳管各产品线客服，支持私有化部署、自有模型零额度消耗，满足严苛安全与合规审计要求。",
      en: "Isolate every brand and product line cleanly with RBAC, self-hosted Docker/K8s delivery, internal LLM inference, and full audit logs.",
    },
    tools: ["Multi-Project Isolation", "vLLM / Ollama", "Audit Logs", "Dedicated SLA"],
    metrics: [
      { value: "RBAC", label: { zh: "团队 / 项目 / 角色三层权限隔离", en: "Team / project / role isolation" } },
      { value: "AES-256", label: { zh: "凭据全密文落盘 + SSRF 防护", en: "Encrypted secrets + SSRF guard" } },
      { value: "Private", label: { zh: "支持对公转账与增值税专用发票", en: "On-prem K8s & enterprise invoicing" } },
    ],
    steps: [
      { zh: "按产品线拆分为独立项目，各自配置专属知识库、工具与坐席队列", en: "Separate each business line into its own project, KB, and desk queue" },
      { zh: "内网私有模型与业务 API 通过加密通道调用，保障核心数据安全", en: "Route private vLLM / Ollama models and internal APIs over encrypted credentials" },
      { zh: "管理员通过项目数据看板与审计日志全局掌控服务满意度", en: "Monitor resolution analytics, CSAT trends, and compliance audit logs" },
    ],
  },
];

const SECURITY_ITEMS = [
  {
    icon: <LockOutlined />,
    title: { zh: "AES-256-GCM 凭据加密", en: "AES-256-GCM Credential Encryption" },
    desc: {
      zh: "团队自有大模型 API Key、MCP Bearer Token、Webhook 密钥及身份签名密钥均采用 AES-256-GCM 密文存储。",
      en: "Model API keys, MCP bearer tokens, webhook secrets, and HMAC keys are encrypted at rest with AES-256-GCM.",
    },
  },
  {
    icon: <DatabaseOutlined />,
    title: { zh: "多租户数据严格隔离", en: "Strict Multi-Tenant Isolation" },
    desc: {
      zh: "知识库向量索引、客户档案、对话流水与工具配置全链路绑定团队主键，支持成员细粒度 RBAC 权限控制。",
      en: "Vector indexes, CRM records, transcripts, and tool bindings are strictly scoped per team with granular RBAC.",
    },
  },
  {
    icon: <SafetyCertificateOutlined />,
    title: { zh: "HMAC-SHA256 访客验签", en: "HMAC-SHA256 Visitor Auth" },
    desc: {
      zh: "登录用户身份由业务方服务端签发 HMAC-SHA256 摘要，杜绝前端伪造用户 ID 查询他人敏感订单信息。",
      en: "Sign authenticated user IDs on your backend with HMAC-SHA256 to prevent client-side spoofing or cross-account leaks.",
    },
  },
  {
    icon: <CloudServerOutlined />,
    title: { zh: "SSRF 内网防护与限流", en: "SSRF Guard & Rate Limiting" },
    desc: {
      zh: "外部工具调用与网页抓取内置内网地址段拦截与 IP/会话级频率限制，防范恶意探测与资源滥用。",
      en: "Outbound web crawlers and tool calls block private/loopback IP ranges and enforce per-IP & per-session abuse limits.",
    },
  },
  {
    icon: <AuditOutlined />,
    title: { zh: "全量审计日志与导出", en: "Audit Trails & Data Portability" },
    desc: {
      zh: "成员变更、模型配置、套餐调整、工单线索与商务咨询操作均记入审计日志，支持会话与线索合规导出。",
      en: "Track role updates, key bindings, plan changes, and export transcripts or CRM leads cleanly at any time.",
    },
  },
  {
    icon: <KeyOutlined />,
    title: { zh: "BYOK 与私有化零留存", en: "BYOK & Zero Model Training" },
    desc: {
      zh: "支持配置企业自有 API Key 或内网 vLLM / Ollama 私有模型；绝不使用企业私有数据用于公共模型训练。",
      en: "Connect your own model keys or self-hosted vLLM/Ollama endpoints; your business data is never used for public training.",
    },
  },
];

const MODELS = [
  "DeepSeek V3 / R1",
  "Qwen / 通义千问",
  "GLM / 智谱",
  "Kimi (Moonshot)",
  "OpenAI GPT",
  "Anthropic Claude",
  "Google Gemini",
  "vLLM / Ollama Private",
];

const PROTOCOLS = [
  "MCP (Streamable HTTP)",
  "OpenAPI 3.0 / Swagger",
  "Agent Skills (SKILL.md)",
  "HMAC-SHA256 Signature",
  "SSE Real-time Streaming",
  "Feishu / DingTalk / WeCom Webhook",
];

const CODE_TABS = [
  {
    key: "embed",
    label: { zh: "1. 网页浮窗嵌入", en: "1. Web Widget Embed" },
    hint: {
      zh: "粘贴至网站 </body> 标签前，异步加载不阻塞业务页面首屏渲染",
      en: "Paste before </body> — loads asynchronously with zero impact on first paint",
    },
    code: `<script
  src="https://kf.keorigin.com/widget.js"
  data-channel="ch_your_public_key"
  async
></script>`,
  },
  {
    key: "identify",
    label: { zh: "2. 登录用户身份签名", en: "2. Signed Visitor Auth" },
    hint: {
      zh: "服务端使用 HMAC-SHA256 签发 hash，前端登录后调用 LingDa.identify 绑定客户档案",
      en: "Compute HMAC-SHA256 on your server and call LingDa.identify after login",
    },
    code: `// Server-side signature (Node.js)
const hash = crypto
  .createHmac("sha256", process.env.LINGDA_IDENTITY_SECRET!)
  .update(String(user.id))
  .digest("hex");

// Browser identify call
window.LingDa?.identify({ id: user.id, name: user.name, email: user.email, hash });`,
  },
  {
    key: "ai_prompt",
    label: { zh: "3. Cursor / Claude Code 全栈接入提示词", en: "3. AI Coding Assistant Prompt" },
    hint: {
      zh: "在灵答「渠道」页一键复制提示词并交给 AI 编程助手，自动在您的仓库中生成全套对接代码：",
      en: "Copy the project prompt from Channels and let Cursor / Claude Code / Codex wire everything automatically:",
    },
    code: `# Full-stack Integration Checklist
1. Embed widget.js and implement backend HMAC-SHA256 identity signing
2. Expose read-only remote MCP Server (/api/lingda/mcp) or OpenAPI schema
3. Curate product docs & FAQs under lingda-kb/*.md
4. Author modular SOP playbooks under lingda-skills/*.md`,
  },
];

const COMPARE_ROWS: { feature: BiText; free: string | BiText | boolean; pro: string | BiText | boolean; business: string | BiText | boolean; custom: string | BiText | boolean }[] = [
  { feature: { zh: "独立项目数量上限", en: "Projects Limit" }, free: { zh: "1 个", en: "1" }, pro: { zh: "10 个", en: "10" }, business: { zh: "100 个", en: "100" }, custom: { zh: "不限", en: "Unlimited" } },
  { feature: { zh: "月度平台模型 Token 额度", en: "Monthly Platform Tokens" }, free: { zh: "30 万", en: "300K" }, pro: { zh: "500 万", en: "5M" }, business: { zh: "3,000 万", en: "30M" }, custom: { zh: "按需定制 / 私有算力", en: "Custom / Private" } },
  { feature: { zh: "绑定团队自有 API Key（不扣平台额度）", en: "Bring Your Own Key (0 Platform Quota)" }, free: true, pro: true, business: true, custom: true },
  { feature: { zh: "5 语言可放大浮窗 & 独立聊天页", en: "5-Language Draggable Widget & Page" }, free: true, pro: true, business: true, custom: true },
  { feature: { zh: "知识库混合检索（文档 / 网页 / FAQ）", en: "Hybrid RAG Knowledge Base" }, free: true, pro: true, business: true, custom: true },
  { feature: { zh: "远程 MCP & OpenAPI 3.0 业务工具", en: "Remote MCP & OpenAPI 3.0 Tools" }, free: false, pro: true, business: true, custom: true },
  { feature: { zh: "Agent Skills 服务 SOP 编排", en: "Agent Skills SOP Engine" }, free: false, pro: true, business: true, custom: true },
  { feature: { zh: "人工坐席接管 & AI 回复草稿", en: "Live Agent Desk & AI Drafts" }, free: false, pro: true, business: true, custom: true },
  { feature: { zh: "客户线索 CRM & CSV 导出", en: "CRM Lead Capture & CSV Export" }, free: true, pro: true, business: true, custom: true },
  { feature: { zh: "飞书 / 钉钉 / 企业微信实时运营告警", en: "Feishu / DingTalk / WeCom Alerts" }, free: false, pro: true, business: true, custom: true },
  { feature: { zh: "对公转账与增值税专用发票开具", en: "Bank Transfer & Tax Invoicing" }, free: false, pro: { zh: "电子普票", en: "E-Invoice" }, business: { zh: "普票 / 专票", en: "VAT Invoice" }, custom: { zh: "普票 / 专票", en: "VAT Invoice" } },
  { feature: { zh: "私有化部署与专属技术顾问 SLA", en: "Private Deployment & Dedicated SLA" }, free: false, pro: false, business: { zh: "工单优先支持", en: "Priority Support" }, custom: { zh: "私有化 + 专属顾问", en: "On-Prem + Architect SLA" } },
];

const FAQS = [
  {
    key: "1",
    label: { zh: "企业现有网站与业务系统如何快速接入灵答？", en: "How fast can we integrate LingDa into our website and backend?" },
    children: {
      zh: "前端仅需在页面引入一行异步 <script> 标签即可上线可放大客服浮窗；后端可通过远程 MCP（Streamable HTTP）或导入 OpenAPI 3.0 文档接入订单、物流、工单等接口。团队也可在控制台直接复制「全栈 AI 接入提示词」，交由 Cursor / Claude Code / Codex 自动完成集成。",
      en: "Drop a single async <script> tag into your site for the live widget, and attach business APIs via remote MCP (Streamable HTTP) or OpenAPI 3.0 specs. You can also copy the built-in AI Integration Prompt for Cursor, Claude Code, or Codex.",
    },
  },
  {
    key: "2",
    label: { zh: "支持哪些大模型？接入自有 API Key 如何计费？", en: "Which LLMs are supported, and how does BYOK billing work?" },
    children: {
      zh: "支持平台内置开箱即用模型，并兼容 DeepSeek、通义千问、智谱 GLM、Kimi、OpenAI、Claude、Gemini 以及私有部署的 vLLM / Ollama。绑定团队自有 API Key 后，对应客服产生的对话消耗仅由您的模型服务商结算，不扣减灵答平台套餐 Token 额度。",
      en: "Out-of-the-box platform models are ready immediately, and you can bind DeepSeek, Qwen, GLM, Kimi, OpenAI, Claude, Gemini, or self-hosted vLLM/Ollama keys. Conversations on your own key never deduct platform token quota.",
    },
  },
  {
    key: "3",
    label: { zh: "如何保障企业知识资产、API 密钥与客户隐私安全？", en: "How are knowledge assets, API keys, and visitor data protected?" },
    children: {
      zh: "平台采用严格团队多租户数据隔离；大模型 API Key、MCP Bearer Token 与身份密钥均通过 AES-256-GCM 加密存储；出站接口默认开启 SSRF 内网探测拦截；已登录访客强制校验服务端签发的 HMAC-SHA256 签名；同时承诺不使用企业数据训练公共模型。",
      en: "Every team is strictly isolated. Secrets are encrypted at rest via AES-256-GCM, outbound calls enforce SSRF protection, authenticated visitors use server-signed HMAC-SHA256 tokens, and enterprise data is never used to train shared models.",
    },
  },
  {
    key: "4",
    label: { zh: "当 AI 无法解决复杂问题时，人工坐席如何协作？", en: "How do human support agents take over complex tickets?" },
    children: {
      zh: "当访客明确要求人工服务或触发敏感规则时，AI 会自动调用转人工工具将会话流转至「待人工」队列，并实时推送通知到团队飞书/钉钉/企微群。坐席接管后可查看完整上下文、工具调用结果与客户档案，还可使用「AI 生成回复草稿」辅助作答，并在处理完毕后交回 AI。",
      en: "When visitors ask for a human or trigger escalation rules, the AI queues the chat for agents and fires webhook alerts. Agents can inspect full context and tool logs, draft responses with AI, and hand the session back to AI when resolved.",
    },
  },
  {
    key: "5",
    label: { zh: "是否支持对公付款、开具增值税发票以及私有化部署？", en: "Do you support corporate invoicing and on-premise deployment?" },
    children: {
      zh: "支持。专业版与企业版支持微信、支付宝在线开通及电子发票申请；中大型企业客户支持对公银行转账、增值税专用发票开具，以及基于 Docker / Kubernetes 的私有化整套交付，点击页面「预约演示」即可联系解决方案顾问获取评估方案。",
      en: "Yes. Online plans support instant checkout and electronic invoicing, while Enterprise Custom supports corporate bank transfers, VAT invoicing, and full Docker / Kubernetes private deployment.",
    },
  },
];

const PLAN_FEATURE_EN: Record<string, string> = {
  "1 个项目": "1 Project",
  "10 个项目": "10 Projects",
  "100 个项目": "100 Projects",
  "每月 30 万 Token": "300K platform tokens / mo",
  "每月 500 万 Token": "5M platform tokens / mo",
  "每月 3000 万 Token": "30M platform tokens / mo",
  "网页浮窗": "5-Language Web Widget",
  "MCP 与 Skills": "Remote MCP & Agent Skills",
  "转人工": "Human Agent Handoff",
  "沙箱工具": "OpenAPI & Multi-Tenant Suite",
  "优先支持": "Priority Support",
};

function localizePlanName(p: Plan, isEn: boolean) {
  if (!isEn) return p.name;
  if (p.id === "free") return "Free";
  if (p.id === "pro") return "Pro";
  if (p.id === "business" || p.id === "enterprise") return "Business";
  return p.name;
}

function localizePlanFeature(raw: string, isEn: boolean) {
  if (!isEn) return raw === "沙箱工具" ? "全量 OpenAPI & 多租户" : raw;
  if (PLAN_FEATURE_EN[raw]) return PLAN_FEATURE_EN[raw];
  const projMatch = raw.match(/^(\d+)\s*个项目$/);
  if (projMatch) return `${projMatch[1]} ${Number(projMatch[1]) === 1 ? "Project" : "Projects"}`;
  const tokMatch = raw.match(/^每月\s*(\d+)\s*万\s*Token$/i);
  if (tokMatch) {
    const k = Number(tokMatch[1]) * 10;
    return `${k >= 1000 ? `${k / 1000}M` : `${k}K`} platform tokens / mo`;
  }
  return raw;
}

function renderCompareCell(val: string | BiText | boolean, isEn: boolean) {
  if (val === true) return <CheckCircleOutlined style={{ color: "#10b981", fontSize: 16 }} />;
  if (val === false) return <MinusOutlined style={{ color: "#cbd5e1", fontSize: 14 }} />;
  if (typeof val === "object") return <span>{pick(val, isEn)}</span>;
  return <span>{val}</span>;
}

export function HomePage() {
  const { me } = useSession();
  const { isEn, t } = useI18n();
  const screens = Grid.useBreakpoint();
  const isMobile = !screens.md;
  const [plans, setPlans] = useState<Plan[]>([]);
  const [demoKey, setDemoKey] = useState("order");
  const [solutionKey, setSolutionKey] = useState("ecommerce");
  const [codeTab, setCodeTab] = useState("embed");
  const [inquiryOpen, setInquiryOpen] = useState(false);
  const [inquiryType, setInquiryType] = useState<InquiryType>("demo");

  usePageSeo({
    title: t(
      "灵答 LingDa · 企业级 AI 客服与业务 Agent 平台",
      "LingDa · Enterprise AI Customer Service & Business Agent Platform",
    ),
    description: t(
      "灵答 LingDa 是面向成长型与中大型企业的 AI 智能客服及业务 Agent 平台，支持多语言可放大浮窗、MCP / OpenAPI 业务接口直连、知识库混合检索、Agent Skills 编排、人工坐席协同、BYOK 与私有化部署。",
      "LingDa is an enterprise AI customer service and business agent platform with a 5-language expandable widget, hybrid RAG knowledge base, remote MCP / OpenAPI execution, live agent desk, BYOK, and private deployment.",
    ),
    canonicalPath: "/",
  });

  useEffect(() => {
    fetch("/api/public/plans")
      .then((r) => (r.ok ? r.json() : []))
      .then((d) => Array.isArray(d) && setPlans(d))
      .catch(() => {});
  }, []);

  const openInquiry = (type: InquiryType = "demo") => {
    setInquiryType(type);
    setInquiryOpen(true);
  };

  const startHref = me?.user ? "/console" : "/login?next=%2Fconsole";
  const activeDemo = DEMO_SCENES.find((s) => s.key === demoKey) ?? DEMO_SCENES[0];
  const activeSolution = SOLUTIONS.find((s) => s.key === solutionKey) ?? SOLUTIONS[0];
  const activeCode = CODE_TABS.find((tab) => tab.key === codeTab) ?? CODE_TABS[0];

  return (
    <div style={{ background: "#ffffff", minHeight: "100%" }}>
      <PublicHeader onOpenInquiry={openInquiry} />

      {/* 1. Hero 首屏 */}
      <section className="ld-home-hero">
        <div className="ld-home-container">
          <Row gutter={[44, 40]} align="middle">
            <Col xs={24} lg={11}>
              <div className="ld-home-badge">
                <span className="ld-home-badge-dot" />
                <span>{t("企业级智能客服与业务 Agent 平台 · SaaS / 私有化部署", "Enterprise AI Support & Business Agent Platform · Cloud & Self-Hosted")}</span>
              </div>
              <Title
                level={1}
                style={{
                  fontSize: isMobile ? 30 : 42,
                  lineHeight: 1.18,
                  margin: "0 0 18px",
                  fontWeight: 800,
                  letterSpacing: "-0.03em",
                  color: "#09090b",
                }}
              >
                {t("新一代企业级 AI 客服", "Enterprise AI Support")}
                <br />
                <span className="ld-text-gradient">{t("直连业务，服务自动闭环", "Connected to Your Business")}</span>
              </Title>
              <Paragraph style={{ fontSize: 16, color: "#52525b", lineHeight: 1.75, maxWidth: 500, marginBottom: 28 }}>
                {t(
                  "一行代码嵌入多语言可放大客服浮窗，无缝连接企业知识库、MCP 服务、OpenAPI 业务接口与 Agent Skills。常规咨询秒级自助办理，高价值诉求实时转接人工坐席。",
                  "Embed a 5-language expandable chat widget with one script tag. Connect hybrid RAG knowledge bases, remote MCP tools, OpenAPI specs, and live human support in minutes.",
                )}
              </Paragraph>
              <Space size={12} wrap>
                <Link to={startHref}>
                  <Button
                    type="primary"
                    size="large"
                    className="ld-btn-primary-dark"
                    style={{ height: 46, paddingInline: 26, fontWeight: 600, borderRadius: 10 }}
                    icon={<ArrowRightOutlined />}
                    iconPosition="end"
                  >
                    {me?.user ? t("进入企业控制台", "Open Console") : t("免费创建 AI 客服", "Create Free AI Agent")}
                  </Button>
                </Link>
                <Button
                  size="large"
                  style={{ height: 46, paddingInline: 22, fontWeight: 500, borderRadius: 10, borderColor: "#d4d4d8", color: "#09090b", background: "#fff" }}
                  icon={<CalendarOutlined style={{ color: "#2563eb" }} />}
                  onClick={() => openInquiry("demo")}
                >
                  {t("预约产品演示", "Book a Demo")}
                </Button>
                <Button
                  type="text"
                  size="large"
                  style={{ color: "#2563eb", fontWeight: 500 }}
                  icon={<CustomerServiceOutlined />}
                  onClick={() => (window as any).LingDa?.open?.()}
                >
                  {t("在线咨询顾问", "Live AI Advisor")}
                </Button>
              </Space>
              <div style={{ marginTop: 28, display: "flex", flexWrap: "wrap", gap: "10px 22px", color: "#475569", fontSize: 13.5 }}>
                <span>
                  <CheckOutlined style={{ color: "#10b981", marginRight: 6 }} />
                  {t("免费版即刻开通体验", "Free tier ready immediately")}
                </span>
                <span>
                  <CheckOutlined style={{ color: "#10b981", marginRight: 6 }} />
                  {t("自有 API Key 零平台额度消耗", "Zero quota deduction on BYOK")}
                </span>
                <span>
                  <CheckOutlined style={{ color: "#10b981", marginRight: 6 }} />
                  {t("支持对公开票与私有化部署", "Invoicing & Docker/K8s on-prem")}
                </span>
              </div>
            </Col>

            <Col xs={24} lg={13} style={{ display: "flex", justifyContent: isMobile ? "center" : "flex-end" }}>
              <div style={{ width: "100%", maxWidth: 560 }}>
                <div style={{ marginBottom: 12, display: "flex", justifyContent: isMobile ? "center" : "flex-end" }}>
                  <Segmented
                    value={demoKey}
                    onChange={(v) => setDemoKey(String(v))}
                    options={DEMO_SCENES.map((s) => ({ label: pick(s.label, isEn), value: s.key }))}
                    style={{
                      padding: 4,
                      background: "#ffffff",
                      border: "1px solid #e4e4e7",
                      boxShadow: "0 1px 3px rgba(9,9,11,0.04)",
                    }}
                  />
                </div>

                {/* 双视角商业产品演示窗口 */}
                <div
                  style={{
                    borderRadius: 14,
                    overflow: "hidden",
                    background: "#fff",
                    boxShadow: "0 20px 50px rgba(9, 9, 11, 0.1)",
                    border: "1px solid #e4e4e7",
                  }}
                >
                  <div
                    style={{
                      padding: "12px 16px",
                      background: "#18181b",
                      color: "#fafafa",
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: 10,
                    }}
                  >
                    <Space size={10}>
                      <Space size={5}>
                        <span style={{ width: 8, height: 8, borderRadius: "50%", background: "#3f3f46", display: "inline-block" }} />
                        <span style={{ width: 8, height: 8, borderRadius: "50%", background: "#3f3f46", display: "inline-block" }} />
                        <span style={{ width: 8, height: 8, borderRadius: "50%", background: "#3f3f46", display: "inline-block" }} />
                      </Space>
                      <span style={{ fontSize: 13, fontWeight: 600 }}>
                        {t("灵答客服工作台 · ", "LingDa Desk · ")}
                        {pick(activeDemo.channel, isEn)}
                      </span>
                    </Space>
                    <Tag style={{ background: "rgba(16,185,129,0.16)", borderColor: "rgba(16,185,129,0.32)", color: "#6ee7b7", borderRadius: 999, marginInlineEnd: 0, fontSize: 11.5 }}>
                      {t("SSE 流式在线", "SSE Streaming")}
                    </Tag>
                  </div>

                  <div style={{ padding: 20, background: "#fafafa", display: "flex", flexDirection: "column", gap: 14, minHeight: 280 }}>
                    <div style={{ display: "flex", justifyContent: "flex-end" }}>
                      <div
                        style={{
                          background: "#18181b",
                          color: "#ffffff",
                          padding: "10px 14px",
                          borderRadius: "12px 12px 4px 12px",
                          fontSize: 13.5,
                          lineHeight: 1.6,
                          maxWidth: "85%",
                        }}
                      >
                        {pick(activeDemo.user, isEn)}
                      </div>
                    </div>

                    <div style={{ display: "flex", alignItems: "flex-start", gap: 10 }}>
                      <Avatar size={30} src="/logo.png" style={{ flexShrink: 0, marginTop: 2, border: "1px solid #e4e4e7" }} />
                      <div style={{ display: "flex", flexDirection: "column", gap: 8, flex: 1 }}>
                        <Space size={6} wrap>
                          <Tag
                            icon={<ToolOutlined />}
                            style={{
                              borderRadius: 6,
                              marginInlineEnd: 0,
                              background: "#eff6ff",
                              borderColor: "#bfdbfe",
                              color: "#1d4ed8",
                              fontSize: 12,
                            }}
                          >
                            {typeof activeDemo.tool === "string" ? activeDemo.tool : pick(activeDemo.tool, isEn)}
                          </Tag>
                          <Tag
                            style={{
                              borderRadius: 6,
                              marginInlineEnd: 0,
                              background: "#f0fdf4",
                              borderColor: "#bbf7d0",
                              color: "#15803d",
                              fontSize: 12,
                            }}
                          >
                            {pick(activeDemo.kbTag, isEn)}
                          </Tag>
                        </Space>

                        <div
                          style={{
                            background: "#ffffff",
                            padding: "12px 15px",
                            borderRadius: "14px 14px 14px 4px",
                            fontSize: 13.5,
                            lineHeight: 1.68,
                            color: "#0f172a",
                            border: "1px solid #e2e8f0",
                            boxShadow: "0 2px 8px rgba(15,23,42,0.03)",
                          }}
                        >
                          {pick(activeDemo.reply, isEn)}
                        </div>

                        <Space size={6} wrap>
                          {activeDemo.chips.map((q) => (
                            <span
                              key={q.zh}
                              style={{
                                fontSize: 12,
                                padding: "4px 11px",
                                borderRadius: 999,
                                border: "1px solid #cbd5e1",
                                background: "#ffffff",
                                color: "#334155",
                                fontWeight: 500,
                              }}
                            >
                              {pick(q, isEn)}
                            </span>
                          ))}
                        </Space>
                      </div>
                    </div>
                  </div>

                  <div
                    style={{
                      padding: "10px 16px",
                      background: "#ffffff",
                      borderTop: "1px solid #e2e8f0",
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: 10,
                    }}
                  >
                    <Text type="secondary" style={{ fontSize: 12.5 }}>
                      {t("支持宽屏视图、Markdown 表格输出、满意度评价及人工随时接管", "Expandable wide view, Markdown tables, CSAT ratings & instant human handoff")}
                    </Text>
                    <div
                      onClick={() => (window as any).LingDa?.open?.()}
                      style={{
                        cursor: "pointer",
                        width: 32,
                        height: 32,
                        borderRadius: 8,
                        background: "#2563eb",
                        color: "#fff",
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "center",
                        flexShrink: 0,
                      }}
                      title={t("打开右下角真实 AI 顾问", "Open live AI Advisor")}
                    >
                      <SendOutlined style={{ fontSize: 13 }} />
                    </div>
                  </div>
                </div>
              </div>
            </Col>
          </Row>
        </div>
      </section>

      {/* 2. 核心性能指标与真实在线案例背书 */}
      <section style={{ padding: "8px 0 40px", background: "#fff" }}>
        <div className="ld-home-container">
          <div className="ld-home-stats-bar">
            <Row gutter={[16, 20]}>
              {[
                { k: "99.9%", v: t("云端高可用服务架构与多实例容灾", "High-availability multi-instance cloud") },
                { k: "< 1.2s", v: t("SSE 流式首字响应与混合检索召回", "First-token SSE & hybrid RAG recall") },
                { k: t("4 大协议", "4 Standards"), v: t("MCP · OpenAPI 3.0 · Skills · HMAC 验签", "MCP · OpenAPI 3.0 · Skills · HMAC") },
                { k: t("0 额外消耗", "0 Extra Cost"), v: t("支持接入企业自有大模型 API Key", "BYOK with zero platform token deduction") },
              ].map((st, idx) => (
                <Col xs={12} md={6} key={st.k}>
                  <div
                    style={{
                      textAlign: "center",
                      padding: "4px 12px",
                      borderLeft: !isMobile && idx > 0 ? "1px solid #e4e4e7" : undefined,
                    }}
                  >
                    <div className="ld-stat-value" style={{ fontSize: isMobile ? 22 : 28, fontWeight: 800, letterSpacing: "-0.03em", color: "#09090b" }}>
                      {st.k}
                    </div>
                    <div style={{ fontSize: 13, color: "#71717a", marginTop: 4 }}>{st.v}</div>
                  </div>
                </Col>
              ))}
            </Row>
          </div>

          {/* 真实上线产品展示带 */}
          <div style={{ marginTop: 28, textAlign: "center" }}>
            <div style={{ fontSize: 12.5, fontWeight: 600, letterSpacing: "0.04em", color: "#71717a", marginBottom: 14 }}>
              {t("已在多款真实产品官网 7×24 稳定运行", "POWERING 24/7 LIVE PRODUCTION WEBSITES")}
            </div>
            <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "center", gap: 10 }}>
              {LIVE_SHOWCASE.map((item) => (
                <a
                  key={item.url}
                  href={item.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  style={{
                    display: "inline-flex",
                    alignItems: "center",
                    gap: 8,
                    padding: "7px 14px",
                    borderRadius: 999,
                    background: "#fafafa",
                    border: "1px solid #e4e4e7",
                    textDecoration: "none",
                    color: "#18181b",
                    fontSize: 13,
                    fontWeight: 500,
                    transition: "border-color 0.2s, background-color 0.2s",
                  }}
                >
                  <span style={{ width: 8, height: 8, borderRadius: "50%", background: item.color, flexShrink: 0 }} />
                  <span>{isEn ? item.enName : item.name}</span>
                  <span style={{ color: "#71717a", fontSize: 12, fontWeight: 400 }}>{pick(item.role, isEn)}</span>
                </a>
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* 3. 核心产品能力 */}
      <section id="features" style={{ padding: "72px 0" }}>
        <div className="ld-home-container">
          <div style={{ textAlign: "center", maxWidth: 640, margin: "0 auto 48px" }}>
            <span className="ld-eyebrow">Core Capabilities</span>
            <Title level={2} style={{ margin: "0 0 12px", fontWeight: 700, letterSpacing: "-0.025em", color: "#09090b" }}>
              {t("面向企业生产环境构建的全链路客服能力", "End-to-End Capabilities Built for Production")}
            </Title>
            <Paragraph style={{ color: "#52525b", fontSize: 15.5, margin: 0 }}>
              {t("从知识库构建、业务系统直连到人工坐席协同与运营告警，覆盖客户服务全生命周期。", "From hybrid knowledge ingestion and API execution to human handoff and analytics.")}
            </Paragraph>
          </div>
          <Row gutter={[20, 20]} align="stretch">
            {FEATURES.map((f) => (
              <Col xs={24} md={12} lg={8} key={f.title.zh}>
                <Card className="ld-bento-card" styles={{ body: { padding: 26 } }}>
                  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 18 }}>
                    <div className="ld-home-icon-box">{f.icon}</div>
                    <Tag style={{ borderRadius: 6, background: "#fafafa", borderColor: "#e4e4e7", color: "#52525b", marginInlineEnd: 0 }}>
                      {pick(f.tag, isEn)}
                    </Tag>
                  </div>
                  <Title level={4} style={{ margin: "0 0 10px", fontSize: 17, fontWeight: 600, color: "#09090b" }}>
                    {pick(f.title, isEn)}
                  </Title>
                  <Paragraph style={{ color: "#52525b", margin: 0, lineHeight: 1.72, fontSize: 14 }}>{pick(f.desc, isEn)}</Paragraph>
                </Card>
              </Col>
            ))}
          </Row>
        </div>
      </section>

      {/* 4. 行业解决方案 */}
      <section id="solutions" style={{ padding: "76px 0", background: "#fafafa", borderTop: "1px solid #e4e4e7", borderBottom: "1px solid #e4e4e7" }}>
        <div className="ld-home-container">
          <div style={{ textAlign: "center", maxWidth: 640, margin: "0 auto 36px" }}>
            <span className="ld-eyebrow">Industry Solutions</span>
            <Title level={2} style={{ margin: "0 0 12px", fontWeight: 700, letterSpacing: "-0.025em", color: "#09090b" }}>
              {t("深入业务场景的行业解决方案", "Tailored Solutions for Every Industry")}
            </Title>
            <Paragraph style={{ color: "#52525b", fontSize: 15.5, margin: 0 }}>
              {t("根据行业服务流程预置工具与 SOP 规范，开箱适配电商、SaaS、教育与中大型企业服务。", "Pre-configured workflows and SOP playbooks for E-commerce, SaaS, EdTech, and B2B enterprises.")}
            </Paragraph>
          </div>

          <div style={{ display: "flex", justifyContent: "center", marginBottom: 28, overflowX: "auto" }}>
            <Segmented
              size="large"
              value={solutionKey}
              onChange={(v) => setSolutionKey(String(v))}
              options={SOLUTIONS.map((s) => ({ label: pick(s.label, isEn), value: s.key }))}
              style={{ padding: 4, background: "#ffffff", border: "1px solid #e4e4e7" }}
            />
          </div>

          <Card className="ld-solution-card" styles={{ body: { padding: isMobile ? 22 : 34 } }}>
            <Row gutter={[36, 28]} align="middle">
              <Col xs={24} lg={13}>
                <Tag style={{ borderRadius: 6, marginBottom: 12, color: "#1d4ed8", background: "#eff6ff", borderColor: "#bfdbfe", fontWeight: 500 }}>
                  {pick(activeSolution.label, isEn)}
                </Tag>
                <Title level={3} style={{ margin: "0 0 14px", fontSize: 22, color: "#0f172a" }}>
                  {t("业务痛点与灵答解法", "Industry Challenges & LingDa Solution")}
                </Title>
                <div style={{ marginBottom: 14 }}>
                  <Text strong style={{ color: "#334155", display: "block", marginBottom: 4 }}>
                    {t("常见挑战", "Key Pain Points")}
                  </Text>
                  <Paragraph style={{ color: "#64748b", margin: 0, lineHeight: 1.7 }}>{pick(activeSolution.pain, isEn)}</Paragraph>
                </div>
                <div style={{ marginBottom: 20 }}>
                  <Text strong style={{ color: "#334155", display: "block", marginBottom: 4 }}>
                    {t("灵答方案", "How LingDa Solves It")}
                  </Text>
                  <Paragraph style={{ color: "#334155", margin: 0, lineHeight: 1.7 }}>{pick(activeSolution.solution, isEn)}</Paragraph>
                </div>
                <div style={{ marginBottom: 22 }}>
                  <Text type="secondary" style={{ fontSize: 12.5, display: "block", marginBottom: 8 }}>
                    {t("推荐配置组件", "Recommended Stack")}
                  </Text>
                  <Space size={[6, 8]} wrap>
                    {activeSolution.tools.map((tool) => (
                      <Tag key={tool} style={{ borderRadius: 6, background: "#f8fafc", borderColor: "#e2e8f0", color: "#334155", padding: "3px 10px" }}>
                        {tool}
                      </Tag>
                    ))}
                  </Space>
                </div>
                <Space size={12} wrap>
                  <Button type="primary" className="ld-btn-primary-dark" onClick={() => openInquiry("demo")}>
                    {t("预约该行业方案演示", "Request Scenario Demo")}
                  </Button>
                  <Link to="/docs">
                    <Button>{t("查看技术接入文档", "View Developer Docs")}</Button>
                  </Link>
                </Space>
              </Col>

              <Col xs={24} lg={11}>
                <div style={{ background: "#f8fafc", border: "1px solid #e2e8f0", borderRadius: 14, padding: 22 }}>
                  <Row gutter={[12, 16]} align="stretch" style={{ marginBottom: 20 }}>
                    {activeSolution.metrics.map((m) => (
                      <Col xs={8} key={m.label.zh}>
                        <div style={{ background: "#ffffff", border: "1px solid #e4e4e7", borderRadius: 10, padding: "12px 10px", textAlign: "center", height: "100%" }}>
                          <div className="ld-stat-value" style={{ fontSize: 19, fontWeight: 800, color: "#09090b" }}>{m.value}</div>
                          <div style={{ fontSize: 11.5, color: "#71717a", marginTop: 4, lineHeight: 1.4 }}>{pick(m.label, isEn)}</div>
                        </div>
                      </Col>
                    ))}
                  </Row>
                  <Text strong style={{ display: "block", fontSize: 13, color: "#0f172a", marginBottom: 12 }}>
                    {t("自动化闭环流程", "Automated Closed-Loop Workflow")}
                  </Text>
                  <Space direction="vertical" size={10} style={{ width: "100%" }}>
                    {activeSolution.steps.map((st, idx) => (
                      <div key={st.zh} style={{ display: "flex", alignItems: "flex-start", gap: 10 }}>
                        <span
                          style={{
                            width: 22,
                            height: 22,
                            borderRadius: "50%",
                            background: "#0f172a",
                            color: "#fff",
                            fontSize: 12,
                            fontWeight: 600,
                            display: "flex",
                            alignItems: "center",
                            justifyContent: "center",
                            flexShrink: 0,
                            marginTop: 1,
                          }}
                        >
                          {idx + 1}
                        </span>
                        <Text style={{ fontSize: 13.5, color: "#334155", lineHeight: 1.6 }}>{pick(st, isEn)}</Text>
                      </div>
                    ))}
                  </Space>
                </div>
              </Col>
            </Row>
          </Card>
        </div>
      </section>

      {/* 5. 极速集成与开发者终端 */}
      <section id="how" style={{ padding: "72px 0" }}>
        <div className="ld-home-container">
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-end", flexWrap: "wrap", gap: 16, marginBottom: 32 }}>
            <div>
              <span className="ld-eyebrow">Developer Experience</span>
              <Title level={2} style={{ margin: "0 0 8px", fontWeight: 700, letterSpacing: "-0.025em", color: "#09090b" }}>
                {t("四步上线，并提供全栈 AI 自动接入提示词", "Go Live in 4 Steps — Plus AI Auto-Integration")}
              </Title>
              <Paragraph style={{ color: "#52525b", fontSize: 15.5, margin: 0 }}>
                {t(
                  "支持开发者手工快速嵌入，也可导出上下文提示词由 Cursor / Claude Code / Codex 自动完成系统对接。",
                  "Drop in one snippet manually or export context prompts for Cursor, Claude Code, or Codex to wire your repo automatically.",
                )}
              </Paragraph>
            </div>
            <Link to="/docs">
              <Button icon={<ArrowRightOutlined />} iconPosition="end">
                {t("浏览完整开发者文档", "Browse Full Docs")}
              </Button>
            </Link>
          </div>

          <Card style={{ borderRadius: 16, marginBottom: 24, borderColor: "#e2e8f0" }} styles={{ body: { padding: "22px 26px" } }}>
            <Steps
              direction={isMobile ? "vertical" : "horizontal"}
              current={-1}
              items={[
                { title: t("创建项目与客服", "Create Project"), description: t("通过控制台或内置 AI 配置助手生成基础架构", "Bootstrap with the console or built-in AI Copilot") },
                { title: t("导入知识与工具", "Connect KB & APIs"), description: t("绑定知识库、MCP、OpenAPI 与 Agent Skills", "Attach docs, MCP servers, OpenAPI & SOP Skills") },
                { title: t("嵌入或 AI 自动集成", "Embed Widget"), description: t("引入浮窗脚本或执行全栈 AI 接入提示词", "Paste the script tag or run the AI integration prompt") },
                { title: t("工作台运营与接管", "Operate & Handoff"), description: t("查看数据趋势、告警通知并随时人工接管", "Track metrics, webhook alerts, and live escalations") },
              ]}
            />
          </Card>

          <div className="ld-code-win">
            <div className="ld-code-bar">
              <Space size={14} wrap>
                <Space size={6}>
                  <span style={{ width: 10, height: 10, borderRadius: "50%", background: "#ef4444", display: "inline-block" }} />
                  <span style={{ width: 10, height: 10, borderRadius: "50%", background: "#f59e0b", display: "inline-block" }} />
                  <span style={{ width: 10, height: 10, borderRadius: "50%", background: "#10b981", display: "inline-block" }} />
                </Space>
                <Space size={6} wrap>
                  {CODE_TABS.map((tab) => (
                    <Button
                      key={tab.key}
                      size="small"
                      type={codeTab === tab.key ? "primary" : "text"}
                      style={{
                        color: codeTab === tab.key ? "#fff" : "#94a3b8",
                        borderRadius: 6,
                      }}
                      icon={<CodeOutlined />}
                      onClick={() => setCodeTab(tab.key)}
                    >
                      {pick(tab.label, isEn)}
                    </Button>
                  ))}
                </Space>
              </Space>
              <Button
                size="small"
                ghost
                icon={<CopyOutlined />}
                onClick={() => navigator.clipboard.writeText(activeCode.code).then(() => toast.ok(t("已复制示例代码", "Copied snippet")))}
              >
                {t("复制", "Copy")}
              </Button>
            </div>
            <div style={{ padding: "18px 22px 22px" }}>
              <div style={{ fontSize: 12.5, color: "#94a3b8", marginBottom: 10 }}>{pick(activeCode.hint, isEn)}</div>
              <pre
                style={{
                  margin: 0,
                  fontFamily: "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace",
                  fontSize: 13.5,
                  lineHeight: 1.68,
                  color: "#e2e8f0",
                  overflowX: "auto",
                }}
              >
                <code>{activeCode.code}</code>
              </pre>
            </div>
          </div>
        </div>
      </section>

      {/* 6. 开放模型与协议生态 */}
      <section id="integrations" style={{ padding: "20px 0 72px" }}>
        <div className="ld-home-container">
          <Row gutter={[24, 24]} align="stretch">
            <Col xs={24} md={12}>
              <Card className="ld-bento-card" style={{ background: "#f8fafc" }} styles={{ body: { padding: 28 } }}>
                <Title level={4} style={{ marginTop: 0, fontWeight: 700, color: "#0f172a" }}>
                  {t("全主流大模型兼容（支持 BYOK 与私有算力）", "All Leading LLMs Supported (BYOK & Self-Hosted)")}
                </Title>
                <Paragraph style={{ color: "#64748b", marginBottom: 18 }}>
                  {t(
                    "平台模型开箱即用；亦可在团队后台配置自有 API Key 或内网推理网关，自有 Key 对话不计入平台 Token 额度。",
                    "Use built-in models immediately or bind your own provider keys and private gateways with zero platform token deduction.",
                  )}
                </Paragraph>
                <Space size={[8, 10]} wrap>
                  {MODELS.map((m) => (
                    <Tag key={m} style={{ padding: "5px 12px", borderRadius: 8, fontSize: 13, background: "#fff", borderColor: "#e2e8f0", color: "#334155" }}>
                      {m}
                    </Tag>
                  ))}
                </Space>
              </Card>
            </Col>
            <Col xs={24} md={12}>
              <Card className="ld-bento-card" style={{ background: "#f8fafc" }} styles={{ body: { padding: 28 } }}>
                <Title level={4} style={{ marginTop: 0, fontWeight: 700, color: "#0f172a" }}>
                  {t("遵循开放行业协议与企业通知生态", "Open Standards & Enterprise Notification Stack")}
                </Title>
                <Paragraph style={{ color: "#64748b", marginBottom: 18 }}>
                  {t(
                    "避免厂商锁定，以标准化协议连接订单、CRM、工单与即时通讯群告警系统。",
                    "Avoid vendor lock-in by connecting order APIs, CRMs, tickets, and team alerts over open protocols.",
                  )}
                </Paragraph>
                <Space size={[8, 10]} wrap>
                  {PROTOCOLS.map((p) => (
                    <Tag key={p} color="geekblue" style={{ padding: "5px 12px", borderRadius: 8, fontSize: 13 }}>
                      <SafetyCertificateOutlined style={{ marginRight: 5 }} />
                      {p}
                    </Tag>
                  ))}
                </Space>
              </Card>
            </Col>
          </Row>
        </div>
      </section>

      {/* 7. 企业级安全与合规保障 */}
      <section id="security" className="ld-security-section" style={{ padding: "80px 0" }}>
        <div className="ld-home-container">
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-end", flexWrap: "wrap", gap: 20, marginBottom: 42 }}>
            <div style={{ maxWidth: 640 }}>
              <span className="ld-eyebrow" style={{ color: "#93c5fd" }}>Enterprise Security & Compliance</span>
              <Title level={2} style={{ color: "#ffffff", margin: "0 0 12px", fontWeight: 700, letterSpacing: "-0.025em" }}>
                {t("企业级安全架构与数据合规保障", "Enterprise-Grade Security & Compliance")}
              </Title>
              <Paragraph style={{ color: "#a1a1aa", fontSize: 15.5, margin: 0 }}>
                {t(
                  "从密钥密文存储、多租户逻辑隔离到内网 SSRF 防护与全量操作审计，全方位守护企业核心业务资产与客户隐私。",
                  "From encrypted secret storage and tenant isolation to SSRF defense and full audit logs, your customer and company data stays protected.",
                )}
              </Paragraph>
            </div>
            <Space size={10} wrap>
              <Button ghost style={{ borderColor: "rgba(255,255,255,0.28)", color: "#fff" }} onClick={() => openInquiry("private")}>
                {t("评估私有化部署方案", "Private Deployment Review")}
              </Button>
              <Link to="/privacy">
                <Button type="text" style={{ color: "#93c5fd" }}>
                  {t("查看隐私保护政策 →", "Privacy Policy →")}
                </Button>
              </Link>
            </Space>
          </div>

          <Row gutter={[20, 20]} align="stretch">
            {SECURITY_ITEMS.map((item) => (
              <Col xs={24} md={12} lg={8} key={item.title.zh}>
                <div className="ld-sec-card">
                  <div style={{ fontSize: 20, color: "#93c5fd", marginBottom: 14 }}>{item.icon}</div>
                  <Title level={4} style={{ color: "#fafafa", margin: "0 0 8px", fontSize: 16.5, fontWeight: 600 }}>
                    {pick(item.title, isEn)}
                  </Title>
                  <Paragraph style={{ color: "#a1a1aa", margin: 0, fontSize: 13.5, lineHeight: 1.72 }}>{pick(item.desc, isEn)}</Paragraph>
                </div>
              </Col>
            ))}
          </Row>
        </div>
      </section>

      {/* 8. 透明定价与权益对比矩阵 */}
      <section id="pricing" style={{ padding: "80px 0", background: "#fafafa", borderBottom: "1px solid #e4e4e7" }}>
        <div className="ld-home-container">
          <div style={{ textAlign: "center", maxWidth: 640, margin: "0 auto 44px" }}>
            <span className="ld-eyebrow">Transparent Pricing</span>
            <Title level={2} style={{ margin: "0 0 12px", fontWeight: 700, letterSpacing: "-0.025em", color: "#09090b" }}>
              {t("清晰的商业定价，随团队成长平滑扩展", "Transparent Pricing That Scales With You")}
            </Title>
            <Paragraph style={{ color: "#52525b", fontSize: 15.5, margin: 0 }}>
              {t(
                "支持微信与支付宝即时开通，亦支持企业对公转账与增值税发票开具；绑定团队自有模型 Key 不占用平台额度。",
                "Start free or upgrade seamlessly. Binding your own LLM API keys consumes zero platform token quota.",
              )}
            </Paragraph>
          </div>

          <Row gutter={[18, 20]} align="stretch">
            {plans.map((p) => {
              const highlight = p.id === "pro";
              return (
                <Col xs={24} md={12} lg={6} key={p.id}>
                  <Card
                    className={highlight ? "ld-pricing-pro" : "ld-bento-card"}
                    style={{ height: "100%" }}
                    styles={{ body: { display: "flex", flexDirection: "column", height: "100%", padding: 24 } }}
                  >
                    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
                      <Title level={4} style={{ margin: 0, fontWeight: 700, color: "#09090b" }}>
                        {localizePlanName(p, isEn)}
                      </Title>
                      {highlight && (
                        <Tag style={{ marginInlineEnd: 0, background: "#09090b", borderColor: "#09090b", color: "#ffffff", fontSize: 11, fontWeight: 600 }}>
                          {t("推荐", "Popular")}
                        </Tag>
                      )}
                    </div>
                    <div style={{ margin: "12px 0 16px" }}>
                      <span className="ld-stat-value" style={{ fontSize: 32, fontWeight: 800, color: "#09090b" }}>
                        {p.price_fen ? `¥${(p.price_fen / 100).toFixed(0)}` : t("免费", "Free")}
                      </span>
                      {p.price_fen > 0 && <Text type="secondary"> / {p.period_days} {t("天", "days")}</Text>}
                    </div>
                    <div style={{ fontSize: 13, color: "#52525b", padding: "8px 12px", borderRadius: 8, background: "#f4f4f5", marginBottom: 18 }}>
                      {isEn ? (
                        <>
                          <b>{fmtNum(p.monthly_tokens)}</b> tokens/mo · Up to <b>{p.max_projects}</b> {Number(p.max_projects) === 1 ? "project" : "projects"}
                        </>
                      ) : (
                        <>
                          每月 <b>{fmtNum(p.monthly_tokens)}</b> Token · 最多 <b>{p.max_projects}</b> 个项目
                        </>
                      )}
                    </div>
                    <div style={{ flex: 1, display: "flex", flexDirection: "column", gap: 10, marginBottom: 24 }}>
                      {(p.features ?? []).map((f) => (
                        <div key={f} style={{ fontSize: 13.5, color: "#3f3f46", display: "flex", alignItems: "center", gap: 8 }}>
                          <CheckCircleOutlined style={{ color: "#10b981", fontSize: 14, flexShrink: 0 }} />
                          <span>{localizePlanFeature(f, isEn)}</span>
                        </div>
                      ))}
                    </div>
                    <Link to={startHref}>
                      <Button
                        type={highlight ? "primary" : "default"}
                        className={highlight ? "ld-btn-primary-dark" : undefined}
                        style={{ height: 42, fontWeight: 600, borderRadius: 9 }}
                        block
                      >
                        {p.price_fen ? t("立即开通", "Upgrade Now") : t("免费开始", "Start Free")}
                      </Button>
                    </Link>
                  </Card>
                </Col>
              );
            })}

            {/* 企业定制版 */}
            <Col xs={24} md={12} lg={6}>
              <Card
                className="ld-pricing-enterprise"
                style={{ height: "100%" }}
                styles={{ body: { display: "flex", flexDirection: "column", height: "100%", padding: 24 } }}
              >
                <Title level={4} style={{ marginTop: 0, fontWeight: 700, color: "#ffffff" }}>
                  {t("企业定制版", "Enterprise Custom")}
                </Title>
                <div style={{ margin: "8px 0 16px" }}>
                  <span style={{ fontSize: 30, fontWeight: 800, color: "#ffffff" }}>{t("按需定制", "Custom")}</span>
                  <Text style={{ color: "#94a3b8", display: "inline-block", marginLeft: 6 }}>{t("私有化 / 专享 SLA", "On-Prem / Dedicated SLA")}</Text>
                </div>
                <div
                  style={{
                    fontSize: 13,
                    color: "#cbd5e1",
                    padding: "8px 12px",
                    borderRadius: 8,
                    background: "rgba(255,255,255,0.08)",
                    marginBottom: 18,
                  }}
                >
                  {t("不限项目与并发 · 独立集群或本地部署", "Unlimited projects & isolated cluster delivery")}
                </div>
                <div style={{ flex: 1, display: "flex", flexDirection: "column", gap: 10, marginBottom: 24 }}>
                  {[
                    t("Docker / K8s 私有化整套交付", "Full Docker / K8s private delivery"),
                    t("深度对接企业 ERP / CRM / 企微", "Deep ERP / CRM / WeCom integration"),
                    t("专属技术架构师与 7×24 SLA", "Dedicated solutions architect & 24/7 SLA"),
                    t("支持对公签约与增值税专用发票", "Enterprise contracts & VAT invoicing"),
                  ].map((f) => (
                    <div key={f} style={{ fontSize: 13.5, color: "#e2e8f0", display: "flex", alignItems: "center", gap: 8 }}>
                      <CheckCircleOutlined style={{ color: "#34d399", fontSize: 14, flexShrink: 0 }} />
                      <span>{f}</span>
                    </div>
                  ))}
                </div>
                <Button
                  size="large"
                  style={{ height: 42, fontWeight: 600, borderRadius: 9, background: "#ffffff", color: "#0f172a", border: "none" }}
                  block
                  onClick={() => openInquiry("private")}
                >
                  {t("联系商务获取方案", "Contact Sales")}
                </Button>
              </Card>
            </Col>
          </Row>

          {/* 套餐权益详细对比矩阵 */}
          <div style={{ marginTop: 48 }}>
            <Title level={4} style={{ textAlign: "center", marginBottom: 20, color: "#0f172a" }}>
              {t("套餐权益详细对比", "Plan Comparison Matrix")}
            </Title>
            <div className="ld-compare-wrap">
              <table className="ld-compare-table">
                <thead>
                  <tr>
                    <th>{t("能力与服务项", "Capability")}</th>
                    <th>{t("免费版", "Free")}</th>
                    <th className="ld-col-highlight" style={{ color: "#1d4ed8" }}>
                      {t("专业版（推荐）", "Pro (Popular)")}
                    </th>
                    <th>{t("企业版", "Business")}</th>
                    <th>{t("企业定制版", "Custom")}</th>
                  </tr>
                </thead>
                <tbody>
                  {COMPARE_ROWS.map((r) => (
                    <tr key={r.feature.zh}>
                      <td>{pick(r.feature, isEn)}</td>
                      <td>{renderCompareCell(r.free, isEn)}</td>
                      <td className="ld-col-highlight">{renderCompareCell(r.pro, isEn)}</td>
                      <td>{renderCompareCell(r.business, isEn)}</td>
                      <td>{renderCompareCell(r.custom, isEn)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div style={{ textAlign: "center", marginTop: 14, fontSize: 13, color: "#71717a" }}>
              {t("需要批量采购、年度合同或开具增值税专用发票？", "Need annual procurement, custom contracts, or VAT invoices?")}
              <a onClick={() => openInquiry("pricing")} style={{ color: "#2563eb", fontWeight: 500, marginLeft: 6, cursor: "pointer" }}>
                {t("咨询商务与开票支持 →", "Contact billing & sales →")}
              </a>
            </div>
          </div>
        </div>
      </section>

      {/* 9. 常见问题 */}
      <section id="faq" style={{ padding: "76px 0" }}>
        <div className="ld-home-container" style={{ maxWidth: 860 }}>
          <div style={{ textAlign: "center", marginBottom: 36 }}>
            <Title level={2} style={{ margin: "0 0 10px", fontWeight: 700, color: "#0f172a" }}>
              {t("常见问题与企业咨询", "Frequently Asked Questions")}
            </Title>
            <Paragraph style={{ color: "#64748b", margin: 0 }}>
              {t("关于技术集成、安全合规、计费开票与人工坐席协同的常见解答", "Answers on integration, security, BYOK billing, and human handoff")}
            </Paragraph>
          </div>
          <Collapse
            className="ld-faq-collapse"
            ghost
            bordered={false}
            size="large"
            items={FAQS.map((item) => ({
              key: item.key,
              label: pick(item.label, isEn),
              children: pick(item.children, isEn),
            }))}
          />
        </div>
      </section>

      {/* 10. 底部 CTA */}
      <section style={{ padding: "8px 0 76px" }}>
        <div className="ld-home-container">
          <div className="ld-cta-dark">
            <Tag style={{ background: "rgba(255,255,255,0.12)", border: "1px solid rgba(255,255,255,0.22)", color: "#fff", borderRadius: 6, padding: "2px 12px", marginBottom: 16 }}>
              <ThunderboltOutlined style={{ marginRight: 5 }} />
              {t("几分钟完成接入与验证", "Deploy & Verify in Minutes")}
            </Tag>
            <Title level={2} style={{ color: "#fff", margin: "0 0 14px", fontSize: isMobile ? 26 : 34, fontWeight: 700 }}>
              {t("立即开启企业级智能化客户服务体验", "Upgrade Your Customer Support With LingDa Today")}
            </Title>
            <Paragraph style={{ color: "rgba(226,232,240,0.9)", fontSize: 16, maxWidth: 580, margin: "0 auto 28px" }}>
              {t(
                "免费注册创建团队并体验内置 AI 配置助手，或预约技术架构师一对一演示您的业务接入场景。",
                "Create a free workspace and test the built-in AI Copilot, or schedule a 1-on-1 architecture walkthrough.",
              )}
            </Paragraph>
            <Space size={12} wrap>
              <Link to={startHref}>
                <Button size="large" style={{ height: 46, paddingInline: 28, fontWeight: 600, color: "#0f172a", border: 0, borderRadius: 10 }}>
                  {me?.user ? t("进入控制台", "Open Console") : t("免费创建团队", "Get Started Free")}
                </Button>
              </Link>
              <Button
                size="large"
                ghost
                style={{ height: 46, paddingInline: 24, color: "#fff", borderColor: "rgba(255,255,255,0.38)", borderRadius: 10 }}
                onClick={() => openInquiry("demo")}
              >
                {t("预约产品演示", "Book a Demo")}
              </Button>
            </Space>
          </div>
        </div>
      </section>

      <PublicFooter onOpenInquiry={openInquiry} />
      <InquiryModal open={inquiryOpen} defaultType={inquiryType} onClose={() => setInquiryOpen(false)} />
    </div>
  );
}
