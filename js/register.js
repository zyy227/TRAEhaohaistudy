async function handleRegister() {
  const errBox = document.getElementById('register-error');
  errBox.textContent = '';
  errBox.classList.remove('show');

  if (!supabaseClient) {
    errBox.textContent = '还没配置 Supabase：请先填 js/app.js 里的 SITE 两个值，并把邀请码写进 invite_codes 表';
    errBox.classList.add('show');
    return;
  }

  const email = document.getElementById('reg-email').value.trim();
  const nickname = document.getElementById('reg-nickname').value.trim();
  const password = document.getElementById('reg-password').value;
  const inviteCode = document.getElementById('reg-invite').value.trim();

  try {
    const resp = await fetch('/api/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, nickname, password, inviteCode }),
    });
    const result = await resp.json();
    if (!resp.ok) {
      errBox.textContent = result.error || '注册失败，请重试';
      errBox.classList.add('show');
      return;
    }
    // 注册成功直接进入登录态
    const { error } = await supabaseClient.auth.signInWithPassword({ email, password });
    if (error) {
      errBox.textContent = '账号已创建，但自动登录失败，请去登录页手动登录。' + error.message;
      errBox.classList.add('show');
      return;
    }
    location.href = 'index.html';
  } catch (e) {
    errBox.textContent = '网络错误：' + e.message;
    errBox.classList.add('show');
  }
}

document.getElementById('register-form').addEventListener('submit', (ev) => {
  ev.preventDefault();
  handleRegister();
});
