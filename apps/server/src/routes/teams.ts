import { Hono } from "hono";
import { z } from "zod";
import { projectInput, teamInput, ROLES } from "@lingda/shared";
import { sql } from "../db.js";
import { body, fail, assertPublicUrl } from "../lib/http.js";
import { projectScopeSql, requireTeam } from "../lib/auth.js";
import { encrypt, randomToken } from "../lib/crypto.js";
import { audit } from "../lib/audit.js";
import { getTeamQuota } from "../billing/quota.js";
import { enqueueIngest } from "../queue.js";
import type { AppEnv } from "../types.js";

export const teamRoutes = new Hono<AppEnv>();

/* ---------- 团队 ---------- */

teamRoutes.post("/", async (c) => {
  const input = await body(c, teamInput);
  const user = c.get("user");
  const team = await sql.begin(async (tx) => {
    const [t] = await tx`insert into teams (name, created_by) values (${input.name}, ${user.id}) returning *`;
    await tx`insert into members (team_id, user_id, role) values (${t.id}, ${user.id}, 'owner')`;
    await tx`insert into subscriptions (team_id, plan_id) values (${t.id}, 'free')`;
    return t;
  });
  await audit(team.id, user.id, "team.create", team.id);
  return c.json(team, 201);
});

teamRoutes.get("/:teamId", requireTeam(), async (c) => {
  const teamId = c.req.param("teamId");
  const [team] = await sql`select * from teams where id = ${teamId}`;
  return c.json({ ...team, role: c.get("team").role });
});

teamRoutes.patch("/:teamId", requireTeam("team.manage"), async (c) => {
  const input = await body(c, teamInput);
  const [team] = await sql`update teams set name = ${input.name} where id = ${c.req.param("teamId")} returning *`;
  return c.json(team);
});

teamRoutes.delete("/:teamId", requireTeam("team.manage"), async (c) => {
  await sql`delete from teams where id = ${c.req.param("teamId")}`;
  return c.json({ ok: true });
});

/* ---------- 成员 ---------- */

teamRoutes.get("/:teamId/members", requireTeam(), async (c) => {
  const rows = await sql`
    select u.id, u.nickname, u.avatar, u.title,
      m.role, m.display_name, m.display_avatar, m.display_title, m.created_at,
      coalesce(nullif(m.display_name,''), nullif(u.nickname,''), '客服坐席') as effective_name,
      coalesce(nullif(m.display_avatar,''), u.avatar) as effective_avatar,
      coalesce(nullif(m.display_title,''), u.title, '') as effective_title,
      coalesce((select array_agg(mp.project_id) from member_projects mp
                where mp.team_id = m.team_id and mp.user_id = m.user_id), '{}') as project_ids
    from members m join users u on u.id = m.user_id
    where m.team_id = ${c.req.param("teamId")}
    order by m.created_at`;
  return c.json(rows);
});

teamRoutes.patch("/:teamId/members/:userId/profile", requireTeam("member.manage"), async (c) => {
  const teamId = c.req.param("teamId");
  const userId = c.req.param("userId");
  const input = await body(
    c,
    z.object({
      displayName: z.string().trim().max(40).default(""),
      displayTitle: z.string().trim().max(40).default(""),
      displayAvatar: z.string().trim().max(4000).nullable().optional(),
    }),
  );
  const [m] = await sql`select user_id from members where team_id = ${teamId} and user_id = ${userId}`;
  if (!m) fail(404, "成员不存在");
  const avatarVal = input.displayAvatar === undefined ? undefined : input.displayAvatar || null;
  const [updated] = await sql`
    update members
    set display_name = ${input.displayName},
        display_title = ${input.displayTitle},
        display_avatar = ${avatarVal !== undefined ? avatarVal : sql`display_avatar`}
    where team_id = ${teamId} and user_id = ${userId}
    returning team_id, user_id, role, display_name, display_avatar, display_title`;
  await audit(teamId, c.get("user").id, "member.profile", userId, { displayName: input.displayName, displayTitle: input.displayTitle });
  return c.json(updated);
});

