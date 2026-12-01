import fs from "node:fs";
import path from "node:path";
import postgres from "postgres";
import { env } from "./env.js";

export const sql = postgres(env.DATABASE_URL, {
  max: 10,
  idle_timeout: 30,
  transform: { undefined: null },
});

export type Sql = typeof sql;

/** 按文件名顺序执行未执行过的 SQL 迁移 */
export async function migrate() {
  await sql`create table if not exists _migrations (name text primary key, applied_at timestamptz not null default now())`;
  const dir = path.resolve(env.MIGRATIONS_DIR);
  const files = fs
    .readdirSync(dir)
    .filter((f) => f.endsWith(".sql"))
    .sort();
  const done = new Set((await sql<{ name: string }[]>`select name from _migrations`).map((r) => r.name));
  for (const file of files) {
    if (done.has(file)) continue;
    const content = fs.readFileSync(path.join(dir, file), "utf8");
    await sql.begin(async (tx) => {
      await tx.unsafe(content);
      await tx`insert into _migrations (name) values (${file})`;
    });
    console.log(`[migrate] applied ${file}`);
  }
}
