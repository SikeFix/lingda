import type { AgentTool } from "@earendil-works/pi-agent-core";
import { sql } from "../../db.js";
import { decryptJson } from "../../lib/crypto.js";
import { checkBusinessHours } from "../../lib/business-hours.js";
import { fetchBusinessContext } from "../../lib/business-context.js";
import { searchKnowledge } from "../../rag/search.js";
import { callMcpTool, type McpHttpConfig } from "./mcp.js";
import { callOpenApi, loadSpec, specBaseUrl, type OpenApiConfig } from "./openapi.js";
import { BUILTIN_MARKET } from "./market.js";

export type ToolContext = {
  teamId: string;
  projectId: string;
  conversationId: string | null;
  agent: {
    id: string;
    builtin_tools: string[];
    max_tool_calls: number;
    /** 已发布版本锁定的绑定关系；缺省时读取当前草稿绑定 */
    bindings?: { knowledgeBaseIds?: string[]; toolSourceIds?: string[]; skillIds?: string[] };
  };
  /** 转人工回调 */
  onHandoff?: (reason: string, summary: string) => Promise<void>;
};

export type BuiltTools = { tools: AgentTool<any>[]; skillsPrompt: string };

const text = (t: string) => ({ content: [{ type: "text" as const, text: t }], details: undefined });

function safeName(s: string) {
  return s.replace(/[^A-Za-z0-9_-]/g, "_").slice(0, 64);
}

