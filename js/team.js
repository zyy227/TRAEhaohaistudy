// 组队详情：帖子的信息 + 申请加入（非队长）/ 收到的申请与审核（队长）/ 关闭组队
// 通过申请只改申请状态，人数 +1 由数据库触发器保证只加一次
const TYPE_LABEL = { competition: '比赛', course: '课程小组', study: '学习搭子' };
const APP_LABEL = { pending: '待队长处理', accepted: '已通过', rejected: '已拒绝' };

let teamId = null;
let team = null;
let myId = null;
let myApplication = null;

// 接口报错统一翻译成用户能懂的中文，原始报错只进 console 方便排查
function friendlyError(error, fallback) {
  if (!error) return fallback;
  console.error('[team.js]', error.code || '', error.message || error);
  const code = error.code || '';
  const msg = String(error.message || '');
  if (code === '23505' || /duplicate key/i.test(msg)) return '你已经申请过这个组队帖了';
  if (code === '42501' || /row-level security/i.test(msg)) return '这个帖子现在不能申请了';
  if (/已满/.test(msg)) return '队伍已经招满了';
  if (/已关闭/.test(msg)) return '该组队帖已经关闭了';
  return fallback;
}

function fillInfo() {
  const kindLine = TYPE_LABEL[team.type]
    + (team.type === 'competition' && team.competition_name ? ' · ' + team.competition_name : '');
  document.getElementById('td-kind').textContent = kindLine;
  document.getElementById('td-title').textContent = team.title;
  document.getElementById('td-meta').textContent =
    '队长 ' + team.captain_nickname
    + ' · ' + team.confirmed_size + ' / ' + team.target_size + ' 人'
    + ' · 截止 ' + team.deadline
    + (team.courses && team.courses.name ? ' · 课程：' + team.courses.name : '');

  const skills = document.getElementById('td-skills');
  skills.hidden = !team.skills;
  if (team.skills) skills.textContent = '需要技能：' + team.skills;

  const desc = document.getElementById('td-desc');
  desc.hidden = !team.description;
  if (team.description) desc.textContent = team.description;

  document.title = team.title + ' · 浩海 study';
}

// 申请入口按状态渲染，只有"确实能申请"才出表单
async function renderApply() {
  const block = document.getElementById('apply-block');
  const note = document.getElementById('apply-note');
  const form = document.getElementById('apply-form');
  const closeBtn = document.getElementById('close-btn');

  // 队长不出现申请框，申请列表由 renderApps 渲染
  if (team.captain_id === myId) {
    closeBtn.hidden = team.status !== 'open';
    return;
  }
  closeBtn.hidden = true;
  block.hidden = false;

  const showNote = (text) => {
    form.hidden = true;
    note.hidden = false;
    note.textContent = text;
  };

  // 先查自己在这个帖的申请记录（RLS 只放行自己的和队长的）
  // 这条查询出错时状态未知，绝不能显示表单，否则会诱导用户提交注定失败的请求
  const { data, error } = await supabaseClient.from('team_applications')
    .select('*').eq('team_id', teamId).eq('applicant_id', myId).maybeSingle();
  myApplication = data || null;
  if (error) {
    showNote('申请状态读取失败，请刷新页面重试。');
    return;
  }

  if (myApplication && myApplication.status === 'accepted') {
    showNote('你已加入该队伍，联系队长入队吧。');
    return;
  }
  if (team.status === 'closed' || team.deadline < todayStr()) {
    showNote('招募已结束，不能申请了。');
    return;
  }
  if (myApplication && myApplication.status === 'pending') {
    showNote('你已申请过，等队长处理。');
    return;
  }
  if (myApplication && myApplication.status === 'rejected') {
    showNote('你的申请未通过，可以去找找别的队伍。');
    return;
  }
  if (team.confirmed_size >= team.target_size) {
    showNote('队伍已经招满了，不能再申请。');
    return;
  }

  note.hidden = true;
  form.hidden = false;
}

document.getElementById('apply-form').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const err = document.getElementById('apply-error');
  err.classList.remove('show');
  const message = document.getElementById('apply-message').value.trim();

  const btn = document.getElementById('apply-btn');
  btn.disabled = true;
  const { error } = await supabaseClient.from('team_applications').insert({
    team_id: teamId,
    applicant_id: myId,
    applicant_nickname: (await currentProfile(myId) || {}).nickname || '同学',
    message,
  });
  btn.disabled = false;

  if (error) {
    err.textContent = friendlyError(error, '申请失败，请稍后再试');
    err.classList.add('show');
    return;
  }
  renderApply();
});

