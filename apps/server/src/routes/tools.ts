import { Hono } from "hono";
import { z } from "zod";
import { skillInput, toolSourceInput } from "@lingda/shared";
import { sql } from "../db.js";
import { body, fail } from "../lib/http.js";
import { assertProjectAccess, assertRowAccess } from "../lib/auth.js";
import { decryptJson, encryptJson } from "../lib/crypto.js";
import { dropMcpClient, listMcpTools } from "../agent/tools/mcp.js";
import { loadSpec, parseOperations, specBaseUrl } from "../agent/tools/openapi.js";
import { BUILTIN_MARKET } from "../agent/tools/market.js";
import type { AppEnv } from "../types.js";

export const toolRoutes = new Hono<AppEnv>();

/** 返回配置时隐藏敏感字段 */
function redactConfig(kind: string, cfg: any) {
  const c = structuredClone(cfg ?? {});
  if (c.headers) for (const k of Object.keys(c.headers)) c.headers[k] = "******";
  if (c.auth?.value) c.auth.value = "******";
  if (c.env) for (const k of Object.keys(c.env)) c.env[k] = "******";
  if (kind === "openapi" && c.spec) c.spec = `(${c.spec.length} 字符)`;
  return c;
}

/** 合并更新：前端回传 ****** 表示保持原值 */
function mergeSecrets(oldCfg: any, newCfg: any) {
  const merged = structuredClone(newCfg ?? {});
  for (const key of ["headers", "env"]) {
    if (merged[key]) for (const [k, v] of Object.entries(merged[key])) if (v === "******") merged[key][k] = oldCfg?.[key]?.[k];
  }
  if (merged.auth?.value === "******") merged.auth.value = oldCfg?.auth?.value;
  if (typeof merged.spec === "string" && merged.spec.startsWith("(") && merged.spec.endsWith("字符)")) merged.spec = oldCfg?.spec;
  return merged;
}

toolRoutes.get("/tool-market", (c) => c.json(BUILTIN_MARKET));

toolRoutes.get("/projects/:projectId/tool-sources", async (c) => {
  await assertProjectAccess(c, c.req.param("projectId"), "data.view");
  const rows = await sql`
    select s.id, s.kind, s.name, s.description, s.status, s.last_error, s.last_synced_at, s.created_at,
      (select count(*)::int from tools t where t.tool_source_id = s.id) as tool_count
    from tool_sources s where s.project_id = ${c.req.param("projectId")} order by s.created_at`;
  return c.json(rows);
});

toolRoutes.post("/projects/:projectId/tool-sources", async (c) => {
  const pid = c.req.param("projectId");
  const teamId = await assertProjectAccess(c, pid, "config.edit");
  const input = await body(c, toolSourceInput);
  if (input.kind === "mcp_stdio") fail(501, "stdio MCP 需要沙箱，暂未开放");
  const [row] = await sql`
    insert into tool_sources (team_id, project_id, kind, name, description, config_enc)
    values (${teamId}, ${pid}, ${input.kind}, ${input.name}, ${input.description}, ${encryptJson(input.config)})
    returning id`;
  const synced = await syncSource(row.id).catch((e) => ({ error: String(e?.message ?? e) }));
  return c.json({ id: row.id, ...synced }, 201);
});

toolRoutes.get("/tool-sources/:id", async (c) => {
  const id = c.req.param("id");
  await assertRowAccess(c, "tool_sources", id, "data.view");
  const [s] = await sql`select * from tool_sources where id = ${id}`;
  const tools = await sql`select id, name, description, input_schema, requires_confirmation, enabled from tools
                          where tool_source_id = ${id} order by name`;
  const { config_enc, ...rest } = s;
  return c.json({ ...rest, config: redactConfig(s.kind, decryptJson(config_enc)), tools });
});

toolRoutes.put("/tool-sources/:id", async (c) => {
  const id = c.req.param("id");
  await assertRowAccess(c, "tool_sources", id, "config.edit");
  const input = await body(c, toolSourceInput.omit({ kind: true }));
  const [s] = await sql`select config_enc from tool_sources where id = ${id}`;
  const cfg = mergeSecrets(decryptJson(s.config_enc), input.config);
  await sql`update tool_sources set name = ${input.name}, description = ${input.description}, config_enc = ${encryptJson(cfg)}
            where id = ${id}`;
  dropMcpClient(id);
  const synced = await syncSource(id).catch((e) => ({ error: String(e?.message ?? e) }));
  return c.json({ id, ...synced });
});

toolRoutes.post("/tool-sources/:id/sync", async (c) => {
  const id = c.req.param("id");
  await assertRowAccess(c, "tool_sources", id, "config.edit");
  try {
    return c.json(await syncSource(id));
  } catch (e: any) {
    return c.json({ error: String(e?.message ?? e) }, 400);
  }
});

toolRoutes.patch("/tools/:toolId", async (c) => {
  const [t] = await sql`select s.id as source_id from tools t join tool_sources s on s.id = t.tool_source_id where t.id = ${c.req.param("toolId")}`;
  if (!t) fail(404, "工具不存在");
  await assertRowAccess(c, "tool_sources", t.source_id, "config.edit");
  const input = await body(c, z.object({ enabled: z.boolean().optional(), requiresConfirmation: z.boolean().optional() }));
  await sql`update tools set enabled = coalesce(${input.enabled ?? null}, enabled),
              requires_confirmation = coalesce(${input.requiresConfirmation ?? null}, requires_confirmation)
            where id = ${c.req.param("toolId")}`;
  return c.json({ ok: true });
});

