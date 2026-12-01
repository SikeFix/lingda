import { useState } from "react";
import { Col, Image, Input, Row, Segmented } from "antd";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";

export function Markdown({ children }: { children: string }) {
  return (
    <div className="ld-md">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          a: ({ node: _node, ...props }) => <a {...props} target="_blank" rel="noopener noreferrer" />,
          img: ({ node: _node, src, alt }) => (
            <Image
              src={src}
              alt={alt || "图片"}
              style={{ maxWidth: 240, maxHeight: 190, borderRadius: 10, objectFit: "cover", display: "block", margin: "4px 0" }}
            />
          ),
        }}
      >
        {children}
      </ReactMarkdown>
    </div>
  );
}

/** 会话消息内容渲染：支持访客与客服发送的图片缩略图与点击大图预览 */
export function ChatMessageContent({ content, isVisitor }: { content: string; isVisitor?: boolean }) {
  if (!isVisitor) return <Markdown>{content}</Markdown>;
  const parts = content.split(/(!\[[^\]]*\]\([^)\s]+\))/g).filter(Boolean);
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
      {parts.map((part, i) => {
        const m = part.match(/^!\[([^\]]*)\]\(([^)\s]+)\)$/);
        if (m && (m[2].startsWith("/api/public/files/") || /^https?:\/\//.test(m[2]))) {
          return (
            <Image
              key={i}
              src={m[2]}
              alt={m[1] || "访客图片"}
              style={{ maxWidth: 220, maxHeight: 180, borderRadius: 10, objectFit: "cover", display: "block" }}
            />
          );
        }
        return (
          <span key={i} style={{ whiteSpace: "pre-wrap" }}>
            {part}
          </span>
        );
      })}
    </div>
  );
}

export function MarkdownEditor({
  value,
  onChange,
  disabled,
  minRows = 10,
  defaultMode = "preview",
  placeholder,
}: {
  value: string;
  onChange: (v: string) => void;
  disabled?: boolean;
  minRows?: number;
  defaultMode?: "preview" | "edit" | "split";
  placeholder?: string;
}) {
  const [mode, setMode] = useState<"preview" | "edit" | "split">(disabled ? "preview" : value ? defaultMode : "edit");

  const previewBox = (
    <div
      onDoubleClick={() => !disabled && mode === "preview" && setMode("edit")}
      style={{
        minHeight: Math.max(180, minRows * 22),
        maxHeight: 520,
        overflowY: "auto",
        padding: "12px 14px",
        borderRadius: 8,
        border: "1px solid #d9d9d9",
        background: "#fff",
        fontSize: 14,
        lineHeight: 1.6,
      }}
    >
      {value?.trim() ? <Markdown>{value}</Markdown> : <span style={{ color: "#94a3b8" }}>{placeholder ?? "暂无内容"}</span>}
    </div>
  );

  const editorBox = (
    <Input.TextArea
      autoSize={{ minRows, maxRows: 24 }}
      value={value}
      disabled={disabled}
      placeholder={placeholder}
      style={{ fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace", fontSize: 13 }}
      onChange={(e) => onChange(e.target.value)}
    />
  );

  return (
    <div>
      {!disabled && (
        <div style={{ display: "flex", justifyContent: "flex-end", marginBottom: 8 }}>
          <Segmented
            size="small"
            value={mode}
            onChange={(v) => setMode(v as any)}
            options={[
              { value: "preview", label: "预览" },
              { value: "edit", label: "编辑" },
              { value: "split", label: "分栏" },
            ]}
          />
        </div>
      )}
      {mode === "preview" ? (
        previewBox
      ) : mode === "edit" ? (
        editorBox
      ) : (
        <Row gutter={12}>
          <Col xs={24} md={12}>
            {editorBox}
          </Col>
          <Col xs={24} md={12}>
            {previewBox}
          </Col>
        </Row>
      )}
    </div>
  );
}
