import crypto from "node:crypto";
import { env } from "../env.js";

const key = Buffer.from(env.MASTER_KEY, "hex");

/** AES-256-GCM 加密，输出 base64(iv | tag | ciphertext) */
export function encrypt(plain: string): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const enc = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([iv, tag, enc]).toString("base64");
}

export function decrypt(payload: string | null | undefined): string {
  if (!payload) return "";
  const buf = Buffer.from(payload, "base64");
  const iv = buf.subarray(0, 12);
  const tag = buf.subarray(12, 28);
  const data = buf.subarray(28);
  const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(data), decipher.final()]).toString("utf8");
}

export function encryptJson(value: unknown): string {
  return encrypt(JSON.stringify(value ?? {}));
}

export function decryptJson<T = Record<string, unknown>>(payload: string | null | undefined): T {
  const s = decrypt(payload);
  return (s ? JSON.parse(s) : {}) as T;
}

export function randomToken(bytes = 24): string {
  return crypto.randomBytes(bytes).toString("base64url");
}

export function hmacHex(secret: string, data: string): string {
  return crypto.createHmac("sha256", secret).update(data).digest("hex");
}

export function sha256Hex(data: string): string {
  return crypto.createHash("sha256").update(data).digest("hex");
}

export function safeEqualHex(a: string, b: string): boolean {
  const ba = Buffer.from(a, "hex");
  const bb = Buffer.from(b, "hex");
  return ba.length === bb.length && crypto.timingSafeEqual(ba, bb);
}

/** 把密钥打码显示，例如 sk-Zd****jIl */
export function maskSecret(s: string): string {
  if (!s) return "";
  if (s.length <= 8) return "****";
  return `${s.slice(0, 5)}****${s.slice(-4)}`;
}
