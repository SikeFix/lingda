/**
 * 自部署：重置本地账号密码（忘记管理员密码时使用）
 *   docker compose exec server node dist/scripts/reset-password.js <邮箱> <新密码>
 */
import { sql } from "../db.js";
import { hashPassword } from "../lib/password.js";

const [email, password] = process.argv.slice(2);
if (!email || !password || password.length < 8) {
  console.error("用法: node dist/scripts/reset-password.js <邮箱> <新密码(至少 8 位)>");
  process.exit(1);
}
const rows = await sql`
  update users set password_hash = ${await hashPassword(password)}
  where lower(email) = ${email.trim().toLowerCase()} returning id`;
console.log(rows.length ? `已重置 ${email} 的密码` : `未找到邮箱为 ${email} 的本地账号`);
await sql.end();
process.exit(rows.length ? 0 : 1);
