<div align="center">

<img src="brand/logo-192.png" width="88" alt="灵答 LingDa" />

# 灵答 LingDa

**开源的企业级 AI 客服 Agent 平台**

知识库问答、调用业务接口办事、复杂问题无缝转人工，一条命令部署到自己的服务器。

[![License: AGPL v3](https://img.shields.io/badge/License-AGPL_v3-blue.svg)](LICENSE)
[![CI](https://github.com/SikeFix/lingda/actions/workflows/ci.yml/badge.svg)](https://github.com/SikeFix/lingda/actions/workflows/ci.yml)
[![GitHub stars](https://img.shields.io/github/stars/SikeFix/lingda?style=social)](https://github.com/SikeFix/lingda/stargazers)

[在线体验](https://kf.keorigin.com) · [一键安装](#-一键安装) · [配置说明](#%EF%B8%8F-配置说明) · [本地开发](#-本地开发) · [参与贡献](CONTRIBUTING.md)

</div>

---

## ✨ 它能做什么

灵答按 **团队 → 项目 → AI 客服** 组织：每个项目配置一个 AI 客服，给它接上知识库和业务接口，再通过网页浮窗、公众号、企业微信或邮件接待客户。AI 处理不了时转给人工坐席，坐席在工作台里接手。

| | 能力 |
|---|---|
| 🧠 **Agent 能力** | 远程 MCP（Streamable HTTP）、OpenAPI 3.0 一键导入、Agent Skills（SKILL.md）、内置工具市场 |
| 📚 **知识库** | 文本 / 问答 / 网址 / PDF / Word，pgvector 向量 + 关键词混合检索，网址定时同步 |
| 💬 **多渠道** | 一行脚本嵌入网页浮窗、独立聊天页、微信公众号、企业微信（自建应用 + 微信客服）、邮件 |
| 🧑‍💼 **人工坐席** | 转人工、SSE 实时工作台、工单、SLA、快捷回复、坐席翻译、访客情绪识别（愤怒优先） |
| ✅ **质量治理** | 客服版本发布与回滚、回归测试集（AI 评审）、知识盲区自动发现与一键补 FAQ |
| 📊 **运营** | 日报 / 周报推送到飞书、钉钉、企业微信群；用量统计 |
| 🔐 **安全合规** | AES-256-GCM 凭据加密、多租户隔离、手机号 / 身份证 / 银行卡脱敏后才发给大模型、成员按项目授权、审计日志 |
| 🤖 **模型** | 任意 OpenAI 兼容接口（DeepSeek、通义千问、Kimi、GLM、OpenAI、本地 Ollama / vLLM）与 Anthropic，团队可自带 Key |

## 🚀 一键安装

准备一台 **Linux x86_64、2GB 内存以上** 的服务器，执行：

```bash
curl -fsSL https://raw.githubusercontent.com/SikeFix/lingda/main/install.sh | bash
```

脚本会：

1. 检查环境，没有 Docker 时询问是否自动安装；
2. 把部署文件放到 `/opt/lingda`；
3. 生成随机密钥写入 `/opt/lingda/deploy/.env`，并询问访问地址和大模型 Key（可跳过）；
4. 拉取镜像，启动 PostgreSQL、Redis、应用和后台任务。

完成后打开提示的地址，**第一个注册的账号自动成为平台管理员**。

> **升级**：重新运行同一条命令即可，配置和数据都会保留，数据库迁移自动执行。
>
> **非交互安装**：`curl -fsSL …/install.sh | LINGDA_YES=1 PUBLIC_URL=https://kf.example.com LLM_API_KEY=sk-xxx bash`

### 绑定域名与 HTTPS

用域名访问时，安装时填写 `https://你的域名`，应用只监听本机 `127.0.0.1:19501`，再用反向代理接出去。最省事的是 [Caddy](https://caddyserver.com)（自动申请证书）：

```
kf.example.com {
    reverse_proxy 127.0.0.1:19501
}
```

Nginx 示例见 [`deploy/nginx/example.conf`](deploy/nginx/example.conf)，注意要关闭 `proxy_buffering`，否则流式回复会卡住。

### 手动部署

```bash
git clone https://github.com/SikeFix/lingda.git /opt/lingda && cd /opt/lingda/deploy
cp .env.example .env && chmod 600 .env   # 填写 MASTER_KEY 等，见下方配置说明
docker compose pull && docker compose up -d
```

## ⚙️ 配置说明

所有配置在 `deploy/.env`，完整注释见 [`deploy/.env.example`](deploy/.env.example)。

| 变量 | 必填 | 说明 |
|---|---|---|
| `PUBLIC_URL` | ✅ | 对外访问地址，如 `https://kf.example.com`。浮窗脚本、回调地址都基于它生成 |
| `MASTER_KEY` | ✅ | 64 位十六进制，`openssl rand -hex 32`。**用于加密模型 Key 等凭据，丢失后已保存的凭据无法解密，务必备份** |
| `SESSION_SECRET` | ✅ | 登录会话签名密钥，至少 32 位 |
| `POSTGRES_PASSWORD` | ✅ | 数据库密码 |
| `LINGDA_PORT` / `LINGDA_BIND` | | 宿主机端口（默认 `19501`）和监听地址（有反代时用 `127.0.0.1`，直接用 IP 访问时用 `0.0.0.0`） |
| `ALLOW_SIGNUP` | | 是否开放注册，默认 `false`：只有第一个用户和持团队邀请链接的人可以注册 |
| `BILLING_ENABLED` | | 套餐计费，默认关闭（不限额度，只统计用量） |
| `CONSOLE_SUPPORT_CHANNEL` | | 在控制台右下角挂载你自己的支持客服浮窗（填网页渠道 Key） |
| `PLATFORM_LLM_*` | | 平台默认模型，仅首次启动写入。之后在「平台管理 → 平台模型」修改，各团队也可在「团队 → 模型」配置自己的 Key |
| `LINGDA_IMAGE` / `LINGDA_TAG` | | 自定义镜像仓库与版本。国内服务器访问 GHCR 慢时可换成自己的镜像仓库 |

### 常用运维命令

```bash
cd /opt/lingda/deploy
docker compose logs -f server            # 查看日志
docker compose exec server node dist/scripts/reset-password.js admin@example.com 新密码   # 重置密码
./backup.sh                              # 备份数据库到 ../backups（建议 crontab: 30 3 * * *）
```

## 🧩 嵌入网页浮窗

在「项目 → 渠道」创建网页渠道后，把脚本放进你的网站：

```html
<script src="https://kf.example.com/widget.js" data-channel="ch_xxx" async></script>
```

已登录用户可以把身份带给客服。由**后端**计算 `hash = HMAC_SHA256(渠道身份密钥, userId)`，前端调用：

```js
LingDa.identify({ id: "10086", name: "张三", hash: "<hex>" });
```

## 🏗️ 架构

```
┌────────────┐  widget.js / 聊天页 / 公众号 / 企业微信 / 邮件
│   访客      │──────────────────────────────┐
└────────────┘                               ▼
┌────────────┐   ┌───────────────────────────────────────────┐   ┌──────────────┐
│ 管理后台     │──▶│ apps/server（Hono）                         │──▶│ PostgreSQL 16 │
│ 坐席工作台   │   │  Agent Runtime · RAG · MCP/OpenAPI/Skills   │   │ + pgvector    │
└────────────┘   │  访客接口 · SSE · 静态资源                    │   └──────────────┘
  apps/console   └──────────────┬────────────────────────────┘   ┌──────────────┐
                                │ BullMQ                          │ Redis 7       │
                 ┌──────────────▼────────────┐                   │ 队列 / 限流    │
                 │ worker：文档解析向量化、渠道消息、│                   └──────────────┘
                 │ 网址同步、日报周报、会话归档       │
                 └───────────────────────────┘
```

| 目录 | 说明 |
|---|---|
| `apps/server` | Hono API、Agent Runtime（pi-agent-core / pi-ai）、访客接口、BullMQ worker、数据库迁移 |
| `apps/console` | 官网、管理后台与坐席工作台（Vite + React + Ant Design 5 + ProLayout） |
| `packages/widget` | 浮窗 SDK `widget.js` 与访客聊天页 |
| `packages/shared` | 共享类型、zod schema、角色权限 |
| `deploy` | Dockerfile、docker-compose、Nginx 示例、备份脚本 |

## 💻 本地开发

需要 Node.js 22.19+、pnpm 9、Docker。

```bash
pnpm install
docker compose -f deploy/docker-compose.dev.yml up -d   # 启动 PostgreSQL + Redis
cp apps/server/.env.example apps/server/.env

pnpm --filter @lingda/widget build
pnpm --filter @lingda/server dev       # API：http://127.0.0.1:19501（自动执行迁移）
pnpm --filter @lingda/console dev      # 控制台：http://localhost:5173（/api 代理到 19501）
# 需要文档解析、渠道消息等后台任务时另开一个终端：
cd apps/server && node --env-file=.env dist/worker.js
```

需要接入自己的 OAuth 登录或在线支付？实现一个 [`ServerExtension`](apps/server/src/ext/types.ts) 并在 `apps/server/src/ext/index.ts` 里注册即可，登录页和计费页面会自动适配。

提交前请跑 `pnpm typecheck`。CI 会在每次推送时做类型检查和构建，`main` 分支的镜像自动推送到 `ghcr.io/sikefix/lingda`。

## 🗺️ 路线图

- [ ] stdio MCP 与脚本型 Skill 的沙箱执行
- [ ] 镜像提供 linux/arm64
- [ ] 英文文档与更多语言的管理后台
- [ ] 更多渠道：飞书、钉钉、WhatsApp、Telegram

想要什么功能？欢迎在 [Issues](https://github.com/SikeFix/lingda/issues) 里提。

## 🤝 参与贡献

欢迎提交 Issue 和 PR！请先看 [贡献指南](CONTRIBUTING.md)。发现安全问题请按 [安全策略](SECURITY.md) 私下报告，不要公开提 Issue。

## ⭐ Star 一下

如果灵答对你有帮助，请点右上角的 **Star**。这是对我们最大的鼓励，也能让更多人发现这个项目。

[![Star History Chart](https://api.star-history.com/svg?repos=SikeFix/lingda&type=Date)](https://star-history.com/#SikeFix/lingda&Date)

## 📄 许可证

[AGPL-3.0](LICENSE) © 重庆科原基算信息科技有限公司

你可以免费使用、修改和自部署灵答，包括商业用途。如果你修改了灵答并通过网络向他人提供服务，需要按 AGPL-3.0 公开修改后的源代码。需要闭源商用授权请联系我们。
