-- 006_enterprise_desk.sql: 会话扩展上下文/CSAT 与工单 SLA 截止时间
alter table conversations add column if not exists meta jsonb not null default '{}'::jsonb;
alter table tickets add column if not exists due_at timestamptz;

update tickets
set due_at = created_at + case priority
  when 'urgent' then interval '2 hours'
  when 'high'   then interval '8 hours'
  when 'low'    then interval '72 hours'
  else interval '24 hours'
end
where due_at is null;

create index if not exists idx_tickets_team_due on tickets (team_id, due_at) where status in ('open', 'in_progress');
