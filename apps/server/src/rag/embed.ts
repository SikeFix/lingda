import { sql } from "../db.js";
import { decrypt } from "../lib/crypto.js";

export type EmbeddingConfig = { baseUrl: string; apiKey: string; model: string; dims: number };

/**
 * 平台 embedding 配置保存在 platform_settings.embedding：
 * { credentialId, model, dims }，复用某个平台供应商的 baseUrl 与 Key（OpenAI 兼容 /embeddings）
 */
export async function getEmbeddingConfig(): Promise<EmbeddingConfig | null> {
  const [s] = await sql`select value from platform_settings where key = 'embedding'`;
  const v = s?.value as { credentialId?: string; model?: string; dims?: number } | undefined;
  if (!v?.credentialId || !v.model) return null;
  const [cred] = await sql`select base_url, api_key_enc from provider_credentials where id = ${v.credentialId} and team_id is null`;
  if (!cred) return null;
  return { baseUrl: cred.base_url, apiKey: decrypt(cred.api_key_enc), model: v.model, dims: v.dims ?? 1024 };
}

export async function embedTexts(cfg: EmbeddingConfig, texts: string[]): Promise<number[][]> {
  const res = await fetch(`${cfg.baseUrl.replace(/\/+$/, "")}/embeddings`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${cfg.apiKey}` },
    body: JSON.stringify({ model: cfg.model, input: texts, dimensions: cfg.dims }),
    signal: AbortSignal.timeout(60000),
  });
  if (!res.ok) throw new Error(`embedding HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const json = (await res.json()) as { data: { embedding: number[]; index: number }[] };
  return json.data.sort((a, b) => a.index - b.index).map((d) => d.embedding);
}
