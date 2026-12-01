-- 知识库网址定时自动同步
alter table documents add column if not exists sync_interval_hours int not null default 0;
alter table documents add column if not exists last_synced_at timestamptz;
alter table documents add column if not exists next_sync_at timestamptz;
create index if not exists idx_documents_next_sync on documents (next_sync_at)
  where source_type = 'url' and sync_interval_hours > 0;

-- 扩展多平台渠道类型（支持企业微信客服与邮件工单接入）
alter table channels drop constraint if exists channels_kind_check;
alter table channels add constraint channels_kind_check
  check (kind in ('widget','page','wechat_mp','wecom','email'));

-- 差评问答治理查询加速索引
create index if not exists idx_messages_feedback_down on messages (team_id, created_at desc)
  where role = 'assistant' and (meta->'feedback'->>'rating') = 'down';
