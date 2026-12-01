import { sql } from "../db.js";
import { embedTexts, getEmbeddingConfig } from "./embed.js";

export type KbHit = { content: string; title: string; sourceUrl: string | null; score: number };

const STOP_WORDS = new Set([
  "请问", "帮我", "怎么", "什么", "如何", "一下", "可以", "能否", "是否", "为什么",
  "怎样", "我的", "我们", "你们", "这个", "那个", "一下", "在哪里", "多少",
]);

function extractSearchTerms(query: string): string[] {
  const cleaned = query
    .replace(/[`~!@#$%^&*()+=|{}[\]:;"'<>,.?/\\，。！？、；：“”‘’（）【】《》]/g, " ")
    .trim();
  const rawParts = cleaned.split(/\s+/).filter(Boolean);
  const terms = new Set<string>();
  for (const p of rawParts) {
    const t = p.trim();
    if (!t || STOP_WORDS.has(t)) continue;
    if (t.length >= 2) terms.add(t);
    // 为连续中文长句提取 2-3 字关键片段，显著提升无向量时的召回率
    if (/[\u4e00-\u9fa5]{4,}/.test(t)) {
      const stripped = t.replace(/(请问|帮我|查看|查询|一下|怎么|如何|是什么|有什么|吗|呢|的|了)/g, " ").trim();
      for (const seg of stripped.split(/\s+/)) {
        if (seg.length >= 2) terms.add(seg);
        if (seg.length >= 4) {
          for (let i = 0; i <= seg.length - 2 && terms.size < 12; i += 2) {
            const sub = seg.slice(i, Math.min(i + 3, seg.length));
            if (sub.length >= 2 && !STOP_WORDS.has(sub)) terms.add(sub);
          }
        }
      }
    }
  }
  return Array.from(terms).slice(0, 12);
}

/** 混合检索：有向量时用向量，否则用 pg_trgm 相似度 + 分词关键词加权兜底 */
export async function searchKnowledge(kbIds: string[], query: string, topK = 5): Promise<KbHit[]> {
  if (!kbIds.length || !query.trim()) return [];
  const embCfg = await getEmbeddingConfig();
  if (embCfg) {
    try {
      const [vec] = await embedTexts(embCfg, [query]);
      if (vec) {
        const literal = `[${vec.join(",")}]`;
        const rows = await sql`
          select c.content, d.title, d.source_url, 1 - (c.embedding <=> ${literal}::vector) as score
          from chunks c join documents d on d.id = c.document_id
          where c.knowledge_base_id = any(${kbIds}::uuid[]) and c.embedding is not null
          order by c.embedding <=> ${literal}::vector
          limit ${topK}`;
        if (rows.length) return rows.map(mapRow);
      }
    } catch (e) {
      console.error("[kb] vector search failed, fallback to trigram", e);
    }
  }

  const terms = extractSearchTerms(query);
  const likePatterns = terms.map((t) => `%${t}%`);
  const fullLike = `%${query.trim().slice(0, 40)}%`;

  const rows = await sql`
    select c.content, d.title, d.source_url,
      (
        greatest(similarity(c.content, ${query}), word_similarity(${query}, c.content))
        + ${
          likePatterns.length
            ? sql`(select count(*)::float * 0.25 from unnest(${likePatterns}::text[]) pat where c.content ilike pat or d.title ilike pat)`
            : sql`0`
        }
      ) as score
    from chunks c join documents d on d.id = c.document_id
    where c.knowledge_base_id = any(${kbIds}::uuid[])
      and (
        c.content % ${query}
        or ${query} <% c.content
        or c.content ilike ${fullLike}
        ${likePatterns.length ? sql`or c.content ilike any(${likePatterns}::text[]) or d.title ilike any(${likePatterns}::text[])` : sql``}
      )
    order by score desc
    limit ${topK}`;
  return rows.map(mapRow);
}

function mapRow(r: any): KbHit {
  return { content: r.content, title: r.title, sourceUrl: r.source_url, score: Number(r.score) };
}
