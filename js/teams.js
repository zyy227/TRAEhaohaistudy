// 组队广场：一次拉全量，类型筛选在前端做；排序：招募中按截止日期升序，已关闭沉底
const TYPE_LABEL = { competition: '比赛', course: '课程小组', study: '学习搭子' };
let allTeams = [];
let myId = null;

function renderCards() {
  const wrap = document.getElementById('team-cards');
  const note = document.getElementById('team-note');
  const type = document.querySelector('#type-tabs .tab-now').dataset.type;
  const today = todayStr();

  const list = allTeams
    .filter((t) => !type || t.type === type)
    .sort((a, b) => {
      const oa = a.status === 'open' ? 0 : 1;
      const ob = b.status === 'open' ? 0 : 1;
      if (oa !== ob) return oa - ob;
      return String(a.deadline).localeCompare(String(b.deadline));
    });

  wrap.innerHTML = '';
  note.hidden = true;
  if (!list.length) {
    note.hidden = false;
    note.textContent = type
      ? '这个类型暂时没有组队帖，点右上角"发组队帖"发一个。'
      : '还没有组队帖，点右上角"发组队帖"发第一个。';
    return;
  }

  for (const t of list) {
    const card = document.createElement('a');
    card.className = 'team-card';
    card.href = 'team.html?id=' + t.id;

    let stateHtml = '';
    if (t.status === 'closed') stateHtml = '<span class="m-state">已关闭</span>';
    else if (t.deadline < today) stateHtml = '<span class="m-state">已截止</span>';

    const sub = t.type === 'competition'
      ? t.competition_name
      : (t.type === 'course' && t.courses ? t.courses.name : '');

    card.innerHTML =
      '<p class="c-college"><span class="c-assess">' + TYPE_LABEL[t.type] + '</span>' + stateHtml + '</p>'
      + '<h3>' + escapeHtml(t.title) + '</h3>'
      + (sub ? '<p class="c-meta">' + escapeHtml(sub) + '</p>' : '')
      + (t.skills ? '<p class="c-meta">需要技能：' + escapeHtml(t.skills) + '</p>' : '')
      + '<p class="t-foot"><span class="t-size">' + t.confirmed_size + ' / ' + t.target_size + ' 人</span>'
      + '<span>截止 ' + escapeHtml(t.deadline) + '</span>'
      + '<span>队长 ' + escapeHtml(t.captain_nickname) + '</span></p>';
    wrap.appendChild(card);
  }
}

async function loadTeams() {
  const note = document.getElementById('team-note');
  // courses(name) 按外键带出课程名，课程小组的卡片能直接显示课名
  const { data, error } = await supabaseClient.from('teams')
    .select('*, courses(name)')
    .order('created_at', { ascending: false })
    .limit(200);
  if (error) {
    note.hidden = false;
    note.innerHTML = '组队帖读取失败：' + escapeHtml(error.message)
      + '（若提示表不存在，先在 Supabase 执行 004_teams.sql）';
    return;
  }
  allTeams = data || [];
  renderCards();
}

// ---------- 发组队帖 ----------
document.getElementById('create-toggle').addEventListener('click', () => {
  const form = document.getElementById('team-create');
  form.hidden = !form.hidden;
  if (!form.hidden) document.getElementById('tm-title').focus();
});

// 类型切换：比赛才填比赛名；关联课程只有课程小组能用，其余类型禁用置灰防止误以为关联上了
function syncTypeFields(type) {
  document.getElementById('row-competition').hidden = type !== 'competition';
  document.getElementById('tm-course').disabled = type !== 'course';
  document.getElementById('course-hint').hidden = type === 'course';
}
document.getElementById('tm-type').addEventListener('change', (ev) => syncTypeFields(ev.target.value));

async function loadCourseOptions() {
  const { data } = await supabaseClient.from('courses')
    .select('id, name').order('name').limit(200);
  const sel = document.getElementById('tm-course');
  for (const c of data || []) {
    const opt = document.createElement('option');
    opt.value = c.id;
    opt.textContent = c.name;
    sel.appendChild(opt);
  }
}

document.getElementById('team-create').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const err = document.getElementById('team-error');
  const msg = document.getElementById('team-msg');
  err.classList.remove('show');
  msg.textContent = '';

  const title = document.getElementById('tm-title').value.trim();
  const type = document.getElementById('tm-type').value;
  const competition = document.getElementById('tm-competition').value.trim();
  const courseId = document.getElementById('tm-course').value;
  const skills = document.getElementById('tm-skills').value.trim();
  const target = Number(document.getElementById('tm-target').value);
  const deadline = document.getElementById('tm-deadline').value;
  const desc = document.getElementById('tm-desc').value.trim();

  if (!title) { err.textContent = '请填写标题'; err.classList.add('show'); return; }
  if (type === 'competition' && !competition) {
    err.textContent = '类型是比赛，请填写比赛名称';
    err.classList.add('show');
    return;
  }
  if (!(target >= 2 && target <= 20 && Number.isInteger(target))) {
    err.textContent = '目标人数要在 2 到 20 之间';
    err.classList.add('show');
    return;
  }
  if (!deadline) { err.textContent = '请选择截止日期'; err.classList.add('show'); return; }
  if (deadline < todayStr()) { err.textContent = '截止日期不能早于今天'; err.classList.add('show'); return; }

  const btn = document.getElementById('team-submit');
  btn.disabled = true;
  const { error } = await supabaseClient.from('teams').insert({
    title,
    type,
    competition_name: type === 'competition' ? competition : '',
    course_id: type === 'course' && courseId ? Number(courseId) : null,
    skills,
    target_size: target,
    deadline,
    description: desc,
    captain_id: myId,
    captain_nickname: (await currentProfile(myId) || {}).nickname || '同学',
  });
  btn.disabled = false;

  if (error) {
    err.textContent = '发布失败：' + error.message;
    err.classList.add('show');
    return;
  }
  msg.textContent = '已发布，广场列表里就是。';
  msg.className = 'form-msg ok';
  document.getElementById('team-create').reset();
  document.getElementById('tm-target').value = 4;
  // reset 后类型下拉回到第一项"比赛"，同步一次字段的显隐
  document.getElementById('tm-type').dispatchEvent(new Event('change'));
  loadTeams();
});

document.getElementById('type-tabs').addEventListener('click', (ev) => {
  const tab = ev.target.closest('.kind-tab');
  if (!tab) return;
  document.querySelectorAll('#type-tabs .kind-tab').forEach((t) => t.classList.remove('tab-now'));
  tab.classList.add('tab-now');
  renderCards();
});

async function init() {
  if (!supabaseClient) {
    document.querySelector('.shelf-body').innerHTML =
      '<p class="empty-note">还没配置 Supabase：请先填 js/app.js 里的 SITE 两个值。</p>';
    return;
  }
  const user = await currentUser();
  if (!user) {
    location.href = 'login.html';
    return;
  }
  myId = user.id;
  syncTypeFields(document.getElementById('tm-type').value);   // 首次进页面按默认类型同步一次
  loadTeams();
  loadCourseOptions();
}

init();