teamRoutes.patch("/:teamId/members/:userId", requireTeam("member.manage"), async (c) => {
  const { role } = await body(c, z.object({ role: z.enum(ROLES) }));
  const teamId = c.req.param("teamId");
  const userId = c.req.param("userId");
  const me = c.get("team");
  if (role === "owner" && me.role !== "owner") fail(403, "只有所有者可以转让所有权");
  const [target] = await sql`select role from members where team_id = ${teamId} and user_id = ${userId}`;
  if (!target) fail(404, "成员不存在");
  if (target.role === "owner") {
    const [{ count }] = await sql`select count(*)::int as count from members where team_id = ${teamId} and role = 'owner'`;
    if (count <= 1 && role !== "owner") fail(400, "团队至少需要一位所有者");
  }
  await sql`update members set role = ${role} where team_id = ${teamId} and user_id = ${userId}`;
  await audit(teamId, c.get("user").id, "member.role", userId, { role });
  return c.json({ ok: true });
});

/** 设置成员可访问的项目；空数组 = 全部项目（所有者与管理员始终不受限） */
teamRoutes.put("/:teamId/members/:userId/projects", requireTeam("member.manage"), async (c) => {
  const teamId = c.req.param("teamId");
  const userId = c.req.param("userId");
  const { projectIds } = await body(c, z.object({ projectIds: z.array(z.string().uuid()).max(200) }));
  const [m] = await sql`select role from members where team_id = ${teamId} and user_id = ${userId}`;
  if (!m) fail(404, "成员不存在");
  const valid = projectIds.length
    ? (await sql`select id from projects where team_id = ${teamId} and id = any(${projectIds}::uuid[])`).map((r) => r.id as string)
    : [];
  await sql.begin(async (tx) => {
    await tx`delete from member_projects where team_id = ${teamId} and user_id = ${userId}`;
    if (valid.length) {
      await tx`insert into member_projects ${tx(valid.map((pid) => ({ team_id: teamId, user_id: userId, project_id: pid })))}`;
    }
  });
  await audit(teamId, c.get("user").id, "member.projects", userId, { projectIds: valid });
  return c.json({ ok: true, projectIds: valid });
});

teamRoutes.delete("/:teamId/members/:userId", requireTeam("member.manage"), async (c) => {
  const teamId = c.req.param("teamId");
  const userId = c.req.param("userId");
  const [target] = await sql`select role from members where team_id = ${teamId} and user_id = ${userId}`;
  if (!target) fail(404, "成员不存在");
  if (target.role === "owner") fail(400, "不能移除所有者");
  await sql`delete from members where team_id = ${teamId} and user_id = ${userId}`;
  await audit(teamId, c.get("user").id, "member.remove", userId);
  return c.json({ ok: true });
});

/* ---------- 邀请链接 ---------- */

teamRoutes.get("/:teamId/invitations", requireTeam("member.manage"), async (c) => {
  const rows = await sql`
    select id, code, role, max_uses, used_count, expires_at, created_at
    from invitations where team_id = ${c.req.param("teamId")} and expires_at > now()
    order by created_at desc`;
  return c.json(rows);
});

teamRoutes.post("/:teamId/invitations", requireTeam("member.manage"), async (c) => {
  const input = await body(
    c,
    z.object({
      role: z.enum(["admin", "developer", "agent", "viewer"]),
      maxUses: z.number().int().min(1).max(100).default(1),
      days: z.number().int().min(1).max(30).default(7),
    }),
  );
  const [inv] = await sql`
    insert into invitations (team_id, code, role, created_by, max_uses, expires_at)
    values (${c.req.param("teamId")}, ${randomToken(12)}, ${input.role}, ${c.get("user").id}, ${input.maxUses},
            now() + make_interval(days => ${input.days}))
    returning *`;
  return c.json(inv, 201);
});

teamRoutes.delete("/:teamId/invitations/:id", requireTeam("member.manage"), async (c) => {
  await sql`delete from invitations where id = ${c.req.param("id")} and team_id = ${c.req.param("teamId")}`;
  return c.json({ ok: true });
});

