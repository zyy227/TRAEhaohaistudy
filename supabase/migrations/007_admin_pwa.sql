-- 阶段7-2：管理后台 + PWA 所需的数据库改动
-- 在 Supabase 控制台 SQL Editor 里整个执行一次
-- 幂等写法：所有 DROP IF EXISTS + CREATE，已跑过可重跑

-- ================================================================
-- 1. profiles：加 role 列 + check 约束
-- ================================================================
alter table profiles
  add column if not exists role text not null default 'student';

-- check 约束用 drop+add 保持幂等；列已 default 且 not null，已有行自动填 'student'
alter table profiles drop constraint if exists profiles_role_check;
alter table profiles add constraint profiles_role_check
  check (role in ('student', 'admin'));

-- ================================================================
-- 2. is_admin()：security definer 函数，所有管理员 RLS 策略只调它
--    绝对不要在 policy 里直接写 (select role from profiles ...)，会 infinite recursion
-- ================================================================
create or replace function is_admin()
returns boolean
language sql
security definer
stable
set search_path = public
as $$
  select exists (
    select 1 from profiles
    where id = auth.uid() and role = 'admin'
  );
$$;

grant execute on function is_admin() to anon, authenticated, service_role;

-- ================================================================
-- 3. materials：status check 加 'hidden'
--    现有 'offline' 统一迁移成 'hidden'（status check 改完再迁）
-- ================================================================
alter table materials drop constraint if exists materials_status_check;
alter table materials add constraint materials_status_check
  check (status in ('draft', 'published', 'hidden'));

update materials set status = 'hidden' where status = 'offline';

-- 管理员能 select 全部行 + update 任意行
-- 原策略保留：发布者可读自己的草稿、发布者可改自己的；管理员叠加一条"无视 uploader"
drop policy if exists "materials_管理员全可读" on materials;
create policy "materials_管理员全可读" on materials
  for select to authenticated
  using (is_admin());

drop policy if exists "materials_管理员可改" on materials;
create policy "materials_管理员可改" on materials
  for update to authenticated
  using (is_admin())
  with check (is_admin());

-- ================================================================
-- 4. teams：status check 加 'hidden'
-- ================================================================
alter table teams drop constraint if exists teams_status_check;
alter table teams add constraint teams_status_check
  check (status in ('open', 'closed', 'hidden'));

drop policy if exists "teams_管理员全可读" on teams;
create policy "teams_管理员全可读" on teams
  for select to authenticated
  using (is_admin());

drop policy if exists "teams_管理员可改" on teams;
create policy "teams_管理员可改" on teams
  for update to authenticated
  using (is_admin())
  with check (is_admin());

-- ================================================================
-- 5. lost_found：status check 加 'hidden'，触发器重写放行 hidden 状态
-- ================================================================
alter table lost_found drop constraint if exists lost_found_status_check;
alter table lost_found add constraint lost_found_status_check
  check (status in ('open', 'resolved', 'closed', 'hidden'));

-- 重写守卫触发器：放行
--   任意状态 → hidden          （下架，不改 lost_resolved）
--   hidden → open              （恢复，不改 lost_resolved）
--   open → resolved / closed   （原有，resolved 时 lost_resolved +1）
--   resolved → closed          （原有）
create or replace function lost_found_守卫与统计()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'INSERT' then
    update site_stats set lost_total = lost_total + 1, updated_at = now() where id = 1;
    return new;
  end if;

  -- 状态守卫
  if new.status is distinct from old.status then
    -- 下架 / 恢复：放行，不改 lost_resolved
    if new.status = 'hidden' or old.status = 'hidden' then
      -- 直接通过，不碰 lost_resolved 计数
    elsif not (
      (old.status = 'open' and new.status in ('resolved', 'closed'))
      or (old.status = 'resolved' and new.status = 'closed')
    ) then
      raise exception '物品状态不能这样改';
    end if;

    -- resolved 状态计数 +1（无论从 open 还是从 hidden 恢复后又变 resolved，都计一次）
    if new.status = 'resolved' and old.status is distinct from 'resolved' and old.status <> 'hidden' then
      update site_stats set lost_resolved = lost_resolved + 1, updated_at = now() where id = 1;
    end if;
  end if;

  return new;
end;
$$;

-- 触发器已在 005 建过，replace 函数即可；确保触发器引用的是新函数体
-- （函数 replace 自动生效，触发器绑定不变）

-- 管理员 RLS
drop policy if exists "lost_found_管理员全可读" on lost_found;
create policy "lost_found_管理员全可读" on lost_found
  for select to authenticated
  using (is_admin());

drop policy if exists "lost_found_管理员可改" on lost_found;
create policy "lost_found_管理员可改" on lost_found
  for update to authenticated
  using (is_admin())
  with check (is_admin());

-- ================================================================
-- 6. 授权：管理员函数 + 更新后的策略所依赖的 EXECUTE
-- ================================================================
grant execute on function is_admin() to anon, authenticated, service_role;
grant update (role) on profiles to service_role;   -- 手动给某用户设 admin 角色时用
