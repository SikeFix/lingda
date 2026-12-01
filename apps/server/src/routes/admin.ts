import { Hono } from "hono";
import { z } from "zod";
import { sql } from "../db.js";
import { body, fail } from "../lib/http.js";
import { requirePlatformAdmin } from "../lib/auth.js";
import { audit } from "../lib/audit.js";
import { getTeamQuota } from "../billing/quota.js";
import type { AppEnv } from "../types.js";

/** 平台管理（第一个登录用户自动成为平台管理员） */
export const adminRoutes = new Hono<AppEnv>();
adminRoutes.use("*", requirePlatformAdmin);

adminRoutes.get("/overview", async (c) => {
  const [summary] = await sql`
    select
      (select count(*)::int from users) as users,
      (select count(*)::int from teams) as teams,
      (select count(*)::int from projects) as projects,
      (select count(*)::int from conversations where created_at > now() - interval '1 day') as conversations_24h,
      (select count(*)::int from messages where created_at > now() - interval '1 day') as messages_24h,
      (select coalesce(sum(quantity),0)::bigint from usage_events where kind = 'llm_tokens' and quantity > 0 and created_at > now() - interval '1 day') as tokens_24h,
      (select coalesce(sum(quantity),0)::bigint from usage_events where kind = 'llm_tokens' and quantity > 0 and created_at >= date_trunc('month', now())) as tokens_month,
      greatest((select coalesce(sum(quantity),0) from usage_events where kind = 'llm_tokens' and billable and created_at >= date_trunc('month', now())), 0)::bigint as billable_tokens_month,
      (select coalesce(sum(quantity),0)::bigint from usage_events where kind = 'tool_call' and quantity > 0 and created_at > now() - interval '1 day') as tool_calls_24h,
      (select coalesce(sum(amount_fen),0)::bigint from orders where status = 'paid' and paid_at >= date_trunc('month', now())) as revenue_month_fen,
      (select coalesce(sum(amount_fen),0)::bigint from orders where status = 'paid') as revenue_fen,
      (select count(*)::int from inquiries where status = 'new') as pending_inquiries,
      (select count(*)::int from invoice_requests where status = 'pending') as pending_invoices`;

  const daily = await sql`
    with days as (
      select generate_series((current_date - interval '13 days')::date, current_date, interval '1 day')::date as d
    ),
    u_daily as (
      select
        created_at::date as d,
        coalesce(sum(quantity) filter (where kind = 'llm_tokens' and quantity > 0), 0)::bigint as tokens,
        greatest(coalesce(sum(quantity) filter (where kind = 'llm_tokens' and billable), 0), 0)::bigint as billable_tokens,
        coalesce(sum(quantity) filter (where kind = 'tool_call' and quantity > 0), 0)::bigint as tool_calls
      from usage_events
      where created_at >= (current_date - interval '13 days')::date
      group by 1
    ),
    c_daily as (
      select created_at::date as d, count(*)::int as conversations
      from conversations
      where created_at >= (current_date - interval '13 days')::date
      group by 1
    )
    select
      days.d::text as full_date,
      to_char(days.d, 'MM-DD') as date,
      coalesce(u.tokens, 0)::bigint as tokens,
      coalesce(u.billable_tokens, 0)::bigint as billable_tokens,
      coalesce(u.tool_calls, 0)::bigint as tool_calls,
      coalesce(c.conversations, 0)::int as conversations
    from days
    left join u_daily u on u.d = days.d
    left join c_daily c on c.d = days.d
    order by days.d`;

  const topTeams = await sql`
    with m_usage as (
      select
        team_id,
        coalesce(sum(quantity) filter (where kind = 'llm_tokens' and quantity > 0), 0)::bigint as total_tokens,
        greatest(coalesce(sum(quantity) filter (where kind = 'llm_tokens' and billable), 0), 0)::bigint as billable_tokens
      from usage_events
      where created_at >= date_trunc('month', now())
      group by team_id
    )
    select
      t.id as team_id,
      t.name as team_name,
      coalesce(s.plan_id, t.plan) as plan,
      p.name as plan_name,
      coalesce(p.monthly_tokens, 0)::bigint as monthly_tokens,
      coalesce(m.total_tokens, 0)::bigint as total_tokens,
      coalesce(m.billable_tokens, 0)::bigint as billable_tokens
    from teams t
    left join m_usage m on m.team_id = t.id
    left join subscriptions s on s.team_id = t.id
    left join plans p on p.id = coalesce(s.plan_id, t.plan)
    order by coalesce(m.total_tokens, 0) desc, coalesce(m.billable_tokens, 0) desc, t.created_at desc
    limit 10`;

  return c.json({ ...summary, daily, top_teams: topTeams });
});

