import crypto from "node:crypto";
import { sql } from "../db.js";
import { assertPublicUrl } from "../lib/http.js";
import { redis } from "../queue.js";
import { runAgentTurn } from "../agent/runtime.js";
import { publishProjectEvent } from "../lib/events.js";

async function getAccessToken(appId: string, appSecret: string): Promise<string> {
  const key = `lingda:wx_token:${appId}`;
  const cached = await redis.get(key);
  if (cached) return cached;
  const u = new URL("https://api.weixin.qq.com/cgi-bin/token");
  u.searchParams.set("grant_type", "client_credential");
  u.searchParams.set("appid", appId);
  u.searchParams.set("secret", appSecret);
  const res = await fetch(u, { signal: AbortSignal.timeout(15000) });
  const json = (await res.json()) as { access_token?: string; expires_in?: number; errcode?: number; errmsg?: string };
  if (!json.access_token) throw new Error(`获取微信 access_token 失败: ${json.errcode ?? res.status} ${json.errmsg ?? ""}`);
  const ttl = Math.max(60, Number(json.expires_in ?? 7200) - 300);
  await redis.set(key, json.access_token, "EX", ttl);
  return json.access_token;
}

async function sendWechatText(appId: string, appSecret: string, openid: string, content: string) {
  const token = await getAccessToken(appId, appSecret);
  const res = await fetch(`https://api.weixin.qq.com/cgi-bin/message/custom/send?access_token=${encodeURIComponent(token)}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ touser: openid, msgtype: "text", text: { content } }),
    signal: AbortSignal.timeout(15000),
  });
  const json = (await res.json()) as { errcode?: number; errmsg?: string };
  if (json.errcode && json.errcode !== 0) {
    throw new Error(`发送微信客服消息失败: ${json.errcode} ${json.errmsg ?? ""}`);
  }
}

/* ---------- 企业微信（自建应用 / 微信客服） ---------- */

type WecomCfg = { corpId?: string; secret?: string };

async function getWecomToken(corpId: string, secret: string): Promise<string> {
  const key = `lingda:wecom_token:${corpId}:${crypto.createHash("sha1").update(secret).digest("hex").slice(0, 12)}`;
  const cached = await redis.get(key);
  if (cached) return cached;
  const u = new URL("https://qyapi.weixin.qq.com/cgi-bin/gettoken");
  u.searchParams.set("corpid", corpId);
  u.searchParams.set("corpsecret", secret);
  const res = await fetch(u, { signal: AbortSignal.timeout(15000) });
  const json = (await res.json()) as { access_token?: string; expires_in?: number; errcode?: number; errmsg?: string };
  if (!json.access_token) throw new Error(`获取企业微信 access_token 失败: ${json.errcode ?? res.status} ${json.errmsg ?? ""}`);
  const ttl = Math.max(60, Number(json.expires_in ?? 7200) - 300);
  await redis.set(key, json.access_token, "EX", ttl);
  return json.access_token;
}

async function wecomPost(cfg: WecomCfg, apiPath: string, payload: unknown) {
  if (!cfg.corpId || !cfg.secret) throw new Error("企业微信渠道未配置 CorpID 或 Secret");
  const token = await getWecomToken(cfg.corpId, cfg.secret);
  const res = await fetch(`https://qyapi.weixin.qq.com/cgi-bin/${apiPath}?access_token=${encodeURIComponent(token)}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(15000),
  });
  const json = (await res.json()) as Record<string, any>;
  if (json.errcode && json.errcode !== 0) {
    if (json.errcode === 40014 || json.errcode === 42001) {
      await redis.del(`lingda:wecom_token:${cfg.corpId}:${crypto.createHash("sha1").update(cfg.secret).digest("hex").slice(0, 12)}`);
    }
    throw new Error(`企业微信接口 ${apiPath} 失败: ${json.errcode} ${json.errmsg ?? ""}`);
  }
  return json;
}

/** 企业微信文本单条上限 2048 字节，按字节切分发送 */
function splitByBytes(text: string, maxBytes = 2000): string[] {
  const out: string[] = [];
  let cur = "";
  for (const ch of Array.from(text)) {
    if (Buffer.byteLength(cur + ch) > maxBytes) {
      out.push(cur);
      cur = ch;
    } else cur += ch;
  }
  if (cur) out.push(cur);
  return out;
}

export type WecomTarget = { mode: "app"; agentId: string } | { mode: "kf"; openKfId: string };

export type ChannelMessageJob = {
  channelId: string;
  openid: string;
  text: string;
  wecom?: WecomTarget;
};

/** 微信客服：收到 kf_msg_or_event 后用 cursor 拉取新消息，再逐条入队处理 */
export async function handleWecomKfSync(job: { channelId: string; token: string; openKfId: string }) {
  const [ch] = await sql`select * from channels where id = ${job.channelId} and kind = 'wecom' and enabled`;
  if (!ch) return;
  const cfg = (ch.config ?? {}) as WecomCfg;
  const cursorKey = `lingda:wecom_kf_cursor:${ch.id}:${job.openKfId}`;
  let cursor = (await redis.get(cursorKey)) ?? "";
  for (let page = 0; page < 10; page++) {
    const json = await wecomPost(cfg, "kf/sync_msg", {
      cursor: cursor || undefined,
      token: job.token,
      open_kfid: job.openKfId,
      limit: 100,
    });
    const list: any[] = Array.isArray(json.msg_list) ? json.msg_list : [];
    for (const m of list) {
      // origin 3 = 微信客户发送；只处理文本
      if (m?.origin !== 3 || m?.msgtype !== "text" || !m?.external_userid) continue;
      const text = String(m.text?.content ?? "").trim();
      if (!text) continue;
      const fresh = await redis.set(`lingda:wecom_dedup:${m.msgid}`, "1", "EX", 86400, "NX");
      if (fresh !== "OK") continue;
      await handleWechatMessage({
        channelId: ch.id,
        openid: String(m.external_userid),
        text,
        wecom: { mode: "kf", openKfId: String(m.open_kfid || job.openKfId) },
      });
    }
    if (json.next_cursor) {
      cursor = String(json.next_cursor);
      await redis.set(cursorKey, cursor);
    }
    if (!json.has_more) break;
  }
}

