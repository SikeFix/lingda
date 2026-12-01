import { Hono } from "hono";
import { streamSSE } from "hono/streaming";
import { z } from "zod";
import { sql } from "../db.js";
import { body, fail } from "../lib/http.js";
import { assertProjectAccess, assertRowAccess } from "../lib/auth.js";
import { audit } from "../lib/audit.js";
import { enqueueIngest } from "../queue.js";
import { runAgentTurn } from "../agent/runtime.js";
import { sanitizeLlmError } from "../agent/models.js";
import { completeText, parseJsonLoose } from "../lib/llm-simple.js";
import { clusterGaps } from "../lib/knowledge-gaps.js";
import { buildProjectReport, reportLines, sendProjectReport } from "../lib/reports.js";
import type { AppEnv } from "../types.js";

export const qualityRoutes = new Hono<AppEnv>();

/* ====================================================================
 * 一、客服版本：发布 / 回滚 / 恢复到草稿
 * ==================================================================== */

async function draftSnapshot(agentId: string) {
  const [a] = await sql`select * from agents where id = ${agentId}`;
  if (!a) fail(404, "客服不存在");
  const [tools, skills, kbs] = await Promise.all([
    sql`select tool_source_id from agent_tool_sources where agent_id = ${agentId} order by tool_source_id`,
    sql`select skill_id from agent_skills where agent_id = ${agentId} order by skill_id`,
    sql`select knowledge_base_id from agent_knowledge_bases where agent_id = ${agentId} order by knowledge_base_id`,
  ]);
  return {
    agent: a,
    snapshot: {
      name: a.name,
      system_prompt: a.system_prompt,
      model_credential_id: a.model_credential_id,
      model_id: a.model_id,
      temperature: a.temperature,
      max_tool_calls: a.max_tool_calls,
      welcome_message: a.welcome_message,
      builtin_tools: a.builtin_tools,
      appearance: a.appearance ?? {},
      bindings: {
        toolSourceIds: tools.map((r) => r.tool_source_id as string),
        skillIds: skills.map((r) => r.skill_id as string),
        knowledgeBaseIds: kbs.map((r) => r.knowledge_base_id as string),
      },
    },
  };
}

/** 用于比较草稿与已发布版本是否一致（忽略 key 顺序） */
function stable(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stable).join(",")}]`;
  if (v && typeof v === "object") {
    return `{${Object.keys(v as object)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${stable((v as any)[k])}`)
      .join(",")}}`;
  }
  return JSON.stringify(v ?? null);
}

qualityRoutes.get("/agents/:id/versions", async (c) => {
  const id = c.req.param("id");
  await assertRowAccess(c, "agents", id, "data.view");
  const { agent, snapshot } = await draftSnapshot(id);
  const rows = await sql`
    select v.id, v.version, v.note, v.created_at, v.snapshot, u.nickname as created_by_name
    from agent_versions v left join users u on u.id = v.created_by
    where v.agent_id = ${id} order by v.version desc limit 50`;
  const published = rows.find((r) => r.id === agent.published_version_id);
  const { name: _n, ...draftCmp } = snapshot;
  const pubCmp = published ? (({ name: _pn, ...rest }) => rest)(published.snapshot) : null;
  return c.json({
    publishedVersionId: agent.published_version_id ?? null,
    hasUnpublishedChanges: pubCmp ? stable(draftCmp) !== stable(pubCmp) : true,
    draft: snapshot,
    versions: rows.map((r) => ({ ...r, is_published: r.id === agent.published_version_id })),
  });
});

qualityRoutes.post("/agents/:id/publish", async (c) => {
  const id = c.req.param("id");
  const teamId = await assertRowAccess(c, "agents", id, "config.edit");
  const input = await body(c, z.object({ note: z.string().trim().max(200).default("") }));
  const { snapshot } = await draftSnapshot(id);
  const user = c.get("user");
  const ver = await sql.begin(async (tx) => {
    const [{ next }] = await tx`select coalesce(max(version), 0) + 1 as next from agent_versions where agent_id = ${id}`;
    const [v] = await tx`
      insert into agent_versions (team_id, agent_id, version, snapshot, note, created_by)
      values (${teamId}, ${id}, ${next}, ${tx.json(snapshot as any)}, ${input.note}, ${user.id})
      returning id, version, note, created_at`;
    await tx`update agents set published_version_id = ${v.id}, status = 'published', updated_at = now() where id = ${id}`;
    return v;
  });
  await audit(teamId, user.id, "agent.publish", id, { version: ver.version, note: input.note });
  return c.json(ver, 201);
});

