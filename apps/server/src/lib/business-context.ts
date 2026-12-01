import { sql } from "../db.js";
import { decrypt, hmacHex } from "./crypto.js";
import { assertPublicUrl } from "./http.js";
import { getTeamQuota } from "../billing/quota.js";

export type BusinessCustomer = {
  id?: string | null;
  name?: string | null;
  tier?: string | null;
  phone?: string | null;
  email?: string | null;
  company?: string | null;
  balance?: string | number | null;
  points?: number | string | null;
  registeredAt?: string | null;
  profileUrl?: string | null;
  tags?: string[];
  fields?: Record<string, string | number | boolean | null>;
};

export type BusinessOrder = {
  orderNo: string;
  title?: string;
  status: string;
  statusColor?: string;
  amount?: string | number;
  createdAt?: string;
  trackingNo?: string;
  detailUrl?: string;
  items?: { name: string; qty?: number; price?: string | number }[];
  fields?: Record<string, string | number | boolean | null>;
};

export type BusinessAction = { label: string; url: string };

export type BusinessContextResult = {
  configured: boolean;
  source: "live" | "synced" | "empty" | "error";
  fetchedAt: string;
  latencyMs?: number;
  error?: string;
  customer: BusinessCustomer | null;
  orders: BusinessOrder[];
  actions: BusinessAction[];
};