async function sendWecomText(cfg: WecomCfg, target: WecomTarget, userId: string, content: string) {
  for (const part of splitByBytes(content)) {
    if (target.mode === "kf") {
      await wecomPost(cfg, "kf/send_msg", {
        touser: userId,
        open_kfid: target.openKfId,
        msgtype: "text",
        text: { content: part },
      });
    } else {
      await wecomPost(cfg, "message/send", {
        touser: userId,
        msgtype: "text",
        agentid: Number(target.agentId),
        text: { content: part },
      });
    }
  }
}

export async function handleWechatMessage(job: ChannelMessageJob) {
  const [ch] = await sql`select * from channels where id = ${job.channelId} and kind in ('wechat_mp', 'wecom') and enabled`;
  if (!ch) return;
  const isWecom = ch.kind === "wecom";
  const cfg = (ch.config ?? {}) as { appId?: string; appSecret?: string } & WecomCfg;
  const visitorId = isWecom ? `wecom_${job.openid}` : `wx_${job.openid}`;

  let [conv] = await sql`
    select * from conversations
    where channel_id = ${ch.id} and visitor_id = ${visitorId} and status <> 'closed'
    order by created_at desc limit 1`;

  if (!conv) {
    const [contact] = await sql`
      insert into contacts (team_id, external_id)
      values (${ch.team_id}, ${visitorId})
      on conflict (team_id, external_id) do update set external_id = excluded.external_id
      returning id`;
    [conv] = await sql`
      insert into conversations (team_id, project_id, channel_id, agent_id, contact_id, visitor_id, source, title)
      values (${ch.team_id}, ${ch.project_id}, ${ch.id}, ${ch.agent_id}, ${contact.id}, ${visitorId}, ${ch.kind}, ${job.text.slice(0, 40)})
      returning *`;
  }

  if (isWecom && job.wecom) {
    await sql`update conversations set meta = coalesce(meta, '{}'::jsonb) || jsonb_build_object('wecomTarget', ${sql.json(job.wecom as any)}::jsonb)
              where id = ${conv.id}`;
  }
  await sql`insert into messages (conversation_id, team_id, role, content) values (${conv.id}, ${conv.team_id}, 'user', ${job.text})`;
  await sql`update conversations set last_message_at = now(), title = coalesce(title, ${job.text.slice(0, 40)}) where id = ${conv.id}`;
  await publishProjectEvent(conv.project_id, { type: "message", conversationId: conv.id });

  if (conv.status !== "ai" || !conv.agent_id) return;

  const result = await runAgentTurn({
    agentId: conv.agent_id,
    conversationId: conv.id,
    text: job.text,
    emit: () => {},
  });

  await sql`
    insert into messages (conversation_id, team_id, role, content, tokens_in, tokens_out)
    values (${conv.id}, ${conv.team_id}, 'assistant', ${result.reply}, ${result.usage.input}, ${result.usage.output})`;
  await sql`
    update conversations set pi_messages = ${sql.json(result.messages.slice(-60))}, last_message_at = now()
    where id = ${conv.id}`;
  await publishProjectEvent(conv.project_id, { type: "message", conversationId: conv.id });

  if (!result.reply) return;
  if (isWecom) {
    if (!job.wecom) {
      console.warn(`[wecom] channel ${ch.id} 收到无法识别来源的消息，已记录但无法回复`);
      return;
    }
    await sendWecomText(cfg, job.wecom, job.openid, result.reply);
  } else if (cfg.appId && cfg.appSecret) {
    await sendWechatText(cfg.appId, cfg.appSecret, job.openid, result.reply);
  }
}

/**
 * 坐席在工作台回复后，把消息推回外部渠道（公众号 / 企业微信 / 邮件回信 Webhook）。
 * 网页浮窗与聊天页走 SSE，不需要处理。
 */
export async function deliverHumanReply(conversationId: string, content: string) {
  const [row] = await sql`
    select v.visitor_id, v.meta as conv_meta, v.title, ch.id as channel_id, ch.kind, ch.config
    from conversations v join channels ch on ch.id = v.channel_id
    where v.id = ${conversationId}`;
  if (!row) return;
  const cfg = (row.config ?? {}) as Record<string, any>;
  const visitorId = String(row.visitor_id ?? "");
  if (row.kind === "wechat_mp" && visitorId.startsWith("wx_")) {
    if (cfg.appId && cfg.appSecret) await sendWechatText(cfg.appId, cfg.appSecret, visitorId.slice(3), content);
  } else if (row.kind === "wecom" && visitorId.startsWith("wecom_")) {
    const target = row.conv_meta?.wecomTarget as WecomTarget | undefined;
    if (target) await sendWecomText(cfg, target, visitorId.slice(6), content);
  } else if (row.kind === "email" && visitorId.startsWith("email_") && cfg.outboundWebhookUrl) {
    const url = assertPublicUrl(String(cfg.outboundWebhookUrl).trim()).toString();
    const subject = String(row.conv_meta?.subject || row.title || "");
    await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Lingda-Channel": row.channel_id },
      body: JSON.stringify({ to: visitorId.slice(6), subject: `Re: ${subject}`, text: content, conversationId, fromHuman: true }),
      signal: AbortSignal.timeout(10000),
    });
  }
}
