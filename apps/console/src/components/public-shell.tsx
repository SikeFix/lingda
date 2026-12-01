import { useEffect, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router";
import {
  CheckCircleOutlined,
  MenuOutlined,
  MessageOutlined,
  SafetyCertificateOutlined,
} from "@ant-design/icons";
import { Avatar, Button, Col, Dropdown, Form, Grid, Input, Modal, Result, Row, Select, Space, Tag, Typography } from "antd";
import { useSession } from "../session";
import { LangSwitch, useI18n } from "../i18n";
import { toast } from "../ui";

const { Text, Paragraph } = Typography;

export type InquiryType = "demo" | "private" | "custom" | "pricing" | "partner";

export function InquiryModal({
  open,
  defaultType = "demo",
  onClose,
}: {
  open: boolean;
  defaultType?: InquiryType;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const [form] = Form.useForm();
  const [busy, setBusy] = useState(false);
  const [ticketNo, setTicketNo] = useState<string | null>(null);

  const inquiryOptions: { value: InquiryType; label: string }[] = [
    { value: "demo", label: t("预约产品演示", "Book a Product Demo") },
    { value: "private", label: t("私有化部署评估", "Private Deployment Assessment") },
    { value: "custom", label: t("企业定制与业务系统对接", "Enterprise Custom Integration") },
    { value: "pricing", label: t("套餐选购与对公开票咨询", "Plans & Enterprise Invoicing") },
    { value: "partner", label: t("渠道合作与生态对接", "Partnership & Ecosystem") },
  ];

  useEffect(() => {
    if (open) {
      setTicketNo(null);
      form.setFieldsValue({ type: defaultType });
    }
  }, [open, defaultType, form]);

  const submit = async (values: any) => {
    setBusy(true);
    try {
      const res = await fetch("/api/public/inquiries", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(values),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || t("提交失败，请稍后重试", "Submission failed, please retry"));
      setTicketNo(data.ticketNo || "LD-RECEIVED");
      form.resetFields();
    } catch (e: any) {
      toast.err(e?.message || t("提交失败，请稍后重试", "Submission failed, please retry"));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      onCancel={onClose}
      footer={null}
      width={520}
      centered
      destroyOnHidden
      title={
        <Space size={8}>
          <SafetyCertificateOutlined style={{ color: "#2563eb" }} />
          <span>{t("预约产品演示 / 商务咨询", "Book a Demo / Business Inquiry")}</span>
        </Space>
      }
    >
      {ticketNo ? (
        <Result
          status="success"
          title={t("您的咨询已登记受理", "Inquiry Received")}
          subTitle={
            <span>
              {t("受理编号：", "Reference No.: ")}
              <Text strong code>
                {ticketNo}
              </Text>
              {t(
                "。企业解决方案顾问将在 1 个工作日内通过您预留的联系方式与您对接。",
                ". Our solutions team will reach out within 1 business day.",
              )}
            </span>
          }
          extra={[
            <Button
              key="widget"
              icon={<MessageOutlined />}
              onClick={() => {
                onClose();
                (window as any).LingDa?.open?.();
              }}
            >
              {t("立即在线咨询 AI 顾问", "Chat with AI Advisor Now")}
            </Button>,
            <Button key="ok" type="primary" className="ld-btn-primary-dark" onClick={onClose}>
              {t("返回浏览", "Continue Browsing")}
            </Button>,
          ]}
        />
      ) : (
        <>
          <Paragraph type="secondary" style={{ fontSize: 13.5, marginBottom: 18 }}>
            {t(
              "请填写您的企业联系信息与业务诉求，我们将安排技术顾问为您演示场景闭环、评估 MCP / OpenAPI 集成方案或提供私有化部署报价。",
              "Share your organization details and goals so our solutions engineer can prepare a live demo, MCP/OpenAPI integration review, or private deployment quote.",
            )}
          </Paragraph>
          <Form form={form} layout="vertical" initialValues={{ type: defaultType }} onFinish={submit}>
            <Row gutter={12}>
              <Col xs={24} sm={12}>
                <Form.Item name="name" label={t("联系人姓名", "Contact Name")} rules={[{ required: true, message: t("请输入您的姓名", "Please enter your name") }]}>
                  <Input placeholder={t("例如：张明", "e.g. Alex Chen")} maxLength={60} />
                </Form.Item>
              </Col>
              <Col xs={24} sm={12}>
                <Form.Item name="company" label={t("企业 / 组织名称", "Company / Organization")} rules={[{ required: true, message: t("请输入公司或团队名称", "Please enter company name") }]}>
                  <Input placeholder={t("例如：星海科技有限公司", "e.g. Acme Cloud Inc.")} maxLength={120} />
                </Form.Item>
              </Col>
            </Row>
            <Row gutter={12}>
              <Col xs={24} sm={12}>
                <Form.Item
                  name="contact"
                  label={t("联系方式（手机 / 微信 / 企业邮箱）", "Contact (Phone / WeChat / Work Email)")}
                  rules={[{ required: true, message: t("请输入有效的联系方式", "Please enter a valid contact") }]}
                >
                  <Input placeholder={t("手机号、微信号或企业邮箱", "Phone, WeChat, or work email")} maxLength={120} />
                </Form.Item>
              </Col>
              <Col xs={24} sm={12}>
                <Form.Item name="scale" label={t("团队 / 坐席规模（选填）", "Team Size (Optional)")}>
                  <Select
                    allowClear
                    placeholder={t("请选择团队规模", "Select team size")}
                    options={[
                      { value: "10人以内", label: t("10 人以内创业团队", "Under 10 seats") },
                      { value: "10-50人", label: t("10 - 50 人成长型团队", "10 - 50 seats") },
                      { value: "50-200人", label: t("50 - 200 人中型企业", "50 - 200 seats") },
                      { value: "200人以上", label: t("200 人以上中大型企业", "200+ seats") },
                    ]}
                  />
                </Form.Item>
              </Col>
            </Row>
            <Form.Item name="type" label={t("咨询事项", "Inquiry Topic")} rules={[{ required: true }]}>
              <Select options={inquiryOptions} />
            </Form.Item>
            <Form.Item name="message" label={t("需求简述（选填）", "Requirements (Optional)")}>
              <Input.TextArea
                rows={3}
                maxLength={1000}
                placeholder={t(
                  "例如：希望接入公司订单查询接口与售后工单系统，预计日均咨询量 2000+，关注私有化部署与对公开票流程。",
                  "e.g. Looking to connect order lookup APIs and after-sales ticketing, ~2,000 daily conversations, interested in private deployment.",
                )}
              />
            </Form.Item>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, marginTop: 8 }}>
              <Text type="secondary" style={{ fontSize: 12 }}>
                <CheckCircleOutlined style={{ color: "#10b981", marginRight: 5 }} />
                {t("信息仅用于商务对接与技术评估，严格保密", "Strictly confidential, used only for your consultation")}
              </Text>
              <Button type="primary" htmlType="submit" loading={busy} className="ld-btn-primary-dark" style={{ height: 40, paddingInline: 24 }}>
                {t("提交咨询", "Submit")}
              </Button>
            </div>
          </Form>
        </>
      )}
    </Modal>
  );
}

const HEADER_ANCHORS = [
  { id: "features", zh: "产品能力", en: "Capabilities" },
  { id: "solutions", zh: "行业方案", en: "Solutions" },
  { id: "security", zh: "安全合规", en: "Security" },
  { id: "pricing", zh: "定价方案", en: "Pricing" },
];

export function PublicHeader({ onOpenInquiry }: { onOpenInquiry?: (type?: InquiryType) => void }) {
  const { me } = useSession();
  const { t } = useI18n();
  const screens = Grid.useBreakpoint();
  const isMobile = !screens.md;
  const location = useLocation();
  const navigate = useNavigate();
  const [scrolled, setScrolled] = useState(false);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 12);
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  const goAnchor = (id: string) => {
    if (location.pathname === "/") {
      document.getElementById(id)?.scrollIntoView({ behavior: "smooth" });
      return;
    }
    navigate(`/#${id}`);
    setTimeout(() => {
      document.getElementById(id)?.scrollIntoView({ behavior: "smooth" });
    }, 120);
  };

  const mobileMenuItems = [
    ...HEADER_ANCHORS.map((item) => ({
      key: item.id,
      label: t(item.zh, item.en),
      onClick: () => goAnchor(item.id),
    })),
    {
      key: "docs",
      label: t("开发者文档", "Docs"),
      onClick: () => navigate("/docs"),
    },
    ...(onOpenInquiry
      ? [
          {
            key: "inquiry",
            label: t("预约演示", "Book Demo"),
            onClick: () => onOpenInquiry("demo"),
          },
        ]
      : []),
  ];

  return (
    <header className={`ld-home-nav${scrolled ? " scrolled" : ""}`}>
      <div
        className="ld-home-container"
        style={{ height: isMobile ? 60 : 68, display: "flex", alignItems: "center", justifyContent: "space-between", gap: isMobile ? 8 : 16 }}
      >
        <Link
          to="/"
          style={{
            display: "flex",
            alignItems: "center",
            gap: isMobile ? 8 : 10,
            color: "#0f172a",
            textDecoration: "none",
            fontWeight: 700,
            fontSize: isMobile ? 16 : 17,
            flexShrink: 0,
            whiteSpace: "nowrap",
          }}
        >
          <img
            src="/logo.png"
            alt="灵答 LingDa"
            style={{ width: isMobile ? 28 : 32, height: isMobile ? 28 : 32, borderRadius: 8, border: "1px solid #e2e8f0", flexShrink: 0 }}
          />
          <span style={{ letterSpacing: "-0.02em", whiteSpace: "nowrap", color: "#09090b" }}>{t("灵答", "LingDa")}</span>
          {!isMobile && (
            <span
              style={{
                fontSize: 11,
                fontWeight: 600,
                letterSpacing: "0.08em",
                color: "#71717a",
                textTransform: "uppercase",
              }}
            >
              LINGDA
            </span>
          )}
        </Link>

        {!isMobile && (
          <Space size={4}>
            {HEADER_ANCHORS.map((item) => (
              <Button key={item.id} type="text" onClick={() => goAnchor(item.id)} style={{ color: "#334155", fontWeight: 500 }}>
                {t(item.zh, item.en)}
              </Button>
            ))}
            <Link to="/docs">
              <Button
                type="text"
                style={{
                  color: location.pathname === "/docs" ? "#2563eb" : "#3f3f46",
                  fontWeight: location.pathname === "/docs" ? 600 : 500,
                }}
              >
                {t("开发者文档", "Docs")}
              </Button>
            </Link>
          </Space>
        )}

        <Space size={isMobile ? 6 : 8} style={{ flexShrink: 0 }}>
          <LangSwitch />
          {!isMobile && onOpenInquiry && (
            <Button onClick={() => onOpenInquiry("demo")} style={{ fontWeight: 500, borderColor: "#cbd5e1", color: "#0f172a" }}>
              {t("预约演示", "Book Demo")}
            </Button>
          )}
          {me?.user ? (
            <Link to="/console">
              <Button size={isMobile ? "small" : "middle"} type="primary" className="ld-btn-primary-dark" style={{ fontWeight: 500, whiteSpace: "nowrap" }}>
                <Space size={5}>
                  {me.user.avatar && <Avatar size={16} src={me.user.avatar} />}
                  <span>{t("进入控制台", "Console")}</span>
                </Space>
              </Button>
            </Link>
          ) : (
            <>
              <Link to="/login">
                <Button size={isMobile ? "small" : "middle"} type="text" style={{ fontWeight: 500, color: "#334155", whiteSpace: "nowrap" }}>
                  {t("登录", "Sign in")}
                </Button>
              </Link>
              <Link to="/login?next=%2Fconsole">
                <Button size={isMobile ? "small" : "middle"} type="primary" className="ld-btn-primary-dark" style={{ fontWeight: 500, whiteSpace: "nowrap" }}>
                  {t("免费试用", "Get Started")}
                </Button>
              </Link>
            </>
          )}
          {isMobile && (
            <Dropdown menu={{ items: mobileMenuItems }} trigger={["click"]}>
              <Button size="small" icon={<MenuOutlined />} />
            </Dropdown>
          )}
        </Space>
      </div>
    </header>
  );
}

