import { z } from "zod";

export const PRODUCT_NAME = "灵答";
export const PRODUCT_NAME_EN = "LingDa";

/* ---------- 角色与权限 ---------- */

export const ROLES = ["owner", "admin", "developer", "agent", "viewer"] as const;
export type Role = (typeof ROLES)[number];

export const ROLE_LABELS: Record<Role, string> = {
  owner: "所有者",
  admin: "管理员",
  developer: "开发者",
  agent: "坐席",
  viewer: "只读",
};

const RANK: Record<Role, number> = { owner: 50, admin: 40, developer: 30, agent: 20, viewer: 10 };

/** 角色 a 是否至少具有角色 b 的权限 */
export function roleAtLeast(a: Role, b: Role): boolean {
  return RANK[a] >= RANK[b];
}

export const PERMISSIONS = {
  "team.manage": "owner",
  "team.billing": "owner",
  "member.manage": "admin",
  "provider.manage": "admin",
  "project.manage": "admin",
  "config.edit": "developer",
  "conversation.handle": "agent",
  "data.view": "viewer",
} as const satisfies Record<string, Role>;
export type Permission = keyof typeof PERMISSIONS;

export function can(role: Role, perm: Permission): boolean {
  return roleAtLeast(role, PERMISSIONS[perm]);
}

/* ---------- 输入 schema ---------- */

export const teamInput = z.object({
  name: z.string().trim().min(1).max(64),
});

export const projectInput = z.object({
  name: z.string().trim().min(1).max(64),
  description: z.string().max(500).optional().default(""),
});

export const providerModelSchema = z.object({
  id: z.string().min(1).max(128),
  name: z.string().max(128).optional(),
  contextWindow: z.number().int().positive().optional(),
  maxTokens: z.number().int().positive().optional(),
  reasoning: z.boolean().optional(),
});

export const providerInput = z.object({
  name: z.string().trim().min(1).max(64),
  kind: z.enum(["openai-compatible", "anthropic"]).default("openai-compatible"),
  baseUrl: z.string().url(),
  apiKey: z.string().max(512).optional(),
  models: z.array(providerModelSchema).min(1),
  isDefault: z.boolean().optional().default(false),
  enabled: z.boolean().optional().default(true),
});

export const BUILTIN_TOOLS = {
  kb_search: "知识库检索",
  handoff_to_human: "转人工",
  get_current_time: "获取当前时间",
  collect_contact_info: "收集联系方式",
  create_ticket: "创建服务工单",
  query_tickets: "查询服务工单进度",
  get_customer_business_context: "查询客户资料与订单",
} as const;
export type BuiltinTool = keyof typeof BUILTIN_TOOLS;

export const agentInput = z.object({
  name: z.string().trim().min(1).max(64),
  systemPrompt: z.string().max(20000).default(""),
  modelCredentialId: z.string().uuid().nullable().optional(),
  modelId: z.string().max(128).nullable().optional(),
  temperature: z.number().min(0).max(2).default(0.3),
  maxToolCalls: z.number().int().min(0).max(32).default(8),
  welcomeMessage: z.string().max(1000).default("你好，我是智能客服，有什么可以帮你？"),
  builtinTools: z.array(z.string()).default(["kb_search", "handoff_to_human", "get_current_time"]),
  toolSourceIds: z.array(z.string().uuid()).default([]),
  skillIds: z.array(z.string().uuid()).default([]),
  knowledgeBaseIds: z.array(z.string().uuid()).default([]),
  appearance: z
    .object({
      color: z.string().max(32).optional(),
      title: z.string().max(64).optional(),
      avatar: z.string().trim().max(4000).optional(),
      position: z.enum(["right", "left"]).optional(),
      quickReplies: z.array(z.string().trim().min(1).max(50)).max(6).optional(),
      i18n: z
        .record(
          z.object({
            title: z.string().max(64).optional(),
            welcome: z.string().max(1000).optional(),
            quickReplies: z.array(z.string().trim().min(1).max(60)).max(6).optional(),
          }),
        )
        .optional(),
    })
    .default({}),
  status: z.enum(["draft", "published"]).default("draft"),
});

export const toolSourceInput = z.object({
  kind: z.enum(["mcp_http", "mcp_stdio", "openapi", "builtin"]),
  name: z.string().trim().min(1).max(64),
  description: z.string().max(500).default(""),
  config: z.record(z.any()).default({}),
});

export const skillInput = z.object({
  name: z
    .string()
    .trim()
    .min(1)
    .max(64)
    .regex(/^[a-z0-9][a-z0-9-]*$/, "只能包含小写字母、数字和连字符"),
  description: z.string().trim().min(1).max(1024),
  content: z.string().max(100000).default(""),
});

export const knowledgeBaseInput = z.object({
  name: z.string().trim().min(1).max(64),
  description: z.string().max(500).default(""),
});

export const documentInput = z.object({
  title: z.string().trim().min(1).max(200),
  sourceType: z.enum(["text", "url", "qa"]),
  sourceUrl: z.string().url().optional(),
  content: z.string().max(500000).optional(),
  syncIntervalHours: z.number().int().min(0).max(720).optional().default(0),
});

export const channelInput = z.object({
  name: z.string().trim().min(1).max(64),
  kind: z.enum(["widget", "page", "wechat_mp", "wecom", "email"]),
  agentId: z.string().uuid().nullable(),
  allowedOrigins: z.array(z.string()).default([]),
  config: z.record(z.any()).default({}),
  enabled: z.boolean().default(true),
});

/* ---------- 公共类型 ---------- */

export type ChatEvent =
  | { type: "delta"; text: string }
  | { type: "tool_start"; id: string; name: string }
  | { type: "tool_end"; id: string; name: string; isError: boolean }
  | { type: "handoff"; reason: string }
  | { type: "error"; message: string }
  | { type: "done"; messageId?: number; usage?: { input: number; output: number } };
