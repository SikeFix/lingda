import { sql } from "../db.js";
import { redis } from "../queue.js";
import { clusterGaps } from "./knowledge-gaps.js";
import { sendWebhookMessage } from "./notify.js";

export type ProjectReport = {
  projectId: string;
  projectName: string;
  days: number;
  from: string;
  to: string;
  conversations: number;
  visitorMessages: number;
  handoffs: number;
  aiResolutionRate: number | null;
  csatCount: number;
  csatAvg: number | null;
  feedbackUp: number;
  feedbackDown: number;
  angryConversations: number;
  ticketsCreated: number;
  ticketsClosed: number;
  tokens: number;
  newGaps: number;
  prevConversations: number;
  topGaps: { question: string; count: number }[];
};

export async function buildProjectReport(projectId: string, days: number): Promise<ProjectReport | null> {
  const [proj] = await sql`select id, name from projects where id = ${projectId}`;
  if (!proj) return null;
  const span = Math.max(1, Math.min(31, Math.round(days)));
  const [s] = await sql`
    with r as (select now() - make_interval(days => ${span}) as since, now() - make_interval(days => ${span * 2}) as prev)
    select
      (select count(*)::int from conversations v, r where v.project_id = ${projectId} and v.created_at >= r.since) as conversations,
      (select count(*)::int from conversations v, r where v.project_id = ${projectId} and v.created_at >= r.prev and v.created_at < r.since) as prev_conversations,
      (select count(*)::int from messages m join conversations v on v.id = m.conversation_id, r
         where v.project_id = ${projectId} and m.role = 'user' and m.created_at >= r.since) as visitor_messages,
      (select count(*)::int from conversations v, r
         where v.project_id = ${projectId} and v.created_at >= r.since and (v.meta->>'handoffAt' is not null or v.status in ('pending_human','human'))) as handoffs,
      (select count(*)::int from conversations v, r
         where v.project_id = ${projectId} and v.last_message_at >= r.since and v.meta->'csat'->>'score' is not null) as csat_count,
      (select round(avg((v.meta->'csat'->>'score')::numeric), 1)::float from conversations v, r
         where v.project_id = ${projectId} and v.last_message_at >= r.since and v.meta->'csat'->>'score' is not null) as csat_avg,
      (select count(*)::int from messages m join conversations v on v.id = m.conversation_id, r
         where v.project_id = ${projectId} and m.role = 'assistant' and m.created_at >= r.since and m.meta->'feedback'->>'rating' = 'up') as feedback_up,
      (select count(*)::int from messages m join conversations v on v.id = m.conversation_id, r
         where v.project_id = ${projectId} and m.role = 'assistant' and m.created_at >= r.since and m.meta->'feedback'->>'rating' = 'down') as feedback_down,
      (select count(*)::int from conversations v, r
         where v.project_id = ${projectId} and v.last_message_at >= r.since and v.meta->'sentiment'->>'level' = 'angry') as angry_conversations,
      (select count(*)::int from tickets t, r where t.project_id = ${projectId} and t.created_at >= r.since) as tickets_created,
      (select count(*)::int from tickets t, r
         where t.project_id = ${projectId} and t.status in ('resolved','closed') and t.updated_at >= r.since) as tickets_closed,
      (select coalesce(sum(quantity), 0)::bigint from usage_events u, r
         where u.project_id = ${projectId} and u.kind = 'llm_tokens' and u.created_at >= r.since) as tokens,
      (select count(*)::int from knowledge_gaps g, r where g.project_id = ${projectId} and g.created_at >= r.since) as new_gaps,
      (select r.since from r) as since`;

  const gapRows = await sql`
    select id, question, reply, reason, conversation_id, created_at from knowledge_gaps
    where project_id = ${projectId} and status = 'pending' and created_at >= now() - make_interval(days => ${span})
    order by id desc limit 300`;
  const top = clusterGaps(gapRows.map((g) => ({ ...g, created_at: new Date(g.created_at).toISOString() })) as any)
    .slice(0, 5)
    .map((c) => ({ question: c.question, count: c.count }));

  const conv = Number(s.conversations ?? 0);
  const handoffs = Number(s.handoffs ?? 0);
  return {
    projectId,
    projectName: proj.name,
    days: span,
    from: new Date(s.since).toISOString(),
    to: new Date().toISOString(),
    conversations: conv,
    visitorMessages: Number(s.visitor_messages ?? 0),
    handoffs,
    aiResolutionRate: conv > 0 ? Math.max(0, Math.round(((conv - handoffs) / conv) * 100)) : null,
    csatCount: Number(s.csat_count ?? 0),
    csatAvg: s.csat_avg ?? null,
    feedbackUp: Number(s.feedback_up ?? 0),
    feedbackDown: Number(s.feedback_down ?? 0),
    angryConversations: Number(s.angry_conversations ?? 0),
    ticketsCreated: Number(s.tickets_created ?? 0),
    ticketsClosed: Number(s.tickets_closed ?? 0),
    tokens: Number(s.tokens ?? 0),
    newGaps: Number(s.new_gaps ?? 0),
    prevConversations: Number(s.prev_conversations ?? 0),
    topGaps: top,
  };
}

