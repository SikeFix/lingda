import { Redis } from "ioredis";
import { sql } from "../db.js";
import { env } from "../env.js";
import { redis } from "../queue.js";

export type ProjectEvent = {
  type: "message" | "handoff" | "status" | "ticket" | "housekeeping" | "sentiment";
  conversationId?: string;
  status?: string;
  ticketId?: string;
  level?: string;
};
export type TeamEvent =
  | (ProjectEvent & { projectId?: string })
  | { type: "presence"; userId: string; status: string };
export type ConvEvent =
  | {
      type: "message";
      message: {
        id: number | string;
        role: string;
        content: string;
        nickname?: string | null;
        avatar?: string | null;
        csat_invite?: boolean;
        created_at: string;
      };
    }
  | { type: "status"; status: string }
  | { type: "csat_invite" };

const projTeamCache = new Map<string, string>();

export function projectChannel(projectId: string) {
  return `lingda:proj:${projectId}`;
}

export function teamChannel(teamId: string) {
  return `lingda:team:${teamId}`;
}

export function convChannel(conversationId: string) {
  return `lingda:conv:${conversationId}`;
}

async function resolveProjectTeamId(projectId: string): Promise<string | null> {
  const cached = projTeamCache.get(projectId);
  if (cached) return cached;
  try {
    const [row] = await sql`select team_id from projects where id = ${projectId}`;
    if (row?.team_id) {
      projTeamCache.set(projectId, row.team_id);
      return row.team_id as string;
    }
  } catch {
    /* ignore */
  }
  return null;
}

export async function publishTeamEvent(teamId: string, payload: TeamEvent) {
  await redis.publish(teamChannel(teamId), JSON.stringify(payload)).catch(() => {});
}

export async function publishProjectEvent(projectId: string, payload: ProjectEvent) {
  await redis.publish(projectChannel(projectId), JSON.stringify(payload)).catch(() => {});
  const teamId = await resolveProjectTeamId(projectId);
  if (teamId) {
    await publishTeamEvent(teamId, { ...payload, projectId });
  }
}

export async function publishConvEvent(conversationId: string, payload: ConvEvent) {
  await redis.publish(convChannel(conversationId), JSON.stringify(payload)).catch(() => {});
}

/** 创建独立订阅连接并返回清理函数 */
export async function subscribeChannel<T = any>(channel: string, onMessage: (data: T) => void): Promise<() => Promise<void>> {
  const sub = new Redis(env.REDIS_URL, { maxRetriesPerRequest: null });
  sub.on("message", (ch, raw) => {
    if (ch !== channel) return;
    try {
      onMessage(JSON.parse(raw) as T);
    } catch {
      /* ignore */
    }
  });
  await sub.subscribe(channel);
  return async () => {
    await sub.unsubscribe(channel).catch(() => {});
    sub.disconnect();
  };
}
