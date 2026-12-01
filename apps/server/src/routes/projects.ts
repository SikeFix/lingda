import { Hono } from "hono";
import { streamSSE } from "hono/streaming";
import { z } from "zod";
import { agentInput, projectInput } from "@lingda/shared";
import { sql } from "../db.js";
import { body, fail } from "../lib/http.js";
import { assertProjectAccess, assertRowAccess } from "../lib/auth.js";
import { audit } from "../lib/audit.js";
import { decrypt, encrypt, randomToken, sha256Hex } from "../lib/crypto.js";
import { fetchBusinessContext } from "../lib/business-context.js";
import { notifyProject, sendWebhookMessage } from "../lib/notify.js";
import { enqueueIngest } from "../queue.js";
import { runAgentTurn } from "../agent/runtime.js";
import { sanitizeLlmError } from "../agent/models.js";
import type { AppEnv } from "../types.js";

export const projectRoutes = new Hono<AppEnv>();

/* ---------- 项目 ---------- */

projectRoutes.get("/projects/:projectId", async (c) => {
  await assertProjectAccess(c, c.req.param("projectId"), "data.view");
  const [p] = await sql`select * from projects where id = ${c.req.param("projectId")}`;
  return c.json({ ...p, role: c.get("team").role });
});

projectRoutes.patch("/projects/:projectId", async (c) => {
  await assertProjectAccess(c, c.req.param("projectId"), "project.manage");
  const input = await body(c, projectInput);
  const [p] = await sql`update projects set name = ${input.name}, description = ${input.description}, updated_at = now()
                        where id = ${c.req.param("projectId")} returning *`;
  return c.json(p);
});

projectRoutes.delete("/projects/:projectId", async (c) => {
  const teamId = await assertProjectAccess(c, c.req.param("projectId"), "project.manage");
  await sql`delete from projects where id = ${c.req.param("projectId")}`;
  await audit(teamId, c.get("user").id, "project.delete", c.req.param("projectId"));
  return c.json({ ok: true });
});

projectRoutes.get("/projects/:projectId/stats", async (c) => {
  const pid = c.req.param("projectId");
  await assertProjectAccess(c, pid, "data.view");
  const [s] = await sql`
    select
      (select count(*)::int from conversations where project_id = ${pid}) as conversations,
      (select count(*)::int from conversations where project_id = ${pid} and status in ('pending_human','human')) as human_queue,
      (select count(*)::int from conversations v where v.project_id = ${pid}
         and (v.status in ('pending_human','human')
              or exists (select 1 from messages m where m.conversation_id = v.id and m.meta ? 'handoff'))) as handoff_total,
      (select count(*)::int from messages m join conversations v on v.id = m.conversation_id
         where v.project_id = ${pid} and m.created_at > now() - interval '1 day') as messages_24h,
      (select coalesce(sum(quantity),0)::bigint from usage_events where project_id = ${pid} and kind = 'llm_tokens' and quantity > 0
         and created_at >= date_trunc('month', now())) as tokens_month,
      (select count(*)::int from messages m join conversations v on v.id = m.conversation_id
         where v.project_id = ${pid} and m.role = 'assistant' and m.meta->'feedback'->>'rating' = 'up') as feedback_up,
      (select count(*)::int from messages m join conversations v on v.id = m.conversation_id
         where v.project_id = ${pid} and m.role = 'assistant' and m.meta->'feedback'->>'rating' = 'down') as feedback_down,
      (select count(*)::int from tickets where project_id = ${pid} and status in ('open','in_progress')) as open_tickets,
      (select count(*)::int from contacts ct
         where ct.team_id = (select team_id from projects where id = ${pid})
           and (exists(select 1 from conversations v where v.contact_id = ct.id and v.project_id = ${pid})
                or not exists(select 1 from conversations v where v.contact_id = ct.id))) as contacts_count`;

  const daily = await sql`
    with days as (
      select generate_series((current_date - interval '13 days')::date, current_date, interval '1 day')::date as d
    ),
    c_daily as (
      select created_at::date as d, count(*)::int as conversations
      from conversations
      where project_id = ${pid} and created_at >= (current_date - interval '13 days')::date
      group by 1
    ),
    m_daily as (
      select m.created_at::date as d, count(*)::int as messages
      from messages m
      join conversations v on v.id = m.conversation_id
      where v.project_id = ${pid} and m.created_at >= (current_date - interval '13 days')::date
      group by 1
    )
    select
      days.d::text as full_date,
      to_char(days.d, 'MM-DD') as date,
      coalesce(c.conversations, 0)::int as conversations,
      coalesce(m.messages, 0)::int as messages
    from days
    left join c_daily c on c.d = days.d
    left join m_daily m on m.d = days.d
    order by days.d`;

  const negativeFeedbacks = await sql`
    select
      m.id as message_id,
      m.conversation_id,
      coalesce(
        (select prev.content from messages prev
         where prev.conversation_id = m.conversation_id and prev.role = 'user' and prev.id < m.id
         order by prev.id desc limit 1),
        v.title,
        ''
      ) as question,
      m.content as answer,
      coalesce(m.meta->'feedback'->>'reason', '') as reason,
      m.created_at
    from messages m
    join conversations v on v.id = m.conversation_id
    where v.project_id = ${pid}
      and m.role = 'assistant'
      and m.meta->'feedback'->>'rating' = 'down'
      and coalesce((m.meta->'feedback'->>'resolved')::boolean, false) = false
    order by m.id desc
    limit 10`;

  const convTotal = Number(s.conversations ?? 0);
  const handoffTotal = Number(s.handoff_total ?? 0);
  const up = Number(s.feedback_up ?? 0);
  const down = Number(s.feedback_down ?? 0);
  const aiResolutionRate = convTotal > 0 ? Math.max(0, Math.round(((convTotal - handoffTotal) / convTotal) * 100)) : 100;
  const csatRate = up + down > 0 ? Math.round((up / (up + down)) * 100) : null;

  return c.json({
    ...s,
    ai_resolution_rate: aiResolutionRate,
    csat_rate: csatRate,
    daily,
    negative_feedbacks: negativeFeedbacks,
  });
});

