import { Hono } from "hono";
import { streamSSE } from "hono/streaming";
import { Agent } from "@earendil-works/pi-agent-core";
import { z } from "zod";
import { channelInput } from "@lingda/shared";
import { sql } from "../db.js";
import { env } from "../env.js";
import { body, fail } from "../lib/http.js";
import { assertProjectAccess, assertRowAccess } from "../lib/auth.js";
import { decrypt, encrypt, randomToken } from "../lib/crypto.js";
import { fetchBusinessContext } from "../lib/business-context.js";
import { projectChannel, publishConvEvent, publishProjectEvent, subscribeChannel } from "../lib/events.js";
import { buildIntegrationPrompt } from "../lib/integration-prompt.js";
import { getTeamQuota, recordUsage } from "../billing/quota.js";
import { resolveAgentModel, sanitizeLlmError } from "../agent/models.js";
import { runHousekeeping } from "../lib/housekeeping.js";
import { deliverHumanReply } from "../channels/wechat-worker.js";
import { completeText } from "../lib/llm-simple.js";
import type { AppEnv } from "../types.js";

export const channelRoutes = new Hono<AppEnv>();

function present(row: any) {
  const { identity_secret_enc, ...rest } = row;
  const chatUrl = `${env.PUBLIC_URL}/c/${row.public_key}`;
  const embed =
    row.kind === "widget"
      ? `<script src="${env.PUBLIC_URL}/widget.js" data-channel="${row.public_key}" async></script>`
      : null;
  return {
    ...rest,
    identity_secret: decrypt(identity_secret_enc),
    chat_url: chatUrl,
    embed_code: embed,
    ai_integration_prompt:
      row.kind === "widget" || row.kind === "page"
        ? buildIntegrationPrompt({
            channelName: row.name,
            publicKey: row.public_key,
            publicUrl: env.PUBLIC_URL,
            chatUrl,
            kind: row.kind,
            allowedOrigins: row.allowed_origins ?? [],
          })
        : null,
    wechat_callback: row.kind === "wechat_mp" ? `${env.PUBLIC_URL}/api/channels/wechat/${row.id}` : null,
    wecom_callback: row.kind === "wecom" ? `${env.PUBLIC_URL}/api/channels/wecom/${row.id}` : null,
    email_inbound_url: row.kind === "email" ? `${env.PUBLIC_URL}/api/channels/email/${row.id}/inbound` : null,
  };
}

channelRoutes.get("/projects/:projectId/channels", async (c) => {
  await assertProjectAccess(c, c.req.param("projectId"), "data.view");
  const rows = await sql`select c.*, a.name as agent_name from channels c left join agents a on a.id = c.agent_id
                         where c.project_id = ${c.req.param("projectId")} order by c.created_at`;
  return c.json(rows.map(present));
});

channelRoutes.post("/projects/:projectId/channels", async (c) => {
  const pid = c.req.param("projectId");
  const teamId = await assertProjectAccess(c, pid, "config.edit");
  const input = await body(c, channelInput);
  if (input.agentId) {
    const [a] = await sql`select id from agents where id = ${input.agentId} and project_id = ${pid}`;
    if (!a) fail(400, "客服不属于该项目");
  }
  const [row] = await sql`
    insert into channels (team_id, project_id, agent_id, kind, name, public_key, allowed_origins, identity_secret_enc, config, enabled)
    values (${teamId}, ${pid}, ${input.agentId}, ${input.kind}, ${input.name}, ${"ch_" + randomToken(12)},
            ${input.allowedOrigins}, ${encrypt(randomToken(24))}, ${sql.json(input.config as any)}, ${input.enabled})
    returning *`;
  return c.json(present(row), 201);
});

channelRoutes.put("/channels/:id", async (c) => {
  const id = c.req.param("id");
  await assertRowAccess(c, "channels", id, "config.edit");
  const input = await body(c, channelInput.omit({ kind: true }));
  const [row] = await sql`
    update channels set name = ${input.name}, agent_id = ${input.agentId}, allowed_origins = ${input.allowedOrigins},
      config = ${sql.json(input.config as any)}, enabled = ${input.enabled}
    where id = ${id} returning *`;
  return c.json(present(row));
});

