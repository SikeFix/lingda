import { Hono } from "hono";
import { streamSSE } from "hono/streaming";
import { Agent, type AgentTool } from "@earendil-works/pi-agent-core";
import { z } from "zod";
import { can } from "@lingda/shared";
import { sql } from "../db.js";
import { env } from "../env.js";
import { assertPublicUrl, body } from "../lib/http.js";
import { encrypt, encryptJson, randomToken } from "../lib/crypto.js";
import { requireTeam } from "../lib/auth.js";
import { audit } from "../lib/audit.js";
import { enqueueIngest } from "../queue.js";
import { getTeamQuota, recordUsage } from "../billing/quota.js";
import { resolveAgentModel, sanitizeLlmError } from "../agent/models.js";
import { buildIntegrationPrompt } from "../lib/integration-prompt.js";
import { syncSource } from "./tools.js";
import type { AppEnv } from "../types.js";

export const copilotRoutes = new Hono<AppEnv>();

const chatInput = z.object({
  projectId: z.string().uuid().nullable().optional(),
  text: z.string().trim().min(1).max(4000),
  history: z.array(z.any()).default([]),
});

const ok = (data: unknown) => ({ content: [{ type: "text" as const, text: JSON.stringify(data) }], details: undefined });

const SYSTEM_PROMPT = `你是「灵答 AI 客服平台」的内置配置助手，帮用户在控制台用对话完成全部配置，不必手动填表单。

工作原则（高效沟通，先简问再落地）：
1. 收到需求后，先调用只读工具 list_workspace 了解当前团队/项目已有配置（客服、知识库、工具、Skills、渠道）。
2. 当用户提出宽泛或初次搭建需求（如"帮我配置一个客服"或点击场景模板发起搭建）且未提供业务细节时：**先不要直接调用任何写入工具**（create_project / upsert_agent / upsert_skill / add_knowledge / create_channel 等）。请用简洁的 **2~3 个编号问题**确认核心信息，每题附带默认推荐项以便用户一句话回复：
   1) **客服名称与服务范围**：面向什么产品或客户（默认按场景生成名称与定位）？
   2) **语气与关键规则**：偏热情亲切还是严谨专业？有没有需要重点处理的规则（如退换货/转人工条件）？
   3) **知识来源或官网链接**：是否直接粘贴产品介绍/FAQ 文本，或提供官网 URL 导入知识库？（没有可先跳过，直接发布网页浮窗）
   并在末尾提示：「可以直接回复你的想法、粘贴产品文档或网址；如果想先体验效果，点击下方 **按默认方案直接创建** 我就立刻为你建好。」
3. 以下情况**直接执行写入工具**，不再反复追问：
   - 用户已经回答问题、粘贴了大段产品资料/URL/OpenAPI/MCP 地址，或说了「按默认创建」「直接创建」「按默认方案」；
   - 用户给出明确具体的单步指令（如「把欢迎语改成…」「生成全栈接入提示词」「帮我补充 FAQ」）。
4. 创建/更新客服（upsert_agent）时，编写结构清晰的 Markdown systemPrompt（含 ## 身份与语气、## 职责范围、## 回答规则）、热情欢迎语及 3~4 个实用 quickReplies，默认设为 published；导入知识库或创建 Skill 后自动绑定到目标客服。
5. 配置完成后用简洁分点汇报已创建的客服/知识库/Skill/渠道，并说明「下方交付卡片支持一键复制浮窗代码和全栈 AI 接入提示词（可直接粘贴给 Cursor / Claude Code 等 AI 工具开发业务 MCP/知识库并嵌入网站）」。除非用户明确要求查看全文，回复中不必把整份全栈 AI 接入提示词原文冗长输出。`;