adminRoutes.get("/usage", async (c) => {
  const days = Math.min(90, Math.max(1, Number(c.req.query("days") || 30) || 30));
  const rawTeamId = c.req.query("teamId")?.trim() || null;
  let teamId: string | null = null;
  if (rawTeamId) {
    const parsed = z.string().uuid().safeParse(rawTeamId);
    if (!parsed.success) fail(400, "团队 ID 格式不正确");
    teamId = parsed.data;
  }

  const teamFilter = teamId ? sql`and team_id = ${teamId}` : sql``;
  const recentTeamFilter = teamId ? sql`and u.team_id = ${teamId}` : sql``;

  const [summary] = await sql`
    select
      coalesce(sum(quantity) filter (where kind = 'llm_tokens' and quantity > 0), 0)::bigint as total_llm_tokens,
      coalesce(sum(quantity) filter (where kind = 'llm_tokens' and billable and quantity > 0), 0)::bigint as billable_llm_tokens,
      coalesce(sum(quantity) filter (where kind = 'llm_tokens' and not billable and quantity > 0), 0)::bigint as byok_llm_tokens,
      coalesce(sum(quantity) filter (where kind = 'embedding_tokens' and quantity > 0), 0)::bigint as embedding_tokens,
      coalesce(sum(quantity) filter (where kind = 'tool_call' and quantity > 0), 0)::bigint as tool_calls,
      count(distinct team_id) filter (where quantity > 0)::int as active_teams
    from usage_events
    where created_at >= now() - make_interval(days => ${days})
      ${teamFilter}`;

  const daily = await sql`
    with days as (
      select generate_series((current_date - make_interval(days => ${days - 1}))::date, current_date, interval '1 day')::date as d
    ),
    u_daily as (
      select
        created_at::date as d,
        coalesce(sum(quantity) filter (where kind = 'llm_tokens' and quantity > 0), 0)::bigint as tokens,
        coalesce(sum(quantity) filter (where kind = 'llm_tokens' and billable and quantity > 0), 0)::bigint as billable_tokens,
        coalesce(sum(quantity) filter (where kind = 'tool_call' and quantity > 0), 0)::bigint as tool_calls,
        coalesce(sum(quantity) filter (where kind = 'embedding_tokens' and quantity > 0), 0)::bigint as embedding_tokens
      from usage_events
      where created_at >= (current_date - make_interval(days => ${days - 1}))::date
        ${teamFilter}
      group by 1
    )
    select
      days.d::text as full_date,
      to_char(days.d, 'MM-DD') as date,
      coalesce(u.tokens, 0)::bigint as tokens,
      coalesce(u.billable_tokens, 0)::bigint as billable_tokens,
      coalesce(u.tool_calls, 0)::bigint as tool_calls,
      coalesce(u.embedding_tokens, 0)::bigint as embedding_tokens
    from days
    left join u_daily u on u.d = days.d
    order by days.d`;

  const byTeam = await sql`
    with agg as (
      select
        team_id,
        coalesce(sum(quantity) filter (where kind = 'llm_tokens' and quantity > 0), 0)::bigint as total_llm_tokens,
        coalesce(sum(quantity) filter (where kind = 'llm_tokens' and billable and quantity > 0), 0)::bigint as billable_llm_tokens,
        coalesce(sum(quantity) filter (where kind = 'llm_tokens' and not billable and quantity > 0), 0)::bigint as byok_llm_tokens,
        coalesce(sum(quantity) filter (where kind = 'embedding_tokens' and quantity > 0), 0)::bigint as embedding_tokens,
        coalesce(sum(quantity) filter (where kind = 'tool_call' and quantity > 0), 0)::bigint as tool_calls
      from usage_events
      where created_at >= now() - make_interval(days => ${days})
        ${teamFilter}
      group by team_id
    ),
    month_quota as (
      select
        team_id,
        greatest(coalesce(sum(quantity) filter (where kind = 'llm_tokens' and billable), 0), 0)::bigint as used_month
      from usage_events
      where created_at >= date_trunc('month', now())
      group by team_id
    )
    select
      t.id as team_id,
      t.name as team_name,
      coalesce(s.plan_id, t.plan) as plan_id,
      p.name as plan_name,
      coalesce(p.monthly_tokens, 0)::bigint as monthly_tokens,
      coalesce(mq.used_month, 0)::bigint as billable_month,
      coalesce(agg.total_llm_tokens, 0)::bigint as total_llm_tokens,
      coalesce(agg.billable_llm_tokens, 0)::bigint as billable_llm_tokens,
      coalesce(agg.byok_llm_tokens, 0)::bigint as byok_llm_tokens,
      coalesce(agg.embedding_tokens, 0)::bigint as embedding_tokens,
      coalesce(agg.tool_calls, 0)::bigint as tool_calls
    from teams t
    left join agg on agg.team_id = t.id
    left join month_quota mq on mq.team_id = t.id
    left join subscriptions s on s.team_id = t.id
    left join plans p on p.id = coalesce(s.plan_id, t.plan)
    where (${teamId}::uuid is null or t.id = ${teamId})
    order by coalesce(agg.total_llm_tokens, 0) desc, coalesce(agg.tool_calls, 0) desc, t.created_at desc
    limit 200`;

  const recent = await sql`
    select
      u.id, u.team_id, t.name as team_name,
      u.project_id, p.name as project_name,
      u.kind, u.quantity, u.billable, u.meta, u.created_at
    from usage_events u
    left join teams t on t.id = u.team_id
    left join projects p on p.id = u.project_id
    where u.created_at >= now() - make_interval(days => ${days})
      ${recentTeamFilter}
    order by u.created_at desc, u.id desc
    limit 100`;

  return c.json({ summary, daily, by_team: byTeam, recent });
});