/* ---------- 项目 ---------- */

teamRoutes.get("/:teamId/projects", requireTeam(), async (c) => {
  const rows = await sql`
    select p.*,
      (select count(*)::int from agents a where a.project_id = p.id) as agent_count,
      (select count(*)::int from conversations v where v.project_id = p.id) as conversation_count
    from projects p where p.team_id = ${c.req.param("teamId")} ${projectScopeSql(c, "p.id")}
    order by p.created_at`;
  return c.json(rows);
});

teamRoutes.post("/:teamId/projects", requireTeam("project.manage"), async (c) => {
  const input = await body(c, projectInput);
  const teamId = c.req.param("teamId");
  const quota = await getTeamQuota(teamId);
  const [{ count }] = await sql`select count(*)::int as count from projects where team_id = ${teamId}`;
  if (count >= quota.maxProjects) fail(403, `当前套餐最多 ${quota.maxProjects} 个项目，请升级套餐`);
  const [p] = await sql`
    insert into projects (team_id, name, description) values (${teamId}, ${input.name}, ${input.description})
    returning *`;
  await audit(teamId, c.get("user").id, "project.create", p.id);
  return c.json(p, 201);
});

const QUICKSTART_TEMPLATES: Record<
  "general" | "ecommerce" | "saas" | "education",
  {
    defaultName: string;
    description: string;
    agentName: string;
    color: string;
    welcome: string;
    welcomeEn: string;
    prompt: string;
    quickReplies: string[];
    quickRepliesEn: string[];
    faqTitle: string;
    faqContent: string;
  }
