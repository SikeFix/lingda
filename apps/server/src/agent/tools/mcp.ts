import { McpClient, StreamableHttpTransport, toLlmContent } from "@earendil-works/pi-mcp";
import { assertPublicUrl } from "../../lib/http.js";

export type McpHttpConfig = {
  url: string;
  headers?: Record<string, string>;
  timeoutSec?: number;
};

type PoolEntry = { client: McpClient; lastUsed: number; connecting?: Promise<McpClient> };

const pool = new Map<string, PoolEntry>();
const IDLE_MS = 5 * 60 * 1000;

setInterval(() => {
  const now = Date.now();
  for (const [key, entry] of pool) {
    if (now - entry.lastUsed > IDLE_MS) {
      pool.delete(key);
      entry.client.close().catch(() => {});
    }
  }
}, 60 * 1000).unref();

/** 按 tool_source 复用 MCP 连接 */
export async function getMcpClient(sourceId: string, cfg: McpHttpConfig): Promise<McpClient> {
  const hit = pool.get(sourceId);
  if (hit) {
    hit.lastUsed = Date.now();
    return hit.connecting ? hit.connecting : hit.client;
  }
  assertPublicUrl(cfg.url);
  const client = new McpClient({ name: "lingda", version: "0.1.0" });
  const entry: PoolEntry = { client, lastUsed: Date.now() };
  entry.connecting = (async () => {
    await client.connect(new StreamableHttpTransport({ url: cfg.url, headers: cfg.headers ?? {} } as any));
    entry.connecting = undefined;
    return client;
  })();
  pool.set(sourceId, entry);
  try {
    return await entry.connecting;
  } catch (e) {
    pool.delete(sourceId);
    throw e;
  }
}

export function dropMcpClient(sourceId: string) {
  const hit = pool.get(sourceId);
  if (hit) {
    pool.delete(sourceId);
    hit.client.close().catch(() => {});
  }
}

export async function listMcpTools(sourceId: string, cfg: McpHttpConfig) {
  dropMcpClient(sourceId);
  const client = await getMcpClient(sourceId, cfg);
  const tools = await client.listTools();
  return tools.map((t: any) => ({
    name: t.name as string,
    description: (t.description ?? t.title ?? t.name) as string,
    inputSchema: { ...(t.inputSchema ?? {}), type: "object", properties: t.inputSchema?.properties ?? {} },
  }));
}

export async function callMcpTool(
  sourceId: string,
  cfg: McpHttpConfig,
  name: string,
  args: Record<string, unknown>,
  signal?: AbortSignal,
) {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const client = await getMcpClient(sourceId, cfg);
      const result: any = await client.callTool(name, args, { signal } as any);
      return { content: toLlmContent(result) as any[], isError: result?.isError === true };
    } catch (err) {
      dropMcpClient(sourceId);
      if (attempt === 1 || signal?.aborted) throw err;
    }
  }
  throw new Error("MCP 工具调用失败");
}