channelRoutes.post("/channels/:id/rotate-secret", async (c) => {
  await assertRowAccess(c, "channels", c.req.param("id"), "config.edit");
  const [row] = await sql`update channels set identity_secret_enc = ${encrypt(randomToken(24))}
                          where id = ${c.req.param("id")} returning *`;
  return c.json(present(row));
});

channelRoutes.delete("/channels/:id", async (c) => {
  await assertRowAccess(c, "channels", c.req.param("id"), "config.edit");
  await sql`delete from channels where id = ${c.req.param("id")}`;
  return c.json({ ok: true });
});

/* ---------- 会话（坐席工作台） ---------- */

channelRoutes.get("/projects/:projectId/conversations", async (c) => {
  await assertProjectAccess(c, c.req.param("projectId"), "data.view");
  const status = c.req.query("status");
  const q = c.req.query("q")?.trim();
  const pat = q ? `%${q}%` : null;
  const statusCond =
    status === "archived"
      ? sql`and v.archived_at is not null`
      : status
        ? sql`and v.archived_at is null and v.status = ${status}`
        : sql`and v.archived_at is null`;
  const rows = await sql`
    select v.id, v.status, v.title, v.visitor_id, v.source, v.tags, v.summary, v.assignee_id, v.meta,
      v.last_message_at, v.created_at, v.archived_at, v.archive_reason, v.closed_at,
      ch.name as channel_name, a.name as agent_name,
      coalesce(nullif(m.display_name,''), nullif(u.nickname,''), nullif(u.id::text,''), null) as assignee_name,
      coalesce(nullif(m.display_avatar,''), u.avatar) as assignee_avatar,
      ct.name as contact_name,
      exists(select 1 from messages md where md.conversation_id = v.id and md.meta->'feedback'->>'rating' = 'down') as has_downvote,
      (select content from messages m2 where m2.conversation_id = v.id and m2.role in ('user','assistant','human_agent')
         order by m2.id desc limit 1) as last_message
    from conversations v
    left join channels ch on ch.id = v.channel_id
    left join agents a on a.id = v.agent_id
    left join users u on u.id = v.assignee_id
    left join members m on m.team_id = v.team_id and m.user_id = v.assignee_id
    left join contacts ct on ct.id = v.contact_id
    where v.project_id = ${c.req.param("projectId")}
      ${statusCond}
      ${
        pat
          ? sql`and (coalesce(v.title,'') ilike ${pat} or coalesce(v.visitor_id,'') ilike ${pat}
                     or coalesce(ct.name,'') ilike ${pat} or coalesce(ct.phone,'') ilike ${pat}
                     or exists(select 1 from messages m2 where m2.conversation_id = v.id and m2.content ilike ${pat}))`
          : sql``
      }
    order by v.last_message_at desc limit 200`;
  return c.json(rows);
});

channelRoutes.get("/conversations/:id", async (c) => {
  await assertRowAccess(c, "conversations", c.req.param("id"), "data.view");
  const [conv] = await sql`
    select v.id, v.project_id, p.name as project_name, p.settings as project_settings,
      v.status, v.title, v.visitor_id, v.assignee_id, v.meta,
      v.archived_at, v.archive_reason, v.closed_at,
      coalesce(nullif(m.display_name,''), nullif(u.nickname,''), null) as assignee_name,
      coalesce(nullif(m.display_avatar,''), u.avatar) as assignee_avatar,
      v.tags, v.summary, v.agent_id, v.channel_id, v.contact_id, v.created_at,
      ch.name as channel_name,
      ct.name as contact_name, ct.phone as contact_phone, ct.email as contact_email, ct.attributes as contact_attrs
    from conversations v
    left join projects p on p.id = v.project_id
    left join channels ch on ch.id = v.channel_id
    left join users u on u.id = v.assignee_id
    left join members m on m.team_id = v.team_id and m.user_id = v.assignee_id
    left join contacts ct on ct.id = v.contact_id
    where v.id = ${c.req.param("id")}`;
  const [messages, toolCalls, tickets] = await Promise.all([
    sql`select id, role, content, meta, created_at from messages where conversation_id = ${conv.id} order by id`,
    sql`select id, tool_name, args, left(result, 1200) as result, is_error, duration_ms, created_at from tool_calls where conversation_id = ${conv.id} order by id desc limit 50`,
    sql`select t.id, t.ticket_no, t.title, t.description, t.status, t.priority, t.due_at, t.created_at, u.nickname as assignee_name
        from tickets t left join users u on u.id = t.assignee_id
        where t.conversation_id = ${conv.id} or (${conv.contact_id}::uuid is not null and t.contact_id = ${conv.contact_id})
        order by t.created_at desc limit 10`,
  ]);
  const contact = conv.contact_id
    ? {
        id: conv.contact_id,
        name: conv.contact_name,
        phone: conv.contact_phone,
        email: conv.contact_email,
        attributes: conv.contact_attrs ?? {},
      }
    : null;
  const cannedReplies = conv.project_settings?.cannedReplies ?? [];
  const { project_settings: _ps, ...convClean } = conv;
  return c.json({ ...convClean, contact, messages, tool_calls: toolCalls, tickets, canned_replies: cannedReplies });
});

