// 课程详情：课程信息 + 聚合这门课的资料/攻略，底部写攻略（一人一篇，可改）
const KIND_LABEL = { teacher: '老师课件', student: '学生笔记' };
let courseId = null;
let myId = null;
let myProfile = null;
let myReview = null;

function formatSize(bytes) {
  if (!bytes) return '—';
  if (bytes < 1024) return bytes + ' B';
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(0) + ' KB';
  return (bytes / 1024 / 1024).toFixed(1) + ' MB';
}

function fillInfo(c) {
  document.getElementById('cd-college').textContent = c.college || '未填学院';
  document.getElementById('cd-name').textContent = c.name;
  document.getElementById('cd-meta').textContent =
    c.teacher + ' · ' + Number(c.credits) + ' 学分 · ' + c.term
    + (c.code ? ' · ' + c.code : '') + ' · 考核：' + c.assessment;
  document.getElementById('cd-intro').textContent = c.intro || '';
  document.title = c.name + ' · 浩海 study';
}

async function loadMaterials() {
  const box = document.getElementById('cd-materials');
  const { data, error } = await supabaseClient.from('materials')
    .select('id, title, kind, file_size, uploader_nickname, created_at, status')
    .eq('course_id', courseId)
    .or('status.eq.published,and(uploader_id.eq.' + myId + ',status.eq.draft)')
    .order('created_at', { ascending: false });
  if (error) {
    box.innerHTML = '<p class="empty-note">资料读取失败：' + escapeHtml(error.message) + '</p>';
    return;
  }
  if (!data.length) {
    box.innerHTML = '<p class="empty-note">这门课还没有资料。<a href="upload.html">去上传</a>，所属课程选它就行。</p>';
    return;
  }
  box.innerHTML = '';
  for (const m of data) {
    const row = document.createElement('a');
    row.className = 'course-material-row' + (m.status === 'draft' ? ' is-draft' : '');
    row.href = 'material.html?id=' + m.id;
    row.innerHTML =
      '<span class="m-kind">' + KIND_LABEL[m.kind] + '</span>'
      + '<span class="row-title">' + escapeHtml(m.title) + '</span>'
      + (m.status === 'draft' ? '<span class="m-state">草稿</span>' : '')
      + '<span class="row-meta">' + escapeHtml(m.uploader_nickname) + ' · ' + formatSize(m.file_size)
      + ' · ' + new Date(m.created_at).toLocaleString('zh-CN', { hour12: false }) + '</span>';
    box.appendChild(row);
  }
}

function renderReviews(list) {
  const box = document.getElementById('cd-reviews');
  box.innerHTML = '';
  if (!list.length) {
    box.innerHTML = '<p class="empty-note">还没有攻略，往下滚，写第一篇。</p>';
    return;
  }
  for (const r of list) {
    const item = document.createElement('article');
    item.className = 'review-item' + (r.author_id === myId ? ' is-mine' : '');
    item.innerHTML =
      '<p class="review-head">' + escapeHtml(r.author_nickname)
      + (r.author_id === myId ? '<span class="mine-tag">我的</span>' : '')
      + '<span class="row-meta">' + new Date(r.created_at).toLocaleString('zh-CN', { hour12: false }) + '</span></p>';
    const body = document.createElement('p');
    body.className = 'review-body';
    body.textContent = r.body;
    item.appendChild(body);
    box.appendChild(item);
  }
}

async function loadReviews() {
  const { data, error } = await supabaseClient.from('course_reviews')
    .select('*')
    .eq('course_id', courseId)
    .order('created_at', { ascending: false });
  if (error) {
    document.getElementById('cd-reviews').innerHTML =
      '<p class="empty-note">攻略读取失败：' + escapeHtml(error.message) + '</p>';
    return;
  }
  renderReviews(data || []);
}

// 一人一篇：有就预填，按钮变"保存修改"
async function loadMyReview() {
  const { data } = await supabaseClient.from('course_reviews')
    .select('*')
    .eq('course_id', courseId)
    .eq('author_id', myId)
    .maybeSingle();
  if (!data) return;
  myReview = data;
  document.getElementById('review-body').value = data.body;
  document.getElementById('review-btn').textContent = '保存修改';
  document.getElementById('review-head').textContent = '我的攻略（可编辑）';
}