adminRoutes.get("/teams", async (c) => {
  return c.json(
    await sql`
      with m_usage as (
        select
          team_id,
          coalesce(sum(quantity) filter (where kind = 'llm_tokens' and quantity > 0), 0)::bigint as tokens_month,
          greatest(coalesce(sum(quantity) filter (where kind = 'llm_tokens' and billable), 0), 0)::bigint as billable_tokens_month
        from usage_events
        where created_at >= date_trunc('month', now())
        group by team_id
      ),
      m_conv as (
        select team_id, count(*)::int as conversations_month
        from conversations
        where created_at >= date_trunc('month', now())
        group by team_id
      )
      select
        t.id, t.name,
        coalesce(s.plan_id, t.plan) as plan,
        p.name as plan_name,
        coalesce(p.monthly_tokens, 0)::bigint as monthly_tokens,
        coalesce(p.max_projects, 1)::int as max_projects,
        t.created_at,
        s.current_period_end,
        (select count(*)::int from members m where m.team_id = t.id) as members,
        (select count(*)::int from projects pr where pr.team_id = t.id) as projects,
        (select count(*)::int from agents a where a.team_id = t.id) as agents,
        coalesce(mc.conversations_month, 0)::int as conversations_month,
        coalesce(mu.tokens_month, 0)::bigint as tokens_month,
        coalesce(mu.billable_tokens_month, 0)::bigint as billable_tokens_month
      from teams t
      left join subscriptions s on s.team_id = t.id
      left join plans p on p.id = coalesce(s.plan_id, t.plan)
      left join m_usage mu on mu.team_id = t.id
      left join m_conv mc on mc.team_id = t.id
      order by t.created_at desc
      limit 500`,
  );
});

