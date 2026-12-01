import { useEffect, useState } from "react";
import { Link } from "react-router";
import { Tag, Typography } from "antd";
import { InquiryModal, PublicFooter, PublicHeader, type InquiryType } from "../components/public-shell";
import { usePageSeo } from "../lib/seo";

const { Title, Paragraph } = Typography;

function LegalLayout({
  badge,
  title,
  updatedAt,
  children,
}: {
  badge: string;
  title: string;
  updatedAt: string;
  children: React.ReactNode;
}) {
  const [inquiryOpen, setInquiryOpen] = useState(false);
  const [inquiryType, setInquiryType] = useState<InquiryType>("demo");

  useEffect(() => {
    window.scrollTo(0, 0);
  }, []);

  const openInquiry = (type: InquiryType = "demo") => {
    setInquiryType(type);
    setInquiryOpen(true);
  };

  return (
    <div style={{ background: "#f8fafc", minHeight: "100%" }}>
      <PublicHeader onOpenInquiry={openInquiry} />
      <div className="ld-home-container" style={{ maxWidth: 900, paddingTop: 36, paddingBottom: 72 }}>
        <div style={{ background: "#ffffff", border: "1px solid #e2e8f0", borderRadius: 16, padding: "36px 40px" }}>
          <Tag color="indigo" style={{ borderRadius: 6, marginBottom: 12 }}>
            {badge}
          </Tag>
          <Title level={1} style={{ margin: "0 0 8px", fontSize: 28, fontWeight: 700, color: "#0f172a" }}>
            {title}
          </Title>
          <Paragraph type="secondary" style={{ fontSize: 13.5, marginBottom: 28 }}>
            最近更新日期：{updatedAt} · 适用平台：灵答 LingDa（kf.keorigin.com）
          </Paragraph>
          <div className="ld-legal-prose">{children}</div>
        </div>
      </div>
      <PublicFooter onOpenInquiry={openInquiry} />
      <InquiryModal open={inquiryOpen} defaultType={inquiryType} onClose={() => setInquiryOpen(false)} />
    </div>
  );
}

export function TermsPage() {
  usePageSeo({
    title: "用户服务协议 · 灵答 LingDa",
    description: "灵答 LingDa 企业级 AI 客服与业务 Agent 平台用户服务协议、计费与开票说明及安全合规条款。",
    canonicalPath: "/terms",
  });

  return (
    <LegalLayout badge="Terms of Service" title="灵答 LingDa 用户服务协议" updatedAt="2026 年 11 月">
      <p>
        欢迎使用灵答 LingDa 智能客服与业务 Agent 平台（以下简称“本平台”或“灵答”）。请您在注册、登录、配置团队或订阅付费服务前仔细阅读本协议。您点击同意、完成账号登录或实际使用本平台服务，即视为您已充分理解并同意接受本协议全部条款的约束。
      </p>

      <h2>一、服务内容与适用范围</h2>
      <p>
        灵答向企业、组织及个人开发者提供智能客服系统搭建与运营服务，核心能力包括但不限于：多租户团队与项目管理、知识库文档解析与混合检索、大模型对话编排、MCP / OpenAPI 外部工具调用、Agent Skills 规范配置、网页浮窗及公开聊天页接入、人工坐席实时接管及客户线索管理。
      </p>

      <h2>二、账号注册与团队管理</h2>
      <ul>
        <li>用户应妥善保管账号凭据，并对以该账号及所属团队名义进行的所有操作承担法律责任。</li>
        <li>团队所有者及管理员可通过邀请链接配置成员角色与操作权限。因团队内部权限分配不当导致的数据泄露或误操作，由团队自行承担相应责任。</li>
      </ul>

      <h2>三、套餐计费、额度消耗与发票说明</h2>
      <ul>
        <li>本平台提供免费版、专业版、企业版及定制私有化部署方案，具体权益、项目数量上限与月度平台 Token 额度以控制台「套餐与用量」页面实时公示为准。</li>
        <li>如团队在后台接入自有大模型 API Key（BYOK），使用自有 Key 产生的对话不消耗平台套餐 Token 额度；使用平台内置模型时按实际输入输出 Token 计量。</li>
        <li>付费订阅按服务周期生效，支持微信支付、支付宝及对公转账。如需开具增值税电子普通发票或专用发票，可在控制台通过商务咨询入口提交开票信息。</li>
      </ul>

      <h2>四、用户行为规范与内容合规</h2>
      <p>用户在使用本平台搭建、运营 AI 客服或接入第三方工具时，应严格遵守中华人民共和国相关法律法规，不得利用本平台从事以下行为：</p>
      <ul>
        <li>发布或引导生成违反法律法规、公序良俗、侵犯他人知识产权、商业秘密或个人隐私的信息；</li>
        <li>利用工具调用能力对第三方系统、内网服务或平台基础设施实施未授权扫描、SSRF 探测、高频攻击或恶意爬取；</li>
        <li>绕过平台限流、计费计量机制或通过虚假身份伪造访客请求。</li>
      </ul>

      <h2>五、知识产权归属</h2>
      <p>
        本平台软件代码、界面设计、文档、商标“灵答 / LingDa”及平台内置功能架构的知识产权归 keorigin 及其关联方所有。用户在平台中上传的知识库文档、配置的提示词、业务 Skills 及产生的会话内容之权利归用户或其合法授权方所有。
      </p>

      <h2>六、数据隔离与服务可用性</h2>
      <p>
        本平台对不同团队的数据采用严格逻辑隔离，并对模型密钥、工具鉴权凭据采取加密存储措施。我们将尽商业合理努力保障云端服务 99.9% 的可用性，但因不可抗力、基础电信运营商故障、第三方大模型上游中断或计划内系统维护造成的服务短暂受限，平台将及时公告并尽力恢复，但不承担间接商业损失赔偿责任。
      </p>

      <h2>七、协议变更与争议解决</h2>
      <p>
        平台有权根据业务与法规变化修订本协议并在显著位置公布。如您继续使用服务，即视为接受修订后的协议。本协议的订立、履行与解释适用中华人民共和国法律；如发生争议，双方应先友好协商，协商不成的，应向平台运营方所在地有管辖权的人民法院提起诉讼。
      </p>
      <p>
        相关隐私处理细节请参阅 <Link to="/privacy" style={{ color: "#4f46e5" }}>《灵答 LingDa 隐私保护政策》</Link>。
      </p>
    </LegalLayout>
  );
}

