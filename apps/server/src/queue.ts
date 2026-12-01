import { Queue } from "bullmq";
import { Redis } from "ioredis";
import { env } from "./env.js";

export const redis = new Redis(env.REDIS_URL, { maxRetriesPerRequest: null });

export const ingestQueue = new Queue("ingest", {
  connection: redis,
  prefix: "lingda",
  defaultJobOptions: { attempts: 3, backoff: { type: "exponential", delay: 5000 }, removeOnComplete: 500, removeOnFail: 500 },
});

export async function enqueueIngest(documentId: string) {
  await ingestQueue.add("document", { documentId }, { jobId: `doc_${documentId}_${Date.now()}` });
}

export const wechatQueue = new Queue("wechat", {
  connection: redis,
  prefix: "lingda",
  defaultJobOptions: { attempts: 2, backoff: { type: "exponential", delay: 3000 }, removeOnComplete: 500, removeOnFail: 500 },
});

export async function enqueueWechat(data: {
  channelId: string;
  openid: string;
  text: string;
  wecom?: { mode: "app"; agentId: string } | { mode: "kf"; openKfId: string };
}) {
  await wechatQueue.add("message", data);
}

/** 微信客服事件：同一客服账号的拉取任务串行去重，避免并发推进 cursor */
export async function enqueueWecomKfSync(data: { channelId: string; token: string; openKfId: string }) {
  await wechatQueue.add("wecom_kf_sync", data, { jobId: `kfsync_${data.channelId}_${data.openKfId}_${Date.now()}` });
}

/** 简单固定窗口限流 */
export async function rateLimit(key: string, limit: number, windowSec: number): Promise<boolean> {
  const k = `lingda:rl:${key}:${Math.floor(Date.now() / 1000 / windowSec)}`;
  const n = await redis.incr(k);
  if (n === 1) await redis.expire(k, windowSec + 1);
  return n <= limit;
}

/** 单会话并发回复锁（防止并发连发或脚本压测同时触发多次 LLM） */
export async function acquireConvLock(conversationId: string, ttlSec = 65): Promise<boolean> {
  const ok = await redis.set(`lingda:lock:conv:${conversationId}`, "1", "EX", ttlSec, "NX");
  return ok === "OK";
}

export async function releaseConvLock(conversationId: string): Promise<void> {
  await redis.del(`lingda:lock:conv:${conversationId}`);
}
