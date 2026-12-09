// Service Worker：预缓存核心静态资源 + 离线 fallback
// 绝对不要缓存 /api/ 开头的请求；以后每次改前端递增 CACHE_VERSION

const CACHE_VERSION = 'haoai-v2';
const STATIC_CACHE = `static-${CACHE_VERSION}`;

// 预缓存（install 阶段就下载好，这些 URL 必须相对站根可访问）
const PRECACHE_URLS = [
  './',
  './index.html',
  './offline.html',
  './css/main.css',
  './js/app.js',
  './assets/icon-192.png',
];

// ================================================================
// install：预缓存
// ================================================================
self.addEventListener('install', (e) => {
  e.waitUntil(
    caches.open(STATIC_CACHE).then((c) => c.addAll(PRECACHE_URLS))
      .then(() => self.skipWaiting())
  );
});

// ================================================================
// activate：清旧版本缓存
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
//   - /api/*        → 永远走网络，不缓存
//   - HTML 导航请求 → network-first，失败回 offline.html
//   - 其他静态资源  → cache-first
// ================================================================
self.addEventListener('fetch', (e) => {
  const req = e.request;

  // 只处理 GET
  if (req.method !== 'GET') return;

  const url = new URL(req.url);

  // 绝对不要缓存 API 请求
  if (url.pathname.startsWith('/api/')) return;

  // Supabase API 请求也不缓存（PostgREST 走 supabase 域名）
  if (url.hostname.includes('supabase')) return;

  // HTML 导航 → network-first，失败回 offline.html
  if (req.mode === 'navigate' ||
      (req.headers.get('accept') || '').includes('text/html')) {
    e.respondWith(
      fetch(req)
        .then((res) => {
          // 200 正常响应，顺便存进缓存（缓存名里的 static-* 可复用）
          const clone = res.clone();
          caches.open(STATIC_CACHE).then((c) => c.put(req, clone)).catch(() => {});
          return res;
        })
        .catch(() => caches.match('./offline.html').then((r) => r))
    );
    return;
  }

  // 静态资源 → cache-first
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
