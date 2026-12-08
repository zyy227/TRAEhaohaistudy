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
