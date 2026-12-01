import { Agent } from "@earendil-works/pi-agent-core";
import { getTeamQuota, recordUsage } from "../billing/quota.js";
import { resolveAgentModel, sanitizeLlmError } from "../agent/models.js";

/**
 * 不带工具的一次性文本生成（翻译、评分、摘要等辅助能力）。
 * 默认使用团队默认模型，计入用量；额度用尽时抛错。
 */
export async function completeText(opts: {
  teamId: string;
  projectId?: string | null;
  system: string;
  prompt: string;
  temperature?: number;
  maxTokens?: number;
  credentialId?: string | null;
  modelId?: string | null;
  usageMeta?: Record<string, unknown>;
}): Promise<string> {
  const resolved = await resolveAgentModel(opts.teamId, opts.credentialId ?? null, opts.modelId ?? null);
  if (resolved.billable) {
    const quota = await getTeamQuota(opts.teamId);
    if (quota.usedTokens >= quota.monthlyTokens) throw new Error("本月 Token 额度已用完，请升级套餐或配置自有模型 Key");
  }

  const piAgent = new Agent({
    initialState: {
      systemPrompt: opts.system,
      model: resolved.model,
      thinkingLevel: "off",
      tools: [],
      messages: [],
    },
    streamFn: (model: any, context: any, options: any) =>
      resolved.models.streamSimple(model, context, {
        ...options,
        apiKey: resolved.apiKey,
        temperature: opts.temperature ?? 0.2,
        maxTokens: opts.maxTokens ?? 1024,
      }),
  } as any);

  let usageIn = 0;
  let usageOut = 0;
  piAgent.subscribe((ev: any) => {
    if (ev.type === "message_end" && ev.message?.role === "assistant" && ev.message.usage) {
      usageIn += Number(ev.message.usage.input ?? 0) + Number(ev.message.usage.cacheRead ?? 0);
      usageOut += Number(ev.message.usage.output ?? 0);
    }
  });

  await piAgent.prompt(opts.prompt);
  const last = [...(piAgent.state.messages as any[])].reverse().find((m) => m.role === "assistant");
  if (last?.stopReason === "error" || piAgent.state.errorMessage) {
    throw new Error(sanitizeLlmError(last?.errorMessage ?? piAgent.state.errorMessage ?? "模型调用失败", "console"));
  }
  const out = (last?.content ?? [])
    .filter((b: any) => b.type === "text")
    .map((b: any) => b.text)
    .join("")
    .trim();

  await recordUsage({
    teamId: opts.teamId,
    projectId: opts.projectId ?? undefined,
    kind: "llm_tokens",
    quantity: usageIn + usageOut,
    billable: resolved.billable,
    meta: { ...(opts.usageMeta ?? {}), input: usageIn, output: usageOut },
  });
  return out;
}

/** 从模型输出中提取第一个 JSON 对象 */
export function parseJsonLoose<T = any>(raw: string): T | null {
  const m = raw.match(/\{[\s\S]*\}/);
  if (!m) return null;
  try {
    return JSON.parse(m[0]) as T;
  } catch {
    return null;
  }
}
