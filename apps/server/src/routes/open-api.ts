import { Hono } from "hono";
import { z } from "zod";
import { sql } from "../db.js";
import { sha256Hex, randomToken } from "../lib/crypto.js";
import { body, fail } from "../lib/http.js";
import { notifyProject } from "../lib/notify.js";

type OpenApiEnv = {
  Variables: {
    apiKey: { id: string; teamId: string; projectId: string };
  };
};

/** 供客户内部系统调用的项目级开放 API（Authorization: Bearer ldk_...） */
export const openApiRoutes = new Hono<OpenApiEnv>();

openApiRoutes.use("*", async (c, next) => {
  const auth = c.req.header("authorization") ?? "";
  const token = auth.replace(/^Bearer\s+/i, "").trim();
  if (!token || !token.startsWith("ldk_")) {
    fail(401, "缺少或无效的开放 API Key");
  }
  const hash = sha256Hex(token);
  const [row] = await sql`select id, team_id, project_id from project_api_keys where key_hash = ${hash}`;
  if (!row) fail(401, "开放 API Key 无效或已撤销");
  c.set("apiKey", { id: row.id, teamId: row.team_id, projectId: row.project_id });
  sql`update project_api_keys set last_used_at = now() where id = ${row.id}`.catch(() => {});
  await next();
});

const orderSnapshotSchema = z.object({
  orderNo: z.string().trim().min(1).max(100),
  title: z.string().trim().max(200).optional(),
  status: z.string().trim().min(1).max(60),
  statusColor: z.string().trim().max(32).optional(),
  amount: z.union([z.string().max(64), z.number()]).optional(),
  createdAt: z.string().trim().max(64).optional(),
  trackingNo: z.string().trim().max(120).optional(),
  detailUrl: z.string().trim().max(500).optional(),
  items: z
    .array(
      z.object({
        name: z.string().max(160),
        qty: z.number().optional(),
        price: z.union([z.string(), z.number()]).optional(),
      }),
    )
    .max(20)
    .optional(),
  fields: z.record(z.union([z.string(), z.number(), z.boolean(), z.null()])).optional(),
});

/** 同步或更新外部系统客户档案与订单快照 */
openApiRoutes.post("/contacts/sync", async (c) => {
  const { teamId } = c.get("apiKey");
  const input = await body(
    c,
    z.object({
      externalUserId: z.string().trim().min(1).max(128),
      name: z.string().trim().max(80).optional(),
      phone: z.string().trim().max(64).optional(),
      email: z.string().trim().max(120).optional(),
      company: z.string().trim().max(120).optional(),
      tier: z.string().trim().max(64).optional(),
      balance: z.union([z.string().max(64), z.number()]).optional(),
      points: z.union([z.string().max(64), z.number()]).optional(),
      registeredAt: z.string().trim().max(64).optional(),
      profileUrl: z.string().trim().max(500).optional(),
      tags: z.array(z.string().trim().max(32)).max(20).optional(),
      fields: z.record(z.union([z.string(), z.number(), z.boolean(), z.null()])).optional(),
      orders: z.array(orderSnapshotSchema).max(30).optional(),
      actions: z.array(z.object({ label: z.string().max(64), url: z.string().max(500) })).max(8).optional(),
      note: z.string().trim().max(1000).optional(),
    }),
  );

  const [existing] = await sql`
    select * from contacts where team_id = ${teamId} and external_id = ${input.externalUserId}`;
  const curAttrs = (existing?.attributes ?? {}) as Record<string, any>;
  const curBiz = (curAttrs.business ?? {}) as Record<string, any>;

  const nextBiz: Record<string, any> = { ...curBiz };
  if (input.name !== undefined) nextBiz.name = input.name;
  if (input.company !== undefined) nextBiz.company = input.company;
  if (input.tier !== undefined) nextBiz.tier = input.tier;
  if (input.balance !== undefined) nextBiz.balance = input.balance;
  if (input.points !== undefined) nextBiz.points = input.points;
  if (input.registeredAt !== undefined) nextBiz.registeredAt = input.registeredAt;
  if (input.profileUrl !== undefined) nextBiz.profileUrl = input.profileUrl;
  if (input.tags !== undefined) nextBiz.tags = input.tags;
  if (input.fields !== undefined) nextBiz.fields = { ...(curBiz.fields ?? {}), ...input.fields };
  if (input.orders !== undefined) nextBiz.orders = input.orders;
  if (input.actions !== undefined) nextBiz.actions = input.actions;

  const nextAttrs: Record<string, any> = {
    ...curAttrs,
    source: curAttrs.source || "开放 API 同步",
    business: nextBiz,
  };
  if (input.company !== undefined) nextAttrs.company = input.company;
  if (input.note !== undefined) nextAttrs.note = input.note;
  if (input.tags !== undefined) nextAttrs.tags = input.tags;

  const [row] = await sql`
    insert into contacts (team_id, external_id, name, phone, email, attributes)
    values (${teamId}, ${input.externalUserId}, ${input.name ?? null}, ${input.phone ?? null}, ${input.email ?? null}, ${sql.json(nextAttrs as any)})
    on conflict (team_id, external_id) do update
      set name = coalesce(excluded.name, contacts.name),
          phone = coalesce(excluded.phone, contacts.phone),
          email = coalesce(excluded.email, contacts.email),
          attributes = excluded.attributes
    returning id, external_id, name, phone, email, attributes, created_at`;

  return c.json({ ok: true, contact: row });
});

