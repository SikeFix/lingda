import { Hono } from "hono";
import { z } from "zod";
import { providerInput } from "@lingda/shared";
import { sql } from "../db.js";
import { assertPublicUrl, body, fail } from "../lib/http.js";
import { requireTeam, requirePlatformAdmin } from "../lib/auth.js";
import { decrypt, encrypt, maskSecret } from "../lib/crypto.js";
import { audit } from "../lib/audit.js";
import { testProvider } from "../agent/models.js";
import type { AppEnv } from "../types.js";

function present(row: any) {
  const { api_key_enc, ...rest } = row;
  return { ...rest, api_key_masked: maskSecret(decrypt(api_key_enc)), is_platform: row.team_id === null };
}

async function save(teamId: string | null, id: string | null, input: Awaited<ReturnType<typeof providerInput.parse>>) {
  return sql.begin(async (tx) => {
    if (input.isDefault) {
      if (teamId) await tx`update provider_credentials set is_default = false where team_id = ${teamId}`;
      else await tx`update provider_credentials set is_default = false where team_id is null`;
    }
    if (id) {
      const [row] = await tx`
        update provider_credentials set
          name = ${input.name}, kind = ${input.kind}, base_url = ${input.baseUrl},
          api_key_enc = coalesce(${input.apiKey ? encrypt(input.apiKey) : null}, api_key_enc),
          models = ${tx.json(input.models as any)}, is_default = ${input.isDefault}, enabled = ${input.enabled}
        where id = ${id} returning *`;
      return row;
    }
    const [row] = await tx`
      insert into provider_credentials (team_id, name, kind, base_url, api_key_enc, models, is_default, enabled)
      values (${teamId}, ${input.name}, ${input.kind}, ${input.baseUrl}, ${input.apiKey ? encrypt(input.apiKey) : null},
              ${tx.json(input.models as any)}, ${input.isDefault}, ${input.enabled})
      returning *`;
    return row;
  });
}

const fetchModelsSchema = z.object({
  baseUrl: z.string().trim().url("请输入有效的 Base URL"),
  apiKey: z.string().trim().max(512).optional(),
  credentialId: z.string().uuid().optional(),
});

async function fetchRemoteModels(input: z.infer<typeof fetchModelsSchema>, teamId: string | null): Promise<string[]> {
  const safeBase = assertPublicUrl(input.baseUrl);
  let token = input.apiKey?.trim() || "";
  if (!token && input.credentialId) {
    const [row] = teamId
      ? await sql`select api_key_enc from provider_credentials where id = ${input.credentialId} and team_id = ${teamId}`
      : await sql`select api_key_enc from provider_credentials where id = ${input.credentialId} and team_id is null`;
    if (row?.api_key_enc) token = decrypt(row.api_key_enc);
  }
  const url = `${safeBase.toString().replace(/\/+$/, "")}/models`;
  let res: Response;
  try {
    res = await fetch(url, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
      signal: AbortSignal.timeout(10000),
    });
  } catch {
    fail(502, "无法连接到模型网关，请检查 Base URL 是否可达");
  }
  if (!res.ok) fail(502, `拉取模型列表失败（HTTP ${res.status}）`);
  const payload: any = await res.json().catch(() => null);
  const rawList: any[] = Array.isArray(payload?.data) ? payload.data : Array.isArray(payload) ? payload : [];
  const ids = rawList
    .map((m) => (typeof m === "string" ? m : m?.id))
    .filter((x): x is string => typeof x === "string" && x.trim().length > 0)
    .map((x) => x.trim());
  return Array.from(new Set(ids)).sort().slice(0, 100);
}

/* ---------- 团队自带模型 ---------- */

export const teamProviderRoutes = new Hono<AppEnv>();

/** 团队可用的全部模型：平台模型 + 团队自带模型 */
teamProviderRoutes.get("/:teamId/models", requireTeam(), async (c) => {
  const rows = await sql`
    select id, team_id, name, kind, models, is_default from provider_credentials
    where enabled and (team_id is null or team_id = ${c.req.param("teamId")})
    order by team_id nulls first, is_default desc, created_at`;
  return c.json(rows.map((r) => ({ ...r, is_platform: r.team_id === null })));
});

teamProviderRoutes.get("/:teamId/providers", requireTeam("provider.manage"), async (c) => {
  const rows = await sql`select * from provider_credentials where team_id = ${c.req.param("teamId")} order by created_at`;
  return c.json(rows.map(present));
});

teamProviderRoutes.post("/:teamId/providers/fetch-models", requireTeam("provider.manage"), async (c) => {
  const input = await body(c, fetchModelsSchema);
  const models = await fetchRemoteModels(input, c.req.param("teamId"));
  return c.json({ models });
});

teamProviderRoutes.post("/:teamId/providers", requireTeam("provider.manage"), async (c) => {
  const input = await body(c, providerInput);
  const row = await save(c.req.param("teamId"), null, input);
  await audit(c.req.param("teamId"), c.get("user").id, "provider.create", row.id);
  return c.json(present(row), 201);
});

teamProviderRoutes.put("/:teamId/providers/:id", requireTeam("provider.manage"), async (c) => {
  const [exists] = await sql`select id from provider_credentials where id = ${c.req.param("id")} and team_id = ${c.req.param("teamId")}`;
  if (!exists) fail(404, "不存在");
  const row = await save(c.req.param("teamId"), c.req.param("id"), await body(c, providerInput));
  return c.json(present(row));
});

teamProviderRoutes.delete("/:teamId/providers/:id", requireTeam("provider.manage"), async (c) => {
  await sql`delete from provider_credentials where id = ${c.req.param("id")} and team_id = ${c.req.param("teamId")}`;
  return c.json({ ok: true });
});

teamProviderRoutes.post("/:teamId/providers/:id/test", requireTeam("provider.manage"), async (c) => {
  const [row] = await sql`select * from provider_credentials where id = ${c.req.param("id")} and team_id = ${c.req.param("teamId")}`;
  if (!row) fail(404, "不存在");
  return c.json(await testProvider(row as any));
});

/* ---------- 平台模型（平台管理员） ---------- */

export const adminProviderRoutes = new Hono<AppEnv>();
adminProviderRoutes.use("*", requirePlatformAdmin);

adminProviderRoutes.post("/fetch-models", async (c) => {
  const input = await body(c, fetchModelsSchema);
  const models = await fetchRemoteModels(input, null);
  return c.json({ models });
});

adminProviderRoutes.get("/", async (c) => {
  const rows = await sql`select * from provider_credentials where team_id is null order by created_at`;
  return c.json(rows.map(present));
});

adminProviderRoutes.post("/", async (c) => {
  const row = await save(null, null, await body(c, providerInput));
  await audit(null, c.get("user").id, "platform.provider.create", row.id);
  return c.json(present(row), 201);
});

adminProviderRoutes.put("/:id", async (c) => {
  const [exists] = await sql`select id from provider_credentials where id = ${c.req.param("id")} and team_id is null`;
  if (!exists) fail(404, "不存在");
  return c.json(present(await save(null, c.req.param("id"), await body(c, providerInput))));
});

adminProviderRoutes.delete("/:id", async (c) => {
  await sql`delete from provider_credentials where id = ${c.req.param("id")} and team_id is null`;
  return c.json({ ok: true });
});

adminProviderRoutes.post("/:id/test", async (c) => {
  const [row] = await sql`select * from provider_credentials where id = ${c.req.param("id")} and team_id is null`;
  if (!row) fail(404, "不存在");
  return c.json(await testProvider(row as any));
});
