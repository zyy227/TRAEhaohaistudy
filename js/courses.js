// 课程列表：一次拉全量，学院筛选和课程名搜索都在前端做
// RLS 只放行 approved 和自己建的课，前端不用再过滤 status
let allCourses = [];
let myId = null;
let freshId = null; // 刚建完的课程 id，重渲染时高亮

function creditText(c) {
  const n = Number(c.credits);
  return (Number.isFinite(n) ? n : 0) + ' 学分';
}

function renderFilterOptions() {
  const sel = document.getElementById('college-filter');
  const cur = sel.value;
  const colleges = [...new Set(allCourses.map((c) => c.college).filter(Boolean))].sort();
  sel.innerHTML = '<option value="">全部学院</option>'
    + colleges.map((x) => '<option' + (x === cur ? ' selected' : '') + '>' + escapeHtml(x) + '</option>').join('');
}

function renderCards() {
  const wrap = document.getElementById('course-cards');
  const note = document.getElementById('course-note');
  const college = document.getElementById('college-filter').value;
  const kw = document.getElementById('course-search').value.trim().toLowerCase();

  const list = allCourses.filter((c) => {
    if (college && c.college !== college) return false;
    if (kw && !String(c.name).toLowerCase().includes(kw)) return false;
    return true;
  });

  wrap.innerHTML = '';
  note.hidden = true;
  if (!list.length) {
    note.hidden = false;
    note.textContent = kw || college
      ? '没有符合筛选条件的课程，换个关键词或学院试试。'
      : '还没有课程，点右上角"新建课程"补第一门。';
    return;
  }

  for (const c of list) {
    const card = document.createElement('a');
    card.className = 'course-card' + (c.id === freshId ? ' is-fresh' : '');
    card.href = 'course.html?id=' + c.id;
    card.innerHTML =
      '<p class="c-college">' + escapeHtml(c.college) + '</p>'
      + '<h3 class="c-name">' + escapeHtml(c.name) + '</h3>'
      + '<p class="c-meta">' + escapeHtml(c.teacher) + ' · ' + creditText(c) + '</p>'
      + '<p class="c-foot"><span class="c-assess">' + escapeHtml(c.assessment) + '</span>'
      + '<span class="c-term">' + escapeHtml(c.term) + (c.code ? ' · ' + escapeHtml(c.code) : '') + '</span></p>';
    wrap.appendChild(card);
  }

  if (freshId) {
    const el = wrap.querySelector('.is-fresh');
    if (el) el.scrollIntoView({ block: 'center' });
    freshId = null;
  }
}

async function loadCourses() {
  const { data, error } = await supabaseClient.from('courses')
    .select('*')
    .order('created_at', { ascending: false })
    .limit(200);
  const note = document.getElementById('course-note');
  if (error) {
    note.hidden = false;
    note.textContent = '课程读取失败：' + error.message + '（若提示表不存在，先在 Supabase 执行 003_courses.sql）';
    return;
  }
  allCourses = data || [];
  renderFilterOptions();
  renderCards();
}

// ---------- 建课 ----------
document.getElementById('create-toggle').addEventListener('click', () => {
  const form = document.getElementById('course-create');
  form.hidden = !form.hidden;
  if (!form.hidden) document.getElementById('cs-name').focus();
});

document.getElementById('course-create').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const err = document.getElementById('course-error');
  const msg = document.getElementById('course-msg');
  err.classList.remove('show');
  msg.textContent = '';

  const name = document.getElementById('cs-name').value.trim();
  const code = document.getElementById('cs-code').value.trim();
  const teacher = document.getElementById('cs-teacher').value.trim();
  const college = document.getElementById('cs-college').value.trim();
  const credits = Number(document.getElementById('cs-credits').value);
  const term = document.getElementById('cs-term').value.trim() || '2025-2026-1';
  const assessment = document.getElementById('cs-assessment').value;
  const intro = document.getElementById('cs-intro').value.trim();

  if (!name) { err.textContent = '请填写课程名'; err.classList.add('show'); return; }
  if (!teacher) { err.textContent = '请填写授课教师'; err.classList.add('show'); return; }
  if (!college) { err.textContent = '请填写学院'; err.classList.add('show'); return; }

  const btn = document.getElementById('course-submit');
  btn.disabled = true;
  const { data, error } = await supabaseClient.from('courses').insert({
    name,
    code: code || null,
    teacher,
    college,
    credits,
    term,
    assessment,
    intro: intro || '',
    created_by: myId,
    status: 'approved',
  }).select('id').single();
  btn.disabled = false;

  if (error) {
    err.textContent = '建课失败：' + error.message;
    err.classList.add('show');
    return;
  }

  msg.textContent = '已建好，列表里就是。';
  msg.className = 'form-msg ok';
  document.getElementById('course-create').reset();
  document.getElementById('cs-term').value = '2025-2026-1';
  freshId = data.id;
  await loadCourses();
});

document.getElementById('college-filter').addEventListener('change', renderCards);
document.getElementById('course-search').addEventListener('input', renderCards);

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
  loadCourses();
}

init();
