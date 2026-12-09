// 全站公共配置与 Supabase 客户端
// 下面两个值换成 Supabase 控制台 Settings → API 里的 Project URL 和 anon key
// （anon 是 publishable key，可以放前端；service_role 永远不出现这里）
const SITE = {
  supabaseUrl: 'https://iqxqptowpvckokkpyoca.supabase.co',
  supabaseAnonKey: 'sb_publishable_TYN5em67_wW2rcMCZpfjQw_ilKGh7-r',
  // 校园认证的邮箱域名后缀，命中即视为认证（邀请码认证在注册时已写入库）
  schoolEmailDomain: '.edu.cn',
};

// 没填配置时不建客户端，页面脚本据此给出提示而不是白屏
const siteConfigured = /^https?:\/\//.test(SITE.supabaseUrl)
  && SITE.supabaseAnonKey
  && !SITE.supabaseAnonKey.startsWith('REPLACE');

const supabaseClient = siteConfigured
  ? window.supabase.createClient(SITE.supabaseUrl, SITE.supabaseAnonKey)
  : null;

async function currentUser() {
  const { data } = await supabaseClient.auth.getUser();
  return data.user || null;
}

async function currentProfile(userId) {
  const { data } = await supabaseClient.from('profiles').select('*').eq('id', userId).maybeSingle();
  return data;
}

// 校园认证：库里的 verified 标记，或邮箱后缀命中学校域名
function isCampusVerified(profile, email) {
  if (profile && profile.verified) return true;
  if (email && SITE.schoolEmailDomain && email.toLowerCase().endsWith(SITE.schoolEmailDomain)) return true;
  return false;
}

// 本地日期转 yyyy-mm-dd（ISO 格式可直接比字符串），组队页判断截止用
function todayStr() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
}

// 页面里要短文本的地方统一从这里取
function escapeHtml(str) {
  return String(str == null ? '' : str)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

// 访问计数：每个页面加载往 page_views 写一条（页面路径 + 时间），匿名也计。
// 总访问不直接改计数器，由 /api/stats 聚合算出，避免并发写冲突。
// 写失败静默，计数不影响页面功能。
if (supabaseClient) {
  supabaseClient.from('page_views')
    .insert({ path: location.pathname.split('/').pop() || 'index.html' })
    .then(() => {}, () => {});
}

// PWA Service Worker 注册：只在 https 或 localhost 下注册；失败静默
if ('serviceWorker' in navigator) {
  const okHost = /^(https:|http:\/\/localhost|http:\/\/127\.0\.0\.1)/.test(location.href);
  if (okHost) {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }
}