export function PublicFooter({ onOpenInquiry }: { onOpenInquiry?: (type?: InquiryType) => void }) {
  const { t } = useI18n();
  const location = useLocation();
  const navigate = useNavigate();

  const goAnchor = (id: string) => {
    if (location.pathname === "/") {
      document.getElementById(id)?.scrollIntoView({ behavior: "smooth" });
      return;
    }
    navigate(`/#${id}`);
    setTimeout(() => {
      document.getElementById(id)?.scrollIntoView({ behavior: "smooth" });
    }, 120);
  };

  return (
    <footer style={{ borderTop: "1px solid #e2e8f0", padding: "52px 0 32px", background: "#f8fafc" }}>
      <div className="ld-home-container">
        <Row gutter={[32, 28]}>
          <Col xs={24} md={10}>
            <Space size={10} style={{ marginBottom: 12 }}>
              <img src="/logo.png" alt="灵答 LingDa" style={{ width: 28, height: 28, borderRadius: 7, border: "1px solid #e2e8f0" }} />
              <Text strong style={{ fontSize: 16, color: "#0f172a" }}>
                {t("灵答 LingDa", "LingDa AI")}
              </Text>
            </Space>
            <Paragraph style={{ color: "#64748b", maxWidth: 340, margin: "0 0 16px", lineHeight: 1.7, fontSize: 13.5 }}>
              {t(
                "企业级智能客服与业务 Agent 平台，面向成长型及中大型团队提供多端接入、MCP / OpenAPI 业务执行、混合知识库检索与人机协同服务。",
                "Enterprise AI customer service and business agent platform featuring omnichannel widgets, MCP / OpenAPI execution, hybrid RAG, and human-agent collaboration.",
              )}
            </Paragraph>
            <div
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 8,
                padding: "5px 12px",
                borderRadius: 999,
                background: "#ffffff",
                border: "1px solid #e2e8f0",
                fontSize: 12,
                color: "#475569",
              }}
            >
              <span style={{ width: 7, height: 7, borderRadius: "50%", background: "#10b981", display: "inline-block" }} />
              <span>{t("全平台服务运行正常 · kf.keorigin.com", "All systems operational · kf.keorigin.com")}</span>
            </div>
          </Col>

          <Col xs={12} sm={8} md={5}>
            <Text strong style={{ display: "block", marginBottom: 12, color: "#0f172a", fontSize: 13.5 }}>
              {t("产品与方案", "Product & Solutions")}
            </Text>
            <Space direction="vertical" size={8} style={{ fontSize: 13.5 }}>
              <a onClick={() => goAnchor("features")} style={{ color: "#64748b", cursor: "pointer" }}>
                {t("核心产品能力", "Core Capabilities")}
              </a>
              <a onClick={() => goAnchor("solutions")} style={{ color: "#64748b", cursor: "pointer" }}>
                {t("行业解决方案", "Industry Solutions")}
              </a>
              <a onClick={() => goAnchor("security")} style={{ color: "#64748b", cursor: "pointer" }}>
                {t("安全与合规架构", "Security & Compliance")}
              </a>
              <a onClick={() => goAnchor("pricing")} style={{ color: "#64748b", cursor: "pointer" }}>
                {t("定价与权益对比", "Pricing & Plans")}
              </a>
            </Space>
          </Col>

          <Col xs={12} sm={8} md={5}>
            <Text strong style={{ display: "block", marginBottom: 12, color: "#0f172a", fontSize: 13.5 }}>
              {t("开发者与支持", "Developers & Support")}
            </Text>
            <Space direction="vertical" size={8} style={{ fontSize: 13.5 }}>
              <Link to="/docs" style={{ color: "#64748b" }}>
                {t("开发者接入中心", "Developer Docs")}
              </Link>
              <a href="https://github.com/SikeFix/lingda-ai" target="_blank" rel="noopener noreferrer" style={{ color: "#64748b" }}>
                {t("GitHub 产品主页", "GitHub Showcase")}
              </a>
              {onOpenInquiry ? (
                <a onClick={() => onOpenInquiry("demo")} style={{ color: "#64748b", cursor: "pointer" }}>
                  {t("预约产品演示", "Book a Demo")}
                </a>
              ) : (
                <a onClick={() => goAnchor("pricing")} style={{ color: "#64748b", cursor: "pointer" }}>
                  {t("商务合作与咨询", "Contact Sales")}
                </a>
              )}
              <Link to="/console" style={{ color: "#64748b" }}>
                {t("企业管理控制台", "Management Console")}
              </Link>
              <Link to="/login" style={{ color: "#64748b" }}>
                {t("账号登录 / 注册", "Sign in / Sign up")}
              </Link>
            </Space>
          </Col>

          <Col xs={12} sm={8} md={4}>
            <Text strong style={{ display: "block", marginBottom: 12, color: "#0f172a", fontSize: 13.5 }}>
              {t("法律与合规", "Legal & Compliance")}
            </Text>
            <Space direction="vertical" size={8} style={{ fontSize: 13.5 }}>
              <Link to="/terms" style={{ color: "#64748b" }}>
                {t("用户服务协议", "Terms of Service")}
              </Link>
              <Link to="/privacy" style={{ color: "#64748b" }}>
                {t("隐私保护政策", "Privacy Policy")}
              </Link>
              <a href="https://github.com/SikeFix/lingda" target="_blank" rel="noreferrer" style={{ color: "#64748b" }}>
                {t("开源代码 GitHub", "Source on GitHub")}
              </a>
            </Space>
          </Col>
        </Row>

        <div
          style={{
            marginTop: 36,
            paddingTop: 20,
            borderTop: "1px solid #e2e8f0",
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            flexWrap: "wrap",
            gap: 12,
            fontSize: 12.5,
            color: "#94a3b8",
          }}
        >
          <span>{t("© 2026 重庆科原基算信息科技有限公司 · 灵答 LingDa. All rights reserved.", "© 2026 Keorigin Technology · LingDa. All rights reserved.")}</span>
          <Space size={16}>
            <Link to="/terms" style={{ color: "#64748b" }}>
              {t("服务协议", "Terms")}
            </Link>
            <Link to="/privacy" style={{ color: "#64748b" }}>
              {t("隐私政策", "Privacy")}
            </Link>
            <Link to="/docs" style={{ color: "#64748b" }}>
              {t("接入文档", "Docs")}
            </Link>
            <a href="https://github.com/SikeFix/lingda-ai" target="_blank" rel="noopener noreferrer" style={{ color: "#64748b" }}>
              {t("GitHub 主页", "GitHub")}
            </a>
          </Space>
        </div>
      </div>
    </footer>
  );
}
