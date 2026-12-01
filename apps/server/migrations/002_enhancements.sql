-- 项目配置（告警 Webhook、坐席快捷话术等）
alter table projects add column if not exists settings jsonb not null default '{}';
