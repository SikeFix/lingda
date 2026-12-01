import fs from "node:fs/promises";
import path from "node:path";
import { Hono } from "hono";
import { streamSSE } from "hono/streaming";
import { SignJWT, jwtVerify } from "jose";
import { z } from "zod";
import { sql } from "../db.js";
import { env } from "../env.js";
import { body, fail } from "../lib/http.js";
import { decrypt, hmacHex, randomToken, safeEqualHex } from "../lib/crypto.js";
import { acquireConvLock, rateLimit, releaseConvLock } from "../queue.js";
import { convChannel, publishConvEvent, publishProjectEvent, subscribeChannel } from "../lib/events.js";
import { checkBusinessHours } from "../lib/business-hours.js";
import { notifyProject } from "../lib/notify.js";
import { autoAssignOnlineAgent } from "../lib/presence.js";
import { runAgentTurn } from "../agent/runtime.js";
import { sanitizeLlmError } from "../agent/models.js";
import { consoleSupportChannel } from "../lib/instance.js";

const CHAT_MIME_EXT: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/jpg": "jpg",
  "image/webp": "webp",
  "image/gif": "gif",
};

function parseDeviceLabel(ua = ""): string {
  const os = /iPhone|iPad/i.test(ua)
    ? "iOS"
    : /Android/i.test(ua)
      ? "Android"
      : /Mac OS X/i.test(ua)
        ? "macOS"
        : /Windows/i.test(ua)
          ? "Windows"
          : /Linux/i.test(ua)
            ? "Linux"
            : "未知设备";
  const browser = /MicroMessenger/i.test(ua)
    ? "微信"
    : /Edg\//i.test(ua)
      ? "Edge"
      : /Chrome\//i.test(ua) && !/Edg/i.test(ua)
        ? "Chrome"
        : /Safari\//i.test(ua) && !/Chrome/i.test(ua)
          ? "Safari"
          : /Firefox\//i.test(ua)
            ? "Firefox"
            : "";
  return browser ? `${os} · ${browser}` : os;
}

/**
 * 访客侧公开接口（Widget / 聊天页）
 * 访客凭证：HS256 JWT，sub = conversationId，vid = visitorId
 */
export const publicRoutes = new Hono();

const secret = new TextEncoder().encode(env.SESSION_SECRET + ":visitor");

async function loadChannel(key: string) {
  const [ch] = await sql`
    select c.*, a.name as agent_name,
      coalesce(av.snapshot->>'welcome_message', a.welcome_message) as welcome_message,
      coalesce(av.snapshot->'appearance', a.appearance) as appearance,
      a.status as agent_status
    from channels c
    left join agents a on a.id = c.agent_id
    left join agent_versions av on av.id = a.published_version_id
    where c.public_key = ${key}`;
  if (!ch || !ch.enabled) fail(404, "渠道不存在或已停用");
  return ch;
}

function extractOrigin(raw?: string): string {
  if (!raw) return "";
  try {
    return new URL(raw).origin;
  } catch {
    return "";
  }
}

function getClientIp(c: any): string {
  const eo = c.req.header("eo-connecting-ip")?.trim();
  if (eo) return eo;
  const xff = c.req.header("x-forwarded-for")?.split(",")[0]?.trim();
  if (xff) return xff;
  return c.req.header("x-real-ip")?.trim() || "unknown";
}

function checkOrigin(ch: any, origin: string | undefined, referer: string | undefined) {
  const allowed: string[] = ch.allowed_origins ?? [];
  if (!allowed.length) return;
  const candidate = extractOrigin(origin) || extractOrigin(referer);
  if (!candidate) fail(403, "当前网站未被授权使用该客服");
  if (candidate === env.PUBLIC_URL || allowed.includes("*")) return;
  let host = "";
  try {
    host = new URL(candidate).hostname;
  } catch {
    fail(403, "当前网站未被授权使用该客服");
  }
  const ok = allowed.some((a) => a === candidate || (a.startsWith("*.") && host.endsWith(a.slice(1))));
  if (!ok) fail(403, "当前网站未被授权使用该客服");
}

