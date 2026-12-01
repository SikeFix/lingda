export function buildIntegrationPrompt(params: {
  channelName: string;
  publicKey: string;
  publicUrl: string;
  chatUrl: string;
  kind: string;
  allowedOrigins: string[];
}): string {
  const { channelName, publicKey, publicUrl, chatUrl, kind, allowedOrigins } = params;
  const originNote = allowedOrigins.length
    ? `当前渠道配置了允许域名白名单：${allowedOrigins.join(", ")}。本地或新域名调试时请确认已加入白名单。`
    : "当前渠道未限制来源域名。";

  const frontendSection =
    kind === "page"
      ? `## 模块一：独立聊天页接入
- 独立聊天页地址：\`${chatUrl}\`
- 请在网站的导航栏、页脚或「联系客服 / 帮助中心」入口中，使用新窗口链接（\`target="_blank" rel="noopener noreferrer"\`）或 \`<iframe>\` 嵌入该页面。`
      : `## 模块一：网页浮窗与登录用户身份接入
1. **嵌入浮窗脚本**（在项目全局 HTML 或根布局 \`</body>\` 前异步引入；React/Next.js 可用 \`next/script\` 或注意避免严格模式重复挂载）：
   \`\`\`html
   <script src="${publicUrl}/widget.js" data-channel="${publicKey}" async></script>
   \`\`\`
2. **自定义触发按钮（可选）**：脚本挂载了 \`window.LingDa?.open()\` / \`close()\` / \`toggle()\`。
3. **已登录访客身份签名（若项目存在登录态）**：
   - **后端**：从环境变量 \`process.env.LINGDA_IDENTITY_SECRET\` 读取密钥（**禁止硬编码或下发到前端**，密钥请在灵答控制台「渠道」页复制），用 HMAC-SHA256 计算签名：
     \`\`\`ts
     import crypto from "node:crypto";
     const hash = crypto
       .createHmac("sha256", process.env.LINGDA_IDENTITY_SECRET!)
       .update(String(user.id))
       .digest("hex");
     \`\`\`
   - **前端**：登录后调用 \`window.LingDa?.identify({ id: String(user.id), name: user.name, email: user.email, phone: user.phone, attributes: { tier: user.tier }, hash })\`（支持可选传入 \`phone\` 与 \`attributes\` 自定义字段，经校验后直接同步至客服档案）。`;

  return `# 全栈接入「灵答 LingDa」AI 客服系统（渠道：${channelName}）

你是一名全栈工程师与 AI 系统集成架构师。请仔细分析当前代码仓库的业务模型、接口路由、产品文档与配置文件，帮我一次性完成前端客服嵌入，并产出可直接接入灵答平台的 **业务工具（MCP Server / OpenAPI）**、**知识库文档（Markdown）** 与 **Agent Skills（SKILL.md）**。

## 角色与工作方式
1. **先扫描仓库**：先阅读项目根目录（\`README\`、\`package.json\` / \`pyproject.toml\` / \`go.mod\` 等）、后端 API/路由、数据表结构及已有帮助/定价文档。
2. **确认开放边界（1 次简洁确认）**：用 3~5 条要点告诉我你准备向 AI 客服开放哪些**只读查询/高频业务能力**（如查订单、查物流、查套餐额度、预约提交）、计划整理哪些知识库文档、以及准备嵌入哪个前端入口；待我确认或直接要求「按方案执行」后再批量落地代码与文件。

---

${frontendSection}

---

## 模块二：业务工具接入（二选一，推荐方案 A）
为了让 AI 客服能实时查询当前系统的业务数据（如订单状态、账户信息、工单提交），请根据当前项目技术栈生成以下接入方案之一（优先只读查询；涉及写操作务必做鉴权校验，并标记需谨慎调用）：

### 方案 A（推荐）：开发远程 MCP Server（Streamable HTTP）
灵答后端通过 \`StreamableHttpTransport\` 连接远程 MCP Server（**必须部署为公网可访问的 HTTP/HTTPS URL**，因 SSRF 安全拦截，灵答**不支持** \`localhost\`、\`127.0.0.1\` 或内网 IP）。请在项目中新增一个轻量 MCP HTTP 路由或独立服务（如 \`POST/GET /api/lingda/mcp\`）：
- 遵循 **MCP Streamable HTTP** 规范，正确实现 \`tools/list\` 与 \`tools/call\`；
- **Header 鉴权**：校验请求头（例如 \`Authorization: Bearer \${process.env.LINGDA_MCP_TOKEN}\`），拒绝未授权请求；
- **清晰的 Schema**：为每个 Tool 提供准确的 \`name\`（英文下划线命名）、中文/英文 \`description\` 以及严格类型化的 JSON Schema \`inputSchema\`；
- **越权防护**：若工具接收 \`userId\` / \`orderNo\` 等参数，必须校验数据归属或返回脱敏字段，不得泄露全站敏感信息。

### 方案 B：生成 OpenAPI 3.0 规范文件（\`lingda-openapi.json\`）
如果项目已有标准 REST API，且暂时不想新增 MCP 端点，请在项目根目录生成符合 OpenAPI 3.0 的 \`lingda-openapi.json\`：
- 必须填写公网 \`servers[0].url\`；
- 仅挑选适合客服调用的接口，补充精确的 \`operationId\`、\`summary\`、\`description\` 与请求参数 \`schema\`；
- 可直接粘贴或上传导入灵答控制台「工具 / MCP -> OpenAPI」。

### 方案 C（强烈建议同步完成）：开发客服后台「客户档案与订单」实时查询接口
为了让人工坐席在灵答「客服工作台」右侧直接查看当前访客的会员等级、余额积分与订单/物流列表，并让 AI 客服也能直接通过 \`get_customer_business_context\` 获取，请在当前系统后端新增一个轻量接口（例如 \`POST /api/lingda/customer-context\`）：
- 接收 JSON：\`{ event, projectId, conversationId, visitorId, externalUserId, name, phone, email }\`
- 校验 \`Authorization: Bearer \${process.env.LINGDA_CRM_SECRET}\`
- 根据 \`externalUserId\`（优先）或 \`phone\` / \`email\` 查询内部用户与最近订单表，返回标准结构：
  \`\`\`json
  {
    "customer": { "id": "10086", "name": "张三", "tier": "VIP", "phone": "13800138000", "balance": "¥128.00", "points": 320, "profileUrl": "https://...", "fields": { "公司": "..." } },
    "orders": [{ "orderNo": "ORD202601", "title": "商品名", "status": "已发货", "amount": "¥299.00", "createdAt": "2026-11-26", "trackingNo": "SF1092...", "detailUrl": "https://..." }]
  }
  \`\`\`
- 完成后指引我在灵答控制台「业务对接 / API -> 方式一」填入该接口 URL 与密钥并测试；或者使用灵答开放 API \`POST ${publicUrl}/api/open/v1/contacts/sync\`（\`Authorization: Bearer ldk_...\`）由后端主动推送。

---

## 模块三：生成知识库导入文件（\`lingda-kb/\`）
请扫描当前项目的文档、配置常量、定价说明、功能文案与常见问题，在项目下创建 \`lingda-kb/\` 目录并按主题拆分为多个结构清晰的 Markdown 文件（支持直接上传到灵答「知识库」，也支持导入 \`.md / .txt / .pdf / .docx\` 或抓取公开网页 URL）：
- \`lingda-kb/01-product-overview.md\`：产品定位、核心功能、适用场景与名词解释
- \`lingda-kb/02-pricing-and-plans.md\`：定价套餐、计费规则、试用与退款/发票政策（仅写代码或文档中真实存在的信息，禁止编造）
- \`lingda-kb/03-integration-and-api.md\`：用户使用教程、常见配置与自助排查步骤
- \`lingda-kb/04-faq-and-policies.md\`：高频问答汇总（建议按 \`### 问题\` + 清晰解答排版，方便知识库切片召回）

---

## 模块四：生成 Agent Skills（\`lingda-skills/*.md\`）
Agent Skills 用于规范 AI 客服在特定场景下的工作流，灵答会在对话命对应场景时**按需加载**。请在 \`lingda-skills/\` 目录下生成 1~3 个 \`SKILL.md\` 规范文件（例如 \`after-sales.md\`、\`order-lookup.md\`、\`lead-capture.md\`），**必须严格遵循以下 Frontmatter 格式**：

\`\`\`markdown
---
name: order-lookup
description: 当访客查询订单状态、物流进度、退款进度或账号开通情况时使用。
---

## 处理原则
1. 先礼貌向访客确认订单号或绑定邮箱/手机号（若访客已通过 LingDa.identify 登录则优先提示对应核验）。
2. 调用 MCP/OpenAPI 工具 \`get_order_status\` 查询实时状态，只向访客反馈订单状态与脱敏物流节点。
3. 若遇到异常订单、超时未发货或访客强烈投诉，向访客致歉并调用 \`handoff_to_human\` 转接人工坐席。

## 回复模板
- 用简洁的分点或状态标签回复，末尾主动询问是否还有其他需要协助。
\`\`\`

注意：\`name\` 仅支持小写字母、数字和连字符（例如 \`order-lookup\`）；\`description\` 必须清晰说明何时触发该 Skill。

---

## 模块五：安全、跨域与 CSP 规范
- 所有敏感密钥（\`LINGDA_IDENTITY_SECRET\`、\`LINGDA_MCP_TOKEN\` 等）只放在服务端环境变量并在 \`.env.example\` 中声明，**严禁硬编码到代码或提示词中**。
- ${originNote}
- 若站点启用了 CSP（Content-Security-Policy），请确保 \`script-src\`、\`frame-src\` 和 \`connect-src\` 均允许 \`${publicUrl}\`。

---

## 模块六：最终交付清单（完成后请按此格式向我汇报）
所有文件生成并验证完成后，请输出一份《灵答接入交付清单》，明确列出：
1. **前端接入改动**：修改的文件路径与验证方式（桌面/移动端浮窗展示、\`identify\` 签名联调）；
2. **工具接入信息**：MCP Server 公网 URL + 鉴权 Header 名称与环境变量名（或 \`lingda-openapi.json\` 路径），以及如何在灵答「工具 / MCP」中一键同步并绑定到客服；
3. **知识库文件列表**：\`lingda-kb/*.md\` 各文件清单，可直接批量上传至灵答「知识库」；
4. **Skills 文件列表**：\`lingda-skills/*.md\` 各文件清单，可直接粘贴导入灵答「Skills」并绑定到客服；
5. **需要我在灵答控制台补充的操作**：如复制渠道身份密钥填入 \`.env\`、将本地调试域名加入渠道白名单等。`;
}
