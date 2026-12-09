-- 阶段5：失物招领 + 数据看板
-- 在 Supabase 控制台 SQL Editor 里整个执行一次
-- 包含六部分：
--   1) lost_found / lost_found_claims 两张表 + RLS（边界全部卡在 RLS 里）
--   2) Storage 的 lostfound 私有桶和对象策略
--   3) site_stats 单行计数表（浏览器和普通用户碰不到，只有 service_role 读写）
--   4) page_views 访问流水表（每次页面加载插一条，匿名也计，总数靠聚合）
--   5) 计数联动触发器（组队/课程/失物/确认认领）
--   6) 存量数据校准 + 授权

-- ---------- 1. 失物招领表 ----------
create table if not exists lost_found (
  id bigint generated always as identity primary key,
  kind text not null check (kind in ('lost', 'found')),   -- lost=丢了东西 found=捡到东西
  title text not null,
  description text not null default '',
  location text not null default '',                       -- 地点
  happen_date date not null,                               -- 发生日期
  image_path text not null default '',                     -- lostfound 桶内路径，空=没传照片
  status text not null default 'open' check (status in ('open', 'resolved', 'closed')),
  publisher_id uuid not null references auth.users on delete cascade,
  publisher_nickname text not null,                        -- 冗余发布者信息，列表不用联表
  publisher_college text not null default '',
  created_at timestamptz default now()
);

create index if not exists lost_found_按类型查 on lost_found (kind);
create index if not exists lost_found_按状态查 on lost_found (status);

alter table lost_found enable row level security;

-- 列表要求登录（和资料、组队一致），进行中/已找回/已下架都可见，沉底灰化在前端排
create policy "lost_found_登录可读" on lost_found
  for select to authenticated
  using (true);

-- 只能以自己名义发布，初始状态必须是 open
create policy "lost_found_登录可发自己的帖" on lost_found
  for insert to authenticated
  with check (publisher_id = auth.uid() and status = 'open');

-- 发布者可以改自己的帖（下架走这里）
create policy "lost_found_发布者可改" on lost_found
  for update to authenticated
  using (publisher_id = auth.uid())
  with check (publisher_id = auth.uid());

create policy "lost_found_发布者可删" on lost_found
  for delete to authenticated
  using (publisher_id = auth.uid());

-- ---------- 认领表 ----------
create table if not exists lost_found_claims (
  id bigint generated always as identity primary key,
  item_id bigint not null references lost_found on delete cascade,
  claimant_id uuid not null references auth.users on delete cascade,
  claimant_nickname text not null,
  message text not null default '',                        -- 认领留言：说清物品特征
  status text not null default 'pending' check (status in ('pending', 'accepted', 'rejected')),
  created_at timestamptz default now()
);

-- 同一个人对同一件物品只能认领一次（接口层报唯一冲突，前端翻译成提示）
create unique index if not exists lost_found_claims_一人一物一认领
  on lost_found_claims (item_id, claimant_id);
create index if not exists lost_found_claims_按物品查 on lost_found_claims (item_id);

alter table lost_found_claims enable row level security;

-- 认领人看自己的认领，物品发布者看物品的所有认领
create policy "claims_本人和发布者可读" on lost_found_claims
  for select to authenticated
  using (
    claimant_id = auth.uid()
    or exists (
      select 1 from lost_found f
      where f.id = item_id and f.publisher_id = auth.uid()
    )
  );

-- 插入时把边界卡死：只能以自己名义认领、物品必须还在进行中、不能认领自己发的
-- （重复认领由上面的唯一索引拦）
create policy "claims_可认领的物品才能认领" on lost_found_claims
  for insert to authenticated
  with check (
    claimant_id = auth.uid()
    and status = 'pending'
    and exists (
      select 1 from lost_found f
      where f.id = item_id
        and f.status = 'open'
        and f.publisher_id <> auth.uid()
    )
  );

-- 只有物品发布者能改认领状态（确认/拒绝）
create policy "claims_发布者可审" on lost_found_claims
  for update to authenticated
  using (
    exists (
      select 1 from lost_found f
      where f.id = item_id and f.publisher_id = auth.uid()
    )
  )
  with check (
    exists (
      select 1 from lost_found f
      where f.id = item_id and f.publisher_id = auth.uid()
    )
  );

-- ---------- 2. Storage：lostfound 私有桶 ----------
-- 私有桶：页面展示用签临时链接，不暴露真实地址
insert into storage.buckets (id, name, public)
values ('lostfound', 'lostfound', false)
on conflict (id) do nothing;

-- 登录用户可上传，且只能传到自己的 uid/ 目录下（路径必须纯 ASCII，前端拼 ${uid}/${时间戳}.jpg）
create policy "storage_lostfound_登录可上传" on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'lostfound'
    and name like (auth.uid()::text || '/%')
  );

-- 本人可读自己传的图
-- storage.objects 新旧两版字段名不同：owner_id(text) 与 owner(uuid)，用 or 兜底
create policy "storage_lostfound_本人可读" on storage.objects
  for select to authenticated
  using (
    bucket_id = 'lostfound'
    and (owner_id = auth.uid()::text or owner = auth.uid())
  );

-- 已挂到失物招领帖上的照片，登录用户都可读（列表缩略图/详情大图签链接用）
create policy "storage_lostfound_已发布登录可读" on storage.objects
  for select to authenticated
  using (
    bucket_id = 'lostfound'
    and exists (
      select 1 from public.lost_found f
      where f.image_path = storage.objects.name
    )
  );

