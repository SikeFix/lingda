-- 项目开放 API 密钥（供客户内部系统主动同步客户/订单与查询会话/工单）

create table if not exists project_api_keys (
  id uuid primary key default gen_random_uuid(),
  team_id uuid not null references teams(id) on delete cascade,
  project_id uuid not null references projects(id) on delete cascade,
  name text not null,
  key_prefix text not null,
  key_hash text not null unique,
  last_used_at timestamptz,
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists project_api_keys_project on project_api_keys(project_id, created_at desc);