adminRoutes.post("/teams/:id/grant-plan", async (c) => {
  const teamId = c.req.param("id");
  const input = await body(
    c,
    z.object({
      planId: z.string().min(1),
      durationDays: z.number().int().min(1).max(3650).optional(),
      mode: z.enum(["replace", "extend"]).default("replace"),
      permanent: z.boolean().default(false),
      reason: z.string().max(200).optional(),
    }),
  );

  const [team] = await sql`select id from teams where id = ${teamId}`;
  if (!team) fail(404, "团队不存在");
  const [plan] = await sql`select * from plans where id = ${input.planId}`;
  if (!plan) fail(404, "套餐不存在");

  const days = input.durationDays ?? Number(plan.period_days || 30);
  const noExpiry = input.planId === "free" || input.permanent;

  const subscription = await sql.begin(async (tx) => {
    let sub: any;
    if (noExpiry) {
      [sub] = await tx`
        insert into subscriptions (team_id, plan_id, current_period_end, updated_at)
        values (${teamId}, ${plan.id}, null, now())
        on conflict (team_id) do update set
          plan_id = excluded.plan_id,
          current_period_end = null,
          updated_at = now()
        returning *`;
    } else if (input.mode === "extend") {
      [sub] = await tx`
        insert into subscriptions (team_id, plan_id, current_period_end, updated_at)
        values (${teamId}, ${plan.id}, now() + make_interval(days => ${days}), now())
        on conflict (team_id) do update set
          current_period_end = case
            when subscriptions.plan_id = excluded.plan_id and subscriptions.current_period_end > now()
              then subscriptions.current_period_end + make_interval(days => ${days})
            else now() + make_interval(days => ${days})
          end,
          plan_id = excluded.plan_id,
          updated_at = now()
        returning *`;
    } else {
      [sub] = await tx`
        insert into subscriptions (team_id, plan_id, current_period_end, updated_at)
        values (${teamId}, ${plan.id}, now() + make_interval(days => ${days}), now())
        on conflict (team_id) do update set
          plan_id = excluded.plan_id,
          current_period_end = excluded.current_period_end,
          updated_at = now()
        returning *`;
    }
    await tx`update teams set plan = ${plan.id} where id = ${teamId}`;
    return sub;
  });

  await audit(teamId, c.get("user").id, "platform.team.grant_plan", teamId, input);
  return c.json({ ok: true, subscription });
});

adminRoutes.post("/teams/:id/adjust-quota", async (c) => {
  const teamId = c.req.param("id");
  const input = await body(
    c,
    z.object({
      mode: z.enum(["bonus", "reset"]),
      tokens: z.number().int().min(1).max(1_000_000_000).optional(),
      reason: z.string().max(200).optional(),
    }),
  );

  const [team] = await sql`select id from teams where id = ${teamId}`;
  if (!team) fail(404, "团队不存在");

  if (input.mode === "bonus") {
    if (!input.tokens || input.tokens <= 0) fail(400, "请输入大于 0 的赠送 Token 数量");
    await sql`
      insert into usage_events (team_id, project_id, kind, quantity, billable, meta)
      values (
        ${teamId}, null, 'llm_tokens', ${-input.tokens}, true,
        ${sql.json({
          source: "admin_grant",
          mode: "bonus",
          tokens: input.tokens,
          reason: input.reason ?? "",
          actorId: c.get("user").id,
        } as any)}
      )`;
  } else {
    const [{ used }] = await sql`
      select coalesce(sum(quantity), 0)::bigint as used
      from usage_events
      where team_id = ${teamId} and kind = 'llm_tokens' and billable
        and created_at >= date_trunc('month', now())`;
    const usedNum = Number(used);
    if (usedNum > 0) {
      await sql`
        insert into usage_events (team_id, project_id, kind, quantity, billable, meta)
        values (
          ${teamId}, null, 'llm_tokens', ${-usedNum}, true,
          ${sql.json({
            source: "admin_grant",
            mode: "reset",
            resetTokens: usedNum,
            reason: input.reason ?? "",
            actorId: c.get("user").id,
          } as any)}
        )`;
    }
  }

  await audit(teamId, c.get("user").id, "platform.team.adjust_quota", teamId, input);
  return c.json({ ok: true, quota: await getTeamQuota(teamId) });
});

