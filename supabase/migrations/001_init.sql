-- 阶段1：邀请码、用户资料两张表
-- 在 Supabase 控制台 SQL Editor 里整个执行一次

create table if not exists invite_codes (
  code text primary key,
  note text default '',
  created_at timestamptz default now()
);

create table if not exists profiles (
  id uuid primary key references auth.users on delete cascade,
  nickname text not null,
  college text default '',
  major text default '',
  grade text default '',
  bio text default '',
  -- 邀请码注册即视为已认证；学校邮箱域名后缀校验在前端补标
  verified boolean default false,
  created_at timestamptz default now()
);

alter table profiles enable row level security;

-- 昵称等资料公开可读，供后续阶段"发布内容只显示昵称"使用
create policy "profiles_公开可读" on profiles
  for select using (true);

-- 只能改自己的资料，且不能改动 verified 字段值
create policy "本人可改自己资料" on profiles
  for update using (auth.uid() = id)
  with check (auth.uid() = id and verified = (select verified from profiles p where p.id = auth.uid()));

-- invite_codes 不开任何策略：只允许服务端（service_role）读
alter table invite_codes enable row level security;

-- 授权语句（阶段1时手动在控制台补过，这里补记进迁移文件）
grant usage on schema public to anon, authenticated, service_role;
grant all on all tables in schema public to service_role;
grant select on all tables in schema public to anon;
grant select, insert, update, delete on all tables in schema public to authenticated;
alter default privileges in schema public grant all on tables to service_role;
alter default privileges in schema public grant select on tables to anon;
alter default privileges in schema public grant all on tables to authenticated;
