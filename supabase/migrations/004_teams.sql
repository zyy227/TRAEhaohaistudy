-- 阶段4：组队广场
-- 在 Supabase 控制台 SQL Editor 里整个执行一次
-- 包含四部分：teams 表、team_applications 表、通过申请自动 +1 的触发器、两表的 RLS 策略

-- ---------- 组队帖表 ----------
create table if not exists teams (
  id bigint generated always as identity primary key,
  title text not null,
  type text not null check (type in ('competition', 'course', 'study')), -- 比赛/课程小组/学习搭子
  competition_name text not null default '',  -- 类型是比赛时填
  course_id bigint references courses on delete set null, -- 类型是课程小组时可选
  skills text not null default '',            -- 需要的技能，逗号分隔，如"前端,UI,答辩"
  target_size integer not null check (target_size between 2 and 20),
  confirmed_size integer not null default 1 check (confirmed_size between 1 and target_size), -- 含队长
  description text not null default '',
  deadline date not null,                     -- 截止日期
  captain_id uuid not null references auth.users on delete cascade,
  captain_nickname text not null,             -- 冗余昵称，列表不用联表
  status text not null default 'open' check (status in ('open', 'closed')),
  created_at timestamptz default now()
);

create index if not exists teams_按课程查 on teams (course_id);
create index if not exists teams_按截止查 on teams (deadline);

alter table teams enable row level security;

-- 组队帖对登录用户全可读（已关闭的也在列表里，沉底显示）
create policy "teams_登录可读" on teams
  for select to authenticated
  using (true);

-- 只能以自己名义发帖，人数必须从 1 开始、状态从 open 开始
create policy "teams_登录可发自己的帖" on teams
  for insert to authenticated
  with check (captain_id = auth.uid() and confirmed_size = 1 and status = 'open');

-- 队长可以改自己的帖（关闭组队走这里）
create policy "teams_队长可改" on teams
  for update to authenticated
  using (captain_id = auth.uid())
  with check (captain_id = auth.uid());

-- ---------- 申请表 ----------
create table if not exists team_applications (
  id bigint generated always as identity primary key,
  team_id bigint not null references teams on delete cascade,
  applicant_id uuid not null references auth.users on delete cascade,
  applicant_nickname text not null,
  message text not null default '',           -- 申请留言，一句话
  status text not null default 'pending' check (status in ('pending', 'accepted', 'rejected')),
  created_at timestamptz default now()
);

-- 同一个人对同一个帖只能申请一次（接口层报唯一冲突，前端翻译成提示）
create unique index if not exists team_applications_一人一帖一申请
  on team_applications (team_id, applicant_id);
create index if not exists team_applications_按帖查 on team_applications (team_id);

alter table team_applications enable row level security;

-- 申请人看自己的申请，队长看自己帖子的所有申请
create policy "applications_本人和队长可读" on team_applications
  for select to authenticated
  using (
    applicant_id = auth.uid()
    or exists (
      select 1 from teams t
      where t.id = team_id and t.captain_id = auth.uid()
    )
  );

-- 插入时把四条边界全部卡死：不能申请自己的帖、帖必须开放、没满、没截止
-- （重复申请由上面的唯一索引拦）
create policy "applications_可申请的帖才能申请" on team_applications
  for insert to authenticated
  with check (
    applicant_id = auth.uid()
    and status = 'pending'
    and exists (
      select 1 from teams t
      where t.id = team_id
        and t.captain_id <> auth.uid()
        and t.status = 'open'
        and t.confirmed_size < t.target_size
        and t.deadline >= current_date
    )
  );

-- 只有队长能改申请状态（通过/拒绝）
create policy "applications_队长可审" on team_applications
  for update to authenticated
  using (
    exists (
      select 1 from teams t
      where t.id = team_id and t.captain_id = auth.uid()
    )
  )
  with check (
    exists (
      select 1 from teams t
      where t.id = team_id and t.captain_id = auth.uid()
    )
  );

-- ---------- 通过申请 → 已确认人数 +1 的触发器 ----------
-- 人数联动不放在前端：这里按"状态从非 accepted 变成 accepted"触发，
-- 同一条申请重复通过、页面刷新重放都只会加一次。
create or replace function teams_通过申请加一人()
returns trigger
language plpgsql
as $$
begin
  -- accepted 是终态：已通过的申请不许再改回去，防止人数虚高
  if old.status = 'accepted' and new.status is distinct from 'accepted' then
    raise exception '已通过的申请不能再改状态';
  end if;

  if new.status = 'accepted' and old.status is distinct from 'accepted' then
    update teams
      set confirmed_size = confirmed_size + 1
      where id = new.team_id
        and status = 'open'
        and confirmed_size < target_size;   -- 行锁兜住并发通过，满了就不再加
    if not found then
      raise exception '队伍已满或已关闭，无法通过该申请';
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists team_applications_通过加人 on team_applications;
create trigger team_applications_通过加人
  before update on team_applications
  for each row execute function teams_通过申请加一人();

-- ---------- 授权 ----------
grant select, insert, update, delete on teams, team_applications to authenticated;
grant all on teams, team_applications to service_role;
grant execute on function teams_通过申请加一人() to authenticated, service_role;
grant usage, select on all sequences in schema public to authenticated, service_role;