function sanitizeSyncedData(contact: any): {
  customer: BusinessCustomer | null;
  orders: BusinessOrder[];
  actions: BusinessAction[];
} {
  if (!contact) return { customer: null, orders: [], actions: [] };
  const attrs = (contact.attributes ?? {}) as Record<string, any>;
  const biz = (attrs.business ?? {}) as Record<string, any>;

  const knownIgnore = new Set(["business", "status", "tags", "note", "message", "source", "company", "ticketNo", "type", "typeLabel", "scale"]);
  const extraFields: Record<string, string | number | boolean | null> = {};
  for (const [k, v] of Object.entries(attrs)) {
    if (!knownIgnore.has(k) && (typeof v === "string" || typeof v === "number" || typeof v === "boolean")) {
      extraFields[k] = v;
    }
  }
  if (biz.fields && typeof biz.fields === "object") {
    Object.assign(extraFields, biz.fields);
  }

  const customer: BusinessCustomer | null =
    contact.external_id || contact.name || contact.phone || contact.email || biz.tier || biz.balance != null || biz.points != null || Object.keys(extraFields).length
      ? {
          id: contact.external_id ?? null,
          name: biz.name ?? contact.name ?? null,
          tier: biz.tier ?? null,
          phone: contact.phone ?? null,
          email: contact.email ?? null,
          company: biz.company ?? attrs.company ?? null,
          balance: biz.balance ?? null,
          points: biz.points ?? null,
          registeredAt: biz.registeredAt ?? null,
          profileUrl: biz.profileUrl ?? null,
          tags: Array.isArray(biz.tags) ? biz.tags : Array.isArray(attrs.tags) ? attrs.tags : [],
          fields: extraFields,
        }
      : null;

  const orders: BusinessOrder[] = Array.isArray(biz.orders)
    ? biz.orders.slice(0, 20).map((o: any) => ({
        orderNo: String(o.orderNo ?? o.id ?? "-"),
        title: o.title ? String(o.title) : undefined,
        status: String(o.status ?? "未知"),
        statusColor: o.statusColor ? String(o.statusColor) : undefined,
        amount: o.amount ?? o.total ?? undefined,
        createdAt: o.createdAt ? String(o.createdAt) : undefined,
        trackingNo: o.trackingNo ? String(o.trackingNo) : undefined,
        detailUrl: o.detailUrl ? String(o.detailUrl) : undefined,
        items: Array.isArray(o.items) ? o.items : undefined,
        fields: o.fields && typeof o.fields === "object" ? o.fields : undefined,
      }))
    : [];

  const actions: BusinessAction[] = Array.isArray(biz.actions)
    ? biz.actions.filter((a: any) => a?.label && a?.url).slice(0, 8)
    : [];

  return { customer, orders, actions };
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** 灵答官方自营客服原生数据源：根据已验签 userId 实时查询所属团队、套餐额度、订阅订单与开票状态 */
async function fetchLingdaPlatformContext(userId: string): Promise<{
  customer: BusinessCustomer;
  orders: BusinessOrder[];
  actions: BusinessAction[];
} | null> {
  if (!UUID_RE.test(userId)) return null;
  const [user] = await sql`select id, nickname, title, created_at from users where id = ${userId}`;
  if (!user) return null;

  const teams = await sql`
    select t.id, t.name, t.plan, m.role,
      (select count(*)::int from projects p where p.team_id = t.id) as project_count
    from members m join teams t on t.id = m.team_id
    where m.user_id = ${userId}
    order by t.created_at asc`;

  const primary = teams[0];
  if (!primary) {
    return {
      customer: {
        id: user.id,
        name: user.nickname || "灵答用户",
        tier: "未创建团队",
        registeredAt: new Date(user.created_at).toISOString().slice(0, 10),
        fields: { 团队数: 0 },
      },
      orders: [],
      actions: [{ label: "创建团队", url: "/onboarding" }],
    };
  }

  const [quota, orderRows, [{ inv_count }], [{ open_ticket_count }]] = await Promise.all([
    getTeamQuota(primary.id),
    sql`
      select o.out_order_no, o.amount_fen, o.channel, o.status, o.created_at, o.paid_at, p.name as plan_name
      from orders o
      left join plans p on p.id = o.plan_id
      where o.team_id = ${primary.id}
      order by o.created_at desc
      limit 15`,
    sql`select count(*)::int as inv_count from invoice_requests where team_id = ${primary.id}`,
    sql`select count(*)::int as open_ticket_count from tickets where team_id = ${primary.id} and status in ('open','in_progress')`,
  ]);

  const remainTokens = Math.max(0, Number(quota.monthlyTokens) - Number(quota.usedTokens));
  const STATUS_MAP: Record<string, { label: string; color: string }> = {
    paid: { label: "已支付", color: "success" },
    pending: { label: "待支付", color: "warning" },
    closed: { label: "已关闭", color: "default" },
    refunded: { label: "已退款", color: "default" },
  };

  const orders: BusinessOrder[] = orderRows.map((o) => {
    const st = STATUS_MAP[o.status] ?? { label: o.status, color: "default" };
    return {
      orderNo: o.out_order_no,
      title: `灵答 ${o.plan_name || "订阅套餐"}（${o.channel === "alipay" ? "支付宝" : "微信支付"}）`,
      status: st.label,
      statusColor: st.color,
      amount: `¥${(Number(o.amount_fen || 0) / 100).toFixed(2)}`,
      createdAt: new Date(o.created_at).toISOString().slice(0, 16).replace("T", " "),
      detailUrl: `/t/${primary.id}/billing`,
    };
  });

  return {
    customer: {
      id: user.id,
      name: user.nickname || "灵答用户",
      tier: quota.planName,
      company: primary.name,
      balance: `剩余 ${remainTokens.toLocaleString()} Tokens`,
      registeredAt: new Date(user.created_at).toISOString().slice(0, 10),
      profileUrl: `/t/${primary.id}/billing`,
      fields: {
        当前主团队: primary.name,
        当前套餐: quota.planName,
        本月已用Token: quota.usedTokens.toLocaleString(),
        月度总额度: quota.monthlyTokens.toLocaleString(),
        项目数量: `${primary.project_count} / ${quota.maxProjects}`,
        待处理工单: Number(open_ticket_count ?? 0),
        发票申请数: Number(inv_count ?? 0),
      },
    },
    orders,
    actions: [{ label: "查看套餐与账单", url: `/t/${primary.id}/billing` }],
  };
}

/** 从企业配置好的实时业务 API 拉取客户资料与订单（失败时降级返回已同步快照） */
export async function fetchBusinessContext(params: {
  projectId: string;
  conversationId?: string | null;
  visitorId?: string | null;
  contact?: { external_id?: string | null; name?: string | null; phone?: string | null; email?: string | null; attributes?: any } | null;
  overrideConfig?: { url: string; secret?: string; timeoutMs?: number };
}): Promise<BusinessContextResult> {
  const fetchedAt = new Date().toISOString();
  const synced = sanitizeSyncedData(params.contact);

  let enabled = false;
  let url = "";
  let secret = "";
  let timeoutMs = 5000;

  if (params.overrideConfig) {
    enabled = Boolean(params.overrideConfig.url?.trim());
    url = params.overrideConfig.url.trim();
    secret = params.overrideConfig.secret?.trim() ?? "";
    timeoutMs = Math.min(15000, Math.max(1000, Number(params.overrideConfig.timeoutMs) || 5000));
  } else {
    const [proj] = await sql`select settings from projects where id = ${params.projectId}`;
    const crm = proj?.settings?.crmIntegration;
    if (crm?.enabled && typeof crm?.url === "string" && crm.url.trim()) {
      enabled = true;
      url = crm.url.trim();
      secret = crm.secretEnc ? decrypt(crm.secretEnc) : "";
      timeoutMs = Math.min(15000, Math.max(1000, Number(crm.timeoutMs) || 5000));
    }
  }

  const extIdRaw = params.contact?.external_id ?? null;
  const externalUserId = extIdRaw && !extIdRaw.startsWith("lead:") && !extIdRaw.startsWith("manual_") && !extIdRaw.startsWith("inquiry_") ? extIdRaw : null;

  if (!enabled || !url) {
    if (!params.overrideConfig && externalUserId && UUID_RE.test(externalUserId)) {
      const native = await fetchLingdaPlatformContext(externalUserId).catch(() => null);
      if (native) {
        return {
          configured: true,
          source: "live",
          fetchedAt,
          latencyMs: 5,
          customer: native.customer,
          orders: native.orders,
          actions: native.actions,
        };
      }
    }
    const hasSynced = Boolean(
      synced.customer?.tier || synced.customer?.balance != null || synced.customer?.points != null || synced.orders.length || Object.keys(synced.customer?.fields ?? {}).length,
    );
    return {
      configured: false,
      source: hasSynced ? "synced" : "empty",
      fetchedAt,
      customer: synced.customer,
      orders: synced.orders,
      actions: synced.actions,
    };
  }

  const payloadObj = {
    event: "customer_context",
    projectId: params.projectId,
    conversationId: params.conversationId ?? null,
    visitorId: params.visitorId ?? null,
    externalUserId,
    name: params.contact?.name ?? null,
    phone: params.contact?.phone ?? null,
    email: params.contact?.email ?? null,
  };
  const payloadStr = JSON.stringify(payloadObj);

  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (secret) {
    const ts = Math.floor(Date.now() / 1000);
    const sig = hmacHex(secret, `${ts}\n${payloadStr}`);
    headers["Authorization"] = `Bearer ${secret}`;
    headers["X-LingDa-Signature"] = `t=${ts},v1=${sig}`;
  }

  const t0 = Date.now();
  try {
    const safeUrl = assertPublicUrl(url);
    const res = await fetch(safeUrl.toString(), {
      method: "POST",
      headers,
      body: payloadStr,
      signal: AbortSignal.timeout(timeoutMs),
    });
    const latencyMs = Date.now() - t0;
    if (!res.ok) {
      throw new Error(`对方接口返回 HTTP ${res.status}`);
    }
    const data = (await res.json()) as any;
    const rawCustomer = data?.customer && typeof data.customer === "object" ? data.customer : null;
    const customer: BusinessCustomer | null = rawCustomer
      ? {
          id: rawCustomer.id ?? externalUserId,
          name: rawCustomer.name ?? synced.customer?.name ?? null,
          tier: rawCustomer.tier ?? null,
          phone: rawCustomer.phone ?? synced.customer?.phone ?? null,
          email: rawCustomer.email ?? synced.customer?.email ?? null,
          company: rawCustomer.company ?? synced.customer?.company ?? null,
          balance: rawCustomer.balance ?? null,
          points: rawCustomer.points ?? null,
          registeredAt: rawCustomer.registeredAt ?? null,
          profileUrl: rawCustomer.profileUrl ?? null,
          tags: Array.isArray(rawCustomer.tags) ? rawCustomer.tags : [],
          fields: rawCustomer.fields && typeof rawCustomer.fields === "object" ? rawCustomer.fields : {},
        }
      : synced.customer;

    const orders: BusinessOrder[] = Array.isArray(data?.orders)
      ? data.orders.slice(0, 30).map((o: any) => ({
          orderNo: String(o.orderNo ?? o.id ?? "-"),
          title: o.title ? String(o.title) : undefined,
          status: String(o.status ?? "未知"),
          statusColor: o.statusColor ? String(o.statusColor) : undefined,
          amount: o.amount ?? o.total ?? undefined,
          createdAt: o.createdAt ? String(o.createdAt) : undefined,
          trackingNo: o.trackingNo ? String(o.trackingNo) : undefined,
          detailUrl: o.detailUrl ? String(o.detailUrl) : undefined,
          items: Array.isArray(o.items) ? o.items : undefined,
          fields: o.fields && typeof o.fields === "object" ? o.fields : undefined,
        }))
      : synced.orders;

    const actions: BusinessAction[] = Array.isArray(data?.actions)
      ? data.actions.filter((a: any) => a?.label && a?.url).slice(0, 8)
      : synced.actions;

    return {
      configured: true,
      source: "live",
      fetchedAt,
      latencyMs,
      customer,
      orders,
      actions,
    };
  } catch (e: any) {
    return {
      configured: true,
      source: "error",
      fetchedAt,
      latencyMs: Date.now() - t0,
      error: e?.message || "请求业务系统接口失败",
      customer: synced.customer,
      orders: synced.orders,
      actions: synced.actions,
    };
  }
}
