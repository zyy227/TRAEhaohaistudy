-- 阶段6：AI 笔记草稿
-- 在 Supabase 控制台 SQL Editor 里整个执行一次（幂等，可重复跑）

-- 1) materials 加正文列：AI 生成的笔记没有文件，正文直接存库
alter table materials add column if not exists note_body text;

-- 2) 笔记没有文件，file_path / file_name 放开为可空
alter table materials alter column file_path drop not null;
alter table materials alter column file_name drop not null;

-- 3) RLS 确认：允许本人往 materials 插自己的 draft（002 已建过这条策略，
--    这里 drop + 重建一遍，保证手工执行顺序不一致时也一定存在）
drop policy if exists "materials_登录可上传" on materials;
create policy "materials_登录可上传" on materials
  for insert to authenticated
  with check (uploader_id = auth.uid());
