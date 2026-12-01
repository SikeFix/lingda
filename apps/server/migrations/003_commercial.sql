-- 商业化功能完善：会话摘要/标签、服务工单、官网商务线索、发票申请

alter table conversations add column if not exists tags text[] not null default '{}';
alter table conversations add column if not exists summary text;

create table if not exists tickets (
  id uuid primary key default gen_random_uuid(),
  team_id uuid not null references teams(id) on delete cascade,
  project_id uuid not null references projects(id) on delete cascade,
  ticket_no text not null unique,
  conversation_id uuid references conversations(id) on delete set null,
  contact_id uuid references contacts(id) on delete set null,
  title text not null,
  description text not null default '',
  status text not null default 'open' check (status in ('open','in_progress','resolved','closed')),
  priority text not null default 'normal' check (priority in ('low','normal','high','urgent')),
  assignee_id uuid references users(id) on delete set null,
  created_by uuid references users(id) on delete set null,
  source text not null default 'manual',
  tags text[] not null default '{}',
  comments jsonb not null default '[]',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists tickets_project on tickets(project_id, created_at desc);

create table if not exists inquiries (
  id uuid primary key default gen_random_uuid(),
  ticket_no text not null unique,
  name text not null,
  company text not null,
  contact text not null,
  type text not null default 'demo',
  scale text not null default '',
  message text not null default '',
  status text not null default 'new' check (status in ('new','contacted','qualified','closed')),
  notes text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists invoice_requests (
  id uuid primary key default gen_random_uuid(),
  team_id uuid not null references teams(id) on delete cascade,
  order_id uuid references orders(id) on delete set null,
  invoice_type text not null default 'normal' check (invoice_type in ('normal','special')),
  title text not null,
  tax_no text not null default '',
  email text not null,
  amount_fen int not null default 0,
  status text not null default 'pending' check (status in ('pending','issued','rejected')),
  remark text not null default '',
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists invoice_requests_team on invoice_requests(team_id, created_at desc);
