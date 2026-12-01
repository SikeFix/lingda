-- 灵答 LingDa 初始化 schema
create extension if not exists vector;
create extension if not exists pg_trgm;
create extension if not exists pgcrypto;

/* ---------- 账号与团队 ---------- */

create table users (
  id uuid primary key default gen_random_uuid(),
  sso_sub text unique not null,
  nickname text not null default '',
  avatar text,
  is_platform_admin boolean not null default false,
  created_at timestamptz not null default now(),
  last_login_at timestamptz
);

create table teams (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  plan text not null default 'free',
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now()
);

create table members (
  team_id uuid not null references teams(id) on delete cascade,
  user_id uuid not null references users(id) on delete cascade,
  role text not null check (role in ('owner','admin','developer','agent','viewer')),
  created_at timestamptz not null default now(),
  primary key (team_id, user_id)
);
create index members_user on members(user_id);

create table invitations (
  id uuid primary key default gen_random_uuid(),
  team_id uuid not null references teams(id) on delete cascade,
  code text unique not null,
  role text not null check (role in ('admin','developer','agent','viewer')),
  created_by uuid references users(id) on delete set null,
  max_uses int not null default 1,
  used_count int not null default 0,
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);

create table projects (
  id uuid primary key default gen_random_uuid(),
  team_id uuid not null references teams(id) on delete cascade,
  name text not null,
  description text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index projects_team on projects(team_id);

/* ---------- 模型供应商（team_id 为空表示平台级） ---------- */

create table provider_credentials (
  id uuid primary key default gen_random_uuid(),
  team_id uuid references teams(id) on delete cascade,
  name text not null,
  kind text not null default 'openai-compatible' check (kind in ('openai-compatible','anthropic')),
  base_url text not null,
  api_key_enc text,
  models jsonb not null default '[]',
  is_default boolean not null default false,
  enabled boolean not null default true,
  created_at timestamptz not null default now()
);
create index provider_credentials_team on provider_credentials(team_id);

create table platform_settings (
  key text primary key,
  value jsonb not null,
  updated_at timestamptz not null default now()
);

/* ---------- AI 客服 ---------- */

create table agents (
  id uuid primary key default gen_random_uuid(),
  team_id uuid not null references teams(id) on delete cascade,
  project_id uuid not null references projects(id) on delete cascade,
  name text not null,
  system_prompt text not null default '',
  model_credential_id uuid references provider_credentials(id) on delete set null,
  model_id text,
  temperature real not null default 0.3,
  max_tool_calls int not null default 8,
  welcome_message text not null default '',
  builtin_tools jsonb not null default '["kb_search","handoff_to_human","get_current_time"]',
  appearance jsonb not null default '{}',
  status text not null default 'draft' check (status in ('draft','published')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index agents_project on agents(project_id);

/* ---------- 工具 ---------- */

create table tool_sources (
  id uuid primary key default gen_random_uuid(),
  team_id uuid not null references teams(id) on delete cascade,
  project_id uuid not null references projects(id) on delete cascade,
  kind text not null check (kind in ('mcp_http','mcp_stdio','openapi','builtin')),
  name text not null,
  description text not null default '',
  config_enc text,
  status text not null default 'pending' check (status in ('pending','ok','error','disabled')),
  last_error text,
  last_synced_at timestamptz,
  created_at timestamptz not null default now()
);
create index tool_sources_project on tool_sources(project_id);

create table tools (
  id uuid primary key default gen_random_uuid(),
  tool_source_id uuid not null references tool_sources(id) on delete cascade,
  name text not null,
  description text not null default '',
  input_schema jsonb not null default '{"type":"object","properties":{}}',
  meta jsonb not null default '{}',
  requires_confirmation boolean not null default false,
  enabled boolean not null default true,
  unique (tool_source_id, name)
);

create table agent_tool_sources (
  agent_id uuid not null references agents(id) on delete cascade,
  tool_source_id uuid not null references tool_sources(id) on delete cascade,
  primary key (agent_id, tool_source_id)
);

/* ---------- Skills ---------- */

create table skills (
  id uuid primary key default gen_random_uuid(),
  team_id uuid not null references teams(id) on delete cascade,
  project_id uuid not null references projects(id) on delete cascade,
  name text not null,
  description text not null,
  content text not null default '',
  has_scripts boolean not null default false,
  version int not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (project_id, name)
);

create table agent_skills (
  agent_id uuid not null references agents(id) on delete cascade,
  skill_id uuid not null references skills(id) on delete cascade,
  primary key (agent_id, skill_id)
);

/* ---------- 知识库 ---------- */

create table knowledge_bases (
  id uuid primary key default gen_random_uuid(),
  team_id uuid not null references teams(id) on delete cascade,
  project_id uuid not null references projects(id) on delete cascade,
  name text not null,
  description text not null default '',
  created_at timestamptz not null default now()
);

create table documents (
  id uuid primary key default gen_random_uuid(),
  team_id uuid not null references teams(id) on delete cascade,
  knowledge_base_id uuid not null references knowledge_bases(id) on delete cascade,
  title text not null,
  source_type text not null check (source_type in ('upload','url','qa','text')),
  source_url text,
  file_path text,
  content text,
  status text not null default 'pending' check (status in ('pending','processing','ready','error')),
  error text,
  chunk_count int not null default 0,
  created_at timestamptz not null default now()
);
create index documents_kb on documents(knowledge_base_id);

create table chunks (
  id bigserial primary key,
  team_id uuid not null,
  knowledge_base_id uuid not null references knowledge_bases(id) on delete cascade,
  document_id uuid not null references documents(id) on delete cascade,
  content text not null,
  embedding vector(1024),
  created_at timestamptz not null default now()
);
create index chunks_kb on chunks(knowledge_base_id);
create index chunks_trgm on chunks using gin (content gin_trgm_ops);
create index chunks_embedding on chunks using hnsw (embedding vector_cosine_ops);

create table agent_knowledge_bases (
  agent_id uuid not null references agents(id) on delete cascade,
  knowledge_base_id uuid not null references knowledge_bases(id) on delete cascade,
  primary key (agent_id, knowledge_base_id)
);

/* ---------- 渠道与会话 ---------- */

create table channels (
  id uuid primary key default gen_random_uuid(),
  team_id uuid not null references teams(id) on delete cascade,
  project_id uuid not null references projects(id) on delete cascade,
  agent_id uuid references agents(id) on delete set null,
  kind text not null check (kind in ('widget','page','wechat_mp')),
  name text not null,
  public_key text unique not null,
  allowed_origins text[] not null default '{}',
  identity_secret_enc text,
  config jsonb not null default '{}',
  enabled boolean not null default true,
  created_at timestamptz not null default now()
);

create table contacts (
  id uuid primary key default gen_random_uuid(),
  team_id uuid not null references teams(id) on delete cascade,
  external_id text not null,
  name text,
  email text,
  phone text,
  attributes jsonb not null default '{}',
  created_at timestamptz not null default now(),
  unique (team_id, external_id)
);

create table conversations (
  id uuid primary key default gen_random_uuid(),
  team_id uuid not null references teams(id) on delete cascade,
  project_id uuid not null references projects(id) on delete cascade,
  channel_id uuid references channels(id) on delete set null,
  agent_id uuid references agents(id) on delete set null,
  contact_id uuid references contacts(id) on delete set null,
  visitor_id text,
  source text not null default 'widget',
  status text not null default 'ai' check (status in ('ai','pending_human','human','closed')),
  assignee_id uuid references users(id) on delete set null,
  title text,
  pi_messages jsonb not null default '[]',
  last_message_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);
create index conversations_project on conversations(project_id, last_message_at desc);

create table messages (
  id bigserial primary key,
  conversation_id uuid not null references conversations(id) on delete cascade,
  team_id uuid not null,
  role text not null check (role in ('user','assistant','human_agent','system','note')),
  content text not null default '',
  meta jsonb not null default '{}',
  tokens_in int not null default 0,
  tokens_out int not null default 0,
  created_at timestamptz not null default now()
);
create index messages_conversation on messages(conversation_id, id);

create table tool_calls (
  id bigserial primary key,
  conversation_id uuid references conversations(id) on delete cascade,
  team_id uuid not null,
  tool_name text not null,
  args jsonb,
  result text,
  is_error boolean not null default false,
  duration_ms int,
  created_at timestamptz not null default now()
);

/* ---------- 用量与计费 ---------- */

create table usage_events (
  id bigserial primary key,
  team_id uuid not null,
  project_id uuid,
  kind text not null,
  quantity bigint not null,
  billable boolean not null default true,
  meta jsonb not null default '{}',
  created_at timestamptz not null default now()
);
create index usage_events_team on usage_events(team_id, created_at);

create table plans (
  id text primary key,
  name text not null,
  price_fen int not null,
  period_days int not null default 30,
  monthly_tokens bigint not null,
  max_projects int not null,
  features jsonb not null default '[]',
  sort int not null default 0,
  enabled boolean not null default true
);

insert into plans (id, name, price_fen, period_days, monthly_tokens, max_projects, features, sort) values
  ('free', '免费版', 0, 30, 300000, 1, '["1 个项目","每月 30 万 Token","网页浮窗"]', 0),
  ('pro', '专业版', 9900, 30, 5000000, 10, '["10 个项目","每月 500 万 Token","MCP 与 Skills","转人工"]', 1),
  ('business', '企业版', 49900, 30, 30000000, 100, '["100 个项目","每月 3000 万 Token","沙箱工具","优先支持"]', 2);

create table subscriptions (
  team_id uuid primary key references teams(id) on delete cascade,
  plan_id text not null references plans(id),
  current_period_end timestamptz,
  updated_at timestamptz not null default now()
);

create table orders (
  id uuid primary key default gen_random_uuid(),
  team_id uuid not null references teams(id) on delete cascade,
  plan_id text not null references plans(id),
  out_order_no text unique not null,
  sso_order_no text,
  amount_fen int not null,
  channel text not null,
  status text not null default 'pending',
  pay_info jsonb not null default '{}',
  created_by uuid references users(id) on delete set null,
  paid_at timestamptz,
  created_at timestamptz not null default now()
);

create table audit_logs (
  id bigserial primary key,
  team_id uuid,
  actor_id uuid,
  action text not null,
  target text,
  detail jsonb not null default '{}',
  created_at timestamptz not null default now()
);
