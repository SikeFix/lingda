import { createMiddleware } from "hono/factory";
import { getCookie, setCookie } from "hono/cookie";
import { jwtVerify, SignJWT } from "jose";
import { can, type Permission, type Role } from "@lingda/shared";
import { env } from "../env.js";
import { sql } from "../db.js";
import { fail } from "./http.js";
import type { AppEnv, SessionUser } from "../types.js";

export const SESSION_COOKIE = "ld_session";
const secret = new TextEncoder().encode(env.SESSION_SECRET);

/** 登录成功后写入会话 Cookie（7 天） */
export async function startSession(c: Parameters<typeof setCookie>[0], userId: string) {
  setCookie(c, SESSION_COOKIE, await signSession(userId), {
    httpOnly: true,
    secure: env.PUBLIC_URL.startsWith("https://"),
    sameSite: "Lax",
    path: "/",
    maxAge: 7 * 24 * 3600,
  });
}

/** 只允许站内相对路径作为登录后的跳转地址 */
export function safeNext(next: string | undefined) {
  if (!next || !next.startsWith("/") || next.startsWith("//")) return "/";
  return next;
}

export async function signSession(userId: string): Promise<string> {
  return new SignJWT({})
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(userId)
    .setIssuedAt()
    .setExpirationTime("7d")
    .sign(secret);
}

export async function readSession(token: string | undefined): Promise<SessionUser | null> {
  if (!token) return null;
  try {
    const { payload } = await jwtVerify(token, secret, { algorithms: ["HS256"] });
    if (!payload.sub) return null;
    const [u] = await sql`select id, sso_sub, nickname, avatar, title, is_platform_admin from users where id = ${payload.sub}`;
    if (!u) return null;
    return {
      id: u.id,
      ssoSub: u.sso_sub,
      nickname: u.nickname,
      avatar: u.avatar,
      title: u.title ?? "",
      isPlatformAdmin: u.is_platform_admin,
    };
  } catch {
    return null;
  }
}

/** 要求已登录 */
export const requireUser = createMiddleware<AppEnv>(async (c, next) => {
  const user = await readSession(getCookie(c, SESSION_COOKIE));
  if (!user) fail(401, "未登录");
  c.set("user", user);
  await next();
});

export const requirePlatformAdmin = createMiddleware<AppEnv>(async (c, next) => {
  if (!c.get("user")?.isPlatformAdmin) fail(403, "需要平台管理员权限");
  await next();
});

/** 根据路由参数 :teamId 校验成员身份与权限 */
export function requireTeam(perm: Permission = "data.view") {
  return createMiddleware<AppEnv>(async (c, next) => {
    const teamId = c.req.param("teamId");
    if (!teamId) fail(400, "缺少 teamId");
    await assertTeamAccess(c, teamId, perm);
    await next();
  });
}

/** 根据资源所属团队校验权限，用于 /projects/:projectId 之类的路由 */
export async function assertTeamAccess(c: any, teamId: string, perm: Permission) {
  const user = c.get("user") as SessionUser;
  const [m] = await sql`select role from members where team_id = ${teamId} and user_id = ${user.id}`;
  if (!m) fail(404, "团队不存在或无权访问");
  const role = m.role as Role;
  if (!can(role, perm)) fail(403, "权限不足");
  const projectIds = await memberProjectScope(teamId, user.id, role);
  c.set("team", { teamId, role, projectIds });
  return role;
}

/** 所有者/管理员不受限；其他角色若配置了项目范围，则只能访问这些项目 */
export async function memberProjectScope(teamId: string, userId: string, role: Role): Promise<string[] | null> {
  if (role === "owner" || role === "admin") return null;
  const rows = await sql`select project_id from member_projects where team_id = ${teamId} and user_id = ${userId}`;
  return rows.length ? rows.map((r) => r.project_id as string) : null;
}

function assertProjectInScope(c: any, projectId: string | null | undefined) {
  const scope = (c.get("team") as { projectIds: string[] | null } | undefined)?.projectIds;
  if (scope && projectId && !scope.includes(projectId)) fail(403, "你没有该项目的访问权限");
}

/** 生成 SQL 片段：按成员项目范围过滤（列名默认 project_id） */
export function projectScopeSql(c: any, column = "project_id") {
  const scope = (c.get("team") as { projectIds: string[] | null } | undefined)?.projectIds;
  return scope ? sql`and ${sql.unsafe(column)} = any(${scope}::uuid[])` : sql``;
}

/** 查项目所属团队并校验权限 */
export async function assertProjectAccess(c: any, projectId: string, perm: Permission) {
  const [p] = await sql`select team_id from projects where id = ${projectId}`;
  if (!p) fail(404, "项目不存在");
  await assertTeamAccess(c, p.team_id, perm);
  assertProjectInScope(c, projectId);
  return p.team_id as string;
}

/** 通用：查任意表中某行的 team_id 并校验权限 */
export async function assertRowAccess(c: any, table: string, id: string, perm: Permission) {
  const allowed = new Set([
    "agents",
    "tool_sources",
    "skills",
    "knowledge_bases",
    "documents",
    "channels",
    "conversations",
    "contacts",
    "tickets",
    "provider_credentials",
  ]);
  if (!allowed.has(table)) fail(500, "invalid table");
  const PROJECT_TABLES = new Set(["agents", "tool_sources", "skills", "knowledge_bases", "channels", "conversations", "tickets"]);
  const [row] =
    table === "documents"
      ? await sql`select d.team_id, kb.project_id from documents d join knowledge_bases kb on kb.id = d.knowledge_base_id where d.id = ${id}`
      : PROJECT_TABLES.has(table)
        ? await sql`select team_id, project_id from ${sql(table)} where id = ${id}`
        : await sql`select team_id, null::uuid as project_id from ${sql(table)} where id = ${id}`;
  if (!row || !row.team_id) fail(404, "资源不存在");
  await assertTeamAccess(c, row.team_id, perm);
  assertProjectInScope(c, row.project_id);
  return row.team_id as string;
}