copilotRoutes.post("/teams/:teamId/copilot/chat", requireTeam("config.edit"), async (c) => {
  const teamId = c.req.param("teamId");
  const { role } = c.get("team");
  const user = c.get("user");
  const input = await body(c, chatInput);

  let currentProjectId: string | null = null;
  if (input.projectId) {
    const [p] = await sql`select id from projects where id = ${input.projectId} and team_id = ${teamId}`;
    if (p) currentProjectId = p.id;
  }

  const resolved = await resolveAgentModel(teamId, null, null);
  if (resolved.billable) {
    const quota = await getTeamQuota(teamId);
    if (quota.usedTokens >= quota.monthlyTokens) {
      return c.json({ error: "本月 Token 额度已用完，请升级套餐或配置自有模型 Key" }, 403);
    }
  }

  let mutated = false;

  async function resolveProject(pid?: string): Promise<string> {
    const candidate = pid || currentProjectId;
    if (candidate) {
      const [p] = await sql`select id from projects where id = ${candidate} and team_id = ${teamId}`;
      if (!p) throw new Error("项目不存在或不属于当前团队");
      currentProjectId = p.id;
      return p.id;
    }
    const projects = await sql`select id from projects where team_id = ${teamId} order by created_at`;
    if (projects.length === 1) {
      currentProjectId = projects[0].id;
      return projects[0].id;
    }
    if (projects.length === 0) throw new Error("当前团队还没有项目，请先调用 create_project 创建一个项目");
    throw new Error("当前团队有多个项目，请先调用 list_workspace 查看并在工具参数中指定 projectId");
  }

  const tools: AgentTool<any>[] = [
    {
      name: "list_workspace",
      label: "查看当前配置",
      description: "查看当前团队的项目列表，以及当前项目下的 AI 客服、知识库、工具/MCP、Skills 和发布渠道",
      parameters: {
        type: "object",
        properties: { projectId: { type: "string", description: "可选，指定要查看的项目 ID" } },
      },
      execute: async (_id, params: any) => {
        const projects = await sql`select id, name, description, created_at from projects where team_id = ${teamId} order by created_at`;
        const pid = params?.projectId || currentProjectId || (projects.length === 1 ? projects[0].id : null);
        if (!pid) return ok({ projects, currentProjectId: null });
        const [proj] = await sql`select id, name, description from projects where id = ${pid} and team_id = ${teamId}`;
        if (!proj) return ok({ projects, currentProjectId: null });
        currentProjectId = proj.id;
        const [agents, kbs, toolSources, skills, channels] = await Promise.all([
          sql`select id, name, system_prompt, welcome_message, builtin_tools, appearance, status from agents where project_id = ${pid} order by created_at`,
          sql`select id, name, description from knowledge_bases where project_id = ${pid} order by created_at`,
          sql`select id, kind, name, status, last_error from tool_sources where project_id = ${pid} order by created_at`,
          sql`select id, name, description from skills where project_id = ${pid} order by name`,
          sql`select id, name, kind, agent_id, public_key, enabled from channels where project_id = ${pid} order by created_at`,
        ]);
        return ok({
          projects,
          currentProject: proj,
          agents,
          knowledgeBases: kbs,
          toolSources,
          skills,
          channels: channels.map((ch) => {
            const chatUrl = `${env.PUBLIC_URL}/c/${ch.public_key}`;
            return {
              ...ch,
              chat_url: chatUrl,
              embed_code:
                ch.kind === "widget"
                  ? `<script src="${env.PUBLIC_URL}/widget.js" data-channel="${ch.public_key}" async></script>`
                  : null,
              ai_integration_prompt:
                ch.kind !== "wechat_mp"
                  ? buildIntegrationPrompt({
                      channelName: ch.name,
                      publicKey: ch.public_key,
                      publicUrl: env.PUBLIC_URL,
                      chatUrl,
                      kind: ch.kind,
                      allowedOrigins: [],
                    })
                  : null,
            };
          }),
        });
      },
    },
    {
      name: "create_project",
      label: "创建项目",
      description: "在当前团队下新建一个项目",
      parameters: {
        type: "object",
        properties: {
          name: { type: "string", description: "项目名称，如：官网客服" },
          description: { type: "string", description: "项目描述" },
        },
        required: ["name"],
      },
      execute: async (_id, params: any) => {
        if (!can(role, "project.manage")) throw new Error("当前成员角色没有创建项目的权限");
        const quota = await getTeamQuota(teamId);
        const [{ count }] = await sql`select count(*)::int as count from projects where team_id = ${teamId}`;
        if (count >= quota.maxProjects) throw new Error(`当前套餐最多 ${quota.maxProjects} 个项目，请升级套餐`);
        const [p] = await sql`
          insert into projects (team_id, name, description)
          values (${teamId}, ${String(params.name).trim()}, ${String(params.description ?? "")})
          returning id, name, description`;
        currentProjectId = p.id;
        mutated = true;
        await audit(teamId, user.id, "project.create", p.id, { via: "copilot" });
        return ok(p);
      },
    },
    {
      name: "upsert_agent",
      label: "配置 AI 客服",
      description: "新建或更新 AI 客服，并可同时绑定知识库、工具源和 Skills",
      parameters: {
        type: "object",
        properties: {
          agentId: { type: "string", description: "更新已有客服时传入；留空则新建" },
          projectId: { type: "string", description: "项目 ID，可选" },
          name: { type: "string", description: "客服名称" },
          systemPrompt: { type: "string", description: "系统提示词（身份、语气、职责、规则）" },
          welcomeMessage: { type: "string", description: "访客打开聊天的欢迎语" },
          quickReplies: { type: "array", items: { type: "string" }, description: "最多 6 个快捷问题" },
          color: { type: "string", description: "主题色 hex，如 #4F46E5" },
          position: { type: "string", enum: ["right", "left"] },
          title: { type: "string", description: "浮窗顶部标题" },
          builtinTools: { type: "array", items: { type: "string" }, description: "可选 kb_search, handoff_to_human, get_current_time, collect_contact_info" },
          status: { type: "string", enum: ["draft", "published"] },
          bindKnowledgeBaseIds: { type: "array", items: { type: "string" } },
          bindToolSourceIds: { type: "array", items: { type: "string" } },
          bindSkillIds: { type: "array", items: { type: "string" } },
        },
      },
      execute: async (_id, params: any) => {
        let aid = params.agentId as string | undefined;
        let pid: string;
        if (aid) {
          const [existing] = await sql`select * from agents where id = ${aid} and team_id = ${teamId}`;
          if (!existing) throw new Error("客服不存在或无权修改");
          pid = existing.project_id;
          currentProjectId = pid;
          const prevApp = (existing.appearance ?? {}) as Record<string, any>;
          const nextApp = {
            ...prevApp,
            ...(params.color !== undefined ? { color: params.color } : {}),
            ...(params.position !== undefined ? { position: params.position } : {}),
            ...(params.title !== undefined ? { title: params.title } : {}),
            ...(params.quickReplies !== undefined ? { quickReplies: params.quickReplies.slice(0, 6) } : {}),
          };
          await sql`
            update agents set
              name = ${params.name ?? existing.name},
              system_prompt = ${params.systemPrompt ?? existing.system_prompt},
              welcome_message = ${params.welcomeMessage ?? existing.welcome_message},
              builtin_tools = ${sql.json(params.builtinTools ?? existing.builtin_tools)},
              appearance = ${sql.json(nextApp)},
              status = ${params.status ?? existing.status},
              updated_at = now()
            where id = ${aid}`;
        } else {
          pid = await resolveProject(params.projectId);
          if (!params.name) throw new Error("新建客服需要提供 name");
          const appObj: Record<string, any> = {};
          if (params.color) appObj.color = params.color;
          if (params.position) appObj.position = params.position;
          if (params.title) appObj.title = params.title;
          if (params.quickReplies) appObj.quickReplies = params.quickReplies.slice(0, 6);
          const [created] = await sql`
            insert into agents (team_id, project_id, name, system_prompt, welcome_message, builtin_tools, appearance, status)
            values (${teamId}, ${pid}, ${String(params.name)}, ${String(params.systemPrompt ?? "")},
              ${String(params.welcomeMessage ?? "你好，我是智能客服，有什么可以帮你？")},
              ${sql.json(params.builtinTools ?? ["kb_search", "handoff_to_human", "get_current_time"])},
              ${sql.json(appObj)}, ${params.status ?? "published"})
            returning id`;
          aid = created.id;
        }
        if (params.bindKnowledgeBaseIds?.length) {
          await sql`insert into agent_knowledge_bases (agent_id, knowledge_base_id)
                    select ${aid!}, id from knowledge_bases where project_id = ${pid} and id = any(${params.bindKnowledgeBaseIds}::uuid[])
                    on conflict do nothing`;
        }
        if (params.bindToolSourceIds?.length) {
          await sql`insert into agent_tool_sources (agent_id, tool_source_id)
                    select ${aid!}, id from tool_sources where project_id = ${pid} and id = any(${params.bindToolSourceIds}::uuid[])
                    on conflict do nothing`;
        }
        if (params.bindSkillIds?.length) {
          await sql`insert into agent_skills (agent_id, skill_id)
                    select ${aid!}, id from skills where project_id = ${pid} and id = any(${params.bindSkillIds}::uuid[])
                    on conflict do nothing`;
        }
        const [final] = await sql`select id, name, status from agents where id = ${aid!}`;
        mutated = true;
        return ok(final);
      },
    },
    {
      name: "add_knowledge",
      label: "导入知识库",
      description: "向项目知识库导入文本、问答对或抓取网址，并可选绑定到指定客服",
      parameters: {
        type: "object",
        properties: {
          projectId: { type: "string" },
          knowledgeBaseId: { type: "string", description: "可选，不传则新建或按名称创建知识库" },
          knowledgeBaseName: { type: "string", description: "新建知识库时的名称，默认「默认知识库」" },
          title: { type: "string", description: "文档标题" },
          sourceType: { type: "string", enum: ["text", "qa", "url"] },
          content: { type: "string", description: "sourceType 为 text 或 qa 时的正文" },
          sourceUrl: { type: "string", description: "sourceType 为 url 时的网页地址" },
          bindAgentId: { type: "string", description: "可选，自动绑定到该客服" },
        },
        required: ["title", "sourceType"],
      },
      execute: async (_id, params: any) => {
        const pid = await resolveProject(params.projectId);
        let kbId = params.knowledgeBaseId as string | undefined;
        if (kbId) {
          const [kb] = await sql`select id from knowledge_bases where id = ${kbId} and project_id = ${pid}`;
          if (!kb) throw new Error("知识库不存在或不属于当前项目");
        } else {
          const kbName = String(params.knowledgeBaseName || "默认知识库").trim();
          const [existingKb] = await sql`select id from knowledge_bases where project_id = ${pid} and name = ${kbName} limit 1`;
          if (existingKb) {
            kbId = existingKb.id;
          } else {
            const [createdKb] = await sql`
              insert into knowledge_bases (team_id, project_id, name, description)
              values (${teamId}, ${pid}, ${kbName}, '') returning id`;
            kbId = createdKb.id;
          }
        }
        if (params.sourceType === "url") {
          if (!params.sourceUrl) throw new Error("缺少 sourceUrl");
          assertPublicUrl(params.sourceUrl);
        } else if (!String(params.content ?? "").trim()) {
          throw new Error("content 不能为空");
        }
        const [doc] = await sql`
          insert into documents (team_id, knowledge_base_id, title, source_type, source_url, content)
          values (${teamId}, ${kbId!}, ${String(params.title)}, ${params.sourceType}, ${params.sourceUrl ?? null}, ${params.content ?? null})
          returning id, title, status`;
        await enqueueIngest(doc.id);
        if (params.bindAgentId) {
          await sql`insert into agent_knowledge_bases (agent_id, knowledge_base_id)
                    select id, ${kbId!} from agents where id = ${params.bindAgentId} and project_id = ${pid}
                    on conflict do nothing`;
        }
        mutated = true;
        return ok({ knowledgeBaseId: kbId, document: doc });
      },
    },
    {
      name: "upsert_skill",
      label: "配置 Skill",
      description: "创建或更新 Skill（业务操作规范），并可选绑定到指定客服",
      parameters: {
        type: "object",
        properties: {
          projectId: { type: "string" },
          name: { type: "string", description: "小写字母、数字和连字符，如 refund-policy" },
          description: { type: "string", description: "适用场景说明" },
          content: { type: "string", description: "Markdown 格式的详细处理步骤" },
          bindAgentId: { type: "string", description: "可选，自动绑定到该客服" },
        },
        required: ["name", "description", "content"],
      },
      execute: async (_id, params: any) => {
        const pid = await resolveProject(params.projectId);
        let name = String(params.name).trim().toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/^-+|-+$/g, "");
        if (!name || !/^[a-z0-9][a-z0-9-]*$/.test(name)) name = `skill-${Date.now().toString(36)}`;
        const [row] = await sql`
          insert into skills (team_id, project_id, name, description, content)
          values (${teamId}, ${pid}, ${name}, ${String(params.description)}, ${String(params.content)})
          on conflict (project_id, name) do update
            set description = excluded.description, content = excluded.content,
                version = skills.version + 1, updated_at = now()
          returning id, name, version`;
        if (params.bindAgentId) {
          await sql`insert into agent_skills (agent_id, skill_id)
                    select id, ${row.id} from agents where id = ${params.bindAgentId} and project_id = ${pid}
                    on conflict do nothing`;
        }
        mutated = true;
        return ok(row);
      },
    },
    {
      name: "add_tool_source",
      label: "接入工具",
      description: "为项目接入远程 MCP（mcp_http）、OpenAPI（openapi）或内置工具（builtin），自动同步工具并可选绑定给客服",
      parameters: {
        type: "object",
        properties: {
          projectId: { type: "string" },
          kind: { type: "string", enum: ["mcp_http", "openapi", "builtin"] },
          name: { type: "string", description: "工具源名称" },
          description: { type: "string" },
          config: { type: "object", description: "配置对象，如 {url, headers} 或 {specUrl} 或 {marketId, url}" },
          bindAgentId: { type: "string", description: "可选，自动绑定到该客服" },
        },
        required: ["kind", "name", "config"],
      },
      execute: async (_id, params: any) => {
        const pid = await resolveProject(params.projectId);
        const [row] = await sql`
          insert into tool_sources (team_id, project_id, kind, name, description, config_enc)
          values (${teamId}, ${pid}, ${params.kind}, ${String(params.name)}, ${String(params.description ?? "")}, ${encryptJson(params.config ?? {})})
          returning id`;
        let syncInfo: any;
        try {
          syncInfo = await syncSource(row.id);
        } catch (e: any) {
          syncInfo = { error: String(e?.message ?? e) };
        }
        if (params.bindAgentId) {
          await sql`insert into agent_tool_sources (agent_id, tool_source_id)
                    select id, ${row.id} from agents where id = ${params.bindAgentId} and project_id = ${pid}
                    on conflict do nothing`;
        }
        mutated = true;
        return ok({ id: row.id, ...syncInfo });
      },
    },
    {
      name: "create_channel",
      label: "生成发布渠道",
      description: "为指定 AI 客服生成网页浮窗（widget）或独立聊天页（page）渠道，返回嵌入代码与访问链接",
      parameters: {
        type: "object",
        properties: {
          projectId: { type: "string" },
          agentId: { type: "string", description: "要绑定的客服 ID" },
          kind: { type: "string", enum: ["widget", "page"], description: "默认 widget" },
          name: { type: "string", description: "渠道名称，默认「官网浮窗」" },
          allowedOrigins: { type: "array", items: { type: "string" }, description: "可选，允许嵌入的域名列表" },
        },
        required: ["agentId"],
      },
      execute: async (_id, params: any) => {
        const pid = await resolveProject(params.projectId);
        const [ag] = await sql`select id from agents where id = ${params.agentId} and project_id = ${pid}`;
        if (!ag) throw new Error("客服不存在或不属于当前项目");
        const kind = params.kind === "page" ? "page" : "widget";
        const publicKey = `ch_${randomToken(12)}`;
        const [row] = await sql`
          insert into channels (team_id, project_id, agent_id, kind, name, public_key, allowed_origins, identity_secret_enc, config, enabled)
          values (${teamId}, ${pid}, ${ag.id}, ${kind}, ${String(params.name ?? (kind === "widget" ? "官网浮窗" : "在线聊天页"))},
            ${publicKey}, ${params.allowedOrigins ?? []}, ${encrypt(randomToken(24))}, '{}'::jsonb, true)
          returning id, name, kind, public_key`;
        mutated = true;
        const chatUrl = `${env.PUBLIC_URL}/c/${row.public_key}`;
        return ok({
          ...row,
          chat_url: chatUrl,
          embed_code:
            kind === "widget"
              ? `<script src="${env.PUBLIC_URL}/widget.js" data-channel="${row.public_key}" async></script>`
              : null,
          ai_integration_prompt: buildIntegrationPrompt({
            channelName: row.name,
            publicKey: row.public_key,
            publicUrl: env.PUBLIC_URL,
            chatUrl,
            kind,
            allowedOrigins: params.allowedOrigins ?? [],
          }),
        });
      },
    },
  ];

  return streamSSE(c, async (stream) => {
    try {
      const history = (input.history ?? []).filter((m) => m?.role !== "system").slice(-30);
      const piAgent = new Agent({
        initialState: {
          systemPrompt: SYSTEM_PROMPT,
          model: resolved.model,
          thinkingLevel: "off",
          tools,
          messages: history,
        },
        streamFn: (model: any, context: any, options: any) =>
          resolved.models.streamSimple(model, context, {
            ...options,
            apiKey: resolved.apiKey,
            temperature: 0.3,
          }),
      } as any);

      const usage = { input: 0, output: 0 };
      piAgent.subscribe(async (event: any) => {
        switch (event.type) {
          case "message_update": {
            const ev = event.assistantMessageEvent;
            if (ev?.type === "text_delta" && ev.delta) {
              await stream.writeSSE({ event: "delta", data: JSON.stringify({ type: "delta", text: ev.delta }) });
            }
            break;
          }
          case "message_end": {
            const m = event.message;
            if (m?.role === "assistant" && m.usage) {
              usage.input += Number(m.usage.input ?? 0) + Number(m.usage.cacheRead ?? 0);
              usage.output += Number(m.usage.output ?? 0);
            }
            break;
          }
          case "tool_execution_start":
            await stream.writeSSE({
              event: "tool_start",
              data: JSON.stringify({ type: "tool_start", id: event.toolCallId, name: event.toolName }),
            });
            break;
          case "tool_execution_end":
            await stream.writeSSE({
              event: "tool_end",
              data: JSON.stringify({
                type: "tool_end",
                id: event.toolCallId,
                name: event.toolName,
                isError: Boolean(event.isError ?? event.result?.isError),
              }),
            });
            break;
        }
      });

      if (c.req.raw.signal) {
        c.req.raw.signal.addEventListener("abort", () => piAgent.abort?.(), { once: true });
      }

      await piAgent.prompt(input.text);

      const nextHistory = (piAgent.state.messages as any[]).filter((m) => m?.role !== "system");
      const last = [...nextHistory].reverse().find((m) => m.role === "assistant");
      if (last?.stopReason === "error" || piAgent.state.errorMessage) {
        throw new Error(sanitizeLlmError(last?.errorMessage ?? piAgent.state.errorMessage, "console"));
      }

      await recordUsage({
        teamId,
        projectId: currentProjectId,
        kind: "llm_tokens",
        quantity: usage.input + usage.output,
        billable: resolved.billable,
        meta: { copilot: true, model: resolved.model.id, input: usage.input, output: usage.output },
      });

      await stream.writeSSE({ event: "history", data: JSON.stringify(nextHistory.slice(-40)) });
      let channels: any[] = [];
      if (currentProjectId && (mutated || /渠道|嵌入|接入|提示词|浮窗|测试|上线/i.test(input.text))) {
        const rows = await sql`
          select name, kind, public_key, allowed_origins
          from channels
          where project_id = ${currentProjectId} and team_id = ${teamId} and enabled and kind in ('widget', 'page')
          order by created_at desc
          limit 3`;
        channels = rows.map((ch) => {
          const chatUrl = `${env.PUBLIC_URL}/c/${ch.public_key}`;
          return {
            name: ch.name,
            kind: ch.kind,
            chat_url: chatUrl,
            embed_code:
              ch.kind === "widget"
                ? `<script src="${env.PUBLIC_URL}/widget.js" data-channel="${ch.public_key}" async></script>`
                : null,
            ai_integration_prompt: buildIntegrationPrompt({
              channelName: ch.name,
              publicKey: ch.public_key,
              publicUrl: env.PUBLIC_URL,
              chatUrl,
              kind: ch.kind,
              allowedOrigins: ch.allowed_origins ?? [],
            }),
          };
        });
      }
      await stream.writeSSE({
        event: "done",
        data: JSON.stringify({ type: "done", mutated, projectId: currentProjectId, usage, channels }),
      });
    } catch (e: any) {
      await stream.writeSSE({
        event: "error",
        data: JSON.stringify({ type: "error", message: sanitizeLlmError(e, "console") }),
      });
    }
  });
});
