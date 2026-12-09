// Cloudflare Pages Function：AI 接口中转（兜底用）
// 浏览器直连 api.siliconflow.cn 被 CORS 拦住时，前端把请求改发到这里：
//   - 用户自己的硅基流动 Key 放在请求头 X-AI-Key 里传过来，只在本次请求内转发给上游，
//     不落库、不进环境变量、不打日志
//   - 请求体原样转发，SSE 流式响应原样透传回浏览器（不缓冲整条流）

const json = (status, data) => new Response(JSON.stringify(data), {
  status,
  headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
});

export const onRequestPost = async (context) => {
  const key = (context.request.headers.get('X-AI-Key') || '').trim();
  if (!key) return json(400, { error: '缺少 X-AI-Key 请求头' });

  let body;
  try {
    body = await context.request.text();
  } catch (e) {
    return json(400, { error: '请求体读取失败' });
  }
  if (!body) return json(400, { error: '请求体不能为空' });

  const upstream = await fetch('https://api.siliconflow.cn/v1/chat/completions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer ' + key,
    },
    body,
  });

  // 原样透传：状态码、Content-Type（SSE 是 text/event-stream）和流 body 都不动
  const headers = new Headers();
  headers.set('Content-Type', upstream.headers.get('Content-Type') || 'text/event-stream');
  headers.set('Cache-Control', 'no-store');
  return new Response(upstream.body, { status: upstream.status, headers });
};