/** 实时拉取或查看客户在外部业务系统中的资料与订单 */
channelRoutes.get("/conversations/:id/business-context", async (c) => {
  const convId = c.req.param("id");
  await assertRowAccess(c, "conversations", convId, "data.view");
  const [conv] = await sql`
    select v.id, v.project_id, v.visitor_id, v.contact_id,
      ct.external_id, ct.name, ct.phone, ct.email, ct.attributes
    from conversations v
    left join contacts ct on ct.id = v.contact_id
    where v.id = ${convId}`;
  if (!conv) fail(404, "会话不存在");
  const contact = conv.contact_id
    ? {
        external_id: conv.external_id,
        name: conv.name,
        phone: conv.phone,
        email: conv.email,
        attributes: conv.attributes,
      }
    : null;
  const ctx = await fetchBusinessContext({
    projectId: conv.project_id,
    conversationId: conv.id,
    visitorId: conv.visitor_id,
    contact,
  });
  return c.json(ctx);
});

/** 项目实时事件流（新消息、转人工、状态变更） */
channelRoutes.get("/projects/:projectId/events", async (c) => {
  const projectId = c.req.param("projectId");
  await assertProjectAccess(c, projectId, "data.view");
  c.header("X-Accel-Buffering", "no");
  c.header("Cache-Control", "no-cache, no-transform");
  return streamSSE(c, async (stream) => {
    await stream.writeln(": connected\n").catch(() => {});
    const unsub = await subscribeChannel(projectChannel(projectId), (ev) => {
      stream.writeSSE({ event: ev.type, data: JSON.stringify(ev) }).catch(() => {});
    });
    const timer = setInterval(() => {
      stream.writeln(": ping\n").catch(() => {});
    }, 15000);
    await new Promise<void>((resolve) => {
      if (c.req.raw.signal.aborted) return resolve();
      c.req.raw.signal.addEventListener("abort", () => resolve(), { once: true });
    });
    clearInterval(timer);
    await unsub();
  });
});

/** 坐席接管 / 交回 AI / 关闭 */
channelRoutes.post("/conversations/:id/status", async (c) => {
  const id = c.req.param("id");
  await assertRowAccess(c, "conversations", id, "conversation.handle");
  const { status } = await body(c, z.object({ status: z.enum(["ai", "human", "closed"]) }));
  const user = c.get("user");
  const [conv] = await sql`
    update conversations set status = ${status},
      assignee_id = ${status === "human" ? user.id : null},
      closed_at = ${status === "closed" ? sql`now()` : sql`null`},
      archived_at = ${status === "closed" ? sql`archived_at` : sql`null`},
      archive_reason = ${status === "closed" ? sql`archive_reason` : sql`null`}
    where id = ${id} returning team_id, project_id`;
  const [mem] = await sql`select display_name from members where team_id = ${conv.team_id} and user_id = ${user.id}`;
  const displayName = mem?.display_name || user.nickname || "客服坐席";
  const label = { ai: "已交回 AI 客服", human: `${displayName} 已接入`, closed: "会话已结束" }[status];
  const [sysMsg] = await sql`
    insert into messages (conversation_id, team_id, role, content)
    values (${id}, ${conv.team_id}, 'system', ${label})
    returning id, role, content, created_at`;
  await publishProjectEvent(conv.project_id, { type: "status", conversationId: id, status });
  await publishConvEvent(id, { type: "status", status });
  await publishConvEvent(id, { type: "message", message: sysMsg as any });
  return c.json({ ok: true });
});