adminRoutes.get("/teams/:id/usage", async (c) => {
  const teamId = c.req.param("id");
  const [team] = await sql`select id, name from teams where id = ${teamId}`;
  if (!team) fail(404, "团队不存在");

  const [quota, daily, byProject, recent] = await Promise.all([
    getTeamQuota(teamId),
    sql`
      with days as (
        select generate_series((current_date - interval '29 days')::date, current_date, interval '1 day')::date as d
      ),
      u_daily as (
        select
          created_at::date as d,
          coalesce(sum(quantity) filter (where kind = 'llm_tokens' and quantity > 0), 0)::bigint as tokens,
          coalesce(sum(quantity) filter (where kind = 'llm_tokens' and billable and quantity > 0), 0)::bigint as billable_tokens,
          coalesce(sum(quantity) filter (where kind = 'tool_call' and quantity > 0), 0)::bigint as tool_calls
        from usage_events
        where team_id = ${teamId} and created_at >= (current_date - interval '29 days')::date
        group by 1
      )
      select
        days.d::text as full_date,
        to_char(days.d, 'MM-DD') as date,
        coalesce(u.tokens, 0)::bigint as tokens,
        coalesce(u.billable_tokens, 0)::bigint as billable_tokens,
        coalesce(u.tool_calls, 0)::bigint as tool_calls
      from days
      left join u_daily u on u.d = days.d
      order by days.d`,
    sql`
      select
        u.project_id,
        coalesce(p.name, '未关联项目 / 额度调整') as project_name,
        coalesce(sum(u.quantity) filter (where u.kind = 'llm_tokens' and u.quantity > 0), 0)::bigint as total_llm_tokens,
        coalesce(sum(u.quantity) filter (where u.kind = 'llm_tokens' and u.billable and u.quantity > 0), 0)::bigint as billable_llm_tokens,
        coalesce(sum(u.quantity) filter (where u.kind = 'tool_call' and u.quantity > 0), 0)::bigint as tool_calls
      from usage_events u
      left join projects p on p.id = u.project_id
      where u.team_id = ${teamId} and u.created_at >= now() - interval '30 days'
      group by u.project_id, p.name
      order by total_llm_tokens desc`,
    sql`
      select u.id, u.project_id, p.name as project_name, u.kind, u.quantity, u.billable, u.meta, u.created_at
      from usage_events u
      left join projects p on p.id = u.project_id
      where u.team_id = ${teamId}
      order by u.created_at desc, u.id desc
      limit 50`,
  ]);

  return c.json({ team, quota, daily, by_project: byProject, recent });
});

adminRoutes.get("/users", async (c) => {
  return c.json(
    await sql`select id, sso_sub, nickname, avatar, is_platform_admin, created_at, last_login_at
              from users order by created_at desc limit 500`,
  );
});

adminRoutes.patch("/users/:id", async (c) => {
  const { isPlatformAdmin } = await body(c, z.object({ isPlatformAdmin: z.boolean() }));
  await sql`update users set is_platform_admin = ${isPlatformAdmin} where id = ${c.req.param("id")}`;
  await audit(null, c.get("user").id, "platform.user.admin", c.req.param("id"), { isPlatformAdmin });
  return c.json({ ok: true });
});

adminRoutes.get("/plans", async (c) => c.json(await sql`select * from plans order by sort, id`));

adminRoutes.put("/plans/:id", async (c) => {
  const id = c.req.param("id").trim();
  if (!/^[a-zA-Z0-9_-]{1,32}$/.test(id)) fail(400, "套餐 ID 仅支持 1-32 位字母、数字、下划线或连字符");
  const input = await body(
    c,
    z.object({
      name: z.string().min(1),
      priceFen: z.number().int().min(0),
      periodDays: z.number().int().min(1),
      monthlyTokens: z.number().int().min(0),
      maxProjects: z.number().int().min(1),
      features: z.array(z.string()).default([]),
      sort: z.number().int().default(0),
      enabled: z.boolean().default(true),
    }),
  );
  const [row] = await sql`
    insert into plans (id, name, price_fen, period_days, monthly_tokens, max_projects, features, sort, enabled)
    values (${id}, ${input.name}, ${input.priceFen}, ${input.periodDays}, ${input.monthlyTokens},
            ${input.maxProjects}, ${sql.json(input.features)}, ${input.sort}, ${input.enabled})
    on conflict (id) do update set name = excluded.name, price_fen = excluded.price_fen, period_days = excluded.period_days,
      monthly_tokens = excluded.monthly_tokens, max_projects = excluded.max_projects, features = excluded.features,
      sort = excluded.sort, enabled = excluded.enabled
    returning *`;
  await audit(null, c.get("user").id, "platform.plan.upsert", id, input);
  return c.json(row);
});

