// Service Worker：预缓存核心静态资源 + 离线 fallback
// Cloudflare Pages 会把 /xxx.html 308 到 /xxx，所有 PRECACHE_URLS 用无后缀地址
// 以后每次改前端递增 CACHE_VERSION，否则用户看到旧缓存

const CACHE_VERSION = 'haoai-v3';
const STATIC_CACHE = `static-${CACHE_VERSION}`;

// 预缓存：install 时逐个 add，单个失败不拖累整体；绝对不要缓存 mediapipe（运行时 cache-first 即可）
const PRECACHE_URLS = [
  '/',
  '/offline',
  '/css/main.css',
  '/js/app.js',
  '/assets/icon-192.png',
  '/assets/whale_silhouette.png',
];

// 三级离线兜底（当导航请求网络失败时）
const OFFLINE_FALLBACK_HTML = `<!DOCTYPE html>
<html lang="zh-CN"><head><meta charset="UTF-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="theme-color" content="#0f2a44">
<title>离线 · 浩海 study</title>
<style>
body{margin:0;background:#0f2a44;min-height:100vh;display:flex;
  flex-direction:column;align-items:center;justify-content:center;
  color:#cfe0f0;font-family:system-ui,"PingFang SC",sans-serif;text-align:center}
.whale{width:min(60vw,400px);opacity:.35;margin-bottom:32px}
.txt{font-size:18px;letter-spacing:2px}
</style></head><body>
<img class="whale" src="/assets/whale_silhouette.png" alt="">
<p class="txt">当前没有网络，连上以后刷新一下</p>
</body></html>`;

// ================================================================
// install：逐个 add，全部失败也不阻塞 SW 激活
// ================================================================
self.addEventListener('install', (e) => {
  e.waitUntil(
    caches.open(STATIC_CACHE).then((c) =>
      Promise.all(PRECACHE_URLS.map((u) =>
        c.add(u).catch(() => { /* Cloudflare Pages 某些 URL 可能 404，静默跳过 */ })
      ))
    ).then(() => self.skipWaiting())
  );
});

// ================================================================
// activate：清旧版本缓存（v1、v2... 都清掉，只留当前版本）
// ================================================================
self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys
        .filter((k) => k !== STATIC_CACHE)
        .map((k) => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

// ================================================================
// fetch：
//   - /api/* + supabase 域名 → 永远走网络，不缓存
//   - HTML 导航请求          → network-first，失败走三级离线兜底
//   - 其他静态资源          → cache-first，缓存命中直接返回，否则 fetch + 存入缓存
// ================================================================
self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);

  // 绝对不要缓存 API / Supabase PostgREST
  if (url.pathname.startsWith('/api/')) return;
  if (url.hostname.includes('supabase')) return;

  // HTML 导航 → network-first
  if (req.mode === 'navigate' ||
      (req.headers.get('accept') || '').includes('text/html')) {
    e.respondWith(
      fetch(req).then((res) => {
        // 200 正常响应，顺便存进缓存
        const clone = res.clone();
        caches.open(STATIC_CACHE).then((c) => c.put(req, clone)).catch(() => {});
        return res;
      }).catch(() =>
        // 三级兜底：缓存的 /offline → /offline.html → 内联兜底页
        caches.match('/offline').then((r) =>
          r || caches.match('/offline.html').then((r2) =>
            r2 || new Response(OFFLINE_FALLBACK_HTML, {
              headers: { 'Content-Type': 'text/html; charset=utf-8' }
            })
          )
        )
      )
    );
    return;
  }

  // 静态资源 → cache-first（运行时会把 mediapipe 也自动缓存进 STATIC_CACHE）
  e.respondWith(
    caches.match(req).then((cached) => {
      if (cached) return cached;
      return fetch(req).then((res) => {
        if (res && res.status === 200 && res.type === 'basic') {
          const clone = res.clone();
          caches.open(STATIC_CACHE).then((c) => c.put(req, clone)).catch(() => {});
        }
        return res;
      }).catch(() => cached);  // 网络也挂了 → 返回缓存里的（如果有）
    })
  );
});
