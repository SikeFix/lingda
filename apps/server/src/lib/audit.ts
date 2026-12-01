import { sql } from "../db.js";

export async function audit(
  teamId: string | null,
  actorId: string | null,
  action: string,
  target?: string | null,
  detail: Record<string, unknown> = {},
) {
  try {
    await sql`insert into audit_logs (team_id, actor_id, action, target, detail)
              values (${teamId}, ${actorId}, ${action}, ${target ?? null}, ${sql.json(detail as any)})`;
  } catch (e) {
    console.error("[audit] failed", e);
  }
}
