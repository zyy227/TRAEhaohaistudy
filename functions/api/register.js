// Cloudflare Pages Function：注册（邀请码校验 + 建号 + 写资料）
// Pages Functions 环境装不了 npm 包，直接 fetch 调 Supabase 的 REST / Admin 接口
// 需要的环境变量（Cloudflare 项目设置里配）：SUPABASE_URL、SUPABASE_SERVICE_ROLE_KEY

const ADMIN_HEADERS = (serviceKey) => ({
  apikey: serviceKey,
  Authorization: 'Bearer ' + serviceKey,
  'Content-Type': 'application/json',
});

export const onRequestPost = async (context) => {
  const json = (status, data) => new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

  let body;
  try {
    body = await context.request.json();
  } catch (e) {
    return json(400, { error: '请求体不是合法 JSON' });
  }
  const { email, nickname, password, inviteCode } = body || {};

  // 密码：至少 6 位且同时含字母和数字
  if (!password || password.length < 6 || !/[a-zA-Z]/.test(password) || !/\d/.test(password)) {
    return json(400, { error: '密码至少 6 位，且需要同时包含字母和数字' });
  }
  if (!nickname || !nickname.trim()) {
    return json(400, { error: '请填写昵称' });
  }
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return json(400, { error: '邮箱格式不对' });
  }

  const url = context.env.SUPABASE_URL;
  const serviceKey = context.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceKey) {
    return json(500, { error: '服务端未配置 SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY' });
  }
  const headers = ADMIN_HEADERS(serviceKey);
  const base = url.replace(/\/+$/, '');

  // 邀请码不对直接拒绝
  const code = (inviteCode || '').trim();
  const inviteResp = await fetch(
    `${base}/rest/v1/invite_codes?code=eq.${encodeURIComponent(code)}&select=code`,
    { headers },
  );
  const inviteList = inviteResp.ok ? await inviteResp.json() : [];
  if (!inviteList.length) {
    return json(400, { error: '班级邀请码不正确，注册被拒绝' });
  }

  // 建账号（email_confirm: true，跳过验证邮件）
  const createResp = await fetch(`${base}/auth/v1/admin/users`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ email, password, email_confirm: true }),
  });
  if (!createResp.ok) {
    const errBody = await createResp.json().catch(() => ({}));
    const msg = errBody.msg || errBody.message || '';
    if (
      createResp.status === 422
      || errBody.error_code === 'email_exists'
      || /already (been )?registered|already in use/i.test(msg)
    ) {
      return json(400, { error: '这个邮箱已经注册过了' });
    }
    return json(400, { error: '注册失败：' + (msg || createResp.status) });
  }
  const created = await createResp.json();
  const userId = created.id || (created.user && created.user.id);

  // 写资料：邀请码通过的账号直接标记校园已认证
  const profileResp = await fetch(`${base}/rest/v1/profiles`, {
    method: 'POST',
    headers: { ...headers, Prefer: 'return=minimal' },
    body: JSON.stringify({ id: userId, nickname: nickname.trim(), verified: true }),
  });
  if (!profileResp.ok) {
    const errText = await profileResp.text().catch(() => '');
    return json(500, { error: '账号建好了但资料写入失败：' + errText });
  }

  return json(200, { ok: true });
};