/** 查询本项目下的会话列表（支持按 externalUserId 筛选） */
openApiRoutes.get("/conversations", async (c) => {
  const { projectId } = c.get("apiKey");
  const externalUserId = c.req.query("externalUserId")?.trim() || null;
  const status = c.req.query("status")?.trim() || null;
  const limit = Math.min(100, Math.max(1, Number(c.req.query("limit") || 30) || 30));

  const rows = await sql`
    select v.id, v.status, v.title, v.visitor_id, v.source, v.tags, v.summary, v.last_message_at, v.created_at,
      ct.external_id as external_user_id, ct.name as contact_name, ct.phone as contact_phone, ct.email as contact_email,
      (select content from messages m where m.conversation_id = v.id and m.role in ('user','assistant','human_agent') order by m.id desc limit 1) as last_message
    from conversations v
    left join contacts ct on ct.id = v.contact_id
    where v.project_id = ${projectId}
      and (${externalUserId}::text is null or ct.external_id = ${externalUserId} or v.visitor_id = ${`u_${externalUserId}`})
      and (${status}::text is null or v.status = ${status})
    order by v.last_message_at desc
    limit ${limit}`;

  return c.json({ items: rows });
});

/** 查询单条会话及消息详情 */
openApiRoutes.get("/conversations/:id", async (c) => {
  const { projectId } = c.get("apiKey");
  const convId = c.req.param("id");
  const [conv] = await sql`
    select v.id, v.status, v.title, v.visitor_id, v.source, v.tags, v.summary, v.last_message_at, v.created_at,
      ct.external_id as external_user_id, ct.name as contact_name, ct.phone as contact_phone, ct.email as contact_email
    from conversations v
    left join contacts ct on ct.id = v.contact_id
    where v.id = ${convId} and v.project_id = ${projectId}`;
  if (!conv) fail(404, "会话不存在");
  const messages = await sql`
    select id, role, content, created_at from messages
    where conversation_id = ${conv.id} and role in ('user','assistant','human_agent','system')
    order by id`;
  return c.json({ ...conv, messages });
});

/** 查询工单列表 */
openApiRoutes.get("/tickets", async (c) => {
  const { projectId } = c.get("apiKey");
  const externalUserId = c.req.query("externalUserId")?.trim() || null;
  const status = c.req.query("status")?.trim() || null;
  const rows = await sql`
    select t.id, t.ticket_no, t.title, t.description, t.status, t.priority, t.tags, t.comments, t.created_at, t.updated_at,
      ct.external_id as external_user_id, ct.name as contact_name
    from tickets t
    left join contacts ct on ct.id = t.contact_id
    where t.project_id = ${projectId}
      and (${externalUserId}::text is null or ct.external_id = ${externalUserId})
      and (${status}::text is null or t.status = ${status})
    order by t.created_at desc
    limit 100`;
  return c.json({ items: rows });
});

/** 从外部系统为客户创建服务工单 */
openApiRoutes.post("/tickets", async (c) => {
  const { teamId, projectId } = c.get("apiKey");
  const input = await body(
    c,
    z.object({
      externalUserId: z.string().trim().max(128).optional(),
      name: z.string().trim().max(80).optional(),
      phone: z.string().trim().max(64).optional(),
      email: z.string().trim().max(120).optional(),
      title: z.string().trim().min(1).max(160),
      description: z.string().trim().max(4000).default(""),
      priority: z.enum(["low", "normal", "high", "urgent"]).default("normal"),
      tags: z.array(z.string().trim().max(24)).max(10).default([]),
    }),
  );

  let contactId: string | null = null;
  if (input.externalUserId) {
    const [ct] = await sql`
      insert into contacts (team_id, external_id, name, phone, email, attributes)
      values (${teamId}, ${input.externalUserId}, ${input.name ?? null}, ${input.phone ?? null}, ${input.email ?? null}, '{"source":"开放 API"}'::jsonb)
      on conflict (team_id, external_id) do update
        set name = coalesce(excluded.name, contacts.name),
            phone = coalesce(excluded.phone, contacts.phone),
            email = coalesce(excluded.email, contacts.email)
      returning id`;
    contactId = ct.id;
  }

  const ticketNo = `TK-${Date.now().toString(36).slice(-4).toUpperCase()}${randomToken(3).replace(/[^A-Za-z0-9]/g, "").slice(0, 3).toUpperCase()}`;
  const [ticket] = await sql`
    insert into tickets (team_id, project_id, ticket_no, contact_id, title, description, priority, source, tags)
    values (${teamId}, ${projectId}, ${ticketNo}, ${contactId}, ${input.title}, ${input.description}, ${input.priority}, 'open_api', ${input.tags})
    returning *`;

  notifyProject(projectId, "ticket", {
    title: `外部系统创建工单（${ticketNo}）`,
    lines: [`标题：${input.title}`, `优先级：${input.priority}`],
    data: { ticketId: ticket.id, ticketNo, priority: input.priority },
  });

  return c.json({ ok: true, ticket }, 201);
});
