// 注册接口：邀请码校验 + 建号。这两个必须留在服务端，避免 anon key 绕过校验。
// 需要的环境变量：SUPABASE_URL、SUPABASE_SERVICE_ROLE_KEY（在 Vercel 项目设置里配）
const { createClient } = require('@supabase/supabase-js');

module.exports = async (req, res) => {
  if (req.method !== 'POST') {
    res.status(405).json({ error: '只支持 POST' });
    return;
  }

  const { email, nickname, password, inviteCode } = req.body || {};

  // 密码：至少 6 位且同时含字母和数字
  if (!password || password.length < 6 || !/[a-zA-Z]/.test(password) || !/\d/.test(password)) {
    res.status(400).json({ error: '密码至少 6 位，且需要同时包含字母和数字' });
    return;
  }
  if (!nickname || !nickname.trim()) {
    res.status(400).json({ error: '请填写昵称' });
    return;
  }
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    res.status(400).json({ error: '邮箱格式不对' });
    return;
  }

  const url = process.env.SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceKey) {
    res.status(500).json({ error: '服务端未配置 SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY' });
    return;
  }
  // 关闭 session 持久化：这是无状态函数，只做管理操作
  const admin = createClient(url, serviceKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  // 邀请码不对直接拒绝
  const code = (inviteCode || '').trim();
  const { data: hit } = await admin.from('invite_codes').select('code').eq('code', code).maybeSingle();
  if (!hit) {
    res.status(400).json({ error: '班级邀请码不正确，注册被拒绝' });
    return;
  }

  const { data: created, error: createErr } = await admin.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
  });
  if (createErr) {
    const msg = createErr.message || '';
    if (createErr.code === 'email_exists' || /already (been )?registered/i.test(msg)) {
      res.status(400).json({ error: '这个邮箱已经注册过了' });
      return;
    }
    res.status(400).json({ error: '注册失败：' + msg });
    return;
  }

  // 邀请码通过的账号直接标记校园已认证
  const { error: profileErr } = await admin.from('profiles').insert({
    id: created.user.id,
    nickname: nickname.trim(),
    verified: true,
  });
  if (profileErr) {
    res.status(500).json({ error: '账号建好了但资料写入失败：' + profileErr.message });
    return;
  }

  res.json({ ok: true });
};
