import fs from "node:fs/promises";
import path from "node:path";
import { Hono } from "hono";
import { z } from "zod";
import { sql } from "../db.js";
import { env } from "../env.js";
import { decrypt, hmacHex, randomToken } from "../lib/crypto.js";
import { body, fail } from "../lib/http.js";
import { audit } from "../lib/audit.js";
import type { AppEnv } from "../types.js";
import { consoleSupportChannel } from "../lib/instance.js";

/** 个人客服形象设置与头像上传（挂载于 /api/v1） */
export const profileRoutes = new Hono<AppEnv>();

const MIME_EXT: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/jpg": "jpg",
  "image/webp": "webp",
  "image/gif": "gif",
};

function isValidAvatarUrl(v: string): boolean {
  if ((v.startsWith("/avatars/") || v.startsWith("/api/public/avatars/")) && !v.includes("..")) return true;
  if (v === "/logo.png" || v.startsWith("data:image/svg+xml")) return true;
  try {
    const u = new URL(v);
    return u.protocol === "https:" || u.protocol === "http:";
  } catch {
    return false;
  }
}

/** 更新当前登录用户的全局客服名字、头衔与头像（可选同步指定团队坐席展示名） */
profileRoutes.patch("/me/profile", async (c) => {
  const user = c.get("user");
  const input = await body(
    c,
    z.object({
      nickname: z.string().trim().min(1, "客服名称不能为空").max(40),
      title: z.string().trim().max(40).default(""),
      avatar: z.string().trim().max(4000).nullable().optional(),
      teamId: z.string().uuid().optional(),
    }),
  );

  let avatarVal = input.avatar === undefined ? user.avatar : input.avatar || null;
  if (avatarVal && !isValidAvatarUrl(avatarVal)) {
    fail(400, "头像链接格式不支持，请上传图片、选择预设头像或填写 http(s) 地址");
  }

  const [updated] = await sql`
    update users
    set nickname = ${input.nickname},
        title = ${input.title},
        avatar = ${avatarVal}
    where id = ${user.id}
    returning id, sso_sub, nickname, avatar, title, is_platform_admin`;
  if (input.teamId) {
    await sql`
      update members
      set display_name = ${input.nickname},
          display_title = ${input.title},
          display_avatar = ${avatarVal}
      where team_id = ${input.teamId} and user_id = ${user.id}`;
  }
  await audit(input.teamId ?? null, user.id, "user.profile.update", user.id, { nickname: input.nickname, title: input.title });
  return c.json(updated);
});

/** 上传头像图片（最大 2MB，PNG/JPG/WebP/GIF） */
profileRoutes.post("/uploads/avatar", async (c) => {
  const parsed = await c.req.parseBody();
  const file = parsed["file"];
  if (!(file instanceof File)) fail(400, "请选择要上传的头像图片");
  if (file.size <= 0 || file.size > 2 * 1024 * 1024) fail(400, "头像文件大小需在 2MB 以内");

  const ext = MIME_EXT[file.type.toLowerCase()];
  if (!ext) fail(400, "仅支持 PNG、JPG、WebP 或 GIF 格式图片");

  const dir = path.join(env.DATA_DIR, "files", "avatars");
  await fs.mkdir(dir, { recursive: true });
  const filename = `${randomToken(12).replace(/[^a-zA-Z0-9_-]/g, "")}.${ext}`;
  const fullPath = path.join(dir, filename);
  const buf = Buffer.from(await file.arrayBuffer());
  await fs.writeFile(fullPath, buf);

  return c.json({ url: `/api/public/avatars/${filename}` }, 201);
});

/** 坐席工作台上传会话图片（最大 5MB，PNG/JPG/WebP/GIF） */
profileRoutes.post("/uploads/chat", async (c) => {
  const parsed = await c.req.parseBody();
  const file = parsed["file"];
  if (!(file instanceof File)) fail(400, "请选择要上传的图片");
  if (file.size <= 0 || file.size > 5 * 1024 * 1024) fail(400, "图片文件大小需在 5MB 以内");

  const ext = MIME_EXT[file.type.toLowerCase()];
  if (!ext) fail(400, "仅支持 PNG、JPG、WebP 或 GIF 格式图片");

  const dir = path.join(env.DATA_DIR, "files", "chat");
  await fs.mkdir(dir, { recursive: true });
  const filename = `${randomToken(12).replace(/[^a-zA-Z0-9_-]/g, "")}.${ext}`;
  const fullPath = path.join(dir, filename);
  const buf = Buffer.from(await file.arrayBuffer());
  await fs.writeFile(fullPath, buf);

  return c.json({ url: `/api/public/files/${filename}`, name: file.name, size: file.size }, 201);
});

/** 为当前已登录的控制台用户签发支持客服浮窗（CONSOLE_SUPPORT_CHANNEL）的身份签名（用于自助查订单/工单） */
profileRoutes.get("/me/support-identity", async (c) => {
  const user = c.get("user");
  if (!consoleSupportChannel) fail(404, "未配置支持客服渠道");
  const [ch] = await sql`
    select public_key, identity_secret_enc
    from channels where public_key = ${consoleSupportChannel} and enabled limit 1`;
  if (!ch || !ch.identity_secret_enc) fail(404, "支持客服渠道未启用");
  const hash = hmacHex(decrypt(ch.identity_secret_enc), user.id);
  return c.json({
    channel: ch.public_key,
    user: {
      id: user.id,
      name: user.nickname || "灵答用户",
      hash,
    },
  });
});