> = {
  general: {
    defaultName: "官网智能客服",
    description: "7×24 在线官网咨询、产品介绍与线索留资服务",
    agentName: "官网在线顾问",
    color: "#2563EB",
    welcome: "你好！欢迎咨询，我可以为您解答产品功能、服务方案与合作事宜，请问有什么可以帮您？",
    welcomeEn: "Hello! I'm your AI advisor. Ask me anything about features, plans, or onboarding.",
    prompt:
      "## 身份与职责\n你是公司的官方在线客服顾问，语气专业、友好、简洁。\n\n## 工作流程\n- 优先调用知识库检索回答产品信息与常见问题，不确定时不编造。\n- 如访客需要深度沟通或商务报价，礼貌引导留下联系方式或转接人工。",
    quickReplies: ["你们提供哪些核心服务？", "如何预约演示或试用？", "我想联系人工客服"],
    quickRepliesEn: ["What features do you offer?", "How do I book a demo?", "Talk to a human agent"],
    faqTitle: "常见产品与服务说明",
    faqContent:
      "Q: 服务工作时间与接入流程是怎样的？\nA: AI 客服全天候 7×24 小时在线即时响应，如需人工协助可通过转人工或在工作时段联系顾问团队。",
  },
  ecommerce: {
    defaultName: "电商售后客服",
    description: "订单物流查询、退换货指引与电子发票开具",
    agentName: "售后专员",
    color: "#7C3AED",
    welcome: "您好！我是售后客服专员，订单发货进度、退换货或发票申请都可以直接问我哦~",
    welcomeEn: "Hi! Ask me about order tracking, returns & exchanges, or digital invoicing.",
    prompt:
      "## 身份与职责\n你是电商售后专员，耐心共情、回复清晰。\n\n## 工作流程\n- 优先检索售后规则知识库解答物流、退换货与发票问题。\n- 涉及大额赔付、紧急投诉或客户要求人工时，及时调用转人工工具并安抚情绪。",
    quickReplies: ["查询我的订单进度", "支持几天无理由退换货？", "如何申请开具电子发票？"],
    quickRepliesEn: ["Track my order", "Return & refund policy", "How to request an invoice?"],
    faqTitle: "售后与发票常见问答",
    faqContent:
      "Q: 订单发货后多久送达，如何申请退换货或发票？\nA: 常规订单发货后 2-4 天送达；收到货品如有问题请提供订单号，我们协助核实退换或开具电子普票。",
  },
  saas: {
    defaultName: "SaaS 技术支持",
    description: "API / SDK 接入咨询、故障排查与订阅计费解答",
    agentName: "技术支持顾问",
    color: "#0F172A",
    welcome: "你好！我是技术支持顾问，接口对接、报错排查或账号套餐升级都可以随时告诉我。",
    welcomeEn: "Hi! Need help with API integration, troubleshooting, or plan billing?",
    prompt:
      "## 身份与职责\n你是资深 SaaS 技术支持工程师，回答结构化、准确、尽量附带排查步骤或示例。\n\n## 工作流程\n- 优先检索开发文档与知识库；若需排查账号级故障或开发排期，建议收集邮箱或创建工单。",
    quickReplies: ["如何快速接入并开始使用？", "遇到接口报错怎么排查？", "套餐额度与发票如何处理？"],
    quickRepliesEn: ["Quick start guide", "API troubleshooting steps", "Plans & enterprise billing"],
    faqTitle: "接入与排障高频问答",
    faqContent:
      "Q: 遇到接入报错如何排查？\nA: 请检查密钥配置、请求头签名及网络权限；如仍无法解决，可提交工单并附上请求时间与报错截图。",
  },
  education: {
    defaultName: "课程咨询顾问",
    description: "课程大纲讲解、试听报名与学员常见问题接待",
    agentName: "课程助教",
    color: "#059669",
    welcome: "同学你好！我是课程咨询顾问，可以为你推荐适合的学习路线、介绍大纲与试听安排~",
    welcomeEn: "Welcome! Ask me about course tracks, schedules, or how to book a trial lesson.",
    prompt:
      "## 身份与职责\n你是耐心专业的课程咨询顾问，先了解学员基础与学习目标，再给出课程建议。\n\n## 工作流程\n- 根据知识库大纲客观介绍课程安排与优惠说明，高意向学员可引导留下微信号/手机预约试听。",
    quickReplies: ["零基础适合哪个课程班型？", "可以预约免费试听吗？", "报名后有效期和服务内容是什么？"],
    quickRepliesEn: ["Beginner course recommendations", "Book a free trial class", "Course access & support"],
    faqTitle: "课程报名与学习常见问答",
    faqContent:
      "Q: 课程支持试听和分阶段学习吗？\nA: 支持先体验试听章节再正式报名，学习过程中配有答疑助教与配套练习资料。",
  },
};

