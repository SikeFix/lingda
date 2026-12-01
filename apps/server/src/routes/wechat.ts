import { Hono } from "hono";
import crypto from "node:crypto";
import { sql } from "../db.js";
import { enqueueWechat, enqueueWecomKfSync, redis } from "../queue.js";

/**
 * 微信公众号回调
 * - GET：服务器地址校验（signature = sha1(sort(token, timestamp, nonce))）
 * - POST：消息接收（支持明文与 AES-256-CBC 安全模式），去重后入队由 worker 异步回复
 */
export const wechatRoutes = new Hono();

async function getChannelConfig(id: string, kind: "wechat_mp" | "wecom") {
  const [ch] = await sql`select config from channels where id = ${id} and kind = ${kind} and enabled`;
  return (ch?.config ?? null) as { token?: string; aesKey?: string; appId?: string; corpId?: string } | null;
}

function verify(token: string, q: Record<string, string>, extra?: string) {
  const parts = extra !== undefined ? [token, q.timestamp, q.nonce, extra] : [token, q.timestamp, q.nonce];
  const sign = crypto.createHash("sha1").update(parts.sort().join("")).digest("hex");
  return sign === (q.msg_signature || q.signature);
}

function xmlTag(xml: string, tag: string): string {
  const cdata = xml.match(new RegExp(`<${tag}><!\\[CDATA\\[([\\s\\S]*?)\\]\\]></${tag}>`));
  if (cdata) return cdata[1];
  const plain = xml.match(new RegExp(`<${tag}>([^<]*)</${tag}>`));
  return plain ? plain[1].trim() : "";
}

/** 微信官方 AES-256-CBC 消息解密；传入 receiveId（企业微信 CorpID）时校验消息归属 */
function decryptWechatXml(encryptedB64: string, aesKey: string, receiveId?: string): string {
  const key = Buffer.from(`${aesKey}=`, "base64");
  const iv = key.subarray(0, 16);
  const decipher = crypto.createDecipheriv("aes-256-cbc", key, iv);
  decipher.setAutoPadding(false);
  const dec = Buffer.concat([decipher.update(Buffer.from(encryptedB64, "base64")), decipher.final()]);
  const pad = dec[dec.length - 1];
  const unpadded = pad >= 1 && pad <= 32 ? dec.subarray(0, dec.length - pad) : dec;
  const msgLen = unpadded.readUInt32BE(16);
  if (receiveId) {
    const got = unpadded.subarray(20 + msgLen).toString("utf8");
    if (got !== receiveId) throw new Error("receiveid 不匹配");
  }
  return unpadded.subarray(20, 20 + msgLen).toString("utf8");
}

wechatRoutes.get("/wechat/:id", async (c) => {
  const cfg = await getChannelConfig(c.req.param("id"), "wechat_mp");
  const q = c.req.query();
  if (!cfg?.token || !verify(cfg.token, q)) return c.text("invalid", 403);
  return c.text(q.echostr ?? "");
});

wechatRoutes.post("/wechat/:id", async (c) => {
  const channelId = c.req.param("id");
  const cfg = await getChannelConfig(channelId, "wechat_mp");
  if (!cfg?.token || !verify(cfg.token, c.req.query())) return c.text("invalid", 403);

  let xml = await c.req.text();
  const encrypted = xmlTag(xml, "Encrypt");
  if (encrypted && cfg.aesKey) {
    try {
      xml = decryptWechatXml(encrypted, cfg.aesKey);
    } catch (e) {
      console.error("[wechat] decrypt failed", e);
      return c.text("success");
    }
  }

  const msgType = xmlTag(xml, "MsgType");
  const openid = xmlTag(xml, "FromUserName");
  const text = xmlTag(xml, "Content").trim();
  const msgId = xmlTag(xml, "MsgId") || `${openid}:${xmlTag(xml, "CreateTime")}`;

  if (msgType === "text" && openid && text) {
    const fresh = await redis.set(`lingda:wx_dedup:${msgId}`, "1", "EX", 60, "NX");
    if (fresh === "OK") {
      await enqueueWechat({ channelId, openid, text });
    }
  }
  return c.text("success");
});

/**
 * 企业微信回调（加密模式必填）
 * - 自建应用：消息直接推送，回复走 message/send（需要 AgentID，来自回调 XML）
 * - 微信客服：只推送 kf_msg_or_event 事件，由 worker 调用 kf/sync_msg 拉取消息，回复走 kf/send_msg
 */
wechatRoutes.get("/wecom/:id", async (c) => {
  const cfg = await getChannelConfig(c.req.param("id"), "wecom");
  const q = c.req.query();
  const echostr = q.echostr ?? "";
  if (!cfg?.token || !cfg.aesKey || !q.msg_signature || !verify(cfg.token, q, echostr)) return c.text("invalid", 403);
  try {
    return c.text(decryptWechatXml(echostr, cfg.aesKey, cfg.corpId || undefined));
  } catch {
    return c.text("invalid", 403);
  }
});

wechatRoutes.post("/wecom/:id", async (c) => {
  const channelId = c.req.param("id");
  const cfg = await getChannelConfig(channelId, "wecom");
  const q = c.req.query();
  const raw = await c.req.text();
  const encrypted = xmlTag(raw, "Encrypt");
  if (!cfg?.token || !cfg.aesKey || !encrypted || !q.msg_signature || !verify(cfg.token, q, encrypted)) {
    return c.text("invalid", 403);
  }
  let xml: string;
  try {
    xml = decryptWechatXml(encrypted, cfg.aesKey, cfg.corpId || undefined);
  } catch (e) {
    console.error("[wecom] decrypt failed", e);
    return c.text("invalid", 403);
  }

  const msgType = xmlTag(xml, "MsgType");
  if (msgType === "event" && xmlTag(xml, "Event") === "kf_msg_or_event") {
    const token = xmlTag(xml, "Token");
    const openKfId = xmlTag(xml, "OpenKfId");
    if (token && openKfId) await enqueueWecomKfSync({ channelId, token, openKfId });
    return c.text("success");
  }

  const openid = xmlTag(xml, "FromUserName");
  const text = xmlTag(xml, "Content").trim();
  const agentId = xmlTag(xml, "AgentID");
  const msgId = xmlTag(xml, "MsgId") || `${openid}:${xmlTag(xml, "CreateTime")}`;
  if (msgType === "text" && openid && text && agentId) {
    const fresh = await redis.set(`lingda:wecom_dedup:${msgId}`, "1", "EX", 3600, "NX");
    if (fresh === "OK") {
      await enqueueWechat({ channelId, openid, text, wecom: { mode: "app", agentId } });
    }
  }
  return c.text("success");
});
