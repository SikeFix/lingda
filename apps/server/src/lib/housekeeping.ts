import { Agent } from "@earendil-works/pi-agent-core";
import { sql } from "../db.js";
import { redis } from "../queue.js";
import { resolveAgentModel } from "../agent/models.js";
import { getTeamQuota, recordUsage } from "../billing/quota.js";
import { publishProjectEvent, publishTeamEvent } from "./events.js";

export type HousekeepingStats = {
  autoClosedAi: number;
  autoClosedHuman: number;
  archivedOldClosed: number;
  archivedRuleNoise: number;
  archivedByAi: number;
  aiEvaluated: number;
  skippedQuota: boolean;
};

const TRIVIAL_NOISE_RE =
  /^(hi|hello|hey|yo|ok|okay|k|test|testing|aaa+|1+|0+|\.+|\?+|!+|测试|在吗|在不在|你好|您好|哈喽|嗯+|啊+|哦+|哈哈+)$/i;
const PURE_SYMBOL_RE = /^[\s\p{P}\p{S}0-9]+$/u;

const REASON_LABELS: Record<string, string> = {
  empty_no_user: "长期无访客有效发言，自动归档",
  empty_blank: "空白或无效输入，自动归档",
  symbol_noise: "仅含数字、符号或无意义字符，自动归档",
  too_short_noise: "过短无实质诉求，自动归档",
  trivial_ping: "仅简单问候或测试且长期未继续咨询，自动归档",
};

function evaluateRuleNoise(
  userTexts: string[],
  hasHumanReply: boolean,
  hasToolCalls: boolean,
  ageMinutes: number,
): string | null {
  if (hasHumanReply || hasToolCalls) return null;
  if (userTexts.length === 0) {
    return ageMinutes >= 30 ? "empty_no_user" : null;
  }
  const combined = userTexts
    .map((t) => t.trim())
    .filter(Boolean)
    .join(" ");
  if (!combined) return ageMinutes >= 30 ? "empty_blank" : null;
  if (PURE_SYMBOL_RE.test(combined)) return ageMinutes >= 30 ? "symbol_noise" : null;
  if (combined.length <= 2) return ageMinutes >= 60 ? "too_short_noise" : null;
  if (userTexts.length <= 2 && TRIVIAL_NOISE_RE.test(combined) && ageMinutes >= 120) {
    return "trivial_ping";
  }
  return null;
}

type AiVerdict = {
  id: string;
  verdict: "meaningless" | "valuable";
  reason?: string;
};

function parseVerdicts(raw: string): AiVerdict[] {
  const match = raw.match(/\[[\s\S]*\]/);
  if (!match) return [];
  try {
    const arr = JSON.parse(match[0]);
    if (!Array.isArray(arr)) return [];
    return arr
      .filter((x) => x && typeof x.id === "string" && (x.verdict === "meaningless" || x.verdict === "valuable"))
      .map((x) => ({
        id: x.id,
        verdict: x.verdict,
        reason: typeof x.reason === "string" ? x.reason.slice(0, 80) : undefined,
      }));
  } catch {
    return [];
  }
}

/**
 * 执行会话生命周期整理与 AI 智能归档：
 * 1) 静默结束长期无交互会话（AI >24h，待人工/人工 >72h）
 * 2) 自动归档已结束超过 30 天的会话
 * 3) 零 Token 规则过滤空会话 / 符号噪声 / 测试消息
 * 4) 调用 LLM 批量甄别闲置 >=2h 的低价值/无意义对话并归档
 */