projectRoutes.get("/projects/:projectId/feedback-queue", async (c) => {
  const pid = c.req.param("projectId");
  await assertProjectAccess(c, pid, "data.view");
  const status = c.req.query("status") ?? "pending";

  const [counts] = await sql`
    select
      count(*) filter (where coalesce((m.meta->'feedback'->>'resolved')::boolean, false) = false)::int as pending,
      count(*) filter (where coalesce((m.meta->'feedback'->>'resolved')::boolean, false) = true)::int as resolved,
      count(*)::int as total
    from messages m
    join conversations v on v.id = m.conversation_id
    where v.project_id = ${pid}
      and m.role = 'assistant'
      and m.meta->'feedback'->>'rating' = 'down'`;

  const resolvedCond =
    status === "resolved"
      ? sql`and coalesce((m.meta->'feedback'->>'resolved')::boolean, false) = true`
      : status === "all"
        ? sql``
        : sql`and coalesce((m.meta->'feedback'->>'resolved')::boolean, false) = false`;

  const items = await sql`
    select
      m.id as message_id,
      m.conversation_id,
      coalesce(
        (select prev.content from messages prev
         where prev.conversation_id = m.conversation_id and prev.role = 'user' and prev.id < m.id
         order by prev.id desc limit 1),
        v.title,
        ''
      ) as question,
      m.content as answer,
      coalesce(m.meta->'feedback'->>'reason', '') as reason,
      coalesce((m.meta->'feedback'->>'resolved')::boolean, false) as resolved,
      coalesce((m.meta->'feedback'->>'dismissed')::boolean, false) as dismissed,
      m.meta->'feedback'->>'faqDocumentId' as faq_document_id,
      m.meta->'feedback'->>'resolvedAt' as resolved_at,
      a.name as agent_name,
      m.created_at
    from messages m
    join conversations v on v.id = m.conversation_id
    left join agents a on a.id = v.agent_id
    where v.project_id = ${pid}
      and m.role = 'assistant'
      and m.meta->'feedback'->>'rating' = 'down'
      ${resolvedCond}
    order by m.id desc
    limit 100`;

  return c.json({ counts: counts ?? { pending: 0, resolved: 0, total: 0 }, items });
});

projectRoutes.post("/projects/:projectId/feedback-queue/:messageId/resolve", async (c) => {
  const pid = c.req.param("projectId");
  const msgId = Number(c.req.param("messageId"));
  const teamId = await assertProjectAccess(c, pid, "config.edit");
  if (!Number.isInteger(msgId) || msgId <= 0) fail(400, "无效消息 ID");

  const [msg] = await sql`
    select m.id, m.conversation_id, m.content, m.meta
    from messages m
    join conversations v on v.id = m.conversation_id
    where m.id = ${msgId} and v.project_id = ${pid} and m.role = 'assistant'`;
  if (!msg) fail(404, "消息不存在");

  const input = await body(
    c,
    z.object({
      action: z.enum(["faq", "dismiss"]),
      knowledgeBaseId: z.string().uuid().optional(),
      question: z.string().trim().max(500).optional(),
      answer: z.string().trim().max(10000).optional(),
    }),
  );

  const curFb = msg.meta?.feedback ?? { rating: "down" };
  if (input.action === "dismiss") {
    const nextFb = { ...curFb, resolved: true, dismissed: true, resolvedAt: new Date().toISOString() };
    await sql`
      update messages
      set meta = coalesce(meta, '{}'::jsonb) || jsonb_build_object('feedback', ${sql.json(nextFb as any)})
      where id = ${msgId}`;
    return c.json({ ok: true });
  }

  const question = input.question?.trim();
  const answer = input.answer?.trim();
  if (!question || !answer) fail(400, "请填写标准问题与答案");

  let kbId = input.knowledgeBaseId;
  if (kbId) {
    const [kb] = await sql`select id from knowledge_bases where id = ${kbId} and project_id = ${pid}`;
    if (!kb) fail(404, "知识库不存在");
  } else {
    const [kb] = await sql`select id from knowledge_bases where project_id = ${pid} order by created_at asc limit 1`;
    if (kb) {
      kbId = kb.id;
    } else {
      const [created] = await sql`
        insert into knowledge_bases (team_id, project_id, name, description)
        values (${teamId}, ${pid}, '默认知识库', '由差评问答与客服沉淀自动创建')
        returning id`;
      kbId = created.id;
    }
  }

  const [doc] = await sql`
    insert into documents (team_id, knowledge_base_id, title, source_type, content)
    values (${teamId}, ${kbId!}, ${question.slice(0, 120)}, 'qa', ${`Q: ${question}\n\nA: ${answer}`})
    returning id`;
  await enqueueIngest(doc.id);

  const nextFb = { ...curFb, resolved: true, dismissed: false, faqDocumentId: doc.id, resolvedAt: new Date().toISOString() };
  await sql`
    update messages
    set meta = coalesce(meta, '{}'::jsonb) || jsonb_build_object('feedback', ${sql.json(nextFb as any)})
    where id = ${msgId}`;

  return c.json({ ok: true, documentId: doc.id });
});