qualityRoutes.post("/agents/:id/versions/:vid/rollback", async (c) => {
  const id = c.req.param("id");
  const vid = c.req.param("vid");
  const teamId = await assertRowAccess(c, "agents", id, "config.edit");
  const [v] = await sql`select id, version from agent_versions where id = ${vid} and agent_id = ${id}`;
  if (!v) fail(404, "版本不存在");
  await sql`update agents set published_version_id = ${v.id}, status = 'published', updated_at = now() where id = ${id}`;
  await audit(teamId, c.get("user").id, "agent.rollback", id, { version: v.version });
  return c.json({ ok: true, version: v.version });
});

/** 把某个历史版本恢复到草稿（继续编辑），不影响线上 */
qualityRoutes.post("/agents/:id/versions/:vid/restore", async (c) => {
  const id = c.req.param("id");
  const vid = c.req.param("vid");
  const teamId = await assertRowAccess(c, "agents", id, "config.edit");
  const [v] = await sql`select version, snapshot from agent_versions where id = ${vid} and agent_id = ${id}`;
  if (!v) fail(404, "版本不存在");
  const s = v.snapshot as any;
  const [{ project_id }] = await sql`select project_id from agents where id = ${id}`;
  await sql.begin(async (tx) => {
    await tx`
      update agents set system_prompt = ${s.system_prompt ?? ""}, model_credential_id = ${s.model_credential_id ?? null},
        model_id = ${s.model_id ?? null}, temperature = ${s.temperature ?? 0.3}, max_tool_calls = ${s.max_tool_calls ?? 8},
        welcome_message = ${s.welcome_message ?? ""}, builtin_tools = ${tx.json(s.builtin_tools ?? [])},
        appearance = ${tx.json(s.appearance ?? {})}, updated_at = now()
      where id = ${id}`;
    const b = s.bindings ?? {};
    await tx`delete from agent_tool_sources where agent_id = ${id}`;
    await tx`delete from agent_skills where agent_id = ${id}`;
    await tx`delete from agent_knowledge_bases where agent_id = ${id}`;
    if (b.toolSourceIds?.length)
      await tx`insert into agent_tool_sources (agent_id, tool_source_id)
               select ${id}, id from tool_sources where project_id = ${project_id} and id = any(${b.toolSourceIds}::uuid[])`;
    if (b.skillIds?.length)
      await tx`insert into agent_skills (agent_id, skill_id)
               select ${id}, id from skills where project_id = ${project_id} and id = any(${b.skillIds}::uuid[])`;
    if (b.knowledgeBaseIds?.length)
      await tx`insert into agent_knowledge_bases (agent_id, knowledge_base_id)
               select ${id}, id from knowledge_bases where project_id = ${project_id} and id = any(${b.knowledgeBaseIds}::uuid[])`;
  });
  await audit(teamId, c.get("user").id, "agent.restore_draft", id, { version: v.version });
  return c.json({ ok: true });
});

/* ====================================================================
 * 二、回归测试集
 * ==================================================================== */

const caseInput = z.object({
  question: z.string().trim().min(1).max(1000),
  expected: z.string().trim().max(2000).default(""),
});

qualityRoutes.get("/agents/:id/test-cases", async (c) => {
  const id = c.req.param("id");
  await assertRowAccess(c, "agents", id, "data.view");
  const [cases, runs] = await Promise.all([
    sql`select id, question, expected, created_at from agent_test_cases where agent_id = ${id} order by created_at`,
    sql`select r.id, r.target, r.total, r.passed, r.results, r.created_at, u.nickname as created_by_name
        from agent_test_runs r left join users u on u.id = r.created_by
        where r.agent_id = ${id} order by r.created_at desc limit 10`,
  ]);
  return c.json({ cases, runs });
});

qualityRoutes.post("/agents/:id/test-cases", async (c) => {
  const id = c.req.param("id");
  const teamId = await assertRowAccess(c, "agents", id, "config.edit");
  const input = await body(c, z.object({ cases: z.array(caseInput).min(1).max(50) }));
  const [{ count }] = await sql`select count(*)::int as count from agent_test_cases where agent_id = ${id}`;
  if (count + input.cases.length > 100) fail(400, "每个客服最多 100 条测试用例");
  const rows = await sql`
    insert into agent_test_cases ${sql(
      input.cases.map((x) => ({ team_id: teamId, agent_id: id, question: x.question, expected: x.expected })),
    )}
    returning id, question, expected, created_at`;
  return c.json(rows, 201);
});