export async function runHousekeeping(opts: {
  teamId?: string;
  projectId?: string;
  useAi?: boolean;
  maxAiBatch?: number;
} = {}): Promise<HousekeepingStats> {
  const { teamId, projectId, useAi = true, maxAiBatch = 15 } = opts;
  const scopeKey = projectId ? `proj:${projectId}` : teamId ? `team:${teamId}` : "global";
  const lockKey = `lingda:lock:housekeeping:${scopeKey}`;
  const locked = await redis.set(lockKey, "1", "EX", 120, "NX");
  if (locked !== "OK") {
    return {
      autoClosedAi: 0,
      autoClosedHuman: 0,
      archivedOldClosed: 0,
      archivedRuleNoise: 0,
      archivedByAi: 0,
      aiEvaluated: 0,
      skippedQuota: false,
    };
  }

  const stats: HousekeepingStats = {
    autoClosedAi: 0,
    autoClosedHuman: 0,
    archivedOldClosed: 0,
    archivedRuleNoise: 0,
    archivedByAi: 0,
    aiEvaluated: 0,
    skippedQuota: false,
  };

  const touchedTeams = new Set<string>();
  const touchedProjects = new Set<string>();

  try {
    const scopeSql = projectId
      ? sql`and v.project_id = ${projectId}`
      : teamId
        ? sql`and v.team_id = ${teamId}`
        : sql``;

    // 1a. 自动结束 AI 静置超过 24 小时的会话
    const closedAi = await sql`
      update conversations v
      set status = 'closed',
          closed_at = coalesce(v.closed_at, now()),
          meta = coalesce(v.meta, '{}'::jsonb) || '{"autoClosedReason":"idle_24h"}'::jsonb
      where v.archived_at is null
        and v.status = 'ai'
        and coalesce(v.last_message_at, v.created_at) < now() - interval '24 hours'
        ${scopeSql}
      returning v.id, v.team_id, v.project_id`;
    stats.autoClosedAi = closedAi.length;
    for (const r of closedAi) {
      touchedTeams.add(r.team_id);
      touchedProjects.add(r.project_id);
    }

    // 1b. 自动结束待人工 / 人工接待静置超过 72 小时的会话
    const closedHuman = await sql`
      update conversations v
      set status = 'closed',
          closed_at = coalesce(v.closed_at, now()),
          meta = coalesce(v.meta, '{}'::jsonb) || '{"autoClosedReason":"idle_72h"}'::jsonb
      where v.archived_at is null
        and v.status in ('pending_human', 'human')
        and coalesce(v.last_message_at, v.created_at) < now() - interval '72 hours'
        ${scopeSql}
      returning v.id, v.team_id, v.project_id`;
    stats.autoClosedHuman = closedHuman.length;
    for (const r of closedHuman) {
      touchedTeams.add(r.team_id);
      touchedProjects.add(r.project_id);
    }

    // 2. 自动归档已结束超过 30 天的会话
    const archivedOld = await sql`
      update conversations v
      set archived_at = now(),
          archive_reason = coalesce(v.archive_reason, '已结束超过 30 天自动归档')
      where v.archived_at is null
        and v.status = 'closed'
        and coalesce(v.closed_at, v.last_message_at, v.created_at) < now() - interval '30 days'
        ${scopeSql}
      returning v.team_id, v.project_id`;
    stats.archivedOldClosed = archivedOld.length;
    for (const r of archivedOld) {
      touchedTeams.add(r.team_id);
      touchedProjects.add(r.project_id);
    }

    // 3. 查询待整理候选会话（未归档、静置>=30分钟、未关联工单、未提交CSAT、当前消息时间未做过甄别）
    const candidates = await sql`
      select v.id, v.team_id, v.project_id, v.status, v.created_at,
        coalesce(v.last_message_at, v.created_at) as last_active_at,
        to_char(coalesce(v.last_message_at, v.created_at) at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') as msg_ts_key,
        extract(epoch from (now() - coalesce(v.last_message_at, v.created_at))) / 60.0 as age_minutes
      from conversations v
      where v.archived_at is null
        and v.status in ('ai', 'closed')
        and coalesce(v.last_message_at, v.created_at) < now() - interval '30 minutes'
        and v.meta->'csat' is null
        and not exists (select 1 from tickets t where t.conversation_id = v.id)
        and (v.meta->'housekeeping'->>'checkedMsgTs') is distinct from
            to_char(coalesce(v.last_message_at, v.created_at) at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')
        ${scopeSql}
      order by coalesce(v.last_message_at, v.created_at) asc
      limit 80`;

    if (candidates.length > 0) {
      const convIds = candidates.map((r) => r.id);
      const [msgRows, toolRows] = await Promise.all([
        sql`
          select conversation_id, role, content
          from messages
          where conversation_id = any(${convIds}::uuid[])
            and role in ('user', 'assistant', 'human_agent')
          order by id asc`,
        sql`
          select distinct conversation_id
          from tool_calls
          where conversation_id = any(${convIds}::uuid[])`,
      ]);

      const toolSet = new Set(toolRows.map((r) => r.conversation_id));
      const msgMap = new Map<string, Array<{ role: string; content: string }>>();
      for (const m of msgRows) {
        const list = msgMap.get(m.conversation_id) ?? [];
        list.push({ role: m.role, content: m.content ?? "" });
        msgMap.set(m.conversation_id, list);
      }

      const aiQueueByTeam = new Map<string, any[]>();

      for (const conv of candidates) {
        const msgs = msgMap.get(conv.id) ?? [];
        const userTexts = msgs.filter((m) => m.role === "user").map((m) => m.content);
        const hasHumanReply = msgs.some((m) => m.role === "human_agent");
        const hasToolCalls = toolSet.has(conv.id);
        const ageMinutes = Number(conv.age_minutes ?? 0);

        const ruleKey = evaluateRuleNoise(userTexts, hasHumanReply, hasToolCalls, ageMinutes);
        if (ruleKey) {
          const reason = REASON_LABELS[ruleKey] ?? "无实质内容对话，系统自动归档";
          const hkMeta = {
            checkedMsgTs: conv.msg_ts_key,
            verdict: `rule_${ruleKey}`,
            checkedAt: new Date().toISOString(),
          };
          await sql`
            update conversations
            set status = 'closed',
                closed_at = coalesce(closed_at, now()),
                archived_at = now(),
                archive_reason = ${reason},
                meta = coalesce(meta, '{}'::jsonb) || jsonb_build_object('housekeeping', ${sql.json(hkMeta)})
            where id = ${conv.id}`;
          stats.archivedRuleNoise += 1;
          touchedTeams.add(conv.team_id);
          touchedProjects.add(conv.project_id);
          continue;
        }

        // 人工介入过的不交由 AI 归档；仅静置 >= 2 小时的对话进入 AI 甄别队列
        if (useAi && !hasHumanReply && ageMinutes >= 120) {
          const list = aiQueueByTeam.get(conv.team_id) ?? [];
          list.push(conv);
          aiQueueByTeam.set(conv.team_id, list);
        }
      }

      // 4. 分团队调用 LLM 批量甄别疑似无意义会话
      for (const [tid, list] of aiQueueByTeam.entries()) {
        const batch = list.slice(0, maxAiBatch);
        if (!batch.length) continue;

        let resolved: Awaited<ReturnType<typeof resolveAgentModel>>;
        try {
          resolved = await resolveAgentModel(tid, null, null);
        } catch {
          continue;
        }
        if (resolved.billable) {
          const quota = await getTeamQuota(tid);
          if (quota.usedTokens >= quota.monthlyTokens) {
            stats.skippedQuota = true;
            continue;
          }
        }

        const payload = batch.map((conv) => {
          const msgs = (msgMap.get(conv.id) ?? []).slice(-8);
          return {
            id: conv.id,
            messages: msgs.map((m) => ({
              role: m.role === "user" ? "访客" : "AI",
              text: m.content.slice(0, 180),
            })),
          };
        });

        const piAgent = new Agent({
          initialState: {
            systemPrompt: `你是企业客服对话质检员。请判断每条会话是否属于“无意义对话”需要归档。
判定标准：
- "meaningless"：乱码、随意按键、纯数字/表情试探、测试指令（如测一下/在吗/hello 后无任何诉求）、恶意灌水、毫无业务含义的寒暄。
- "valuable"：任何真实的咨询问题、产品功能询问、报价/商务了解、故障/投诉反馈、转人工请求、学习或账号相关问答（即使简短）。

必须仅输出 JSON 数组，不要输出任何额外解释，格式如下：
[{"id":"会话UUID","verdict":"meaningless"|"valuable","reason":"15字内中文原因"}]`,
            model: resolved.model,
            thinkingLevel: "off",
            tools: [],
            messages: [],
          },
          streamFn: (model: any, context: any, options: any) =>
            resolved.models.streamSimple(model, context, {
              ...options,
              apiKey: resolved.apiKey,
              temperature: 0.1,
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
          await piAgent.prompt(`请甄别以下 ${payload.length} 条客服会话：\n${JSON.stringify(payload)}`);
        } catch {
          continue;
        }

        const last = [...(piAgent.state.messages as any[])].reverse().find((m) => m.role === "assistant");
        const rawText = (last?.content ?? [])
          .filter((b: any) => b.type === "text")
          .map((b: any) => b.text)
          .join("");
        const verdicts = parseVerdicts(rawText);
        const verdictMap = new Map(verdicts.map((v) => [v.id, v]));

        for (const conv of batch) {
          const v = verdictMap.get(conv.id);
          if (!v) continue;
          stats.aiEvaluated += 1;
          const hkMeta = {
            checkedMsgTs: conv.msg_ts_key,
            verdict: v.verdict,
            reason: v.reason ?? "",
            checkedAt: new Date().toISOString(),
          };
          if (v.verdict === "meaningless") {
            const reason = v.reason ? `AI 归档：${v.reason}` : "AI 识别为无实质内容对话，已自动归档";
            await sql`
              update conversations
              set status = 'closed',
                  closed_at = coalesce(closed_at, now()),
                  archived_at = now(),
                  archive_reason = ${reason},
                  meta = coalesce(meta, '{}'::jsonb) || jsonb_build_object('housekeeping', ${sql.json(hkMeta)})
              where id = ${conv.id}`;
            stats.archivedByAi += 1;
            touchedTeams.add(conv.team_id);
            touchedProjects.add(conv.project_id);
          } else {
            await sql`
              update conversations
              set meta = coalesce(meta, '{}'::jsonb) || jsonb_build_object('housekeeping', ${sql.json(hkMeta)})
              where id = ${conv.id}`;
          }
        }

        if (usageIn + usageOut > 0) {
          await recordUsage({
            teamId: tid,
            projectId: projectId ?? batch[0]?.project_id ?? null,
            kind: "llm_tokens",
            quantity: usageIn + usageOut,
            billable: resolved.billable,
            meta: { housekeeping: true, batchSize: batch.length, input: usageIn, output: usageOut },
          });
        }
      }
    }

    await Promise.all([
      ...[...touchedTeams].map((tid) => publishTeamEvent(tid, { type: "housekeeping" }).catch(() => {})),
      ...[...touchedProjects].map((pid) => publishProjectEvent(pid, { type: "housekeeping" }).catch(() => {})),
    ]);

    return stats;
  } finally {
    await redis.del(lockKey).catch(() => {});
  }
}