// ---------- 队长：申请列表 + 审核 ----------
async function renderApps() {
  const block = document.getElementById('apps-block');
  const note = document.getElementById('apps-note');
  const box = document.getElementById('apps-list');

  if (team.captain_id !== myId) return;
  block.hidden = false;

  const { data, error } = await supabaseClient.from('team_applications')
    .select('*').eq('team_id', teamId).order('created_at');
  if (error) {
    friendlyError(error, '');
    box.innerHTML = '<p class="empty-note">申请列表读取失败，请刷新页面重试。</p>';
    return;
  }
  box.innerHTML = '';
  if (!(data || []).length) {
    note.hidden = false;
    note.textContent = '还没有人申请。';
    return;
  }
  note.hidden = true;
  for (const a of data) {
    const row = document.createElement('div');
    row.className = 'app-row';
    const ops = a.status === 'pending'
      ? '<button type="button" class="mini-btn solid" data-act="accept" data-id="' + a.id + '">通过</button>'
        + '<button type="button" class="mini-btn" data-act="reject" data-id="' + a.id + '">拒绝</button>'
      : '<span class="app-tag ' + a.status + '">' + APP_LABEL[a.status] + '</span>';
    row.innerHTML =
      '<p class="review-head">' + escapeHtml(a.applicant_nickname)
      + '<span class="row-meta">' + new Date(a.created_at).toLocaleString('zh-CN', { hour12: false }) + '</span></p>'
      + (a.message ? '<p class="review-body">' + escapeHtml(a.message) + '</p>' : '')
      + '<div class="app-ops">' + ops + '</div>';
    box.appendChild(row);
  }
}

// 通过/拒绝都走事件委托，按钮随重渲染换新
document.getElementById('apps-list').addEventListener('click', async (ev) => {
  const btn = ev.target.closest('button[data-act]');
  if (!btn || btn.disabled) return;
  const id = btn.dataset.id;
  const accept = btn.dataset.act === 'accept';
  const msg = document.getElementById('td-msg');

  btn.disabled = true;
  const { error } = await supabaseClient.from('team_applications')
    .update({ status: accept ? 'accepted' : 'rejected' }).eq('id', id);

  if (error) {
    btn.disabled = false;
    msg.textContent = (accept ? '通过失败：' : '拒绝失败：')
      + friendlyError(error, '操作失败，请稍后再试');
    msg.className = 'form-msg bad';
    return;
  }
  if (accept) {
    msg.textContent = '已通过，队伍人数 +1。';
    msg.className = 'form-msg ok';
    await loadTeam();   // 人数变了，信息和申请列表一起刷新
    renderApps();
  } else {
    renderApps();
  }
});

document.getElementById('close-btn').addEventListener('click', async () => {
  const btn = document.getElementById('close-btn');
  const msg = document.getElementById('td-msg');
  btn.disabled = true;
  const { error } = await supabaseClient.from('teams')
    .update({ status: 'closed' }).eq('id', teamId);
  btn.disabled = false;
  if (error) {
    msg.textContent = '关闭失败：' + friendlyError(error, '请稍后再试');
    msg.className = 'form-msg bad';
    return;
  }
  msg.textContent = '组队帖已关闭，不再收申请。';
  msg.className = 'form-msg ok';
  loadTeam();
  renderApply();
});

async function loadTeam() {
  const { data, error } = await supabaseClient.from('teams')
    .select('*, courses(name)').eq('id', teamId).maybeSingle();
  const note = document.getElementById('td-note');
  if (error || !data) {
    if (error) console.error('[team.js]', error.code || '', error.message || error);
    document.getElementById('td-title').textContent = '组队帖';
    note.hidden = false;
    note.textContent = '组队帖不存在，或已被删除。';
    return;
  }
  team = data;
  fillInfo();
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

  const id = Number(new URLSearchParams(location.search).get('id'));
  if (!id) {
    document.getElementById('td-note').hidden = false;
    document.getElementById('td-note').textContent = '链接里没有组队帖 id';
    return;
  }
  teamId = id;

  await loadTeam();
  if (!team) return;
  await renderApply();
  renderApps();
}

init();