-- 本人可删自己的图
create policy "storage_lostfound_本人可删" on storage.objects
  for delete to authenticated
  using (
    bucket_id = 'lostfound'
    and (owner_id = auth.uid()::text or owner = auth.uid())
  );

-- ---------- 3. site_stats：站点计数，固定一行 ----------
-- 浏览器不直接查业务表，看板数据由 functions/api/stats.js 用 service_role 聚合返回
-- 总访问不在这里计数，靠 page_views 聚合（避免并发写冲突）
create table if not exists site_stats (
  id integer primary key default 1,
  downloads bigint not null default 0,      -- 资料下载次数（download.js 里 +1）
  ai_chats bigint not null default 0,       -- AI 对话数（阶段6接入，先留 0）
  courses bigint not null default 0,        -- 过审课程数
  teams bigint not null default 0,          -- 组队帖数
  lost_total bigint not null default 0,     -- 失物招领总发布数
  lost_resolved bigint not null default 0,  -- 已找回数
  updated_at timestamptz default now(),
  constraint site_stats_单行 check (id = 1)
);

insert into site_stats (id) values (1) on conflict (id) do nothing;

alter table site_stats enable row level security;
-- 不建任何策略：anon/authenticated 读写全部被 RLS 拦住，计数器只能由 service_role 和触发器碰

-- ---------- 4. page_views：访问流水 ----------
create table if not exists page_views (
  id bigint generated always as identity primary key,
  path text not null default '',             -- 页面路径，如 index.html
  created_at timestamptz default now()
);

alter table page_views enable row level security;

-- 任何人（含匿名）都能记一条访问；不给 select 策略，谁也不能用客户端翻流水
create policy "page_views_任何人可记一条" on page_views
  for insert to anon, authenticated
  with check (true);

-- ---------- 5. 计数联动触发器（security definer：普通用户没权限碰 site_stats） ----------
-- 组队帖发布 → 组队数 +1
create or replace function site_stats_组队计数()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'INSERT' then
    update site_stats set teams = teams + 1, updated_at = now() where id = 1;
  end if;
  return new;
end;
$$;

drop trigger if exists teams_统计加一 on teams;
create trigger teams_统计加一
  after insert on teams
  for each row execute function site_stats_组队计数();

-- 课程过审 → 课程数 +1（种子课程与建课默认就是 approved；被隐藏后再过审只加一次口径无所谓，规模可接受）
create or replace function site_stats_课程计数()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.status = 'approved' and (tg_op = 'INSERT' or old.status is distinct from 'approved') then
    update site_stats set courses = courses + 1, updated_at = now() where id = 1;
  end if;
  return new;
end;
$$;

drop trigger if exists courses_统计加一 on courses;
create trigger courses_统计加一
  after insert or update on courses
  for each row execute function site_stats_课程计数();

-- 失物招领：发布 → 失物总数 +1；状态转成 resolved → 找回数 +1
-- 顺带做状态守卫：只能单向走 open→resolved / open→closed / resolved→closed，不能回头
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

  if new.status is distinct from old.status and not (
    (old.status = 'open' and new.status in ('resolved', 'closed'))
    or (old.status = 'resolved' and new.status = 'closed')
  ) then
    raise exception '物品状态不能这样改（只能 进行中→已找回/已下架，或 已找回→已下架）';
  end if;

  if new.status = 'resolved' and old.status is distinct from 'resolved' then
    update site_stats set lost_resolved = lost_resolved + 1, updated_at = now() where id = 1;
  end if;
  return new;
end;
$$;

drop trigger if exists lost_found_守卫与统计 on lost_found;
create trigger lost_found_守卫与统计
  after insert or update on lost_found
  for each row execute function lost_found_守卫与统计();

-- 认领确认联动（阶段4同款思路）：
-- 某条认领 pending→accepted 时，物品自动变 resolved、其余 pending 认领自动 rejected；
-- 物品不在进行中就报错拦下。已确认是终态，不许改回去。
create or replace function claims_确认认领联动()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if old.status = 'accepted' and new.status is distinct from 'accepted' then
    raise exception '已确认的认领不能再改状态';
  end if;

  if new.status = 'accepted' and old.status is distinct from 'accepted' then
    if not exists (
      select 1 from lost_found f
      where f.id = new.item_id and f.status = 'open'
    ) then
      raise exception '物品已不在进行中，无法确认认领';
    end if;
    update lost_found set status = 'resolved' where id = new.item_id and status = 'open';
    update lost_found_claims set status = 'rejected'
      where item_id = new.item_id and id <> new.id and status = 'pending';
  end if;
  return new;
end;
$$;

drop trigger if exists lost_found_claims_确认联动 on lost_found_claims;
create trigger lost_found_claims_确认联动
  before update on lost_found_claims
  for each row execute function claims_确认认领联动();

-- ---------- 存量校准：把已有数据灌进计数器（重复执行也始终等于真实总量） ----------
update site_stats s set
  downloads = (select coalesce(sum(download_count), 0) from materials),
  teams = (select count(*) from teams),
  courses = (select count(*) from courses where status = 'approved')
where s.id = 1;

-- ---------- 6. 授权 ----------
grant select, insert, update, delete on lost_found, lost_found_claims to authenticated;
grant all on lost_found, lost_found_claims, site_stats, page_views to service_role;
grant insert on page_views to anon, authenticated;
grant usage, select on sequence page_views_id_seq to anon;
grant usage, select on all sequences in schema public to authenticated, service_role;
grant execute on function claims_确认认领联动(), lost_found_守卫与统计(),
  site_stats_组队计数(), site_stats_课程计数() to authenticated, service_role;
