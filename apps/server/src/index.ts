import fs from "node:fs";
import path from "node:path";
import { serve } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { logger } from "hono/logger";
import { secureHeaders } from "hono/secure-headers";
import { cors } from "hono/cors";
import { env } from "./env.js";
import { migrate, sql } from "./db.js";
import { seed } from "./seed.js";
import { requireUser } from "./lib/auth.js";
import { authRoutes } from "./routes/auth.js";
import { teamRoutes } from "./routes/teams.js";
import { invitationRoutes } from "./routes/invitations.js";
import { adminProviderRoutes, teamProviderRoutes } from "./routes/providers.js";
import { projectRoutes } from "./routes/projects.js";
import { toolRoutes } from "./routes/tools.js";
import { knowledgeRoutes } from "./routes/knowledge.js";
import { channelRoutes } from "./routes/channels.js";
import { publicRoutes } from "./routes/public.js";
import { adminRoutes } from "./routes/admin.js";
import { wechatRoutes } from "./routes/wechat.js";
import { emailChannelRoutes } from "./routes/email-inbound.js";
import { qualityRoutes } from "./routes/quality.js";
import { billingRoutes } from "./billing/routes.js";
import { extensions } from "./ext/index.js";
import { copilotRoutes } from "./routes/copilot.js";
import { deskRoutes } from "./routes/desk.js";
import { openApiRoutes } from "./routes/open-api.js";
import { profileRoutes } from "./routes/profile.js";
import { redis } from "./queue.js";
import type { AppEnv } from "./types.js";

const app = new Hono<AppEnv>();

app.use("*", logger());
app.use("/api/*", secureHeaders());

app.get("/api/health", async (c) => {
  await sql`select 1`;
  await redis.ping();
  return c.json({ ok: true, name: "lingda", time: new Date().toISOString() });
});

/* ---------- 公开接口 ---------- */
// 扩展先挂载，可覆盖 /api/auth/login 等默认路由（第三方登录、支付回调）
for (const ext of extensions) ext.mountPublic?.(app);
app.route("/api/auth", authRoutes);
app.use("/api/public/*", cors({ origin: (o) => o ?? "*", allowHeaders: ["Content-Type", "Authorization"], maxAge: 600 }));
app.route("/api/public", publicRoutes);
app.route("/api/channels", wechatRoutes);
app.route("/api/channels", emailChannelRoutes);
app.route("/api/open/v1", openApiRoutes);

/* ---------- 需登录接口 ---------- */
const v1 = new Hono<AppEnv>();
v1.use("*", requireUser);
v1.route("/teams", teamRoutes);
v1.route("/teams", teamProviderRoutes);
v1.route("/teams", deskRoutes);
v1.route("/", profileRoutes);
v1.route("/invitations", invitationRoutes);
v1.route("/", projectRoutes);
v1.route("/", toolRoutes);
v1.route("/", knowledgeRoutes);
v1.route("/", channelRoutes);
v1.route("/", copilotRoutes);
v1.route("/", qualityRoutes);
for (const ext of extensions) ext.mountApi?.(v1);
v1.route("/billing", billingRoutes);
v1.route("/admin", adminRoutes);
v1.route("/admin/providers", adminProviderRoutes);
v1.all("/sandbox/*", (c) => c.json({ error: "沙箱模块尚未开放" }, 501));
app.route("/api/v1", v1);

app.all("/api/*", (c) => c.json({ error: "Not Found" }, 404));

/* ---------- 静态资源：Widget 与后台 SPA ---------- */
const widgetDist = path.resolve(env.WIDGET_DIST);
const consoleDist = path.resolve(env.CONSOLE_DIST);
const chatHtml = () => fs.readFileSync(path.join(widgetDist, "chat.html"), "utf8");

app.use("/assets/*", async (c, next) => {
  await next();
  if (c.res.ok) c.res.headers.set("Cache-Control", "public, max-age=31536000, immutable");
});
app.use("/avatars/*", async (c, next) => {
  await next();
  if (c.res.ok) c.res.headers.set("Cache-Control", "public, max-age=604800");
});
app.use("/logo.png", async (c, next) => {
  await next();
  if (c.res.ok) c.res.headers.set("Cache-Control", "public, max-age=604800");
});
app.use("/favicon.png", async (c, next) => {
  await next();
  if (c.res.ok) c.res.headers.set("Cache-Control", "public, max-age=604800");
});
app.use("/og-cover.png", async (c, next) => {
  await next();
  if (c.res.ok) c.res.headers.set("Cache-Control", "public, max-age=604800");
});
for (const seoPath of ["/robots.txt", "/sitemap.xml", "/llms.txt", "/site.webmanifest"]) {
  app.use(seoPath, async (c, next) => {
    await next();
    if (c.res.ok) c.res.headers.set("Cache-Control", "public, max-age=3600");
  });
}

