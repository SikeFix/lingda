import { useEffect, useRef, useState } from "react";
import {
  CheckCircleOutlined,
  CloseCircleOutlined,
  CodeOutlined,
  CopyOutlined,
  ExportOutlined,
  FullscreenExitOutlined,
  FullscreenOutlined,
  LoadingOutlined,
  ReloadOutlined,
  SendOutlined,
  ThunderboltOutlined,
} from "@ant-design/icons";
import { Avatar, Button, Drawer, Input, Space, Tag, Tooltip, Typography } from "antd";
import { streamSSE } from "./api";
import { Markdown } from "./markdown";
import { toast } from "./ui";

const { Text } = Typography;

const TOOL_LABELS: Record<string, string> = {
  list_workspace: "查看当前配置",
  create_project: "创建项目",
  upsert_agent: "配置 AI 客服",
  add_knowledge: "导入知识库",
  upsert_skill: "配置 Skill",
  add_tool_source: "接入工具",
  create_channel: "生成发布渠道",
};

const QUICK_PROMPTS = [
  "我想从零搭建一个网站 AI 客服，先问我几个问题吧",
  "帮我优化当前客服的提示词和快捷问题",
  "帮我导入官网作为知识库并绑定给客服",
  "查看当前项目配置并给出改进建议",
];

type ChannelDelivery = {
  name: string;
  kind: string;
  chat_url: string;
  embed_code: string | null;
  ai_integration_prompt: string | null;
};

type Block =
  | { type: "text"; text: string }
  | { type: "tool"; id: string; name: string; done: boolean; isError?: boolean };

type Msg = {
  role: "user" | "assistant" | "system";
  text?: string;
  blocks?: Block[];
  channels?: ChannelDelivery[];
};

export function openCopilot(prompt?: string) {
  window.dispatchEvent(new CustomEvent("lingda:copilot", { detail: { prompt } }));
}