/** 手动归档或取消归档会话 */
channelRoutes.post("/conversations/:id/archive", async (c) => {
  const id = c.req.param("id");
  await assertRowAccess(c, "conversations", id, "conversation.handle");
  const input = await body(
    c,
    z.object({
      archived: z.boolean(),
      reason: z.string().trim().max(120).optional(),
    }),
  );
  const [conv] = input.archived
    ? await sql`
        update conversations
        set archived_at = now(),
            archive_reason = ${input.reason || "坐席手动归档"},
            status = case when status != 'closed' then 'closed' else status end,
            closed_at = coalesce(closed_at, now())
        where id = ${id}
        returning team_id, project_id, status, archived_at, archive_reason`
    : await sql`
        update conversations
        set archived_at = null,
            archive_reason = null
        where id = ${id}
        returning team_id, project_id, status, archived_at, archive_reason`;
  if (!conv) fail(404, "会话不存在");
  await publishProjectEvent(conv.project_id, { type: "housekeeping", conversationId: id });
  return c.json({
    ok: true,
    status: conv.status,
    archived_at: conv.archived_at,
    archive_reason: conv.archive_reason,
  });
});

/** 手动触发项目级 AI 会话整理与自动归档 */
channelRoutes.post("/projects/:projectId/conversations/housekeeping", async (c) => {
  const projectId = c.req.param("projectId");
  await assertProjectAccess(c, projectId, "conversation.handle");
  const raw = await c.req.json().catch(() => ({}));
  const parsed = z.object({ useAi: z.boolean().optional() }).safeParse(raw);
  const useAi = parsed.success ? (parsed.data.useAi ?? true) : true;
  const stats = await runHousekeeping({ projectId, useAi, maxAiBatch: 25 });
  return c.json(stats);
});

/** 坐席邀请访客进行满意度评价 */
channelRoutes.post("/conversations/:id/invite-csat", async (c) => {
  const id = c.req.param("id");
  await assertRowAccess(c, "conversations", id, "conversation.handle");
  const invitedAt = new Date().toISOString();
  const [conv] = await sql`
    update conversations
    set meta = coalesce(meta, '{}'::jsonb) || jsonb_build_object('csatInvitedAt', ${invitedAt}::text)
    where id = ${id}
    returning team_id, project_id`;
  if (!conv) fail(404, "会话不存在");
  const [sysMsg] = await sql`
    insert into messages (conversation_id, team_id, role, content, meta)
    values (${id}, ${conv.team_id}, 'system', '客服邀请您对本次服务进行满意度评价', ${sql.json({ csatInvite: true })})
    returning id, role, content, created_at`;
  await publishProjectEvent(conv.project_id, { type: "message", conversationId: id });
  await publishConvEvent(id, { type: "csat_invite" });
  await publishConvEvent(id, { type: "message", message: { ...(sysMsg as any), csat_invite: true } });
  return c.json({ ok: true });
});

