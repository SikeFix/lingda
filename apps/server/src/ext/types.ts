import type { Hono } from "hono";
import type { AppEnv } from "../types.js";

/**
 * 服务端扩展：用于接入第三方登录（OAuth）、在线支付等与具体部署相关的能力。
 * 开源版默认没有任何扩展，使用本地邮箱密码登录、不开启计费。
 * 自定义扩展：在 src/ext/index.ts 的 extensions 数组里注册即可。
 */
export type ServerExtension = {
  name: string;
  /** 挂载在登录路由之前的公开路由（例如 /api/auth/login、/api/auth/callback、支付回调） */
  mountPublic?: (app: Hono<AppEnv>) => void;
  /** 挂载在 /api/v1 下、需要登录的路由 */
  mountApi?: (v1: Hono<AppEnv>) => void;
  /** 提供第三方登录后，登录页显示「使用 {providerName} 登录」按钮，跳转 /api/auth/login */
  auth?: {
    providerName: string;
    /** 退出时要跳转的第三方退出地址 */
    logoutUrl?: () => string;
  };
  /** 是否开启套餐计费（需要扩展同时提供下单与支付回调路由） */
  billing?: boolean;
  /** 控制台右下角挂载的客服浮窗渠道 Key（例如官方支持客服） */
  consoleSupportChannel?: string;
  /** 根路径展示官网首页（landing）还是直接进入控制台（console） */
  homepage?: "landing" | "console";
};