toolRoutes.delete("/tool-sources/:id", async (c) => {
  await assertRowAccess(c, "tool_sources", c.req.param("id"), "config.edit");
  dropMcpClient(c.req.param("id"));
  await sql`delete from tool_sources where id = ${c.req.param("id")}`;
  return c.json({ ok: true });
});

/** 拉取工具清单并写入 tools 表 */
export async function syncSource(id: string) {
  const [s] = await sql`select * from tool_sources where id = ${id}`;
  const cfg = decryptJson<any>(s.config_enc);
  let list: { name: string; description: string; inputSchema: any; meta?: any }[] = [];
  try {
    if (s.kind === "mcp_http") {
      if (!cfg.url) throw new Error("缺少 MCP 地址");
      list = await listMcpTools(id, cfg);
    } else if (s.kind === "openapi") {
      const spec = await loadSpec(cfg);
      cfg.resolvedBaseUrl = specBaseUrl(spec, cfg);
      await sql`update tool_sources set config_enc = ${encryptJson(cfg)} where id = ${id}`;
      list = parseOperations(spec);
    } else if (s.kind === "builtin") {
      const item = BUILTIN_MARKET.find((m) => m.id === cfg.marketId);
      if (!item) throw new Error("未知的内置工具");
      list = item.tools.map((t) => ({ name: t.name, description: t.description, inputSchema: t.inputSchema }));
    }
  } catch (e: any) {
    await sql`update tool_sources set status = 'error', last_error = ${String(e?.message ?? e)} where id = ${id}`;
    throw e;
  }
  await sql.begin(async (tx) => {
    const names = list.map((t) => t.name);
    await tx`delete from tools where tool_source_id = ${id} and not (name = any(${names}::text[]))`;
    for (const t of list) {
      await tx`
        insert into tools (tool_source_id, name, description, input_schema, meta)
        values (${id}, ${t.name}, ${t.description ?? ""}, ${tx.json(t.inputSchema ?? {})}, ${tx.json(t.meta ?? {})})
        on conflict (tool_source_id, name) do update
          set description = excluded.description, input_schema = excluded.input_schema, meta = excluded.meta`;
    }
    await tx`update tool_sources set status = 'ok', last_error = null, last_synced_at = now() where id = ${id}`;
  });
  return { toolCount: list.length };
}

/* ---------- Skills ---------- */

function parseSkillMd(raw: string): { name?: string; description?: string; content: string } {
  const m = raw.match(/^---\s*\n([\s\S]*?)\n---\s*\n?([\s\S]*)$/);
  if (!m) return { content: raw };
  const front = m[1];
  const get = (k: string) => front.match(new RegExp(`^${k}:\\s*(.+)$`, "m"))?.[1]?.trim().replace(/^["']|["']$/g, "");
  return { name: get("name"), description: get("description"), content: m[2].trim() };
}

toolRoutes.get("/projects/:projectId/skills", async (c) => {
  await assertProjectAccess(c, c.req.param("projectId"), "data.view");
  return c.json(
    await sql`select id, name, description, version, has_scripts, updated_at from skills
              where project_id = ${c.req.param("projectId")} order by name`,
  );
});

toolRoutes.post("/projects/:projectId/skills", async (c) => {
  const pid = c.req.param("projectId");
  const teamId = await assertProjectAccess(c, pid, "config.edit");
  const raw = await c.req.json().catch(() => ({}));
  // 支持直接粘贴 SKILL.md 全文
  if (typeof raw.markdown === "string") {
    const parsed = parseSkillMd(raw.markdown);
    raw.name = raw.name || parsed.name;
    raw.description = raw.description || parsed.description;
    raw.content = parsed.content;
  }
  const input = skillInput.safeParse(raw);
  if (!input.success) fail(400, input.error.issues[0]?.message ?? "参数错误");
  const [row] = await sql`
    insert into skills (team_id, project_id, name, description, content)
    values (${teamId}, ${pid}, ${input.data.name}, ${input.data.description}, ${input.data.content})
    on conflict (project_id, name) do nothing returning *`;
  if (!row) fail(409, "同名 skill 已存在");
  return c.json(row, 201);
});

toolRoutes.get("/skills/:id", async (c) => {
  await assertRowAccess(c, "skills", c.req.param("id"), "data.view");
  const [row] = await sql`select * from skills where id = ${c.req.param("id")}`;
  return c.json(row);
});

toolRoutes.put("/skills/:id", async (c) => {
  await assertRowAccess(c, "skills", c.req.param("id"), "config.edit");
  const input = await body(c, skillInput);
  const [row] = await sql`
    update skills set name = ${input.name}, description = ${input.description}, content = ${input.content},
      version = version + 1, updated_at = now()
    where id = ${c.req.param("id")} returning *`;
  return c.json(row);
});

toolRoutes.delete("/skills/:id", async (c) => {
  await assertRowAccess(c, "skills", c.req.param("id"), "config.edit");
  await sql`delete from skills where id = ${c.req.param("id")}`;
  return c.json({ ok: true });
});