/** 坐席回复或内部备注 */
channelRoutes.post("/conversations/:id/messages", async (c) => {
  const id = c.req.param("id");
  await assertRowAccess(c, "conversations", id, "conversation.handle");
  const input = await body(
    c,
    z.object({
      content: z.string().min(1).max(4000),
      note: z.boolean().default(false),
      /** 坐席用中文写，自动翻译成访客语言后发送（如 en / ja / ko） */
      translateTo: z.string().trim().max(20).optional(),
    }),
  );
  const user = c.get("user");
  const [conv] = await sql`select team_id, project_id, status from conversations where id = ${id}`;
  let outgoing = input.content;
  let original: string | null = null;
  if (!input.note && input.translateTo && !/^zh(-cn|-hans)?$/i.test(input.translateTo)) {
    try {
      outgoing = await translateText(conv.team_id, conv.project_id, input.content, input.translateTo);
      original = input.content;
    } catch (e: any) {
      fail(502, `翻译失败：${sanitizeLlmError(e, "console")}`);
    }
  }
  const [mem] = await sql`select display_name, display_avatar, display_title from members where team_id = ${conv.team_id} and user_id = ${user.id}`;
  const displayName = mem?.display_name || user.nickname || "客服坐席";
  const displayAvatar = mem?.display_avatar || user.avatar || null;
  const displayTitle = mem?.display_title || user.title || "";
  let statusChanged = false;
  if (!input.note && conv.status === "ai") {
    await sql`update conversations set status = 'human', assignee_id = ${user.id} where id = ${id}`;
    statusChanged = true;
  }
  const [msg] = await sql`
    insert into messages (conversation_id, team_id, role, content, meta)
    values (${id}, ${conv.team_id}, ${input.note ? "note" : "human_agent"}, ${outgoing},
            ${sql.json({
              userId: user.id,
              nickname: displayName,
              avatar: displayAvatar,
              title: displayTitle,
              ...(original ? { original, translatedTo: input.translateTo } : {}),
            } as any)})
    returning id, role, content, meta, created_at`;
  await sql`update conversations set last_message_at = now() where id = ${id}`;
  await publishProjectEvent(conv.project_id, { type: "message", conversationId: id });
  if (statusChanged) await publishConvEvent(id, { type: "status", status: "human" });
  if (!input.note) {
    deliverHumanReply(id, outgoing).catch((e) =>
      console.error(`[desk] 推送坐席回复到外部渠道失败 conv=${id}:`, e?.message ?? e),
    );
    await publishConvEvent(id, {
      type: "message",
      message: { id: msg.id, role: msg.role, content: msg.content, nickname: displayName, avatar: displayAvatar, created_at: msg.created_at },
    });
  }
  return c.json(msg, 201);
});

const LANG_NAMES: Record<string, string> = {
  zh: "简体中文",
  "zh-cn": "简体中文",
  "zh-tw": "繁體中文",
  "zh-hk": "繁體中文",
  en: "English",
  ja: "日本語",
  ko: "한국어",
  fr: "Français",
  de: "Deutsch",
  es: "Español",
  ru: "Русский",
  th: "ไทย",
  vi: "Tiếng Việt",
  id: "Bahasa Indonesia",
  ar: "العربية",
  pt: "Português",
};

function langName(code: string): string {
  const k = code.toLowerCase();
  return LANG_NAMES[k] ?? LANG_NAMES[k.split("-")[0]] ?? code;
}

async function translateText(teamId: string, projectId: string, text: string, target: string): Promise<string> {
  const out = await completeText({
    teamId,
    projectId,
    system: `你是专业的客服对话翻译。把用户给出的文本翻译成${langName(target)}。保持语气礼貌自然，保留 Markdown、链接、数字、订单号和专有名词。只输出译文，不要任何解释。`,
    prompt: text,
    temperature: 0.1,
    maxTokens: 1500,
    usageMeta: { translate: true, target },
  });
  return out.trim() || text;
}

/** 坐席工作台：把访客消息翻译成中文（或指定语言） */
channelRoutes.post("/conversations/:id/translate", async (c) => {
  const id = c.req.param("id");
  await assertRowAccess(c, "conversations", id, "conversation.handle");
  const input = await body(
    c,
    z.object({ texts: z.array(z.string().max(4000)).min(1).max(20), target: z.string().trim().max(20).default("zh-CN") }),
  );
  const [conv] = await sql`select team_id, project_id from conversations where id = ${id}`;
  if (!conv) fail(404, "会话不存在");
  // 合并成一次调用，按分隔符拆回
  const SEP = "\n<<<LD_SEP>>>\n";
  try {
    const joined = await translateText(conv.team_id, conv.project_id, input.texts.join(SEP), input.target);
    let parts = joined.split(/\n?<<<LD_SEP>>>\n?/);
    if (parts.length !== input.texts.length) {
      parts = await Promise.all(input.texts.map((t) => translateText(conv.team_id, conv.project_id, t, input.target)));
    }
    return c.json({ translations: parts.map((p) => p.trim()) });
  } catch (e: any) {
    fail(502, `翻译失败：${sanitizeLlmError(e, "console")}`);
  }
});

