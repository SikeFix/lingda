import { Hono } from "hono";
import { sql } from "../db.js";
import { fail } from "../lib/http.js";
import { audit } from "../lib/audit.js";
import type { AppEnv } from "../types.js";

/** 通过邀请码加入团队 */
export const invitationRoutes = new Hono<AppEnv>();

invitationRoutes.get("/:code", async (c) => {
  const [inv] = await sql`
    select i.role, i.expires_at, i.max_uses, i.used_count, t.name as team_name
    from invitations i join teams t on t.id = i.team_id
    where i.code = ${c.req.param("code")}`;
  if (!inv) fail(404, "邀请不存在");
  return c.json({ ...inv, valid: new Date(inv.expires_at) > new Date() && inv.used_count < inv.max_uses });
});

invitationRoutes.post("/:code/accept", async (c) => {
  const user = c.get("user");
  const result = await sql.begin(async (tx) => {
    const [inv] = await tx`select * from invitations where code = ${c.req.param("code")} for update`;
    if (!inv) fail(404, "邀请不存在");
    if (new Date(inv.expires_at) < new Date() || inv.used_count >= inv.max_uses) fail(400, "邀请已失效");
    const [existing] = await tx`select role from members where team_id = ${inv.team_id} and user_id = ${user.id}`;
    if (existing) return { teamId: inv.team_id as string, already: true };
    await tx`insert into members (team_id, user_id, role) values (${inv.team_id}, ${user.id}, ${inv.role})`;
    await tx`update invitations set used_count = used_count + 1 where id = ${inv.id}`;
    return { teamId: inv.team_id as string, already: false };
  });
  if (!result.already) await audit(result.teamId, user.id, "member.join", user.id);
  return c.json(result);
});
