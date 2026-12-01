import { Hono } from "hono";
import { streamSSE } from "hono/streaming";
import { z } from "zod";
import { sql } from "../db.js";
import { body, fail } from "../lib/http.js";
import { projectScopeSql, requireTeam } from "../lib/auth.js";
import { publishTeamEvent, subscribeChannel, teamChannel } from "../lib/events.js";
import { randomToken } from "../lib/crypto.js";
import { getTeamPresenceMap, presenceKey } from "../lib/presence.js";
import { runHousekeeping } from "../lib/housekeeping.js";
import { redis } from "../queue.js";
import type { AppEnv } from "../types.js";

/** 专属「客服工作台（坐席后台）」跨项目聚合接口 */
export const deskRoutes = new Hono<AppEnv>();

/** 团队级实时 SSE 事件流（跨项目新消息、转人工、状态变更、在线态） */
deskRoutes.get("/:teamId/desk/events", requireTeam("conversation.handle"), async (c) => {
  const teamId = c.req.param("teamId");
  c.header("X-Accel-Buffering", "no");
  c.header("Cache-Control", "no-cache, no-transform");
  return streamSSE(c, async (stream) => {
    await stream.writeln(": connected\n").catch(() => {});
    const scope = c.get("team").projectIds;
    const unsub = await subscribeChannel(teamChannel(teamId), (ev) => {
      if (scope && (ev as any)?.projectId && !scope.includes((ev as any).projectId)) return;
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

/** 获取团队全部成员坐席在线状态与当前接待负荷 */
deskRoutes.get("/:teamId/desk/presence", requireTeam("conversation.handle"), async (c) => {
  const teamId = c.req.param("teamId");
  const [members, activeCounts, presMap] = await Promise.all([
    sql`
      select u.id, m.role,
        coalesce(nullif(m.display_name,''), nullif(u.nickname,''), '客服坐席') as nickname,
        coalesce(nullif(m.display_avatar,''), u.avatar) as avatar,
        coalesce(nullif(m.display_title,''), u.title, '') as title
      from members m
      join users u on u.id = m.user_id
      where m.team_id = ${teamId}
      order by m.created_at`,
    sql`
      select assignee_id, count(*)::int as active_count
      from conversations
      where team_id = ${teamId} and status = 'human' and assignee_id is not null
      group by assignee_id`,
    getTeamPresenceMap(teamId),
  ]);
  const countMap = new Map(activeCounts.map((r) => [r.assignee_id as string, Number(r.active_count)]));
  return c.json(
    members.map((m) => ({
      id: m.id,
      nickname: m.nickname,
      avatar: m.avatar,
      title: m.title,
      role: m.role,
      status: presMap[m.id]?.status ?? "offline",
      active_conversations: countMap.get(m.id) ?? 0,
    })),
  );
});

/** 更新当前登录坐席的在线状态（兼心跳续期） */
deskRoutes.put("/:teamId/desk/presence", requireTeam("conversation.handle"), async (c) => {
  const teamId = c.req.param("teamId");
  const user = c.get("user");
  const { status } = await body(c, z.object({ status: z.enum(["online", "busy", "offline"]) }));
  const key = presenceKey(teamId);
  await redis.hset(key, user.id, JSON.stringify({ status, at: Date.now() }));
  await redis.expire(key, 86400);
  await publishTeamEvent(teamId, { type: "presence", userId: user.id, status });
  return c.json({ ok: true, status });
});

/** 跨项目会话聚合列表 + 各队列数量 */
deskRoutes.get("/:teamId/desk/conversations", requireTeam("conversation.handle"), async (c) => {
  const teamId = c.req.param("teamId");
  const user = c.get("user");
  const bucket = c.req.query("bucket") || "pending_human";
  const rawProjectId = c.req.query("projectId")?.trim() || null;
  let projectId: string | null = null;
  if (rawProjectId) {
    const parsed = z.string().uuid().safeParse(rawProjectId);
    if (!parsed.success) fail(400, "项目 ID 格式不正确");
    projectId = parsed.data;
  }
  const q = c.req.query("q")?.trim();
  const pat = q ? `%${q}%` : null;

  const projectCond = projectId
    ? sql`and v.project_id = ${projectId} ${projectScopeSql(c, "v.project_id")}`
    : projectScopeSql(c, "v.project_id");
  const bucketCond =
    bucket === "archived"
      ? sql`and v.archived_at is not null`
      : bucket === "pending_human"
        ? sql`and v.archived_at is null and v.status = 'pending_human'`
        : bucket === "mine"
          ? sql`and v.archived_at is null and v.assignee_id = ${user.id} and v.status != 'closed'`
          : bucket === "human"
            ? sql`and v.archived_at is null and v.status = 'human'`
            : bucket === "ai"
              ? sql`and v.archived_at is null and v.status = 'ai'`
              : bucket === "closed"
                ? sql`and v.archived_at is null and v.status = 'closed'`
                : sql`and v.archived_at is null`;

  const [countsRow] = await sql`
    select
      count(*) filter (where v.archived_at is null and v.status = 'pending_human')::int as pending_human,
      count(*) filter (where v.archived_at is null and v.assignee_id = ${user.id} and v.status != 'closed')::int as mine,
      count(*) filter (where v.archived_at is null and v.status = 'human')::int as human,
      count(*) filter (where v.archived_at is null and v.status = 'ai')::int as ai,
      count(*) filter (where v.archived_at is null and v.status = 'closed')::int as closed,
      count(*) filter (where v.archived_at is not null)::int as archived
    from conversations v
    where v.team_id = ${teamId} ${projectCond}`;

  const items = await sql`
    select v.id, v.project_id, p.name as project_name, v.status, v.title, v.visitor_id, v.source,
      v.tags, v.summary, v.assignee_id, v.meta, v.last_message_at, v.created_at,
      v.archived_at, v.archive_reason, v.closed_at,
      ch.name as channel_name, a.name as agent_name,
      coalesce(nullif(m.display_name,''), nullif(u.nickname,''), null) as assignee_name,
      coalesce(nullif(m.display_avatar,''), u.avatar) as assignee_avatar,
      ct.name as contact_name, ct.phone as contact_phone,
      exists(select 1 from messages md where md.conversation_id = v.id and md.meta->'feedback'->>'rating' = 'down') as has_downvote,
      (select content from messages m2 where m2.conversation_id = v.id and m2.role in ('user','assistant','human_agent')
         order by m2.id desc limit 1) as last_message
    from conversations v
    left join projects p on p.id = v.project_id
    left join channels ch on ch.id = v.channel_id
    left join agents a on a.id = v.agent_id
    left join users u on u.id = v.assignee_id
    left join members m on m.team_id = v.team_id and m.user_id = v.assignee_id
    left join contacts ct on ct.id = v.contact_id
    where v.team_id = ${teamId}
      ${projectCond}
      ${bucketCond}
      ${
        pat
          ? sql`and (coalesce(v.title,'') ilike ${pat} or coalesce(v.visitor_id,'') ilike ${pat}
                     or coalesce(ct.name,'') ilike ${pat} or coalesce(ct.phone,'') ilike ${pat}
                     or coalesce(p.name,'') ilike ${pat}
                     or exists(select 1 from unnest(v.tags) t where t ilike ${pat})
                     or exists(select 1 from messages m2 where m2.conversation_id = v.id and m2.content ilike ${pat}))`
          : sql``
      }
    order by
      ${bucket === "pending_human" || bucket === "mine" ? sql`(v.meta->'sentiment'->>'level' = 'angry') desc nulls last,` : sql``}
      v.last_message_at desc
    limit 200`;

  return c.json({ counts: countsRow, items });
});

/** 跨项目服务工单列表 */
deskRoutes.get("/:teamId/desk/tickets", requireTeam("conversation.handle"), async (c) => {
  const teamId = c.req.param("teamId");
  const user = c.get("user");
  const status = c.req.query("status")?.trim() || null;
  const priority = c.req.query("priority")?.trim() || null;
  const mine = c.req.query("mine") === "1";
  const overdue = c.req.query("overdue") === "1";
  const rawAssignee = c.req.query("assigneeId")?.trim() || null;
  let assigneeId: string | null = null;
  if (rawAssignee && rawAssignee !== "unassigned") {
    const parsed = z.string().uuid().safeParse(rawAssignee);
    if (!parsed.success) fail(400, "坐席 ID 格式不正确");
    assigneeId = parsed.data;
  }
  const rawProjectId = c.req.query("projectId")?.trim() || null;
  let projectId: string | null = null;
  if (rawProjectId) {
    const parsed = z.string().uuid().safeParse(rawProjectId);
    if (!parsed.success) fail(400, "项目 ID 格式不正确");
    projectId = parsed.data;
  }
  const q = c.req.query("q")?.trim();
  const pat = q ? `%${q}%` : null;

  return c.json(
    await sql`
      select t.*, p.name as project_name,
        coalesce(nullif(m.display_name,''), u.nickname) as assignee_name,
        coalesce(nullif(m.display_avatar,''), u.avatar) as assignee_avatar,
        ct.name as contact_name, ct.phone as contact_phone, ct.email as contact_email
      from tickets t
      left join projects p on p.id = t.project_id
      left join users u on u.id = t.assignee_id
      left join members m on m.team_id = t.team_id and m.user_id = t.assignee_id
      left join contacts ct on ct.id = t.contact_id
      where t.team_id = ${teamId}
        ${projectScopeSql(c, "t.project_id")}
        and (${projectId}::uuid is null or t.project_id = ${projectId})
        and (${status}::text is null or t.status = ${status})
        and (${priority}::text is null or t.priority = ${priority})
        ${mine ? sql`and t.assignee_id = ${user.id}` : sql``}
        ${overdue ? sql`and t.status in ('open','in_progress') and t.due_at is not null and t.due_at < now()` : sql``}
        ${rawAssignee === "unassigned" ? sql`and t.assignee_id is null` : assigneeId ? sql`and t.assignee_id = ${assigneeId}` : sql``}
        and (${pat}::text is null or t.ticket_no ilike ${pat} or t.title ilike ${pat}
             or t.description ilike ${pat} or coalesce(ct.name,'') ilike ${pat})
      order by
        case t.status when 'open' then 0 when 'in_progress' then 1 when 'resolved' then 2 else 3 end,
        case t.priority when 'urgent' then 0 when 'high' then 1 when 'normal' then 2 else 3 end,
        t.created_at desc
      limit 200`,
  );
});

/** 批量流转工单（状态 / 优先级 / 指派人） */
deskRoutes.post("/:teamId/desk/tickets/batch", requireTeam("conversation.handle"), async (c) => {
  const teamId = c.req.param("teamId");
  const input = await body(
    c,
    z.object({
      ids: z.array(z.string().uuid()).min(1).max(100),
      status: z.enum(["open", "in_progress", "resolved", "closed"]).optional(),
      priority: z.enum(["low", "normal", "high", "urgent"]).optional(),
      assigneeId: z.string().uuid().nullable().optional(),
    }),
  );
  if (input.status === undefined && input.priority === undefined && input.assigneeId === undefined) {
    fail(400, "请指定至少一项批量修改字段");
  }
  const rows = await sql`
    update tickets
    set status = ${input.status !== undefined ? input.status : sql`status`},
        priority = ${input.priority !== undefined ? input.priority : sql`priority`},
        assignee_id = ${input.assigneeId !== undefined ? input.assigneeId : sql`assignee_id`},
        due_at = ${
          input.priority !== undefined
            ? sql`created_at + ${
                input.priority === "urgent" ? "2 hours" : input.priority === "high" ? "8 hours" : input.priority === "low" ? "72 hours" : "24 hours"
              }::interval`
            : sql`due_at`
        },
        updated_at = now()
    where team_id = ${teamId}::uuid and id = any(${input.ids}::uuid[])
    returning id`;
  return c.json({ ok: true, updated: rows.length });
});

/** 从工作台直接新建团队客户档案 */
deskRoutes.post("/:teamId/desk/contacts", requireTeam("conversation.handle"), async (c) => {
  const teamId = c.req.param("teamId");
  const input = await body(
    c,
    z.object({
      name: z.string().trim().min(1, "请填写客户姓名").max(80),
      phone: z.string().trim().max(64).optional(),
      email: z.string().trim().max(120).optional(),
      company: z.string().trim().max(120).optional(),
      note: z.string().trim().max(1000).optional(),
      status: z.enum(["new", "following", "converted", "closed"]).default("new"),
    }),
  );
  const extId = `manual_${randomToken(8)}`;
  const attrs = {
    company: input.company ?? "",
    note: input.note ?? "",
    status: input.status,
    source: "工作台新建",
  };
  const [row] = await sql`
    insert into contacts (team_id, external_id, name, phone, email, attributes)
    values (${teamId}, ${extId}, ${input.name}, ${input.phone || null}, ${input.email || null}, ${sql.json(attrs as any)})
    returning *`;
  return c.json(row, 201);
});

/** 跨项目客户名录 */
deskRoutes.get("/:teamId/desk/contacts", requireTeam("conversation.handle"), async (c) => {
  const teamId = c.req.param("teamId");
  const status = c.req.query("status")?.trim() || null;
  const q = c.req.query("q")?.trim();
  const pat = q ? `%${q}%` : null;

  return c.json(
    await sql`
      with conv_agg as (
        select
          contact_id,
          count(*)::int as conversation_count,
          max(last_message_at) as last_active_at,
          (array_agg(id order by last_message_at desc))[1] as latest_conversation_id,
          (array_agg(project_id order by last_message_at desc))[1] as latest_project_id
        from conversations
        where team_id = ${teamId} and contact_id is not null
        group by contact_id
      )
      select
        ct.id, ct.external_id, ct.name, ct.phone, ct.email, ct.attributes, ct.created_at,
        coalesce(ca.conversation_count, 0)::int as conversation_count,
        coalesce(ca.last_active_at, ct.created_at) as last_active_at,
        ca.latest_conversation_id,
        ca.latest_project_id,
        p.name as latest_project_name
      from contacts ct
      left join conv_agg ca on ca.contact_id = ct.id
      left join projects p on p.id = ca.latest_project_id
      where ct.team_id = ${teamId}
        and (${status}::text is null or coalesce(ct.attributes->>'status', 'new') = ${status})
        and (${pat}::text is null or coalesce(ct.name,'') ilike ${pat} or coalesce(ct.phone,'') ilike ${pat}
             or coalesce(ct.email,'') ilike ${pat} or coalesce(ct.attributes->>'company','') ilike ${pat}
             or coalesce(ct.attributes->>'note','') ilike ${pat})
      order by coalesce(ca.last_active_at, ct.created_at) desc
      limit 200`,
  );
});

/** 客服工作台运营统计与近 7 天坐席工作量排行 */
deskRoutes.get("/:teamId/desk/stats", requireTeam("conversation.handle"), async (c) => {
  const teamId = c.req.param("teamId");
  const user = c.get("user");
  const [presMap, [summary], leaderboard] = await Promise.all([
    getTeamPresenceMap(teamId),
    sql`
      select
        (select count(*)::int from conversations where team_id = ${teamId} and created_at >= current_date) as today_conversations,
        (select count(*)::int from conversations where team_id = ${teamId} and status = 'closed' and last_message_at >= current_date) as today_closed,
        (select count(*)::int from conversations where team_id = ${teamId} and status = 'pending_human') as pending_human,
        (select count(*)::int from conversations where team_id = ${teamId} and status = 'human') as active_human,
        (select count(*)::int from conversations where team_id = ${teamId} and assignee_id = ${user.id} and status != 'closed') as my_active,
        (select count(*)::int from tickets where team_id = ${teamId} and status in ('open','in_progress')) as open_tickets,
        (select count(*)::int from tickets where team_id = ${teamId} and status in ('open','in_progress') and due_at is not null and due_at < now()) as overdue_tickets,
        (select count(*)::int from conversations where team_id = ${teamId} and meta->'csat'->>'score' is not null) as csat_total,
        (select count(*)::int from conversations where team_id = ${teamId} and (meta->'csat'->>'score')::int >= 4) as csat_satisfied,
        (select round(avg((meta->'csat'->>'score')::numeric), 1)::float from conversations where team_id = ${teamId} and meta->'csat'->>'score' is not null) as csat_avg_score,
        (select count(*)::int from messages m join conversations v on v.id = m.conversation_id
           where v.team_id = ${teamId} and m.role = 'assistant' and m.meta->'feedback'->>'rating' = 'up') as feedback_up,
        (select count(*)::int from messages m join conversations v on v.id = m.conversation_id
           where v.team_id = ${teamId} and m.role = 'assistant' and m.meta->'feedback'->>'rating' = 'down') as feedback_down`,
    sql`
      with active_cnt as (
        select assignee_id as uid, count(*)::int as active_conversations
        from conversations
        where team_id = ${teamId} and status = 'human' and assignee_id is not null
        group by assignee_id
      ),
      reply_cnt as (
        select (m.meta->>'userId')::uuid as uid, count(*)::int as replies_7d
        from messages m
        where m.team_id = ${teamId} and m.role = 'human_agent'
          and m.created_at >= now() - interval '7 days'
          and (m.meta->>'userId') ~ '^[0-9a-f-]{36}$'
        group by 1
      ),
      closed_cnt as (
        select assignee_id as uid, count(*)::int as handled_7d
        from conversations
        where team_id = ${teamId} and assignee_id is not null and last_message_at >= now() - interval '7 days'
        group by assignee_id
      )
      select
        u.id,
        coalesce(nullif(m.display_name,''), nullif(u.nickname,''), '客服坐席') as nickname,
        coalesce(nullif(m.display_avatar,''), u.avatar) as avatar,
        coalesce(nullif(m.display_title,''), u.title, '') as title,
        m.role,
        coalesce(ac.active_conversations, 0)::int as active_conversations,
        coalesce(rc.replies_7d, 0)::int as replies_7d,
        coalesce(cc.handled_7d, 0)::int as handled_7d
      from members m
      join users u on u.id = m.user_id
      left join active_cnt ac on ac.uid = u.id
      left join reply_cnt rc on rc.uid = u.id
      left join closed_cnt cc on cc.uid = u.id
      where m.team_id = ${teamId}
      order by coalesce(rc.replies_7d, 0) desc, coalesce(ac.active_conversations, 0) desc`,
  ]);

  const onlineAgents = Object.values(presMap).filter((p) => p.status === "online" || p.status === "busy").length;
  const up = Number(summary.feedback_up ?? 0) + Number(summary.csat_satisfied ?? 0);
  const totalFeedback = Number(summary.feedback_up ?? 0) + Number(summary.feedback_down ?? 0) + Number(summary.csat_total ?? 0);
  const csatRate = totalFeedback > 0 ? Math.round((up / totalFeedback) * 100) : null;

  return c.json({
    summary: { ...summary, online_agents: onlineAgents, csat_rate: csatRate },
    leaderboard: leaderboard.map((r) => ({ ...r, presence: presMap[r.id]?.status ?? "offline" })),
  });
});

/** 手动触发团队级 AI 会话整理与自动归档 */
deskRoutes.post("/:teamId/desk/housekeeping", requireTeam("conversation.handle"), async (c) => {
  const teamId = c.req.param("teamId");
  const raw = await c.req.json().catch(() => ({}));
  const parsed = z
    .object({
      projectId: z.string().uuid().optional(),
      useAi: z.boolean().optional(),
    })
    .safeParse(raw);
  const projectId = parsed.success ? parsed.data.projectId : undefined;
  const useAi = parsed.success ? (parsed.data.useAi ?? true) : true;
  const stats = await runHousekeeping({ teamId, projectId, useAi, maxAiBatch: 25 });
  return c.json(stats);
});
