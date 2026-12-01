-- 会话自动结束、归档字段与索引
alter table conversations
  add column if not exists archived_at timestamptz,
  add column if not exists archive_reason text,
  add column if not exists closed_at timestamptz;

update conversations
set closed_at = coalesce(last_message_at, created_at)
where status = 'closed' and closed_at is null;

create index if not exists idx_conversations_team_archive
  on conversations (team_id, archived_at, status, last_message_at desc);

create index if not exists idx_conversations_project_archive
  on conversations (project_id, archived_at, status, last_message_at desc);