projectRoutes.put("/projects/:projectId/settings", async (c) => {
  const pid = c.req.param("projectId");
  await assertProjectAccess(c, pid, "config.edit");
  const input = await body(
    c,
    z.object({
      notifyWebhookUrl: z.string().trim().max(500).default(""),
      notifyEvents: z
        .array(z.enum(["handoff", "contact", "negative_feedback", "ticket"]))
        .default(["handoff", "contact", "negative_feedback", "ticket"]),
      cannedReplies: z
        .array(
          z.object({
            id: z.string().optional(),
            title: z.string().trim().min(1).max(40),
            content: z.string().trim().min(1).max(2000),
          }),
        )
        .max(30)
        .default([]),
      businessHours: z
        .object({
          enabled: z.boolean().default(false),
          days: z.array(z.number().int().min(0).max(6)).default([1, 2, 3, 4, 5]),
          start: z.string().regex(/^\d{2}:\d{2}$/).default("09:00"),
          end: z.string().regex(/^\d{2}:\d{2}$/).default("18:00"),
          offlineMessage: z.string().trim().max(500).default(""),
        })
        .optional(),
    }),
  );
  const cleanReplies = input.cannedReplies.map((r, i) => ({
    id: r.id || `cr_${Date.now().toString(36)}_${i}`,
    title: r.title,
    content: r.content,
  }));
  const settings = {
    notifyWebhookUrl: input.notifyWebhookUrl,
    notifyEvents: input.notifyEvents,
    cannedReplies: cleanReplies,
    businessHours: input.businessHours ?? {
      enabled: false,
      days: [1, 2, 3, 4, 5],
      start: "09:00",
      end: "18:00",
      offlineMessage: "",
    },
  };
  const [p] = await sql`
    update projects
    set settings = coalesce(settings, '{}'::jsonb) || ${sql.json(settings as any)}, updated_at = now()
    where id = ${pid}
    returning *`;
  return c.json(p);
});

projectRoutes.post("/projects/:projectId/settings/test-webhook", async (c) => {
  const pid = c.req.param("projectId");
  await assertProjectAccess(c, pid, "config.edit");
  const raw = await c.req.json().catch(() => ({}));
  const [proj] = await sql`select name, settings from projects where id = ${pid}`;
  const url = String(raw?.url ?? proj?.settings?.notifyWebhookUrl ?? "").trim();
  if (!url) fail(400, "请先填写通知 Webhook URL");
  await sendWebhookMessage(
    url,
    "灵答 Webhook 测试通知",
    [`项目：${proj?.name ?? pid}`, "状态：连接成功！转人工、新留资与访客差评告警将实时推送至此。"],
    { event: "test", projectId: pid },
  );
  return c.json({ ok: true });
});

projectRoutes.get("/projects/:projectId/contacts", async (c) => {
  const pid = c.req.param("projectId");
  const teamId = await assertProjectAccess(c, pid, "data.view");
  const q = c.req.query("q")?.trim();
  const status = c.req.query("status")?.trim() || null;
  const pat = q ? `%${q}%` : null;
  const rows = await sql`
    with proj_contacts as (
      select
        contact_id,
        count(*)::int as conversation_count,
        max(last_message_at) as last_active_at,
        (array_agg(id order by last_message_at desc))[1] as latest_conversation_id
      from conversations
      where project_id = ${pid} and contact_id is not null
      group by contact_id
    )
    select
      ct.id, ct.external_id, ct.name, ct.phone, ct.email, ct.attributes, ct.created_at,
      coalesce(pc.conversation_count, 0)::int as conversation_count,
      coalesce(pc.last_active_at, ct.created_at) as last_active_at,
      pc.latest_conversation_id
    from contacts ct
    left join proj_contacts pc on pc.contact_id = ct.id
    where ct.team_id = ${teamId}
      and (pc.contact_id is not null or not exists(select 1 from conversations v2 where v2.contact_id = ct.id))
      and (${status}::text is null or coalesce(ct.attributes->>'status', 'new') = ${status})
      and (${pat}::text is null or coalesce(ct.name,'') ilike ${pat} or coalesce(ct.phone,'') ilike ${pat}
           or coalesce(ct.email,'') ilike ${pat} or coalesce(ct.attributes->>'company','') ilike ${pat}
           or coalesce(ct.attributes->>'note','') ilike ${pat})
    order by coalesce(pc.last_active_at, ct.created_at) desc
    limit 200`;
  return c.json(rows);
});

