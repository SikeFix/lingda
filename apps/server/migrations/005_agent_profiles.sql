-- 客服坐席个人资料与团队专属形象（名称、头衔、头像）

alter table users add column if not exists title text not null default '';
alter table members add column if not exists display_name text not null default '';
alter table members add column if not exists display_avatar text;
alter table members add column if not exists display_title text not null default '';