/** AI 帮坐席草拟回复 */
channelRoutes.post("/conversations/:id/suggest-reply", async (c) => {
  const id = c.req.param("id");
  await assertRowAccess(c, "conversations", id, "conversation.handle");
  const [conv] = await sql`select id, team_id, project_id, agent_id from conversations where id = ${id}`;
  if (!conv) fail(404, "会话不存在");

  const resolved = await resolveAgentModel(conv.team_id, null, null);
  if (resolved.billable) {
    const quota = await getTeamQuota(conv.team_id);
    if (quota.usedTokens >= quota.monthlyTokens) fail(403, "本月 Token 额度已用完，请升级套餐或配置自有模型 Key");
  }

  const msgs = await sql`
    select role, content from messages
    where conversation_id = ${id} and role in ('user', 'assistant', 'human_agent')
    order by id desc limit 12`;
  const transcript = [...msgs]
    .reverse()
    .map((m) => `${m.role === "user" ? "访客" : m.role === "assistant" ? "AI" : "人工坐席"}：${m.content}`)
    .join("\n");

  const piAgent = new Agent({
    initialState: {
      systemPrompt:
        "你是企业人工客服坐席的智能助手。请结合对话上下文，帮坐席直接草拟一条礼貌、专业、简洁、可直接发送给访客的回复。\n要求：\n1. 直接输出回复正文，不要加引号、前缀说明或解释；\n2. 严禁编造具体价格、政策或后台数据；若需要核实，可提示正在核实或请对方补充关键信息。",
      model: resolved.model,
      thinkingLevel: "off",
      tools: [],
      messages: [],
    },
    streamFn: (model: any, context: any, options: any) =>
      resolved.models.streamSimple(model, context, {
        ...options,
        apiKey: resolved.apiKey,
        temperature: 0.4,
      }),
  } as any);

  let usageIn = 0;
  let usageOut = 0;
  piAgent.subscribe((ev: any) => {
    if (ev.type === "message_end" && ev.message?.role === "assistant" && ev.message.usage) {
      usageIn += Number(ev.message.usage.input ?? 0) + Number(ev.message.usage.cacheRead ?? 0);
      usageOut += Number(ev.message.usage.output ?? 0);
    }
  });

  try {
    await piAgent.prompt(`以下是该会话的最近对话记录：\n\n${transcript || "（暂无对话记录，请生成一段礼貌开场白）"}\n\n请直接输出建议发给访客的回复草稿：`);
  } catch (e) {
    fail(502, sanitizeLlmError(e, "console"));
  }
  const last = [...(piAgent.state.messages as any[])].reverse().find((m) => m.role === "assistant");
  if (last?.stopReason === "error" || piAgent.state.errorMessage) {
    fail(502, sanitizeLlmError(last?.errorMessage ?? piAgent.state.errorMessage ?? "生成回复草稿失败", "console"));
  }
  const draft = (last?.content ?? [])
    .filter((b: any) => b.type === "text")
    .map((b: any) => b.text)
    .join("")
    .trim();

  await recordUsage({
    teamId: conv.team_id,
    projectId: conv.project_id,
    kind: "llm_tokens",
    quantity: usageIn + usageOut,
    billable: resolved.billable,
    meta: { suggestReply: true, conversationId: id, input: usageIn, output: usageOut },
  });

  return c.json({ draft });
});

/** 指派坐席给指定团队成员 */
channelRoutes.post("/conversations/:id/assign", async (c) => {
  const id = c.req.param("id");
  await assertRowAccess(c, "conversations", id, "conversation.handle");
  const { assigneeId } = await body(c, z.object({ assigneeId: z.string().uuid().nullable() }));
  const [conv] = await sql`select team_id, project_id from conversations where id = ${id}`;
  let assigneeName: string | null = null;
  if (assigneeId) {
    const [m] = await sql`
      select u.nickname from members m join users u on u.id = m.user_id
      where m.team_id = ${conv.team_id} and m.user_id = ${assigneeId}`;
    if (!m) fail(400, "该用户不是当前团队成员");
    assigneeName = m.nickname || "成员";
  }
  await sql`update conversations set assignee_id = ${assigneeId} where id = ${id}`;
  const sysText = assigneeId ? `会话已指派给 ${assigneeName}` : "已取消会话指派";
  await sql`insert into messages (conversation_id, team_id, role, content) values (${id}, ${conv.team_id}, 'system', ${sysText})`;
  await publishProjectEvent(conv.project_id, { type: "status", conversationId: id });
  return c.json({ ok: true, assigneeId, assigneeName });
});