async function visitorFromHeader(authHeader: string | undefined) {
  const token = authHeader?.replace(/^Bearer\s+/i, "");
  if (!token) fail(401, "缺少访客凭证");
  try {
    const { payload } = await jwtVerify(token, secret, { algorithms: ["HS256"] });
    return { conversationId: payload.sub as string, visitorId: payload.vid as string };
  } catch {
    fail(401, "访客凭证无效");
  }
}

const INQUIRY_TYPE_LABELS: Record<string, string> = {
  demo: "预约产品演示",
  private: "私有化部署评估",
  custom: "企业定制与对接",
  pricing: "套餐与对公开票",
  partner: "生态合作",
};

/** 官网预约演示 / 企业商务咨询线索提交 */
publicRoutes.post("/inquiries", async (c) => {
  const ip = getClientIp(c);
  if (!(await rateLimit(`inquiry:${ip}`, 10, 3600))) fail(429, "提交过于频繁，请稍后再试");

  const input = await body(
    c,
    z.object({
      name: z.string().trim().min(1, "请填写联系人姓名").max(60),
      company: z.string().trim().min(1, "请填写企业或团队名称").max(120),
      contact: z.string().trim().min(3, "请填写手机号、微信号或工作邮箱").max(120),
      type: z.enum(["demo", "private", "custom", "pricing", "partner"]).default("demo"),
      scale: z.string().trim().max(60).optional(),
      message: z.string().trim().max(1000).optional(),
    }),
  );

  // 线索归属：优先支持客服渠道所在项目，否则第一个启用的渠道
  let [owner] = consoleSupportChannel
    ? await sql`select team_id, project_id from channels where public_key = ${consoleSupportChannel} limit 1`
    : [];
  if (!owner) {
    [owner] = await sql`
      select team_id, project_id from channels where enabled order by created_at asc limit 1`;
  }
  if (!owner) {
    [owner] = await sql`
      select id as team_id, null::uuid as project_id from teams order by created_at asc limit 1`;
  }

  const extId = `inquiry_${randomToken(8)}`;
  const ticketNo = `LD-${extId.slice(-6).toUpperCase()}`;
  const isEmail = input.contact.includes("@");
  const teamId = owner?.team_id ?? null;
  const projectId = owner?.project_id ?? null;

  if (teamId) {
    await sql`
      insert into contacts (team_id, external_id, name, email, phone, attributes)
      values (
        ${teamId},
        ${extId},
        ${`${input.name}（${input.company}）`},
        ${isEmail ? input.contact : null},
        ${isEmail ? null : input.contact},
        ${sql.json({
          company: input.company,
          type: input.type,
          typeLabel: INQUIRY_TYPE_LABELS[input.type] ?? input.type,
          scale: input.scale ?? "",
          message: input.message ?? "",
          ticketNo,
          source: "官网商务咨询",
        } as any)}
      )
      on conflict (team_id, external_id) do nothing`;
  }

  await sql`
    insert into inquiries (ticket_no, name, company, contact, type, scale, message)
    values (${ticketNo}, ${input.name}, ${input.company}, ${input.contact}, ${input.type}, ${input.scale ?? ""}, ${input.message ?? ""})
    on conflict (ticket_no) do nothing`;

  await sql`
    insert into audit_logs (team_id, action, target, detail)
    values (
      ${teamId},
      'public.inquiry',
      ${ticketNo},
      ${sql.json({
        name: input.name,
        company: input.company,
        contact: input.contact,
        type: input.type,
        scale: input.scale ?? "",
        message: input.message ?? "",
      } as any)}
    )`;

  if (projectId) {
    const typeLabel = INQUIRY_TYPE_LABELS[input.type] ?? input.type;
    notifyProject(projectId, "handoff", {
      title: `官网收到新商务咨询（${ticketNo}）`,
      lines: [
        `联系人：${input.name}（${input.company}）`,
        `联系方式：${input.contact}`,
        `需求类型：${typeLabel}`,
        ...(input.scale ? [`团队规模：${input.scale}`] : []),
        ...(input.message ? [`备注：${input.message.slice(0, 200)}`] : []),
      ],
      data: { ticketNo, ...input },
    });
  }

  return c.json({ ok: true, ticketNo });
});