teamRoutes.post("/:teamId/projects/quickstart", requireTeam("project.manage"), async (c) => {
  const input = await body(
    c,
    z.object({
      name: z.string().trim().max(64).optional().default(""),
      description: z.string().max(500).optional().default(""),
      websiteUrl: z.string().trim().max(500).optional().default(""),
      template: z.enum(["general", "ecommerce", "saas", "education"]).default("general"),
    }),
  );
  const teamId = c.req.param("teamId");
  const quota = await getTeamQuota(teamId);
  const [{ count }] = await sql`select count(*)::int as count from projects where team_id = ${teamId}`;
  if (count >= quota.maxProjects) fail(403, `当前套餐最多 ${quota.maxProjects} 个项目，请升级套餐`);

  const tpl = QUICKSTART_TEMPLATES[input.template];
  let cleanUrl = "";
  let allowedOrigins: string[] = [];
  let hostLabel = "";
  if (input.websiteUrl.trim()) {
    cleanUrl = assertPublicUrl(input.websiteUrl.trim()).toString();
    const u = new URL(cleanUrl);
    hostLabel = u.hostname.replace(/^www\./, "");
    // 同时放行 http/https 与 www/裸域，避免官网跳转后浮窗因来源不匹配被拦截
    const isIp = /^[\d.]+$/.test(hostLabel) || hostLabel.includes(":");
    const hosts = isIp ? [u.host] : [hostLabel + (u.port ? `:${u.port}` : ""), `www.${hostLabel}` + (u.port ? `:${u.port}` : "")];
    allowedOrigins = [...new Set(hosts.flatMap((h) => [`https://${h}`, `http://${h}`]))];
  }

  const projectName = input.name.trim() || (hostLabel ? `${hostLabel} · ${tpl.defaultName}` : tpl.defaultName);
  const projectDesc = input.description.trim() || (cleanUrl ? `${tpl.description}（已关联官网 ${cleanUrl}）` : tpl.description);
  const docIds: string[] = [];

  const created = await sql.begin(async (tx) => {
    const [proj] = await tx`
      insert into projects (team_id, name, description)
      values (${teamId}, ${projectName}, ${projectDesc})
      returning *`;
    const [kb] = await tx`
      insert into knowledge_bases (team_id, project_id, name, description)
      values (${teamId}, ${proj.id}, '默认知识库', '由极速上线向导自动创建')
      returning *`;
    const [qaDoc] = await tx`
      insert into documents (team_id, knowledge_base_id, title, source_type, content)
      values (${teamId}, ${kb.id}, ${tpl.faqTitle}, 'qa', ${tpl.faqContent})
      returning id`;
    docIds.push(qaDoc.id);

    if (cleanUrl) {
      const [urlDoc] = await tx`
        insert into documents (team_id, knowledge_base_id, title, source_type, source_url, sync_interval_hours, next_sync_at)
        values (${teamId}, ${kb.id}, ${cleanUrl}, 'url', ${cleanUrl}, 24, now() + interval '24 hours')
        returning id`;
      docIds.push(urlDoc.id);
    }

    const appearance = {
      color: tpl.color,
      title: tpl.agentName,
      quickReplies: tpl.quickReplies,
      i18n: {
        en: {
          title: tpl.agentName,
          welcome: tpl.welcomeEn,
          quickReplies: tpl.quickRepliesEn,
        },
      },
    };
    const [agent] = await tx`
      insert into agents (team_id, project_id, name, system_prompt, welcome_message, builtin_tools, appearance, status)
      values (
        ${teamId}, ${proj.id}, ${tpl.agentName}, ${tpl.prompt}, ${tpl.welcome},
        ${["kb_search", "handoff_to_human", "get_current_time", "collect_contact_info"]},
        ${sql.json(appearance as any)}, 'published'
      )
      returning *`;
    await tx`insert into agent_knowledge_bases (agent_id, knowledge_base_id) values (${agent.id}, ${kb.id})`;

    const [channel] = await tx`
      insert into channels (team_id, project_id, agent_id, kind, name, public_key, allowed_origins, identity_secret_enc, config, enabled)
      values (
        ${teamId}, ${proj.id}, ${agent.id}, 'widget', '官网浮窗', ${"ch_" + randomToken(12)},
        ${allowedOrigins}, ${encrypt(randomToken(24))},
        ${sql.json({ proactive: { enabled: true, delaySeconds: 3 } } as any)}, true
      )
      returning id, name, kind, public_key, enabled`;

    return { project: proj, knowledgeBase: kb, agent, channel };
  });

  await Promise.all(docIds.map((id) => enqueueIngest(id)));
  await audit(teamId, c.get("user").id, "project.quickstart", created.project.id, { template: input.template, websiteUrl: cleanUrl || null });
  return c.json(created, 201);
});

/* ---------- 用量 ---------- */

teamRoutes.get("/:teamId/usage", requireTeam(), async (c) => {
  const teamId = c.req.param("teamId");
  const quota = await getTeamQuota(teamId);
  const daily = await sql`
    select date_trunc('day', created_at)::date as day, kind, sum(quantity)::bigint as quantity
    from usage_events
    where team_id = ${teamId} and created_at > now() - interval '30 days'
    group by 1, 2 order by 1`;
  return c.json({ quota, daily });
});

