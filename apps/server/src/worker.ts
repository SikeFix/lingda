import { Worker } from "bullmq";
import { Redis } from "ioredis";
import { env } from "./env.js";
import { sql } from "./db.js";
import { ingestDocument } from "./rag/ingest.js";
import { handleWechatMessage, handleWecomKfSync } from "./channels/wechat-worker.js";
import { runHousekeeping } from "./lib/housekeeping.js";
import { enqueueIngest } from "./queue.js";
import { runScheduledReports } from "./lib/reports.js";

const connection = new Redis(env.REDIS_URL, { maxRetriesPerRequest: null });

const ingest = new Worker(
  "ingest",
  async (job) => {
    if (job.name === "document") await ingestDocument(job.data.documentId);
  },
  { connection, prefix: "lingda", concurrency: 2 },
);

const wechat = new Worker(
  "wechat",
  async (job) => {
    if (job.name === "message") await handleWechatMessage(job.data);
    else if (job.name === "wecom_kf_sync") await handleWecomKfSync(job.data);
  },
  { connection, prefix: "lingda", concurrency: 4 },
);

ingest.on("failed", (job, err) => console.error(`[worker:ingest] job ${job?.id} failed:`, err.message));
ingest.on("completed", (job) => console.log(`[worker:ingest] job ${job.id} done`));
wechat.on("failed", (job, err) => console.error(`[worker:wechat] job ${job?.id} failed:`, err.message));
wechat.on("completed", (job) => console.log(`[worker:wechat] job ${job.id} done`));

console.log("[worker] started (ingest, wechat)");

async function triggerHousekeeping(source: string) {
  try {
    const res = await runHousekeeping({ useAi: true, maxAiBatch: 15 });
    const changed =
      res.autoClosedAi +
      res.autoClosedHuman +
      res.archivedOldClosed +
      res.archivedRuleNoise +
      res.archivedByAi +
      res.aiEvaluated;
    if (changed > 0) {
      console.log(`[worker:housekeeping:${source}]`, JSON.stringify(res));
    }
  } catch (err: any) {
    console.error(`[worker:housekeeping:${source}] failed:`, err?.message ?? err);
  }
}

const hkStartupTimer = setTimeout(() => void triggerHousekeeping("startup"), 45_000);
const hkInterval = setInterval(() => void triggerHousekeeping("interval"), 15 * 60_000);

async function triggerUrlSync(source: string) {
  try {
    const due = await sql`
      select id, sync_interval_hours from documents
      where source_type = 'url'
        and sync_interval_hours > 0
        and status in ('ready', 'error')
        and (next_sync_at is null or next_sync_at <= now())
      order by coalesce(next_sync_at, created_at) asc
      limit 10`;
    if (!due.length) return;
    for (const d of due) {
      await sql`
        update documents
        set status = 'pending',
            error = null,
            next_sync_at = now() + make_interval(hours => ${Number(d.sync_interval_hours) || 24})
        where id = ${d.id}`;
      await enqueueIngest(d.id);
    }
    console.log(`[worker:url-sync:${source}] enqueued ${due.length} URL docs`);
  } catch (err: any) {
    console.error(`[worker:url-sync:${source}] failed:`, err?.message ?? err);
  }
}

const syncStartupTimer = setTimeout(() => void triggerUrlSync("startup"), 60_000);
const syncInterval = setInterval(() => void triggerUrlSync("interval"), 10 * 60_000);

// 运营日报/周报：每 10 分钟检查一次，按项目设置的北京时间整点推送（Redis 去重保证每天只发一次）
const reportInterval = setInterval(() => {
  runScheduledReports().catch((e) => console.error("[worker:report] failed:", e?.message ?? e));
}, 10 * 60_000);

async function shutdown() {
  clearTimeout(hkStartupTimer);
  clearInterval(hkInterval);
  clearTimeout(syncStartupTimer);
  clearInterval(syncInterval);
  clearInterval(reportInterval);
  await Promise.all([ingest.close(), wechat.close()]);
  await connection.quit();
  await sql.end();
  process.exit(0);
}
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