// 公开网页与 SPA 页面安全响应头；/c/:key 访客浮窗需允许嵌入任意官网 iframe
app.use("*", async (c, next) => {
  await next();
  if (c.req.path.startsWith("/api/")) return;
  c.res.headers.set("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
  c.res.headers.set("X-Content-Type-Options", "nosniff");
  c.res.headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
  c.res.headers.set("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
  if (!c.req.path.startsWith("/c/")) {
    c.res.headers.set("X-Frame-Options", "SAMEORIGIN");
  }
});
app.use("/widget.js", async (c, next) => {
  await next();
  if (c.res.ok) c.res.headers.set("Cache-Control", "public, max-age=300");
});
app.use("/chat.js", async (c, next) => {
  await next();
  if (c.res.ok) c.res.headers.set("Cache-Control", "public, max-age=300");
});

const SEO_BASE = env.PUBLIC_URL.replace(/\/+$/, "");
const escapeHtmlAttr = (v: string) => v.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

function resolveRouteSeo(pathname: string): { title: string; description: string; robots: string; canonicalPath: string } | null {
  if (pathname === "/docs") {
    return {
      title: "开发者接入中心 · 灵答 LingDa — 网页浮窗 SDK、MCP 与 OpenAPI 文档",
      description:
        "灵答 LingDa 官方开发者文档：涵盖一行脚本接入多语言网页浮窗、HMAC-SHA256 访客身份验签、远程 MCP Server、OpenAPI 3.0 业务接口、Agent Skills、运营 Webhook 与 Docker 私有化部署。",
      robots: "index, follow, max-image-preview:large, max-snippet:-1",
      canonicalPath: "/docs",
    };
  }
  if (pathname === "/terms") {
    return {
      title: "用户服务协议 · 灵答 LingDa",
      description: "灵答 LingDa 企业级 AI 客服与业务 Agent 平台用户服务协议、计费与开票说明及安全合规条款。",
      robots: "index, follow",
      canonicalPath: "/terms",
    };
  }
  if (pathname === "/privacy") {
    return {
      title: "隐私保护政策 · 灵答 LingDa",
      description: "灵答 LingDa 隐私保护政策：说明数据收集范围、AES-256-GCM 凭据加密、多租户隔离与 SSRF 安全防护机制。",
      robots: "index, follow",
      canonicalPath: "/privacy",
    };
  }
  if (
    pathname === "/login" ||
    pathname === "/onboarding" ||
    pathname === "/console" ||
    pathname === "/desk" ||
    pathname.startsWith("/invite/") ||
    pathname.startsWith("/t/") ||
    pathname.startsWith("/admin")
  ) {
    return {
      title: "灵答 LingDa · 控制台与客服工作台",
      description: "灵答 LingDa 企业多租户管理控制台与人工坐席协同工作台。",
      robots: "noindex, nofollow",
      canonicalPath: pathname,
    };
  }
  return null;
}

function applyRouteSeo(html: string, pathname: string): string {
  const meta = resolveRouteSeo(pathname);
  if (!meta) return html;
  const safeTitle = escapeHtmlAttr(meta.title);
  const safeDesc = escapeHtmlAttr(meta.description);
  const safeRobots = escapeHtmlAttr(meta.robots);
  const safeUrl = escapeHtmlAttr(`${SEO_BASE}${meta.canonicalPath === "/" ? "/" : meta.canonicalPath}`);
  return html
    .replace(/<title>[\s\S]*?<\/title>/i, `<title>${safeTitle}</title>`)
    .replace(/<meta\s+name="description"\s+content="[^"]*"\s*\/?>/i, `<meta name="description" content="${safeDesc}" />`)
    .replace(/<meta\s+name="robots"\s+content="[^"]*"\s*\/?>/i, `<meta name="robots" content="${safeRobots}" />`)
    .replace(/<link\s+rel="canonical"\s+href="[^"]*"\s*\/?>/i, `<link rel="canonical" href="${safeUrl}" />`)
    .replace(/<meta\s+property="og:url"\s+content="[^"]*"\s*\/?>/i, `<meta property="og:url" content="${safeUrl}" />`)
    .replace(/<meta\s+property="og:title"\s+content="[^"]*"\s*\/?>/i, `<meta property="og:title" content="${safeTitle}" />`)
    .replace(/<meta\s+property="og:description"\s+content="[^"]*"\s*\/?>/i, `<meta property="og:description" content="${safeDesc}" />`)
    .replace(/<meta\s+name="twitter:title"\s+content="[^"]*"\s*\/?>/i, `<meta name="twitter:title" content="${safeTitle}" />`)
    .replace(/<meta\s+name="twitter:description"\s+content="[^"]*"\s*\/?>/i, `<meta name="twitter:description" content="${safeDesc}" />`);
}

app.get("/widget.js", serveStatic({ root: path.relative(process.cwd(), widgetDist), path: "widget.js" }));
app.get("/chat.js", serveStatic({ root: path.relative(process.cwd(), widgetDist), path: "chat.js" }));
app.get("/c/:key", (c) => c.html(chatHtml()));
app.use("/*", serveStatic({ root: path.relative(process.cwd(), consoleDist) }));
app.get("*", (c) => {
  const index = path.join(consoleDist, "index.html");
  if (!fs.existsSync(index)) return c.text("console not built", 503);
  const pathname = new URL(c.req.url).pathname;
  return c.html(applyRouteSeo(fs.readFileSync(index, "utf8"), pathname));
});

app.onError((err, c) => {
  if (err instanceof HTTPException) return c.json({ error: err.message }, err.status);
  console.error(err);
  return c.json({ error: "服务器内部错误" }, 500);
});

await migrate();
await seed();

serve({ fetch: app.fetch, port: env.PORT, hostname: "0.0.0.0" }, (info) => {
  console.log(`[lingda] listening on :${info.port}`);
});

const shutdown = async () => {
  await sql.end({ timeout: 5 });
  process.exit(0);
};
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
