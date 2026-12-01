-- 自部署：本地邮箱 + 密码登录（第三方登录用户这两列为空）
alter table users add column if not exists email text;
alter table users add column if not exists password_hash text;
create unique index if not exists users_email_key on users (lower(email)) where email is not null;