function trend(cur: number, prev: number): string {
  if (!prev) return cur ? "（上期 0）" : "";
  const pct = Math.round(((cur - prev) / prev) * 100);
  return pct === 0 ? "（持平）" : `（较上期 ${pct > 0 ? "+" : ""}${pct}%）`;
}

export function reportLines(r: ProjectReport): string[] {
  const lines = [
    `会话数：${r.conversations}${trend(r.conversations, r.prevConversations)}，访客消息 ${r.visitorMessages} 条`,
    `AI 独立解决率：${r.aiResolutionRate === null ? "-" : `${r.aiResolutionRate}%`}，转人工 ${r.handoffs} 次`,
    `满意度：${r.csatCount ? `${r.csatAvg ?? "-"} 分（${r.csatCount} 份评价）` : "暂无评价"}；回答点赞 ${r.feedbackUp} / 点踩 ${r.feedbackDown}`,
    `工单：新建 ${r.ticketsCreated}，已解决 ${r.ticketsClosed}；强烈不满会话 ${r.angryConversations} 个`,
    `新增知识盲区 ${r.newGaps} 条，消耗 Token ${r.tokens.toLocaleString("zh-CN")}`,
  ];
  if (r.topGaps.length) {
    lines.push("待补充的高频问题：");
    r.topGaps.forEach((g, i) => lines.push(`${i + 1}. ${g.question.slice(0, 60)}（${g.count} 次）`));
  }
  return lines;
}

export type ReportSettings = { daily?: boolean; weekly?: boolean; hour?: number; webhookUrl?: string };

export async function sendProjectReport(projectId: string, days: number, overrideUrl?: string) {
  const [proj] = await sql`select settings from projects where id = ${projectId}`;
  const cfg = (proj?.settings?.reports ?? {}) as ReportSettings;
  const url = (overrideUrl || cfg.webhookUrl || proj?.settings?.notifyWebhookUrl || "").trim();
  if (!url) throw new Error("请先填写报告推送 Webhook（或项目通知 Webhook）");
  const r = await buildProjectReport(projectId, days);
  if (!r) throw new Error("项目不存在");
  const title = `灵答${days >= 7 ? "运营周报" : "运营日报"} · ${r.projectName}`;
  await sendWebhookMessage(url, title, reportLines(r), { event: "report", projectId, report: r });
}

/** 由 worker 定时调用：按北京时间整点检查各项目是否需要推送日报/周报（周一推周报） */
export async function runScheduledReports() {
  const now = new Date();
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", { timeZone: "Asia/Shanghai", weekday: "short", hour: "2-digit", hour12: false, year: "numeric", month: "2-digit", day: "2-digit" })
      .formatToParts(now)
      .map((p) => [p.type, p.value]),
  );
  const hour = Number(parts.hour === "24" ? 0 : parts.hour);
  const dateKey = `${parts.year}${parts.month}${parts.day}`;
  const isMonday = parts.weekday === "Mon";

  const rows = await sql`
    select id, settings from projects
    where (settings->'reports'->>'daily')::boolean is true or (settings->'reports'->>'weekly')::boolean is true`;
  for (const p of rows) {
    const cfg = (p.settings?.reports ?? {}) as ReportSettings;
    const sendHour = Number.isInteger(cfg.hour) ? Number(cfg.hour) : 9;
    if (hour !== sendHour) continue;
    const jobs: number[] = [];
    if (cfg.daily) jobs.push(1);
    if (cfg.weekly && isMonday) jobs.push(7);
    for (const days of jobs) {
      const ok = await redis.set(`lingda:report:${p.id}:${days}:${dateKey}`, "1", "EX", 3 * 86400, "NX");
      if (ok !== "OK") continue;
      try {
        await sendProjectReport(p.id, days);
        console.log(`[report] sent ${days}d report for project ${p.id}`);
      } catch (e: any) {
        console.error(`[report] project ${p.id} failed:`, e?.message ?? e);
      }
    }
  }
}
