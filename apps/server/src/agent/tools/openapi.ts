import YAML from "yaml";
import { assertPublicUrl } from "../../lib/http.js";

export type OpenApiConfig = {
  specUrl?: string;
  spec?: string;
  baseUrl?: string;
  auth?: { type: "none" | "bearer" | "header" | "query"; name?: string; value?: string };
  headers?: Record<string, string>;
};

export type OpenApiOperation = {
  name: string;
  description: string;
  inputSchema: Record<string, any>;
  meta: { method: string; path: string; params: { name: string; in: string }[]; hasBody: boolean };
};

const METHODS = ["get", "post", "put", "patch", "delete"] as const;

export async function loadSpec(cfg: OpenApiConfig): Promise<any> {
  let text = cfg.spec;
  if (!text && cfg.specUrl) {
    assertPublicUrl(cfg.specUrl);
    const res = await fetch(cfg.specUrl, { signal: AbortSignal.timeout(15000) });
    if (!res.ok) throw new Error(`下载 OpenAPI 文档失败: HTTP ${res.status}`);
    text = await res.text();
  }
  if (!text) throw new Error("缺少 OpenAPI 文档");
  return text.trim().startsWith("{") ? JSON.parse(text) : YAML.parse(text);
}

function resolveRef(spec: any, schema: any, depth = 0): any {
  if (!schema || depth > 8) return schema;
  if (schema.$ref && typeof schema.$ref === "string" && schema.$ref.startsWith("#/")) {
    const target = schema.$ref
      .slice(2)
      .split("/")
      .reduce((o: any, k: string) => o?.[k], spec);
    return resolveRef(spec, target, depth + 1);
  }
  if (schema.properties) {
    const props: Record<string, any> = {};
    for (const [k, v] of Object.entries(schema.properties)) props[k] = resolveRef(spec, v, depth + 1);
    return { ...schema, properties: props };
  }
  if (schema.items) return { ...schema, items: resolveRef(spec, schema.items, depth + 1) };
  return schema;
}

/** 把 OpenAPI 3.x / Swagger 2 operation 转换为工具定义 */
export function parseOperations(spec: any): OpenApiOperation[] {
  const ops: OpenApiOperation[] = [];
  const used = new Set<string>();
  for (const [path, item] of Object.entries<any>(spec.paths ?? {})) {
    for (const method of METHODS) {
      const op = item?.[method];
      if (!op) continue;
      let name = String(op.operationId ?? `${method}_${path}`)
        .replace(/[^A-Za-z0-9_-]/g, "_")
        .replace(/_+/g, "_")
        .slice(0, 60);
      while (used.has(name)) name = `${name}_`;
      used.add(name);

      const properties: Record<string, any> = {};
      const required: string[] = [];
      const params: { name: string; in: string }[] = [];
      for (const p of [...(item.parameters ?? []), ...(op.parameters ?? [])].map((x: any) => resolveRef(spec, x))) {
        if (!p?.name || !["path", "query", "header"].includes(p.in)) continue;
        params.push({ name: p.name, in: p.in });
        properties[p.name] = { ...(resolveRef(spec, p.schema) ?? { type: p.type ?? "string" }), description: p.description };
        if (p.required) required.push(p.name);
      }
      let hasBody = false;
      const bodySchema =
        op.requestBody?.content?.["application/json"]?.schema ??
        (op.parameters ?? []).find((p: any) => p.in === "body")?.schema;
      if (bodySchema) {
        hasBody = true;
        properties.body = resolveRef(spec, bodySchema);
        if (op.requestBody?.required) required.push("body");
      }
      ops.push({
        name,
        description: [op.summary, op.description].filter(Boolean).join(" - ").slice(0, 1000) || `${method.toUpperCase()} ${path}`,
        inputSchema: { type: "object", properties, ...(required.length ? { required } : {}) },
        meta: { method: method.toUpperCase(), path, params, hasBody },
      });
    }
  }
  return ops;
}

export function specBaseUrl(spec: any, cfg: OpenApiConfig): string {
  if (cfg.baseUrl) return cfg.baseUrl;
  if (spec.servers?.[0]?.url) return spec.servers[0].url;
  if (spec.host) return `${(spec.schemes?.[0] ?? "https")}://${spec.host}${spec.basePath ?? ""}`;
  throw new Error("无法确定 API 地址，请填写 baseUrl");
}

export async function callOpenApi(
  cfg: OpenApiConfig & { resolvedBaseUrl: string },
  meta: OpenApiOperation["meta"],
  args: Record<string, any>,
  signal?: AbortSignal,
) {
  let path = meta.path;
  const url = new URL(cfg.resolvedBaseUrl.replace(/\/+$/, "") + "/");
  const headers: Record<string, string> = { Accept: "application/json", ...(cfg.headers ?? {}) };
  const query = new URLSearchParams();
  for (const p of meta.params) {
    const v = args[p.name];
    if (v === undefined || v === null) continue;
    if (p.in === "path") path = path.replace(`{${p.name}}`, encodeURIComponent(String(v)));
    else if (p.in === "query") query.set(p.name, String(v));
    else if (p.in === "header") headers[p.name] = String(v);
  }
  const auth = cfg.auth;
  if (auth?.type === "bearer" && auth.value) headers.Authorization = `Bearer ${auth.value}`;
  if (auth?.type === "header" && auth.name && auth.value) headers[auth.name] = auth.value;
  if (auth?.type === "query" && auth.name && auth.value) query.set(auth.name, auth.value);

  const target = new URL(path.replace(/^\//, ""), url);
  query.forEach((v, k) => target.searchParams.set(k, v));
  assertPublicUrl(target.toString());

  let bodyText: string | undefined;
  if (meta.hasBody && args.body !== undefined) {
    headers["Content-Type"] = "application/json";
    bodyText = JSON.stringify(args.body);
  }
  const res = await fetch(target, {
    method: meta.method,
    headers,
    body: bodyText,
    signal: signal ?? AbortSignal.timeout(30000),
  });
  const text = await res.text();
  return { status: res.status, ok: res.ok, text: text.slice(0, 8000) };
}
