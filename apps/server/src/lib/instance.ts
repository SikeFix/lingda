import { env } from "../env.js";
import { extensions } from "../ext/index.js";

/** 当前实例的登录、计费与外观配置（由扩展决定，开源版默认本地账号 + 不计费） */
export const authProvider = extensions.find((e) => e.auth)?.auth ?? null;
export const authMode: "local" | "oauth" = authProvider ? "oauth" : "local";
export const billingEnabled =
  env.BILLING_ENABLED === "auto" ? extensions.some((e) => e.billing) : env.BILLING_ENABLED === "true";
export const consoleSupportChannel =
  env.CONSOLE_SUPPORT_CHANNEL || extensions.find((e) => e.consoleSupportChannel)?.consoleSupportChannel || null;
export const homepage = extensions.find((e) => e.homepage)?.homepage ?? "console";