publicRoutes.get("/avatars/:file", async (c) => {
  const file = c.req.param("file");
  if (!/^[a-zA-Z0-9_-]{8,64}\.(png|jpg|jpeg|webp|gif)$/.test(file)) {
    fail(404, "头像不存在");
  }
  const full = path.join(env.DATA_DIR, "files", "avatars", file);
  try {
    const buf = await fs.readFile(full);
    const ext = file.split(".").pop()?.toLowerCase();
    const mime =
      ext === "png"
        ? "image/png"
        : ext === "webp"
          ? "image/webp"
          : ext === "gif"
            ? "image/gif"
            : "image/jpeg";
    c.header("Content-Type", mime);
    c.header("Cache-Control", "public, max-age=2592000, immutable");
    return c.body(buf);
  } catch {
    fail(404, "头像不存在");
  }
});

/** 访问会话中上传的图片文件 */
publicRoutes.get("/files/:file", async (c) => {
  const file = c.req.param("file");
  if (!/^[a-zA-Z0-9_-]{8,64}\.(png|jpg|jpeg|webp|gif)$/.test(file)) {
    fail(404, "文件不存在");
  }
  const full = path.join(env.DATA_DIR, "files", "chat", file);
  try {
    const buf = await fs.readFile(full);
    const ext = file.split(".").pop()?.toLowerCase();
    const mime =
      ext === "png"
        ? "image/png"
        : ext === "webp"
          ? "image/webp"
          : ext === "gif"
            ? "image/gif"
            : "image/jpeg";
    c.header("Content-Type", mime);
    c.header("Cache-Control", "public, max-age=2592000, immutable");
    return c.body(buf);
  } catch {
    fail(404, "文件不存在");
  }
});

/** 访客上传聊天截图/图片（最大 5MB，PNG/JPG/WebP/GIF） */
publicRoutes.post("/uploads", async (c) => {
  const v = await visitorFromHeader(c.req.header("authorization"));
  const ip = getClientIp(c);
  if (!(await rateLimit(`upload:${v.conversationId}`, 6, 600))) fail(429, "上传过于频繁，请稍后再试");
  if (!(await rateLimit(`upload:ip1h:${ip}`, 10, 3600)) || !(await rateLimit(`upload:ip1d:${ip}`, 25, 86400))) {
    fail(429, "今日图片上传次数已达上限，请直接文字描述问题或稍后再试");
  }
  const parsed = await c.req.parseBody();
  const file = parsed["file"];
  if (!(file instanceof File)) fail(400, "请选择要上传的图片");
  if (file.size <= 0 || file.size > 5 * 1024 * 1024) fail(400, "图片大小需在 5MB 以内");

  const ext = CHAT_MIME_EXT[file.type.toLowerCase()];
  if (!ext) fail(400, "仅支持 PNG、JPG、WebP 或 GIF 格式图片");

  const dir = path.join(env.DATA_DIR, "files", "chat");
  await fs.mkdir(dir, { recursive: true });
  const filename = `${randomToken(12).replace(/[^a-zA-Z0-9_-]/g, "")}.${ext}`;
  await fs.writeFile(path.join(dir, filename), Buffer.from(await file.arrayBuffer()));
  return c.json({ url: `/api/public/files/${filename}`, name: file.name, size: file.size }, 201);
});

publicRoutes.get("/plans", async (c) => {
  return c.json(
    await sql`select id, name, price_fen, period_days, monthly_tokens, max_projects, features
              from plans where enabled order by sort`,
  );
});

publicRoutes.get("/channels/:key", async (c) => {
  const ch = await loadChannel(c.req.param("key"));
  return c.json({
    name: ch.agent_name ?? ch.name,
    welcome: ch.welcome_message ?? "你好，有什么可以帮你？",
    appearance: ch.appearance ?? {},
    proactive: ch.config?.proactive ?? null,
    available: Boolean(ch.agent_id),
  });
});

