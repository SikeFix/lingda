import fs from "node:fs/promises";
import path from "node:path";
import { Hono } from "hono";
import { z } from "zod";
import { documentInput, knowledgeBaseInput } from "@lingda/shared";
import { sql } from "../db.js";
import { env } from "../env.js";
import { body, fail, assertPublicUrl } from "../lib/http.js";
import { assertProjectAccess, assertRowAccess } from "../lib/auth.js";
import { randomToken } from "../lib/crypto.js";
import { enqueueIngest } from "../queue.js";
import { searchKnowledge } from "../rag/search.js";
import type { AppEnv } from "../types.js";

export const knowledgeRoutes = new Hono<AppEnv>();

const TEXT_EXT = new Set([".txt", ".md", ".markdown", ".csv", ".json", ".html", ".htm"]);
const MAX_UPLOAD = 20 * 1024 * 1024;

knowledgeRoutes.get("/projects/:projectId/knowledge-bases", async (c) => {
  await assertProjectAccess(c, c.req.param("projectId"), "data.view");
  return c.json(
    await sql`
      select k.*, (select count(*)::int from documents d where d.knowledge_base_id = k.id) as document_count
      from knowledge_bases k where k.project_id = ${c.req.param("projectId")} order by k.created_at`,
  );
});

knowledgeRoutes.post("/projects/:projectId/knowledge-bases", async (c) => {
  const pid = c.req.param("projectId");
  const teamId = await assertProjectAccess(c, pid, "config.edit");
  const input = await body(c, knowledgeBaseInput);
  const [row] = await sql`insert into knowledge_bases (team_id, project_id, name, description)
                          values (${teamId}, ${pid}, ${input.name}, ${input.description}) returning *`;
  return c.json(row, 201);
});

knowledgeRoutes.get("/knowledge-bases/:id", async (c) => {
  await assertRowAccess(c, "knowledge_bases", c.req.param("id"), "data.view");
  const [kb] = await sql`select * from knowledge_bases where id = ${c.req.param("id")}`;
  const docs = await sql`
    select id, title, source_type, source_url, status, error, chunk_count,
           sync_interval_hours, last_synced_at, next_sync_at, created_at
    from documents where knowledge_base_id = ${kb.id} order by created_at desc`;
  return c.json({ ...kb, documents: docs });
});

knowledgeRoutes.put("/knowledge-bases/:id", async (c) => {
  await assertRowAccess(c, "knowledge_bases", c.req.param("id"), "config.edit");
  const input = await body(c, knowledgeBaseInput);
  const [row] = await sql`update knowledge_bases set name = ${input.name}, description = ${input.description}
                          where id = ${c.req.param("id")} returning *`;
  return c.json(row);
});

knowledgeRoutes.delete("/knowledge-bases/:id", async (c) => {
  await assertRowAccess(c, "knowledge_bases", c.req.param("id"), "config.edit");
  await sql`delete from knowledge_bases where id = ${c.req.param("id")}`;
  return c.json({ ok: true });
});

/** 添加文本 / 网址 / 问答 */
knowledgeRoutes.post("/knowledge-bases/:id/documents", async (c) => {
  const kbId = c.req.param("id");
  const teamId = await assertRowAccess(c, "knowledge_bases", kbId, "config.edit");
  const input = await body(c, documentInput);
  if (input.sourceType === "url") {
    if (!input.sourceUrl) fail(400, "缺少网址");
    assertPublicUrl(input.sourceUrl);
  } else if (!input.content?.trim()) fail(400, "内容不能为空");
  const syncHours = input.sourceType === "url" ? Number(input.syncIntervalHours ?? 0) : 0;
  const [doc] = await sql`
    insert into documents (team_id, knowledge_base_id, title, source_type, source_url, content, sync_interval_hours, next_sync_at)
    values (
      ${teamId}, ${kbId}, ${input.title}, ${input.sourceType}, ${input.sourceUrl ?? null}, ${input.content ?? null},
      ${syncHours}, ${syncHours > 0 ? sql`now() + make_interval(hours => ${syncHours})` : null}
    )
    returning id, title, status, sync_interval_hours`;
  await enqueueIngest(doc.id);
  return c.json(doc, 201);
});

knowledgeRoutes.post("/knowledge-bases/:id/sync-urls", async (c) => {
  const kbId = c.req.param("id");
  await assertRowAccess(c, "knowledge_bases", kbId, "config.edit");
  const docs = await sql`
    update documents
    set status = 'pending', error = null
    where knowledge_base_id = ${kbId} and source_type = 'url' and status not in ('pending', 'processing')
    returning id`;
  await Promise.all(docs.map((d) => enqueueIngest(d.id)));
  return c.json({ ok: true, count: docs.length });
});