projectRoutes.post("/projects/:projectId/contacts", async (c) => {
  const pid = c.req.param("projectId");
  const teamId = await assertProjectAccess(c, pid, "config.edit");
  const input = await body(
    c,
    z.object({
      name: z.string().trim().min(1, "请填写客户姓名").max(80),
      phone: z.string().trim().max(64).optional(),
      email: z.string().trim().max(120).optional(),
      company: z.string().trim().max(120).optional(),
      note: z.string().trim().max(1000).optional(),
      status: z.enum(["new", "following", "converted", "closed"]).default("new"),
      tags: z.array(z.string().trim().max(24)).max(10).default([]),
    }),
  );
  const extId = `manual_${randomToken(8)}`;
  const attrs = {
    company: input.company ?? "",
    note: input.note ?? "",
    status: input.status,
    tags: input.tags,
    source: "人工录入",
  };
  const [row] = await sql`
    insert into contacts (team_id, external_id, name, phone, email, attributes)
    values (${teamId}, ${extId}, ${input.name}, ${input.phone || null}, ${input.email || null}, ${sql.json(attrs as any)})
    returning *`;
  return c.json(row, 201);
});

projectRoutes.patch("/contacts/:id", async (c) => {
  const id = c.req.param("id");
  await assertRowAccess(c, "contacts", id, "conversation.handle");
  const input = await body(
    c,
    z.object({
      name: z.string().trim().max(80).optional(),
      phone: z.string().trim().max(64).nullable().optional(),
      email: z.string().trim().max(120).nullable().optional(),
      company: z.string().trim().max(120).optional(),
      note: z.string().trim().max(1000).optional(),
      status: z.enum(["new", "following", "converted", "closed"]).optional(),
      tags: z.array(z.string().trim().max(24)).max(10).optional(),
    }),
  );
  const [cur] = await sql`select * from contacts where id = ${id}`;
  const attrs = { ...(cur?.attributes ?? {}) } as Record<string, any>;
  if (input.company !== undefined) attrs.company = input.company;
  if (input.note !== undefined) attrs.note = input.note;
  if (input.status !== undefined) attrs.status = input.status;
  if (input.tags !== undefined) attrs.tags = input.tags;

  const [updated] = await sql`
    update contacts
    set name = coalesce(${input.name ?? null}, name),
        phone = ${input.phone !== undefined ? input.phone || null : cur.phone},
        email = ${input.email !== undefined ? input.email || null : cur.email},
        attributes = ${sql.json(attrs as any)}
    where id = ${id}
    returning *`;
  return c.json(updated);
});

projectRoutes.delete("/contacts/:id", async (c) => {
  await assertRowAccess(c, "contacts", c.req.param("id"), "config.edit");
  await sql`delete from contacts where id = ${c.req.param("id")}`;
  return c.json({ ok: true });
});

/* ---------- 服务工单 ---------- */

function computeTicketDueAt(priority: string, baseMs = Date.now()): Date {
  const hours = priority === "urgent" ? 2 : priority === "high" ? 8 : priority === "low" ? 72 : 24;
  return new Date(baseMs + hours * 3600_000);
}

projectRoutes.get("/projects/:projectId/tickets", async (c) => {
  const pid = c.req.param("projectId");
  await assertProjectAccess(c, pid, "data.view");
  const status = c.req.query("status")?.trim() || null;
  const priority = c.req.query("priority")?.trim() || null;
  const q = c.req.query("q")?.trim();
  const pat = q ? `%${q}%` : null;
  const rows = await sql`
    select t.*, u.nickname as assignee_name, ct.name as contact_name, ct.phone as contact_phone, ct.email as contact_email
    from tickets t
    left join users u on u.id = t.assignee_id
    left join contacts ct on ct.id = t.contact_id
    where t.project_id = ${pid}
      and (${status}::text is null or t.status = ${status})
      and (${priority}::text is null or t.priority = ${priority})
      and (${pat}::text is null or t.ticket_no ilike ${pat} or t.title ilike ${pat} or t.description ilike ${pat} or coalesce(ct.name,'') ilike ${pat})
    order by
      case t.status when 'open' then 0 when 'in_progress' then 1 when 'resolved' then 2 else 3 end,
      case t.priority when 'urgent' then 0 when 'high' then 1 when 'normal' then 2 else 3 end,
      t.created_at desc
    limit 200`;
  return c.json(rows);
});

