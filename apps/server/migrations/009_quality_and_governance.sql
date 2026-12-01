-- 客服版本：发布快照，线上会话只跑已发布版本，可一键回滚
create table if not exists agent_versions (
  id uuid primary key default gen_random_uuid(),
  team_id uuid not null references teams(id) on delete cascade,
  agent_id uuid not null references agents(id) on delete cascade,
  version int not null,
  snapshot jsonb not null,
  note text not null default '',
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  unique (agent_id, version)
);
alter table agents add column if not exists published_version_id uuid references agent_versions(id) on delete set null;

-- 回归测试集与运行记录
create table if not exists agent_test_cases (
  id uuid primary key default gen_random_uuid(),
  team_id uuid not null references teams(id) on delete cascade,
  agent_id uuid not null references agents(id) on delete cascade,
  question text not null,
  expected text not null default '',
  created_at timestamptz not null default now()
);
create index if not exists idx_agent_test_cases_agent on agent_test_cases (agent_id, created_at);

create table if not exists agent_test_runs (
  id uuid primary key default gen_random_uuid(),
  team_id uuid not null references teams(id) on delete cascade,
  agent_id uuid not null references agents(id) on delete cascade,
  target text not null default 'draft',
  total int not null default 0,
  passed int not null default 0,
  results jsonb not null default '[]',
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists idx_agent_test_runs_agent on agent_test_runs (agent_id, created_at desc);

-- 知识盲区：检索未命中 / AI 不确定 / 转人工 的问题
create table if not exists knowledge_gaps (
  id bigserial primary key,
  team_id uuid not null references teams(id) on delete cascade,
  project_id uuid not null references projects(id) on delete cascade,
  agent_id uuid references agents(id) on delete set null,
  conversation_id uuid references conversations(id) on delete set null,
  question text not null,
  reply text not null default '',
  reason text not null check (reason in ('kb_miss', 'uncertain', 'handoff')),
  status text not null default 'pending' check (status in ('pending', 'resolved', 'dismissed')),
  faq_document_id uuid,
  created_at timestamptz not null default now(),
  resolved_at timestamptz
);
create index if not exists idx_knowledge_gaps_project on knowledge_gaps (project_id, status, created_at desc);

-- 成员按项目授权：有记录即只能访问这些项目（所有者/管理员不受限）
create table if not exists member_projects (
  team_id uuid not null references teams(id) on delete cascade,
  user_id uuid not null references users(id) on delete cascade,
  project_id uuid not null references projects(id) on delete cascade,
  primary key (team_id, user_id, project_id)
);
create index if not exists idx_member_projects_user on member_projects (user_id, team_id);

-- 审计日志查询
create index if not exists idx_audit_logs_team on audit_logs (team_id, id desc);
