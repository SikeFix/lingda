import { sql } from "../db.js";
import { maskForDisplay } from "./pii.js";

export type GapReason = "kb_miss" | "uncertain" | "handoff";

const UNCERTAIN_RE =
  /(不确定|无法确定|没有找到相关|未找到相关|暂时无法回答|无法回答|没有相关(信息|资料|内容)|不太清楚|建议(您)?(联系|咨询)人工|帮您转(接)?人工|i'?m not sure|i don'?t have (that|this|any|enough) information|couldn'?t find|unable to (find|answer))/i;

export function looksUncertain(reply: string): boolean {
  return UNCERTAIN_RE.test(String(reply || "").slice(0, 600));
}

/** 记录一次知识盲区（只对真实会话调用，失败不影响主流程） */
export async function recordKnowledgeGap(row: {
  teamId: string;
  projectId: string;
  agentId: string;
  conversationId: string;
  question: string;
  reply: string;
  reason: GapReason;
}) {
  const q = maskForDisplay(row.question.replace(/!\[[^\]]*\]\([^)]*\)/g, "").trim()).slice(0, 500);
  if (q.length < 2) return;
  try {
    await sql`
      insert into knowledge_gaps (team_id, project_id, agent_id, conversation_id, question, reply, reason)
      values (${row.teamId}, ${row.projectId}, ${row.agentId}, ${row.conversationId}, ${q},
              ${maskForDisplay(row.reply).slice(0, 2000)}, ${row.reason})`;
  } catch (e: any) {
    console.error("[knowledge-gap] insert failed:", e?.message ?? e);
  }
}

/* ---------- 相似问题聚类（字符二元组 Jaccard，避免依赖向量模型） ---------- */

function normalize(s: string): string {
  return s
    .toLowerCase()
    .replace(/[\s\p{P}\p{S}]+/gu, "")
    .replace(/(请问|你好|您好|麻烦|一下|吗|呢|啊|呀|吧|hi|hello|please)/g, "");
}

function bigrams(s: string): Set<string> {
  const n = normalize(s);
  const out = new Set<string>();
  const chars = Array.from(n);
  if (chars.length === 1) out.add(chars[0]);
  for (let i = 0; i < chars.length - 1; i++) out.add(chars[i] + chars[i + 1]);
  return out;
}

function jaccard(a: Set<string>, b: Set<string>): number {
  if (!a.size || !b.size) return 0;
  let inter = 0;
  for (const x of a) if (b.has(x)) inter++;
  return inter / (a.size + b.size - inter);
}

export type GapRow = {
  id: number | string;
  question: string;
  reply: string;
  reason: GapReason;
  conversation_id: string | null;
  agent_name?: string | null;
  created_at: string;
};

export type GapCluster = {
  key: string;
  question: string;
  count: number;
  reasons: Record<GapReason, number>;
  ids: string[];
  samples: GapRow[];
  lastAt: string;
};

export function clusterGaps(rows: GapRow[], threshold = 0.45): GapCluster[] {
  const clusters: (GapCluster & { grams: Set<string> })[] = [];
  for (const r of rows) {
    const g = bigrams(r.question);
    let best: (typeof clusters)[number] | null = null;
    let bestScore = 0;
    for (const c of clusters) {
      const s = jaccard(g, c.grams);
      if (s > bestScore) {
        bestScore = s;
        best = c;
      }
    }
    if (best && bestScore >= threshold) {
      best.count += 1;
      best.reasons[r.reason] = (best.reasons[r.reason] ?? 0) + 1;
      best.ids.push(String(r.id));
      if (best.samples.length < 5) best.samples.push(r);
      if (r.created_at > best.lastAt) best.lastAt = r.created_at;
    } else {
      clusters.push({
        key: String(r.id),
        question: r.question,
        count: 1,
        reasons: { kb_miss: 0, uncertain: 0, handoff: 0, [r.reason]: 1 } as Record<GapReason, number>,
        ids: [String(r.id)],
        samples: [r],
        lastAt: r.created_at,
        grams: g,
      });
    }
  }
  return clusters
    .map(({ grams: _g, ...c }) => c)
    .sort((a, b) => b.count - a.count || (a.lastAt < b.lastAt ? 1 : -1));
}