/** 更新会话标签 */
channelRoutes.patch("/conversations/:id/meta", async (c) => {
  const id = c.req.param("id");
  await assertRowAccess(c, "conversations", id, "conversation.handle");
  const { tags } = await body(c, z.object({ tags: z.array(z.string().trim().min(1).max(24)).max(10) }));
  const [row] = await sql`update conversations set tags = ${tags} where id = ${id} returning id, tags`;
  return c.json(row);
});

/** AI 自动生成会话摘要 */
channelRoutes.post("/conversations/:id/summarize", async (c) => {
  const id = c.req.param("id");
  await assertRowAccess(c, "conversations", id, "data.view");
  const [conv] = await sql`select id, team_id, project_id from conversations where id = ${id}`;
  if (!conv) fail(404, "会话不存在");

  const resolved = await resolveAgentModel(conv.team_id, null, null);
  if (resolved.billable) {
    const quota = await getTeamQuota(conv.team_id);
    if (quota.usedTokens >= quota.monthlyTokens) fail(403, "本月 Token 额度已用完，请升级套餐或配置自有模型 Key");
  }

  const msgs = await sql`
    select role, content from messages
    where conversation_id = ${id} and role in ('user', 'assistant', 'human_agent')
    order by id desc limit 24`;
  if (!msgs.length) fail(400, "暂无有效对话内容可总结");
  const transcript = [...msgs]
    .reverse()
    .map((m) => `${m.role === "user" ? "访客" : m.role === "assistant" ? "AI" : "人工坐席"}：${m.content}`)
    .join("\n");

  const piAgent = new Agent({
    initialState: {
      systemPrompt:
        "你是企业客服质检与运营分析助手。请根据对话内容提炼简明准确的中文摘要，严格按如下 3 点输出，总字数不超过 180 字：\n- 核心诉求：...\n- 处理进展：...\n- 待办/结论：...",
      model: resolved.model,
      thinkingLevel: "off",
      tools: [],
      messages: [],
    },
    streamFn: (model: any, context: any, options: any) =>
      resolved.models.streamSimple(model, context, {
        ...options,
        apiKey: resolved.apiKey,
        temperature: 0.2,
      }),
  } as any);

  let usageIn = 0;
  let usageOut = 0;
  piAgent.subscribe((ev: any) => {
    if (ev.type === "message_end" && ev.message?.role === "assistant" && ev.message.usage) {
      usageIn += Number(ev.message.usage.input ?? 0) + Number(ev.message.usage.cacheRead ?? 0);
      usageOut += Number(ev.message.usage.output ?? 0);
    }
  });

  try {
    await piAgent.prompt(`请总结以下客服对话：\n\n${transcript}`);
  } catch (e) {
    fail(502, sanitizeLlmError(e, "console"));
  }
  const last = [...(piAgent.state.messages as any[])].reverse().find((m) => m.role === "assistant");
  if (last?.stopReason === "error" || piAgent.state.errorMessage) {
    fail(502, sanitizeLlmError(last?.errorMessage ?? piAgent.state.errorMessage ?? "生成会话摘要失败", "console"));
  }
  const summary = (last?.content ?? [])
    .filter((b: any) => b.type === "text")
    .map((b: any) => b.text)
    .join("")
    .trim();

  await sql`update conversations set summary = ${summary} where id = ${id}`;
  await recordUsage({
    teamId: conv.team_id,
    projectId: conv.project_id,
    kind: "llm_tokens",
    quantity: usageIn + usageOut,
    billable: resolved.billable,
    meta: { summarize: true, conversationId: id, input: usageIn, output: usageOut },
  });

  return c.json({ summary });
});
