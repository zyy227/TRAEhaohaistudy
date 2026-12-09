// 个人中心：读资料、改资料、草稿箱（阶段2接入）、贡献值、认证状态、退出
let me = null;
let myProfile = null;

function renderVerified() {
  const ok = isCampusVerified(myProfile, me.email);
  const el = document.getElementById('verified-state');
  if (ok) {
    el.textContent = '校园已认证（邀请码或学校邮箱）';
    el.classList.add('ok');
  } else {
    el.textContent = '未认证';
  }
}

async function loadDrafts() {
  const wrap = document.getElementById('draft-list');
  // 阶段2草稿箱先挂资料；后续阶段攻略、组队帖草稿也加进来
  const { data, error } = await supabaseClient.from('materials')
    .select('id, title, status, created_at, note_body')
    .eq('uploader_id', me.id)
    .neq('status', 'published')
    .order('created_at', { ascending: false });
  if (error) {
    wrap.innerHTML = '<p class="empty-note">草稿读取失败：' + escapeHtml(error.message) + '</p>';
    return;
  }
  if (!data.length) {
    wrap.innerHTML = '<p class="empty-note">还没有草稿。资料上传后先存这里，发布后才对大家可见。</p>';
    return;
  }
  wrap.innerHTML = data.map((d) => {
    // AI 笔记草稿没有文件，点进去直接看正文
    const tag = d.note_body ? '笔记' : (d.status === 'draft' ? '草稿' : '已下架');
    return '<p class="draft-item"><a href="material.html?id=' + d.id + '">' + escapeHtml(d.title) + '</a>'
      + '　' + tag
      + '　' + new Date(d.created_at).toLocaleString('zh-CN', { hour12: false }) + '</p>';
  }).join('');
}

async function loadMy() {
  if (!supabaseClient) {
    document.querySelector('.my-body').innerHTML =
      '<p class="empty-note">还没配置 Supabase：请先填 js/app.js 里的 SITE 两个值。</p>';
    return;
  }
  me = await currentUser();
  if (!me) {
    location.href = 'login.html';
    return;
  }
  myProfile = await currentProfile(me.id);

  document.getElementById('pf-email').textContent = me.email;
  document.getElementById('pf-nickname').value = myProfile ? myProfile.nickname : '';
  document.getElementById('pf-college').value = myProfile ? myProfile.college : '';
  document.getElementById('pf-major').value = myProfile ? myProfile.major : '';
  document.getElementById('pf-grade').value = myProfile ? myProfile.grade : '';
  document.getElementById('pf-bio').value = myProfile ? myProfile.bio : '';
  renderVerified();
  loadDrafts();

  // 管理员入口：只有 role='admin' 的账号才在"退出登录"前显示
  if (myProfile && myProfile.role === 'admin') {
    const sec = document.createElement('section');
    sec.className = 'my-block admin-entry-block';
    sec.innerHTML = '<a href="admin.html" class="admin-entry-link">管理后台 →</a>';
    const logoutSection = document.getElementById('logout-btn').closest('.my-block');
    logoutSection.parentNode.insertBefore(sec, logoutSection);
  }
}

document.getElementById('profile-form').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const msg = document.getElementById('profile-msg');
  const { error } = await supabaseClient.from('profiles').update({
    nickname: document.getElementById('pf-nickname').value.trim(),
    college: document.getElementById('pf-college').value.trim(),
    major: document.getElementById('pf-major').value.trim(),
    grade: document.getElementById('pf-grade').value.trim(),
    bio: document.getElementById('pf-bio').value.trim(),
  }).eq('id', me.id);
  if (error) {
    msg.textContent = '保存失败：' + error.message;
    msg.className = 'form-msg bad';
  } else {
    msg.textContent = '已保存';
    msg.className = 'form-msg ok';
    myProfile = await currentProfile(me.id);
    renderVerified();
  }
});

document.getElementById('logout-btn').addEventListener('click', async () => {
  await supabaseClient.auth.signOut();
  location.href = 'index.html';
});

loadMy();
