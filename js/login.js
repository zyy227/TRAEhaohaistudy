document.getElementById('login-form').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const errBox = document.getElementById('login-error');
  errBox.textContent = '';
  errBox.classList.remove('show');

  if (!supabaseClient) {
    errBox.textContent = '还没配置 Supabase：请先填 js/app.js 里的 SITE 两个值';
    errBox.classList.add('show');
    return;
  }

  const email = document.getElementById('login-email').value.trim();
  const password = document.getElementById('login-password').value;

  const { error } = await supabaseClient.auth.signInWithPassword({ email, password });
  if (error) {
    errBox.textContent = error.message === 'Invalid login credentials'
      ? '邮箱或密码不对'
      : error.message;
    errBox.classList.add('show');
    return;
  }
  location.href = 'index.html';
});