projectRoutes.post("/projects/:projectId/tickets", async (c) => {
  const pid = c.req.param("projectId");
  const teamId = await assertProjectAccess(c, pid, "conversation.handle");
  const user = c.get("user");
  const input = await body(
    c,
    z.object({
      title: z.string().trim().min(1, "请填写工单标题").max(160),
      description: z.string().trim().max(4000).default(""),
      priority: z.enum(["low", "normal", "high", "urgent"]).default("normal"),
      assigneeId: z.string().uuid().nullable().optional(),
      conversationId: z.string().uuid().nullable().optional(),
      contactId: z.string().uuid().nullable().optional(),
      tags: z.array(z.string().trim().max(24)).max(10).default([]),
    }),
  );

  let contactId = input.contactId ?? null;
  if (input.conversationId && !contactId) {
    const [conv] = await sql`select contact_id from conversations where id = ${input.conversationId} and project_id = ${pid}`;
    contactId = conv?.contact_id ?? null;
  }

  const ticketNo = `TK-${Date.now().toString(36).slice(-4).toUpperCase()}${randomToken(3).replace(/[^A-Za-z0-9]/g, "").slice(0, 3).toUpperCase()}`;
  const dueAt = computeTicketDueAt(input.priority);
  const [ticket] = await sql`
    insert into tickets (team_id, project_id, ticket_no, conversation_id, contact_id, title, description, priority, assignee_id, created_by, source, tags, due_at)
    values (${teamId}, ${pid}, ${ticketNo}, ${input.conversationId ?? null}, ${contactId}, ${input.title}, ${input.description},
            ${input.priority}, ${input.assigneeId ?? null}, ${user.id}, ${input.conversationId ? "conversation" : "manual"}, ${input.tags}, ${dueAt})
    returning *`;

  if (input.conversationId) {
    await sql`
      insert into messages (conversation_id, team_id, role, content, meta)
      values (${input.conversationId}, ${teamId}, 'system', ${`${user.nickname || "坐席"} 创建了服务工单：${ticketNo}（${input.title}）`},
              ${sql.json({ ticketId: ticket.id, ticketNo })})`;
  }

  notifyProject(pid, "ticket", {
    title: `新建服务工单（${ticketNo}）`,
    lines: [`标题：${input.title}`, `优先级：${input.priority}`, `创建人：${user.nickname || "团队成员"}`],
    data: { ticketId: ticket.id, ticketNo, priority: input.priority },
  });

  return c.json(ticket, 201);
});

projectRoutes.patch("/tickets/:id", async (c) => {
  const id = c.req.param("id");
  await assertRowAccess(c, "tickets", id, "conversation.handle");
  const input = await body(
    c,
    z.object({
      title: z.string().trim().min(1).max(160).optional(),
      description: z.string().trim().max(4000).optional(),
      status: z.enum(["open", "in_progress", "resolved", "closed"]).optional(),
      priority: z.enum(["low", "normal", "high", "urgent"]).optional(),
      assigneeId: z.string().uuid().nullable().optional(),
      tags: z.array(z.string().trim().max(24)).max(10).optional(),
    }),
  );
  const [cur] = await sql`select * from tickets where id = ${id}`;
  const nextPriority = input.priority ?? cur.priority;
  const nextDueAt =
    input.priority && input.priority !== cur.priority
      ? computeTicketDueAt(nextPriority, new Date(cur.created_at).getTime())
      : cur.due_at ?? computeTicketDueAt(nextPriority, new Date(cur.created_at).getTime());
  const [updated] = await sql`
    update tickets
    set title = ${input.title ?? cur.title},
        description = ${input.description ?? cur.description},
        status = ${input.status ?? cur.status},
        priority = ${nextPriority},
        assignee_id = ${input.assigneeId !== undefined ? input.assigneeId : cur.assignee_id},
        tags = ${input.tags ?? cur.tags},
        due_at = ${nextDueAt},
        updated_at = now()
    where id = ${id}
    returning *`;
  return c.json(updated);
});

projectRoutes.post("/tickets/:id/comments", async (c) => {
  const id = c.req.param("id");
  await assertRowAccess(c, "tickets", id, "conversation.handle");
  const { text } = await body(c, z.object({ text: z.string().trim().min(1).max(2000) }));
  const user = c.get("user");
  const entry = {
    id: `c_${Date.now().toString(36)}`,
    author: user.nickname || "成员",
    text,
    at: new Date().toISOString(),
  };
  const [updated] = await sql`
    update tickets
    set comments = coalesce(comments, '[]'::jsonb) || ${sql.json([entry] as any)},
        updated_at = now()
    where id = ${id}
    returning *`;
  return c.json(updated);
});

projectRoutes.delete("/tickets/:id", async (c) => {
  await assertRowAccess(c, "tickets", c.req.param("id"), "config.edit");
  await sql`delete from tickets where id = ${c.req.param("id")}`;
  return c.json({ ok: true });
});