adminRoutes.delete("/plans/:id", async (c) => {
  const id = c.req.param("id");
  if (id === "free") fail(400, "免费版为系统默认套餐，不可删除");

  const [refs] = await sql`
    select
      (select count(*)::int from teams where plan = ${id}) as teams,
      (select count(*)::int from subscriptions where plan_id = ${id}) as subs,
      (select count(*)::int from orders where plan_id = ${id}) as orders`;
  if (refs.teams > 0 || refs.subs > 0 || refs.orders > 0) {
    fail(400, "该套餐已被团队或历史订单引用，请改为“停用”而不是删除");
  }

  const deleted = await sql`delete from plans where id = ${id} returning id`;
  if (!deleted.length) fail(404, "套餐不存在");
  await audit(null, c.get("user").id, "platform.plan.delete", id);
  return c.json({ ok: true });
});

adminRoutes.get("/settings/:key", async (c) => {
  const [row] = await sql`select value from platform_settings where key = ${c.req.param("key")}`;
  return c.json(row?.value ?? null);
});

adminRoutes.put("/settings/:key", async (c) => {
  const value = await c.req.json();
  await sql`insert into platform_settings (key, value) values (${c.req.param("key")}, ${sql.json(value)})
            on conflict (key) do update set value = excluded.value, updated_at = now()`;
  await audit(null, c.get("user").id, "platform.setting", c.req.param("key"));
  return c.json({ ok: true });
});

adminRoutes.get("/orders", async (c) => {
  return c.json(
    await sql`
      select o.id, o.out_order_no, o.sso_order_no, o.team_id, t.name as team_name,
             o.plan_id, p.name as plan_name, o.amount_fen, o.channel, o.status,
             o.paid_at, o.created_at
      from orders o
      left join teams t on t.id = o.team_id
      left join plans p on p.id = o.plan_id
      order by o.created_at desc
      limit 100`,
  );
});

adminRoutes.get("/audit-logs", async (c) => {
  return c.json(
    await sql`
      select a.id, a.team_id, t.name as team_name, a.actor_id,
             u.nickname as actor_name, u.sso_sub as actor_sub,
             a.action, a.target, a.detail, a.created_at
      from audit_logs a
      left join users u on u.id = a.actor_id
      left join teams t on t.id = a.team_id
      order by a.created_at desc
      limit 200`,
  );
});

adminRoutes.get("/inquiries", async (c) => {
  const status = c.req.query("status")?.trim() || null;
  const q = c.req.query("q")?.trim();
  const pat = q ? `%${q}%` : null;
  return c.json(
    await sql`
      select * from inquiries
      where (${status}::text is null or status = ${status})
        and (${pat}::text is null or ticket_no ilike ${pat} or name ilike ${pat} or company ilike ${pat} or contact ilike ${pat})
      order by created_at desc
      limit 200`,
  );
});

adminRoutes.patch("/inquiries/:id", async (c) => {
  const id = c.req.param("id");
  const input = await body(
    c,
    z.object({
      status: z.enum(["new", "contacted", "qualified", "closed"]).optional(),
      notes: z.string().trim().max(2000).optional(),
    }),
  );
  const [cur] = await sql`select * from inquiries where id = ${id}`;
  if (!cur) fail(404, "咨询线索不存在");
  const [row] = await sql`
    update inquiries
    set status = ${input.status ?? cur.status},
        notes = ${input.notes ?? cur.notes},
        updated_at = now()
    where id = ${id}
    returning *`;
  await audit(null, c.get("user").id, "platform.inquiry.update", cur.ticket_no, input);
  return c.json(row);
});

adminRoutes.get("/invoices", async (c) => {
  const status = c.req.query("status")?.trim() || null;
  return c.json(
    await sql`
      select r.*, t.name as team_name, o.out_order_no, p.name as plan_name
      from invoice_requests r
      left join teams t on t.id = r.team_id
      left join orders o on o.id = r.order_id
      left join plans p on p.id = o.plan_id
      where (${status}::text is null or r.status = ${status})
      order by r.created_at desc
      limit 200`,
  );
});

adminRoutes.patch("/invoices/:id", async (c) => {
  const id = c.req.param("id");
  const input = await body(
    c,
    z.object({
      status: z.enum(["pending", "issued", "rejected"]),
      remark: z.string().trim().max(500).default(""),
    }),
  );
  const [cur] = await sql`select * from invoice_requests where id = ${id}`;
  if (!cur) fail(404, "发票申请不存在");
  const [row] = await sql`
    update invoice_requests
    set status = ${input.status},
        remark = ${input.remark},
        updated_at = now()
    where id = ${id}
    returning *`;
  await audit(cur.team_id, c.get("user").id, "platform.invoice.update", id, input);
  return c.json(row);
});
