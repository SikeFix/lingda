/**
 * 访客情绪识别（关键词规则，零成本、零延迟）
 * - angry：明确投诉 / 维权 / 辱骂，需要优先转人工
 * - negative：不满、着急、失望
 */
export type SentimentLevel = "angry" | "negative";

const ANGRY = [
  "投诉", "举报", "12315", "消协", "工信部", "律师", "起诉", "报警", "曝光", "骗子", "诈骗", "垃圾", "坑人",
  "黑心", "退钱", "还钱", "他妈", "tmd", "妈的", "滚", "去死", "傻逼", "sb",
  "scam", "fraud", "lawyer", "sue you", "lawsuit", "report you", "chargeback", "bullshit", "wtf",
];
const NEGATIVE = [
  "生气", "失望", "不满", "太慢", "差劲", "没用", "不靠谱", "怎么还没", "等了很久", "等了半天", "一直没", "搞什么",
  "什么破", "烂", "气死", "无语", "离谱", "敷衍", "答非所问", "不想跟机器人", "听不懂", "到底", "急",
  "angry", "disappointed", "useless", "too slow", "annoyed", "ridiculous", "terrible", "worst", "frustrat", "not helpful",
];

export function detectSentiment(text: string): { level: SentimentLevel | null; hits: string[] } {
  const t = String(text || "").toLowerCase();
  if (!t.trim()) return { level: null, hits: [] };
  const angryHits = ANGRY.filter((k) => (k === "sb" || k === "滚" ? new RegExp(`(^|[^a-z])${k}([^a-z]|$)`).test(t) : t.includes(k)));
  if (angryHits.length) return { level: "angry", hits: angryHits.slice(0, 5) };
  const negHits = NEGATIVE.filter((k) => t.includes(k));
  const shouting = /[!！]{3,}|[?？]{3,}/.test(t);
  if (negHits.length >= 1 && (negHits.length >= 2 || shouting || negHits.some((k) => k.length >= 3))) {
    return { level: "negative", hits: negHits.slice(0, 5) };
  }
  if (shouting && negHits.length) return { level: "negative", hits: negHits };
  return { level: null, hits: [] };
}