/** 创建或恢复会话 */
publicRoutes.post("/channels/:key/sessions", async (c) => {
  const ch = await loadChannel(c.req.param("key"));
  checkOrigin(ch, c.req.header("origin"), c.req.header("referer"));
  if (!ch.agent_id) fail(400, "该渠道还没有绑定 AI 客服");
  const ip = getClientIp(c);
  if (!(await rateLimit(`sess:resume:${ip}`, 240, 3600))) fail(429, "访问过于频繁，请稍后再试");

  const input = await body(
    c,
    z.object({
      token: z.string().optional(),
      context: z
        .object({
          pageUrl: z.string().max(1000).optional(),
          pageTitle: z.string().max(200).optional(),
          referrer: z.string().max(1000).optional(),
          language: z.string().trim().max(32).optional(),
          timezone: z.string().trim().max(64).optional(),
          screen: z.string().trim().max(32).optional(),
        })
        .optional(),
      user: z
        .object({
          id: z.string().max(128),
          name: z.string().max(64).optional(),
          email: z.string().max(128).optional(),
          phone: z.string().max(64).optional(),
          attributes: z.record(z.union([z.string().max(256), z.number(), z.boolean()])).optional(),
          hash: z.string(),
        })
        .optional(),
    }),
  );

  const clientGeo = [
    c.req.header("cf-ipcountry") || c.req.header("x-vercel-ip-country") || c.req.header("x-geo-country") || "",
    c.req.header("cf-ipcity") || c.req.header("x-ip-city") || "",
  ]
    .filter((s) => s && s !== "XX")
    .join(" · ");
  const headerLang = (c.req.header("accept-language") ?? "").split(",")[0]?.trim() || "";
  const resolvedLang = input.context?.language || headerLang;
  const latestCtx = {
    ...(input.context?.pageUrl ? { pageUrl: input.context.pageUrl } : {}),
    ...(input.context?.pageTitle ? { pageTitle: input.context.pageTitle } : {}),
    ...(input.context?.referrer ? { referrer: input.context.referrer } : {}),
    ...(resolvedLang ? { language: resolvedLang } : {}),
    ...(input.context?.timezone ? { timezone: input.context.timezone } : {}),
    ...(input.context?.screen ? { screen: input.context.screen } : {}),
    device: parseDeviceLabel(c.req.header("user-agent") ?? ""),
    ip,
    ...(clientGeo ? { geo: clientGeo } : {}),
  };

  // 已有会话凭证则恢复（若同时传入已验签 user，动态绑定客户档案）
  if (input.token) {
    try {
      const v = await visitorFromHeader(`Bearer ${input.token}`);
      const [conv] = await sql`
        select id, status, meta, contact_id, archived_at
        from conversations
        where id = ${v.conversationId} and channel_id = ${ch.id}`;
      if (conv && conv.status !== "closed" && !conv.archived_at) {
        const mergedCtx = { ...(conv.meta?.context ?? {}), ...latestCtx };
        await sql`
          update conversations
          set meta = coalesce(meta, '{}'::jsonb) || jsonb_build_object('context', ${sql.json(mergedCtx as any)})
          where id = ${conv.id}`;
        if (input.user && !conv.contact_id) {
          const expected = hmacHex(decrypt(ch.identity_secret_enc), input.user.id);
          if (safeEqualHex(expected, input.user.hash)) {
            const extraAttrs = input.user.attributes ? { ...input.user.attributes, source: "身份验签传入" } : { source: "控制台账号验签" };
            const [contact] = await sql`
              insert into contacts (team_id, external_id, name, email, phone, attributes)
              values (${ch.team_id}, ${input.user.id}, ${input.user.name ?? null}, ${input.user.email ?? null}, ${input.user.phone ?? null}, ${sql.json(extraAttrs as any)})
              on conflict (team_id, external_id) do update
                set name = coalesce(excluded.name, contacts.name),
                    email = coalesce(excluded.email, contacts.email),
                    phone = coalesce(excluded.phone, contacts.phone),
                    attributes = coalesce(contacts.attributes, '{}'::jsonb) || excluded.attributes
              returning id`;
            await sql`
              update conversations
              set contact_id = ${contact.id},
                  visitor_id = ${`u_${input.user.id}`},
                  title = coalesce(title, ${input.user.name ?? null})
              where id = ${conv.id}`;
          }
        }
        const messages = await sql`
          select id, role, content, meta->>'nickname' as nickname, meta->>'avatar' as avatar,
            meta->'feedback' as feedback, coalesce((meta->>'csatInvite')::boolean, false) as csat_invite, created_at
          from messages
          where conversation_id = ${conv.id} and role in ('user','assistant','human_agent','system')
          order by id`;
        return c.json({
          token: input.token,
          conversationId: conv.id,
          status: conv.status,
          csat: conv.meta?.csat ?? null,
          csatInvited: Boolean(conv.meta?.csatInvitedAt),
          messages,
        });
      }
    } catch {
      /* 失效则新建 */
    }
  }

  if (!(await rateLimit(`sess:new:${ip}`, 40, 3600))) fail(429, "新建会话过于频繁，请稍后再试");

  // 已登录用户：校验 HMAC(identity_secret, user.id)
  let contactId: string | null = null;
  let visitorId = `v_${randomToken(10)}`;
  if (input.user) {
    const expected = hmacHex(decrypt(ch.identity_secret_enc), input.user.id);
    if (!safeEqualHex(expected, input.user.hash)) fail(401, "用户身份签名无效");
    const extraAttrs = input.user.attributes ? { ...input.user.attributes, source: "身份验签传入" } : {};
    const [contact] = await sql`
      insert into contacts (team_id, external_id, name, email, phone, attributes)
      values (${ch.team_id}, ${input.user.id}, ${input.user.name ?? null}, ${input.user.email ?? null}, ${input.user.phone ?? null}, ${sql.json(extraAttrs as any)})
      on conflict (team_id, external_id) do update
        set name = coalesce(excluded.name, contacts.name),
            email = coalesce(excluded.email, contacts.email),
            phone = coalesce(excluded.phone, contacts.phone),
            attributes = coalesce(contacts.attributes, '{}'::jsonb) || excluded.attributes
      returning id`;
    contactId = contact.id;
    visitorId = `u_${input.user.id}`;
  }

  const sessMeta = {
    context: {
      pageUrl: input.context?.pageUrl ?? "",
      pageTitle: input.context?.pageTitle ?? "",
      referrer: input.context?.referrer ?? "",
      language: resolvedLang,
      timezone: input.context?.timezone ?? "",
      screen: input.context?.screen ?? "",
      device: parseDeviceLabel(c.req.header("user-agent") ?? ""),
      ip,
      geo: clientGeo,
    },
  };

  const [conv] = await sql`
    insert into conversations (team_id, project_id, channel_id, agent_id, contact_id, visitor_id, source, title, meta)
    values (${ch.team_id}, ${ch.project_id}, ${ch.id}, ${ch.agent_id}, ${contactId}, ${visitorId}, ${ch.kind},
            ${input.user?.name ?? null}, ${sql.json(sessMeta as any)})
    returning id, status`;
  const token = await new SignJWT({ vid: visitorId })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(conv.id)
    .setIssuedAt()
    .setExpirationTime("30d")
    .sign(secret);
  return c.json({ token, conversationId: conv.id, status: conv.status, csat: null, csatInvited: false, messages: [] });
});

