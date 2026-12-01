import { sql } from "./db.js";
import { env } from "./env.js";
import { encrypt } from "./lib/crypto.js";

/** 首次启动：若没有任何平台模型，则用环境变量写入一条，之后在后台管理 */
export async function seed() {
  const [{ count }] = await sql`select count(*)::int as count from provider_credentials where team_id is null`;
  if (count > 0 || !env.PLATFORM_LLM_BASE_URL || !env.PLATFORM_LLM_MODELS) return;
  const models = env.PLATFORM_LLM_MODELS.split(",")
    .map((s) => s.trim())
    .filter(Boolean)
    .map((id) => ({ id, name: id, contextWindow: 128000, maxTokens: 8192 }));
  await sql`
    insert into provider_credentials (team_id, name, kind, base_url, api_key_enc, models, is_default)
    values (null, ${env.PLATFORM_LLM_NAME}, 'openai-compatible', ${env.PLATFORM_LLM_BASE_URL},
            ${env.PLATFORM_LLM_API_KEY ? encrypt(env.PLATFORM_LLM_API_KEY) : null}, ${sql.json(models)}, true)`;
  console.log(`[seed] platform provider ${env.PLATFORM_LLM_NAME} created`);
}