export function CopilotDrawer({ teamId, projectId }: { teamId: string; projectId?: string }) {
  const [open, setOpen] = useState(false);
  const [wide, setWide] = useState(false);
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [history, setHistory] = useState<any[]>([]);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const listRef = useRef<HTMLDivElement>(null);
  const stickBottomRef = useRef(true);
  const stateRef = useRef({ teamId, projectId, history, busy });
  stateRef.current = { teamId, projectId, history, busy };

  const scrollToBottom = (force = false) => {
    const el = listRef.current;
    if (!el) return;
    if (!force && !stickBottomRef.current) return;
    requestAnimationFrame(() => {
      el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
    });
  };

  useEffect(() => {
    scrollToBottom();
  }, [msgs]);

  const send = async (override?: string) => {
    const t = (override ?? text).trim();
    const cur = stateRef.current;
    if (!t || cur.busy) return;
    if (!override) setText("");
    stickBottomRef.current = true;
    setBusy(true);
    setMsgs((m) => [...m, { role: "user", text: t }, { role: "assistant", blocks: [] }]);
    const updateLast = (fn: (last: Msg) => Msg) =>
      setMsgs((m) => {
        const copy = [...m];
        copy[copy.length - 1] = fn(copy[copy.length - 1]);
        return copy;
      });
    try {
      await streamSSE(
        `/teams/${cur.teamId}/copilot/chat`,
        { projectId: cur.projectId ?? null, text: t, history: cur.history },
        (event, data) => {
          if (event === "delta") {
            updateLast((l) => {
              const blocks = [...(l.blocks ?? [])];
              const tail = blocks[blocks.length - 1];
              if (tail && tail.type === "text") {
                blocks[blocks.length - 1] = { type: "text", text: tail.text + data.text };
              } else {
                blocks.push({ type: "text", text: data.text });
              }
              return { ...l, blocks };
            });
          } else if (event === "tool_start") {
            updateLast((l) => ({
              ...l,
              blocks: [...(l.blocks ?? []), { type: "tool", id: data.id, name: data.name, done: false }],
            }));
          } else if (event === "tool_end") {
            updateLast((l) => ({
              ...l,
              blocks: (l.blocks ?? []).map((b) =>
                b.type === "tool" && b.id === data.id ? { ...b, done: true, isError: data.isError } : b,
              ),
            }));
          } else if (event === "history") {
            setHistory(data);
          } else if (event === "done") {
            if (Array.isArray(data.channels) && data.channels.length) {
              updateLast((l) => ({ ...l, channels: data.channels }));
            }
            if (data.mutated) {
              window.dispatchEvent(new Event("lingda:refresh"));
              toast.ok("配置已自动更新");
            }
          } else if (event === "error") {
            updateLast((l) => ({ ...l, role: "system", text: `出错：${data.message}` }));
          }
        },
      );
    } catch (e: any) {
      updateLast((l) => ({ ...l, role: "system", text: `出错：${e.message}` }));
    }
    setBusy(false);
    scrollToBottom(true);
  };

  useEffect(() => {
    const onOpen = (e: Event) => {
      const prompt = (e as CustomEvent<{ prompt?: string }>).detail?.prompt;
      setOpen(true);
      if (prompt) setTimeout(() => send(prompt), 60);
    };
    window.addEventListener("lingda:copilot", onOpen);
    return () => window.removeEventListener("lingda:copilot", onOpen);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const lastAssistant = [...msgs].reverse().find((m) => m.role === "assistant");
  const lastText =
    lastAssistant?.blocks
      ?.filter((b): b is Extract<Block, { type: "text" }> => b.type === "text")
      .map((b) => b.text)
      .join("\n") ?? "";
  const isAskingMode =
    !!lastAssistant &&
    !lastAssistant.blocks?.some((b) => b.type === "tool" && b.name !== "list_workspace") &&
    /按默认创建|确认|偏好/.test(lastText);

  const followups = isAskingMode
    ? [
        { label: "按默认方案直接创建", prompt: "按默认创建" },
        { label: "自定义主色与快捷问题", prompt: "我想自定义客服主题色和几个访客快捷问题：" },
      ]
    : [
        { label: "补充常见 FAQ 知识库", prompt: "帮我再生成并导入一份常见客户问题 FAQ 到知识库，并绑定给当前客服" },
        { label: "查看全栈 AI 接入提示词", prompt: "生成或查看当前渠道的 AI 一键接入提示词和嵌入代码" },
        { label: "优化客服提示词", prompt: "帮我继续优化当前客服的系统提示词和欢迎语，让表达更自然专业" },
      ];

  const drawerWidth = wide ? Math.min(920, Math.round(window.innerWidth * 0.92)) : 580;

  return (
    <Drawer
      open={open}
      width={drawerWidth}
      onClose={() => setOpen(false)}
      title={
        <Space>
          <ThunderboltOutlined style={{ color: "#4F46E5" }} />
          <span>AI 配置助手</span>
        </Space>
      }
      extra={
        <Space size={6}>
          <Tooltip title={wide ? "还原标准宽度" : "放大宽屏显示"}>
            <Button
              size="small"
              icon={wide ? <FullscreenExitOutlined /> : <FullscreenOutlined />}
              onClick={() => setWide((w) => !w)}
            >
              {wide ? "标准" : "宽屏"}
            </Button>
          </Tooltip>
          <Button size="small" icon={<ReloadOutlined />} onClick={() => (setMsgs([]), setHistory([]))}>
            清空
          </Button>
        </Space>
      }
      styles={{ body: { padding: 0, display: "flex", flexDirection: "column", height: "100%" } }}
    >
      <div
        ref={listRef}
        className="ld-chat-scroll"
        onScroll={() => {
          const el = listRef.current;
          if (!el) return;
          stickBottomRef.current = el.scrollHeight - el.scrollTop - el.clientHeight <= 120;
        }}
      >
        {!msgs.length && (
          <div style={{ padding: "24px 8px" }}>
            <div style={{ textAlign: "center", marginBottom: 20 }}>
              <Avatar size={44} icon={<ThunderboltOutlined />} style={{ background: "#4F46E5", marginBottom: 10 }} />
              <div style={{ fontWeight: 600, fontSize: 15 }}>先沟通需求，再一键配置</div>
              <Text type="secondary" style={{ fontSize: 13 }}>
                告诉我你想做什么，或直接粘贴文档/网址，我会先简短确认再帮你一次性配好客服、知识库与渠道
              </Text>
            </div>
            <Space direction="vertical" size={8} style={{ width: "100%" }}>
              {QUICK_PROMPTS.map((q) => (
                <Button key={q} block style={{ textAlign: "left", height: "auto", padding: "10px 14px", whiteSpace: "normal" }} onClick={() => send(q)}>
                  {q}
                </Button>
              ))}
            </Space>
          </div>
        )}

        {msgs.map((m, i) =>
          m.role === "system" ? (
            <div key={i} className="ld-chat-row" style={{ textAlign: "center" }}>
              <Tag color="error">{m.text}</Tag>
            </div>
          ) : m.role === "user" ? (
            <div key={i} className="ld-chat-row" style={{ display: "flex", justifyContent: "flex-end" }}>
              <div className="ld-bubble ld-bubble-user" style={{ whiteSpace: "pre-wrap" }}>
                {m.text}
              </div>
            </div>
          ) : (
            (() => {
              const blocks = m.blocks ?? [];
              const isLast = busy && i === msgs.length - 1;
              const hasRunningTool = blocks.some((b) => b.type === "tool" && !b.done);
              return (
                <div key={i} className="ld-chat-row" style={{ display: "flex", alignItems: "flex-start", gap: 8 }}>
                  <Avatar size={28} icon={<ThunderboltOutlined />} style={{ background: "#4F46E5", flexShrink: 0, marginTop: 2 }} />
                  <div className="ld-bubble ld-bubble-bot">
                    {blocks.map((b, bi) =>
                      b.type === "tool" ? (
                        <div key={b.id} className={`ld-tool-step ${b.done ? (b.isError ? "error" : "done") : "running"}`}>
                          {b.done ? b.isError ? <CloseCircleOutlined /> : <CheckCircleOutlined /> : <LoadingOutlined />}
                          <span>{TOOL_LABELS[b.name] ?? b.name}</span>
                        </div>
                      ) : (
                        <div key={bi} style={{ marginTop: bi > 0 ? 6 : 0 }}>
                          <Markdown>{b.text}</Markdown>
                        </div>
                      ),
                    )}

                    {!!m.channels?.length && !isLast && (
                      <div
                        style={{
                          marginTop: 10,
                          padding: "10px 12px",
                          background: "#f8fafc",
                          border: "1px solid #e2e8f0",
                          borderRadius: 10,
                          display: "flex",
                          flexDirection: "column",
                          gap: 8,
                        }}
                      >
                        <Text strong style={{ fontSize: 12, color: "#475569" }}>
                          快捷交付与一键接入
                        </Text>
                        {m.channels.map((ch) => (
                          <div key={ch.chat_url} style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                            <Text style={{ fontSize: 12.5 }} strong>
                              {ch.name}
                            </Text>
                            <Space wrap size={6}>
                              {ch.embed_code && (
                                <Button
                                  size="small"
                                  icon={<CodeOutlined />}
                                  onClick={() => {
                                    navigator.clipboard?.writeText(ch.embed_code!);
                                    toast.ok("已复制浮窗嵌入代码");
                                  }}
                                >
                                  复制浮窗代码
                                </Button>
                              )}
                              {ch.ai_integration_prompt && (
                                <Button
                                  size="small"
                                  type="primary"
                                  ghost
                                  icon={<CopyOutlined />}
                                  onClick={() => {
                                    navigator.clipboard?.writeText(ch.ai_integration_prompt!);
                                    toast.ok("已复制全栈 AI 接入提示词");
                                  }}
                                >
                                  复制 AI 接入提示词
                                </Button>
                              )}
                              <Button size="small" icon={<ExportOutlined />} href={ch.chat_url} target="_blank">
                                打开测试页
                              </Button>
                            </Space>
                          </div>
                        ))}
                      </div>
                    )}

                    {isLast && !blocks.length && (
                      <Space size={8} style={{ color: "#64748b", fontSize: 13 }}>
                        <span className="ld-typing-dots">
                          <i />
                          <i />
                          <i />
                        </span>
                        <span>正在思考…</span>
                      </Space>
                    )}
                    {isLast && blocks.length > 0 && !hasRunningTool && (
                      <div style={{ marginTop: 6, display: "flex", alignItems: "center", gap: 8, color: "#94a3b8", fontSize: 12 }}>
                        <span className="ld-typing-dots">
                          <i />
                          <i />
                          <i />
                        </span>
                        <span>正在继续处理…</span>
                      </div>
                    )}
                  </div>
                </div>
              );
            })()
          ),
        )}
      </div>

      {!busy && msgs.length > 0 && (
        <div
          style={{
            padding: "8px 12px 0",
            background: "#fff",
            borderTop: "1px solid #f1f5f9",
            display: "flex",
            flexWrap: "wrap",
            gap: 6,
          }}
        >
          {followups.map((f) => (
            <Button
              key={f.label}
              size="small"
              shape="round"
              style={{ fontSize: 12 }}
              onClick={() => (f.prompt.endsWith("：") ? setText(f.prompt) : send(f.prompt))}
            >
              {f.label}
            </Button>
          ))}
        </div>
      )}

      <div style={{ padding: 12, borderTop: !busy && msgs.length > 0 ? "none" : "1px solid #f0f0f0", display: "flex", gap: 8, alignItems: "flex-end", background: "#fff" }}>
        <Input.TextArea
          autoSize={{ minRows: 1, maxRows: 5 }}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              send();
            }
          }}
          placeholder="可以直接回答问题、粘贴产品介绍/网址，或输入「按默认创建」"
        />
        <Button type="primary" icon={<SendOutlined />} loading={busy} disabled={!text.trim()} onClick={() => send()} />
      </div>
    </Drawer>
  );
}