/** 拉取新消息（坐席回复等），after = 最后一条消息 id */
publicRoutes.get("/messages", async (c) => {
  const v = await visitorFromHeader(c.req.header("authorization"));
  const after = Number(c.req.query("after") ?? 0) || 0;
  const [conv] = await sql`select status, meta from conversations where id = ${v.conversationId}`;
  if (!conv) fail(404, "会话不存在");
  const messages = await sql`
    select id, role, content, meta->>'nickname' as nickname, meta->>'avatar' as avatar,
      coalesce((meta->>'csatInvite')::boolean, false) as csat_invite, created_at
    from messages
    where conversation_id = ${v.conversationId} and id > ${after}
      and role in ('assistant','human_agent','system')
    order by id limit 100`;
  return c.json({ status: conv.status, csat: conv.meta?.csat ?? null, messages });
});

/** 访客满意度反馈（点赞/点踩 + 原因） */
publicRoutes.post("/messages/:id/feedback", async (c) => {
  const v = await visitorFromHeader(c.req.header("authorization"));
  const msgId = Number(c.req.param("id"));
  if (!Number.isInteger(msgId) || msgId <= 0) fail(400, "无效的消息 ID");
  const input = await body(
    c,
    z.object({
      rating: z.enum(["up", "down"]),
      reason: z.string().trim().max(200).optional(),
    }),
  );

  const [msg] = await sql`
    select m.id, m.conversation_id, m.role, m.content, c.project_id
    from messages m
    join conversations c on c.id = m.conversation_id
    where m.id = ${msgId}`;
  if (!msg || msg.conversation_id !== v.conversationId || msg.role !== "assistant") {
    fail(404, "消息不存在");
  }

  const fb = { rating: input.rating, reason: input.reason ?? "", at: new Date().toISOString() };
  await sql`
    update messages
    set meta = coalesce(meta, '{}'::jsonb) || jsonb_build_object('feedback', ${sql.json(fb as any)})
    where id = ${msgId}`;

  if (input.rating === "down") {
    notifyProject(msg.project_id, "negative_feedback", {
      title: "收到访客差评反馈",
      lines: [
        `原因：${input.reason || "未填写"}`,
        `AI 回复摘要：${String(msg.content).slice(0, 120)}`,
      ],
      data: { conversationId: msg.conversation_id, messageId: msg.id, reason: input.reason ?? "" },
    });
  }
  return c.json({ ok: true, feedback: fb });
});

