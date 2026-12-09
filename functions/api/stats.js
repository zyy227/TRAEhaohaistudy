// Cloudflare Pages Function：首页数据看板聚合
// 浏览器不直接查业务表，这里用 service_role 聚合好六项数字一次性返回：
//   总访问（page_views 聚合）、资料下载、AI 对话、课程数、组队数、失物找回率原料（找回数/总数）
// 需要的环境变量（Cloudflare 项目设置里配）：SUPABASE_URL、SUPABASE_SERVICE_ROLE_KEY
// 看板对外只暴露统计数字，无敏感信息，匿名可访问，无需登录

const json = (status, data) => new Response(JSON.stringify(data), {
  status,
  headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
});

export const onRequestGet = async (context) => {
  const { SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY } = context.env;
  if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
    return json(500, { error: '服务端未配置 SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY' });
  }
  const base = SUPABASE_URL.replace(/\/+$/, '');
  const serviceHeaders = {
    apikey: SUPABASE_SERVICE_ROLE_KEY,
    Authorization: 'Bearer ' + SUPABASE_SERVICE_ROLE_KEY,
  };

  // 计数器行：下载 / AI 对话 / 课程 / 组队 / 失物总数 / 已找回
  let s = { downloads: 0, ai_chats: 0, courses: 0, teams: 0, lost_total: 0, lost_resolved: 0 };
  const statsResp = await fetch(
    `${base}/rest/v1/site_stats?id=eq.1&select=downloads,ai_chats,courses,teams,lost_total,lost_resolved`,
    { headers: serviceHeaders },
  );
  if (statsResp.ok) {
    const rows = await statsResp.json();
    if (rows.length) s = { ...s, ...rows[0] };
  }

  // 总访问：page_views 聚合。limit=1 + Prefer: count=exact，总数在响应头 content-range 里
  let visits = 0;
  const viewsResp = await fetch(`${base}/rest/v1/page_views?select=id&limit=1`, {
    headers: { ...serviceHeaders, Prefer: 'count=exact' },
  });
  if (viewsResp.ok) {
    const range = viewsResp.headers.get('content-range') || '';
    const total = range.split('/')[1];
    visits = Number(total) || 0;
  }

  return json(200, {
    visits,
    downloads: Number(s.downloads) || 0,
    aiChats: Number(s.ai_chats) || 0,       // 阶段6接入 AI 助手前一直是 0
    courses: Number(s.courses) || 0,
    teams: Number(s.teams) || 0,
    lostTotal: Number(s.lost_total) || 0,
    lostResolved: Number(s.lost_resolved) || 0,
  });
};
