-- 阶段2：资料共享库
-- 在 Supabase 控制台 SQL Editor 里整个执行一次
-- 包含三部分：materials 表、表的 RLS 策略、Storage 的 materials 私有桶和对象策略

-- ---------- 表 ----------
create table if not exists materials (
  id bigint generated always as identity primary key,
  title text not null,
  kind text not null check (kind in ('teacher', 'student')), -- teacher=老师课件 student=学生笔记
  file_path text not null,          -- 桶内完整路径，前端永远不自己拼 Storage 地址
  file_name text not null,          -- 原始文件名，下载时回显
  file_size bigint not null default 0,
  course_id bigint,                 -- 阶段3建课程表后再加外键
  uploader_id uuid not null references auth.users on delete cascade,
  uploader_nickname text not null,  -- 冗余昵称，列表页不用联表
  status text not null default 'draft' check (status in ('draft', 'published', 'offline')),
  download_count integer not null default 0,
  created_at timestamptz default now()
);

alter table materials enable row level security;

-- 已发布的对登录用户可见；自己的（草稿/下架）本人始终可见；匿名一律不可读
create policy "materials_已发布登录可读" on materials
  for select to authenticated
  using (status = 'published' or uploader_id = auth.uid());

create policy "materials_登录可上传" on materials
  for insert to authenticated
  with check (uploader_id = auth.uid());

create policy "materials_本人可改" on materials
  for update to authenticated
  using (uploader_id = auth.uid())
  with check (uploader_id = auth.uid());

create policy "materials_本人可删" on materials
  for delete to authenticated
  using (uploader_id = auth.uid());

-- ---------- Storage ----------
-- 私有桶：所有读取都走 /api/download 签临时链接，不给公开地址
insert into storage.buckets (id, name, public)
values ('materials', 'materials', false)
on conflict (id) do nothing;

-- 登录用户可上传到 materials 桶
create policy "storage_materials_登录可上传" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'materials');

-- 本人可读自己传的文件（草稿阶段预览用）
-- storage.objects 新旧两版字段名不同：owner_id(text) 与 owner(uuid)，用 or 兜底
create policy "storage_materials_本人可读" on storage.objects
  for select to authenticated
  using (
    bucket_id = 'materials'
    and (owner_id = auth.uid()::text or owner = auth.uid())
  );

-- 已发布的文件，登录用户都可读
create policy "storage_materials_已发布登录可读" on storage.objects
  for select to authenticated
  using (
    bucket_id = 'materials'
    and exists (
      select 1 from public.materials m
      where m.file_path = storage.objects.name and m.status = 'published'
    )
  );

-- 本人可删自己的文件
create policy "storage_materials_本人可删" on storage.objects
  for delete to authenticated
  using (
    bucket_id = 'materials'
    and (owner_id = auth.uid()::text or owner = auth.uid())
  );
