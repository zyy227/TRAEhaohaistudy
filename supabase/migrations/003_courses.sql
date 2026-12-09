-- 阶段3：课程中心
-- 在 Supabase 控制台 SQL Editor 里整个执行一次
-- 包含四部分：courses 表、course_reviews 表、materials.course_id 补外键、预置 5 门种子课程

-- ---------- 课程表 ----------
-- created_by 允许为空：种子课程没有真实创建者，留空表示官方预置
create table if not exists courses (
  id bigint generated always as identity primary key,
  name text not null,
  code text,                        -- 课程代码，可空
  teacher text not null default '',
  college text not null default '',
  credits numeric(3,1) not null default 0,
  term text not null default '',    -- 学期，如 2025-2026-1
  assessment text not null check (assessment in ('考试', '论文', '大作业', '考查')),
  intro text not null default '',
  created_by uuid references auth.users on delete cascade,
  status text not null default 'approved' check (status in ('approved', 'hidden')),
  created_at timestamptz default now()
);

alter table courses enable row level security;

-- 已过审的课登录可读；自己建的（哪怕被隐藏）本人也能看到
create policy "courses_已过审登录可读" on courses
  for select to authenticated
  using (status = 'approved' or created_by = auth.uid());

-- 登录用户可以建课，只能以自己的名义建
create policy "courses_登录可建课" on courses
  for insert to authenticated
  with check (created_by = auth.uid());

-- ---------- 课程攻略表 ----------
-- 一门课一个人只能写一篇：course_id + author_id 唯一
create table if not exists course_reviews (
  id bigint generated always as identity primary key,
  course_id bigint not null references courses on delete cascade,
  author_id uuid not null references auth.users on delete cascade,
  author_nickname text not null,    -- 冗余昵称，列表不用联表
  body text not null,
  created_at timestamptz default now()
);

create unique index if not exists course_reviews_一人一课一篇
  on course_reviews (course_id, author_id);
create index if not exists course_reviews_按课程查
  on course_reviews (course_id);

alter table course_reviews enable row level security;

-- 攻略跟着课程走：课程可读（过审或自己建的）才能读到它的攻略
create policy "reviews_课程可读则可读" on course_reviews
  for select to authenticated
  using (
    exists (
      select 1 from courses c
      where c.id = course_id and (c.status = 'approved' or c.created_by = auth.uid())
    )
  );

create policy "reviews_登录可写自己的" on course_reviews
  for insert to authenticated
  with check (author_id = auth.uid());

create policy "reviews_本人可改" on course_reviews
  for update to authenticated
  using (author_id = auth.uid())
  with check (author_id = auth.uid());

create policy "reviews_本人可删" on course_reviews
  for delete to authenticated
  using (author_id = auth.uid());

-- ---------- materials.course_id 补外键 ----------
-- 阶段2建表时留的伏笔；删课程不动资料，只把关联置空
do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'materials_course_id_fkey'
      and conrelid = 'public.materials'::regclass
  ) then
    alter table materials
      add constraint materials_course_id_fkey
      foreign key (course_id) references courses(id) on delete set null;
  end if;
end $$;

create index if not exists materials_按课程查 on materials (course_id);

-- ---------- 授权 ----------
-- 新表不依赖默认规则，这里显式再授一遍，防漏
grant select on courses, course_reviews to anon;
grant select, insert, update, delete on courses, course_reviews to authenticated;
grant all on courses, course_reviews to service_role;
grant usage, select on all sequences in schema public to authenticated, service_role;

-- ---------- 种子课程 ----------
-- 计算机学院 · 2025-2026-1；重跑不重复插（按课程名判重）
insert into courses (name, code, teacher, college, credits, term, assessment, intro)
select v.name, v.code, v.teacher, v.college, v.credits, v.term, v.assessment, v.intro
from (values
  ('C语言程序设计', 'CS1101', '王海峰', '计算机学院', 4.0, '2025-2026-1', '考试',
   '程序设计入门课，从变量、分支讲到指针和结构体。期末闭卷，平时上机作业占比三成，课件和历年题在资料库里传一份少一份。'),
  ('高等数学', 'MA1101', '李淑芳', '计算机学院', 5.0, '2025-2026-1', '考试',
   '极限、微分、积分一条线。题量大，周周有小测，期末闭卷。资料库里按章节传笔记和真题，比一整本扫描件好用。'),
  ('人工智能通识导论', 'AI1001', '赵天宇', '计算机学院', 2.0, '2025-2026-1', '大作业',
   '面向全校的 AI 通识课，不讲数学推导，讲模型能做什么、不能做什么。结课交一份大作业：自选主题写一份应用调研报告。'),
  ('跨文化交流', 'HU1201', '陈静怡', '计算机学院', 2.0, '2025-2026-1', '论文',
   '文化差异与沟通案例课，课堂以讨论为主。结课交一篇 3000 字论文，选题自定，参考文献格式要过关。'),
  ('公共外语', 'FL1001', 'Michael Brown', '计算机学院', 3.0, '2025-2026-1', '考查',
   '听说读写均衡推进，平时出勤和课堂表现占一半成绩，期末听力口语测试。四六级资料欢迎往资料库里传。')
) as v(name, code, teacher, college, credits, term, assessment, intro)
where not exists (select 1 from courses c where c.name = v.name);
