import fs from "node:fs/promises";
import path from "node:path";
import { sql } from "../db.js";
import { assertPublicUrl } from "../lib/http.js";
import { htmlToText } from "../agent/tools/market.js";
import { embedTexts, getEmbeddingConfig } from "./embed.js";
import { recordUsage } from "../billing/quota.js";

/** 按段落切分，每块约 maxChars 个字符，带少量重叠 */
export function chunkText(text: string, maxChars = 800, overlap = 80): string[] {
  const paras = text
    .replace(/\r\n/g, "\n")
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean);
  const chunks: string[] = [];
  let cur = "";
  for (const p of paras) {
    if ((cur + "\n\n" + p).length > maxChars && cur) {
      chunks.push(cur);
      cur = cur.slice(-overlap) + "\n\n" + p;
    } else {
      cur = cur ? `${cur}\n\n${p}` : p;
    }
    while (cur.length > maxChars * 1.5) {
      chunks.push(cur.slice(0, maxChars));
      cur = cur.slice(maxChars - overlap);
    }
  }
  if (cur.trim()) chunks.push(cur);
  return chunks;
}

async function extractText(doc: any): Promise<string> {
  if (doc.source_type === "text" || doc.source_type === "qa") return doc.content ?? "";
  if (doc.source_type === "url") {
    assertPublicUrl(doc.source_url);
    const res = await fetch(doc.source_url, {
      headers: { "User-Agent": "LingDaBot/0.1 (+https://github.com/SikeFix/lingda)" },
      signal: AbortSignal.timeout(20000),
    });
    if (!res.ok) throw new Error(`抓取失败 HTTP ${res.status}`);
    const html = await res.text();
    const title = html.match(/<title[^>]*>([^<]*)<\/title>/i)?.[1]?.trim();
    if (title) await sql`update documents set title = ${title.slice(0, 200)} where id = ${doc.id} and title = source_url`;
    return htmlToText(html);
  }
  if (doc.source_type === "upload") {
    const ext = path.extname(doc.file_path).toLowerCase();
    if (ext === ".pdf") {
      const buf = await fs.readFile(doc.file_path);
      const { extractText: extractPdf } = await import("unpdf");
      const { text } = await extractPdf(new Uint8Array(buf), { mergePages: true });
      return Array.isArray(text) ? text.join("\n\n") : String(text ?? "");
    }
    if (ext === ".docx") {
      const buf = await fs.readFile(doc.file_path);
      const mammoth = await import("mammoth");
      const r = await mammoth.extractRawText({ buffer: buf });
      return r.value;
    }
    const raw = await fs.readFile(doc.file_path, "utf8");
    return ext === ".html" || ext === ".htm" ? htmlToText(raw) : raw;
  }
  return "";
}

export async function ingestDocument(documentId: string) {
  const [doc] = await sql`select * from documents where id = ${documentId}`;
  if (!doc) return;
  await sql`update documents set status = 'processing', error = null where id = ${documentId}`;
  try {
    const text = await extractText(doc);
    const pieces = chunkText(text);
    if (!pieces.length) throw new Error("没有提取到文本内容");
    const embCfg = await getEmbeddingConfig();
    let vectors: (number[] | null)[] = pieces.map(() => null);
    if (embCfg) {
      vectors = [];
      for (let i = 0; i < pieces.length; i += 16) {
        vectors.push(...(await embedTexts(embCfg, pieces.slice(i, i + 16))));
      }
      await recordUsage({
        teamId: doc.team_id,
        kind: "embedding_tokens",
        quantity: Math.ceil(text.length / 1.5),
        billable: true,
        meta: { documentId },
      });
    }
    await sql.begin(async (tx) => {
      await tx`delete from chunks where document_id = ${documentId}`;
      for (let i = 0; i < pieces.length; i++) {
        const v = vectors[i];
        await tx`
          insert into chunks (team_id, knowledge_base_id, document_id, content, embedding)
          values (${doc.team_id}, ${doc.knowledge_base_id}, ${documentId}, ${pieces[i]},
                  ${v ? `[${v.join(",")}]` : null}::vector)`;
      }
      await tx`update documents set status = 'ready', chunk_count = ${pieces.length},
                 last_synced_at = case when source_type = 'url' then now() else last_synced_at end,
                 next_sync_at = case
                   when source_type = 'url' and sync_interval_hours > 0 then now() + make_interval(hours => sync_interval_hours)
                   else next_sync_at
                 end,
                 content = case when source_type = 'url' then ${text.slice(0, 200000)} else content end
               where id = ${documentId}`;
    });
  } catch (e: any) {
    await sql`update documents set status = 'error', error = ${String(e?.message ?? e).slice(0, 500)} where id = ${documentId}`;
    throw e;
  }
}
