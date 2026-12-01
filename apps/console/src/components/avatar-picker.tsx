import { useEffect, useState } from "react";
import { DeleteOutlined, LinkOutlined, UploadOutlined, UserOutlined } from "@ant-design/icons";
import { Avatar, Button, Form, Input, Modal, Space, Tooltip, Typography, Upload } from "antd";
import { patch } from "../api";
import { useSession } from "../session";
import { run, toast } from "../ui";

const { Text } = Typography;

export const PRESET_AVATARS: { label: string; url: string }[] = [
  { label: "资深顾问 · 蓝紫", url: "/avatars/advisor-female.jpg" },
  { label: "商务专员 · 深海", url: "/avatars/specialist-male.jpg" },
  { label: "亲和坐席 · 青绿", url: "/avatars/support-female.jpg" },
  { label: "技术专家 · 靛青", url: "/avatars/tech-male.jpg" },
  { label: "VIP 管家 · 琥珀", url: "/avatars/vip-concierge.jpg" },
  { label: "AI 助手 · 蓝紫", url: "/avatars/ai-assistant.jpg" },
  { label: "智能专家 · 青翠", url: "/avatars/ai-expert.jpg" },
  { label: "灵答官方 Logo", url: "/logo.png" },
];

export function AvatarPicker({
  value,
  onChange,
  disabled,
  fallbackText = "客",
}: {
  value?: string | null;
  onChange: (url: string | null) => void;
  disabled?: boolean;
  fallbackText?: string;
}) {
  const [uploading, setUploading] = useState(false);
  const [showUrlInput, setShowUrlInput] = useState(false);
  const matchedPreset = PRESET_AVATARS.find((p) => p.url === value);
  const isInternalUrl = Boolean(
    value && (value.startsWith("/avatars/") || value.startsWith("/api/public/avatars/") || value === "/logo.png"),
  );
  const statusLabel = matchedPreset
    ? `已选形象：${matchedPreset.label}`
    : value?.startsWith("/api/public/avatars/")
      ? "已上传自定义头像"
      : value
        ? "已使用外部图片链接"
        : "默认首字头像";

  const handleUpload = async (file: File) => {
    setUploading(true);
    try {
      const fd = new FormData();
      fd.append("file", file);
      const res = await fetch("/api/v1/uploads/avatar", { method: "POST", body: fd, credentials: "include" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "上传失败");
      onChange(data.url);
      toast.ok("头像已上传");
    } catch (e: any) {
      toast.err(e?.message || "头像上传失败");
    } finally {
      setUploading(false);
    }
    return false;
  };

  return (
    <Space direction="vertical" size={10} style={{ width: "100%" }}>
      <div style={{ display: "flex", alignItems: "center", gap: 14, flexWrap: "wrap" }}>
        <Avatar
          size={56}
          src={value || undefined}
          icon={!value && !fallbackText ? <UserOutlined /> : undefined}
          style={{ background: "#4f46e5", border: "2px solid #e2e8f0", flexShrink: 0 }}
        >
          {(fallbackText || "客").slice(0, 1)}
        </Avatar>
        <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
          <Space wrap size={8}>
            <Upload
              showUploadList={false}
              accept="image/png,image/jpeg,image/webp,image/gif"
              disabled={disabled || uploading}
              beforeUpload={(file) => {
                void handleUpload(file);
                return false;
              }}
            >
              <Button icon={<UploadOutlined />} loading={uploading} disabled={disabled}>
                上传本地头像
              </Button>
            </Upload>
            {value && (
              <Button icon={<DeleteOutlined />} disabled={disabled} onClick={() => onChange(null)}>
                恢复首字头像
              </Button>
            )}
          </Space>
          <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
            <Text type="secondary" style={{ fontSize: 12 }}>
              {statusLabel}
            </Text>
            {!disabled && (
              <Button
                size="small"
                type="link"
                icon={<LinkOutlined />}
                style={{ padding: 0, height: 18, fontSize: 12 }}
                onClick={() => setShowUrlInput((s) => !s)}
              >
                {showUrlInput ? "收起链接输入" : "使用外部链接"}
              </Button>
            )}
          </div>
        </div>
      </div>

      <div>
        <Text type="secondary" style={{ fontSize: 12, display: "block", marginBottom: 6 }}>
          快速选择预设形象：
        </Text>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
          {PRESET_AVATARS.map((p) => {
            const selected = value === p.url;
            return (
              <Tooltip title={p.label} key={p.label}>
                <button
                  type="button"
                  disabled={disabled}
                  onClick={() => {
                    onChange(p.url);
                    setShowUrlInput(false);
                  }}
                  style={{
                    width: 46,
                    height: 46,
                    borderRadius: "50%",
                    padding: 2,
                    border: selected ? "2px solid #4f46e5" : "1px solid #cbd5e1",
                    background: "#fff",
                    cursor: disabled ? "not-allowed" : "pointer",
                    boxShadow: selected ? "0 0 0 3px rgba(79,70,229,0.18)" : undefined,
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    overflow: "hidden",
                  }}
                >
                  <img src={p.url} alt={p.label} style={{ width: "100%", height: "100%", borderRadius: "50%", objectFit: "cover" }} />
                </button>
              </Tooltip>
            );
          })}
        </div>
      </div>

      {(showUrlInput || Boolean(value && !isInternalUrl)) && (
        <Input
          size="small"
          disabled={disabled}
          value={isInternalUrl ? "" : (value ?? "")}
          onChange={(e) => onChange(e.target.value || null)}
          placeholder="输入外部头像图片地址 (https://...)"
        />
      )}
    </Space>
  );
}

export function ProfileModal({
  open,
  onClose,
  teamId,
  initialProfile,
}: {
  open: boolean;
  onClose: () => void;
  teamId?: string;
  initialProfile?: { nickname?: string | null; title?: string | null; avatar?: string | null };
}) {
  const { me, refresh } = useSession();
  const [form] = Form.useForm();
  const [avatar, setAvatar] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (open && me?.user) {
      form.setFieldsValue({
        nickname: initialProfile?.nickname || me.user.nickname || "",
        title: initialProfile?.title ?? me.user.title ?? "",
      });
      setAvatar(initialProfile?.avatar !== undefined ? initialProfile.avatar : (me.user.avatar ?? null));
    }
  }, [open, me?.user, initialProfile?.nickname, initialProfile?.title, initialProfile?.avatar, form]);

  const submit = async (values: { nickname: string; title?: string }) => {
    setSaving(true);
    const res = await run(
      () =>
        patch("/me/profile", {
          nickname: values.nickname,
          title: values.title ?? "",
          avatar,
          ...(teamId ? { teamId } : {}),
        }),
      "个人客服形象已更新",
    );
    setSaving(false);
    if (res) {
      await refresh();
      onClose();
    }
  };

  return (
    <Modal open={open} onCancel={onClose} footer={null} title="个人资料与客服形象设置" width={500} destroyOnHidden>
      <Form form={form} layout="vertical" onFinish={submit}>
        <Form.Item label="客服头像">
          <AvatarPicker value={avatar} onChange={setAvatar} fallbackText={form.getFieldValue("nickname") || me?.user?.nickname || "客"} />
        </Form.Item>
        <Form.Item name="nickname" label="对外客服昵称 / 姓名" rules={[{ required: true, message: "请输入客服名称" }]}>
          <Input placeholder="例如：林晓 · 产品顾问" maxLength={40} />
        </Form.Item>
        <Form.Item name="title" label="坐席头衔 / 工号（选填）">
          <Input placeholder="例如：资深客服主管 · 工号 008" maxLength={40} />
        </Form.Item>
        <div style={{ textAlign: "right" }}>
          <Space>
            <Button onClick={onClose}>取消</Button>
            <Button type="primary" htmlType="submit" loading={saving}>
              保存设置
            </Button>
          </Space>
        </div>
      </Form>
    </Modal>
  );
}