projectRoutes.post("/projects/:projectId/faq-from-chat", async (c) => {
  const pid = c.req.param("projectId");
  const teamId = await assertProjectAccess(c, pid, "config.edit");
  const input = await body(
    c,
    z.object({
      question: z.string().trim().min(1).max(500),
      answer: z.string().trim().min(1).max(4000),
    }),
  );
  let [kb] = await sql`select id from knowledge_bases where project_id = ${pid} order by (name = '默认知识库') desc, created_at limit 1`;
  if (!kb) {
    [kb] = await sql`
      insert into knowledge_bases (team_id, project_id, name, description)
      values (${teamId}, ${pid}, '默认知识库', '由对话沉淀与常见问题自动构建')
      returning id`;
  }
  const content = `问题：${input.question}\n答案：${input.answer}`;
  const [doc] = await sql`
    insert into documents (team_id, knowledge_base_id, title, source_type, content)
    values (${teamId}, ${kb.id}, ${input.question.slice(0, 80)}, 'qa', ${content})
    returning id, title, status`;
  await enqueueIngest(doc.id);
  return c.json({ ok: true, knowledgeBaseId: kb.id, document: doc }, 201);
});

/* ---------- AI 客服 ---------- */

async function loadAgent(id: string) {
  const [a] = await sql`select * from agents where id = ${id}`;
  if (!a) return null;
  const [tools, skills, kbs] = await Promise.all([
    sql`select tool_source_id from agent_tool_sources where agent_id = ${id}`,
    sql`select skill_id from agent_skills where agent_id = ${id}`,
    sql`select knowledge_base_id from agent_knowledge_bases where agent_id = ${id}`,
  ]);
  return {
    ...a,
    tool_source_ids: tools.map((r) => r.tool_source_id),
    skill_ids: skills.map((r) => r.skill_id),
    knowledge_base_ids: kbs.map((r) => r.knowledge_base_id),
  };
}

async function saveBindings(tx: any, agentId: string, projectId: string, input: z.infer<typeof agentInput>) {
  await tx`delete from agent_tool_sources where agent_id = ${agentId}`;
  await tx`delete from agent_skills where agent_id = ${agentId}`;
  await tx`delete from agent_knowledge_bases where agent_id = ${agentId}`;
  // 只允许绑定同项目下的资源
  if (input.toolSourceIds.length)
    await tx`insert into agent_tool_sources (agent_id, tool_source_id)
             select ${agentId}, id from tool_sources where project_id = ${projectId} and id = any(${input.toolSourceIds}::uuid[])`;
  if (input.skillIds.length)
    await tx`insert into agent_skills (agent_id, skill_id)
             select ${agentId}, id from skills where project_id = ${projectId} and id = any(${input.skillIds}::uuid[])`;
  if (input.knowledgeBaseIds.length)
    await tx`insert into agent_knowledge_bases (agent_id, knowledge_base_id)
             select ${agentId}, id from knowledge_bases where project_id = ${projectId} and id = any(${input.knowledgeBaseIds}::uuid[])`;
}

projectRoutes.get("/projects/:projectId/agents", async (c) => {
  await assertProjectAccess(c, c.req.param("projectId"), "data.view");
  const rows = await sql`
    select a.id, a.name, a.model_id, a.status, a.appearance, a.updated_at,
      (select count(*)::int from agent_knowledge_bases ak where ak.agent_id = a.id) as kb_count,
      (select count(*)::int from agent_tool_sources at where at.agent_id = a.id) as tool_count,
      (select count(*)::int from agent_skills ask where ask.agent_id = a.id) as skill_count,
      (select count(*)::int from channels ch where ch.agent_id = a.id and ch.enabled) as channel_count
    from agents a
    where a.project_id = ${c.req.param("projectId")} order by a.created_at`;
  return c.json(rows);
});

projectRoutes.patch("/agents/:id/status", async (c) => {
  const id = c.req.param("id");
  await assertRowAccess(c, "agents", id, "config.edit");
  const { status } = await body(c, z.object({ status: z.enum(["draft", "published"]) }));
  const [row] = await sql`update agents set status = ${status}, updated_at = now() where id = ${id} returning id, status`;
  if (!row) fail(404, "客服不存在");
  return c.json(row);
});

projectRoutes.post("/projects/:projectId/agents", async (c) => {
  const pid = c.req.param("projectId");
  const teamId = await assertProjectAccess(c, pid, "config.edit");
  const input = await body(c, agentInput);
  const id = await sql.begin(async (tx) => {
    const [a] = await tx`
      insert into agents (team_id, project_id, name, system_prompt, model_credential_id, model_id, temperature,
        max_tool_calls, welcome_message, builtin_tools, appearance, status)
      values (${teamId}, ${pid}, ${input.name}, ${input.systemPrompt}, ${input.modelCredentialId ?? null},
        ${input.modelId ?? null}, ${input.temperature}, ${input.maxToolCalls}, ${input.welcomeMessage},
        ${tx.json(input.builtinTools)}, ${tx.json(input.appearance as any)}, ${input.status})
      returning id`;
    await saveBindings(tx, a.id, pid, input);
    return a.id as string;
  });
  return c.json(await loadAgent(id), 201);
});

