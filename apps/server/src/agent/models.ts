import { createModels, createProvider, type Model } from "@earendil-works/pi-ai";
import { openAICompletionsApi } from "@earendil-works/pi-ai/api/openai-completions.lazy";
import { anthropicMessagesApi } from "@earendil-works/pi-ai/api/anthropic-messages.lazy";
import { sql } from "../db.js";
import { decrypt } from "../lib/crypto.js";

export type CredentialRow = {
  id: string;
  team_id: string | null;
  name: string;
  kind: "openai-compatible" | "anthropic";
  base_url: string;
  api_key_enc: string | null;
  models: { id: string; name?: string; contextWindow?: number; maxTokens?: number; reasoning?: boolean }[];
};

export type ResolvedModel = {
  models: ReturnType<typeof createModels>;
  model: Model<any>;
  apiKey: string;
  credential: CredentialRow;
  /** 使用平台 Key 时计入套餐用量 */
  billable: boolean;
};

/** 根据凭据行构造 pi-ai 的 Models 集合与模型对象 */
export function buildModel(cred: CredentialRow, modelId: string): ResolvedModel {
  const info = cred.models.find((m) => m.id === modelId) ?? { id: modelId };
  const apiKey = decrypt(cred.api_key_enc);
  const providerId = `cred_${cred.id.replace(/-/g, "")}`;
  const isAnthropic = cred.kind === "anthropic";
  const model = {
    id: info.id,
    name: info.name ?? info.id,
    api: isAnthropic ? "anthropic-messages" : "openai-completions",
    provider: providerId,
    baseUrl: cred.base_url.replace(/\/+$/, ""),
    reasoning: info.reasoning ?? false,
    input: ["text", "image"],
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    contextWindow: info.contextWindow ?? 128000,
    maxTokens: info.maxTokens ?? 8192,
    ...(isAnthropic
      ? {}
      : {
          compat: {
            supportsDeveloperRole: false,
            supportsReasoningEffort: false,
            maxTokensField: "max_tokens",
          },
        }),
  } as unknown as Model<any>;

  const provider = createProvider({
    id: providerId,
    name: cred.name,
    baseUrl: model.baseUrl,
    auth: {
      apiKey: {
        name: cred.name,
        resolve: async () => ({ auth: apiKey ? { apiKey } : {} }),
      },
    },
    models: [model],
    api: (isAnthropic ? anthropicMessagesApi() : openAICompletionsApi()) as any,
  } as any);

  const models = createModels();
  models.setProvider(provider);
  return { models, model: models.getModel(providerId, model.id) ?? model, apiKey, credential: cred, billable: cred.team_id === null };
}

/** 选择 Agent 使用的模型：Agent 指定 → 团队默认 → 平台默认 */
export async function resolveAgentModel(teamId: string, credentialId: string | null, modelId: string | null) {
  let cred: CredentialRow | undefined;
  if (credentialId) {
    [cred] = await sql<CredentialRow[]>`
      select * from provider_credentials
      where id = ${credentialId} and enabled and (team_id is null or team_id = ${teamId})`;
  }
  if (!cred) {
    [cred] = await sql<CredentialRow[]>`
      select * from provider_credentials
      where enabled and (team_id = ${teamId} or team_id is null)
      order by (team_id is null), is_default desc, created_at limit 1`;
  }
  if (!cred) throw new Error("没有可用的模型，请在后台配置模型供应商");
  const mid = modelId && cred.models.some((m) => m.id === modelId) ? modelId : cred.models[0]?.id;
  if (!mid) throw new Error(`供应商 ${cred.name} 没有配置模型`);
  return buildModel(cred, mid);
}

const SAFE_INTERNAL_RE =
  /本月 Token 额度已用完|客服不存在|没有可用的模型|没有配置模型|会话已结束/;

/** 脱敏上游大模型错误，严禁将网关 JSON / request id / 模型分组等内部细节暴露给终端用户 */
export function sanitizeLlmError(err: unknown, audience: "visitor" | "console" = "console"): string {
  const raw = err instanceof Error ? err.message : String(err ?? "");
  if (raw) console.error("[llm] upstream error:", raw);
  if (raw && SAFE_INTERNAL_RE.test(raw)) return raw;
  if (audience === "visitor") {
    return "智能助手当前服务繁忙，请稍后重试或转人工客服为您处理";
  }
  const low = raw.toLowerCase();
  if (low.includes("429") || /rate.?limit|too many requests/.test(low)) {
    return "当前 AI 请求频率较高，请稍后再试";
  }
  if (low.includes("401") || low.includes("403") || /invalid_api_key|unauthorized|authentication/.test(low)) {
    return "模型服务鉴权失败，请前往「模型」管理检查 API Key 配置";
  }
  if (/model_not_found|无可用渠道|new_api_error|distributor|not_supported|\b502\b|\b503\b/.test(low)) {
    return "当前模型渠道暂不可用，请稍后重试或在「模型」管理切换可用渠道";
  }
  if (/timeout|timed out|etimedout|econnrefused|fetch failed/.test(low)) {
    return "模型服务连接超时，请稍后重试";
  }
  return "AI 服务暂时不可用，请稍后重试";
}

/** 测试连通性：发一条极短请求 */
export async function testProvider(cred: CredentialRow) {
  const modelId = cred.models[0]?.id;
  if (!modelId) return { ok: false, error: "未配置模型" };
  const started = Date.now();
  try {
    const r = buildModel(cred, modelId);
    const res: any = await r.models.complete(
      r.model,
      { systemPrompt: "Reply with OK.", messages: [{ role: "user", content: "ping", timestamp: Date.now() }] } as any,
      { apiKey: r.apiKey, maxTokens: 128 } as any,
    );
    if (res?.stopReason === "error") {
      return { ok: false, error: sanitizeLlmError(res.errorMessage ?? "error", "console"), ms: Date.now() - started };
    }
    const text = (res?.content ?? [])
      .filter((b: any) => b.type === "text")
      .map((b: any) => b.text)
      .join("");
    return { ok: true, model: modelId, reply: text.slice(0, 100), ms: Date.now() - started };
  } catch (e: any) {
    return { ok: false, error: sanitizeLlmError(e, "console"), ms: Date.now() - started };
  }
}
