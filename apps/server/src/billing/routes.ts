import { Hono } from "hono";
import { sql } from "../db.js";
import type { AppEnv } from "../types.js";

/** 套餐列表（官网定价与团队用量页使用）。下单与支付由扩展提供，见 src/ext/types.ts */
export const billingRoutes = new Hono<AppEnv>();

billingRoutes.get("/plans", async (c) => {
  return c.json(await sql`select * from plans where enabled order by sort`);
});