document.getElementById('review-form').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const err = document.getElementById('review-error');
  const msg = document.getElementById('review-msg');
  err.classList.remove('show');
  msg.textContent = '';

  const body = document.getElementById('review-body').value.trim();
  if (body.length < 10) {
    err.textContent = '攻略太短了，至少写 10 个字，写点对别人有用的。';
    err.classList.add('show');
    return;
  }

  const btn = document.getElementById('review-btn');
  btn.disabled = true;
  // upsert 落到唯一约束 (course_id, author_id)：已写过就更新原文
  const { error } = await supabaseClient.from('course_reviews').upsert({
    course_id: courseId,
    author_id: myId,
    author_nickname: myProfile ? myProfile.nickname : '同学',
    body,
  }, { onConflict: 'course_id,author_id' });
  btn.disabled = false;

  if (error) {
    err.textContent = '保存失败：' + error.message;
    err.classList.add('show');
    return;
  }
  if (!myReview) {
    myReview = { body };
    btn.textContent = '保存修改';
    document.getElementById('review-head').textContent = '我的攻略（可编辑）';
  } else {
    myReview.body = body;
  }
  msg.textContent = '已保存，大家现在能看到这篇攻略。';
  msg.className = 'form-msg ok';
  loadReviews();
});

// 这门课正在招募的组队帖：只看 open 的，关闭的不出现
async function loadTeams() {
  const box = document.getElementById('cd-teams');
  const { data, error } = await supabaseClient.from('teams')
    .select('id, title, type, confirmed_size, target_size, deadline')
    .eq('course_id', courseId)
    .eq('status', 'open')
    .order('deadline', { ascending: true })
    .limit(20);
  if (error) {
    box.innerHTML = '<p class="empty-note">组队读取失败：' + escapeHtml(error.message)
      + '（若提示表不存在，先在 Supabase 执行 004_teams.sql）</p>';
    return;
  }
  if (!data.length) {
    box.innerHTML = '<p class="empty-note">这门课暂时没有正在进行的组队，去 <a href="teams.html">组队广场</a> 看看别的，或发一个新帖。</p>';
    return;
  }
  box.innerHTML = '';
  for (const t of data) {
    const row = document.createElement('a');
    row.className = 'course-material-row';
    row.href = 'team.html?id=' + t.id;
    row.innerHTML =
      '<span class="m-kind">' + (t.type === 'competition' ? '比赛' : (t.type === 'course' ? '课程小组' : '学习搭子')) + '</span>'
      + '<span class="row-title">' + escapeHtml(t.title) + '</span>'
      + '<span class="row-meta">' + t.confirmed_size + ' / ' + t.target_size + ' 人 · 截止 ' + escapeHtml(t.deadline) + '</span>';
    box.appendChild(row);
  }
}

async function init() {
  if (!supabaseClient) {
    document.querySelector('.detail-body').innerHTML =
      '<p class="empty-note">还没配置 Supabase：请先填 js/app.js 里的 SITE 两个值。</p>';
    return;
  }
  const user = await currentUser();
  if (!user) {
    location.href = 'login.html';
    return;
  }
  myId = user.id;

  courseId = Number(new URLSearchParams(location.search).get('id'));
  if (!courseId) {
    document.getElementById('cd-note').hidden = false;
    document.getElementById('cd-note').textContent = '链接里没有课程 id';
    return;
  }

  const { data, error } = await supabaseClient.from('courses')
    .select('*').eq('id', courseId).maybeSingle();
  if (error || !data) {
    document.getElementById('cd-note').hidden = false;
    document.getElementById('cd-note').textContent = '课程不存在，或已被隐藏。';
    return;
  }
  fillInfo(data);
  myProfile = await currentProfile(myId);
  loadMaterials();
  loadReviews();
  loadMyReview();
  loadTeams();
}

init();