export function PrivacyPage() {
  usePageSeo({
    title: "隐私保护政策 · 灵答 LingDa",
    description: "灵答 LingDa 隐私保护政策：说明数据收集范围、AES-256-GCM 凭据加密、多租户隔离与 SSRF 安全防护机制。",
    canonicalPath: "/privacy",
  });

  return (
    <LegalLayout badge="Privacy Policy" title="灵答 LingDa 隐私保护政策" updatedAt="2026 年 11 月">
      <p>
        灵答 LingDa（以下简称“我们”）深知企业业务数据与访客个人信息的重要性。本隐私政策旨在清晰说明我们在向您提供 AI 客服平台服务期间，如何收集、存储、加密、使用与保护相关数据。
      </p>

      <h2>一、我们收集的信息范围</h2>
      <ul>
        <li><strong>账号与团队信息</strong>：注册或登录时获取的用户基础标识（如昵称、头像、账号 ID）及您在平台创建的团队、项目名称与成员角色关系。</li>
        <li><strong>业务配置与知识资产</strong>：您主动上传或录入的知识库文档、FAQ、系统提示词、Agent Skills 及外部工具连接配置。</li>
        <li><strong>访客交互与线索数据</strong>：终端访客通过您部署的网页浮窗或聊天页产生的对话记录、满意度反馈（👍/👎），以及访客主动提供或通过合法 HMAC-SHA256 验签传入的姓名、邮箱、手机号等客户信息。</li>
        <li><strong>安全与审计日志</strong>：用于保障多租户安全与合规追溯的操作记录、接口限流计数及必要的技术诊断信息。</li>
      </ul>

      <h2>二、数据使用目的</h2>
      <p>我们仅在以下必要范围内使用上述信息：</p>
      <ul>
        <li>为您提供知识库向量与关键词混合检索、上下文多轮对话推理及人工坐席接管服务；</li>
        <li>校验已登录访客身份签名，保障订单查询、工单创建等工具调用的合法性；</li>
        <li>向您配置的企业内部通知渠道（飞书、钉钉、企业微信、Webhook）发送转人工或运营告警；</li>
        <li>进行平台计费额度计量、故障排查与安全防护。</li>
      </ul>

      <h2>三、凭据加密与安全防护技术</h2>
      <ul>
        <li><strong>密钥高强度加密</strong>：您在平台录入的第三方大模型 API Key、MCP Bearer Token、Webhook 密钥及渠道身份验证密钥，均采用 <code>AES-256-GCM</code> 对称加密算法密文落盘存储。</li>
        <li><strong>团队多租户隔离</strong>：所有知识库切片、对话记录、工具配置与客户线索均绑定团队主键，确保不同租户间零越权访问。</li>
        <li><strong>出站网络安全防护</strong>：平台内置 SSRF 内网地址段拦截机制，防止配置工具或网页抓取地址探测受保护的内部网络资源。</li>
      </ul>

      <h2>四、大模型调用与数据留存说明</h2>
      <p>
        当客服执行对话推理时，必要上下文与召回的知识库片段会发送至您所选定的大模型服务商接口。<strong>灵答不会将您的企业私有知识库或访客对话数据用于公开大模型的预训练</strong>。若团队配置自有模型 API Key 或企业私有化部署模型（如 vLLM / Ollama），对话数据直接流转至您指定的模型端点。
      </p>

      <h2>五、数据导出与删除权利</h2>
      <p>
        团队管理员及授权成员可在控制台随时导出对话记录（Markdown）或客户线索（CSV），也可主动删除知识库文档、工具配置、客服实例或申请注销团队。数据删除后，系统将清除对应索引切片与业务记录。
      </p>

      <h2>六、政策更新与联系我们</h2>
      <p>
        如本政策发生重大变更，我们将在平台页面显著位置予以提示。若您对数据合规、隐私保护或私有化数据不出域方案有任何疑问，欢迎通过官网「预约演示 / 商务咨询」或右下角客服通道与我们取得联系。
      </p>
    </LegalLayout>
  );
}