projectRoutes.get("/agents/:id", async (c) => {
  await assertRowAccess(c, "agents", c.req.param("id"), "data.view");
  return c.json(await loadAgent(c.req.param("id")));
});

projectRoutes.put("/agents/:id", async (c) => {
  const id = c.req.param("id");
  await assertRowAccess(c, "agents", id, "config.edit");
  const input = await body(c, agentInput);
  const [{ project_id }] = await sql`select project_id from agents where id = ${id}`;
  await sql.begin(async (tx) => {
    await tx`
      update agents set name = ${input.name}, system_prompt = ${input.systemPrompt},
        model_credential_id = ${input.modelCredentialId ?? null}, model_id = ${input.modelId ?? null},
        temperature = ${input.temperature}, max_tool_calls = ${input.maxToolCalls},
        welcome_message = ${input.welcomeMessage}, builtin_tools = ${tx.json(input.builtinTools)},
        appearance = ${tx.json(input.appearance as any)}, status = ${input.status}, updated_at = now()
      where id = ${id}`;
    await saveBindings(tx, id, project_id, input);
  });
  return c.json(await loadAgent(id));
});

projectRoutes.post("/agents/:id/duplicate", async (c) => {
  const id = c.req.param("id");
  await assertRowAccess(c, "agents", id, "config.edit");
  const src: any = await loadAgent(id);
  if (!src) fail(404, "客服不存在");
  const newId = await sql.begin(async (tx) => {
    const [a] = await tx`
      insert into agents (team_id, project_id, name, system_prompt, model_credential_id, model_id, temperature,
        max_tool_calls, welcome_message, builtin_tools, appearance, status)
      values (${src.team_id}, ${src.project_id}, ${`${src.name}（副本）`}, ${src.system_prompt}, ${src.model_credential_id},
        ${src.model_id}, ${src.temperature}, ${src.max_tool_calls}, ${src.welcome_message},
        ${tx.json(src.builtin_tools)}, ${tx.json(src.appearance ?? {})}, 'draft')
      returning id`;
    if (src.tool_source_ids?.length)
      await tx`insert into agent_tool_sources (agent_id, tool_source_id)
               select ${a.id}, id from tool_sources where project_id = ${src.project_id} and id = any(${src.tool_source_ids}::uuid[])`;
    if (src.skill_ids?.length)
      await tx`insert into agent_skills (agent_id, skill_id)
               select ${a.id}, id from skills where project_id = ${src.project_id} and id = any(${src.skill_ids}::uuid[])`;
    if (src.knowledge_base_ids?.length)
      await tx`insert into agent_knowledge_bases (agent_id, knowledge_base_id)
               select ${a.id}, id from knowledge_bases where project_id = ${src.project_id} and id = any(${src.knowledge_base_ids}::uuid[])`;
    return a.id as string;
  });
  return c.json(await loadAgent(newId), 201);
});

projectRoutes.delete("/agents/:id", async (c) => {
  await assertRowAccess(c, "agents", c.req.param("id"), "config.edit");
  await sql`delete from agents where id = ${c.req.param("id")}`;
  return c.json({ ok: true });
});

/** 调试对话：不落库，history 由前端保存 */
projectRoutes.post("/agents/:id/playground", async (c) => {
  const id = c.req.param("id");
  await assertRowAccess(c, "agents", id, "config.edit");
  const input = await body(c, z.object({ text: z.string().min(1).max(4000), history: z.array(z.any()).default([]) }));
  return streamSSE(c, async (stream) => {
    try {
      const result = await runAgentTurn({
        agentId: id,
        conversationId: null,
        text: input.text,
        history: input.history,
        emit: (e) => stream.writeSSE({ event: e.type, data: JSON.stringify(e) }),
        signal: c.req.raw.signal,
      });
      await stream.writeSSE({ event: "history", data: JSON.stringify(result.messages) });
      await stream.writeSSE({ event: "done", data: JSON.stringify({ type: "done", usage: result.usage }) });
    } catch (e: any) {
      await stream.writeSSE({ event: "error", data: JSON.stringify({ type: "error", message: sanitizeLlmError(e, "console") }) });
    }
  });
});

/* ---------- 业务系统对接与开放 API Key ---------- */

projectRoutes.get("/projects/:projectId/integration", async (c) => {
  const pid = c.req.param("projectId");
  await assertProjectAccess(c, pid, "data.view");
  const [[proj], apiKeys] = await Promise.all([
    sql`select settings from projects where id = ${pid}`,
    sql`select id, name, key_prefix, last_used_at, created_at from project_api_keys where project_id = ${pid} order by created_at desc`,
  ]);
  const crm = proj?.settings?.crmIntegration ?? {};
  return c.json({
    crmIntegration: {
      enabled: Boolean(crm.enabled),
      url: String(crm.url ?? ""),
      hasSecret: Boolean(crm.secretEnc),
      timeoutMs: Number(crm.timeoutMs || 5000),
    },
    apiKeys,
  });
});