/** 访客主动点击转人工 */
publicRoutes.post("/handoff", async (c) => {
  const v = await visitorFromHeader(c.req.header("authorization"));
  const [conv] = await sql`
    select v.id, v.team_id, v.project_id, v.status, v.visitor_id, p.settings
    from conversations v
    join projects p on p.id = v.project_id
    where v.id = ${v.conversationId}`;
  if (!conv) fail(404, "会话不存在");
  if (conv.status === "closed") fail(400, "会话已结束，请开启新对话");

  const bh = checkBusinessHours(conv.settings);
  if (conv.status === "pending_human" || conv.status === "human") {
    return c.json({
      ok: true,
      status: conv.status,
      online: bh.online,
      message: bh.online ? "已为您转接人工坐席，请稍候" : bh.offlineMessage,
    });
  }

  const assigned = await autoAssignOnlineAgent(conv.team_id);
  const handoffAt = new Date().toISOString();
  await sql`
    update conversations
    set status = 'pending_human',
        assignee_id = coalesce(assignee_id, ${assigned?.userId ?? null}),
        meta = coalesce(meta, '{}'::jsonb) || jsonb_build_object('handoffAt', ${handoffAt}::text),
        last_message_at = now()
    where id = ${conv.id}`;
  const assignNote = assigned ? `（已智能分配给坐席 ${assigned.nickname}）` : "";
  const sysText = bh.online
    ? `访客主动请求转接人工客服${assignNote}`
    : `访客主动请求转接人工客服（非工作时间：${bh.offlineMessage}）`;
  const [sysMsg] = await sql`
    insert into messages (conversation_id, team_id, role, content, meta)
    values (${conv.id}, ${conv.team_id}, 'system', ${sysText}, ${sql.json({ handoff: { reason: "访客主动转人工", online: bh.online, assignedTo: assigned?.nickname ?? null } })})
    returning id, role, content, created_at`;

  await publishProjectEvent(conv.project_id, { type: "handoff", conversationId: conv.id, status: "pending_human" });
  await publishConvEvent(conv.id, { type: "status", status: "pending_human" });
  await publishConvEvent(conv.id, { type: "message", message: sysMsg as any });
  notifyProject(conv.project_id, "handoff", {
    title: "访客主动请求转接人工",
    lines: [
      `访客：${conv.visitor_id}`,
      assigned ? `已分配坐席：${assigned.nickname}` : bh.online ? "当前处于人工服务时段" : "提示：当前处于非工作时间，已展示离线提示",
    ],
    data: { conversationId: conv.id, online: bh.online, assignedTo: assigned?.nickname ?? null },
  });

  return c.json({
    ok: true,
    status: "pending_human",
    online: bh.online,
    assignedTo: assigned?.nickname ?? null,
    message: bh.online ? `已为您转接人工客服${assignNote}，请稍候` : bh.offlineMessage,
  });
});