qualityRoutes.put("/test-cases/:cid", async (c) => {
  const cid = c.req.param("cid");
  const [row] = await sql`select agent_id from agent_test_cases where id = ${cid}`;
  if (!row) fail(404, "用例不存在");
  await assertRowAccess(c, "agents", row.agent_id, "config.edit");
  const input = await body(c, caseInput);
  const [u] = await sql`update agent_test_cases set question = ${input.question}, expected = ${input.expected}
                        where id = ${cid} returning id, question, expected, created_at`;
  return c.json(u);
});

qualityRoutes.delete("/test-cases/:cid", async (c) => {
  const cid = c.req.param("cid");
  const [row] = await sql`select agent_id from agent_test_cases where id = ${cid}`;
  if (!row) fail(404, "用例不存在");
  await assertRowAccess(c, "agents", row.agent_id, "config.edit");
  await sql`delete from agent_test_cases where id = ${cid}`;
  return c.json({ ok: true });
});

const JUDGE_SYSTEM = `你是客服回答质量评审员。给定访客问题、期望要点和客服的实际回答，判断实际回答是否覆盖了期望要点且没有与要点矛盾。
没有给出期望要点时，判断回答是否切题、礼貌、没有编造。
只输出 JSON：{"pass": true 或 false, "reason": "一句话中文理由"}`;

/** 运行回归测试（SSE 推送进度）。target = draft 或某个版本 id */
qualityRoutes.post("/agents/:id/test-runs", async (c) => {
  const id = c.req.param("id");
  const teamId = await assertRowAccess(c, "agents", id, "config.edit");
  const input = await body(c, z.object({ target: z.string().default("draft") }));
  const [agent] = await sql`select project_id from agents where id = ${id}`;
  let versionId: string | null = null;
  if (input.target !== "draft") {
    const [v] = await sql`select id from agent_versions where id = ${input.target} and agent_id = ${id}`;
    if (!v) fail(404, "版本不存在");
    versionId = v.id;
  }
  const cases = await sql`select id, question, expected from agent_test_cases where agent_id = ${id} order by created_at limit 30`;
  if (!cases.length) fail(400, "请先添加测试用例");
  const user = c.get("user");

  return streamSSE(c, async (stream) => {
    const results: any[] = [];
    let passed = 0;
    for (let i = 0; i < cases.length; i++) {
      if (c.req.raw.signal.aborted) return;
      const tc = cases[i];
      let answer = "";
      let verdict: { pass: boolean; reason: string } = { pass: false, reason: "" };
      try {
        const r = await runAgentTurn({
          agentId: id,
          conversationId: null,
          text: tc.question,
          history: [],
          useDraft: !versionId,
          versionId,
          emit: () => {},
          signal: c.req.raw.signal,
        });
        answer = r.reply.trim();
        const judged = await completeText({
          teamId,
          projectId: agent.project_id,
          system: JUDGE_SYSTEM,
          prompt: `访客问题：${tc.question}\n\n期望要点：${tc.expected || "（未填写）"}\n\n客服实际回答：${answer || "（空）"}`,
          temperature: 0,
          maxTokens: 200,
          usageMeta: { testRun: true, agentId: id },
        });
        const j = parseJsonLoose<{ pass?: boolean; reason?: string }>(judged);
        verdict = { pass: Boolean(j?.pass), reason: String(j?.reason ?? judged).slice(0, 200) };
      } catch (e: any) {
        verdict = { pass: false, reason: `运行失败：${sanitizeLlmError(e, "console")}` };
      }
      if (verdict.pass) passed++;
      const item = { caseId: tc.id, question: tc.question, expected: tc.expected, answer, ...verdict };
      results.push(item);
      await stream.writeSSE({ event: "case", data: JSON.stringify({ index: i, total: cases.length, ...item }) });
    }
    const [run] = await sql`
      insert into agent_test_runs (team_id, agent_id, target, total, passed, results, created_by)
      values (${teamId}, ${id}, ${versionId ?? "draft"}, ${cases.length}, ${passed}, ${sql.json(results)}, ${user.id})
      returning id, target, total, passed, created_at`;
    await stream.writeSSE({ event: "done", data: JSON.stringify(run) });
  });
});

