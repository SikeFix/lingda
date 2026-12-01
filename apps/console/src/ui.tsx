import { useCallback, useEffect, useState } from "react";
import { Alert, App, Spin } from "antd";
import type { MessageInstance } from "antd/es/message/interface";
import type { ModalStaticFunctions } from "antd/es/modal/confirm";

let messageApi: MessageInstance | null = null;
let modalApi: Omit<ModalStaticFunctions, "warn"> | null = null;

/** 桥接 App.useApp()，让工具函数也能拿到 antd 主题上下文 */
export function AntdBridge() {
  const { message, modal } = App.useApp();
  useEffect(() => {
    messageApi = message;
    modalApi = modal;
  }, [message, modal]);
  return null;
}

export const toast = {
  ok: (text: string) => messageApi?.success(text),
  err: (text: string) => messageApi?.error(text),
};

export async function run<T>(fn: () => Promise<T>, okText?: string): Promise<T | undefined> {
  try {
    const r = await fn();
    if (okText) toast.ok(okText);
    return r;
  } catch (e: any) {
    toast.err(e?.message ?? "操作失败");
    return undefined;
  }
}

export function confirmDanger(title: string, onOk: () => Promise<unknown> | void, content?: string) {
  modalApi?.confirm({
    title,
    content,
    okText: "确定",
    cancelText: "取消",
    okButtonProps: { danger: true },
    onOk,
  });
}

export function useLoad<T>(fn: () => Promise<T>, deps: unknown[] = []) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const reload = useCallback(() => {
    setLoading(true);
    fn()
      .then((d) => {
        setData(d);
        setError(null);
      })
      .catch((e) => setError(e.message))
      .finally(() => setLoading(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  useEffect(reload, [reload]);
  useEffect(() => {
    window.addEventListener("lingda:refresh", reload);
    return () => window.removeEventListener("lingda:refresh", reload);
  }, [reload]);
  return { data, error, loading, reload, setData };
}

export function Loading() {
  return (
    <div style={{ display: "flex", justifyContent: "center", padding: "80px 0" }}>
      <Spin size="large" />
    </div>
  );
}

export function ErrorBox({ error }: { error: string }) {
  return <Alert type="error" message={error} showIcon />;
}

/** 提取纯文本用于会话队列等单行摘要预览（移除 Markdown 标记与图片语法） */
export function stripMarkdown(raw?: string | null): string {
  if (!raw) return "";
  return raw
    .replace(/```[\s\S]*?```/g, " [代码] ")
    .replace(/!\[([^\]]*)\]\([^)]+\)/g, "[图片]")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/^>\s?/gm, "")
    .replace(/[*_`~]+/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function fmtTime(s?: string | null) {
  if (!s) return "-";
  const d = new Date(s);
  return d.toLocaleString("zh-CN", { hour12: false, month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });
}

export function fmtNum(n: number | string | null | undefined) {
  const v = Number(n ?? 0);
  if (v >= 1e6) return `${(v / 1e6).toFixed(1)}M`;
  if (v >= 1e3) return `${(v / 1e3).toFixed(1)}K`;
  return String(v);
}
