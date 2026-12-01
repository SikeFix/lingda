# 参与贡献

感谢你愿意让灵答变得更好！Bug 反馈、功能建议、文档改进和代码 PR 都非常欢迎。

## 提 Issue

- **Bug**：说明版本（镜像 tag 或提交号）、复现步骤、期望结果和实际结果，附上 `docker compose logs server` 里的相关报错。**贴日志前请去掉 API Key、Token 等敏感信息。**
- **功能建议**：说明你的使用场景和想解决的问题，比"加一个 XX 按钮"更有帮助。
- **安全漏洞**：请不要公开提 Issue，按 [SECURITY.md](SECURITY.md) 私下报告。

## 提交代码

1. Fork 仓库，从 `main` 拉一个分支，例如 `feat/feishu-channel`、`fix/widget-tooltip`。
2. 按 README 的「本地开发」启动环境。
3. 改动尽量小而聚焦，一个 PR 只做一件事。
4. 提交前运行 `pnpm typecheck`，确保通过。
5. 数据库变更请新增迁移文件 `apps/server/migrations/NNN_描述.sql`（编号递增），不要修改已有迁移。迁移需要可重复执行（`if not exists` 等）。
6. 提交 PR，描述改了什么、为什么改、怎么验证的。界面改动请附截图。

## 代码约定

- TypeScript 严格模式，接口入参用 zod 校验。
- 所有团队数据查询都必须带 `team_id` / 项目范围校验（见 `apps/server/src/lib/auth.ts` 的 `assertProjectAccess`、`projectScopeSql`）。
- 第三方凭据一律用 `lib/crypto.ts` 加密后入库，不要明文存储或写进日志。
- 访问用户提供的 URL 前先用 `assertPublicUrl` 做 SSRF 校验。
- 界面文案以中文为主，面向访客的部分（浮窗、聊天页）需要支持多语言。

## 许可证

提交 PR 即表示你同意你的贡献以 [AGPL-3.0](LICENSE) 许可发布。
