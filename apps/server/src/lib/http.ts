import type { Context } from "hono";
import { HTTPException } from "hono/http-exception";
import type { ZodSchema, z } from "zod";

export function fail(status: 400 | 401 | 403 | 404 | 409 | 429 | 500 | 501 | 502, message: string): never {
  throw new HTTPException(status, { message });
}

export async function body<T extends ZodSchema>(c: Context, schema: T): Promise<z.infer<T>> {
  let raw: unknown;
  try {
    raw = await c.req.json();
  } catch {
    fail(400, "请求体不是合法 JSON");
  }
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    fail(400, `${first?.path.join(".") || "参数"}: ${first?.message ?? "格式错误"}`);
  }
  return parsed.data;
}

/** SSRF 防护：拒绝回环、内网与云元数据地址 */
export function assertPublicUrl(raw: string) {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    fail(400, "URL 格式错误");
  }
  if (!["http:", "https:"].includes(u.protocol)) fail(400, "只支持 http/https");
  const host = u.hostname.toLowerCase();
  const blocked =
    host === "localhost" ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    /^127\./.test(host) ||
    /^10\./.test(host) ||
    /^192\.168\./.test(host) ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(host) ||
    /^169\.254\./.test(host) ||
    /^0\./.test(host) ||
    host === "::1" ||
    host.startsWith("[");
  if (blocked) fail(400, "不允许访问内网地址");
  return u;
}
