import { Hono } from "hono";
import { deleteCookie, getCookie } from "hono/cookie";
import { z } from "zod";
import { env } from "../env.js";
import { sql } from "../db.js";
import { hashPassword, verifyPassword } from "../lib/password.js";
import { body, fail } from "../lib/http.js";
import { authMode, authProvider, billingEnabled, consoleSupportChannel, homepage } from "../lib/instance.js";
import { rateLimit } from "../queue.js";
import { readSession, safeNext, SESSION_COOKIE, startSession } from "../lib/auth.js";

/** 登录：开源版使用本地邮箱 + 密码；第三方 OAuth 登录由扩展挂载 /api/auth/login 与 /callback */
export const authRoutes = new Hono();

/** 公开给前端的实例配置（登录页据此显示邮箱密码表单或第三方登录按钮） */
async function authConfig() {
  let allowSignup = env.ALLOW_SIGNUP === "true";
  let needsSetup = false;
  if (authMode === "local") {
    const [{ count }] = await sql`select count(*)::int as count from users`;
    needsSetup = count === 0;
    allowSignup = allowSignup || needsSetup;
  }
  return {
    mode: authMode,
    providerName: authProvider?.providerName ?? null,
    allowSignup,
    needsSetup,
    billing: billingEnabled,
    supportChannel: consoleSupportChannel,
    homepage,
  };
}

function clientIp(c: any): string {
  return (
    c.req.header("eo-connecting-ip")?.trim() ||
    c.req.header("x-forwarded-for")?.split(",")[0]?.trim() ||
    c.req.header("x-real-ip")?.trim() ||
    "unknown"
  );
}

authRoutes.get("/config", async (c) => c.json(await authConfig()));

/* ---------- 本地邮箱 + 密码登录（自部署） ---------- */

const emailSchema = z.string().trim().toLowerCase().email("邮箱格式不正确").max(200);

authRoutes.post("/local/register", async (c) => {
  if (authMode !== "local") fail(400, "当前实例使用第三方登录，不支持邮箱注册");
  const input = await body(
    c,
    z.object({
      email: emailSchema,
      password: z.string().min(8, "密码至少 8 位").max(200),
      nickname: z.string().trim().max(40).optional(),
      invite: z.string().max(100).optional(),
    }),
  );
  if (!(await rateLimit(`auth:register:${clientIp(c)}`, 10, 3600))) fail(429, "注册过于频繁，请稍后再试");

  const cfg = await authConfig();
  if (!cfg.allowSignup) {
    // 未开放注册时，持有效邀请链接的人仍可注册
    const [inv] = input.invite
      ? await sql`select 1 from invitations where code = ${input.invite} and expires_at > now() and used_count < max_uses`
      : [];
    if (!inv) fail(403, "本实例未开放注册，请向管理员索取邀请链接");
  }

  const passwordHash = await hashPassword(input.password);
  const nickname = input.nickname || input.email.split("@")[0];
  // 第一个注册的用户自动成为平台管理员
  const [user] = await sql`
    insert into users (sso_sub, email, password_hash, nickname, is_platform_admin, last_login_at)
    select ${"local:" + input.email}, ${input.email}, ${passwordHash}, ${nickname},
           not exists (select 1 from users), now()
    on conflict do nothing
    returning id`;
  if (!user) fail(409, "该邮箱已注册，请直接登录");
  await startSession(c, user.id);
  return c.json({ ok: true });
});

authRoutes.post("/local/login", async (c) => {
  if (authMode !== "local") fail(400, "当前实例使用第三方登录");
  const input = await body(c, z.object({ email: emailSchema, password: z.string().max(200) }));
  const okIp = await rateLimit(`auth:login:ip:${clientIp(c)}`, 30, 900);
  const okEmail = await rateLimit(`auth:login:email:${input.email}`, 10, 900);
  if (!okIp || !okEmail) fail(429, "尝试次数过多，请 15 分钟后再试");

  const [u] = await sql`select id, password_hash from users where lower(email) = ${input.email}`;
  // 用户不存在时也做一次哈希，避免通过响应时间探测邮箱是否注册
  const ok = await verifyPassword(input.password, u?.password_hash ?? null);
  if (!u || !ok) fail(401, "邮箱或密码错误");
  await sql`update users set last_login_at = now() where id = ${u.id}`;
  await startSession(c, u.id);
  return c.json({ ok: true });
});

authRoutes.post("/local/password", async (c) => {
  if (authMode !== "local") fail(400, "当前实例使用第三方登录");
  const me = await readSession(getCookie(c, SESSION_COOKIE));
  if (!me) fail(401, "未登录");
  const input = await body(
    c,
    z.object({ current: z.string().max(200), password: z.string().min(8, "新密码至少 8 位").max(200) }),
  );
  if (!(await rateLimit(`auth:pwd:${me.id}`, 10, 900))) fail(429, "尝试次数过多，请稍后再试");
  const [u] = await sql`select password_hash from users where id = ${me.id}`;
  if (!(await verifyPassword(input.current, u?.password_hash ?? null))) fail(400, "当前密码不正确");
  await sql`update users set password_hash = ${await hashPassword(input.password)} where id = ${me.id}`;
  return c.json({ ok: true });
});

/* ---------- 第三方登录由扩展提供（src/ext），未配置时回到登录页 ---------- */

authRoutes.get("/login", (c) => c.redirect(`/login?next=${encodeURIComponent(safeNext(c.req.query("next")))}`));
authRoutes.get("/callback", (c) => c.redirect("/login"));

authRoutes.get("/me", async (c) => {
  const user = await readSession(getCookie(c, SESSION_COOKIE));
  if (!user) return c.json({ user: null, teams: [], auth: await authConfig() });
  const teams = await sql`
    select t.id, t.name, t.plan, m.role, m.display_name, m.display_avatar, m.display_title
    from members m join teams t on t.id = m.team_id
    where m.user_id = ${user.id}
    order by t.created_at`;
  return c.json({ user, teams, auth: await authConfig() });
});

authRoutes.post("/logout", (c) => {
  deleteCookie(c, SESSION_COOKIE, { path: "/" });
  return c.json({ ok: true, logoutUrl: authProvider?.logoutUrl?.() ?? null });
});
