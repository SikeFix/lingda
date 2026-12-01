import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { get } from "./api";

export type Me = {
  user: { id: string; nickname: string; avatar: string | null; title?: string; isPlatformAdmin: boolean } | null;
  teams: { id: string; name: string; plan: string; role: string; display_name?: string; display_avatar?: string | null; display_title?: string }[];
  /** 实例配置：local = 邮箱密码登录；oauth = 扩展提供的第三方登录 */
  auth?: {
    mode: "oauth" | "local";
    providerName: string | null;
    allowSignup: boolean;
    needsSetup: boolean;
    billing: boolean;
    supportChannel: string | null;
    homepage: "landing" | "console";
  };
};

const Ctx = createContext<{ me: Me | null; refresh: () => Promise<void> }>({ me: null, refresh: async () => {} });

export function SessionProvider({ children }: { children: ReactNode }) {
  const [me, setMe] = useState<Me | null>(null);
  const refresh = async () => {
    const data = await get<Me>("/api/auth/me").catch(() => ({ user: null, teams: [] }));
    setMe(data);
  };
  useEffect(() => {
    refresh();
  }, []);
  return <Ctx.Provider value={{ me, refresh }}>{children}</Ctx.Provider>;
}

export const useSession = () => useContext(Ctx);
