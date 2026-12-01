import type { Role } from "@lingda/shared";

export type SessionUser = {
  id: string;
  ssoSub: string;
  nickname: string;
  avatar: string | null;
  title: string;
  isPlatformAdmin: boolean;
};

export type TeamContext = {
  teamId: string;
  role: Role;
  /** 成员被限定可访问的项目；null 表示不受限 */
  projectIds: string[] | null;
};

export type AppEnv = {
  Variables: {
    user: SessionUser;
    team: TeamContext;
  };
};