/* ====================================================================
 * 三、知识盲区
 * ==================================================================== */

async function pickOrCreateKb(teamId: string, pid: string, kbId?: string) {
  if (kbId) {
    const [kb] = await sql`select id from knowledge_bases where id = ${kbId} and project_id = ${pid}`;
    if (!kb) fail(404, "知识库不存在");
    return kb.id as string;
  }
  const [kb] = await sql`select id from knowledge_bases where project_id = ${pid} order by created_at asc limit 1`;
  if (kb) return kb.id as string;
  const [created] = await sql`
    insert into knowledge_bases (team_id, project_id, name, description)
    values (${teamId}, ${pid}, '默认知识库', '由知识盲区与客服沉淀自动创建') returning id`;
  return created.id as string;
}

qualityRoutes.get("/projects/:projectId/knowledge-gaps", async (c) => {
  const pid = c.req.param("projectId");
  await assertProjectAccess(c, pid, "data.view");
  const status = (["pending", "resolved", "dismissed"] as const).find((s) => s === c.req.query("status")) ?? "pending";
  const days = Math.max(1, Math.min(90, Number(c.req.query("days") ?? 30) || 30));
  const [counts] = await sql`
    select
      count(*) filter (where status = 'pending')::int as pending,
      count(*) filter (where status = 'resolved')::int as resolved,
      count(*) filter (where status = 'dismissed')::int as dismissed
    from knowledge_gaps where project_id = ${pid} and created_at >= now() - make_interval(days => ${days})`;
  const rows = await sql`
    select g.id, g.question, g.reply, g.reason, g.conversation_id, g.created_at, a.name as agent_name
    from knowledge_gaps g left join agents a on a.id = g.agent_id
    where g.project_id = ${pid} and g.status = ${status} and g.created_at >= now() - make_interval(days => ${days})
    order by g.id desc limit 800`;
  const clusters = clusterGaps(rows.map((r) => ({ ...r, id: String(r.id), created_at: new Date(r.created_at).toISOString() })) as any);
  return c.json({ counts, clusters: clusters.slice(0, 100) });
});

qualityRoutes.post("/projects/:projectId/knowledge-gaps/draft", async (c) => {
  const pid = c.req.param("projectId");
  const teamId = await assertProjectAccess(c, pid, "config.edit");
  const input = await body(c, z.object({ ids: z.array(z.string().regex(/^\d+$/)).min(1).max(50) }));
  const rows = await sql`select question, reply from knowledge_gaps where project_id = ${pid} and id = any(${input.ids}::bigint[]) limit 10`;
  if (!rows.length) fail(404, "问题不存在");
  const [proj] = await sql`select name, description from projects where id = ${pid}`;
  const out = await completeText({
    teamId,
    projectId: pid,
    system:
      "你是企业客服知识库编辑。根据访客的一组相似提问，整理出一条标准 FAQ。答案部分不要编造具体价格、政策或数据，未知处用【待补充：xxx】标出，方便运营人员补全。只输出 JSON：{\"question\": \"标准问题\", \"answer\": \"答案草稿\"}",
    prompt: `产品：${proj?.name ?? ""} ${proj?.description ?? ""}\n\n访客提问：\n${rows.map((r, i) => `${i + 1}. ${r.question}`).join("\n")}\n\nAI 当时的回答（可能不准确）：\n${rows[0].reply.slice(0, 600)}`,
    temperature: 0.3,
    maxTokens: 600,
    usageMeta: { gapDraft: true },
  }).catch((e) => fail(502, sanitizeLlmError(e, "console")));
  const j = parseJsonLoose<{ question?: string; answer?: string }>(out as string);
  return c.json({ question: j?.question ?? rows[0].question, answer: j?.answer ?? String(out) });
});

