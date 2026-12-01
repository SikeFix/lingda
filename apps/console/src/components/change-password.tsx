import { useState } from "react";
import { Form, Input, Modal } from "antd";
import { post } from "../api";
import { toast } from "../ui";

/** 自部署本地账号：修改密码 */
export function ChangePasswordModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [form] = Form.useForm();
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    const v = await form.validateFields();
    setBusy(true);
    try {
      await post("/api/auth/local/password", { current: v.current, password: v.password });
      toast.ok("密码已修改");
      form.resetFields();
      onClose();
    } catch (e: any) {
      toast.err(e?.message ?? "修改失败");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal title="修改密码" open={open} onCancel={onClose} onOk={submit} confirmLoading={busy} okText="保存" destroyOnClose>
      <Form form={form} layout="vertical" requiredMark={false}>
        <Form.Item name="current" label="当前密码" rules={[{ required: true, message: "请输入当前密码" }]}>
          <Input.Password autoComplete="current-password" />
        </Form.Item>
        <Form.Item name="password" label="新密码" rules={[{ required: true, min: 8, message: "新密码至少 8 位" }]}>
          <Input.Password autoComplete="new-password" />
        </Form.Item>
        <Form.Item
          name="confirm"
          label="确认新密码"
          dependencies={["password"]}
          rules={[
            { required: true, message: "请再次输入新密码" },
            ({ getFieldValue }) => ({
              validator: (_, v) => (v === getFieldValue("password") ? Promise.resolve() : Promise.reject(new Error("两次输入不一致"))),
            }),
          ]}
        >
          <Input.Password autoComplete="new-password" />
        </Form.Item>
      </Form>
    </Modal>
  );
}