/** 访客提交整体服务满意度评价（CSAT 1~5 星） */
publicRoutes.post("/csat", async (c) => {
  const v = await visitorFromHeader(c.req.header("authorization"));
  const input = await body(
    c,
    z.object({
      score: z.number().int().min(1).max(5),
      comment: z.string().trim().max(300).optional(),
      tags: z.array(z.string().trim().max(24)).max(5).optional(),
    }),
  );
  const [conv] = await sql`select id, team_id, project_id from conversations where id = ${v.conversationId}`;
  if (!conv) fail(404, "会话不存在");

  const csat = {
    score: input.score,
    comment: input.comment ?? "",
    tags: input.tags ?? [],
    at: new Date().toISOString(),
  };
  await sql`
    update conversations
    set meta = coalesce(meta, '{}'::jsonb) || jsonb_build_object('csat', ${sql.json(csat as any)})
    where id = ${conv.id}`;
  const stars = `${"★".repeat(input.score)}${"☆".repeat(5 - input.score)}`;
  const tagText = input.tags?.length ? ` [${input.tags.join("、")}]` : "";
  const commentText = input.comment ? ` - ${input.comment}` : "";
  const [sysMsg] = await sql`
    insert into messages (conversation_id, team_id, role, content, meta)
    values (${conv.id}, ${conv.team_id}, 'system', ${`访客已完成满意度评价：${stars}（${input.score}分）${tagText}${commentText}`}, ${sql.json({ csat })})
    returning id, role, content, created_at`;
  await publishProjectEvent(conv.project_id, { type: "message", conversationId: conv.id });
  await publishConvEvent(conv.id, { type: "message", message: sysMsg as any });
  return c.json({ ok: true, csat });
});

