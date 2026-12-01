import { sql } from "../db.js";
import { redis } from "../queue.js";

export function presenceKey(teamId: string) {
  return `lingda:presence:${teamId}`;
}

export async function getTeamPresenceMap(teamId: string) {
  const raw = await redis.hgetall(presenceKey(teamId)).catch(() => ({}));
  const now = Date.now();
  const map: Record<string, { status: string; at: number }> = {};
  for (const [uid, val] of Object.entries(raw)) {
    try {
      const parsed = JSON.parse(val);
      // 超过 15 分钟未活跃视为离线
      const st = now - Number(parsed.at || 0) <= 15 * 60 * 1000 ? String(parsed.status || "offline") : "offline";
      map[uid] = { status: st, at: Number(parsed.at || 0) };
    } catch {
      map[uid] = { status: "offline", at: 0 };
    }
  }
  return map;
}

/** ACD 智能路由：选择当前团队在线坐席中活跃接待数最少的一位 */
export async function autoAssignOnlineAgent(teamId: string): Promise<{ userId: string; nickname: string } | null> {
  const presMap = await getTeamPresenceMap(teamId);
  const onlineIds = Object.entries(presMap)
    .filter(([, p]) => p.status === "online")
    .map(([uid]) => uid);
  if (!onlineIds.length) return null;

  const [picked] = await sql`
    with load_cnt as (
      select assignee_id as uid, count(*)::int as active_count
      from conversations
      where team_id = ${teamId}
        and status in ('human', 'pending_human')
        and assignee_id is not null
      group by assignee_id
    )
    select u.id,
      coalesce(nullif(m.display_name,''), nullif(u.nickname,''), '客服坐席') as nickname
    from members m
    join users u on u.id = m.user_id
    left join load_cnt lc on lc.uid = u.id
    where m.team_id = ${teamId}
      and u.id = any(${onlineIds}::uuid[])
    order by coalesce(lc.active_count, 0) asc, m.created_at asc
    limit 1`;

  if (!picked) return null;
  return { userId: picked.id, nickname: picked.nickname };
}
