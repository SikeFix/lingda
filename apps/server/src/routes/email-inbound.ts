import crypto from "node:crypto";
import { Hono } from "hono";
import { z } from "zod";
import { sql } from "../db.js";
import { decrypt, randomToken } from "../lib/crypto.js";
import { assertPublicUrl, body, fail } from "../lib/http.js";
import { notifyProject } from "../lib/notify.js";
import { publishProjectEvent } from "../lib/events.js";
import { acquireConvLock, rateLimit, redis, releaseConvLock } from "../queue.js";
import { runAgentTurn } from "../agent/runtime.js";

export const emailChannelRoutes = new Hono();

function safeCompareSecret(a: string, b: string): boolean {
  const ba = Buffer.from(a);
  const bb = Buffer.from(b);
  if (ba.length !== bb.length) return false;
  return crypto.timingSafeEqual(ba, bb);
}

function stripHtmlBasic(html: string): string {
  return html
    .replace(/<(script|style)[^>]*>[\s\S]*?<\/\1>/gi, " ")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|li|tr|h[1-6])>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** 邮件工单与回复入站 Webhook：POST /api/channels/email/:id/inbound */
emailChannelRoutes.post("/email/:id/inbound", async (c) => {
  const channelId = c.req.param("id");
  const [ch] = await sql`
    select * from channels where id = ${channelId} and kind = 'email' and enabled`;
  if (!ch) fail(404, "邮件渠道不存在或已停用");

  const secret = decrypt(ch.identity_secret_enc);
  const provided = c.req.header("x-lingda-webhook-secret")?.trim() || c.req.query("secret")?.trim() || "";
  if (!provided || !safeCompareSecret(provided, secret)) fail(403, "Webhook 签名校验失败");

  const input = await body(
    c,
    z.object({
      from: z.string().trim().min(3).max(200),
      fromName: z.string().trim().max(100).optional(),
      subject: z.string().trim().max(240).optional(),
      text: z.string().max(50000).optional(),
      html: z.string().max(100000).optional(),
      messageId: z.string().trim().max(200).optional(),
    }),
  );

  const emailMatch = input.from.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i);
  const normalizedEmail = (emailMatch ? emailMatch[0] : input.from).toLowerCase();
  const cleanText = (input.text?.trim() || stripHtmlBasic(input.html || "")).slice(0, 10000);
  if (!cleanText) fail(400, "邮件正文不能为空");

  if (input.messageId) {
    const fresh = await redis.set(`lingda:email_dedup:${ch.id}:${input.messageId}`, "1", "EX", 300, "NX");
    if (fresh !== "OK") return c.json({ ok: true, deduplicated: true });
  }

  // 防止垃圾邮件或循环自动回复刷爆 Token：单发件人 20 封/小时，单渠道 300 封/小时
  const senderOk =
    (await rateLimit(`email:from:${ch.id}:${normalizedEmail}`, 20, 3600)) &&
    (await rateLimit(`email:ch:${ch.id}`, 300, 3600));
  const autoMail = /^(mailer-daemon|postmaster|no-?reply|do-?not-?reply)@/i.test(normalizedEmail);

  const visitorId = `email_${normalizedEmail}`;
  const displayName = input.fromName?.trim() || normalizedEmail.split("@")[0] || normalizedEmail;
  const subject = input.subject?.trim() || cleanText.slice(0, 48);
  const fullContent = input.subject?.trim() ? `【邮件主题】${input.subject.trim()}\n\n${cleanText}` : cleanText;

  const [contact] = await sql`
    insert into contacts (team_id, external_id, name, email)
    values (${ch.team_id}, ${visitorId}, ${displayName}, ${normalizedEmail})
    on conflict (team_id, external_id) do update
      set name = coalesce(nullif(contacts.name, ''), excluded.name),
          email = coalesce(nullif(contacts.email, ''), excluded.email),
          updated_at = now()
    returning id`;

  let [conv] = await sql`
    select * from conversations
    where channel_id = ${ch.id} and visitor_id = ${visitorId} and status <> 'closed'
    order by last_message_at desc limit 1`;

  if (!conv) {
    [conv] = await sql`
      insert into conversations (team_id, project_id, channel_id, agent_id, contact_id, visitor_id, source, title, tags, meta)
      values (
        ${ch.team_id}, ${ch.project_id}, ${ch.id}, ${ch.agent_id}, ${contact.id}, ${visitorId},
        'email', ${subject.slice(0, 80)}, ${["邮件工单"]}, ${sql.json({ email: normalizedEmail, subject } as any)}
      )
      returning *`;
  }

  await sql`
    insert into messages (conversation_id, team_id, role, content)
    values (${conv.id}, ${conv.team_id}, 'user', ${fullContent})`;
  await sql`
    update conversations set last_message_at = now(), updated_at = now() where id = ${conv.id}`;
  await publishProjectEvent(conv.project_id, { type: "message", conversationId: conv.id });

  const cfg = (ch.config ?? {}) as {
    autoCreateTicket?: boolean;
    autoReplyAi?: boolean;
    outboundWebhookUrl?: string;
  };

  let ticketNo: string | null = null;
  if (cfg.autoCreateTicket !== false) {
    const [existingTicket] = await sql`
      select ticket_no from tickets
      where conversation_id = ${conv.id} and status in ('open', 'in_progress')
      limit 1`;
    if (existingTicket) {
      ticketNo = existingTicket.ticket_no;
    } else {
      const no = `TK-${randomToken(4).toUpperCase()}`;
      const [tk] = await sql`
        insert into tickets (team_id, project_id, ticket_no, conversation_id, contact_id, title, description, priority, source, due_at)
        values (
          ${ch.team_id}, ${ch.project_id}, ${no}, ${conv.id}, ${contact.id},
          ${subject.slice(0, 120)}, ${cleanText.slice(0, 2000)}, 'normal', 'email',
          now() + interval '24 hours'
        )
        returning ticket_no`;
      ticketNo = tk.ticket_no;
      notifyProject(ch.project_id, "ticket", {
        title: `新邮件工单 ${ticketNo}`,
        lines: [`发件人：${displayName} <${normalizedEmail}>`, `主题：${subject}`],
      }).catch(() => {});
    }
  }

  let aiReply: string | null = null;
  const canAiReply = senderOk && !autoMail && cfg.autoReplyAi !== false && conv.status === "ai" && conv.agent_id;
  if (canAiReply && (await acquireConvLock(conv.id, 120))) {
    try {
      const result = await runAgentTurn({
        agentId: conv.agent_id,
        conversationId: conv.id,
        text: fullContent,
        emit: () => {},
      });
      aiReply = result.reply;
      await sql`
        insert into messages (conversation_id, team_id, role, content, tokens_in, tokens_out)
        values (${conv.id}, ${conv.team_id}, 'assistant', ${result.reply}, ${result.usage.input}, ${result.usage.output})`;
      await sql`
        update conversations set pi_messages = ${sql.json(result.messages.slice(-60))}, last_message_at = now()
        where id = ${conv.id}`;
      await publishProjectEvent(conv.project_id, { type: "message", conversationId: conv.id });

      if (cfg.outboundWebhookUrl?.trim() && aiReply) {
        try {
          const url = assertPublicUrl(cfg.outboundWebhookUrl.trim()).toString();
          fetch(url, {
            method: "POST",
            headers: { "Content-Type": "application/json", "X-Lingda-Channel": ch.id },
            body: JSON.stringify({
              to: normalizedEmail,
              subject: `Re: ${subject}`,
              text: aiReply,
              conversationId: conv.id,
              ticketNo,
            }),
            signal: AbortSignal.timeout(10000),
          }).catch(() => {});
        } catch {
          /* ignore invalid outbound url */
        }
      }
    } catch (e: any) {
      console.error("[email-inbound] agent reply failed:", e?.message ?? e);
    } finally {
      await releaseConvLock(conv.id);
    }
  }

  return c.json({ ok: true, conversationId: conv.id, ticketNo, aiReply });
});
