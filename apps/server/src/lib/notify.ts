import { sql } from "../db.js";
import { assertPublicUrl } from "./http.js";

export type NotifyEvent = "handoff" | "contact" | "negative_feedback" | "ticket";

export async function sendWebhookMessage(
  url: string,
  title: string,
  lines: string[],
  rawPayload: Record<string, unknown>,
) {
  const u = assertPublicUrl(url);
  const host = u.hostname.toLowerCase();
  const content = [title, ...lines.filter(Boolean)].join("\n");

  let payload: Record<string, unknown>;
  if (host.includes("open.feishu.cn") || host.includes("open.larksuite.com")) {
    payload = { msg_type: "text", content: { text: content } };
  } else if (host.includes("oapi.dingtalk.com")) {
    payload = { msgtype: "markdown", markdown: { title, text: `### ${title}\n\n${lines.map((l) => `- ${l}`).join("\n")}` } };
  } else if (host.includes("qyapi.weixin.qq.com")) {
    payload = { msgtype: "markdown", markdown: { content: `**${title}**\n${lines.map((l) => `> ${l}`).join("\n")}` } };
  } else {
    payload = { title, lines, timestamp: new Date().toISOString(), ...rawPayload };
  }

  const res = await fetch(u.toString(), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(5000),
  });
  if (!res.ok) {
    throw new Error(`Webhook 返回状态 ${res.status}`);
  }
}

export async function notifyProject(
  projectId: string,
  event: NotifyEvent,
  payload: { title: string; lines: string[]; data?: Record<string, unknown> },
) {
  try {
    const [proj] = await sql`select name, settings from projects where id = ${projectId}`;
    const settings = (proj?.settings ?? {}) as Record<string, any>;
    const url = typeof settings.notifyWebhookUrl === "string" ? settings.notifyWebhookUrl.trim() : "";
    if (!url) return;
    const events: string[] | undefined = Array.isArray(settings.notifyEvents) ? settings.notifyEvents : undefined;
    if (events && !events.includes(event)) return;
    const lines = [`项目：${proj?.name ?? projectId}`, ...payload.lines];
    await sendWebhookMessage(url, payload.title, lines, {
      event,
      projectId,
      projectName: proj?.name ?? null,
      ...(payload.data ?? {}),
    });
  } catch {
    // 告警通知失败不阻塞主对话流程
  }
}
