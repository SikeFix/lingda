import { assertPublicUrl } from "../../lib/http.js";

export type MarketTool = { name: string; description: string; inputSchema: Record<string, any> };
export type MarketItem = {
  id: string;
  name: string;
  description: string;
  /** 后台表单字段 */
  configFields: { key: string; label: string; type: "text" | "secret" | "json"; required?: boolean; placeholder?: string }[];
  tools: MarketTool[];
  execute: (cfg: any, tool: string, args: any, signal?: AbortSignal) => Promise<string>;
};

function parseHeaders(raw: unknown): Record<string, string> {
  if (!raw) return {};
  if (typeof raw === "object") return raw as Record<string, string>;
  try {
    return JSON.parse(String(raw));
  } catch {
    return {};
  }
}

async function postJson(url: string, headers: unknown, payload: unknown, signal?: AbortSignal) {
  assertPublicUrl(url);
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...parseHeaders(headers) },
    body: JSON.stringify(payload),
    signal: signal ?? AbortSignal.timeout(20000),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${text.slice(0, 300)}`);
  return text.slice(0, 8000);
}

function htmlToText(html: string) {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, "")
    .replace(/<style[\s\S]*?<\/style>/gi, "")
    .replace(/<\/(p|div|h\d|li|tr|br)>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export const BUILTIN_MARKET: MarketItem[] = [
  {
    id: "order_lookup",
    name: "订单查询",
    description: "通过你的订单接口按订单号查询订单状态。URL 中的 {order_no} 会被替换。",
    configFields: [
      { key: "url", label: "查询地址", type: "text", required: true, placeholder: "https://api.example.com/orders/{order_no}" },
      { key: "headers", label: "请求头 (JSON)", type: "json", placeholder: '{"Authorization":"Bearer xxx"}' },
    ],
    tools: [
      {
        name: "lookup_order",
        description: "按订单号查询订单状态、物流和金额",
        inputSchema: { type: "object", properties: { order_no: { type: "string", description: "订单号" } }, required: ["order_no"] },
      },
    ],
    async execute(cfg, _tool, args, signal) {
      const url = String(cfg.url).replace("{order_no}", encodeURIComponent(String(args.order_no ?? "")));
      assertPublicUrl(url);
      const res = await fetch(url, { headers: parseHeaders(cfg.headers), signal: signal ?? AbortSignal.timeout(20000) });
      const text = await res.text();
      if (!res.ok) throw new Error(`HTTP ${res.status}: ${text.slice(0, 300)}`);
      return text.slice(0, 8000);
    },
  },
  {
    id: "create_ticket",
    name: "创建工单",
    description: "把客户问题以 JSON POST 到你的工单系统 Webhook。",
    configFields: [
      { key: "url", label: "Webhook 地址", type: "text", required: true },
      { key: "headers", label: "请求头 (JSON)", type: "json" },
    ],
    tools: [
      {
        name: "create_ticket",
        description: "为无法即时解决的问题创建工单",
        inputSchema: {
          type: "object",
          properties: {
            title: { type: "string" },
            description: { type: "string" },
            contact: { type: "string", description: "客户联系方式" },
            priority: { type: "string", enum: ["low", "normal", "high"] },
          },
          required: ["title", "description"],
        },
      },
    ],
    execute: (cfg, _tool, args, signal) => postJson(cfg.url, cfg.headers, args, signal),
  },
  {
    id: "webhook_query",
    name: "通用业务查询",
    description: "把查询参数 POST 到你的接口，适合会员、库存、预约等查询。",
    configFields: [
      { key: "url", label: "接口地址", type: "text", required: true },
      { key: "headers", label: "请求头 (JSON)", type: "json" },
      { key: "toolDescription", label: "工具说明（告诉 AI 何时调用）", type: "text" },
    ],
    tools: [
      {
        name: "business_query",
        description: "查询业务系统数据",
        inputSchema: {
          type: "object",
          properties: {
            query: { type: "string", description: "查询内容" },
            params: { type: "object", description: "结构化参数" },
          },
          required: ["query"],
        },
      },
    ],
    execute: (cfg, _tool, args, signal) => postJson(cfg.url, cfg.headers, args, signal),
  },
  {
    id: "web_reader",
    name: "网页读取",
    description: "读取公开网页的正文内容。",
    configFields: [],
    tools: [
      {
        name: "read_url",
        description: "读取公开网页的文字内容",
        inputSchema: { type: "object", properties: { url: { type: "string" } }, required: ["url"] },
      },
    ],
    async execute(_cfg, _tool, args, signal) {
      const url = String(args.url ?? "");
      assertPublicUrl(url);
      const res = await fetch(url, { signal: signal ?? AbortSignal.timeout(15000), headers: { "User-Agent": "LingDaBot/0.1" } });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return htmlToText(await res.text()).slice(0, 8000);
    },
  },
];

export { htmlToText };