/** 上传文件（当前支持纯文本类文件，PDF/Word 解析在 worker 中逐步补齐） */
knowledgeRoutes.post("/knowledge-bases/:id/upload", async (c) => {
  const kbId = c.req.param("id");
  const teamId = await assertRowAccess(c, "knowledge_bases", kbId, "config.edit");
  const form = await c.req.parseBody();
  const file = form.file;
  if (!(file instanceof File)) fail(400, "缺少文件");
  if (file.size > MAX_UPLOAD) fail(400, "文件不能超过 20MB");
  const ext = path.extname(file.name).toLowerCase();
  const dir = path.join(env.DATA_DIR, "files", teamId);
  await fs.mkdir(dir, { recursive: true });
  const filePath = path.join(dir, `${Date.now()}_${randomToken(6)}${ext}`);
  await fs.writeFile(filePath, Buffer.from(await file.arrayBuffer()));
  const [doc] = await sql`
    insert into documents (team_id, knowledge_base_id, title, source_type, file_path, status, error)
    values (${teamId}, ${kbId}, ${file.name}, 'upload', ${filePath},
            ${TEXT_EXT.has(ext) || ext === ".pdf" || ext === ".docx" ? "pending" : "error"},
            ${TEXT_EXT.has(ext) || ext === ".pdf" || ext === ".docx" ? null : "暂不支持该文件类型"})
    returning id, title, status`;
  if (doc.status === "pending") await enqueueIngest(doc.id);
  return c.json(doc, 201);
});

knowledgeRoutes.get("/documents/:id", async (c) => {
  await assertRowAccess(c, "documents", c.req.param("id"), "data.view");
  const [doc] = await sql`
    select id, knowledge_base_id, title, source_type, source_url, content, status, error, chunk_count,
           sync_interval_hours, last_synced_at, next_sync_at, created_at
    from documents where id = ${c.req.param("id")}`;
  if (!doc) fail(404, "文档不存在");
  const chunks = await sql`
    select id, content, created_at
    from chunks where document_id = ${doc.id}
    order by id limit 200`;
  return c.json({ ...doc, chunks });
});

knowledgeRoutes.put("/documents/:id", async (c) => {
  const id = c.req.param("id");
  await assertRowAccess(c, "documents", id, "config.edit");
  const [existing] = await sql`select id, source_type from documents where id = ${id}`;
  if (!existing) fail(404, "文档不存在");

  const input = await body(
    c,
    z.object({
      title: z.string().trim().min(1).max(160),
      content: z.string().max(200000).optional(),
      sourceUrl: z.string().trim().max(1000).optional(),
      syncIntervalHours: z.number().int().min(0).max(720).optional(),
    }),
  );

  if (existing.source_type === "url") {
    if (!input.sourceUrl) fail(400, "缺少网址");
    assertPublicUrl(input.sourceUrl);
    const syncHours = Number(input.syncIntervalHours ?? 0);
    await sql`
      update documents
      set title = ${input.title},
          source_url = ${input.sourceUrl},
          sync_interval_hours = ${syncHours},
          next_sync_at = ${syncHours > 0 ? sql`now() + make_interval(hours => ${syncHours})` : null},
          status = 'pending',
          error = null
      where id = ${id}`;
  } else {
    if (existing.source_type !== "upload" && !String(input.content ?? "").trim()) fail(400, "内容不能为空");
    await sql`
      update documents
      set title = ${input.title},
          content = coalesce(${input.content ?? null}, content),
          status = 'pending',
          error = null
      where id = ${id}`;
  }
  await enqueueIngest(id);
  return c.json({ ok: true });
});

knowledgeRoutes.post("/documents/:id/reindex", async (c) => {
  await assertRowAccess(c, "documents", c.req.param("id"), "config.edit");
  await sql`update documents set status = 'pending', error = null where id = ${c.req.param("id")}`;
  await enqueueIngest(c.req.param("id"));
  return c.json({ ok: true });
});

knowledgeRoutes.delete("/documents/:id", async (c) => {
  await assertRowAccess(c, "documents", c.req.param("id"), "config.edit");
  const [doc] = await sql`delete from documents where id = ${c.req.param("id")} returning file_path`;
  if (doc?.file_path) await fs.rm(doc.file_path, { force: true });
  return c.json({ ok: true });
});

knowledgeRoutes.post("/knowledge-bases/:id/search", async (c) => {
  await assertRowAccess(c, "knowledge_bases", c.req.param("id"), "data.view");
  const { query } = await body(c, z.object({ query: z.string().min(1).max(500) }));
  return c.json(await searchKnowledge([c.req.param("id")], query, 8));
});
