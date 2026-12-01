import { sql } from "../db.js";
import { billingEnabled } from "../lib/instance.js";

export type TeamQuota = {
  planId: string;
  planName: string;
  monthlyTokens: number;
  maxProjects: number;
  usedTokens: number;
  periodEnd: string | null;
};

/** 套餐额度与当月已用量（只统计使用平台 Key 的 billable 用量） */
export async function getTeamQuota(teamId: string): Promise<TeamQuota> {
  // 自部署（未开启计费）：不限额度与项目数，只统计用量
  if (!billingEnabled) {
    const [{ used }] = await sql`
      select coalesce(sum(quantity), 0)::bigint as used from usage_events
      where team_id = ${teamId} and kind = 'llm_tokens' and billable
        and created_at >= date_trunc('month', now())`;
    return {
      planId: "selfhost",
      planName: "自部署版",
      monthlyTokens: Number.MAX_SAFE_INTEGER,
      maxProjects: 100000,
      usedTokens: Math.max(0, Number(used)),
      periodEnd: null,
    };
  }
  const [row] = await sql`
    select s.plan_id, s.current_period_end, p.name, p.monthly_tokens, p.max_projects
    from subscriptions s join plans p on p.id = s.plan_id
    where s.team_id = ${teamId}`;
  let planId = row?.plan_id ?? "free";
  let plan = row;
  // 付费套餐过期后回落到免费版
  if (row && row.plan_id !== "free" && row.current_period_end && new Date(row.current_period_end) < new Date()) {
    planId = "free";
    [plan] = await sql`select name, monthly_tokens, max_projects from plans where id = 'free'`;
  }
  if (!plan) [plan] = await sql`select name, monthly_tokens, max_projects from plans where id = 'free'`;
  const [{ used }] = await sql`
    select coalesce(sum(quantity), 0)::bigint as used from usage_events
    where team_id = ${teamId} and kind = 'llm_tokens' and billable
      and created_at >= date_trunc('month', now())`;
  return {
    planId,
    planName: plan.name,
    monthlyTokens: Number(plan.monthly_tokens),
    maxProjects: plan.max_projects,
    usedTokens: Math.max(0, Number(used)),
    periodEnd: planId === "free" ? null : row?.current_period_end ?? null,
  };
}

export async function recordUsage(params: {
  teamId: string;
  projectId?: string | null;
  kind: "llm_tokens" | "tool_call" | "embedding_tokens" | "sandbox_seconds";
  quantity: number;
  billable: boolean;
  meta?: Record<string, unknown>;
}) {
  if (!params.quantity) return;
  await sql`
    insert into usage_events (team_id, project_id, kind, quantity, billable, meta)
    values (${params.teamId}, ${params.projectId ?? null}, ${params.kind}, ${params.quantity}, ${params.billable},
            ${sql.json((params.meta ?? {}) as any)})`;
}