projectRoutes.put("/projects/:projectId/integration/crm", async (c) => {
  const pid = c.req.param("projectId");
  const teamId = await assertProjectAccess(c, pid, "config.edit");
  const input = await body(
    c,
    z.object({
      enabled: z.boolean().default(false),
      url: z.string().trim().max(500).default(""),
      secret: z.string().trim().max(500).optional(),
      clearSecret: z.boolean().optional(),
      timeoutMs: z.number().int().min(1000).max(15000).default(5000),
    }),
  );
  const [cur] = await sql`select settings from projects where id = ${pid}`;
  const prevSecretEnc = cur?.settings?.crmIntegration?.secretEnc ?? "";
  let secretEnc = prevSecretEnc;
  if (input.clearSecret) secretEnc = "";
  else if (input.secret && input.secret.trim()) secretEnc = encrypt(input.secret.trim());

  const crmIntegration = {
    enabled: input.enabled,
    url: input.url,
    secretEnc,
    timeoutMs: input.timeoutMs,
  };
  await sql`
    update projects
    set settings = coalesce(settings, '{}'::jsonb) || jsonb_build_object('crmIntegration', ${sql.json(crmIntegration as any)}),
        updated_at = now()
    where id = ${pid}`;
  await audit(teamId, c.get("user").id, "project.integration.crm", pid, { enabled: input.enabled, url: input.url });
  return c.json({
    ok: true,
    crmIntegration: {
      enabled: crmIntegration.enabled,
      url: crmIntegration.url,
      hasSecret: Boolean(crmIntegration.secretEnc),
      timeoutMs: crmIntegration.timeoutMs,
    },
  });
});

projectRoutes.post("/projects/:projectId/integration/crm/test", async (c) => {
  const pid = c.req.param("projectId");
  await assertProjectAccess(c, pid, "config.edit");
  const input = await body(
    c,
    z.object({
      url: z.string().trim().max(500).optional(),
      secret: z.string().trim().max(500).optional(),
      timeoutMs: z.number().int().min(1000).max(15000).optional(),
      externalUserId: z.string().trim().max(128).default("test_user_1001"),
      phone: z.string().trim().max(64).optional(),
      email: z.string().trim().max(120).optional(),
      name: z.string().trim().max(80).optional(),
    }),
  );
  const [proj] = await sql`select settings from projects where id = ${pid}`;
  const saved = proj?.settings?.crmIntegration ?? {};
  const url = (input.url ?? saved.url ?? "").trim();
  if (!url) fail(400, "请先填写业务系统回调 URL");
  const secret = input.secret?.trim() ? input.secret.trim() : saved.secretEnc ? decrypt(saved.secretEnc) : "";

  const result = await fetchBusinessContext({
    projectId: pid,
    conversationId: "00000000-0000-0000-0000-000000000000",
    visitorId: `u_${input.externalUserId}`,
    contact: {
      external_id: input.externalUserId,
      name: input.name || "测试客户",
      phone: input.phone || null,
      email: input.email || null,
      attributes: {},
    },
    overrideConfig: {
      url,
      secret,
      timeoutMs: input.timeoutMs ?? Number(saved.timeoutMs || 5000),
    },
  });
  return c.json(result);
});

projectRoutes.post("/projects/:projectId/api-keys", async (c) => {
  const pid = c.req.param("projectId");
  const teamId = await assertProjectAccess(c, pid, "config.edit");
  const { name } = await body(c, z.object({ name: z.string().trim().min(1, "请填写密钥名称").max(80) }));
  const rawKey = `ldk_${randomToken(28).replace(/[^A-Za-z0-9_-]/g, "")}`;
  const keyPrefix = `${rawKey.slice(0, 12)}...${rawKey.slice(-4)}`;
  const keyHash = sha256Hex(rawKey);

  const [row] = await sql`
    insert into project_api_keys (team_id, project_id, name, key_prefix, key_hash, created_by)
    values (${teamId}, ${pid}, ${name}, ${keyPrefix}, ${keyHash}, ${c.get("user").id})
    returning id, name, key_prefix, last_used_at, created_at`;
  await audit(teamId, c.get("user").id, "project.api_key.create", row.id, { name });
  return c.json({ ...row, apiKey: rawKey }, 201);
});

projectRoutes.delete("/projects/:projectId/api-keys/:keyId", async (c) => {
  const pid = c.req.param("projectId");
  const keyId = c.req.param("keyId");
  const teamId = await assertProjectAccess(c, pid, "config.edit");
  await sql`delete from project_api_keys where id = ${keyId} and project_id = ${pid}`;
  await audit(teamId, c.get("user").id, "project.api_key.delete", keyId);
  return c.json({ ok: true });
});
