import { z } from "zod";

const schema = z.object({
  NODE_ENV: z.string().default("production"),
  PORT: z.coerce.number().default(19501),
  PUBLIC_URL: z.string().url().default("http://localhost:19501"),
  DATABASE_URL: z.string(),
  REDIS_URL: z.string().default("redis://redis:6379"),
  /** 32 字节十六进制主密钥，用于加密凭据 */
  MASTER_KEY: z.string().regex(/^[0-9a-f]{64}$/i, "MASTER_KEY 必须是 64 位十六进制"),
  SESSION_SECRET: z.string().min(32),
  DATA_DIR: z.string().default("/data"),
  CONSOLE_DIST: z.string().default("../console/dist"),
  WIDGET_DIST: z.string().default("../../packages/widget/dist"),
  MIGRATIONS_DIR: z.string().default("./migrations"),

  /** 是否开放注册（第一个用户和持邀请链接的用户总是可以注册） */
  ALLOW_SIGNUP: z.enum(["true", "false"]).default("false"),
  /** 套餐计费：auto = 由扩展决定（开源版没有支付扩展，即不限额度） */
  BILLING_ENABLED: z.enum(["auto", "true", "false"]).default("auto"),
  /** 控制台挂载的客服浮窗渠道 Key（可选，例如你自己的支持客服） */
  CONSOLE_SUPPORT_CHANNEL: z.string().default(""),

  /** 首次启动时写入数据库的平台默认模型，之后在后台管理 */
  PLATFORM_LLM_NAME: z.string().default("Default"),
  PLATFORM_LLM_BASE_URL: z.string().default(""),
  PLATFORM_LLM_API_KEY: z.string().default(""),
  PLATFORM_LLM_MODELS: z.string().default(""),
});

export const env = schema.parse(process.env);
export type Env = typeof env;