/** 访客实时事件流（坐席回复、状态变更） */
publicRoutes.get("/stream", async (c) => {
  const token = c.req.query("token");
  const v = await visitorFromHeader(token ? `Bearer ${token}` : undefined);
  c.header("X-Accel-Buffering", "no");
  c.header("Cache-Control", "no-cache, no-transform");
  return streamSSE(c, async (stream) => {
    await stream.writeln(": connected\n").catch(() => {});
    const unsub = await subscribeChannel(convChannel(v.conversationId), (ev) => {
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

/** 发送消息；AI 接待时以 SSE 流式返回 */
publicRoutes.post("/messages", async (c) => {
  const v = await visitorFromHeader(c.req.header("authorization"));
  const { text, language } = await body(
    c,
    z.object({
      text: z.string().trim().min(1).max(1000, "单条消息请控制在 1000 字以内"),
      language: z.string().trim().max(32).optional(),
    }),
  );
  if (!(await rateLimit(`msg:${v.conversationId}`, 12, 60))) fail(429, "发送太快了，请稍后再试");

  const [conv] = await sql`select * from conversations where id = ${v.conversationId}`;
  if (!conv) fail(404, "会话不存在");
  if (conv.status === "closed") fail(400, "会话已结束，请刷新开始新会话");

  if (language && language !== conv.meta?.context?.language) {
    const updatedCtx = { ...(conv.meta?.context ?? {}), language };
    await sql`
      update conversations
      set meta = coalesce(meta, '{}'::jsonb) || jsonb_build_object('context', ${sql.json(updatedCtx as any)})
      where id = ${conv.id}`;
  }

  const ip = getClientIp(c);
  const isAiTurn = (conv.status === "ai" || conv.status === "pending_human") && Boolean(conv.agent_id);
  if (isAiTurn) {
    const [{ cnt }] = await sql`
      select count(*)::int as cnt from messages where conversation_id = ${conv.id} and role = 'assistant'`;
    if (cnt >= 50) {
      fail(429, "当前会话 AI 回复轮次已达上限，如需继续处理请点击右上角「转人工」或稍后开启新会话");
    }
    const quotaOk = conv.contact_id
      ? (await rateLimit(`ai:u:${conv.contact_id}:1h`, 40, 3600)) &&
        (await rateLimit(`ai:u:${conv.contact_id}:1d`, 120, 86400)) &&
        (await rateLimit(`ai:nat:${ip}:1h`, 180, 3600)) &&
        (await rateLimit(`ai:nat:${ip}:1d`, 500, 86400))
      : (await rateLimit(`ai:anon:${ip}:1h`, 25, 3600)) && (await rateLimit(`ai:anon:${ip}:1d`, 80, 86400));
    if (!quotaOk) {
      fail(429, "您当前的 AI 咨询次数已达阶段上限，请稍后再试，或点击右上角「转人工」联系客服");
    }
    if (!(await acquireConvLock(conv.id, 65))) {
      fail(429, "上一条消息正在回复中，请稍候片刻再发送");
    }
  }

  try {
    const [userMsg] = await sql`
      insert into messages (conversation_id, team_id, role, content) values (${conv.id}, ${conv.team_id}, 'user', ${text})
      returning id`;
    const cleanTitle = /^!\[[^\]]*\]\([^)]+\)$/.test(text)
      ? "[图片消息]"
      : text.replace(/!\[[^\]]*\]\([^)]+\)/g, "[图片]").slice(0, 40) || "新会话";
    await sql`update conversations set last_message_at = now(), title = coalesce(title, ${cleanTitle}) where id = ${conv.id}`;
    await publishProjectEvent(conv.project_id, { type: "message", conversationId: conv.id });

    // 人工已实际接入时暂停 AI；排队等待人工（pending_human）期间仍由 AI 持续陪伴解答
    if (!isAiTurn) {
      return streamSSE(c, async (stream) => {
        await stream.writeSSE({ event: "queued", data: JSON.stringify({ type: "queued", messageId: userMsg.id, status: conv.status }) });
        await stream.writeSSE({ event: "done", data: JSON.stringify({ type: "done" }) });
      });
    }

    return streamSSE(c, async (stream) => {
      try {
        const result = await runAgentTurn({
          agentId: conv.agent_id,
          conversationId: conv.id,
          text,
          emit: (e) => stream.writeSSE({ event: e.type, data: JSON.stringify(e) }),
          signal: c.req.raw.signal,
        });
        const [msg] = await sql`
          insert into messages (conversation_id, team_id, role, content, tokens_in, tokens_out)
          values (${conv.id}, ${conv.team_id}, 'assistant', ${result.reply}, ${result.usage.input}, ${result.usage.output})
          returning id`;
        await sql`update conversations set pi_messages = ${sql.json(result.messages.slice(-60))}, last_message_at = now()
                  where id = ${conv.id}`;
        await publishProjectEvent(conv.project_id, { type: "message", conversationId: conv.id });
        await stream.writeSSE({ event: "done", data: JSON.stringify({ type: "done", messageId: msg.id }) });
      } catch (e: any) {
        console.error("[chat] turn failed", e);
        await stream.writeSSE({
          event: "error",
          data: JSON.stringify({ type: "error", message: sanitizeLlmError(e, "visitor") }),
        });
      } finally {
        await releaseConvLock(conv.id).catch(() => {});
      }
    });
  } catch (err) {
    if (isAiTurn) await releaseConvLock(conv.id).catch(() => {});
    throw err;
  }
});
