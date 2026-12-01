import { useState } from "react";
import { CheckCircleFilled, CloseCircleFilled, DownOutlined, RightOutlined } from "@ant-design/icons";
import { Empty, Tooltip, Typography } from "antd";

const { Text } = Typography;

export interface ToolCallItem {
  id?: number | string;
  tool_name: string;
  args?: unknown;
  result?: string | null;
  is_error?: boolean;
  duration_ms?: number | null;
  created_at: string;
}

const BUILTIN_LABELS: Record<string, string> = {
  kb_search: "知识库检索",
  load_skill: "加载技能",
  handoff_to_human: "转人工客服",
  request_handoff: "转人工客服",
  create_ticket: "创建服务工单",
  query_tickets: "查询工单",
  collect_contact_info: "登记客户资料",
  get_customer_business_context: "获取业务客户资料",
  get_current_time: "获取当前时间",
};

function parseToolMeta(toolName: string): { title: string; source: string; isMcp: boolean } {
  const builtin = BUILTIN_LABELS[toolName];
  if (builtin) {
    return { title: builtin, source: `内置 · ${toolName}`, isMcp: false };
  }
  const sepIdx = toolName.indexOf("__");
  if (sepIdx > 0) {
    const source = toolName.slice(0, sepIdx);
    const method = toolName.slice(sepIdx + 2) || toolName;
    return { title: method, source: `MCP · ${source}`, isMcp: true };
  }
  return { title: toolName, source: "工具调用", isMcp: false };
}

function formatDuration(ms?: number | null): string {
  if (!ms || ms <= 0) return "";
  return ms >= 1000 ? `${(ms / 1000).toFixed(2)}s` : `${ms}ms`;
}

function formatDetailBlock(value: unknown): string {
  if (value === null || value === undefined || value === "") return "";
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!trimmed) return "";
    if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
      try {
        return JSON.stringify(JSON.parse(trimmed), null, 2);
      } catch {
        return trimmed;
      }
    }
    return trimmed;
  }
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