qualityRoutes.post("/projects/:projectId/knowledge-gaps/resolve", async (c) => {
  const pid = c.req.param("projectId");
  const teamId = await assertProjectAccess(c, pid, "config.edit");
  const input = await body(
    c,
    z.object({
      ids: z.array(z.string().regex(/^\d+$/)).min(1).max(500),
      action: z.enum(["faq", "dismiss"]),
      knowledgeBaseId: z.string().uuid().optional(),
      question: z.string().trim().max(500).optional(),
      answer: z.string().trim().max(10000).optional(),
    }),
  );
  if (input.action === "dismiss") {
    await sql`update knowledge_gaps set status = 'dismissed', resolved_at = now()
              where project_id = ${pid} and id = any(${input.ids}::bigint[])`;
    return c.json({ ok: true });
  }
  if (!input.question || !input.answer) fail(400, "请填写标准问题与答案");
  const kbId = await pickOrCreateKb(teamId, pid, input.knowledgeBaseId);
  const [doc] = await sql`
    insert into documents (team_id, knowledge_base_id, title, source_type, content)
    values (${teamId}, ${kbId}, ${input.question.slice(0, 120)}, 'qa', ${`Q: ${input.question}\n\nA: ${input.answer}`})
    returning id`;
  await enqueueIngest(doc.id);
  await sql`update knowledge_gaps set status = 'resolved', resolved_at = now(), faq_document_id = ${doc.id}
            where project_id = ${pid} and id = any(${input.ids}::bigint[])`;
  await audit(teamId, c.get("user").id, "knowledge_gap.resolve", pid, { count: input.ids.length, documentId: doc.id });
  return c.json({ ok: true, documentId: doc.id });
});

/** 把盲区问题加入某个客服的回归测试集 */
qualityRoutes.post("/projects/:projectId/knowledge-gaps/to-tests", async (c) => {
  const pid = c.req.param("projectId");
  const teamId = await assertProjectAccess(c, pid, "config.edit");
  const input = await body(
    c,
    z.object({ agentId: z.string().uuid(), question: z.string().trim().min(1).max(1000), expected: z.string().trim().max(2000).default("") }),
  );
  const [a] = await sql`select id from agents where id = ${input.agentId} and project_id = ${pid}`;
  if (!a) fail(404, "客服不存在");
  const [row] = await sql`
    insert into agent_test_cases (team_id, agent_id, question, expected)
    values (${teamId}, ${a.id}, ${input.question}, ${input.expected}) returning id`;
  return c.json(row, 201);
});

/* ====================================================================
 * 四、运营报告与隐私设置
 * ==================================================================== */

qualityRoutes.get("/projects/:projectId/report", async (c) => {
  const pid = c.req.param("projectId");
  await assertProjectAccess(c, pid, "data.view");
  const days = Number(c.req.query("days") ?? 7) === 1 ? 1 : Math.max(1, Math.min(31, Number(c.req.query("days") ?? 7) || 7));
  const r = await buildProjectReport(pid, days);
  if (!r) fail(404, "项目不存在");
  const [proj] = await sql`select settings from projects where id = ${pid}`;
  return c.json({ report: r, lines: reportLines(r!), settings: proj?.settings?.reports ?? {} });
});

qualityRoutes.put("/projects/:projectId/settings/reports", async (c) => {
  const pid = c.req.param("projectId");
  const teamId = await assertProjectAccess(c, pid, "config.edit");
  const input = await body(
    c,
    z.object({
      daily: z.boolean().default(false),
      weekly: z.boolean().default(false),
      hour: z.number().int().min(0).max(23).default(9),
      webhookUrl: z.string().trim().max(500).default(""),
    }),
  );
  await sql`update projects set settings = coalesce(settings, '{}'::jsonb) || jsonb_build_object('reports', ${sql.json(input as any)}::jsonb),
            updated_at = now() where id = ${pid}`;
  await audit(teamId, c.get("user").id, "project.reports", pid, { daily: input.daily, weekly: input.weekly, hour: input.hour });
  return c.json({ ok: true });
});

qualityRoutes.post("/projects/:projectId/report/send", async (c) => {
  const pid = c.req.param("projectId");
  await assertProjectAccess(c, pid, "config.edit");
  const input = await body(c, z.object({ days: z.number().int().min(1).max(31).default(7), webhookUrl: z.string().trim().max(500).optional() }));
  try {
    await sendProjectReport(pid, input.days, input.webhookUrl);
  } catch (e: any) {
    fail(400, e?.message ?? "发送失败");
  }
  return c.json({ ok: true });
});

qualityRoutes.put("/projects/:projectId/settings/privacy", async (c) => {
  const pid = c.req.param("projectId");
  const teamId = await assertProjectAccess(c, pid, "config.edit");
  const input = await body(c, z.object({ maskPII: z.boolean() }));
  await sql`update projects set settings = coalesce(settings, '{}'::jsonb) || jsonb_build_object('privacy', ${sql.json(input as any)}::jsonb),
            updated_at = now() where id = ${pid}`;
  await audit(teamId, c.get("user").id, "project.privacy", pid, input);
  return c.json({ ok: true });
});
