import type { ServerExtension } from "./types.js";

/** 开源版没有内置扩展。需要接入自己的 OAuth 登录或支付时，在这里注册 ServerExtension。 */
export const extensions: ServerExtension[] = [];
