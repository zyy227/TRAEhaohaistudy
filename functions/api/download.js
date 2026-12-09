// Cloudflare Pages Function：资料下载 / 预览入口
// 前端拿不到 Storage 真实地址，这里用 service_role 签临时链接：
//   POST { id, preview }  preview=true 返回内嵌预览链接（不计数），否则返回下载链接并把下载数 +1
// 登录态：前端带上登录 session 的 Authorization: Bearer <access_token>，先到 Supabase 验一遍
// 需要的环境变量（Cloudflare 项目设置里配）：SUPABASE_URL、SUPABASE_SERVICE_ROLE_KEY

const json = (status, data) => new Response(JSON.stringify(data), {
  status,
  headers: { 'Content-Type': 'application/json' },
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

  let body;
  try {
    body = await context.request.json();
  } catch (e) {
    return json(400, { error: '请求体不是合法 JSON' });
  }
  const id = Number(body && body.id);
  const preview = !!(body && body.preview);
  if (!id) return json(400, { error: '缺少资料 id' });

  // 验登录：拿前端的 access_token 问 Supabase 要用户信息
  const authHeader = context.request.headers.get('Authorization') || '';
  const accessToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  if (!accessToken) return json(401, { error: '请先登录后再下载资料' });
  const userResp = await fetch(`${base}/auth/v1/user`, {
    headers: { apikey: SUPABASE_SERVICE_ROLE_KEY, Authorization: 'Bearer ' + accessToken },
  });
  if (!userResp.ok) return json(401, { error: '登录状态已失效，请重新登录' });
  const user = await userResp.json();

  // 查资料行
  const rowResp = await fetch(
    `${base}/rest/v1/materials?id=eq.${id}&select=id,file_path,file_name,status,uploader_id,download_count`,
    { headers: serviceHeaders },
  );
  const rows = rowResp.ok ? await rowResp.json() : [];
  if (!rows.length) return json(404, { error: '资料不存在' });
  const row = rows[0];

  // 权限：已发布→登录即可；草稿→只有本人；下架→谁都不给
  if (row.status === 'offline') return json(403, { error: '该资料已下架' });
  if (row.status === 'draft' && row.uploader_id !== user.id) {
    return json(403, { error: '该资料还在草稿箱，作者还没发布' });
  }

  // 签临时链接（sign 接口路径里每段单独编码，中文文件名才不会坏）
  const signedPath = row.file_path.split('/').map(encodeURIComponent).join('/');
  const signResp = await fetch(`${base}/storage/v1/object/sign/materials/${signedPath}`, {
    method: 'POST',
    headers: serviceHeaders,
    body: JSON.stringify(preview
      ? { expiresIn: 600 }
      : { expiresIn: 60, download: row.file_name }),
  });
  if (!signResp.ok) {
    const errText = await signResp.text().catch(() => '');
    return json(500, { error: '生成文件临时链接失败：' + errText });
  }
  const signed = await signResp.json();
  const url = `${base}/storage/v1${signed.signedURL}`;

  // 预览不计数；下载计数 +1（读后写，并发极小概率少加，本站规模可接受）
  if (!preview) {
    await fetch(`${base}/rest/v1/materials?id=eq.${row.id}`, {
      method: 'PATCH',
      headers: { ...serviceHeaders, Prefer: 'return=minimal' },
      body: JSON.stringify({ download_count: (row.download_count || 0) + 1 }),
    });

    // 站点看板的下载总数 +1（site_stats 单行计数器，只有 service_role 碰得到）
    const statsResp = await fetch(`${base}/rest/v1/site_stats?id=eq.1&select=downloads`, {
      headers: serviceHeaders,
    });
    const statsRows = statsResp.ok ? await statsResp.json() : [];
    if (statsRows.length) {
      await fetch(`${base}/rest/v1/site_stats?id=eq.1`, {
        method: 'PATCH',
        headers: { ...serviceHeaders, Prefer: 'return=minimal' },
        body: JSON.stringify({ downloads: (statsRows[0].downloads || 0) + 1 }),
      });
    }
  }

  return json(200, { url, fileName: row.file_name });
};