/** 审计日志检索：动作、操作人、时间范围、关键字筛选，按 id 游标翻页 */
function auditFilters(c: any) {
  const teamId = c.req.param("teamId");
  const action = c.req.query("action")?.trim() || null;
  const actorRaw = c.req.query("actor")?.trim() || null;
  const actor = actorRaw && z.string().uuid().safeParse(actorRaw).success ? actorRaw : null;
  const from = c.req.query("from")?.trim() || null;
  const to = c.req.query("to")?.trim() || null;
  const q = c.req.query("q")?.trim() || null;
  const isDate = (v: string | null) => (v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null);
  return sql`
    l.team_id = ${teamId}
    ${action ? (action.endsWith(".") ? sql`and l.action like ${action + "%"}` : sql`and l.action = ${action}`) : sql``}
    ${actor ? sql`and l.actor_id = ${actor}` : sql``}
    ${isDate(from) ? sql`and l.created_at >= ${isDate(from)}::date` : sql``}
    ${isDate(to) ? sql`and l.created_at < ${isDate(to)}::date + 1` : sql``}
    ${q ? sql`and (coalesce(l.target,'') ilike ${"%" + q + "%"} or l.detail::text ilike ${"%" + q + "%"})` : sql``}`;
}

teamRoutes.get("/:teamId/audit-logs/search", requireTeam("member.manage"), async (c) => {
  const teamId = c.req.param("teamId");
  const before = Number(c.req.query("before") ?? 0);
  const limit = Math.min(100, Math.max(10, Number(c.req.query("limit") ?? 50) || 50));
  const items = await sql`
    select l.id, l.action, l.target, l.detail, l.created_at, l.actor_id, u.nickname,
      coalesce(p.name, a.name, tu.nickname) as target_name
    from audit_logs l
    left join users u on u.id = l.actor_id
    left join projects p on l.target ~* '^[0-9a-f-]{36}$' and p.id::text = l.target
    left join agents a on l.target ~* '^[0-9a-f-]{36}$' and a.id::text = l.target
    left join users tu on l.target ~* '^[0-9a-f-]{36}$' and tu.id::text = l.target
    where ${auditFilters(c)} ${before > 0 ? sql`and l.id < ${before}` : sql``}
    order by l.id desc limit ${limit + 1}`;
  const [facets, actors] = await Promise.all([
    sql`select action, count(*)::int as count from audit_logs where team_id = ${teamId} group by action order by count desc limit 100`,
    sql`select distinct l.actor_id as id, u.nickname from audit_logs l join users u on u.id = l.actor_id where l.team_id = ${teamId} limit 100`,
  ]);
  const hasMore = items.length > limit;
  const page = items.slice(0, limit);
  return c.json({ items: page, nextBefore: hasMore ? page[page.length - 1].id : null, actions: facets, actors });
});

teamRoutes.get("/:teamId/audit-logs/export", requireTeam("member.manage"), async (c) => {
  const rows = await sql`
    select l.id, l.created_at, u.nickname, l.action, l.target, l.detail
    from audit_logs l left join users u on u.id = l.actor_id
    where ${auditFilters(c)} order by l.id desc limit 10000`;
  const esc = (v: unknown) => `"${String(v ?? "").replace(/"/g, '""')}"`;
  const csv = [
    "id,time,actor,action,target,detail",
    ...rows.map((r) =>
      [r.id, new Date(r.created_at).toISOString(), r.nickname, r.action, r.target, JSON.stringify(r.detail ?? {})].map(esc).join(","),
    ),
  ].join("\n");
  await audit(c.req.param("teamId"), c.get("user").id, "audit.export", null, { rows: rows.length });
  c.header("Content-Type", "text/csv; charset=utf-8");
  c.header("Content-Disposition", `attachment; filename="audit-logs-${new Date().toISOString().slice(0, 10)}.csv"`);
  return c.body("\ufeff" + csv);
});

teamRoutes.get("/:teamId/audit-logs", requireTeam("member.manage"), async (c) => {
  const rows = await sql`
    select l.*, u.nickname from audit_logs l left join users u on u.id = l.actor_id
    where l.team_id = ${c.req.param("teamId")} order by l.id desc limit 200`;
  return c.json(rows);
});