export function ToolCallList({
  items,
  fmtTime,
  emptyText = "暂无工具调用记录",
}: {
  items?: ToolCallItem[] | null;
  fmtTime: (iso?: string) => string;
  emptyText?: string;
}) {
  const [expandedKeys, setExpandedKeys] = useState<Record<string, boolean>>({});

  if (!items?.length) {
    return <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={emptyText} />;
  }

  const toggle = (key: string) => {
    setExpandedKeys((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 8, width: "100%" }}>
      {items.map((tc, idx) => {
        const key = String(tc.id ?? `${tc.tool_name}-${tc.created_at}-${idx}`);
        const { title, source, isMcp } = parseToolMeta(tc.tool_name || "unknown");
        const duration = formatDuration(tc.duration_ms);
        const argsText = formatDetailBlock(tc.args);
        const resultText = formatDetailBlock(tc.result);
        const hasDetails = Boolean(argsText || resultText);
        const isOpen = Boolean(expandedKeys[key]);

        return (
          <div
            key={key}
            style={{
              width: "100%",
              boxSizing: "border-box",
              display: "flex",
              flexDirection: "column",
              gap: 6,
              padding: "10px 12px",
              borderRadius: 10,
              border: tc.is_error ? "1px solid #fecaca" : "1px solid #eef2f7",
              background: tc.is_error ? "#fef2f2" : "#fafbfd",
              transition: "border-color .15s ease, background .15s ease",
            }}
          >
            <div
              onClick={hasDetails ? () => toggle(key) : undefined}
              style={{
                display: "flex",
                flexDirection: "column",
                gap: 6,
                cursor: hasDetails ? "pointer" : "default",
                minWidth: 0,
              }}
            >
              {/* Row 1: status icon + single-line tool title + latency pill */}
              <div style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0 }}>
                {tc.is_error ? (
                  <CloseCircleFilled style={{ color: "#ef4444", fontSize: 13.5, flexShrink: 0 }} />
                ) : (
                  <CheckCircleFilled style={{ color: "#10b981", fontSize: 13.5, flexShrink: 0 }} />
                )}
                <Tooltip title={tc.tool_name}>
                  <span
                    style={{
                      flex: 1,
                      minWidth: 0,
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                      whiteSpace: "nowrap",
                      fontWeight: 600,
                      fontSize: 13,
                      color: tc.is_error ? "#991b1b" : "#0f172a",
                      fontFamily: isMcp ? "ui-monospace, SFMono-Regular, Menlo, monospace" : "inherit",
                    }}
                  >
                    {title}
                  </span>
                </Tooltip>
                {duration && (
                  <span
                    style={{
                      flexShrink: 0,
                      whiteSpace: "nowrap",
                      fontVariantNumeric: "tabular-nums",
                      fontSize: 11.5,
                      lineHeight: "18px",
                      padding: "0 7px",
                      borderRadius: 999,
                      background: tc.is_error ? "#fee2e2" : "#eef2f7",
                      color: tc.is_error ? "#b91c1c" : "#475569",
                      fontWeight: 500,
                    }}
                  >
                    {duration}
                  </span>
                )}
              </div>

              {/* Row 2: source meta + timestamp & optional expand chevron */}
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, minWidth: 0 }}>
                <span
                  style={{
                    flex: 1,
                    minWidth: 0,
                    overflow: "hidden",
                    textOverflow: "ellipsis",
                    whiteSpace: "nowrap",
                    fontSize: 11.5,
                    color: "#64748b",
                    paddingLeft: 21,
                  }}
                >
                  {source}
                </span>
                <span
                  style={{
                    flexShrink: 0,
                    whiteSpace: "nowrap",
                    display: "inline-flex",
                    alignItems: "center",
                    gap: 6,
                    fontSize: 11.5,
                    color: "#94a3b8",
                    fontVariantNumeric: "tabular-nums",
                  }}
                >
                  <span>{fmtTime(tc.created_at)}</span>
                  {hasDetails && (
                    <span style={{ fontSize: 10, color: "#94a3b8", display: "inline-flex", alignItems: "center" }}>
                      {isOpen ? <DownOutlined /> : <RightOutlined />}
                    </span>
                  )}
                </span>
              </div>
            </div>

            {isOpen && hasDetails && (
              <div
                style={{
                  marginTop: 4,
                  paddingTop: 8,
                  borderTop: "1px dashed #e2e8f0",
                  display: "flex",
                  flexDirection: "column",
                  gap: 6,
                }}
              >
                {argsText && (
                  <div>
                    <Text type="secondary" style={{ fontSize: 11, display: "block", marginBottom: 3 }}>
                      参数
                    </Text>
                    <pre
                      style={{
                        margin: 0,
                        maxHeight: 160,
                        overflow: "auto",
                        whiteSpace: "pre-wrap",
                        wordBreak: "break-word",
                        fontSize: 11.5,
                        lineHeight: 1.45,
                        background: "#fff",
                        border: "1px solid #e2e8f0",
                        borderRadius: 6,
                        padding: 8,
                        color: "#334155",
                      }}
                    >
                      {argsText}
                    </pre>
                  </div>
                )}
                {resultText && (
                  <div>
                    <Text type="secondary" style={{ fontSize: 11, display: "block", marginBottom: 3 }}>
                      返回摘要
                    </Text>
                    <pre
                      style={{
                        margin: 0,
                        maxHeight: 160,
                        overflow: "auto",
                        whiteSpace: "pre-wrap",
                        wordBreak: "break-word",
                        fontSize: 11.5,
                        lineHeight: 1.45,
                        background: "#fff",
                        border: "1px solid #e2e8f0",
                        borderRadius: 6,
                        padding: 8,
                        color: "#334155",
                      }}
                    >
                      {resultText}
                    </pre>
                  </div>
                )}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