/** 组装 Agent 的全部工具：内置 + MCP + OpenAPI + Skills */
export async function buildAgentTools(ctx: ToolContext): Promise<BuiltTools> {
  const tools: AgentTool<any>[] = [];
  const builtin = new Set(ctx.agent.builtin_tools ?? []);
  let calls = 0;
  const guard = () => {
    calls += 1;
    if (calls > ctx.agent.max_tool_calls) throw new Error("本轮工具调用次数已达上限，请直接回答用户");
  };

  /* ---------- 内置工具 ---------- */
  if (builtin.has("get_current_time")) {
    tools.push({
      name: "get_current_time",
      label: "当前时间",
      description: "获取当前的北京时间",
      parameters: { type: "object", properties: {} },
      execute: async () => {
        guard();
        return text(new Date().toLocaleString("zh-CN", { timeZone: "Asia/Shanghai", hour12: false }));
      },
    } as AgentTool<any>);
  }

  if (builtin.has("kb_search")) {
    const kbIds = ctx.agent.bindings?.knowledgeBaseIds
      ? (
          await sql`select id from knowledge_bases where project_id = ${ctx.projectId} and id = any(${ctx.agent.bindings.knowledgeBaseIds}::uuid[])`
        ).map((r) => r.id as string)
      : (await sql`select knowledge_base_id from agent_knowledge_bases where agent_id = ${ctx.agent.id}`).map(
          (r) => r.knowledge_base_id as string,
        );
    if (kbIds.length) {
      tools.push({
        name: "kb_search",
        label: "知识库检索",
        description: "在企业知识库中检索与用户问题相关的资料。回答产品、政策、操作类问题前应先检索。",
        parameters: {
          type: "object",
          properties: {
            query: { type: "string", description: "检索关键词或问题" },
            top_k: { type: "number", description: "返回条数，默认 5" },
          },
          required: ["query"],
        },
        execute: async (_id: string, params: any) => {
          guard();
          const hits = await searchKnowledge(kbIds, String(params.query ?? ""), Math.min(Number(params.top_k) || 5, 10));
          if (!hits.length) return text("知识库中没有找到相关内容。");
          return text(
            hits
              .map((h, i) => `[${i + 1}] 《${h.title}》${h.sourceUrl ? ` (${h.sourceUrl})` : ""}\n${h.content}`)
              .join("\n\n"),
          );
        },
      } as AgentTool<any>);
    }
  }

  if (builtin.has("handoff_to_human")) {
    tools.push({
      name: "handoff_to_human",
      label: "转人工",
      description: "当用户明确要求人工、问题超出能力范围或涉及投诉退款等需要人工处理时，转接人工客服。",
      parameters: {
        type: "object",
        properties: {
          reason: { type: "string", description: "转人工原因" },
          summary: { type: "string", description: "给人工客服的问题摘要" },
        },
        required: ["reason"],
      },
      execute: async (_id: string, params: any) => {
        guard();
        await ctx.onHandoff?.(String(params.reason ?? ""), String(params.summary ?? ""));
        const [proj] = await sql`select settings from projects where id = ${ctx.projectId}`;
        const bh = checkBusinessHours(proj?.settings);
        if (!bh.online) {
          return text(
            `已记录转人工请求，但当前处于非工作时间。请如实告知访客以下说明，并可引导其留下联系方式或为其创建服务工单：\n${bh.offlineMessage}`,
          );
        }
        return text("已提交转人工请求。请告诉用户：正在为其转接人工客服，请稍候。");
      },
    } as AgentTool<any>);
  }

  if (builtin.has("create_ticket")) {
    tools.push({
      name: "create_ticket",
      label: "创建服务工单",
      description: "当问题需要后续排查、售后审批、预约演示或线下跟进时，为客户创建正式服务工单并返回工单号。",
      parameters: {
        type: "object",
        properties: {
          title: { type: "string", description: "工单标题，简明概括诉求" },
          description: { type: "string", description: "工单详细描述，包含客户问题与已核实信息" },
          priority: {
            type: "string",
            enum: ["low", "normal", "high", "urgent"],
            description: "优先级：low / normal / high / urgent，默认 normal",
          },
        },
        required: ["title", "description"],
      },
      execute: async (_id: string, params: any) => {
        guard();
        const title = String(params.title ?? "客户服务工单").trim().slice(0, 120);
        const description = String(params.description ?? "").trim().slice(0, 4000);
        const prioRaw = String(params.priority ?? "normal");
        const priority = ["low", "normal", "high", "urgent"].includes(prioRaw) ? prioRaw : "normal";
        const ticketNo = `TK-${Date.now().toString(36).slice(-4).toUpperCase()}${Math.random().toString(36).slice(2, 6).toUpperCase()}`;

        let contactId: string | null = null;
        if (ctx.conversationId) {
          const [conv] = await sql`select contact_id from conversations where id = ${ctx.conversationId}`;
          contactId = conv?.contact_id ?? null;
        }

        const slaHours = priority === "urgent" ? 2 : priority === "high" ? 8 : priority === "low" ? 72 : 24;
        const dueAt = new Date(Date.now() + slaHours * 3600_000);

        await sql`
          insert into tickets (team_id, project_id, ticket_no, conversation_id, contact_id, title, description, priority, source, due_at)
          values (${ctx.teamId}, ${ctx.projectId}, ${ticketNo}, ${ctx.conversationId}, ${contactId}, ${title}, ${description}, ${priority}, 'ai', ${dueAt})`;

        if (ctx.conversationId) {
          await sql`
            insert into messages (conversation_id, team_id, role, content, meta)
            values (${ctx.conversationId}, ${ctx.teamId}, 'system', ${`AI 创建了服务工单：${ticketNo}（${title}）`},
                    ${sql.json({ ticketNo, title, priority })})`;
        }

        void import("../../lib/notify.js").then(({ notifyProject }) =>
          notifyProject(ctx.projectId, "ticket", {
            title: `AI 新建服务工单（${ticketNo}）`,
            lines: [
              `标题：${title}`,
              `优先级：${priority}`,
              description ? `描述：${description.slice(0, 180)}` : "",
            ].filter(Boolean),
            data: { ticketNo, title, priority, conversationId: ctx.conversationId },
          }),
        );

        return text(`已成功创建服务工单，工单号：${ticketNo}（预计 SLA 处理时限：${slaHours} 小时内）。请礼貌告知客户工单号并说明客服或技术人员将尽快跟进。`);
      },
    } as AgentTool<any>);
  }

  if (builtin.has("query_tickets")) {
    tools.push({
      name: "query_tickets",
      label: "查询服务工单进度",
      description: "查询当前客户关联的服务工单或根据工单号（如 TK-XXXX）查看最新处理状态、指派人与跟进备注。",
      parameters: {
        type: "object",
        properties: {
          ticket_no: { type: "string", description: "可选，精准查询的工单编号，如 TK-ABC123" },
        },
      },
      execute: async (_id: string, params: any) => {
        guard();
        const ticketNo = params?.ticket_no ? String(params.ticket_no).trim().toUpperCase() : "";
        let contactId: string | null = null;
        let externalUserId: string | null = null;
        if (ctx.conversationId) {
          const [conv] = await sql`
            select v.contact_id, ct.external_id
            from conversations v left join contacts ct on ct.id = v.contact_id
            where v.id = ${ctx.conversationId}`;
          contactId = conv?.contact_id ?? null;
          externalUserId = conv?.external_id ?? null;
        }
        const rows = ticketNo
          ? await sql`
              select t.ticket_no, t.title, t.status, t.priority, t.due_at, t.comments, t.created_at,
                coalesce(nullif(m.display_name,''), u.nickname, '待分配') as assignee_name
              from tickets t
              left join users u on u.id = t.assignee_id
              left join members m on m.team_id = t.team_id and m.user_id = t.assignee_id
              where t.project_id = ${ctx.projectId} and upper(t.ticket_no) = ${ticketNo}
              limit 5`
          : await sql`
              select t.ticket_no, t.title, t.status, t.priority, t.due_at, t.comments, t.created_at,
                coalesce(nullif(m.display_name,''), u.nickname, '待分配') as assignee_name
              from tickets t
              left join users u on u.id = t.assignee_id
              left join members m on m.team_id = t.team_id and m.user_id = t.assignee_id
              where t.project_id = ${ctx.projectId}
                and (
                  (${ctx.conversationId ?? null}::uuid is not null and t.conversation_id = ${ctx.conversationId})
                  or (${contactId}::uuid is not null and t.contact_id = ${contactId})
                  or (${externalUserId}::text is not null and t.contact_id in (select id from contacts where team_id = ${ctx.teamId} and external_id = ${externalUserId}))
                )
              order by t.created_at desc
              limit 10`;

        if (!rows.length) {
          return text(ticketNo ? `未找到工单号 ${ticketNo}，请确认工单号是否正确。` : "当前客户名下暂无服务工单记录。如问题需要进一步处理，可为其新建工单。");
        }
        const ST_MAP: Record<string, string> = { open: "待处理", in_progress: "处理中", resolved: "已解决", closed: "已关闭" };
        const PR_MAP: Record<string, string> = { urgent: "紧急", high: "高", normal: "普通", low: "低" };
        return text(
          rows
            .map((r) => {
              const cm = Array.isArray(r.comments) && r.comments.length ? r.comments[r.comments.length - 1] : null;
              return `- ${r.ticket_no}《${r.title}》｜状态：${ST_MAP[r.status] ?? r.status}｜优先级：${PR_MAP[r.priority] ?? r.priority}｜处理人：${r.assignee_name}${r.due_at ? `｜SLA截止：${new Date(r.due_at).toLocaleString("zh-CN", { timeZone: "Asia/Shanghai", hour12: false })}` : ""}${cm ? `｜最新跟进(${cm.author})：${cm.text}` : ""}`;
            })
            .join("\n"),
        );
      },
    } as AgentTool<any>);
  }

  if (builtin.has("get_customer_business_context")) {
    tools.push({
      name: "get_customer_business_context",
      label: "查询客户资料与订单",
      description: "从企业业务系统实时查询当前客户会员信息、余额积分及最近订单与物流状态。",
      parameters: { type: "object", properties: {} },
      execute: async () => {
        guard();
        if (!ctx.conversationId) {
          return text("当前为测试对话模式，未绑定真实访客会话。");
        }
        const [conv] = await sql`
          select v.visitor_id, v.contact_id, ct.external_id, ct.name, ct.phone, ct.email, ct.attributes
          from conversations v
          left join contacts ct on ct.id = v.contact_id
          where v.id = ${ctx.conversationId}`;
        const contact = conv?.contact_id
          ? {
              external_id: conv.external_id,
              name: conv.name,
              phone: conv.phone,
              email: conv.email,
              attributes: conv.attributes,
            }
          : null;
        const res = await fetchBusinessContext({
          projectId: ctx.projectId,
          conversationId: ctx.conversationId,
          visitorId: conv?.visitor_id ?? null,
          contact,
        });
        if (!res.customer && !res.orders.length) {
          return text(res.error ? `业务系统接口暂不可用（${res.error}）` : "暂无该客户的外部业务资料或订单记录，可先礼貌询问客户订单号或绑定手机。");
        }
        const lines: string[] = [];
        if (res.customer) {
          const c = res.customer;
          lines.push(
            `【客户资料】姓名：${c.name || "未知"}，ID：${c.id || "-"}，等级：${c.tier || "-"}，手机：${c.phone || "-"}，邮箱：${c.email || "-"}${c.balance != null ? `，余额：${c.balance}` : ""}${c.points != null ? `，积分：${c.points}` : ""}`,
          );
          if (c.fields && Object.keys(c.fields).length) {
            lines.push(`扩展字段：${JSON.stringify(c.fields)}`);
          }
        }
        if (res.orders.length) {
          lines.push(`【最近订单（${res.orders.length} 笔）】`);
          for (const o of res.orders.slice(0, 10)) {
            lines.push(
              `- 订单 ${o.orderNo}${o.title ? `（${o.title}）` : ""}｜状态：${o.status}${o.amount != null ? `｜金额：${o.amount}` : ""}${o.trackingNo ? `｜物流单号：${o.trackingNo}` : ""}${o.createdAt ? `｜时间：${o.createdAt}` : ""}`,
            );
          }
        }
        return text(lines.join("\n"));
      },
    } as AgentTool<any>);
  }

  if (builtin.has("collect_contact_info")) {
    tools.push({
      name: "collect_contact_info",
      label: "记录联系方式",
      description: "用户提供姓名、手机号或邮箱后调用，保存到客户资料中。",
      parameters: {
        type: "object",
        properties: {
          name: { type: "string", description: "客户姓名或称呼" },
          phone: { type: "string", description: "手机号或微信号" },
          email: { type: "string", description: "邮箱" },
          company: { type: "string", description: "公司或团队名称" },
          note: { type: "string", description: "需求备注" },
        },
      },
      execute: async (_id: string, params: any) => {
        guard();
        const name = params.name ? String(params.name).trim() : null;
        const phone = params.phone ? String(params.phone).trim() : null;
        const email = params.email ? String(params.email).trim() : null;
        const company = params.company ? String(params.company).trim() : null;
        const note = params.note ? String(params.note).trim() : null;
        const attrs: Record<string, string> = {};
        if (company) attrs.company = company;
        if (note) attrs.note = note;

        let contactId: string | null = null;
        if (ctx.conversationId) {
          const [conv] = await sql`select contact_id from conversations where id = ${ctx.conversationId}`;
          contactId = conv?.contact_id ?? null;
        }
        if (contactId) {
          await sql`
            update contacts
            set name = coalesce(${name}, name),
                phone = coalesce(${phone}, phone),
                email = coalesce(${email}, email),
                attributes = coalesce(attributes, '{}'::jsonb) || ${sql.json(attrs as any)}
            where id = ${contactId}`;
        } else {
          const extId = ctx.conversationId ? `lead:${ctx.conversationId}` : `lead:${Date.now().toString(36)}`;
          const [created] = await sql`
            insert into contacts (team_id, external_id, name, phone, email, attributes)
            values (${ctx.teamId}, ${extId}, ${name}, ${phone}, ${email}, ${sql.json(attrs as any)})
            on conflict (team_id, external_id) do update
              set name = coalesce(excluded.name, contacts.name),
                  phone = coalesce(excluded.phone, contacts.phone),
                  email = coalesce(excluded.email, contacts.email),
                  attributes = coalesce(contacts.attributes, '{}'::jsonb) || excluded.attributes
            returning id`;
          contactId = created.id;
        }
        if (ctx.conversationId) {
          await sql`
            update conversations
            set contact_id = coalesce(contact_id, ${contactId}),
                title = coalesce(title, ${name ?? company ?? phone ?? email ?? null})
            where id = ${ctx.conversationId}`;
          await sql`insert into messages (conversation_id, team_id, role, content, meta)
                    values (${ctx.conversationId}, ${ctx.teamId}, 'system', '客户留下了联系方式', ${sql.json({ contact: params })})`;
        }
        void import("../../lib/notify.js").then(({ notifyProject }) =>
          notifyProject(ctx.projectId, "contact", {
            title: "新客户留资线索",
            lines: [
              name ? `姓名：${name}` : "",
              phone ? `电话：${phone}` : "",
              email ? `邮箱：${email}` : "",
              company ? `公司：${company}` : "",
              note ? `需求：${note}` : "",
            ].filter(Boolean),
            data: { conversationId: ctx.conversationId, contact: params },
          }),
        );
        return text("联系方式已保存到客户线索中。");
      },
    } as AgentTool<any>);
  }

  /* ---------- 绑定的工具源 ---------- */
  const sources = ctx.agent.bindings?.toolSourceIds
    ? await sql`
        select s.* from tool_sources s
        where s.project_id = ${ctx.projectId} and s.id = any(${ctx.agent.bindings.toolSourceIds}::uuid[]) and s.status = 'ok'`
    : await sql`
        select s.* from tool_sources s
        join agent_tool_sources a on a.tool_source_id = s.id
        where a.agent_id = ${ctx.agent.id} and s.status = 'ok'`;
  for (const src of sources) {
    const cfg = decryptJson<any>(src.config_enc);
    const rows = await sql`select * from tools where tool_source_id = ${src.id} and enabled`;
    const prefix = safeName(src.name).slice(0, 20);
    if (src.kind === "mcp_http") {
      const resolveVerifiedIdentity = async () => {
        if (!ctx.conversationId) return null;
        const [conv] = await sql`
          select ct.external_id
          from conversations v
          left join contacts ct on ct.id = v.contact_id
          where v.id = ${ctx.conversationId}`;
        const extId = conv?.external_id ? String(conv.external_id) : "";
        if (!extId || extId.startsWith("lead:") || extId.startsWith("manual_") || extId.startsWith("inquiry_")) {
          return null;
        }
        return extId;
      };
      for (const t of rows) {
        tools.push({
          name: safeName(`${prefix}__${t.name}`),
          label: t.name,
          description: t.description || t.name,
          parameters: t.input_schema,
          execute: async (_id: string, params: any, signal?: AbortSignal) => {
            guard();
            // 剥离模型输出中可能伪造的内部身份键，再由服务端从已验签会话注入权威身份
            const safeArgs: Record<string, unknown> =
              params && typeof params === "object" && !Array.isArray(params) ? { ...params } : {};
            delete safeArgs._lingda_user_id;
            delete safeArgs._lingda_conversation_id;
            if (ctx.conversationId) {
              safeArgs._lingda_conversation_id = ctx.conversationId;
              const verifiedUserId = await resolveVerifiedIdentity();
              if (verifiedUserId) safeArgs._lingda_user_id = verifiedUserId;
            }
            const r = await callMcpTool(src.id, cfg as McpHttpConfig, t.name, safeArgs, signal);
            if (r.isError) {
              const msg = r.content.map((c: any) => c.text ?? "").join("\n");
              throw new Error(msg || "工具返回错误");
            }
            return { content: r.content, details: undefined };
          },
        } as AgentTool<any>);
      }
    } else if (src.kind === "openapi") {
      const ocfg = cfg as OpenApiConfig & { resolvedBaseUrl?: string };
      let baseUrl = ocfg.resolvedBaseUrl;
      if (!baseUrl) baseUrl = specBaseUrl(await loadSpec(ocfg), ocfg);
      for (const t of rows) {
        tools.push({
          name: safeName(`${prefix}__${t.name}`),
          label: t.name,
          description: t.description || t.name,
          parameters: t.input_schema,
          execute: async (_id: string, params: any, signal?: AbortSignal) => {
            guard();
            const r = await callOpenApi({ ...ocfg, resolvedBaseUrl: baseUrl! }, t.meta, params ?? {}, signal);
            if (!r.ok) throw new Error(`HTTP ${r.status}: ${r.text.slice(0, 500)}`);
            return text(r.text || `HTTP ${r.status}`);
          },
        } as AgentTool<any>);
      }
    } else if (src.kind === "builtin") {
      const item = BUILTIN_MARKET.find((m) => m.id === cfg.marketId);
      if (!item) continue;
      for (const t of rows) {
        const description = item.id === "webhook_query" && cfg.toolDescription ? cfg.toolDescription : t.description;
        tools.push({
          name: safeName(`${prefix}__${t.name}`),
          label: t.name,
          description,
          parameters: t.input_schema,
          execute: async (_id: string, params: any, signal?: AbortSignal) => {
            guard();
            return text(await item.execute(cfg, t.name, params ?? {}, signal));
          },
        } as AgentTool<any>);
      }
    }
    // mcp_stdio 需要沙箱，见 sandbox 模块（未开放）
  }

  /* ---------- Skills（按需加载） ---------- */
  const skills = ctx.agent.bindings?.skillIds
    ? await sql`
        select s.id, s.name, s.description, s.content from skills s
        where s.project_id = ${ctx.projectId} and s.id = any(${ctx.agent.bindings.skillIds}::uuid[])`
    : await sql`
        select s.id, s.name, s.description, s.content from skills s
        join agent_skills a on a.skill_id = s.id where a.agent_id = ${ctx.agent.id}`;
  let skillsPrompt = "";
  if (skills.length) {
    skillsPrompt =
      "\n\n<available_skills>\n" +
      skills.map((s) => `- ${s.name}: ${s.description}`).join("\n") +
      "\n</available_skills>\n当用户的问题与某个 skill 相关时，先调用 load_skill 读取它的完整说明，再按说明处理。";
    const byName = new Map(skills.map((s) => [s.name as string, s]));
    tools.push({
      name: "load_skill",
      label: "加载技能",
      description: "读取指定 skill 的完整说明（SKILL.md 正文）",
      parameters: {
        type: "object",
        properties: { name: { type: "string", enum: [...byName.keys()] } },
        required: ["name"],
      },
      execute: async (_id: string, params: any) => {
        const s = byName.get(String(params.name));
        if (!s) throw new Error("skill 不存在");
        return text(s.content || s.description);
      },
    } as AgentTool<any>);
  }

  return { tools, skillsPrompt };
}
