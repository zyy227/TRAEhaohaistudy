// Cloudflare Pages Function：AI 对话计数
// 前端每完成一轮成功对话调一次：先 GET site_stats 的 ai_chats 当前值，再 PATCH 写回 +1
// （读后写，和 download.js 里的下载计数同一套路；site_stats 只有 service_role 碰得到）
// 匿名可调，只回一个总数，无敏感信息
// 需要的环境变量（Cloudflare 项目设置里配）：SUPABASE_URL、SUPABASE_SERVICE_ROLE_KEY

const json = (status, data) => new Response(JSON.stringify(data), {
  status,
  headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
});

export const onRequestPost = async (context) => {
  const { SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY } = context.env;
  if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
    return json(500, { error: '服务端未配置 SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY' });
  }
  const base = SUPABASE_URL.replace(/\/+$/, '');
  const serviceHeaders = {
    apikey: SUPABASE_SERVICE_ROLE_KEY,
    Authorization: 'Bearer ' + SUPABASE_SERVICE_ROLE_KEY,
    'Content-Type': 'application/json',
  };

  // 读当前值
  const resp = await fetch(`${base}/rest/v1/site_stats?select=ai_chats&id=eq.1`, {
    headers: serviceHeaders,
  });
  if (!resp.ok) return json(500, { error: '读取 AI 对话计数失败' });
  const rows = await resp.json();
  if (!rows.length) return json(500, { error: 'site_stats 计数器行不存在' });
  const next = (Number(rows[0].ai_chats) || 0) + 1;

  // 写回 +1
  const patch = await fetch(`${base}/rest/v1/site_stats?id=eq.1`, {
    method: 'PATCH',
    headers: { ...serviceHeaders, Prefer: 'return=minimal' },
    body: JSON.stringify({ ai_chats: next }),
  });
  if (!patch.ok) return json(500, { error: '写入 AI 对话计数失败' });

  return json(200, { aiChats: next });
};
