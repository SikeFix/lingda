/**
 * 隐私脱敏
 * - tokenize：把手机号/身份证/银行卡替换成 [PHONE_1] 之类的占位符再发给大模型，映射表保存在会话里；
 *   工具执行前再还原成真实值，保证查订单等工具照常可用。
 * - maskForDisplay：日志、知识盲区等落库内容使用的打码形式（138****1234）。
 */

export type PiiVault = Record<string, string>;

type Kind = "ID" | "CARD" | "PHONE";

const PATTERNS: { kind: Kind; re: RegExp }[] = [
  // 18 位身份证
  { kind: "ID", re: /(?<![0-9A-Za-z])[1-9]\d{5}(?:18|19|20)\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])\d{3}[\dXx](?![0-9A-Za-z])/g },
  // 16~19 位银行卡（允许空格或短横分隔）
  { kind: "CARD", re: /(?<![\d-])(?:\d[ -]?){15,18}\d(?![\d-])/g },
  // 中国大陆手机号
  { kind: "PHONE", re: /(?<!\d)(?:\+?86[- ]?)?1[3-9]\d{9}(?!\d)/g },
];

const TOKEN_RE = /\[(ID|CARD|PHONE)_(\d{1,3})\]/g;

function displayMask(kind: Kind, raw: string): string {
  const digits = raw.replace(/[^\dXx]/g, "");
  if (kind === "PHONE") {
    const d = digits.slice(-11);
    return `${d.slice(0, 3)}****${d.slice(-4)}`;
  }
  if (kind === "ID") return `${digits.slice(0, 4)}**********${digits.slice(-4)}`;
  return `****${digits.slice(-4)}`;
}

/** 银行卡用 Luhn 校验过滤掉订单号等长数字，减少误伤 */
function luhnOk(raw: string): boolean {
  const d = raw.replace(/\D/g, "");
  let sum = 0;
  for (let i = 0; i < d.length; i++) {
    let n = Number(d[d.length - 1 - i]);
    if (i % 2 === 1) {
      n *= 2;
      if (n > 9) n -= 9;
    }
    sum += n;
  }
  return sum % 10 === 0;
}

const skip = (kind: Kind, m: string) => kind === "CARD" && !luhnOk(m);

export function maskForDisplay(text: string): string {
  if (!text) return text;
  let out = text;
  for (const { kind, re } of PATTERNS) out = out.replace(re, (m) => (skip(kind, m) ? m : displayMask(kind, m)));
  return out;
}

export function tokenize(text: string, vault: PiiVault): string {
  if (!text) return text;
  const reverse = new Map(Object.entries(vault).map(([k, v]) => [v, k]));
  const counters: Record<Kind, number> = { ID: 0, CARD: 0, PHONE: 0 };
  for (const k of Object.keys(vault)) {
    const m = k.match(/^\[(ID|CARD|PHONE)_(\d+)\]$/);
    if (m) counters[m[1] as Kind] = Math.max(counters[m[1] as Kind], Number(m[2]));
  }
  let out = text;
  for (const { kind, re } of PATTERNS) {
    out = out.replace(re, (m) => {
      if (skip(kind, m)) return m;
      const existing = reverse.get(m);
      if (existing) return existing;
      counters[kind] += 1;
      const token = `[${kind}_${counters[kind]}]`;
      vault[token] = m;
      reverse.set(m, token);
      return token;
    });
  }
  return out;
}

/** 深度还原对象里的占位符（用于工具参数） */
export function detokenizeDeep<T>(value: T, vault: PiiVault): T {
  if (typeof value === "string") {
    return value.replace(TOKEN_RE, (t) => vault[t] ?? t) as unknown as T;
  }
  if (Array.isArray(value)) return value.map((v) => detokenizeDeep(v, vault)) as unknown as T;
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) out[k] = detokenizeDeep(v, vault);
    return out as T;
  }
  return value;
}

/** 回复给访客时：占位符替换成打码形式 */
export function tokensToDisplay(text: string, vault: PiiVault): string {
  return text.replace(TOKEN_RE, (t, kind: Kind) => (vault[t] ? displayMask(kind, vault[t]) : t));
}

/**
 * 流式输出时的占位符替换：遇到未闭合的 "[" 先缓存，等完整后再输出。
 */
export function createStreamDetokenizer(vault: PiiVault) {
  let pending = "";
  return {
    push(delta: string): string {
      const buf = pending + delta;
      const lastOpen = buf.lastIndexOf("[");
      if (lastOpen >= 0 && buf.indexOf("]", lastOpen) < 0 && buf.length - lastOpen <= 12) {
        pending = buf.slice(lastOpen);
        return tokensToDisplay(buf.slice(0, lastOpen), vault);
      }
      pending = "";
      return tokensToDisplay(buf, vault);
    },
    flush(): string {
      const out = tokensToDisplay(pending, vault);
      pending = "";
      return out;
    },
  };
}
